import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../worker/index.mjs'

test('member view lookup authenticates and returns only active view token', async context=>{
 const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])}
 const {privateKey,publicKey}=await crypto.subtle.generateKey(algorithm,true,['sign','verify'])
 const key={...await crypto.subtle.exportKey('jwk',publicKey),kid:'member-view-test'}
 const enc=value=>Buffer.from(JSON.stringify(value)).toString('base64url')
 const now=Math.floor(Date.now()/1000), project='demo-member-view', origin='https://site.example', id='AbCdEfGhIjKlMnOpQr12'
 async function token(uid) {
  const input=enc({alg:'RS256',kid:key.kid})+'.'+enc({aud:project,iss:'https://securetoken.google.com/'+project,exp:now+600,iat:now-1,auth_time:now-1,sub:uid,email_verified:true,firebase:{sign_in_provider:'google.com'}})
  return input+'.'+Buffer.from(await crypto.subtle.sign(algorithm,privateKey,new TextEncoder().encode(input))).toString('base64url')
 }
 const editorToken=await token('editor'), viewerToken=await token('viewer'), outsiderToken=await token('outsider')
 const env={SITE_ORIGIN:origin,FIREBASE_PROJECT:project,FIREBASE_WEB_API_KEY:'test',TRIP_VIEW_RELAY_REFRESH:'secret',VIEW_SYNC_RATE:{limit:async()=>({success:true})}}
 let member=true, marker='editor', markerAt=new Date().toISOString(), active='V'.repeat(43), settingsReads=0
 context.mock.method(globalThis,'fetch',async (input,init={})=>{
  const url=new URL(String(input)), auth=init.headers?.Authorization || ''
  if(url.hostname==='www.googleapis.com') return Response.json({keys:[key]})
  if(url.hostname==='securetoken.googleapis.com') return Response.json({id_token:'relay',expires_in:3600})
  if(url.hostname==='firestore.googleapis.com') {
   if(url.pathname.endsWith('/trips/'+id)) return member && [editorToken,viewerToken].some(value=>auth==='Bearer '+value) ? Response.json({fields:{owner:{stringValue:'owner'}}}) : new Response('',{status:403})
   if(auth!=='Bearer relay') throw Error('Unexpected relay credential')
   if(url.pathname.endsWith('/tripViewLookupRequests/'+id)) return Response.json({fields:{uid:{stringValue:marker},at:{timestampValue:markerAt}}})
   if(url.pathname.endsWith('/tripShareSettings/'+id)) { settingsReads++; return Response.json({fields:{viewLinkToken:active ? {stringValue:active} : {nullValue:null},editLinkToken:{stringValue:'secret-edit-token'}}}) }
  }
  throw Error('Unexpected upstream request')
 })
 const call=(bearer=editorToken)=>worker.fetch(new Request(origin+'/member-view-link/'+id,{method:'POST',headers:{Origin:origin,Authorization:'Bearer '+bearer}}),env)
 let response=await call(); assert.equal(response.status,200); assert.deepEqual(await response.json(),{viewToken:active})
 active='W'.repeat(43); response=await call(); assert.deepEqual(await response.json(),{viewToken:active})
 active=null; response=await call(); assert.deepEqual(await response.json(),{viewToken:null})
 marker='other'; active='V'.repeat(43)
 const results=await Promise.all([call(editorToken),call(viewerToken)])
 for(const result of results) { assert.equal(result.status,200); assert.deepEqual(await result.json(),{viewToken:active}) }
 markerAt=new Date(Date.now()-70000).toISOString(); const before=settingsReads
 response=await call(); assert.equal(response.status,409); const wait=await response.json(); assert.equal(wait.error,'LOOKUP_REQUIRED'); assert.ok(wait.retryAfter>0); assert.equal(settingsReads,before)
 markerAt=new Date().toISOString(); member=false; response=await call(outsiderToken); assert.equal(response.status,403); assert.equal(settingsReads,before)
 response=await call('bad'); assert.equal(response.status,401)
})

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp as adminApp, deleteApp as deleteAdminApp } from 'firebase-admin/app'
import { getAuth as adminAuth } from 'firebase-admin/auth'
import { getFirestore as adminFirestore, Timestamp } from 'firebase-admin/firestore'
import { initializeApp, deleteApp } from 'firebase/app'
import { connectAuthEmulator, getAuth, GoogleAuthProvider, signInWithCredential, signInWithCustomToken } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore, doc, collection, getDocFromServer, getDocsFromServer, setDoc, serverTimestamp } from 'firebase/firestore'
import { chromium, expect } from '@playwright/test'
import worker from '../worker/index.mjs'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181), base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}` || process.env.FIREBASE_AUTH_EMULATOR_HOST!=='127.0.0.1:9099') throw Error('isolated emulator only')
const projectId='demo-warehouse', admin=adminApp({projectId}), dbAdmin=adminFirestore(admin), apps=[]
async function account(name, sign=true) {
 const sub=randomBytes(12).toString('hex'), app=initializeApp({projectId,apiKey:'demo-key'},sub); apps.push(app)
 const auth=getAuth(app); connectAuthEmulator(auth,'http://127.0.0.1:9099',{disableWarnings:true})
 const db=getFirestore(app); connectFirestoreEmulator(db,'127.0.0.1',port)
 if(sign) await signInWithCredential(auth,GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name})))
 return {auth,db,sub,name,uid:auth.currentUser?.uid}
}
const owner=await account('Owner'), editor=await account('Editor'), viewer=await account('Viewer'), outsider=await account('Outsider'), guest=await account('Guest',false), relay=await account('Relay',false)
await signInWithCustomToken(relay.auth,await adminAuth(admin).createCustomToken('trip-view-relay-v1'))
const id=randomBytes(10).toString('hex'), view=randomBytes(32).toString('base64url'), edit=randomBytes(32).toString('base64url')
const trip={owner:owner.uid,title:'分享測試',destination:'河內',startDate:'2027-01-02',sharing:'private',sharingVersion:2,revision:1,days:[{id:'day',title:'',lodging:'',notes:'',stops:[]}],places:[]}
const denied=p=>assert.rejects(p,{code:'permission-denied'})
let browser
const originalFetch=globalThis.fetch
try {
 await dbAdmin.doc(`trips/${id}`).set(trip)
 await dbAdmin.doc(`tripShareSettings/${id}`).set({viewLinkToken:view,editLinkToken:edit,revision:1,migrationNoticeSeenAt:null})
 await dbAdmin.doc(`tripEditLinks/${edit}`).set({tripId:id,ownerUid:owner.uid})
 await dbAdmin.doc(`tripViewLinks/${view}`).set({tripId:id,title:trip.title,destination:trip.destination,startDate:trip.startDate,days:trip.days,places:[],sourceRevision:1})
 for(const [actor,role] of [[editor,'edit'],[viewer,'view']]) {
  await dbAdmin.doc(`tripMembers/${id}_${actor.uid}`).set({tripId:id,uid:actor.uid,role,name:actor.name,photo:''})
  await dbAdmin.doc(`tripNicknames/${id}/users/${actor.uid}`).set({nickname:actor.name})
 }
 await dbAdmin.doc(`tripNicknames/${id}/users/${owner.uid}`).set({nickname:'Owner'})
 const settings=actor=>doc(actor.db,'tripShareSettings',id), request=actor=>doc(actor.db,'tripViewLookupRequests',id)
 await denied(getDocFromServer(settings(editor))); await denied(getDocFromServer(settings(viewer))); await denied(getDocFromServer(settings(outsider))); await denied(getDocFromServer(settings(guest)))
 await denied(getDocFromServer(settings(relay))); await denied(setDoc(request(outsider),{uid:outsider.uid,at:serverTimestamp()})); await denied(setDoc(request(guest),{uid:'guest',at:serverTimestamp()}))
 await denied(setDoc(request(editor),{uid:viewer.uid,at:serverTimestamp()}))
 await setDoc(request(editor),{uid:editor.uid,at:serverTimestamp()})
 await denied(setDoc(request(editor),{uid:editor.uid,at:serverTimestamp()}))
 await denied(setDoc(request(viewer),{uid:viewer.uid,at:serverTimestamp()}))
 assert.equal((await getDocFromServer(settings(relay))).data().viewLinkToken,view)
 await denied(getDocFromServer(request(editor)))
 await dbAdmin.doc(`tripViewLookupRequests/${id}`).set({uid:editor.uid,at:Timestamp.fromMillis(Date.now()-70000)})
 await denied(getDocFromServer(settings(relay)))
 await denied(setDoc(request(viewer),{uid:viewer.uid,at:serverTimestamp()}))
 await dbAdmin.doc(`tripViewLookupRequests/${id}`).set({uid:editor.uid,at:Timestamp.fromMillis(Date.now()-120000)})
 await denied(getDocFromServer(settings(relay)))
 await setDoc(request(viewer),{uid:viewer.uid,at:serverTimestamp()})
 await denied(getDocsFromServer(collection(guest.db,'tripWarehouseVotes',id,'entries')))
 await denied(getDocsFromServer(collection(outsider.db,'tripViewLinks')))
 assert.equal((await getDocFromServer(settings(owner))).data().editLinkToken,edit)

 const algorithm={name:'RSASSA-PKCS1-v1_5',hash:'SHA-256',modulusLength:2048,publicExponent:new Uint8Array([1,0,1])}
 const {privateKey,publicKey}=await crypto.subtle.generateKey(algorithm,true,['sign','verify'])
 const jwk={...await crypto.subtle.exportKey('jwk',publicKey),kid:'integration-key'}
 const encode=value=>Buffer.from(JSON.stringify(value)).toString('base64url'), now=Math.floor(Date.now()/1000)
 async function signedToken(uid) {
  const input=encode({alg:'RS256',kid:jwk.kid})+'.'+encode({aud:projectId,iss:'https://securetoken.google.com/'+projectId,exp:now+600,iat:now-1,auth_time:now-1,sub:uid,email_verified:true,firebase:{sign_in_provider:'google.com'}})
  return input+'.'+Buffer.from(await crypto.subtle.sign(algorithm,privateKey,new TextEncoder().encode(input))).toString('base64url')
 }
 const actorTokens=new Map()
 for(const actor of [editor,viewer]) actorTokens.set(await signedToken(actor.uid),await actor.auth.currentUser.getIdToken())
 const relayToken=await relay.auth.currentUser.getIdToken()
 globalThis.fetch=async (input,init={})=>{
  const url=new URL(String(input))
  if(url.hostname==='www.googleapis.com') return Response.json({keys:[jwk]})
  if(url.hostname==='securetoken.googleapis.com') return Response.json({id_token:relayToken,expires_in:3600})
  if(url.hostname==='127.0.0.1' && Number(url.port)===port) {
   const headers=new Headers(init.headers), bearer=headers.get('Authorization')?.slice(7)
   if(actorTokens.has(bearer)) headers.set('Authorization','Bearer '+actorTokens.get(bearer))
   return originalFetch(input,{...init,headers})
  }
  return originalFetch(input,init)
 }
 const workerEnv={SITE_ORIGIN:new URL(base).origin,FIREBASE_PROJECT:projectId,FIRESTORE_REST_ORIGIN:`http://127.0.0.1:${port}`,FIREBASE_WEB_API_KEY:'demo',TRIP_VIEW_RELAY_REFRESH:'demo',VIEW_SYNC_RATE:{limit:async()=>({success:true})}}
 const tokenFor=actor=>[...actorTokens.keys()].find(token=>JSON.parse(Buffer.from(token.split('.')[1],'base64url')).sub===actor.uid)
 const callWorker=actor=>worker.fetch(new Request(workerEnv.SITE_ORIGIN+'/member-view-link/'+id,{method:'POST',headers:{Origin:workerEnv.SITE_ORIGIN,Authorization:'Bearer '+tokenFor(actor)}}),workerEnv)
 const concurrent=await Promise.all([callWorker(editor),callWorker(viewer)])
 for(const response of concurrent) { assert.equal(response.status,200); assert.deepEqual(await response.json(),{viewToken:view}) }
 await dbAdmin.doc(`tripMembers/${id}_${viewer.uid}`).delete()
 assert.equal((await callWorker(viewer)).status,403)
 await dbAdmin.doc(`tripMembers/${id}_${viewer.uid}`).set({tripId:id,uid:viewer.uid,role:'view',name:viewer.name,photo:''})
 await dbAdmin.doc(`tripViewLookupRequests/${id}`).delete()

 browser=await chromium.launch()
 async function signedPage(actor,width) {
  const page=await browser.newPage({viewport:{width,height:width===360?800:844}}); await page.context().grantPermissions(['clipboard-read','clipboard-write'])
  await page.goto(base)
  await page.evaluate(async ({base,actor})=>{const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection; await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub:actor.sub,email:actor.sub+'@example.com',email_verified:true,name:actor.name})))},{base,actor:{sub:actor.sub,name:actor.name}})
  return page
 }
 const out=path.join(process.env.TEMP||'.','journey-share-evidence'); await mkdir(out,{recursive:true})
 const ownerPage=await signedPage(owner,390); await ownerPage.goto(base+'#trip/'+id+'/settings')
 const ownerPanel=ownerPage.getByRole('dialog',{name:'旅程設定'})
 await expect(ownerPanel.getByLabel('查看連結',{exact:true})).toHaveValue(new RegExp(`#shared/${id}/view/${view}$`))
 await expect(ownerPanel.getByLabel('編輯連結',{exact:true})).toHaveValue('••••••••••••')
 await ownerPanel.getByRole('button',{name:'顯示編輯連結'}).click()
 assert.match(await ownerPanel.getByLabel('編輯連結',{exact:true}).inputValue(),new RegExp(`edit=${edit}`))
 const viewUrl=await ownerPanel.getByLabel('查看連結',{exact:true}).inputValue()
 await ownerPanel.getByRole('button',{name:'重設連結'}).click()
 await ownerPage.getByRole('dialog',{name:'確認操作'}).getByRole('button',{name:'確認',exact:true}).click()
 await expect(ownerPanel.getByLabel('編輯連結',{exact:true})).toHaveValue('••••••••••••')
 const rotated=(await dbAdmin.doc(`tripShareSettings/${id}`).get()).data().editLinkToken
 assert.notEqual(rotated,edit)
 await denied(getDocFromServer(settings(editor))); await denied(getDocFromServer(settings(viewer)))
 await denied(getDocFromServer(doc(editor.db,'tripEditLinks',edit)))
 await ownerPage.screenshot({path:path.join(out,'owner-390.png')})
 for(const [actor,width] of [[editor,360],[viewer,390]]) {
  const page=await signedPage(actor,width)
  let calls=0
  await page.route('**/member-view-link/**',async route=>{
   calls++
   assert.match(route.request().headers().authorization || '',/^Bearer /)
   const signed=tokenFor(actor)
   const response=await worker.fetch(new Request(workerEnv.SITE_ORIGIN+'/member-view-link/'+id,{method:'POST',headers:{Origin:workerEnv.SITE_ORIGIN,Authorization:'Bearer '+signed}}),workerEnv)
   await route.fulfill({status:response.status,contentType:'application/json',body:await response.text()})
  })
  await page.goto(base+'#trip/'+id)
  await page.getByRole('button',{name:'旅伴管理'}).click()
  const dialog=page.getByRole('dialog',{name:'旅伴管理'})
  await dialog.getByRole('button',{name:'複製查看連結'}).click()
  await expect(dialog.locator('.app-toast')).toContainText('已複製查看連結。')
  assert.equal(calls,actor===editor ? 2 : 1)
  assert.equal((await dbAdmin.doc(`tripViewLookupRequests/${id}`).get()).data().uid,editor.uid)
  assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),viewUrl)
  assert.ok(!(await page.evaluate(()=>navigator.clipboard.readText())).includes(rotated))
  assert.equal(await dialog.getByLabel('編輯連結').count(),0)
  await page.screenshot({path:path.join(out,`${actor.name.toLowerCase()}-${width}.png`)})
  if(actor===viewer) {
   const stale=Timestamp.fromMillis(Date.now()-70000)
   await dbAdmin.doc(`tripViewLookupRequests/${id}`).update({at:stale})
   await dialog.getByRole('button',{name:'複製查看連結'}).click()
   await expect(dialog.locator('p[role=status]')).toContainText('查詢冷卻中')
   assert.equal((await dbAdmin.doc(`tripViewLookupRequests/${id}`).get()).data().at.toMillis(),stale.toMillis())
  }
  await page.goto(viewUrl); await expect(page.getByText('查看模式',{exact:true})).toBeVisible()
  await expect(page.getByRole('button',{name:'AI 匯入這一天'})).toHaveCount(0)
  await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'匯出這一天'}).click()
  await expect(page.getByRole('dialog',{name:'匯出這一天'})).toBeVisible()
  await page.close()
 }
 const anon=await browser.newPage({viewport:{width:360,height:800}})
 await anon.goto(viewUrl); await expect(anon.getByText('查看模式',{exact:true})).toBeVisible()
 await expect(anon.getByRole('button',{name:'AI 匯入這一天'})).toHaveCount(0)
 await anon.getByLabel('當日更多操作').click(); await anon.getByRole('button',{name:'匯出這一天'}).click()
 await expect(anon.getByRole('dialog',{name:'匯出這一天'})).toBeVisible(); await anon.screenshot({path:path.join(out,'anonymous-360.png')})
 await anon.goto(base+'?trip='+id+'&view='+view); await expect(anon.getByText('查看模式',{exact:true})).toBeVisible()
 await anon.goto(base+'?trip='+id+'&view=invalid'); await expect(anon.getByRole('heading',{name:'邀請連結不完整'})).toBeVisible()
 await dbAdmin.doc(`tripShareSettings/${id}`).update({viewLinkToken:null})
 await anon.goto(viewUrl); await expect(anon.getByRole('heading',{name:'連結已失效'})).toBeVisible()
 await dbAdmin.doc(`tripShareSettings/${id}`).update({viewLinkToken:id})
 await dbAdmin.doc(`tripViewLinks/${id}`).set({tripId:id,title:trip.title,destination:trip.destination,startDate:trip.startDate,days:trip.days,places:[],sourceRevision:1})
 await anon.goto(base+'?trip='+id); await expect(anon.getByText('查看模式',{exact:true})).toBeVisible()
 await dbAdmin.doc(`tripShareSettings/${id}`).update({viewLinkToken:null})
 await anon.reload(); await expect(anon.getByRole('heading',{name:'連結已失效'})).toBeVisible()
 await anon.close()
 console.log(`PASS member view link rules and browser roles; screenshots: ${out}`)
} finally { globalThis.fetch=originalFetch; if(browser) await browser.close(); await Promise.all(apps.map(deleteApp)); await deleteAdminApp(admin) }

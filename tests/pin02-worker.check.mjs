import assert from 'node:assert/strict'
import { parseMapLinks } from '../worker/ai/parsePlaces.mjs'
const original=globalThis.fetch,requests=[]
let redirects=new Map()
globalThis.fetch=async (url,options)=>{const key=String(url);requests.push({key,options});const target=redirects.get(key);if(target instanceof Error)throw target;if(target)return new Response(null,{status:302,headers:{location:target}});return new Response(null,{status:200})}
try {
 const short='https://maps.app.goo.gl/abcdefg',hop='https://www.google.com/maps/go/next',target='https://www.google.com/maps/place/Spot/@21,105,15z/data=!3d22!4d106'
 redirects=new Map([[short,hop],[hop,target]])
 let result=(await parseMapLinks([short]))[0];assert.equal(result.link,short);assert.equal(result.status,'place');assert.deepEqual(result.pin,[22,106]);assert.ok(requests.every(x=>x.options.redirect==='manual'&&x.options.signal))
 requests.length=0;redirects=new Map([[short,hop],[hop,'https://evil.example/maps/place/X']]);result=(await parseMapLinks([short]))[0];assert.equal(result.status,'unresolved');assert.equal(result.link,short);assert.deepEqual(requests.map(x=>x.key),[short,hop])
 requests.length=0;redirects=new Map([[short,hop],[hop,short]]);result=(await parseMapLinks([short]))[0];assert.equal(result.status,'unresolved');assert.ok(requests.length<=4)
 requests.length=0;redirects=new Map([[short,new Error('timeout')]]);result=(await parseMapLinks([short]))[0];assert.equal(result.status,'unresolved');assert.equal(result.link,short)
 redirects=new Map([[short,'https://www.google.com/maps/place/Test/@21.04,105.8,17z']]);result=(await parseMapLinks([short]))[0];assert.equal(result.status,'place');assert.deepEqual(result.pin,[21.04,105.8])
 redirects=new Map([[short,'https://www.google.com/maps/@21.03,105.85,17z']]);result=(await parseMapLinks([short]))[0];assert.equal(result.status,'unresolved');assert.deepEqual(result.pin,[21.03,105.85])
 const legacy='https://goo.gl/maps/abcde123';redirects=new Map([[legacy,'https://www.google.com/maps/place/Legacy/@21.05,105.9,17z']]);result=(await parseMapLinks([legacy]))[0];assert.equal(result.link,legacy);assert.deepEqual(result.pin,[21.05,105.9]);assert.equal((await parseMapLinks(['https://goo.gl/notmaps/abcde123']))[0].status,'invalid')
 const [search,query,unsafe,over]=await parseMapLinks(['https://www.google.com/maps/search/Coffee+Hanoi/@21,105,15z','https://www.google.com/maps/search/?query=@21,105','https://google.com.evil.test/maps/@21,105','https://www.google.com/maps/place/A/@91,105,15z'])
 assert.equal(search.status,'search');assert.equal(search.title,'Coffee Hanoi');assert.deepEqual(search.pin,[21,105]);assert.equal(query.status,'search');assert.ok(!query.pin);assert.equal(unsafe.status,'invalid');assert.equal(over.pin,null)
 console.log('PASS PIN-02 bounded redirects, host validation and pin priority')
} finally {globalThis.fetch=original}

import assert from 'node:assert/strict'
import { parseMapLinks } from '../worker/ai/parsePlaces.mjs'
const original=globalThis.fetch
const links=[
 ['https://maps.app.goo.gl/ni8uTgZXSpjce3Da7','https://www.google.com/maps/place/Bami+Bread/data=!4m2!3m1!1s0x3135ab005cc50f67:0xb7e9c53d7550f917!18m1!1e1'],
 ['https://maps.app.goo.gl/BJu4nAuTSCz4XfBf7','https://www.google.com/maps/place/Banh+Cuon/data=!4m2!3m1!1s0x3135abb9e407b5c5:0x25aeb4029c094866!18m1!1e1'],
 ['https://maps.app.goo.gl/withpin99','https://www.google.com/maps/place/A/@21.03,105.85,17z/data=!3d21.04!4d105.86'],
]
const calls=[]
globalThis.fetch=async (url,init)=>{calls.push({url:String(url),init});const target=links.find(([short])=>short===String(url));if(target)return new Response(null,{status:302,headers:{location:target[1]}});if(links.some(([,end])=>end===String(url)))return new Response(null,{status:200});throw Error('unexpected request '+url)}
try {
 const results=await parseMapLinks(links.map(([short])=>short))
 assert.deepEqual(results.map(x=>x.link),links.map(([short])=>short))
 assert.equal(results[0].status,'place');assert.equal(results[0].pin,null)
 assert.equal(results[1].status,'place');assert.equal(results[1].pin,null)
 assert.deepEqual(results[2].pin,[21.04,105.86])
 assert.equal(calls.length,6);assert.ok(calls.every(x=>x.init.method==='HEAD'&&x.init.redirect==='manual'&&x.init.signal))
 console.log('PASS realistic redirect URLs, absent coordinates, explicit pin precedence and bounded requests')
} finally {globalThis.fetch=original}

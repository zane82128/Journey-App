import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { setTimeout as delay } from 'node:timers/promises'
import { chromium,expect } from '@playwright/test'
const server=spawn(process.execPath,['node_modules/vite/bin/vite.js','preview','--host','127.0.0.1','--port','51984','--strictPort'],{stdio:'ignore',windowsHide:true})
let browser
try {
 for(let n=0;n<50;n++){try{if((await fetch('http://127.0.0.1:51984/')).ok)break}catch{}await delay(200);if(n===49)throw Error('preview unavailable')}
 browser=await chromium.launch();const page=await browser.newPage(),requests=[]
 await page.route(/^https?:\/\/(?!127\.0\.0\.1:51984\/)/,r=>r.abort());page.on('request',request=>requests.push(request.url()))
 await page.goto('http://127.0.0.1:51984/');await page.evaluate(async()=>navigator.serviceWorker.ready);await page.reload();await expect.poll(()=>page.evaluate(()=>!!navigator.serviceWorker.controller)).toBe(true)
 const cached=await page.evaluate(async()=>{const keys=await caches.keys();return (await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(r=>r.url)))).flat()})
 assert.ok(cached.length>0);assert.ok(!cached.some(url=>/DayRouteMap-|tile\.openstreetmap\.org/.test(url)));assert.ok(!requests.some(url=>/DayRouteMap-|tile\.openstreetmap\.org/.test(url)))
 console.log('PASS production PWA auto service worker, no map assets or tiles while off')
}finally{await browser?.close();server.kill()}

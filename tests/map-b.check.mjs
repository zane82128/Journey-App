import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir,readFile,readdir } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp,deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium,expect } from '@playwright/test'
const base=process.env.WAREHOUSE_TEST_URL,port=Number(process.env.WAREHOUSE_FIRESTORE_PORT||8181)
if(!base || process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`)throw Error('isolated emulator only')
const dir=path.join(process.env.TEMP,'journey-map-b-evidence');await mkdir(dir,{recursive:true})
const assetFiles=await readdir('dist/assets'), mapAssets=assetFiles.filter(s=>s.startsWith('DayRouteMap-'))
assert.ok(mapAssets.some(s=>s.endsWith('.js')) && mapAssets.some(s=>s.endsWith('.css')))
const sw=await readFile('dist/sw.js','utf8');for(const asset of mapAssets)assert.ok(!sw.includes(asset),'map asset in precache')
const app=initializeApp({projectId:'demo-warehouse'}),db=getFirestore(app),browser=await chromium.launch()
const pixel=Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr1sAAAAASUVORK5CYII=','base64')
const name=(id,time,placeId)=>({id,title:id,time,location:'',note:'',...(placeId?{placeId}:{})})
try{
 const page=await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'}), requests=[]
 page.on('request',r=>requests.push(r.url()))
 await page.route('https://tile.openstreetmap.org/**',route=>route.fulfill({status:200,contentType:'image/png',body:pixel}))
 await page.goto(base);await page.evaluate(async()=>{await navigator.serviceWorker.register(new URL('sw.js',document.baseURI));await navigator.serviceWorker.ready});await page.reload();await page.waitForFunction(()=>!!navigator.serviceWorker.controller)
 const cacheUrls=await page.evaluate(async()=>{const keys=await caches.keys();return (await Promise.all(keys.map(async k=>(await (await caches.open(k)).keys()).map(r=>r.url)))).flat()})
 assert.ok(!cacheUrls.some(url=>/DayRouteMap-|tile\.openstreetmap\.org/.test(url)));assert.ok(!requests.some(url=>/DayRouteMap-|tile\.openstreetmap\.org/.test(url)))
 // Dev-only source imports are absent in the built PWA; sign in via the emulator REST API.
 const key=randomBytes(10).toString('hex');const auth=await fetch('http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signInWithIdp?key=demo-key',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({postBody:`id_token=${encodeURIComponent(JSON.stringify({sub:key,email:key+'@example.com',email_verified:true,name:'Tester'}))}&providerId=google.com`,requestUri:'http://localhost',returnSecureToken:true,returnIdpCredential:true})}).then(r=>r.json());assert.ok(auth.localId)
 const id=randomBytes(10).toString('hex'),token=randomBytes(32).toString('base64url')
 const url1='https://www.google.com/maps/place/A/data=!3d21.02!4d105.84',url2='https://www.google.com/maps/place/B/data=!3d21.04!4d105.88'
 const places=[{id:'p1',name:'A',category:'other',address:'1 Main Street',mapUrl:url1,imageUrl:'',photoSource:'',mapPin:{lat:21.02,lng:105.84,sourceUrl:url1}},{id:'p2',name:'B',category:'other',address:'2 Main Street',mapUrl:url2,imageUrl:'',photoSource:'',mapPin:{lat:21.04,lng:105.88,sourceUrl:url2}}]
 const days=[{id:'d1',title:'Day one',lodging:'',notes:'',stops:[name('A','09:00','p1'),name('B','10:00','p2'),name('Missing','11:00')]},{id:'d2',title:'Day two',lodging:'',notes:'',stops:[name('B2','09:00','p2')]}]
 const trip={owner:auth.localId,title:'MAP-B',destination:'',startDate:'2027-01-01',sharing:'private',sharingVersion:2,revision:1,days,places}
 await db.doc(`trips/${id}`).set(trip);await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:token,editLinkToken:null,revision:1});await db.doc(`tripViewLinks/${token}`).set({tripId:id,title:trip.title,destination:'',startDate:trip.startDate,days,places,sourceRevision:1});await db.doc(`tripNicknames/${id}/users/${auth.localId}`).set({nickname:'Tester'})
 // Fresh pages at their final viewport: no inherited pan, zoom or storage state.
 async function freshScreenshot(width,height,live=false) {
  const view=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'})
  try {
   if(!live) await view.route('https://tile.openstreetmap.org/**',r=>r.fulfill({status:200,contentType:'image/png',body:pixel}))
   await view.goto(base+`#shared/${id}/view/${token}`)
   await view.getByRole('checkbox',{name:'\u986f\u793a\u4eca\u65e5\u8def\u7dda'}).check()
   await expect(view.locator('.route-map-marker')).toHaveCount(2);await expect(view.locator('.route-map-arrow')).toHaveCount(1)
   await view.evaluate(()=>{const map=document.querySelector('.route-map');window.scrollTo({top:window.scrollY+map.getBoundingClientRect().top-145,behavior:'instant'})})
   await view.waitForTimeout(250)
   const layout=await view.evaluate(()=>{const map=document.querySelector('.route-map').getBoundingClientRect(),nav=document.querySelector('.trip-section-nav').getBoundingClientRect();const nodes=[...document.querySelectorAll('.route-map-marker,.route-map-arrow')].map(x=>{const r=x.getBoundingClientRect();return {left:r.left,right:r.right,top:r.top,bottom:r.bottom}});return {map:{left:map.left,right:map.right,top:map.top,bottom:map.bottom},navTop:nav.top,nodes}})
   assert.equal(layout.nodes.length,3);assert.ok(layout.map.top>=0&&layout.map.bottom<=layout.navTop,JSON.stringify(layout))
   for(const node of layout.nodes)assert.ok(node.left>=layout.map.left&&node.right<=layout.map.right&&node.top>=layout.map.top&&node.bottom<=layout.map.bottom,JSON.stringify(layout))
   if(live) await expect.poll(()=>view.locator('img.leaflet-tile').evaluateAll(nodes=>nodes.some(n=>n.complete&&n.naturalWidth>1)),{timeout:10000}).toBe(true)
   await view.evaluate(label=>{const badge=document.createElement('div');badge.textContent=label;Object.assign(badge.style,{position:'fixed',top:'4px',right:'4px',zIndex:'99999',background:'#111',color:'#fff',padding:'4px 8px',font:'bold 12px sans-serif'});document.body.append(badge)},live?'LIVE OSM TILES':'MOCK OSM TILES')
   const file=path.join(dir,`${width}-fresh-${live?'live-osm':'mock'}.png`);await view.screenshot({path:file});console.log('FRESH',live?'live':'mock',width,JSON.stringify(layout),file)
  } finally {await view.close()}
 }
 await freshScreenshot(360,800);await freshScreenshot(390,844)
 try {await freshScreenshot(390,844,true)} catch(error) {console.log('LIVE OSM unavailable:',String(error.message).split('\n')[0])}
 // Anonymous projection confirms the actual production PWA map path.
 await page.goto(base+`#shared/${id}/view/${token}`);await expect(page.getByText('\u67e5\u770b\u6a21\u5f0f')).toBeVisible()
 const toggle=page.getByRole('checkbox',{name:'\u986f\u793a\u4eca\u65e5\u8def\u7dda'});await expect(toggle).not.toBeChecked();assert.ok(!requests.some(url=>/DayRouteMap-|tile\.openstreetmap\.org/.test(url)))
 await toggle.check();await expect(page.locator('.route-map-marker')).toHaveCount(2);await expect(page.locator('.route-map-arrow')).toHaveCount(1);await expect(page.getByText(/1 \u500b\u884c\u7a0b\u9805\u76ee\u7f3a\u5c11\u5ea7\u6a19/)).toBeVisible();await expect(page.locator('.leaflet-control-attribution')).toContainText('OpenStreetMap')
 await expect.poll(()=>requests.some(url=>/tile\.openstreetmap\.org/.test(url))).toBe(true);assert.ok(requests.some(url=>/DayRouteMap-.*\.js/.test(url)))
 const marker=page.locator('.route-map-marker').first(),map=page.locator('.route-map');assert.equal(await map.evaluate(el=>el.classList.contains('leaflet-grab')),false)
 const before=await marker.boundingBox(),mapbox=await map.boundingBox();await page.mouse.move(mapbox.x+mapbox.width*.6,mapbox.y+mapbox.height*.6);await page.mouse.down();await page.mouse.move(mapbox.x+mapbox.width*.7,mapbox.y+mapbox.height*.6,{steps:5});await page.mouse.up();const locked=await marker.boundingBox();assert.ok(Math.abs(before.x-locked.x)<2)
 await page.getByRole('button',{name:'\u9ede\u4e00\u4e0b\u555f\u7528\u5730\u5716\u64cd\u4f5c'}).click();assert.equal(await map.evaluate(el=>el.classList.contains('leaflet-grab')),true)
 for(const [w,h] of [[360,800],[390,844]]){await page.setViewportSize({width:w,height:h});await map.scrollIntoViewIfNeeded();await page.screenshot({path:path.join(dir,`${w}-map.png`)});assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth),true)}
 const arrow=page.locator('.route-map-arrow span');const angle=await arrow.evaluate(el=>parseFloat(el.style.transform.match(/-?[\d.]+/)[0]));assert.ok(angle>35&&angle<85,`angle ${angle}`);const dimensions=await arrow.boundingBox();await page.locator('.leaflet-control-zoom-in').click();const dimensions2=await arrow.boundingBox();assert.ok(Math.abs(dimensions.width-dimensions2.width)<1&&Math.abs(dimensions.height-dimensions2.height)<1)
 const route=page.getByRole('link',{name:'\u5728 Google Maps \u770b\u4eca\u65e5\u8def\u7dda'});let params=new URL(await route.getAttribute('href')).searchParams;assert.equal(params.get('origin'),'1 Main Street');assert.equal(params.get('destination'),'2 Main Street')
 await page.getByRole('button',{name:'\u4e0b\u4e00\u5929'}).click();await expect(page.locator('.route-map-marker')).toHaveCount(1);await expect(page.locator('.route-map-arrow')).toHaveCount(0);await expect(page.getByRole('button',{name:'\u9ede\u4e00\u4e0b\u555f\u7528\u5730\u5716\u64cd\u4f5c'})).toBeVisible()
 console.log('PASS map-b PWA default off, map, attribution, drag, arrows, day and A',dir)
}finally{await browser.close();await deleteApp(app)}

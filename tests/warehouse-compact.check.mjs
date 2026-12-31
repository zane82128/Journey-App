import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'
const base=process.env.WAREHOUSE_TEST_URL, port=Number(process.env.WAREHOUSE_FIRESTORE_PORT||8181)
if(!base || process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator required')
const dir=path.join(process.env.TEMP,'journey-rf02-evidence'); await mkdir(dir,{recursive:true})
const app=initializeApp({projectId:'demo-warehouse'}),db=getFirestore(app),browser=await chromium.launch(),baseline=process.env.RF02_BASELINE==='1'
try {
 const page=await browser.newPage({viewport:{width:360,height:800},reducedMotion:'reduce'}); await page.goto(base)
 const uid=await page.evaluate(async base=>{const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection; if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only'); const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Tester'}))); return auth.currentUser.uid},base)
 const id=randomBytes(10).toString('hex'),places=Array.from({length:12},(_,i)=>({id:`p${i}`,name:i===0?'\u8d85\u9577\u5730\u9ede\u540d\u7a31 Bami Bread Hanoi very very long name':`Place ${i}`,category:'restaurant',address:'',mapUrl:`https://maps.app.goo.gl/abcde${i}0000`,imageUrl:'',photoSource:'',...(i===1?{visited:true}:{})}))
 const days=[{id:'d1',title:'',lodging:'',notes:'',stops:[{id:'s1',title:'Place 2',time:'',location:'',note:'',placeId:'p2'}]}]
 await db.doc(`trips/${id}`).set({owner:uid,title:'RF02',destination:'',startDate:'',sharing:'private',sharingVersion:2,revision:1,days,places})
 await db.doc(`tripNicknames/${id}/users/${uid}`).set({nickname:'Tester'})
 await page.goto(base+'#trip/'+id); await page.getByRole('button',{name:'\u65c5\u7a0b\u80cc\u666f\u8cc7\u6599'}).click(); const cards=page.locator('.trip-guide-card'); await expect(cards).toHaveCount(12)
 const measures={}
 for (const [width,height] of [[360,800],[390,844]]) {
  await page.setViewportSize({width,height}); await page.evaluate(()=>{const g=document.querySelector('.trip-guide-grid');window.scrollTo({top:window.scrollY+g.getBoundingClientRect().top-2,behavior:'instant'})}); await page.waitForTimeout(300)
  measures[width]=await page.evaluate(()=>{const cards=[...document.querySelectorAll('.trip-guide-card')];const limit=document.querySelector('.trip-section-nav').getBoundingClientRect().top; return {visible:cards.filter(c=>{const r=c.getBoundingClientRect();return r.top>=0&&r.bottom<=limit}).length,limit,height:cards[0].getBoundingClientRect().height,scroll:document.documentElement.scrollWidth,viewport:innerWidth}})
  await page.screenshot({path:path.join(dir,`${width}-${baseline?'before':'after'}.png`)})
  assert.ok(measures[width].scroll<=width)
  if(!baseline) {
   for(const card of await cards.all()) { const layout=await card.evaluate(el=>{const name=el.querySelector('.warehouse-card-name').getBoundingClientRect(),meta=el.querySelector('.warehouse-card-meta')?.getBoundingClientRect(),buttons=[...el.querySelectorAll('.warehouse-vote-wrap button')].map(x=>x.getBoundingClientRect());return {nameY:name.y,metaY:meta?.y,tops:buttons.map(b=>b.top),sizes:buttons.map(b=>[b.width,b.height]),card:el.getBoundingClientRect().height}}); assert.ok(!layout.metaY||Math.abs(layout.metaY-layout.nameY)<8); assert.equal(new Set(layout.tops).size,1); assert.ok(layout.sizes.every(([w,h])=>w>=44&&h>=44)) }
   await expect(cards.nth(1).locator('.warehouse-card-meta')).toContainText('\u5df2\u53bb\u904e'); await expect(cards.nth(2).locator('.warehouse-card-meta')).toContainText('\u5df2\u6392\u5165')
   await expect(cards.nth(0).locator('.warehouse-card-meta')).toHaveCount(0)
  }
 }
 if(baseline) await writeFile(path.join(dir,'baseline.json'),JSON.stringify(measures))
 else {const before=JSON.parse(await readFile(path.join(dir,'baseline.json'),'utf8').catch(()=>'{"360":{"height":109.140625},"390":{"height":109.140625}}'));for(const width of [360,390]) {before[width].visible=Math.floor((measures[width].limit-2+9.6)/(before[width].height+9.6));assert.ok(measures[width].visible>before[width].visible,JSON.stringify({before,measures}));assert.ok(measures[width].height<before[width].height)};const vote=cards.first().getByRole('button',{name:'\u60f3\u53bb 0',exact:true});await vote.click();await expect(cards.first().getByRole('button',{name:'\u60f3\u53bb 1',exact:true})).toHaveAttribute('aria-pressed','true');console.log('PASS RF02',JSON.stringify({before,after:measures}),dir)}
} finally {await browser.close();await deleteApp(app)}

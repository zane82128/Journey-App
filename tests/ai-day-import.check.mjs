import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181)
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator only')
const base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
const out=path.join(process.env.TEMP || process.env.TMP || '.', 'journey-day-import-evidence')
await mkdir(out,{recursive:true})
const app=initializeApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 const owner=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Day owner'})))
  return auth.currentUser.uid
 },base)
 const id=randomBytes(10).toString('hex')
 const day={id:'day1',title:'',lodging:'原住宿',notes:'原備註',stops:[]}
 await db.doc(`trips/${id}`).set({owner,title:'Day import fixture',destination:'河內',startDate:'2027-01-02',sharing:'private',sharingVersion:2,revision:1,days:[day],places:[]})
 const editToken=randomBytes(32).toString('base64url')
 await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:null,editLinkToken:editToken,revision:1})
 await db.doc(`tripEditLinks/${editToken}`).set({tripId:id,ownerUid:owner})
 await db.doc(`tripInvitePreviews/${editToken}`).set({tripId:id,title:'Day import fixture',inviter:'Day owner'})
 await db.doc(`tripNicknames/${id}/users/${owner}`).set({nickname:'測試'})
 const names=['早餐店','歷史博物館','城市公園','午餐店','湖邊散步','咖啡店','夜市晚餐']
 const times=['08:30','上午','11:00','12:30','下午','17:30','19:30']
 const urls=['https://maps.app.goo.gl/abcdefg','https://maps.app.goo.gl/hijklmn','https://www.google.com/maps/place/example']
 const text=names.map((name,index)=>`${times[index]} ${name}${index===0?' '+urls[0]:index===3?' '+urls[1]:index===6?' '+urls[2]:''}`).join('\n')
 let status=200, calls=0, multi=false
 const plan=()=>({title:'測試',destination:'河內',startDate:multi?'2027-01-03':'2027-01-02',warnings:[],days:(multi?[names.slice(0,3),names.slice(3)]:[names]).map(group=>({title:'',lodging:'',notes:'',stops:group.map(title=>({title,time:times[names.indexOf(title)],location:title==='城市公園'?'https://maps.app.goo.gl/bogus123':'',note:'',category:'other'}))}))})
 await page.route('**/import',route=>{calls++; return status===200 ? route.fulfill({status:200,json:{plan:plan()}}) : route.fulfill({status,headers:{'Retry-After':'1'},json:{error:'PROVIDER_RATE_LIMITED'}})})
 const read=async()=> (await db.doc(`trips/${id}`).get()).data()
 const activities=async()=> (await db.collection(`tripActivities/${id}/entries`).get()).docs.map(doc=>doc.data())
 const linkChecks=await page.evaluate(async base=>{
  const {prepareDayImport}=await import(base+'src/features/ai/dayImport.ts')
  const stops=[{id:'a',title:'甲地點',time:'',location:'',note:''}]
  const ambiguous=prepareDayImport('連結 https://maps.app.goo.gl/abcdefg',stops).links[0].stopId
  try { prepareDayImport('https://maps.google.com/?q=test',stops); return {ambiguous,unsupported:false} } catch { return {ambiguous,unsupported:true} }
 },base)
 assert.deepEqual(linkChecks,{ambiguous:'',unsupported:true})
 await page.goto(base+'#trips')
 const homeImport=page.getByRole('button',{name:'AI 匯入行程'})
 await expect(homeImport).toContainText('AI 匯入')
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await homeImport.click()
 await page.getByLabel('旅遊筆記').fill(text)
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('heading',{name:'匯入預覽'})).toBeVisible()
 await page.getByRole('button',{name:'關閉 AI 匯入'}).click()
 assert.equal((await read()).revision,1)
 calls=0
 await page.goto(base+'#trip/'+id)
 async function open() { await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click(); await expect(page.getByRole('dialog',{name:'AI 匯入這一天'})).toBeVisible() }
 await page.getByLabel('當日更多操作').click()
 await expect(page.getByRole('button',{name:'AI 匯入這一天'})).toBeVisible()
 for(const [width,height,label] of [[360,800,'mobile'],[1280,900,'desktop']]) { await page.setViewportSize({width,height}); await page.screenshot({path:path.join(out,`${label}-entry.png`)}) }
 await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByLabel('貼上這一天的行程').fill(text)
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('heading',{name:'匯入預覽'})).toBeVisible()
 assert.equal(calls,1)
 for(let i=1;i<=3;i++) assert.notEqual(await page.getByLabel(`連結 ${i} 指定項目`).inputValue(),'')
 for(const [width,height,label] of [[360,800,'mobile'],[1280,900,'desktop']]) { await page.setViewportSize({width,height}); await page.screenshot({path:path.join(out,`${label}-preview.png`)}) }
 await page.getByRole('button',{name:'套用到 Day 1（7 筆）'}).click()
 await expect.poll(async()=>(await read()).revision).toBe(2)
 let saved=await read()
 assert.equal(saved.days[0].stops.length,7); assert.equal(saved.days[0].lodging,'原住宿'); assert.equal(saved.days[0].notes,'原備註')
 assert.deepEqual(saved.days[0].stops.filter(stop=>stop.mapUrl).map(stop=>stop.mapUrl),urls)
 assert.ok(!JSON.stringify(saved.days).includes('bogus123'))
 assert.equal(saved.days[0].stops[1].time,'上午')
 assert.match((await activities())[0].summary,/AI 匯入 Day 1、附加、7 筆/)
 await page.reload(); await expect(page.locator('.planner-timeline:visible').getByText('歷史博物館',{exact:true})).toBeVisible()
 await open(); await page.getByLabel('貼上這一天的行程').fill(text); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await page.getByLabel('時間 2').fill('09:20'); await page.getByRole('button',{name:'移除項目 3'}).click()
 await page.getByRole('button',{name:'取消',exact:true}).click()
 assert.equal((await read()).revision,2); assert.equal((await activities()).length,1)
 await open(); multi=true; await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByLabel('待確認事項')).toContainText('包含多天')
 await expect(page.getByLabel('待確認事項')).toContainText('日期與所選日期')
 await page.getByLabel('時間 2').fill('09:20'); await page.getByRole('button',{name:'移除項目 3'}).click()
 await page.getByRole('button',{name:'取代這一天'}).click(); await page.getByRole('button',{name:'套用到 Day 1（6 筆）'}).click()
 const confirmation=page.getByRole('dialog',{name:'確認操作'})
 await expect(confirmation).toContainText('移除 7 筆'); await confirmation.getByRole('button',{name:'取消'}).click()
 assert.equal((await read()).revision,2)
 await page.getByRole('button',{name:'套用到 Day 1（6 筆）'}).click(); await confirmation.getByRole('button',{name:'確認'}).click()
 await expect.poll(async()=>(await read()).revision).toBe(3)
 saved=await read(); assert.equal(saved.days[0].stops.length,6); assert.equal(saved.days[0].stops[1].time,'09:20'); assert.equal((await activities()).length,2)
 assert.deepEqual(saved.days[0].stops.filter(stop=>stop.mapUrl).map(stop=>stop.mapUrl),urls)
 assert.match((await activities()).find(item=>item.revision===3).summary,/取代、6 筆/)
 multi=false; await open(); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await db.doc(`trips/${id}`).update({revision:4,title:'collaborator changed'})
 await page.waitForTimeout(500)
 await page.getByRole('button',{name:'套用到 Day 1（7 筆）'}).click()
 await expect(page.getByRole('alert')).toContainText('旅程已有更新')
 assert.equal((await read()).revision,4); assert.equal((await activities()).length,2)
 await page.getByRole('button',{name:'取消',exact:true}).click()
 status=429; await open(); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('alert')).toContainText('原文仍保留')
 await expect(page.getByLabel('貼上這一天的行程')).toHaveValue(text)
 await page.getByRole('button',{name:'手動新增'}).click()
 await expect(page.getByRole('dialog',{name:'新增行程項目'})).toBeVisible()
 assert.equal((await read()).revision,4)
 const viewer=await browser.newPage()
 await viewer.goto(base)
 const viewerUid=await viewer.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Viewer'}))); return auth.currentUser.uid
 },base)
 await db.doc(`tripMembers/${id}_${viewerUid}`).set({tripId:id,uid:viewerUid,role:'view',name:'Viewer',photo:''})
 await viewer.goto(base+'#trip/'+id)
 await expect(viewer.getByRole('button',{name:'AI 匯入這一天'})).toHaveCount(0)
 const denied=await viewer.evaluate(async ({base,id})=>{
  const {updateTrip,parseTrip}=await import(base+'src/features/trips/trips.ts')
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const trip=parseTrip(id,(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data())
  trip.days[0].stops=[]
  try { await updateTrip(trip,{dayImport:{dayId:trip.days[0].id,mode:'replace',count:1}}); return '' } catch (error) { return error.code || error.message }
 },{base,id})
 assert.equal(denied,'permission-denied'); assert.equal((await read()).revision,4)
 await viewer.close()
 const editor=await browser.newPage()
 await editor.goto(base)
 const editorUid=await editor.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Editor'}))); return auth.currentUser.uid
 },base)
 await db.doc(`tripMembers/${id}_${editorUid}`).set({tripId:id,uid:editorUid,role:'edit',name:'Editor',photo:''})
 await db.doc(`tripNicknames/${id}/users/${editorUid}`).set({nickname:'Editor'})
 await editor.route('**/import',route=>route.fulfill({status:200,json:{plan:plan()}}))
 await editor.route('**/sync-trip-view/**',route=>route.fulfill({status:200,json:{}}))
 await editor.goto(base+'#trip/'+id)
 await editor.getByLabel('當日更多操作').click()
 await editor.getByRole('button',{name:'AI 匯入這一天'}).click()
 await editor.getByLabel('貼上這一天的行程').fill(text)
 await editor.getByRole('button',{name:'AI 整理',exact:true}).click()
 await editor.getByRole('button',{name:'套用到 Day 1（7 筆）'}).click()
 await expect.poll(async()=>(await read()).revision).toBe(5)
 assert.equal((await read()).days[0].stops.length,13)
 assert.equal((await activities()).length,3)
 assert.match((await activities()).find(item=>item.revision===5).summary,/附加、7 筆/)
 await editor.close()
 console.log(`PASS single-day import, atomicity and roles; screenshots: ${out}`)
} finally { await browser.close(); await deleteApp(app) }

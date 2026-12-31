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
const out=path.join(process.env.TEMP || process.env.TMP || '.', 'journey-day-export-evidence')
await mkdir(out,{recursive:true})
const app=initializeApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 await page.goto(base)
 const owner=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
  const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Owner'}))); return auth.currentUser.uid
 },base)
 const id=randomBytes(10).toString('hex'), token=randomBytes(32).toString('base64url'), editToken=randomBytes(32).toString('base64url')
 const place={id:'place1',name:'景點',category:'attraction',address:'真實地址',mapUrl:'https://maps.app.goo.gl/abcdefg',imageUrl:'',photoSource:''}
 const day1={id:'d1',title:'第一天',lodging:'第一晚',notes:'另一日備註',stops:[{id:'other',title:'另一日行程',time:'08:00',location:'',note:''}]}
 const day2={id:'d2',title:'第二天',lodging:'河內住宿\n第二行',notes:'當日備註 · 含分隔符',stops:[
  {id:'late',title:'下午活動',time:'下午',location:'',note:'晚點',placeId:'place1',mapUrl:'https://maps.app.goo.gl/unique999',category:'attraction'},
  {id:'morning',title:'早餐 · 麵包',time:'上午',location:'',note:'第一行\n第二行',mapUrl:'https://maps.app.goo.gl/hijklmn'},
  {id:'clock',title:'定時活動',time:'10:30',location:'地點',note:'備註 · 文字'}]}
 const day3={id:'d3',title:'空白日',lodging:'',notes:'',stops:[]}
 const otherId=randomBytes(10).toString('hex')
 const trip={owner,title:'匯出測試',destination:'河內',startDate:'2027-01-02',sharing:'private',sharingVersion:2,revision:1,days:[day1,day2,day3],places:[place]}
 await db.doc(`trips/${id}`).set(trip)
 const otherTrip=structuredClone(trip); otherTrip.places[0].id='place2'; otherTrip.days[1].stops[0].placeId='place2'; otherTrip.days[1].stops[0].mapUrl='https://maps.app.goo.gl/different999'
 await db.doc(`trips/${otherId}`).set(otherTrip)
 await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:token,editLinkToken:editToken,revision:1})
 await db.doc(`tripEditLinks/${editToken}`).set({tripId:id,ownerUid:owner})
 await db.doc(`tripInvitePreviews/${editToken}`).set({tripId:id,title:trip.title,inviter:'Owner'})
 await db.doc(`tripViewLinks/${token}`).set({tripId:id,title:trip.title,destination:trip.destination,startDate:trip.startDate,days:trip.days,places:trip.places,sourceRevision:1})
 await db.doc(`tripNicknames/${id}/users/${owner}`).set({nickname:'Owner'})
 const read=async()=> (await db.doc(`trips/${id}`).get()).data()
 let aiCalls=0
 await page.route('**/import',route=>{aiCalls++;return route.fulfill({status:503,json:{error:'AI_UNAVAILABLE'}})})
 await page.goto(base+'#trip/'+id)
 await page.getByRole('button',{name:'下一天'}).click()
 const pure=await page.evaluate(async ({base,id})=>{
  const {dayExportText,itineraryText}=await import(base+'src/features/trips/tripExport.ts')
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const trip=parseTrip(id,(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data())
  const text=dayExportText(trip,'d2'), empty=dayExportText(trip,'d3')
  const longTrip={...trip,days:trip.days.map(day=>day.id==='d2'?{...day,notes:'長'.repeat(8000)}:day)}
  const longText=dayExportText(longTrip,'d2')
  return {text,empty,filtered:itineraryText(trip,'d2'),longLength:longText.length}
 },{base,id})
 assert.match(pure.filtered,/Day 2 · 2027-01-03/); assert.doesNotMatch(pure.filtered,/另一日行程/)
 assert.equal(pure.text,pure.filtered); assert.doesNotMatch(pure.text,/單日匯入資料 v1|"version"/)
 assert.match(pure.empty,/Day 3 · 2027-01-04/)
 assert.ok(pure.longLength>6000)
 await page.getByLabel('當日更多操作').click()
 await page.getByRole('button',{name:'匯出這一天'}).click()
 const sheet=page.getByRole('dialog',{name:'匯出這一天'})
 await expect(sheet).toBeVisible()
 assert.equal(await sheet.getByLabel('單日匯出內容').inputValue(),pure.text)
 await page.waitForTimeout(500)
 for(const [width,height,label] of [[360,800,'mobile'],[1280,900,'desktop']]) {await page.setViewportSize({width,height});await page.screenshot({path:path.join(out,`${label}-export.png`)})}
 await sheet.getByRole('button',{name:'複製這一天'}).click()
 await expect(page.getByRole('status').filter({hasText:'已複製這一天'})).toBeVisible()
 const clipboard=await page.evaluate(()=>navigator.clipboard.readText())
 assert.equal(clipboard.replaceAll('\r\n','\n'),pure.text)
 const proof=await page.evaluate(async ({base,id,otherId})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const {dayExportText}=await import(base+'src/features/trips/tripExport.ts')
  const {verifiedDay,pasteDay}=await import(base+'src/features/trips/dayClipboard.ts')
  const load=async key=>parseTrip(key,(await firestore.getDocFromServer(firestore.doc(db,'trips',key))).data())
  const a=await load(id), b=await load(otherId), pasted=await pasteDay()
  return {receipt:pasted.receipt, same:!!verifiedDay(pasted.receipt,a,pasted.text), other:!!verifiedDay(pasted.receipt,b,pasted.text), identical:dayExportText(a,'d2')===dayExportText(b,'d2')}
 },{base,id,otherId})
 assert.match(proof.receipt,/^[0-9a-f-]{36}$/); assert.equal(proof.identical,true); assert.equal(proof.same,true); assert.equal(proof.other,false)
 await expect(page.getByLabel('當日更多操作')).toBeFocused()
 assert.equal((await read()).revision,1)
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByRole('button',{name:'貼上剛複製的這一天'}).click()
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByText('已辨識這趟旅程的單日匯出，無須 AI。',{exact:false})).toBeVisible()
 assert.equal(aiCalls,0)
 await page.getByRole('button',{name:'取代這一天'}).click()
 await page.getByRole('button',{name:'套用到 Day 2（3 筆）'}).click()
 const confirmation=page.getByRole('dialog',{name:'確認操作'})
 await expect(confirmation).toContainText('住宿與備註')
 await page.waitForTimeout(500)
 for(const [width,height,label] of [[360,800,'mobile'],[1280,900,'desktop']]) {await page.setViewportSize({width,height});await page.screenshot({path:path.join(out,`${label}-replace.png`)})}
 await confirmation.getByRole('button',{name:'確認'}).click()
 await expect.poll(async()=>(await read()).revision).toBe(2)
 const saved=await read()
 assert.deepEqual(saved.days[0],day1); assert.deepEqual(saved.days[2],day3)
 assert.deepEqual(saved.days[1],day2)
 assert.equal((await db.collection(`tripActivities/${id}/entries`).get()).size,1)
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByLabel('貼上這一天的行程').fill('一般自由文字，需要 AI 解析')
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('alert')).toContainText('原文仍保留')
 assert.equal(aiCalls,1)
 await page.getByRole('button',{name:'關閉單日匯入'}).click()
 // An empty day is also a valid lossless replacement.
 await page.getByRole('button',{name:'下一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'匯出這一天'}).click()
 await page.getByRole('button',{name:'複製這一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByRole('button',{name:'貼上剛複製的這一天'}).click(); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await page.getByRole('button',{name:'取代這一天'}).click(); await page.getByRole('button',{name:'套用到 Day 3（0 筆）'}).click()
 await expect.poll(async()=>(await read()).revision).toBe(3)
 assert.deepEqual((await read()).days[2],day3); assert.equal(aiCalls,1)
 // Re-copy Day 2 and paste it into another trip with identical visible text.
 await page.getByRole('button',{name:'上一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'匯出這一天'}).click()
 await page.getByRole('button',{name:'複製這一天'}).click()
 await page.goto(base+'#trip/'+otherId); await page.getByRole('button',{name:'下一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByRole('button',{name:'貼上剛複製的這一天'}).click(); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByText('已辨識欄位標示的單日文字，無須 AI；只匯入文字中列出的內容，不連結原地點。')).toBeVisible()
 assert.equal(aiCalls,1); assert.equal((await db.doc(`trips/${otherId}`).get()).data().revision,1)
 await page.getByRole('button',{name:'關閉單日匯入'}).click()
 const viewer=await browser.newPage({viewport:{width:360,height:800}})
 await viewer.context().grantPermissions(['clipboard-read','clipboard-write'])
 await viewer.goto(base)
 const viewerUid=await viewer.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID();await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Viewer'})));return auth.currentUser.uid
 },base)
 await db.doc(`tripMembers/${id}_${viewerUid}`).set({tripId:id,uid:viewerUid,role:'view',name:'Viewer',photo:''})
 await viewer.goto(base+'#trip/'+id); await viewer.getByRole('button',{name:'下一天'}).click()
 await viewer.getByLabel('當日更多操作').click(); await expect(viewer.getByRole('button',{name:'AI 匯入這一天'})).toHaveCount(0)
 await viewer.getByRole('button',{name:'匯出這一天'}).click(); await viewer.getByRole('button',{name:'複製這一天'}).click()
 await expect(viewer.getByRole('status').filter({hasText:'已複製這一天'})).toBeVisible()
 assert.match(await viewer.evaluate(()=>navigator.clipboard.readText()),/Day 2/)
 await viewer.close()
 const editor=await browser.newPage({viewport:{width:360,height:800}})
 await editor.goto(base)
 const editorUid=await editor.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID();await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Editor'})));return auth.currentUser.uid
 },base)
 await db.doc(`tripMembers/${id}_${editorUid}`).set({tripId:id,uid:editorUid,role:'edit',name:'Editor',photo:''})
 await db.doc(`tripNicknames/${id}/users/${editorUid}`).set({nickname:'Editor'})
 await editor.goto(base+'#trip/'+id); await editor.getByRole('button',{name:'下一天'}).click()
 await editor.getByLabel('當日更多操作').click(); await expect(editor.getByRole('button',{name:'AI 匯入這一天'})).toBeVisible()
 await editor.getByRole('button',{name:'匯出這一天'}).click(); await expect(editor.getByLabel('單日匯出內容')).toHaveValue(/Day 2/)
 await editor.getByRole('button',{name:'關閉單日匯出'}).click(); await editor.close()
 const shared=await browser.newPage({viewport:{width:360,height:800}})
 await shared.context().grantPermissions(['clipboard-read','clipboard-write'])
 await shared.goto(`${base}?trip=${id}&view=${token}`); await shared.getByRole('button',{name:'下一天'}).click()
 await shared.getByLabel('當日更多操作').click(); await expect(shared.getByRole('button',{name:'AI 匯入這一天'})).toHaveCount(0)
 await shared.getByRole('button',{name:'匯出這一天'}).click(); await shared.getByRole('button',{name:'複製這一天'}).click()
 assert.match(await shared.evaluate(()=>navigator.clipboard.readText()),/Day 2/)
 await shared.close()
 assert.equal((await read()).revision,3)
 console.log(`PASS day export, exact round trip, clipboard and viewer; screenshots: ${out}`)
} finally { await browser.close(); await deleteApp(app) }

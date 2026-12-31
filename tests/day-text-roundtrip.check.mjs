import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181), base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator only')
const app=initializeApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 const owner=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
  const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Owner'}))); return auth.currentUser.uid
 },base)
 const id=randomBytes(10).toString('hex'), editToken=randomBytes(32).toString('base64url')
 const place={id:'source-place',name:'地點',category:'attraction',address:'地址 · 第一行\n第二行',mapUrl:'https://maps.app.goo.gl/abcdefg',imageUrl:'',photoSource:''}
 const target={id:'target',title:'舊標題',lodging:'舊住宿',notes:'舊備註',stops:[{id:'old',title:'舊項目',time:'',location:'',note:''}]}
 const source={id:'source',title:'標題 · 換行\n第二行',lodging:'旅館 · A\n第二行',notes:'備註\n【本日結束】 · 原文',stopOrder:'manual',stops:[
  {id:'linked',title:'早餐 · 麵包',time:'上午',location:'不應借用',note:'第一行\n【項目】 · 第二行',placeId:'source-place',mapUrl:'https://maps.app.goo.gl/hidden999',category:'restaurant'},
  {id:'timed',title:'搭車',time:'15:20–16:10',location:'地點 · B',note:'路上備註',mapUrl:'https://maps.app.goo.gl/hijklmn'}]}
 const trip={owner,title:'文字測試',destination:'河內',startDate:'2027-01-02',sharing:'private',sharingVersion:2,revision:1,days:[target,source],places:[place]}
 await db.doc(`trips/${id}`).set(trip)
 await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:null,editLinkToken:editToken,revision:1})
 await db.doc(`tripEditLinks/${editToken}`).set({tripId:id,ownerUid:owner})
 await db.doc(`tripInvitePreviews/${editToken}`).set({tripId:id,title:trip.title,inviter:'Owner'})
 await db.doc(`tripNicknames/${id}/users/${owner}`).set({nickname:'Owner'})
 let aiCalls=0
 await page.route('**/import',route=>{aiCalls++;return route.fulfill({status:503,json:{error:'AI_UNAVAILABLE'}})})
 await page.goto(base+'#trip/'+id); await page.getByRole('button',{name:'下一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'匯出這一天'}).click()
 const exported=await page.getByLabel('單日匯出內容').inputValue()
 assert.match(exported,/【旅程文字匯出 1】/); assert.ok(!exported.includes('source-place')); assert.ok(!exported.includes('hidden999'))
 await page.getByRole('button',{name:'關閉單日匯出'}).click(); await page.getByRole('button',{name:'上一天'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByLabel('貼上這一天的行程').fill(exported)
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByText(/只匯入文字中列出的內容/)).toBeVisible()
 const preview=page.getByRole('dialog',{name:'匯入預覽'})
 await expect(preview.getByText('第一行 【項目】 · 第二行',{exact:false})).toBeVisible()
 await expect(preview.getByText('備註 【本日結束】 · 原文',{exact:false})).toBeVisible()
 assert.equal(aiCalls,0)
 await page.getByRole('button',{name:'取代這一天'}).click(); await page.getByRole('button',{name:'套用到 Day 1（2 筆）'}).click()
 await page.getByRole('dialog',{name:'確認操作'}).getByRole('button',{name:'確認',exact:true}).click()
 const read=async()=> (await db.doc(`trips/${id}`).get()).data()
 await expect.poll(async()=>(await read()).revision).toBe(2)
 const saved=await read(), result=saved.days[0]
 assert.deepEqual(saved.days[1],source); assert.equal(result.title,source.title); assert.equal(result.lodging,source.lodging); assert.equal(result.notes,source.notes); assert.equal(result.stopOrder,'manual')
 assert.deepEqual(result.stops.map(stop=>stop.time),['上午','15:20–16:10'])
 assert.equal(result.stops[0].title,source.stops[0].title); assert.equal(result.stops[0].note,source.stops[0].note)
 assert.equal(result.stops[0].location,place.address); assert.equal(result.stops[0].mapUrl,place.mapUrl)
 assert.equal(result.stops[1].mapUrl,source.stops[1].mapUrl)
 for(const stop of result.stops) { assert.ok(!['linked','timed','old'].includes(stop.id)); assert.equal(stop.placeId,undefined); assert.equal(stop.category,undefined) }
 assert.equal(aiCalls,0)
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 const text='一般自由文字，09:00 去咖啡店'
 await page.getByLabel('貼上這一天的行程').fill(text); await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('alert')).toContainText('原文仍保留'); await expect(page.getByLabel('貼上這一天的行程')).toHaveValue(text)
 assert.equal(aiCalls,1); assert.equal((await read()).revision,2)
 await page.getByLabel('貼上這一天的行程').fill(exported.replace(/\n【本日結束】\n$/, '\n【缺少結束】\n'))
 await page.getByRole('button',{name:'AI 整理',exact:true}).click(); await expect(page.getByRole('alert')).toContainText('匯出文字不完整')
 assert.equal(aiCalls,1); assert.equal((await read()).revision,2)
 console.log('PASS visible text-only day roundtrip, preview notes, fresh IDs, Maps and free-text fallback')
} finally { await browser.close(); await deleteApp(app) }

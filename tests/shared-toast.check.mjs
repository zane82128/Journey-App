import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181), base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator only')
const app=initializeApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
const out=path.join(process.env.TEMP||'.','journey-toast-evidence'); await mkdir(out,{recursive:true})
try {
 for(const [width,height] of [[360,800],[390,844]]) {
  const page=await browser.newPage({viewport:{width,height},reducedMotion:'reduce'})
  await page.context().grantPermissions(['clipboard-read','clipboard-write'])
  await page.goto(base)
  await page.evaluate(async base=>{
   const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
   if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
   const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Toast Tester'})))
  },base)
  await page.goto(base+'#trips')
  const toast=page.locator('.app-toast'), bounds=[]
  async function capture(name,text) {
   await expect(toast).toHaveCount(1); await expect(toast).toContainText(text); await expect(toast).toBeVisible()
   const box=await toast.boundingBox(); assert.ok(box && box.width>=280 && box.x>=0 && box.x+box.width<=width)
   bounds.push({name,x:box.x,width:box.width,bottom:height-box.y-box.height})
   await page.screenshot({path:path.join(out,`${width}-${name}.png`)})
  }
  await page.getByRole('button',{name:'新增旅程'}).click()
  const create=page.getByRole('dialog',{name:'新增旅程'})
  await create.getByLabel('旅程名稱').fill('Toast fixture '+width)
  await create.getByRole('button',{name:'建立旅程'}).click()
  await page.waitForURL('**/#trip/*'); const id=new URL(page.url()).hash.split('/')[1]
  await capture('create','已建立旅程')
  await expect(toast).toHaveCount(0,{timeout:6000})
  const setup=page.getByRole('region',{name:'設定旅程暱稱'})
  if(await setup.isVisible()) await setup.getByRole('button',{name:'略過'}).click()

  await page.getByLabel('更多旅程操作').click(); await page.getByRole('button',{name:'分享與權限'}).click()
  const settings=page.getByRole('dialog',{name:'旅程設定'})
  await settings.getByLabel('旅程名稱').fill('Toast saved '+width)
  await settings.getByRole('button',{name:'儲存旅程'}).click()
  await capture('save','已儲存旅程')
  await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data()?.title).toBe('Toast saved '+width)
  await settings.getByLabel('開啟查看連結').click()
  await expect(settings.getByLabel('開啟查看連結')).toBeChecked()
  await expect(settings.getByLabel('查看連結',{exact:true})).not.toHaveValue('')
  await settings.getByRole('button',{name:'複製查看連結'}).click()
  await capture('copy','已複製查看連結')
  assert.match(await page.evaluate(()=>navigator.clipboard.readText()),/#shared\//)
  await settings.getByRole('button',{name:'關閉編輯工具'}).click()

  await page.getByRole('button',{name:'旅程背景資料'}).click()
  const form=page.getByRole('form',{name:'新增想去地點'})
  await form.getByLabel('Google Maps 連結（必填）').fill(`https://maps.app.goo.gl/toast${width}`)
  await form.getByLabel('名稱（選填）').fill('Toast Place')
  let releaseCommit, captureCommit
  const heldCommit=new Promise(resolve=>{captureCommit=resolve})
  const allowCommit=new Promise(resolve=>{releaseCommit=resolve})
  await page.route(/\/v1\/projects\/demo-warehouse\/databases\/[^/]+\/documents:commit(?:\?|$)/,async route=>{captureCommit();await allowCommit;await route.continue()},{times:1})
  try {
   await form.getByRole('button',{name:'存入倉庫'}).click()
   await Promise.race([heldCommit,page.waitForTimeout(5000).then(()=>{throw Error('Save commit was not intercepted')})])
   await expect(toast).not.toContainText('已存入倉庫')
   assert.equal((await db.doc(`trips/${id}`).get()).data()?.places?.some(place=>place.name==='Toast Place') ?? false,false)
  } finally { releaseCommit() }
  await capture('warehouse','已存入倉庫')
  await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data()?.places?.some(place=>place.name==='Toast Place')).toBe(true)
  let saved=(await db.doc(`trips/${id}`).get()).data(), placeId=saved.places.find(place=>place.name==='Toast Place').id
  const card=page.locator(`#trip-guide-place-${placeId}`)
  await card.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}))
  await card.locator('summary').click(); await card.getByRole('button',{name:'刪除',exact:true}).focus(); await page.keyboard.press('Enter')
  await page.getByRole('dialog',{name:'確認操作'}).getByRole('button',{name:'確認',exact:true}).click()
  await capture('delete','已刪除地點')
  assert.equal((await db.doc(`trips/${id}`).get()).data().places.some(place=>place.id===placeId),false)
  await toast.getByRole('button',{name:'復原'}).click()
  await capture('undo','已復原地點')
  await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data().places.some(place=>place.id===placeId)).toBe(true)
  await card.getByRole('button',{name:'加入行程：Toast Place'}).click()
  await card.getByLabel('選擇日期').selectOption({label:'Day 1'})
  await card.getByLabel('模糊時間').selectOption('上午')
  await card.getByRole('button',{name:'新建行程項目'}).click()
  await capture('add','已加入行程')
  saved=(await db.doc(`trips/${id}`).get()).data()
  assert.ok(saved.days[0].stops.some(stop=>stop.placeId===placeId))
  if (width === 390) {
   // The same guard used by undo rejects a removed place and IDs reused on any day.
   const guards=await page.evaluate(async ({base})=>{
    const {canRestoreDeletedStop}=await import(base+'src/features/trips/toastRestore.ts')
    const stop={id:'stop-a',title:'A',time:'',location:'',note:'',placeId:'place-a'}
    const trip={places:[{id:'place-a'}],days:[{id:'day-a',stops:[]},{id:'day-b',stops:[]}]}
    return [canRestoreDeletedStop(trip,stop),canRestoreDeletedStop({...trip,places:[]},stop),canRestoreDeletedStop({...trip,days:[trip.days[0],{id:'day-b',stops:[{id:'stop-a'}]}]},stop)]
   },{base})
   assert.deepEqual(guards,[true,false,false])
   // A's visible undo must restore A, never the later unsaved deletion of B.
   await page.getByRole('button',{name:'\u65c5\u7a0b\u80cc\u666f\u8cc7\u6599'}).click()
   await form.getByLabel('Google Maps \u9023\u7d50\uff08\u5fc5\u586b\uff09').fill('https://maps.app.goo.gl/toastsecond390')
   await form.getByLabel('\u540d\u7a31\uff08\u9078\u586b\uff09').fill('Toast Second')
   await form.getByRole('button',{name:'\u5b58\u5165\u5009\u5eab'}).click()
   await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data().places.some(place=>place.name==='Toast Second')).toBe(true)
   saved=(await db.doc(`trips/${id}`).get()).data()
   const secondId=saved.places.find(place=>place.name==='Toast Second').id
   async function deleteCard(id) {
    const target=page.locator(`#trip-guide-place-${id}`)
    await target.evaluate(element=>element.scrollIntoView({block:'center',behavior:'instant'}))
    await target.locator('summary').click(); await target.getByRole('button',{name:'\u522a\u9664',exact:true}).focus(); await page.keyboard.press('Enter')
    await page.getByRole('dialog',{name:'\u78ba\u8a8d\u64cd\u4f5c'}).getByRole('button',{name:'\u78ba\u8a8d',exact:true}).click()
   }
   await page.evaluate(()=>{
    const original=window.setTimeout
    window.setTimeout=(callback,delay,...args)=>original.call(window,callback,delay===8000 ? 60000 : delay,...args)
   })
   await deleteCard(placeId)
   await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data().places.some(place=>place.id===placeId)).toBe(false)
   await expect(toast.getByRole('button',{name:'\u5fa9\u539f'})).toBeVisible()
   await expect(toast).toContainText('\u5df2\u522a\u9664\u5730\u9ede')
   await page.evaluate(()=>{
    const original=window.setTimeout
    window.setTimeout=(callback,delay,...args)=>original.call(window,callback,delay===650 ? 60000 : delay,...args)
    window.addEventListener('restore-toast-test-timer',()=>{window.setTimeout=original},{once:true})
   })
   await deleteCard(secondId)
   await toast.getByRole('button',{name:'\u5fa9\u539f'}).click()
   await expect(page.locator(`#trip-guide-place-${placeId}`)).toBeVisible()
   await expect(page.locator(`#trip-guide-place-${secondId}`)).toHaveCount(0)
   await page.evaluate(()=>window.dispatchEvent(new Event('restore-toast-test-timer')))
  }
  for(const item of bounds) {
   assert.ok(Math.abs(item.x-bounds[0].x)<2 && Math.abs(item.width-bounds[0].width)<2 && Math.abs(item.bottom-bounds[0].bottom)<2,JSON.stringify(bounds))
  }
  await page.close()
 }
 console.log(`PASS shared toast save timing, undo, timeout, position and roles; screenshots: ${out}`)
} finally {await browser.close(); await deleteApp(app)}

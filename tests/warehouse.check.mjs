import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
const base=process.env.TEST_APP_URL ?? 'http://127.0.0.1:51979/'
const browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:390,height:844},acceptDownloads:true})
 await page.goto(base)
 const guards=await page.evaluate(async base=>{
  const {emptyPlace,canRestoreWarehousePlace,validWarehousePlace}=await import(base+'src/features/trips/tripModels.ts')
  const deleted={...emptyPlace(),mapUrl:'https://maps.app.goo.gl/abcdefg'}
  const duplicate={...emptyPlace(),mapUrl:deleted.mapUrl+'/?utm_source=test'}
  return {
   duplicate:canRestoreWarehousePlace(deleted,[duplicate]),
   full:canRestoreWarehousePlace(deleted,Array.from({length:100},()=>emptyPlace())),
   available:canRestoreWarehousePlace(deleted,[]),
   empty:validWarehousePlace(emptyPlace()),
   legacy:validWarehousePlace({...emptyPlace(),name:'Legacy'}),
   link:validWarehousePlace(deleted)
  }
 },base)
 assert.deepEqual(guards,{duplicate:false,full:false,available:true,empty:false,legacy:true,link:true})
 await page.evaluate(async base=>{
  const fixture=document.createElement('div'); fixture.id='pending-fixture'; document.body.append(fixture)
  window.unmountWarehouseFixture=(await import(base+'tests/warehouse-pending-fixture.tsx')).mountPendingFixture(fixture)
 },base)
 const pending=page.locator('#pending-fixture').getByRole('form',{name:'新增想去地點'})
 await pending.getByLabel('Google Maps 連結（必填）').fill('https://maps.app.goo.gl/pendingtest')
 await pending.getByRole('button',{name:'存入倉庫'}).click()
 await expect(pending.getByRole('button',{name:'正在新增…'})).toBeDisabled()
 await expect(pending.getByRole('alert')).toContainText('新增尚未完成', {timeout:5000})
 await expect(pending.getByRole('button',{name:'存入倉庫'})).toBeEnabled()
 await expect(pending.getByLabel('Google Maps 連結（必填）')).toHaveValue('https://maps.app.goo.gl/pendingtest')
 await page.evaluate(()=>{ window.unmountWarehouseFixture(); document.getElementById('pending-fixture').remove() })
 const id=await page.evaluate(async ({base,project})=>{
  const {auth,authModule,firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!==project || !project.startsWith('demo-'))throw Error('demo only')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Warehouse'})))
  const {createTrip,updateTrip,emptyPlace,emptyStop,parseTrip}=await import(base+'src/features/trips/trips.ts')
  const id=await createTrip(auth.currentUser.uid,'Warehouse fixture')
  const trip=parseTrip(id,(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data())
  const legacy={...emptyPlace(),name:'Legacy place',description:'Existing research',websiteUrl:'https://example.org/source'}
  const categories=['attraction','other','lodging','restaurant','shopping'].map((category,index)=>({
   ...emptyPlace(),name:`分類測試${index}`,category:category==='shopping'?'other':category,
   ...(category==='shopping'?{warehouseCategory:'shopping'}:{}),mapUrl:`https://maps.app.goo.gl/category${index}`,
   ...(index===1?{warehouseNote:'原文 restaurant 保留'}:{})
  }))
  trip.places=[legacy,...categories]; trip.days[0].stops.push({...emptyStop(),title:'Existing itinerary',time:'08:00'})
  await updateTrip(trip)
  return id
 },{base,project:process.env.TEST_PROJECT_ID || 'demo-hanoi'})
 const read=()=>page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  return (await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
 },{base,id})
 await page.goto(base+'#trip/'+id)
 const skip=page.getByRole('button',{name:'略過'})
 if(await skip.isVisible()) await skip.click()
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 const heading=page.getByRole('heading',{name:'想去倉庫'})
 await expect(heading).toBeVisible()
 const titleBox=await heading.boundingBox()
 const toolbarBox=await page.locator('.trip-places-heading .guide-toolbar').boundingBox()
 assert.ok(titleBox.width>titleBox.height && toolbarBox.y>=titleBox.y+titleBox.height)
 const quick=page.getByRole('form',{name:'新增想去地點'})
 const link='https://maps.app.goo.gl/abcdefg'
 await quick.getByLabel('Google Maps 連結（必填）').fill(link)
 await quick.getByLabel('備註（選填）').fill('想去的備註')
 await quick.getByRole('button',{name:'存入倉庫'}).click()
 await expect.poll(async()=>((await read()).places||[]).some(place=>place.mapUrl===link)).toBe(true)
 const placeId=(await read()).places.find(place=>place.mapUrl===link).id
 const card=page.locator(`#trip-guide-place-${placeId}`)
 await expect(card).toBeVisible()
 await quick.getByLabel('Google Maps 連結（必填）').fill(link+'/?utm_source=test')
 await quick.getByRole('button',{name:'存入倉庫'}).click()
 await expect(quick.getByRole('alert')).toContainText('已存在')
 await expect(card).toHaveAttribute('data-duplicate','true')
 assert.equal((await read()).places.filter(place=>place.mapUrl===link).length,1)
 await card.locator('summary').click(); await card.getByRole('button',{name:'重新命名'}).click()
 const rename=card.getByLabel('重新命名地點')
 await rename.fill('Rename cancelled'); await rename.press('Escape')
 await expect(card.getByRole('button',{name:'查看詳細資料：未命名地點'})).toBeVisible()
 await card.locator('summary').click(); await card.getByRole('button',{name:'重新命名'}).click()
 await rename.fill('Warehouse cafe'); await rename.press('Enter')
 await expect.poll(async()=>(await read()).places.some(place=>place.name==='Warehouse cafe')).toBe(true)
 await page.reload()
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 const named=page.locator(`#trip-guide-place-${placeId}`)
 await expect(named).toBeVisible()
 await named.locator('summary').click(); await named.getByRole('button',{name:'重新命名'}).click()
 await named.getByLabel('重新命名地點').fill('Warehouse cafe edited')
 await named.getByLabel('重新命名地點').blur()
 await expect.poll(async()=>(await read()).places.some(place=>place.name==='Warehouse cafe edited')).toBe(true)
 const edited=page.locator(`#trip-guide-place-${placeId}`)
 await edited.locator('summary').click()
 await edited.getByRole('button',{name:'匯出這一張'}).click()
 const single=edited.getByRole('region',{name:'單一地點匯出'})
 await expect(single.getByLabel('匯出內容')).toHaveValue(/Warehouse cafe edited/)
 await expect(single.getByLabel('匯出內容')).toHaveValue(/ · 其他 · /)
 await single.getByRole('button',{name:'關閉',exact:true}).click()
 await page.getByRole('button',{name:'整頁匯出',exact:true}).click()
 const exported=page.getByRole('region',{name:'整頁匯出預覽'})
 await expect(exported.getByLabel('匯出內容')).toHaveValue(/Existing itinerary/)
 await expect(exported.getByLabel('匯出內容')).toHaveValue(/Warehouse cafe edited/)
 const output=await exported.getByLabel('匯出內容').inputValue()
 const rows=output.split('\n').filter(line=>line.startsWith('分類測試'))
 const labels=['景點','其他','住宿','美食','購物']
 assert.equal(rows.length,labels.length)
 for(let i=0;i<labels.length;i++) {
  const row=rows.find(line=>line.startsWith(`分類測試${i} · `))
  assert.ok(row)
  assert.equal(row.split(' · ')[2],labels[i])
  assert.ok(row.includes(`https://maps.app.goo.gl/category${i}`))
 }
 assert.ok(rows.find(line=>line.startsWith('分類測試1 · ')).includes('原文 restaurant 保留'))
 assert.ok(rows.every(line=>!['attraction','other','lodging','restaurant'].includes(line.split(' · ')[2])))
 const cardOrder=await page.locator('.trip-guide-card').evaluateAll(cards=>cards.map(card=>card.querySelector('.warehouse-card-name')?.textContent?.trim()).filter(name=>name?.startsWith('分類測試')))
 assert.deepEqual(rows.map(line=>line.split(' · ')[0]),cardOrder)
 if(process.env.TEST_WAREHOUSE_EXPORT_ONLY==='1') {
  console.log('PASS warehouse export category labels, single card, links, order and free text')
 } else {
 await exported.getByRole('button',{name:'關閉'}).click()
 await edited.locator('summary').click()
 await edited.getByRole('button',{name:'加入行程',exact:true}).last().click()
 await edited.getByLabel('選擇日期').selectOption({label:'Day 1'})
 await edited.getByLabel('模糊時間').selectOption('上午')
 await edited.getByRole('button',{name:'新建行程項目'}).click()
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 const scheduled=page.locator(`#trip-guide-place-${placeId}`)
 await expect(scheduled).toContainText('已排入')
 await expect.poll(async()=>(await read()).days[0].stops.some(stop=>stop.time==='上午' && stop.placeId)).toBe(true)
 await page.getByRole('button',{name:'整頁匯出',exact:true}).click()
 await expect(exported.getByLabel('匯出內容')).toHaveValue(/Existing itinerary/)
 await expect(exported.getByLabel('匯出內容')).toHaveValue(/Warehouse cafe edited/)
 await exported.getByLabel('匯出內容').fill('自訂 prompt 測試')
 await page.context().grantPermissions(['clipboard-read','clipboard-write'])
 await exported.getByRole('button',{name:'複製全部'}).click()
 await expect(exported.getByRole('status')).toContainText('已複製')
 assert.equal(await page.evaluate(()=>navigator.clipboard.readText()),'自訂 prompt 測試')
 const downloadPromise=page.waitForEvent('download')
 await exported.getByRole('button',{name:'下載 .txt'}).click()
 const download=await downloadPromise
 assert.equal(download.suggestedFilename(),'旅程倉庫匯出.txt')
 await exported.getByRole('button',{name:'關閉'}).click()
 await scheduled.locator('summary').click()
 await scheduled.getByRole('button',{name:'標記已去過'}).click()
 await expect(scheduled).toContainText('已去過')
 const filters=page.getByRole('group',{name:'依狀態篩選'})
 await filters.getByRole('button',{name:'已去過'}).click()
 await expect(scheduled).toBeVisible()
 await filters.getByRole('button',{name:'全部'}).click()
 await expect.poll(async()=>(await read()).places.find(place=>place.name==='Warehouse cafe edited')?.visited).toBe(true)
 await scheduled.locator('summary').click()
 await scheduled.getByRole('button',{name:'刪除',exact:true}).click()
 await page.getByRole('dialog',{name:'確認操作'}).getByRole('button',{name:'確認'}).click()
 await expect(scheduled).toHaveCount(0)
 await expect.poll(async()=>!(await read()).places.some(place=>place.id===placeId)).toBe(true)
 await quick.getByLabel('Google Maps 連結（必填）').fill(link+'/?utm_source=restore-test')
 await quick.getByRole('button',{name:'存入倉庫'}).click()
 await expect.poll(async()=>(await read()).places.some(place=>place.mapUrl.includes('restore-test'))).toBe(true)
 const duplicateId=(await read()).places.find(place=>place.mapUrl.includes('restore-test')).id
 await page.getByRole('button',{name:'復原',exact:true}).click()
 await expect(page.getByRole('status').filter({hasText:'無法安全復原'})).toBeVisible()
 assert.equal((await read()).places.some(place=>place.id===placeId),false)
 await page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip,updateTrip}=await import(base+'src/features/trips/trips.ts')
  const trip=parseTrip(id,(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data())
  trip.places=trip.places.filter(place=>!place.mapUrl.includes('restore-test'))
  await updateTrip(trip)
 },{base,id})
 await expect.poll(async()=>!(await read()).places.some(place=>place.mapUrl.includes('restore-test'))).toBe(true)
 await expect(page.locator(`#trip-guide-place-${duplicateId}`)).toHaveCount(0)
 await expect(page.getByRole('button',{name:'復原',exact:true})).toBeEnabled()
 await page.getByRole('button',{name:'復原',exact:true}).click()
 await expect(scheduled).toBeVisible()
 await expect.poll(async()=>(await read()).places.some(place=>place.name==='Warehouse cafe edited')).toBe(true)
 const after=await read()
 assert.ok(after.days[0].stops.some(stop=>stop.time==='上午' && stop.placeId===after.places.find(place=>place.name==='Warehouse cafe edited').id))
 assert.equal(after.places.find(place=>place.name==='Legacy place').description,'Existing research')
 for(const viewport of [{width:360,height:800},{width:390,height:844}]) {
  await page.setViewportSize(viewport)
  assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=window.innerWidth))
 }
 const token=await page.evaluate(async ({base,id})=>{
  const {changeShareSettings}=await import(base+'src/features/trips/tripSharing.ts')
  await changeShareSettings(id,'enableView')
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  return (await firestore.getDocFromServer(firestore.doc(db,'tripShareSettings',id))).data().viewLinkToken
 },{base,id})
 const viewer=await browser.newPage({viewport:{width:360,height:800}})
 await viewer.goto(base+'?trip='+id+'&view='+token)
 await viewer.getByRole('button',{name:'旅程背景資料'}).click()
 await expect(viewer.getByRole('heading',{name:'Warehouse cafe edited'})).toBeVisible()
 await expect(viewer.getByRole('form',{name:'新增想去地點'})).toHaveCount(0)
 await expect(viewer.locator('summary[aria-label^=地點操作]')).toHaveCount(0)
 await expect(viewer.getByRole('button',{name:'整頁匯出'})).toBeVisible()
 await viewer.close()
 console.log('PASS warehouse add, dedupe, rename, export, status, schedule, undo, viewer and legacy')
 }
}finally{await browser.close()}

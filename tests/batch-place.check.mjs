import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'
const base=process.env.TEST_APP_URL ?? 'http://127.0.0.1:4194/'
const browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:390,height:844}})
 await page.goto(base)
 const id=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-hanoi')throw Error('demo only')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Batch'})))
  const {createTrip}=await import(base+'src/features/trips/trips.ts')
  return createTrip(auth.currentUser.uid,'Batch fixture')
 },base)
 await page.goto(base+'#trip/'+id)
 await page.getByRole('button',{name:'略過'}).click()
 const read=()=>page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const trip=(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
  const logs=await firestore.getDocsFromServer(firestore.collection(db,'tripActivities',id,'entries'))
  return {trip,activities:logs.size}
 },{base,id})
 await page.getByText('更多',{exact:true}).click()
 await page.getByRole('button',{name:'AI 安排地點'}).click()
 const dialog=page.getByRole('dialog',{name:'AI 安排地點'})

 const links=[
  'https://maps.app.goo.gl/aaaaaaa',
  'https://maps.app.goo.gl/bbbbbbb',
  'https://www.google.com/maps/place/Foo,+Hanoi',
  'https://maps.app.goo.gl/ddddddd',
  'https://maps.app.goo.gl/eeeeeee',
 ]
 const titles=['A','B','C','D','E'], slots=['09:00','10:15','11:30','12:45','14:00']
 const calls=[]
 let releaseHeld
 const held=new Promise(resolve=>{releaseHeld=resolve})
 await page.route('**/schedule-place',async route=>{
  const req=JSON.parse(route.request().postDataJSON().text)
  const index=links.indexOf(req.link)
  if(index<0) throw Error('unexpected link '+req.link)
  calls.push({link:req.link,at:Date.now()})
  const count=calls.filter(x=>x.link===req.link).length
  if(index===2 && count===3) {
   await held
   return route.fulfill({json:{day:0,before:0,time:slots[index],reason:'Test',title:titles[index],address:'Hanoi',category:'restaurant',mapLink:req.link}}).catch(()=>{})
  }
  if((index===1 && count===1) || (index===2 && count<=2))
   return route.fulfill({status:429,headers:{'Retry-After':'1','Access-Control-Expose-Headers':'Retry-After'},json:{error:'PROVIDER_RATE_LIMITED'}})
  return route.fulfill({json:{day:0,before:0,time:slots[index],reason:'Test',title:titles[index],address:'Hanoi',category:'restaurant',mapLink:req.link}})
 })
 const raw=links[0]+','+links[1]+links[2]+'\ninvalid\n'+links[3]+' '+links[4]
 const input=dialog.getByLabel('Google Maps 地點連結')
 const batch=dialog.getByRole('region',{name:'批次安排預覽'})
 const before=await read()
 await input.fill(raw)
 await dialog.getByRole('button',{name:'安排到行程'}).click()
 await expect(batch.locator('li')).toHaveCount(6)
 await expect(batch.getByText('不支援或無效的 Google Maps 連結。')).toBeVisible()
 for(const link of links) await expect(batch.getByText(link,{exact:true})).toBeVisible()
 await batch.getByRole('button',{name:'取消預覽'}).click()
 assert.deepEqual(await read(),before)

 await dialog.getByRole('button',{name:'安排到行程'}).click()
 await batch.getByRole('button',{name:'逐筆安排'}).click()
 await expect(batch.getByText(/第 2 \/ 6 筆，等待 1 秒/)).toBeVisible()
 await expect(batch.getByRole('checkbox',{name:'A'})).toBeChecked()
 await expect(batch.getByRole('checkbox',{name:'B'})).toBeChecked({timeout:5000})
 assert.deepEqual(calls.slice(0,3).map(x=>x.link),[links[0],links[1],links[1]])
 assert.ok(calls[2].at-calls[1].at>=900)
 await expect(batch.getByText(/第 3 \/ 6 筆，等待 1 秒/)).toBeVisible()
 await batch.getByRole('button',{name:'暫停安排'}).click()
 await expect(batch.getByRole('button',{name:'逐筆安排'})).toBeEnabled({timeout:5000})
 const pausedCalls=calls.length
 await page.waitForTimeout(1200)
 assert.equal(calls.length,pausedCalls)
 assert.deepEqual(await read(),before)
 await expect(batch.getByRole('checkbox',{name:'A'})).toBeChecked()
 await expect(batch.getByRole('checkbox',{name:'B'})).toBeChecked()
 await batch.getByRole('button',{name:'逐筆安排'}).click()
 await expect(batch.getByRole('checkbox',{name:'E'})).toBeChecked({timeout:5000})
 const failed=batch.locator('li').filter({hasText:links[2]})
 await expect(failed.getByText('已達用量上限，請稍後重試。')).toBeVisible()
 assert.ok(calls.find(x=>x.link===links[3]).at-calls.filter(x=>x.link===links[2])[1].at>=900)
 await failed.getByRole('button',{name:'重試此項目'}).click()
 await expect.poll(()=>calls.filter(x=>x.link===links[2]).length).toBe(3)
 await batch.getByRole('button',{name:'暫停安排'}).click()
 releaseHeld()
 await expect(failed.getByText('已暫停，請重試此項目。')).toBeVisible()
 await expect(failed.getByRole('button',{name:'重試此項目'})).toBeEnabled()
 for(const title of ['A','B','D','E']) await expect(batch.getByRole('checkbox',{name:title})).toBeChecked()
 assert.deepEqual(await read(),before)
 await failed.getByRole('button',{name:'重試此項目'}).click()
 await expect(batch.getByRole('checkbox',{name:'C'})).toBeChecked()
 assert.deepEqual(calls.map(x=>x.link),[links[0],links[1],links[1],links[2],links[2],links[3],links[4],links[2],links[2]])
 const times=batch.getByLabel('時間',{exact:true})
 await times.nth(1).fill('09:30')
 await batch.getByRole('button',{name:'確認加入'}).click()
 await expect(batch.getByRole('status')).toContainText('重疊')
 assert.deepEqual(await read(),before)
 await times.nth(1).fill(slots[1])
 await batch.getByRole('button',{name:'確認加入'}).click()
 await expect(batch.getByText('已加入選取的地點。')).toBeVisible()
 const after=await read()
 assert.equal(after.trip.revision,before.trip.revision+1)
 assert.equal(after.activities,before.activities+1)
 assert.deepEqual(after.trip.places.map(x=>x.mapUrl).sort(),[...links].sort())
 assert.equal(after.trip.days[0].stops.length,5)
 assert.deepEqual(after.trip.days[0].stops.map(x=>x.time),slots)

 // Simulate another client committing while a later preview is open.
 await page.unroute('**/schedule-place')
 await page.route('**/schedule-place',route=>{
  const req=JSON.parse(route.request().postDataJSON().text)
  const index=links.indexOf(req.link)
  return route.fulfill({json:{day:0,before:0,time:index===0?'16:00':'17:15',reason:'Test',title:titles[index],address:'Hanoi',category:'restaurant',mapLink:req.link}})
 })
 await input.fill(links[0]+' '+links[1])
 await dialog.getByRole('button',{name:'安排到行程'}).click()
 await batch.getByRole('button',{name:'逐筆安排'}).click()
 await expect(batch.getByRole('checkbox',{name:'B'})).toBeChecked()
 await page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const {updateTrip}=await import(base+'src/features/trips/trips.ts')
  const data=(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
  const trip=parseTrip(id,data)
  await updateTrip({...trip,destination:'Collaborator update'})
 },{base,id})
 await expect(batch.getByRole('alert')).toContainText('旅程已有變更')
 await expect(batch.getByRole('button',{name:'確認加入'})).toBeDisabled()
 const changed=await read()
 assert.equal(changed.trip.revision,after.trip.revision+1)
 assert.equal(changed.activities,after.activities+1)
 const normalized=await page.evaluate(async ({base,after,changed})=>{
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  return [parseTrip('fixture',after.trip),parseTrip('fixture',changed.trip)]
 },{base,after,changed})
 assert.deepEqual(normalized[1].places,normalized[0].places)
 assert.deepEqual(normalized[1].days,normalized[0].days)
 assert.deepEqual(await read(),changed)
 const stranger=await browser.newPage()
 await stranger.goto(base)
 const denial=await stranger.evaluate(async ({base,id,data})=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Stranger'})))
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const {updateTrip}=await import(base+'src/features/trips/trips.ts')
  try { await updateTrip(parseTrip(id,data)); return 'unexpected success' }
  catch(error) { return error.code || error.message }
 },{base,id,data:changed.trip})
 assert.equal(denial,'permission-denied')
 await stranger.close()
 assert.deepEqual(await read(),changed)

 // Seed a note without timed stops, so rejection can only come from the note.
 await page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const {updateTrip}=await import(base+'src/features/trips/trips.ts')
  const data=(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
  const trip=parseTrip(id,data)
  await updateTrip({...trip,days:trip.days.map((day,index)=>index ? day : {...day,stops:[],notes:'12:00–13:00\n14:30–15:30 午茶\n18:30–19:30 '+ '長'.repeat(150)})})
 },{base,id})
 await page.reload()
 const skip=page.getByRole('button',{name:'略過'})
 if(await skip.isVisible()) await skip.click()
 await page.getByText('更多',{exact:true}).click()
 await page.getByRole('button',{name:'AI 安排地點'}).click()
 const noteBaseline=await read()
 for(const invalidTime of ['12:30','15:00','19:00','23:30']) {
  await input.fill(links[0]+' '+links[1])
  await dialog.getByRole('button',{name:'安排到行程'}).click()
  await batch.getByRole('button',{name:'逐筆安排'}).click()
  await expect(batch.getByRole('checkbox',{name:'A'})).toBeChecked()
  await batch.getByLabel('時間',{exact:true}).first().fill(invalidTime)
  await batch.getByRole('button',{name:'確認加入'}).click()
  await expect(batch.getByRole('status')).toContainText('重疊')
  assert.deepEqual(await read(),noteBaseline)
  await batch.getByRole('button',{name:'取消預覽'}).click()
 }
 // Unmounting or making the input stale during cooldown must abort the queue.
 await page.unroute('**/schedule-place')
 const abortedRequests=[]
 let retryAfter=1
 await page.route('**/schedule-place',route=>{
  const req=JSON.parse(route.request().postDataJSON().text)
  abortedRequests.push({link:req.link,at:Date.now()})
  return route.fulfill({status:429,headers:{'Retry-After':String(retryAfter),'Access-Control-Expose-Headers':'Retry-After'},json:{error:'PROVIDER_RATE_LIMITED'}})
 })
 await input.fill(links[0]+' '+links[1])
 await dialog.getByRole('button',{name:'安排到行程'}).click()
 await batch.getByRole('button',{name:'逐筆安排'}).click()
 await expect(batch.getByText(/第 1 \/ 2 筆，等待 1 秒/)).toBeVisible()
 await input.fill(links[0])
 await page.waitForTimeout(1200)
 assert.equal(abortedRequests.length,1)
 assert.deepEqual(await read(),noteBaseline)

 retryAfter=5
 await page.evaluate(()=>{
  window.__batchStaleAt=0
  const observer=new MutationObserver(()=>{
   if(document.querySelector('[aria-label="批次安排預覽"] [role="alert"]')?.textContent?.includes('旅程已有變更')) {
    window.__batchStaleAt=Date.now()
    observer.disconnect()
   }
  })
  observer.observe(document.body,{childList:true,subtree:true,characterData:true})
 })
 await input.fill(links[0]+' '+links[1])
 await dialog.getByRole('button',{name:'安排到行程'}).click()
 await batch.getByRole('button',{name:'逐筆安排'}).click()
 await expect(batch.getByText(/第 1 \/ 2 筆，等待 [1-5] 秒/)).toBeVisible()
 await page.evaluate(async ({base,id})=>{
  const {firestore,db}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const {parseTrip}=await import(base+'src/features/trips/tripModels.ts')
  const {updateTrip}=await import(base+'src/features/trips/trips.ts')
  const data=(await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
  await updateTrip({...parseTrip(id,data),destination:'Changed during cooldown'})
 },{base,id})
 await expect(batch.getByRole('alert')).toContainText('旅程已有變更')
 const staleAt=await page.evaluate(()=>window.__batchStaleAt)
 assert.ok(staleAt>0, 'stale alert timestamp recorded')
 const staleBaseline=await read()
 assert.equal(staleBaseline.trip.revision,noteBaseline.trip.revision+1)
 assert.equal(staleBaseline.activities,noteBaseline.activities+1)
 assert.deepEqual(staleBaseline.trip.days,noteBaseline.trip.days)
 assert.deepEqual(staleBaseline.trip.places,noteBaseline.trip.places)
 const lastRequest=abortedRequests.at(-1)
 await page.waitForTimeout(Math.max(0,lastRequest.at+retryAfter*1000+300-Date.now()))
 assert.ok(abortedRequests.length>=2)
 assert.ok(abortedRequests.every(request=>request.link===links[0]))
 assert.deepEqual(abortedRequests.filter(request=>request.at>staleAt),[], 'no requests after stale alert')
 assert.deepEqual(await read(),staleBaseline)
 console.log('stale queue trace:',JSON.stringify({requests:abortedRequests.map(request=>({link:request.link,relativeMs:request.at-staleAt})),staleAt:0,deadlineMs:lastRequest.at-staleAt+retryAfter*1000}))
 console.log('PASS five links, comma and adjacent split, cancel, partial retry, conflict and atomic batch')
}finally{await browser.close()}

import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { initializeApp as adminApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181)
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator only')
const base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
const out=path.join(process.env.TEMP || process.env.TMP || '.', 'journey-card-evidence')
await mkdir(out,{recursive:true})
const app=adminApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 const owner=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'測試旅伴'})))
  return auth.currentUser.uid
 },base)
 const id=randomBytes(10).toString('hex'), token=randomBytes(32).toString('base64url')
 const place={id:'cardlong',name:'超長地點名稱 Bami Bread 會安超好吃法國麵包值得再來很多很多次',category:'restaurant',address:'',mapUrl:'https://maps.app.goo.gl/abcdefg',imageUrl:'',photoSource:'',warehouseAddedAt:'2026-12-30T00:00:00.000Z'}
 const unnamed={...place,id:'unnamed',name:'https://maps.app.goo.gl/abcdefg',category:'other'}
 const pending={...place,id:'pending',name:'待確認地點',guidePendingSuggestion:true,guideStatus:'review'}
 const flip={...place,id:'flip',name:'最新狀態地點'}
 const days=[{id:'day1',title:'',lodging:'',notes:'',stops:[]}]
 const trip={owner,title:'Card fixture',destination:'',startDate:'',sharing:'private',sharingVersion:2,revision:1,days,places:[place,unnamed,pending,flip]}
 await db.doc(`trips/${id}`).set(trip)
 await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:token,editLinkToken:'unused',revision:1})
 await db.doc(`tripViewLinks/${token}`).set({tripId:id,title:trip.title,destination:'',startDate:'',days,places:trip.places,sourceRevision:1})
 const nicknameRef=db.doc(`tripNicknames/${id}/users/${owner}`)
 await nicknameRef.set({nickname:'小安'})
 const read=async()=> (await db.doc(`trips/${id}`).get()).data()
 const votes=db.collection(`tripWarehouseVotes/${id}/entries`)
 await page.goto(base+'#trip/'+id)
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 const pendingCard=page.locator('#trip-guide-place-pending')
 await expect(pendingCard).toBeVisible()
 await expect(pendingCard.getByRole('button',{name:/加入行程/})).toHaveCount(0)
 await pendingCard.locator('summary').click()
 await expect(pendingCard.getByRole('button',{name:'加入行程',exact:true})).toHaveCount(0)
 await pendingCard.locator('summary').click()
 await pendingCard.getByRole('button',{name:/查看詳細資料/}).click()
 await expect(page.getByRole('dialog').getByLabel('選擇日期')).toHaveCount(0)
 await page.getByRole('button',{name:'關閉詳細資料'}).click()
 const flipCard=page.locator('#trip-guide-place-flip')
 await flipCard.getByRole('button',{name:'加入行程：最新狀態地點'}).click()
 await expect(flipCard.getByLabel('選擇日期')).toBeVisible()
 await db.doc(`trips/${id}`).update({places:trip.places.map(item=>item.id==='flip'?{...item,guidePendingSuggestion:true,guideStatus:'review'}:item)})
 await expect(flipCard.getByLabel('選擇日期')).toHaveCount(0)
 await expect(flipCard.getByRole('button',{name:/加入行程/})).toHaveCount(0)
 assert.equal((await read()).revision,1)
 assert.equal((await read()).days[0].stops.length,0)
 assert.equal((await db.collection(`tripActivities/${id}/entries`).get()).size,0)
 const card=page.locator('#trip-guide-place-cardlong')
 await expect(card).toBeVisible()
 await expect(page.locator('#trip-guide-place-unnamed')).toContainText('未命名地點')
 await expect(card.getByRole('button',{name:'想去 0',exact:true})).toBeEnabled({timeout:15000})
 await expect(page.getByText('😊 想去　😐 普通　😢 不想去')).toBeVisible()
 for(const width of [360,390]) {
  await page.setViewportSize({width,height:width===360?800:844})
  await card.scrollIntoViewIfNeeded()
  await page.screenshot({path:path.join(out,`${width}-before.png`)})
  const layout=await card.evaluate(el=>{
   const category=el.querySelector('.warehouse-category').getBoundingClientRect(), body=el.querySelector('.warehouse-card-body').getBoundingClientRect(), add=el.querySelector('.warehouse-add').getBoundingClientRect(), menu=el.querySelector('summary').getBoundingClientRect(), title=el.querySelector('.warehouse-card-name'), buttons=[...el.querySelectorAll('.warehouse-vote-wrap button')].map(b=>b.getBoundingClientRect())
   return {category:category.width,bodyRight:body.right,addLeft:add.left,addRight:add.right,menuLeft:menu.left,titleClipped:title.scrollWidth>title.clientWidth,buttonTops:buttons.map(b=>b.top),pageWidth:document.documentElement.scrollWidth,viewport:innerWidth}
  })
  assert.ok(layout.category>=44 && layout.bodyRight<=layout.addLeft+1 && layout.addRight<=layout.menuLeft+1 && layout.titleClipped && new Set(layout.buttonTops).size===1 && layout.pageWidth<=layout.viewport)
 }
 const want=card.getByRole('button',{name:'想去 0',exact:true})
 await want.scrollIntoViewIfNeeded()
 const box=await want.boundingBox(); await page.mouse.move(box.x+box.width/2,box.y+box.height/2); await page.mouse.down(); await page.waitForTimeout(650)
 await expect(card.getByRole('tooltip')).toHaveText('想去'); await page.mouse.up()
 assert.equal((await votes.get()).size,0)
 await want.click(); await expect(card.getByRole('button',{name:'想去 1',exact:true})).toHaveAttribute('aria-pressed','true')
 for(const width of [360,390]) { await page.setViewportSize({width,height:width===360?800:844}); await card.scrollIntoViewIfNeeded(); await page.screenshot({path:path.join(out,`${width}-after.png`)}) }
 for(const [uid,name] of [['m1','永明'],['m2','小美']]) await votes.doc(`cardlong_${uid}`).set({placeId:'cardlong',placeIndex:0,uid,name,choice:'want'})
 await expect(card.getByText('大家想去')).toBeVisible()
 for(const width of [360,390]) { await page.setViewportSize({width,height:width===360?800:844}); await card.scrollIntoViewIfNeeded(); await page.screenshot({path:path.join(out,`${width}-multiple.png`)}) }
 await nicknameRef.delete()
 await expect(page.getByText('設定旅程暱稱後即可投票')).toBeVisible()
 await expect(card.getByRole('button',{name:'想去 3',exact:true})).toBeEnabled()
 await expect(card.getByRole('button',{name:'普通 0',exact:true})).toBeDisabled()
 for(const width of [360,390]) { await page.setViewportSize({width,height:width===360?800:844}); await page.getByText('設定旅程暱稱後即可投票').scrollIntoViewIfNeeded(); await page.screenshot({path:path.join(out,`${width}-no-nickname.png`)}) }
 await card.getByRole('button',{name:'想去 3',exact:true}).click()
 await expect(card.getByRole('button',{name:'想去 2',exact:true})).toBeDisabled()
 await expect.poll(async()=>(await votes.doc(`cardlong_${owner}`).get()).exists).toBe(false)
 await page.getByLabel('設定旅程暱稱後即可投票').fill('小安')
 await page.getByRole('button',{name:'儲存暱稱'}).last().click()
 await expect.poll(async()=>(await nicknameRef.get()).data()?.nickname).toBe('小安')
 await expect(card.getByRole('button',{name:'想去 2',exact:true})).toBeEnabled()
 await card.getByRole('button',{name:'想去 2',exact:true}).click()
 await expect(card.getByRole('button',{name:'想去 3',exact:true})).toHaveAttribute('aria-pressed','true')
 await card.getByLabel(/變更分類/).selectOption('shopping')
 await expect.poll(async()=>(await read()).places.find(item=>item.id==='cardlong')?.warehouseCategory,{timeout:15000}).toBe('shopping')
 await expect.poll(()=>page.evaluate(()=>localStorage.getItem('warehouse-vote-legend-v1')),{timeout:10000}).toBe('1')
 await page.reload(); await page.getByRole('button',{name:'旅程背景資料'}).click()
 await expect(page.getByText('😊 想去　😐 普通　😢 不想去')).toHaveCount(0)
 await expect(card.getByLabel(/變更分類/)).toHaveValue('shopping')
 await card.locator('summary').click()
 await expect(card.getByRole('button',{name:'編輯',exact:true})).toBeVisible()
 await expect(card.getByRole('button',{name:'重新命名',exact:true})).toBeVisible()
 await expect(card.getByRole('button',{name:'匯出這一張'})).toBeVisible()
 await card.locator('summary').click()
 await card.getByRole('button',{name:/查看詳細資料/}).click()
 await expect(page.getByRole('dialog')).toContainText(place.name)
 await page.getByRole('button',{name:'關閉詳細資料'}).click()
 await page.evaluate(()=>window.scrollTo(0,document.documentElement.scrollHeight))
 const bottom=await page.locator('#trip-guide-place-unnamed').boundingBox()
 const nav=await page.getByRole('navigation',{name:'旅程內容'}).boundingBox()
 assert.ok(bottom.y+bottom.height<=nav.y+1)
 const anonymous=await browser.newPage({viewport:{width:360,height:800}})
 await anonymous.goto(`${base}?trip=${id}&view=${token}`)
 await anonymous.getByRole('button',{name:'旅程背景資料'}).click()
 await expect(anonymous.locator('.warehouse-votes')).toHaveCount(0)
 await expect(anonymous.locator('#trip-guide-place-cardlong').getByLabel(/變更分類/)).toHaveCount(0)
 await anonymous.close()
 const viewer=await browser.newPage({viewport:{width:390,height:844}})
 await viewer.goto(base)
 await viewer.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Viewer'})))
 },base)
 await viewer.goto(`${base}?trip=${id}&view=${token}`)
 await viewer.getByRole('button',{name:'旅程背景資料'}).click()
 await expect(viewer.locator('#trip-guide-place-cardlong').getByRole('button',{name:'想去 3',exact:true})).toBeDisabled({timeout:15000})
 await expect(viewer.locator('#trip-guide-place-cardlong').getByLabel(/變更分類/)).toHaveCount(0)
 await viewer.close()
 console.log(`PASS compact warehouse card; screenshots: ${out}`)
} finally { await browser.close(); await deleteApp(app) }

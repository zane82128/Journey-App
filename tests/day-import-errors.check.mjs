import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { initializeApp, deleteApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import { chromium, expect } from '@playwright/test'

const port=Number(process.env.WAREHOUSE_FIRESTORE_PORT || 8181)
if(process.env.FIRESTORE_EMULATOR_HOST!==`127.0.0.1:${port}`) throw Error('isolated emulator only')
const base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
const app=initializeApp({projectId:'demo-warehouse'}), db=getFirestore(app), browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 const owner=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('demo only')
  const sub=crypto.randomUUID(); await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Test'})))
  return auth.currentUser.uid
 },base)
 const id=randomBytes(10).toString('hex')
 await db.doc(`trips/${id}`).set({owner,title:'Fixture',destination:'河內',startDate:'2027-01-02',sharing:'private',sharingVersion:2,revision:1,days:[{id:'d1',title:'',lodging:'',notes:'',stops:[]}],places:[]})
 const editToken=randomBytes(32).toString('base64url')
 await db.doc(`tripShareSettings/${id}`).set({viewLinkToken:null,editLinkToken:editToken,revision:1})
 await db.doc(`tripEditLinks/${editToken}`).set({tripId:id,ownerUid:owner})
 await db.doc(`tripInvitePreviews/${editToken}`).set({tripId:id,title:'Fixture',inviter:'Test'})
 await db.doc(`tripNicknames/${id}/users/${owner}`).set({nickname:'Test'})
 const url='https://maps.app.goo.gl/abcdefg'
 const text=`  Day 1\n上午 早餐店 ${url}\n  12:30 午餐店  \n`
 const plan={title:'旅程',destination:'河內',startDate:'2027-01-02',warnings:[],days:[{title:'',lodging:'',notes:'',stops:[{title:'早餐店',time:'上午',location:'',note:''},{title:'午餐店',time:'12:30',location:'',note:''}]}]}
 let calls=0, scenario={status:200}, sent=''
 await page.route('**/import',route=>{
  calls++; sent=JSON.parse(route.request().postData()).text
  if(scenario.network) return route.abort('failed')
  if(scenario.malformed) return route.fulfill({status:200,contentType:'application/json',body:'{'})
  return route.fulfill({status:scenario.status,headers:{'Retry-After':'1'},json:scenario.status===200 ? {plan:scenario.empty ? {...plan,days:[]} : plan} : {error:scenario.code}})
 })
 await page.goto(base+'#trip/'+id)
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await page.getByLabel('貼上這一天的行程').fill(text)
 const cases=[
  [{status:429,code:'SITE_RATE_LIMITED'},'網站使用次數'],
  [{status:429,code:'PROVIDER_RATE_LIMITED'},'AI 服務使用次數'],
  [{status:429,code:'UNKNOWN'},'目前使用次數受限'],
  [{status:502,code:'AI_TIMEOUT'},'回應逾時'],
  [{network:true},'無法連線'],
  [{status:400,code:'INVALID_INPUT'},'內容未通過檢查'],
  [{status:422,code:'INCOMPLETE_RESULT'},'未取得完整行程'],
  [{malformed:true},'未取得完整行程'],
  [{status:200,empty:true},'未取得完整行程'],
 ]
 for(const [mock,message] of cases) {
  scenario=mock; const before=calls
  await page.getByRole('button',{name:'AI 整理',exact:true}).click()
  await expect(page.getByRole('alert')).toContainText(message)
  await expect(page.getByLabel('貼上這一天的行程')).toHaveValue(text)
  assert.equal(calls,before+1); assert.equal(sent,text.trim())
  await page.waitForTimeout(200); assert.equal(calls,before+1)
  assert.equal((await db.doc(`trips/${id}`).get()).data().revision,1)
  assert.equal((await db.collection(`tripActivities/${id}/entries`).get()).size,0)
  await expect(page.getByRole('button',{name:'AI 整理',exact:true})).toBeEnabled({timeout:5000})
 }
 await page.getByRole('button',{name:'手動新增'}).click()
 await expect(page.getByRole('dialog',{name:'新增行程項目'})).toBeVisible()
 await page.getByRole('button',{name:'關閉編輯視窗'}).click()
 await page.getByLabel('當日更多操作').click(); await page.getByRole('button',{name:'AI 匯入這一天'}).click()
 await expect(page.getByLabel('貼上這一天的行程')).toHaveValue(text)
 scenario={status:200}; const before=calls
 await page.getByRole('button',{name:'AI 整理',exact:true}).click()
 await expect(page.getByRole('heading',{name:'匯入預覽'})).toBeVisible()
 assert.equal(calls,before+1); assert.equal(sent,text.trim())
 await expect(page.getByText(url,{exact:true})).toBeVisible()
 await page.getByRole('button',{name:'套用到 Day 1（2 筆）'}).click()
 await expect.poll(async()=>(await db.doc(`trips/${id}`).get()).data().revision).toBe(2)
 const saved=(await db.doc(`trips/${id}`).get()).data()
 assert.deepEqual(saved.days[0].stops.map(stop=>stop.time),['上午','12:30'])
 assert.equal(saved.days[0].stops[0].mapUrl,url)
 assert.equal((await db.collection(`tripActivities/${id}/entries`).get()).size,1)
 console.log('PASS day import failure classification, manual fallback, no retries/writes and successful Maps recovery')
} finally { await browser.close(); await deleteApp(app) }

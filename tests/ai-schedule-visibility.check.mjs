import { chromium, expect } from '@playwright/test'
const base=process.env.TEST_APP_URL ?? 'http://127.0.0.1:51979/'
const optIn=process.env.TEST_EXPECT_SCHEDULE==='1'
const browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:390,height:844}})
 await page.goto(base)
 const id=await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-hanoi') throw Error('demo emulator required')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Visibility'})))
  const {createTrip}=await import(base+'src/features/trips/trips.ts')
  return createTrip(auth.currentUser.uid,'Visibility fixture')
 },base)
 await page.goto(base+'#trips')
 await page.getByRole('button',{name:'AI 匯入行程'}).click()
 await expect(page.getByLabel('旅遊筆記')).toBeVisible()
 await page.getByRole('button',{name:'關閉 AI 匯入'}).click()
 await page.goto(base+'#trip/'+id)
 const skip=page.getByRole('button',{name:'略過'})
 if(await skip.isVisible()) await skip.click()
 for(const viewport of [{width:390,height:844},{width:1440,height:900}]) {
  await page.setViewportSize(viewport)
  await page.getByText('更多',{exact:true}).click()
  const action=page.getByRole('button',{name:'AI 安排地點',exact:true})
  if(optIn) await expect(action).toBeVisible()
  else await expect(page.locator('button').filter({hasText:'AI 安排地點'})).toHaveCount(0)
  await expect(page.getByRole('button',{name:'匯出',exact:true})).toBeVisible()
  if(optIn) {
   await action.click()
   await expect(page.getByLabel('Google Maps 地點連結')).toBeVisible()
   await page.getByRole('button',{name:'關閉編輯工具'}).click()
  } else await page.getByText('更多',{exact:true}).click()
 }
 await page.getByRole('button',{name:'旅程背景資料'}).click()
 await page.getByRole('button',{name:'新增第一個地點'}).click()
 const editor=page.locator('#guide-place-editor')
 await editor.getByLabel('地點名稱').fill('Public lookup')
 let requests=0
 await page.route('**/research-place',route=>{requests++;return route.fulfill({json:{candidates:[]}})})
 await editor.getByRole('button',{name:'搜尋公開資料'}).click()
 await expect(editor.getByRole('status')).toContainText('沒有找到')
 expect(requests).toBe(1)
 console.log(optIn?'PASS development opt-in and adjacent actions':'PASS schedule entry absent and adjacent actions accessible')
}finally{await browser.close()}

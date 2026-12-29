import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { chromium, expect } from '@playwright/test'
const browser = await chromium.launch()
const base = process.env.TEST_APP_URL ?? 'http://127.0.0.1:4187/'
const png = 'https://photos.example/restaurant.png'
const poster = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jr1sAAAAASUVORK5CYII=', 'base64')
try {
  async function actor(name) {
    const page = await browser.newPage({ viewport: { width: 390, height: 844 } })
    page.setDefaultTimeout(12000)
    page.on('pageerror', error => console.error('Page error', error.message))
    await page.route(png, route => route.fulfill({ body: poster, contentType: 'image/png' }))
    await page.goto(base + '#trips', {waitUntil:'domcontentloaded',timeout:30000})
    if (!name) return { page }
    const uid = await page.evaluate(async ({ base, name }) => {
      const { connection } = await import(base + 'src/services/sharedItinerary.ts')
      const { auth, authModule } = await connection
      if (!auth.emulatorConfig || !auth.app.options.projectId?.startsWith('demo-')) throw new Error('Use Firebase emulators with a demo project')
      const credential = authModule.GoogleAuthProvider.credential(JSON.stringify({
        sub: name, email: name + '@example.com', email_verified: true, name,
      }))
      return (await authModule.signInWithCredential(auth, credential)).user.uid
    }, {base, name})
    return { page, uid }
  }
  const { page, uid } = await actor('owner')
  const snapshot = process.argv[2] ? JSON.parse(await readFile(process.argv[2], 'utf8')) : null
  const id = await page.evaluate(async ({ base, uid, snapshot }) => {
    const { createTrip, updateTrip, watchTrip, emptyDay, emptyStop } = await import(base + 'src/features/trips/trips.ts')
    const id = await createTrip(uid, 'Guide overhaul test', snapshot || { title: 'Guide overhaul test', destination: '越南北部', startDate: '2027-01-02',
      days: [
      { ...emptyDay(), title:'河內老城', notes:'09:00 河內大教堂\n14:00 蛋咖啡\n河粉', stops:[
        { ...emptyStop(), title:'抵達桃園機場第二航廈' },
        { ...emptyStop(), title:'河內大教堂 St Joseph Cathedral', location:'Hanoi' },
        { ...emptyStop(), title:'三十六古街' },
      ] },
      { ...emptyDay(), title:'寧平 · 長安與舞洞', stops:[
        { ...emptyStop(), title:'長安名勝群' }, { ...emptyStop(), title:'舞洞 Hang Múa' }, { ...emptyStop(), title:'碧洞寺' },
        { ...emptyStop(), title:'拜訂寺' },
      ] },
      { ...emptyDay(), title:'下龍灣', stops:[{...emptyStop(),title:'驚訝洞'}] },
    ]})
    const trip = await new Promise((resolve, reject) => {
      const stop = watchTrip(id, trip => { stop(); resolve(trip) }, reject)
    })
    await updateTrip(trip)
    const {changeShareSettings}=await import(base+'src/features/trips/tripSharing.ts')
    await changeShareSettings(id,'enableView')
    return id
  }, {base, uid, snapshot})

  await page.goto(base + '#trip/' + id + '/edit')
  const tools = page.locator('summary[aria-label="更多旅程操作"]')
  await tools.click()
  await page.getByRole('button',{name:'旅程設定',exact:true}).click()
  await page.getByLabel('旅程名稱').waitFor()
  await page.getByRole('button',{name:'關閉編輯工具'}).click()
  await page.locator('.trip-editor-tool-dialog').waitFor({state:'hidden'})
  await tools.click()
  await page.getByRole('button',{name:'AI 安排地點',exact:true}).click()
  await page.getByLabel('Google Maps 地點連結').waitFor()
  await page.getByRole('button',{name:'關閉編輯工具'}).click()
  await page.locator('.trip-editor-tool-dialog').waitFor({state:'hidden'})
  const firstEdit = page.getByRole('button', {name:/編輯行程項目：/}).first()
  await firstEdit.click()
  const stopDialog = page.getByRole('dialog', {name:'編輯行程項目'})
  await stopDialog.getByLabel('項目名稱').fill('取消測試')
  await stopDialog.getByRole('button', {name:'取消', exact:true}).click()
  await stopDialog.waitFor({state:'hidden'})
  await firstEdit.click()
  assert.notEqual(await stopDialog.getByLabel('項目名稱').inputValue(), '取消測試')
  const firstCategory=stopDialog.getByRole('combobox',{name:'行程類別'}).first()
  await firstCategory.waitFor()
  assert.match(await firstCategory.locator('option').first().textContent(), /交通通勤/)
  await firstCategory.selectOption('leisure')
  await stopDialog.getByRole('button',{name:'完成',exact:true}).click()
  await stopDialog.waitFor({state:'hidden'})
  const cards = page.locator('.planner-timeline:visible li[data-motion-id]')
  const originalCount = await cards.count()
  await page.getByRole('button', {name:'新增行程項目', exact:true}).click()
  const newDialog = page.getByRole('dialog', {name:'新增行程項目'})
  await newDialog.getByLabel('項目名稱').fill('暫存測試')
  await newDialog.getByRole('button', {name:'完成', exact:true}).click()
  await newDialog.waitFor({state:'hidden'})
  await page.getByRole('button', {name:'編輯行程項目：暫存測試'}).waitFor()
  assert.equal(await cards.count(), originalCount + 1)
  await page.getByRole('button', {name:'編輯行程項目：暫存測試'}).click()
  await stopDialog.getByRole('button', {name:'刪除項目'}).click()
  await stopDialog.waitFor({state:'hidden'})
  await page.getByRole('button', {name:'編輯行程項目：暫存測試'}).waitFor({state:'hidden'})
  assert.equal(await cards.count(), originalCount)
  await page.getByRole('button', {name:'復原',exact:true}).click()
  await page.getByRole('status').filter({hasText:/^已儲存 /}).waitFor().catch(async error => { console.error(await page.locator('.trip-autosave:visible').innerText()); throw error })
  await page.getByRole('button', {name:'編輯行程項目：暫存測試'}).click()
  await stopDialog.getByRole('button', {name:'刪除項目'}).click()
  await stopDialog.waitFor({state:'hidden'})
  // Chrome's implicit touch capture must not cancel the swipe when capture moves to the card.
  const touch = await page.context().newCDPSession(page)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 1 })
  const firstCard = cards.first().locator('.planner-stop-content')
  await firstCard.scrollIntoViewIfNeeded()
  const firstBounds = await firstCard.boundingBox()
  const x = firstBounds.x + firstBounds.width / 2, y = firstBounds.y + firstBounds.height / 2
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y }] })
  for (let step = 1; step <= 12; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x - step * 9, y }] })
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await cards.first().getByRole('button', { name: '刪除', exact: true }).click()
  await page.getByRole('button', { name: '復原', exact: true }).click()
  assert.equal(await cards.count(), originalCount)
  assert.equal(await page.getByRole('button', { name: '調整順序', exact: true }).count(), 0)
  const sort = page.getByLabel('排序', { exact: true })
  await expect(page.locator('.stop-reorder-grip')).toHaveCount(0)
  await sort.selectOption('manual')
  await expect(page.getByText('拖曳右側把手調整順序', { exact:true })).toBeVisible()
  await sort.selectOption('time')
  const switchOrder = page.getByRole('dialog', { name:'確認操作' })
  await switchOrder.getByRole('button', { name:'取消', exact:true }).click()
  await expect(switchOrder).toBeHidden()
  await expect(sort).toHaveValue('manual')
  const sortTitles = await cards.locator('.trip-stop-title').allTextContents()
  const grip = cards.first().locator('.stop-reorder-grip')
  await grip.evaluate(element => element.scrollIntoView({block:'center',behavior:'instant'}))
  const gripBounds = await grip.boundingBox()
  assert.equal(gripBounds.width, 44)
  assert.equal(gripBounds.height, 44)
  const secondBounds = await cards.nth(1).boundingBox()
  const gripX = gripBounds.x + gripBounds.width / 2, gripY = gripBounds.y + gripBounds.height / 2
  const endY = secondBounds.y + secondBounds.height / 2 + 12
  const hit = await page.evaluate(({x,y}) => document.elementFromPoint(x,y)?.closest('button')?.outerHTML, {x:gripX,y:gripY})
  assert.match(hit ?? '', /stop-reorder-grip/, JSON.stringify({hit,gripX,gripY}))
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: gripX, y: gripY }] })
  await expect(cards.first()).toHaveAttribute('data-direct-sorting','true')
  for (let step = 1; step <= 12; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: gripX, y: gripY + (endY - gripY) * step / 12 }] })
    await page.waitForTimeout(16)
  }
  await expect(page.locator('.planner-timeline:visible [data-stop-drop]')).toHaveCount(1)
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  assert.deepEqual(await cards.locator('.trip-stop-title').allTextContents(), [sortTitles[1], sortTitles[0], ...sortTitles.slice(2)])
  await cards.nth(1).getByRole('button', {name:/編輯行程項目/}).click()
  await stopDialog.getByRole('button', {name:'上移項目'}).click()
  await stopDialog.waitFor({state:'hidden'})
  assert.deepEqual(await cards.locator('.trip-stop-title').allTextContents(), sortTitles)
  await touch.send('Emulation.setTouchEmulationEnabled', { enabled: false })
  await touch.detach()
  const keyboardGrip = cards.first().getByRole('button', { name:/調整順序/ })
  await keyboardGrip.press('ArrowDown')
  await expect(cards.locator('.trip-stop-title')).toHaveText([sortTitles[1], sortTitles[0], ...sortTitles.slice(2)])
  await cards.nth(1).getByRole('button', { name:/調整順序/ }).press('ArrowUp')
  await expect(cards.locator('.trip-stop-title')).toHaveText(sortTitles)
  await grip.evaluate(element => element.scrollIntoView({block:'center',behavior:'instant'}))
  await cards.first().locator('xpath=..').evaluate(element =>
    Promise.allSettled(element.getAnimations({subtree:true}).map(animation => animation.finished)))
  const mouseGrip = await grip.boundingBox()
  const mouseTarget = await cards.nth(1).boundingBox()
  await page.mouse.move(mouseGrip.x + mouseGrip.width / 2, mouseGrip.y + mouseGrip.height / 2)
  await page.mouse.down()
  await expect(cards.first()).toHaveAttribute('data-direct-sorting','true')
  await page.mouse.move(mouseGrip.x + mouseGrip.width / 2, mouseTarget.y + mouseTarget.height / 2 + 10, { steps:10 })
  await expect(page.locator('.planner-timeline:visible [data-stop-drop]')).toHaveCount(1)
  await page.mouse.up()
  await expect(cards.locator('.trip-stop-title')).toHaveText([sortTitles[1], sortTitles[0], ...sortTitles.slice(2)])
  await cards.nth(1).getByRole('button', { name:/調整順序/ }).press('ArrowUp')
  await expect(cards.locator('.trip-stop-title')).toHaveText(sortTitles)
  await page.getByRole('button', {name:'當日設定', exact:true}).click()
  const dayDialog = page.getByRole('dialog', {name:'當日設定'})
  await dayDialog.getByLabel('住宿', {exact:true}).fill('測試住宿')
  await dayDialog.getByRole('button', {name:'完成', exact:true}).click()
  await page.getByText('測試住宿',{exact:true}).filter({visible:true}).waitFor()

  await page.getByRole('button',{name:'旅程背景資料',exact:true}).click()
  let collectCalls = 0
  let verifyCalls = 0
  let requestsBeforeReload = 0
  let completed = false
  let includeAmbiguousSuggestions = true
  await page.route('**/inventory-guide', () => { throw new Error('Local inventory should skip Groq') })
  await page.route('**/research-trip-places', route => {
    const { candidates, tavilyAllowance, collectOnly } = JSON.parse(route.request().postDataJSON().text)
    collectCalls++
    assert.equal(collectOnly, true)
    assert.equal(tavilyAllowance, 0)
    assert.equal(candidates.some(item => /機場|airport/i.test(item.name)), false)
    return route.fulfill({ json: { places: candidates.map((candidate, index) => ({
      index, name: candidate.name, category: candidate.category || 'attraction',
      ...(/大教堂|三十六古街|長安名勝群/.test(candidate.name)
        ? { status: 'verifying', evidenceToken: candidate.name } : { status: 'missing' }),
    })) } })
  })
  await page.route('**/verify-guide-sources', route => {
    verifyCalls++
    const { tokens } = JSON.parse(route.request().postDataJSON().text)
    assert.equal(tokens.length, 3, JSON.stringify(tokens))
    if (verifyCalls === 1) return route.fulfill({
      headers: { 'Retry-After': '3', 'X-Guide-Notices': 'GROQ_RATE_LIMITED', 'Access-Control-Expose-Headers': 'Retry-After, X-Guide-Notices' },
      json: { unavailable: [], places: tokens.map((token, index) => ({
        index, name: token, category: 'attraction', status: 'verifying', evidenceToken: token,
      })) },
    })
    completed = true
    return route.fulfill({ json: { unavailable: [], places: tokens.map((token, index) => ({
      index, name: token, category: 'attraction', description: token + ' 測試介紹', websiteUrl: 'https://example.com/guide',
      imageUrl: png, photoCreditUrl: 'https://commons.wikimedia.org/wiki/File:Test.jpg', photoSource: 'Photo CC BY 4.0',
      ...(includeAmbiguousSuggestions && /三十六古街/.test(token) ? { suggestions: ['越南北部', '河粉'].map(name => ({
        name, category:'attraction', description:'測試候選', websiteUrl:'https://example.com/guide', address:'',
      })) } : {}),
    })) } })
  })
  const readTrip = () => page.evaluate(async ({base,id}) => {
    const {connection} = await import(base+'src/services/sharedItinerary.ts')
    const {firestore,db} = await connection
    const {revision,days,places,startDate,endDate} = (await firestore.getDocFromServer(firestore.doc(db,'trips',id))).data()
    const activity = await firestore.getDocsFromServer(firestore.collection(db,'tripActivities',id,'entries'))
    return {revision,days,places,startDate,endDate,activityIds:activity.docs.map(doc => doc.id).sort()}
  }, {base,id})
  async function openAI() {
    await page.locator('summary[aria-label="更多資料操作"]').click()
    await page.getByRole('button',{name:'AI 整理資料',exact:true}).click()
  }
  await page.getByRole('status').filter({hasText:/^儲存中…$/}).waitFor({state:'hidden'})
  const before = await readTrip()
  await openAI()
  assert.equal(collectCalls, 0)
  await page.getByRole('button',{name:'開始整理',exact:true}).click()
  const preview = page.getByRole('region', { name: 'AI 整理預覽' })
  await preview.waitFor({timeout:20000}).catch(async error => {
    console.error(await page.locator('.trip-places [role=status]').allTextContents(), { collectCalls, verifyCalls })
    throw error
  })
  assert.equal(await page.locator('.trip-guide-card').getByAltText(/河內大教堂/).count(), 0)
  assert.deepEqual(await readTrip(), before)
  await expect(preview.getByRole('checkbox',{name:/越南北部/}).first()).not.toBeChecked()
  await expect(preview.getByRole('checkbox',{name:/河粉/}).first()).not.toBeChecked()
  includeAmbiguousSuggestions = false
  await preview.getByRole('button',{name:'取消預覽',exact:true}).click()
  await preview.waitFor({state:'hidden'})
  assert.deepEqual(await readTrip(), before)
  collectCalls = 0
  verifyCalls = 0
  await openAI()
  await page.getByRole('button',{name:'開始整理',exact:true}).click()
  await preview.waitFor({timeout:20000})
  // Keep the date draft pending until AI Apply schedules the combined autosave.
  const extension = new Date(before.startDate + 'T00:00:00Z')
  extension.setUTCDate(extension.getUTCDate() + before.days.length)
  const extendedEnd = extension.toISOString().slice(0,10)
  await tools.click()
  await page.getByRole('button',{name:'旅程設定',exact:true}).click()
  await page.evaluate(() => {
    const setTimeout = window.setTimeout
    window.setTimeout = (callback, delay, ...args) =>
      setTimeout.call(window, callback, delay === 650 ? 60_000 : delay, ...args)
    window.addEventListener('restore-guide-test-autosave', () => { window.setTimeout = setTimeout }, { once:true })
  })
  try {
    await page.getByLabel('結束日期').fill(extendedEnd)
    await page.getByRole('button',{name:'關閉編輯工具'}).click()
    await page.getByRole('button',{name:'旅程背景資料',exact:true}).click()
    await preview.waitFor()
    assert.deepEqual(await readTrip(), before)
  } finally {
    await page.evaluate(() => window.dispatchEvent(new Event('restore-guide-test-autosave')))
  }
  await preview.getByRole('button',{name:'套用',exact:true}).click()
  requestsBeforeReload = collectCalls
  await page.locator('.trip-guide-card').getByAltText(/河內大教堂/).waitFor()
  await page.getByRole('button',{name:/查看詳細資料：.*河內大教堂/}).click()
  await page.locator('.trip-guide-dialog .trip-guide-description').filter({hasText:/河內大教堂.*測試介紹/}).waitFor()
  await page.getByRole('button',{name:'關閉詳細資料'}).click()
  await page.locator('.trip-guide-dialog').waitFor({state:'hidden'})
  assert.equal(completed, true)
  assert.equal(collectCalls, requestsBeforeReload)
  assert.equal(verifyCalls, 2)
  assert.equal(await page.getByRole('heading',{name:/河內大教堂/}).count(),1)
  await page.locator('.trip-guide-card').getByAltText(/河內大教堂/).waitFor()
  await page.getByRole('status').filter({hasText:/^已儲存 /}).waitFor()
  assert.equal(await page.evaluate(()=>document.documentElement.scrollWidth),390)
  const guest = (await actor()).page
  const token=await page.evaluate(async({base,id})=>{const {connection}=await import(base+'src/services/sharedItinerary.ts');const {firestore,db}=await connection;return (await firestore.getDocFromServer(firestore.doc(db,'tripShareSettings',id))).data().viewLinkToken},{base,id})
  await guest.goto(base+'?trip='+id+'&view='+token)
  const firstStop = guest.locator('.planner-timeline:visible li').first()
  await firstStop.locator('.timeline-marker').waitFor()
  assert.equal(await firstStop.getAttribute('data-category'), 'leisure')
  assert.equal(await firstStop.locator('.timeline-marker .sr-only').textContent(), '自由活動')
  const more = guest.locator('summary[aria-label="更多旅程操作"]')
  assert.equal(await guest.getByLabel('帳戶選單').count(),0)
  assert.equal(await more.evaluate(element=>element.parentElement.open), false)
  await more.click()
  await guest.getByRole('button',{name:'匯出',exact:true}).click()
  await guest.getByRole('button',{name:'下載純文字'}).waitFor()
  await guest.keyboard.press('Escape')
  const dateTrigger = guest.locator('.trip-date-trigger:visible')
  await dateTrigger.click()
  const dateDialog = guest.getByRole('dialog', { name: '選擇日期' })
  await dateDialog.waitFor()
  await dateDialog.locator('.trip-date-options button').nth(1).click()
  await dateDialog.waitFor({state:'hidden'})
  await guest.getByRole('button', {name:'上一天'}).click()
  await firstStop.waitFor()
  const detailButton = firstStop.getByRole('button',{name:/查看詳細資料/})
  await detailButton.click()
  assert.equal(await detailButton.getAttribute('aria-expanded'),'true')
  await firstStop.locator('.trip-stop-detail').waitFor()
  await detailButton.click()
  const cover = guest.locator('.trip-day-cover:visible').first()
  await cover.locator('img').evaluate(image => image.decode())
  const card = await firstStop.locator('.planner-stop-content').boundingBox()
  const marker = await firstStop.locator('.timeline-marker').boundingBox()
  assert.ok(marker.x >= card.x && marker.x + marker.width < card.x + card.width)
  assert.ok(card.width >= 340)
  await guest.getByRole('button',{name:'旅程背景資料',exact:true}).click()
  await guest.locator('.trip-guide-card').getByRole('heading',{name:/河內大教堂/}).waitFor()
  assert.equal(await guest.getByRole('button',{name:'AI 整理資料',exact:true}).count(),0)
  const region = guest.locator('.trip-guide-card').filter({ has: guest.getByRole('heading', { name: '寧平', exact: true }) })
  const openRegion = region.getByRole('button', { name: '查看詳細資料：寧平' })
  await openRegion.focus()
  await guest.keyboard.press('Enter')
  const detail = guest.getByRole('dialog', { name: '寧平' })
  await detail.getByRole('link', { name: 'Google Maps' }).waitFor()
  await detail.getByAltText('寧平長安名勝群').waitFor()
  await detail.getByRole('heading', { name: '旅程安排' }).waitFor()
  for (const viewport of [{ width: 390, height: 844 }, { width: 1440, height: 900 }]) {
    await guest.setViewportSize(viewport)
    await detail.evaluate(element => Promise.allSettled(element.getAnimations({subtree:true}).map(animation => animation.finished)))
    const bounds = await detail.boundingBox()
    assert.ok(Math.abs(bounds.x - (viewport.width - bounds.width) / 2) < 2)
    assert.ok(Math.abs(bounds.y - (viewport.height - bounds.height) / 2) < 2)
  }
  await guest.setViewportSize({ width: 390, height: 844 })
  await guest.keyboard.press('Escape')
  await detail.waitFor({ state: 'hidden' })
  assert.equal(await openRegion.evaluate(element => document.activeElement === element), true)
  const photo = region.getByAltText('寧平長安名勝群')
  await photo.scrollIntoViewIfNeeded()
  const bounds = await photo.boundingBox()
  await guest.mouse.click(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await detail.getByRole('button', { name: 'Day 2 行程' }).click()
  await detail.waitFor({ state: 'hidden' })
  await guest.getByRole('button', { name: '每日行程', exact: true, pressed: true }).waitFor()
  const undoGuide = page.getByRole('button', {name:'復原',exact:true})
  const beforeUndo = await readTrip()
  assert.equal(beforeUndo.revision, before.revision + 1)
  assert.equal(beforeUndo.endDate, extendedEnd)
  assert.equal(beforeUndo.days.length, before.days.length + 1)
  await undoGuide.click()
  await page.waitForFunction(() => !document.querySelector('.trip-places [alt*="河內大教堂"]'))
  await page.getByRole('status').filter({hasText:/^已儲存 /}).waitFor()
  const restored = await readTrip()
  assert.equal(restored.endDate, extendedEnd)
  assert.deepEqual(restored.days, [...before.days, beforeUndo.days.at(-1)])
  assert.deepEqual(restored.places ?? [], before.places ?? [])
  async function updateAsCollaborator(note, placeName) {
    await page.evaluate(async ({base,id,note,placeName}) => {
      const {firestore,db} = await (await import(base+'src/services/sharedItinerary.ts')).connection
      const {emptyPlace,parseTrip,updateTrip} = await import(base+'src/features/trips/trips.ts')
      const snapshot = await firestore.getDocFromServer(firestore.doc(db,'trips',id))
      const latest = parseTrip(id,snapshot.data())
      latest.days[0].stops[0].note = note
      for(const name of Array.isArray(placeName) ? placeName : [placeName]) latest.places.push({...emptyPlace(),name})
      await updateTrip(latest)
    }, {base,id,note,placeName})
    return readTrip()
  }
  const photoNames=Array.from({length:7},(_,index)=>'Photo fixture '+index)
  await updateAsCollaborator('Photo fixture note', photoNames)
  await page.locator('.trip-guide-card').getByRole('heading',{name:photoNames[0],exact:true}).waitFor()
  const beforePhoto=await readTrip()
  const aiBefore={collectCalls,verifyCalls}
  let photoCalls=0
  await page.route('**/research-place',route=>{
    photoCalls++
    const request=JSON.parse(route.request().postDataJSON().text)
    assert.equal(request.lookupVersion,2)
    assert.equal(request.findPhoto,true)
    if(photoCalls===6) return route.fulfill({status:429,headers:{'Retry-After':'5','Access-Control-Expose-Headers':'Retry-After'},json:{error:'SITE_RATE_LIMITED'}})
    return route.fulfill({json:{candidates:[{
      title:request.name,excerpt:'Verified public source.',sourceUrl:'https://en.wikipedia.org/?curid=42',sourceLabel:'維基百科',match:'same-place',
      imageUrl:'https://upload.wikimedia.org/test.png',photoCreditUrl:'https://commons.wikimedia.org/wiki/File:Test.jpg',photoSource:'Photo CC BY 4.0',
    }]}})
  })
  await expect(page.getByRole('button',{name:'搜尋照片',exact:true})).toBeVisible()
  assert.equal(photoCalls,0)
  await page.getByRole('button',{name:'搜尋照片',exact:true}).click()
  await expect(page.getByRole('region',{name:'確認照片搜尋'})).toBeVisible()
  assert.equal(photoCalls,0)
  assert.deepEqual({collectCalls,verifyCalls},aiBefore)
  await page.getByRole('button',{name:'開始搜尋',exact:true}).click()
  const photoPreview=page.getByRole('region',{name:'照片預覽'})
  await expect(page.getByRole('status').filter({hasText:'額度恢復後會自動續跑'})).toBeVisible({timeout:20000})
  await expect(photoPreview).toBeVisible()
  await expect(photoPreview.getByRole('checkbox')).toHaveCount(5)
  await expect(photoPreview.getByRole('button',{name:'套用',exact:true})).toBeDisabled()
  assert.equal(photoCalls,6)
  assert.deepEqual({collectCalls,verifyCalls},aiBefore)
  assert.deepEqual(await readTrip(),beforePhoto)
  await expect(photoPreview.getByRole('checkbox')).toHaveCount(7,{timeout:20000})
  await expect(photoPreview.getByRole('button',{name:'取消預覽',exact:true})).toBeEnabled()
  assert.equal(photoCalls,8)
  assert.deepEqual({collectCalls,verifyCalls},aiBefore)
  assert.deepEqual(await readTrip(),beforePhoto)
  await photoPreview.getByRole('button',{name:'取消預覽',exact:true}).click()
  await expect(photoPreview).toBeHidden()
  assert.deepEqual(await readTrip(),beforePhoto)

  async function openFreshPreview() {
    collectCalls = 0
    verifyCalls = 0
    await openAI()
    await page.getByRole('button',{name:'開始整理',exact:true}).click()
    await preview.waitFor({timeout:20000})
  }
  await openFreshPreview()
  const remoteBeforeApply = await updateAsCollaborator('Collaborator stop note', 'Unlinked collaborator place')
  await expect(preview.getByRole('alert')).toContainText('行程或地點已有更新')
  const applyPreview = preview.getByRole('button',{name:'套用',exact:true})
  await expect(applyPreview).toBeDisabled()
  await applyPreview.evaluate(button => button.click())
  assert.deepEqual(await readTrip(), remoteBeforeApply)
  await preview.getByRole('button',{name:'取消預覽',exact:true}).click()

  await openFreshPreview()
  await applyPreview.click()
  await expect(undoGuide).toBeEnabled()
  await page.getByRole('status').filter({hasText:/^已儲存 /}).waitFor()
  const remoteBeforeUndo = await updateAsCollaborator('Updated after apply', 'Unlinked place after apply')
  await expect(undoGuide).toHaveCount(0)
  assert.deepEqual(await readTrip(), remoteBeforeUndo)
  console.log('PASS stale preview and undo preserve collaborator stop fields and unlinked places')
  console.log('PASS confirmation, preview and cancel isolation, undo preserves extended dates and generated day ID, quota wait, photo display, guest read-only')
} finally { await browser.close() }

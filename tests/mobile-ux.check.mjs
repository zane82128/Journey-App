import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base = process.env.TEST_APP_URL ?? 'http://127.0.0.1:4187/'
const browser = await chromium.launch()
try {
  for (const viewport of [{ width: 390, height: 844 }, { width: 360, height: 800 }]) {
    const page = await browser.newPage({ viewport, reducedMotion: 'reduce' })
    await page.goto(base)
    const id = await page.evaluate(async base => {
      const { connection } = await import(base + 'src/services/sharedItinerary.ts')
      const { auth, authModule } = await connection
      if (!auth.emulatorConfig || auth.app.options.projectId !== 'demo-hanoi') throw Error('Demo only')
      const sub = crypto.randomUUID()
      await authModule.signInWithCredential(auth, authModule.GoogleAuthProvider.credential(
        JSON.stringify({ sub, email: sub + '@example.com', email_verified: true, ...(innerWidth > 375 ? { name: 'Mobile guest' } : {}) }),
      ))
      const { createTrip } = await import(base + 'src/features/trips/trips.ts')
      return createTrip(auth.currentUser.uid, 'Mobile layout fixture')
    }, base)
    await page.goto(base + '#trip/' + id)
    const nickname = page.getByRole('region', { name: '設定旅程暱稱' })
    await expect(nickname).toBeVisible()
    await nickname.getByRole('button', { name: '略過' }).click()
    await expect(nickname).toHaveCount(0)
    const dates = page.getByRole('group', { name: '選擇旅程天數' })
    const add = page.getByRole('button', { name: '新增行程項目' })
    await expect(dates).toBeVisible()
    await expect(page.getByRole('button', { name: '上一天' })).toHaveCount(0)
    await expect(add).toBeVisible()
    assert.ok((await dates.boundingBox()).y < (await add.boundingBox()).y)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
    await add.click()
    const dialog = page.getByRole('dialog', { name: '新增行程項目' })
    const save = dialog.getByRole('button', { name: '完成', exact: true })
    await expect(dialog).toBeVisible()
    const layout = await dialog.evaluate(element => ({
      maxHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflow: getComputedStyle(element).overflowY,
      width: element.clientWidth,
      scrollWidth: element.scrollWidth,
    }))
    assert.ok(layout.maxHeight <= viewport.height)
    assert.ok(layout.scrollWidth <= layout.width + 1)
    assert.ok(['auto', 'scroll'].includes(layout.overflow) || layout.scrollHeight <= layout.maxHeight)
    await dialog.getByLabel('項目名稱').fill('Mobile saved activity')
    await dialog.getByLabel('開始時間').fill('12:30')
    await save.scrollIntoViewIfNeeded()
    await save.click()
    await expect(page.getByRole('status').filter({hasText:/^已儲存 /})).toBeVisible()
    await expect(page.locator('.planner-save-dock')).toHaveCount(0)
    await expect(page.locator('.planner-timeline:visible').getByText('Mobile saved activity', { exact: true })).toBeVisible()
    await page.getByRole('button', { name: '旅程背景資料' }).click()
    await expect(page.getByRole('heading', { name: '旅程資料' })).toBeVisible()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
    await page.getByRole('button', { name: '每日行程' }).click()
    await add.click()
    await dialog.getByLabel('項目名稱').fill('Earlier activity')
    await dialog.getByLabel('開始時間').fill('09:00')
    await save.click()
    const saved = page.getByRole('status').filter({hasText:/^已儲存 /})
    await expect(saved).toBeVisible()
    const sort = page.getByLabel('排序', {exact:true})
    await sort.selectOption('manual')
    await expect(saved).toBeVisible()
    const grips = page.locator('.planner-timeline:visible .stop-reorder-grip')
    await expect(grips).toHaveCount(2)
    await grips.first().press('ArrowDown')
    await expect(saved).toBeVisible()
    await grips.nth(1).press('ArrowUp')
    await expect(saved).toBeVisible()
    await sort.selectOption('time')
    await page.getByRole('dialog', {name:'確認操作'}).getByRole('button',{name:'確認',exact:true}).click()
    await expect(grips).toHaveCount(0)
    await expect(saved).toBeVisible()
    await page.getByRole('button', {name:'旅伴管理'}).click()
    const members = page.getByRole('dialog', {name:'旅伴管理'})
    await members.getByRole('button', {name:'活動紀錄'}).click()
    await expect(members.getByText('調整行程順序', {exact:true})).toHaveCount(1)
    await members.getByRole('button', {name:'關閉旅伴管理'}).click()
    await expect(members).toBeHidden()
    await sort.selectOption('manual')
    await page.getByRole('button', {name:/住宿 新增住宿/}).click()
    await page.getByRole('textbox', {name:'住宿',exact:true}).fill('Riverside hotel')
    await page.locator('.trip-inline-editor').getByRole('button', {name:'完成'}).click()
    await expect(page.getByRole('button', {name:/住宿 Riverside hotel/})).toBeVisible()
    await expect(saved).toBeVisible()
    await page.getByRole('button', {name:'旅程背景資料'}).click()
    await page.getByRole('button', {name:'新增第一個地點'}).click()
    const place = page.locator('#guide-place-editor')
    await place.getByLabel('地點名稱').fill('Venue fixture')
    await place.getByRole('button', {name:'儲存地點'}).click()
    const card = page.locator('.trip-guide-card').filter({hasText:'Venue fixture'})
    await card.getByRole('button', {name:'加入行程'}).click()
    const chooser = card.getByRole('combobox', {name:'連結到行程'})
    await expect(chooser.locator('option')).toHaveText(['選擇日期與項目','Day 1 · 09:00 · Earlier activity','Day 1 · 12:30 · Mobile saved activity'])
    await chooser.selectOption({label:'Day 1 · 09:00 · Earlier activity'})
    await card.getByRole('button', {name:'連結',exact:true}).click()
    await expect(saved).toBeVisible()
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth), viewport.width)
    if (viewport.width === 390) {
      await page.route('**/schedule-place', route => route.fulfill({ json: {
        day: 0, before: 0, time: '10:00', reason: '靠近既有活動', title: 'AI suggestion', address: 'Hanoi',
        category: 'attraction', mapLink: 'https://www.google.com/maps/search/?api=1&query=Hanoi',
      } }))
      await page.getByText('更多', {exact:true}).click()
      await page.getByRole('button', {name:'AI 安排地點'}).click()
      const schedule = page.getByRole('dialog', {name:'AI 安排地點'})
      await schedule.getByLabel('Google Maps 地點連結').fill('https://www.google.com/maps/search/?api=1&query=Hanoi')
      await schedule.getByRole('button',{name:'安排到行程'}).click()
      const proposal = schedule.getByRole('region',{name:'安排建議'})
      await expect(proposal.getByText('AI suggestion')).toBeVisible()
      await proposal.getByRole('button',{name:'加入行程'}).click()
      await expect(schedule.getByText('已加入 Day 1')).toBeVisible()
      await schedule.getByRole('button',{name:'查看項目'}).click()
      await expect(page.locator('.planner-timeline:visible').getByText('AI suggestion',{exact:true})).toBeVisible()
      await expect(page.getByRole('status').filter({hasText:/^已儲存 /})).toBeVisible()
      const rows = page.locator('.planner-timeline:visible > li')
      const readTrip = (operation) => page.evaluate(async ({base,id,operation}) => {
        const {firestore,db} = await (await import(base+'src/services/sharedItinerary.ts')).connection
        const {parseTrip,updateTrip,emptyStop} = await import(base+'src/features/trips/trips.ts')
        const ref = firestore.doc(db,'trips',id)
        const trip = parseTrip(id, (await firestore.getDocFromServer(ref)).data())
        const day = trip.days[0]
        if (operation === 'append') day.stops.push({ ...emptyStop(), title:'Added during drag' })
        if (operation === 'notes') day.notes = 'Edited while confirmation was open'
        if (operation === 'mode') day.stopOrder = 'time'
        return operation ? updateTrip(trip) : trip
      }, {base,id,operation})
      async function startDrag() {
        const grip = rows.first().locator('.stop-reorder-grip')
        await grip.evaluate(element => {
          element.scrollIntoView({ block:'center',behavior:'instant' })
          element.addEventListener('pointerdown', event => { element.dataset.testPointer = String(event.pointerId) }, {once:true})
        })
        const start = await grip.boundingBox()
        const target = await rows.nth(1).boundingBox()
        await page.mouse.move(start.x + start.width / 2, start.y + start.height / 2)
        await page.mouse.down()
        await expect(rows.first()).toHaveAttribute('data-direct-sorting','true')
        return {grip, clientY:target.y + target.height}
      }
      async function releaseDrag({grip, clientY}) {
        // Dispatch only the release at the new position, without any pointermove or RAF.
        await grip.evaluate((element,y) => element.dispatchEvent(new PointerEvent('pointerup', {
          pointerId:Number(element.dataset.testPointer), clientY:y, pointerType:'mouse',bubbles:true,isPrimary:true,
        })), clientY)
        await page.mouse.up()
      }
      const initial = await readTrip()
      await releaseDrag(await startDrag())
      await expect(saved).toBeVisible()
      assert.notEqual((await readTrip()).days[0].stops[0].id, initial.days[0].stops[0].id)

      const activeDrag = await startDrag()
      const appended = await readTrip('append')
      await expect(rows.filter({hasText:'Added during drag'})).toHaveCount(1)
      await releaseDrag(activeDrag)
      await expect(page.getByRole('status').filter({hasText:/^儲存中…$/})).toHaveCount(0)
      const afterDrop = await readTrip()
      assert.equal(afterDrop.revision, appended.revision)
      assert.deepEqual(afterDrop.days[0].stops, appended.days[0].stops)

      const confirmation = page.getByRole('dialog',{name:'確認操作'})
      await sort.selectOption('time')
      await expect(confirmation).toBeVisible()
      const withNote = await readTrip('notes')
      await expect(page.getByRole('button',{name:/備註 Edited while confirmation was open/})).toHaveCount(1)
      await confirmation.getByRole('button',{name:'確認',exact:true}).click()
      await expect(sort).toHaveValue('time')
      await expect(saved).toBeVisible()
      const switched = await readTrip()
      assert.equal(switched.revision, withNote.revision + 1)
      assert.deepEqual(switched.days[0], {...withNote.days[0],stopOrder:'time'})

      await sort.selectOption('manual')
      await expect(saved).toBeVisible()
      await sort.selectOption('time')
      await expect(confirmation).toBeVisible()
      const changedMode = await readTrip('mode')
      await expect(grips).toHaveCount(0)
      await confirmation.getByRole('button',{name:'確認',exact:true}).click()
      await expect(page.getByRole('status').filter({ hasText:'當日行程或排序模式已有更新，請重新選擇排序方式。' })).toBeVisible()
      assert.equal((await readTrip()).revision, changedMode.revision)
      console.log('PASS final pointerup coordinate, full row sequence guard, and latest-day sort confirmation')
      console.log('PASS mocked AI placement suggestion, apply, persisted result')
    }
    console.log(`PASS ${viewport.width}×${viewport.height}: itinerary order, no overflow, dialog scroll and submit, persisted reorder and coalesced activity, inline lodging, chronological place link`)
    await page.close()
  }
} finally {
  await browser.close()
}

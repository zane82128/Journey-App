import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import path from 'node:path'
import { chromium, expect } from '@playwright/test'

const base=process.env.WAREHOUSE_TEST_URL || 'http://127.0.0.1:51981/'
const out=path.join(process.env.TEMP || '.', 'journey-home-ai-evidence')
await mkdir(out,{recursive:true})
const browser=await chromium.launch()
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 await page.evaluate(async base=>{
  const {auth,authModule}=await (await import(base+'src/services/sharedItinerary.ts')).connection
  if(!auth.emulatorConfig || auth.app.options.projectId!=='demo-warehouse') throw Error('isolated emulator required')
  const sub=crypto.randomUUID()
  await authModule.signInWithCredential(auth,authModule.GoogleAuthProvider.credential(JSON.stringify({sub,email:sub+'@example.com',email_verified:true,name:'Test'})))
 },base)
 await page.goto(base+'#trips')
 const button=page.getByRole('button',{name:'AI 匯入行程'})
 await expect(button).toBeVisible()
 const geometry=await button.evaluate(el=>{
  const box=el.getBoundingClientRect(), label=el.querySelector('span').getBoundingClientRect(), icon=el.querySelector('svg').getBoundingClientRect()
  return {width:box.width,height:box.height,inside:label.left>=box.left && label.right<=box.right && label.top>=box.top && label.bottom<=box.bottom && icon.left>=box.left && icon.right<=box.right && icon.top>=box.top && icon.bottom<=box.bottom,oneLine:label.height < 30,viewport:box.right<=innerWidth && box.left>=0,overflow:document.documentElement.scrollWidth>innerWidth}
 })
 assert.ok(geometry.width>=44 && geometry.height>=44 && geometry.inside && geometry.oneLine && geometry.viewport && !geometry.overflow,JSON.stringify(geometry))
 await page.screenshot({path:path.join(out,'home-360.png')})
 await button.click()
 await expect(page.getByRole('region',{name:'AI 匯入行程'})).toBeVisible()
 await expect(page.getByLabel('旅遊筆記')).toBeVisible()
 await page.screenshot({path:path.join(out,'home-import-360.png')})
 console.log(`PASS home AI button and import; screenshots: ${out}`)
} finally { await browser.close() }

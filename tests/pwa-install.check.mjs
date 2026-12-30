import assert from 'node:assert/strict'
import { chromium, expect } from '@playwright/test'

const base=process.env.TEST_APP_URL || 'http://127.0.0.1:4194/'
const browser=await chromium.launch()
async function sendPrompt(page) {
 return page.evaluate(() => {
  const event=new Event('beforeinstallprompt',{cancelable:true})
  event.prompt=async()=>{ window.promptCalls=(window.promptCalls||0)+1; return {outcome:'dismissed'} }
  event.userChoice=Promise.resolve({outcome:'dismissed'})
  window.dispatchEvent(event)
  return event.defaultPrevented
 })
}
try {
 const page=await browser.newPage({viewport:{width:360,height:800}})
 await page.goto(base)
 await expect(page.getByRole('link',{name:'我的旅程'})).toBeVisible()
 const button=page.getByRole('button',{name:'安裝 App'})
 await expect(button).toHaveCount(0)
 await page.evaluate(()=>window.dispatchEvent(new Event('beforeinstallprompt')))
 await expect(button).toHaveCount(0)
 assert.equal(await sendPrompt(page),true)
 await expect(button).toBeVisible()
 assert.ok(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth))
 await button.click()
 await expect(button).toHaveCount(0)
 assert.equal(await page.evaluate(()=>window.promptCalls),1)
 assert.equal(await sendPrompt(page),true)
 await expect(button).toBeVisible()
 await page.evaluate(()=>window.dispatchEvent(new Event('appinstalled')))
 await expect(button).toHaveCount(0)
 assert.equal(await sendPrompt(page),false)
 await expect(button).toHaveCount(0)
 await page.close()
 for(const mode of ['display','ios']) {
  const installed=await browser.newPage()
  await installed.addInitScript(mode=>{
   if(mode==='ios') Object.defineProperty(navigator,'standalone',{value:true,configurable:true})
   else {
    const original=window.matchMedia.bind(window)
    window.matchMedia=query=>query==='(display-mode: standalone)' ? {...original(query),matches:true,addEventListener(){},removeEventListener(){}} : original(query)
   }
  },mode)
  await installed.goto(base)
  await expect(installed.getByRole('link',{name:'我的旅程'})).toBeVisible()
  assert.equal(await sendPrompt(installed),false)
  await expect(installed.getByRole('button',{name:'安裝 App'})).toHaveCount(0)
  await installed.close()
 }
 console.log('PASS PWA install capability, consume, dismissal, standalone and installed')
} finally { await browser.close() }

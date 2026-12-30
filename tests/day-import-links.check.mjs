import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'

const base=process.env.TEST_APP_URL || 'http://127.0.0.1:4194/'
const browser=await chromium.launch()
try {
 const page=await browser.newPage()
 await page.route('**/*',route=>new URL(route.request().url()).origin===new URL(base).origin ? route.continue() : route.abort())
 await page.goto(base)
 const result=await page.evaluate(async base=>{
  const {prepareDayImport}=await import(base+'src/features/ai/dayImport.ts')
  const stop=(id,title)=>({id,title,time:'',location:'https://maps.app.goo.gl/fake999',note:'',mapUrl:'https://maps.app.goo.gl/fake999'})
  const one='https://maps.app.goo.gl/abcdefg', two='https://maps.app.goo.gl/hijklmn'
  const exact=prepareDayImport(`09:30 城市公園 ${one}`, [stop('a','城市公園')])
  const partial=prepareDayImport(`09:30 城市公園 ${one}`, [stop('a','公園')])
  const sameLine=prepareDayImport(`09:30 城市公園 ${one} ${two}`, [stop('a','城市公園')])
  const sameContext=prepareDayImport(`09:30 城市公園\n${one}\n${two}`, [stop('a','城市公園')])
  const repeated=prepareDayImport(`09:30 城市公園 ${one}\n下午 城市公園 ${two}`, [stop('a','城市公園')])
  const duplicateName=prepareDayImport(`09:30 城市公園 ${one}`, [stop('a','城市公園'),stop('b','城市公園')])
  const separate=prepareDayImport(`08:30 早餐店 ${one}\n12:30 午餐店 ${two}`, [stop('a','早餐店'),stop('b','午餐店')])
  return {exact,partial,sameLine,sameContext,repeated,duplicateName,separate}
 },base)
 assert.equal(result.exact.links[0].stopId,'a')
 for(const key of ['partial','sameLine','sameContext','repeated','duplicateName']) assert.ok(result[key].links.every(link=>link.stopId===''),key)
 assert.deepEqual(result.separate.links.map(link=>link.stopId),['a','b'])
 assert.deepEqual(result.separate.links.map(link=>link.url),['https://maps.app.goo.gl/abcdefg','https://maps.app.goo.gl/hijklmn'])
 assert.ok(result.exact.stops.every(stop=>!Object.hasOwn(stop,'mapUrl') && !JSON.stringify(stop).includes('fake999')))
 console.log('PASS exact, partial, shared-line, shared-context and source-only Maps assignments')
} finally { await browser.close() }

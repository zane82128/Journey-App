import assert from 'node:assert/strict'
import { chromium } from '@playwright/test'
const base=process.env.TEST_APP_URL ?? 'http://127.0.0.1:4194/'
const browser=await chromium.launch()
try {
 const page=await browser.newPage()
 await page.goto(base)
 const actual=await page.evaluate(async base=>{
  const {emptyDay,emptyStop,orderedStops}=await import(base+'src/features/trips/tripModels.ts')
  const {itineraryText}=await import(base+'src/features/trips/tripExport.ts')
  const items=[
   ['晚上','晚餐'],['18:20','返程'],['下午','入住'],['15:20','機場'],
   ['中午','中午分開'],['上午','早餐'],['09:00','上午同時'],['','未定'],['未知','未知時間'],['傍晚','傍晚'],
  ].map(([time,title])=>({...emptyStop(),time,title}))
  const day={...emptyDay(),title:'Day 4',stops:items}
  const trip={id:'test',owner:'',title:'旅程',destination:'',startDate:'',sharing:'private',days:[emptyDay(),emptyDay(),emptyDay(),day],places:[],revision:1}
  const sorted=orderedStops(day).map(({time,title})=>({time,title}))
  const manual=orderedStops({...day,stopOrder:'manual'}).map(({time,title})=>({time,title}))
  return {sorted,manual,original:items.map(({time,title})=>({time,title})),text:itineraryText(trip),manualText:itineraryText({...trip,days:[{...day,stopOrder:'manual'}]})}
 },base)
 const expected=['早餐','上午同時','中午分開','入住','機場','傍晚','返程','晚餐','未定','未知時間']
 assert.deepEqual(actual.sorted.map(x=>x.title),expected)
 assert.deepEqual(actual.sorted.map(x=>x.time),['上午','09:00','中午','下午','15:20','傍晚','18:20','晚上','','未知'])
 assert.deepEqual(actual.manual,actual.original)
 const exported=actual.text.split('\n').filter(line=>expected.some(title=>line.endsWith(title)))
 assert.deepEqual(exported.map(line=>line.split(' · ').at(-1)),expected)
 assert.ok(actual.text.includes('上午 · 早餐'))
 assert.ok(actual.text.includes('下午 · 入住'))
 const manualExport=actual.manualText.split('\n').filter(line=>expected.some(title=>line.endsWith(title)))
 assert.deepEqual(manualExport.map(line=>line.split(' · ').at(-1)),actual.original.map(x=>x.title))
 console.log('PASS fuzzy and explicit time ordering, stable ties, untimed, manual and export')
}finally{await browser.close()}

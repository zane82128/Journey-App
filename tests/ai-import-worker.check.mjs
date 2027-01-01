import assert from 'node:assert/strict'
import test from 'node:test'
import worker from '../worker/index.mjs'
import { guidePhoto } from '../worker/guide/guideSources.mjs'
import { splitScheduleNotes } from '../src/shared/splitSchedule.ts'

test('logo and SVG files are never accepted as place photographs', async () => {
  for (const name of ['Taipei_101_logo.svg','Taipei_101_logo.png','Taipei_101_LOGO.jpg','台北101標誌.webp']) {
    assert.deepEqual(await guidePhoto(name),{})
  }
})

test('timed lines become separate stops while general notes remain', () => {
  const original = [
    '06:30 抵達桃園國際機場第二航廈',
    '09:15–11:35 搭乘 BR397 抵達河內',
    '**15:00** 河內大教堂',
    '19:30週末夜市',
    '視營業時間及食量安排',
  ].join('\n')
  const { notes, additions } = splitScheduleNotes(original, [], 40)
  assert.deepEqual(additions.map(({ time, title }) => [time, title]), [
    ['06:30', '抵達桃園國際機場第二航廈'],
    ['09:15–11:35', '搭乘 BR397 抵達河內'],
    ['15:00', '河內大教堂'],
    ['19:30', '週末夜市'],
  ])
  assert.equal(notes, '視營業時間及食量安排')
  const limited = splitScheduleNotes(original, additions.slice(0, 1), 2)
  assert.equal(limited.additions.length, 1)
  assert.ok(!limited.notes.includes('桃園國際機場'))
  assert.ok(limited.notes.includes('週末夜市'))
})

test('itinerary import authenticates Google accounts, validates Groq output and handles quotas', async context => {
  const encoder = new TextEncoder()
  const algorithm = { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256', modulusLength: 2048, publicExponent: new Uint8Array([1, 0, 1]) }
  const { privateKey, publicKey } = await crypto.subtle.generateKey(algorithm, true, ['sign', 'verify'])
  const key = { ...await crypto.subtle.exportKey('jwk', publicKey), kid: 'test-key' }
  const encode = data => Buffer.from(JSON.stringify(data)).toString('base64url')
  const now = Math.floor(Date.now() / 1000)
  const project = 'demo-itinerary'
  const origin = 'https://site.example'
  const env = { SITE_ORIGIN: origin, FIREBASE_PROJECT: project, GROQ_API_KEY: 'test', IMPORT_RATE: { limit: async () => ({ success: !limited }) } }
  const plan = { title: '東京行', destination: '東京', startDate: '', warnings: ['年份待確認'], days: [
    { title: '3/1', lodging: '上野', notes: '', stops: [{ title: '淺草', time: '', location: '', note: '' }] },
  ] }
  async function token(overrides = {}) {
    const header = encode({ alg: 'RS256', kid: key.kid })
    const claims = encode({ aud: project, iss: 'https://securetoken.google.com/' + project, exp: now + 500, iat: now - 1,
      auth_time: now - 1, sub: 'google-user', email_verified: true, firebase: { sign_in_provider: 'google.com' }, ...overrides })
    const signed = header + '.' + claims
    const signature = await crypto.subtle.sign(algorithm, privateKey, encoder.encode(signed))
    return signed + '.' + Buffer.from(signature).toString('base64url')
  }
  let limited = false
  let groqStatus = 200
  let result = plan
  let calls = 0
  let mapsCalls = 0
  let tavilyCalls = 0
  let photoLicense = 'CC BY-SA 4.0'
  let photoIsLogo = false
  let forceVerificationLimit = false
  let forceVerificationTimeout = false
  let includeUsage = false
  const guideMetrics = []
  context.mock.method(console, 'info', (label, payload) => {
    if (label === 'guide_metrics') guideMetrics.push(JSON.parse(payload))
  })
  let optimizationStatus = 200
  let optimizationSlots = []
  let scheduleTimeout = false
  let scheduleRetryAfter = ''
  const wikiQueries = new Set()
  let mapsLocation = 'https://www.google.com/maps/place/16+B%C3%A1nh+Cu%E1%BB%91n+B%C3%A0+Xu%C3%A2n,+D%E1%BB%91c+P.+Ho%C3%A8+Nhai,+Ba+%C4%90%C3%ACnh,+H%C3%A0+N%E1%BB%99i/data=!4m2'
  const mapsLink = 'https://maps.app.goo.gl/BJu4nAuTSCz4XfBf7'
  const schedule = { link: mapsLink, destination: 'Hanoi', days: [
    { title: 'Ninh Binh', stops: ['08:00 Depart Hanoi'], timedNotes: '' },
    { title: 'West Lake', stops: ['10:30 West Lake'], timedNotes: '' },
  ] }
  context.mock.method(globalThis, 'fetch', async (url, init) => {
    if (new URL(url).hostname === 'www.googleapis.com') return Response.json({ keys: [key] })
    if (new URL(url).hostname === 'api.tavily.com') {
      tavilyCalls++
      assert.equal(init.headers.Authorization, 'Bearer test-search')
      assert.equal(init.redirect, 'manual')
      const { query, ...options } = JSON.parse(init.body)
      assert.deepEqual(options, { search_depth: 'basic', max_results: 3, chunks_per_source: 1, auto_parameters: false })
      if (query === 'Egg coffee Hanoi recommendations local venues') return Response.json({ results: [
        { title: 'Egg Coffee Cafe, Hanoi', content: 'A cafe near the Old Quarter serving egg coffee.', url: 'https://cafe.example/menu' },
      ] })
      assert.equal(query, 'Example Restaurant Hanoi')
      return Response.json({ results: [
        { title: 'Example Restaurant website', content: 'An independent restaurant in Hanoi.', url: 'https://restaurant.example/menu' },
        { title: 'Unsafe', content: 'Skip', url: 'javascript:alert(1)' },
      ] })
    }
    if (new URL(url).hostname === 'www.wikidata.org') {
      assert.equal(url.searchParams.get('entity'),'Q83101')
      assert.equal(url.searchParams.get('property'),'P18')
      return Response.json({claims:{P18:[{rank:'normal',mainsnak:{datatype:'commonsMedia',datavalue:{value:'Taipei 101 from Xiangshan 20250731.jpg'}}}]}})
    }
    if (new URL(url).hostname === 'commons.wikimedia.org') {
      const isTaipei=url.searchParams.get('titles') === 'File:Taipei 101 from Xiangshan 20250731.jpg'
      if(!isTaipei) assert.equal(url.searchParams.get('titles'), 'File:Lake.jpg')
      return Response.json({ query: { pages: [{ imageinfo: [{
        thumburl: isTaipei ? 'https://thumb.wikimedia.org/taipei.jpg' : 'https://upload.wikimedia.org/lake.jpg',
        url: isTaipei ? 'https://upload.wikimedia.org/taipei.jpg' : 'https://upload.wikimedia.org/lake.jpg',
        descriptionurl: isTaipei ? 'https://commons.wikimedia.org/wiki/File:Taipei_101_from_Xiangshan_20250731.jpg' : 'https://commons.wikimedia.org/wiki/File:Lake.jpg',
        extmetadata: { Artist: { value: '<a>Example Photographer</a>' }, LicenseShortName: { value: photoLicense }, ...(photoIsLogo ? { ImageDescription: { value: 'Official logo' } } : {}) },
      }] }] } })
    }
    if (new URL(url).hostname.endsWith('.wikipedia.org')) {
      if (url.searchParams.get('pageids') === '42') return Response.json({ query: { pages: [{ pageimage: 'Lake.jpg' }] } })
      wikiQueries.add(url.searchParams.get('gsrsearch'))
      if (url.searchParams.get('gsrsearch') === '台北101') return Response.json(url.hostname === 'zh.wikipedia.org' ? {query:{pages:[
        {pageid:7253,title:'台北101',extract:'台北101是臺北的摩天大樓。',pageimage:'Taipei_101_logo.svg',
          coordinates:[{lat:25.03361111,lon:121.56444444,primary:true,globe:'earth'}],pageprops:{wikibase_item:'Q83101'}},
      ]}} : {})
      if (url.searchParams.get('gsrsearch') === 'Taipei 101') return Response.json({ query: { pages: [
        { pageid: 101, title: 'Taipei 101', extract: 'Taipei 101 is a skyscraper in Taipei, Taiwan.', pageimage: 'Lake.jpg' },
      ] } })
      if (url.searchParams.get('gsrsearch') === 'Address Fixture') return Response.json(url.hostname === 'en.wikipedia.org'
        ? { query: { pages: [{ pageid: 44, title: 'Address Fixture', extract: 'Address Fixture is located at 12 Lake Street, Hanoi.', pageimage: 'Lake.jpg' }] } } : {})
      if (url.searchParams.get('gsrsearch') === 'False Match') return Response.json({ query: { pages: [
        { pageid: 45, title: 'False Match', extract: 'False Match is located in Paris. 12 Lake Street, Hanoi is discussed elsewhere.', pageimage: 'Lake.jpg' },
      ] } })
      if (url.searchParams.get('gsrsearch') === 'Conflict After') return Response.json({ query: { pages: [
        { pageid: 47, title: 'Conflict After', extract: 'Conflict After is located at 12 Lake Street, Hanoi. It is in Paris.', pageimage: 'Lake.jpg' },
      ] } })
      if (url.searchParams.get('gsrsearch') === 'Conflicted') return Response.json({ query: { pages: [
        { pageid: 46, title: 'Conflicted', extract: 'Conflicted was formerly located at 12 Lake Street, Hanoi and is now situated at 14 Other Street, Paris.', pageimage: 'Lake.jpg' },
      ] } })
      if (url.searchParams.get('gsrsearch') === 'Ambiguous') return Response.json({ query: { pages: [
        { pageid: 71, title: 'Ambiguous (Hanoi)', extract: 'A place in Hanoi.', pageimage: 'Lake.jpg' },
        { pageid: 72, title: 'Ambiguous (Paris)', extract: 'A place in Paris.', pageimage: 'Lake.jpg' },
      ] } })
      if (url.searchParams.get('gsrsearch') === 'St Joseph Cathedral Hanoi') {
        return Response.json({ query: { pages: [{ pageid: 43, title: "St. Joseph's Cathedral, Hanoi", extract: 'A cathedral in Hanoi.' }] } })
      }
      if (url.searchParams.get('gsrsearch') !== 'Hoan Kiem Lake') return Response.json({})
      assert.equal(init.redirect, 'manual')
      return Response.json({ query: { pages: [{ pageid: 42, title: 'Hoan Kiem Lake', extract: 'A lake in Hanoi.', pageimage: 'Lake.jpg' }] } })
    }
    if (new URL(url).hostname === 'www.google.com' && init.method === 'HEAD') return new Response(null, { status: 200 })
    if (new URL(url).hostname === 'maps.app.goo.gl') {
      mapsCalls++
      assert.equal(url.href, mapsLink)
      assert.equal(init.method, 'HEAD')
      assert.equal(init.redirect, 'manual')
      return new Response(null, { status: 302, headers: { location: mapsLocation } })
    }
    calls++
    if (scheduleTimeout) throw new DOMException('timeout', 'TimeoutError')
    assert.equal(new URL(url).hostname, 'api.groq.com')
    const payload = JSON.parse(init.body)
    assert.equal(payload.model, 'openai/gpt-oss-120b')
    assert.equal(payload.reasoning_effort, 'low')
    if (payload.tools) {
      assert.deepEqual(payload.tools, [{ type: 'browser_search' }])
      assert.equal(payload.tool_choice, 'auto')
      assert.equal(payload.response_format, undefined)
      const content = JSON.parse(payload.messages[1].content)
      assert.ok(content.title)
      assert.equal(content.days, undefined)
      return Response.json({ choices: [{ finish_reason: 'stop', message: { content: 'Location research https://example.com/restaurant https://example.com/taipei' } }] })
    } else if (payload.response_format.type === 'json_object') {
      const content = JSON.parse(payload.messages[1].content)
      if (Array.isArray(content.places) && Array.isArray(content.days) && content.days[0]?.times) {
        assert.equal(payload.tools,undefined)
        if (optimizationStatus === 429) return new Response(null,{status:429,headers:{'Retry-After':'1'}})
        return Response.json({choices:[{finish_reason:'stop',message:{content:JSON.stringify({slots:optimizationSlots})}}]})
      }
      if (Array.isArray(content)) {
        if (content[0]?.index !== undefined) {
          if (content.length === 2) {
            assert.deepEqual(content.map(item => item.index), [0, 1])
            result = { places: content.map(({ index }) => ({ index, source: 0, description: 'Matched article.' })) }
          } else {
            assert.equal(content.length, 1)
            assert.equal(content[0].results.length, 1)
            if (forceVerificationLimit) return new Response(null, { status: 429 })
            if (forceVerificationTimeout) throw new DOMException('timeout', 'TimeoutError')
            result = content[0].kind === 'recommendation'
              ? { places: [{ index: content[0].index, suggestions: [{ name: 'Egg Coffee Cafe', source: 0,
                category: 'restaurant', address: 'Old Quarter', description: 'A cafe serving egg coffee.' },
                { name: 'Phở 10 Lý Quốc Sư', source: 0, category: 'restaurant', address: 'Hanoi', description: 'Already planned.' }] }] }
              : { places: [{ index: 1, source: 0, description: 'An independent restaurant in Hanoi.' }] }
          }
        } else {
          assert.equal(content.length, 2)
        }
      } else if (content.place) {
        assert.equal(content.destination, 'Hanoi')
        assert.deepEqual(content.days, schedule.days)
        assert.ok(content.research.includes('https://example.com/'))
      } else if (content.days) {
        assert.equal(content.destination, 'Hanoi')
      } else if (content.results) {
        assert.equal(content.results[0].title, 'Hoan Kiem Lake')
      } else {
        assert.equal(content.place.title, '16 Bánh Cuốn Bà Xuân')
        assert.deepEqual(content.days, schedule.days)
      }
    } else {
      assert.equal(payload.response_format.json_schema.strict, true)
      assert.equal(payload.messages[1].content, '3/1 下午淺草，住上野')
    }
    const headers = { ...(scheduleRetryAfter ? { 'Retry-After': scheduleRetryAfter } : {}), 'x-ratelimit-limit-tokens': '8000', 'x-ratelimit-remaining-tokens': groqStatus === 429 ? '0' : '6200' }
    return groqStatus === 200 ? Response.json({ ...(includeUsage ? { usage: { prompt_tokens: 123, completion_tokens: 45 } } : {}), choices: [{ finish_reason: 'stop', message: { content: JSON.stringify(result) } }] }, { headers })
      : new Response(null, { status: groqStatus, headers })
  })
  const send = (value, body = '3/1 下午淺草，住上野', allowedOrigin = origin, path = 'import') => worker.fetch(new Request('https://example.workers.dev/' + path, {
    method: 'POST', headers: { Origin: allowedOrigin, Authorization: 'Bearer ' + value },
    body: JSON.stringify({ text: body }),
  }), env)
  const signed = await token()
  const direct=[
    'https://www.google.com/maps/place/Foo,+Hanoi/@21.1,105.2,17z/data=!3d21.03!4d105.85',
    'https://www.google.com/maps/place/Bar,+Hanoi/@22.1,106.2,17z',
    'https://www.google.com/maps/search/?api=1&query=Coffee+Hanoi',
    mapsLink,
    'https://www.google.com/maps/place/Fifth,+Hanoi',
    'https://evil.example/maps/place/X',
  ]
  const savedKey=env.GROQ_API_KEY
  delete env.GROQ_API_KEY
  assert.equal((await send('bad',JSON.stringify(direct),origin,'parse-places')).status,401)
  const parsedResponse=await send(signed,JSON.stringify(direct),origin,'parse-places')
  assert.equal(parsedResponse.status,200)
  const parsed=(await parsedResponse.json()).places
  assert.deepEqual(parsed.map(x=>x.link),direct)
  assert.deepEqual(parsed.map(x=>x.status),['place','place','search','place','place','invalid'])
  assert.deepEqual(parsed[0].pin,[21.03,105.85])
  assert.deepEqual(parsed[1].pin,[22.1,106.2])
  assert.equal(parsed[2].title,'Coffee Hanoi')
  const extraLinks=[
    'https://www.google.com/maps/search/Coffee+Hanoi',
    'https://www.google.com/maps/search/Path+Term?query=Preferred+Term&q=Second+Term',
    'https://www.google.com/maps/search/Path+Term?q=Second+Term',
    'https://www.google.com/maps/place/Fake!3d21.03!4d105.85',
    'https://www.google.com/maps/place/Fake/@21,105,17z!3d21.03!4d105.85',
    'https://www.google.com/maps/place/data=!3d21.03!4d105.85',
    'https://www.google.com/maps/place/Real/@21,105,17z/data=!3d21.03!4d105.85',
  ]
  const extra=(await (await send(signed,JSON.stringify(extraLinks),origin,'parse-places')).json()).places
  assert.deepEqual(extra.map(x=>x.link),extraLinks)
  assert.deepEqual(extra.slice(0,3).map(x=>[x.status,x.title]),[['search','Coffee Hanoi'],['search','Preferred Term'],['search','Second Term']])
  assert.deepEqual(extra.slice(3).map(x=>x.pin),[null,[21,105],null,[21.03,105.85]])
  assert.equal(calls,0)
  assert.equal(tavilyCalls,0)
  mapsLocation='https://evil.example/private'
  const unsafe=(await (await send(signed,JSON.stringify([mapsLink]),origin,'parse-places')).json()).places[0]
  assert.equal(unsafe.status,'unresolved')
  assert.equal(unsafe.link,mapsLink)
  mapsLocation='https://www.google.com/maps/place/16+B%C3%A1nh+Cu%E1%BB%91n+B%C3%A0+Xu%C3%A2n,+D%E1%BB%91c+P.+Ho%C3%A8+Nhai,+Ba+%C4%90%C3%ACnh,+H%C3%A0+N%E1%BB%99i/data=!4m2'
  env.GROQ_API_KEY=savedKey
  mapsCalls=0
  const optimizeInput={places:Array.from({length:5},(_,index)=>({index,title:'Place '+index,address:'Hanoi'})),days:[{times:['08:00–09:00','12:00–13:00']}]}
  optimizationSlots=['09:00','10:00','13:00','14:00','15:00'].map((time,index)=>({index,day:0,time}))
  assert.equal((await send('bad',JSON.stringify(optimizeInput),origin,'optimize-places')).status,401)
  const optimized=await send(signed,JSON.stringify(optimizeInput),origin,'optimize-places')
  assert.equal(optimized.status,200)
  assert.deepEqual((await optimized.json()).slots,optimizationSlots)
  assert.equal(calls,1)
  optimizationStatus=429
  const limitedOptimization=await send(signed,JSON.stringify(optimizeInput),origin,'optimize-places')
  assert.equal(limitedOptimization.status,429)
  assert.equal(limitedOptimization.headers.get('Retry-After'),'1')
  assert.equal(calls,2)
  optimizationStatus=200
  optimizationSlots[0].time='12:30'
  assert.equal((await send(signed,JSON.stringify(optimizeInput),origin,'optimize-places')).status,422)
  optimizationSlots[0].time='23:30'
  assert.equal((await send(signed,JSON.stringify(optimizeInput),origin,'optimize-places')).status,422)
  assert.equal(calls,4)
  for (const times of [['12:00 午餐'],['09:00','09:00'],['9:00'],['09:00-10:00'],Array.from({length:101},(_,i)=>String(Math.floor(i/60)).padStart(2,'0')+':'+String(i%60).padStart(2,'0'))]) {
    assert.equal((await send(signed,JSON.stringify({...optimizeInput,days:[{times}]}),origin,'optimize-places')).status,400)
    assert.equal(calls,4)
  }
  calls=0
  assert.equal((await send(signed, '', 'https://unrelated.example')).status, 403)
  const tampered = signed.slice(0, signed.lastIndexOf('.') + 1) + Buffer.alloc(256).toString('base64url')
  assert.equal((await send(tampered)).status, 401)
  assert.equal((await send(await token({ aud: 'other' }))).status, 401)
  assert.equal((await send(await token({ email_verified: false }))).status, 401)
  assert.equal((await send(signed, 'x'.repeat(6001))).status, 400)
  limited = true
  const siteLimit = await send(signed)
  assert.equal(siteLimit.status, 429)
  assert.equal(siteLimit.headers.get('X-AI-Token-Remaining'), null)
  assert.equal((await siteLimit.json()).error, 'SITE_RATE_LIMITED')
  assert.equal(calls, 0)
  limited = false
  const success = await send(signed)
  assert.equal(success.status, 200)
  assert.equal(success.headers.get('X-AI-Token-Limit'), '8000')
  assert.equal(success.headers.get('X-AI-Token-Remaining'), '6200')
  assert.match(success.headers.get('Access-Control-Expose-Headers'), /X-AI-Token-Remaining/)
  assert.deepEqual((await success.json()).plan, plan)
  result = { ...plan, days: [{ ...plan.days[0], stops: [], notes: '14:00 午餐\n15:00 大教堂\n自由選擇' }] }
  const recovered = (await (await send(signed)).json()).plan.days[0]
  assert.deepEqual(recovered.stops.map(stop => stop.title), ['午餐', '大教堂'])
  assert.equal(recovered.notes, '自由選擇')
  groqStatus = 429
  const providerLimit = await send(signed)
  assert.equal(providerLimit.status, 429)
  assert.equal(providerLimit.headers.get('X-AI-Token-Remaining'), '0')
  assert.equal((await providerLimit.json()).error, 'PROVIDER_RATE_LIMITED')
  groqStatus = 200
  result = { ...plan, startDate: '2027-02-30' }
  assert.equal((await send(signed)).status, 422)
  const arrange = (input = schedule) => send(signed, JSON.stringify(input), origin, 'schedule-place')
  result = { decision: 'accept', source: 'https://example.com/restaurant', day: 1, before: 0, time: '08:30', reason: 'Near the morning itinerary.', category: 'restaurant' }
  const placed = await arrange()
  assert.equal(placed.status, 200)
  assert.deepEqual(await placed.json(), { day: result.day, before: result.before, time: '08:30', reason: result.reason + ' 營業時間尚未核實，請確認。', category: 'restaurant', title: '16 Bánh Cuốn Bà Xuân',
    address: 'Dốc P. Hoè Nhai, Ba Đình, Hà Nội', mapLink: mapsLink })
  groqStatus = 429
  scheduleRetryAfter = '7'
  const scheduleLimited = await arrange()
  assert.equal(scheduleLimited.status, 429)
  assert.equal((await scheduleLimited.json()).error, 'PROVIDER_RATE_LIMITED')
  assert.equal(scheduleLimited.headers.get('Retry-After'), '7')
  groqStatus = 200
  scheduleRetryAfter = ''
  scheduleTimeout = true
  const timeout = await arrange()
  assert.equal((await timeout.json()).error, 'AI_TIMEOUT')
  scheduleTimeout = false
  result = { ...result, before: 4 }
  assert.equal((await arrange()).status, 422)
  result = { ...result, decision: 'outside', reason: '餐廳在台北，與越南行程不符。' }
  assert.deepEqual(await (await arrange()).json(), { error: 'PLACE_OUTSIDE_TRIP', message: result.reason })
  result = { ...result, decision: 'unverified', reason: '無法確認這家餐廳的所在地。' }
  assert.deepEqual(await (await arrange()).json(), { error: 'PLACE_UNVERIFIED', message: result.reason })
  result = { ...result, decision: 'accept', before: 0, source: '' }
  assert.equal((await (await arrange()).json()).error, 'PLACE_UNVERIFIED')
  const beforeMismatch = calls
  mapsLocation = 'https://www.google.com/maps/place/Taipei+Restaurant,+Taipei,+Taiwan'
  result = { ...result, source: 'https://example.com/taipei' }
  assert.equal((await (await arrange()).json()).error, 'PLACE_OUTSIDE_TRIP')
  assert.equal(calls, beforeMismatch)
  mapsLocation = 'https://www.google.com/maps/place/' + encodeURIComponent('蘇活義大利麵坊') + '/@25.0201304,121.5335261,17z/data=!3d25.0201304!4d121.5335261'
  const coordinateMismatch = await (await arrange()).json()
  assert.equal(coordinateMismatch.error, 'PLACE_OUTSIDE_TRIP')
  assert.match(coordinateMismatch.message, /蘇活義大利麵坊.*台北.*Hanoi/)
  assert.equal(calls, beforeMismatch)
  const before = calls
  mapsLocation = 'https://unrelated.example/maps/place/Restaurant'
  assert.equal((await (await arrange()).json()).error, 'PLACE_UNRESOLVED')
  assert.equal(calls, before)
  assert.equal((await arrange({ ...schedule, link: 'https://maps.app.goo.gl.unrelated.example/location' })).status, 400)
  assert.equal(mapsCalls, 10)
  const originalNow = Date.now
  const start = originalNow()
  let cacheNow = start
  const mockedClock = context.mock.method(Date, 'now', () => cacheNow)
  try {
    mapsLocation = 'https://www.google.com/maps/place/Cache+Fixture,+Hanoi/data=!3d21.01!4d105.85'
    result = { decision: 'accept', source: 'https://example.com/restaurant', day: 1, before: 0, time: '08:30', reason: 'Nearby', category: 'restaurant' }
    const firstCalls = calls
    const cacheToken = await token({ exp: now + 4000 })
    const arrangeCache = () => send(cacheToken, JSON.stringify(schedule), origin, 'schedule-place')
    assert.equal((await arrangeCache()).status, 200)
    assert.equal(calls - firstCalls, 2)
    cacheNow = start + 30 * 60 * 1000 - 1
    assert.equal((await arrangeCache()).status, 200)
    assert.equal(calls - firstCalls, 3)
    cacheNow = start + 30 * 60 * 1000
    assert.equal((await arrangeCache()).status, 200)
    assert.equal(calls - firstCalls, 5)
  } finally {
    mockedClock.mock.restore()
  }
  const legacyResearch = input => send(signed, JSON.stringify(input), origin, 'research-place')
  const research = input => legacyResearch({ ...input, lookupVersion: 2 })
  const sourceKey = env.GROQ_API_KEY
  delete env.GROQ_API_KEY
  const sourceCalls = calls
  const exactInput = { name: 'Address Fixture', address: '12 Lake Street, Hanoi', findPhoto: true }
  const exactResponse = await research(exactInput)
  assert.equal(exactResponse.status, 200)
  const exact = (await exactResponse.json()).candidates
  assert.equal(exact.length,1)
  assert.equal(exact[0].match,'same-place')
  assert.equal(exact[0].sourceUrl,'https://en.wikipedia.org/?curid=44')
  assert.equal(exact[0].excerpt,'Address Fixture is located at 12 Lake Street, Hanoi.')
  assert.equal(exact[0].sourceLabel,'維基百科')
  assert.equal(exact[0].photoSource,'Example Photographer · CC BY-SA 4.0')
  assert.equal(exact[0].photoCreditUrl,'https://commons.wikimedia.org/wiki/File:Lake.jpg')
  assert.equal(exact[0].address,undefined)
  assert.deepEqual(await (await legacyResearch(exactInput)).json(), {
    description:'Address Fixture is located at 12 Lake Street, Hanoi.',
    websiteUrl:'https://en.wikipedia.org/?curid=44',
    imageUrl:'https://upload.wikimedia.org/lake.jpg',
    photoCreditUrl:'https://commons.wikimedia.org/wiki/File:Lake.jpg',
    photoSource:'Example Photographer · CC BY-SA 4.0',
  })
  for (const input of [
    {name:'Address Fixture',address:'Hanoi',findPhoto:true},
    {name:'Address Fixture',address:'',destination:'Hanoi',findPhoto:true},
    {name:'False Match',address:'12 Lake Street, Hanoi',findPhoto:true},
    {name:'Conflicted',address:'12 Lake Street, Hanoi',findPhoto:true},
    {name:'Conflict After',address:'12 Lake Street, Hanoi',findPhoto:true},
    {name:'Hoan Kiem Lake',address:'',findPhoto:true},
  ]) {
    const uncertain=(await (await research(input)).json()).candidates
    assert.ok(uncertain.length>0)
    assert.ok(uncertain.every(item=>item.match==='review' && !item.imageUrl))
    assert.equal((await legacyResearch(input)).status,422)
  }
  const taipeiInput={name:'台北101',address:'',destination:'台北',findPhoto:true}
  const chineseTaipei=(await (await research(taipeiInput)).json()).candidates
  assert.ok(wikiQueries.has('台北101'))
  assert.equal(chineseTaipei[0].title,'台北101')
  assert.equal(chineseTaipei[0].match,'review')
  assert.equal(chineseTaipei[0].imageUrl,undefined)
  assert.equal(chineseTaipei[0].confirmPhoto.imageUrl,'https://upload.wikimedia.org/taipei.jpg')
  assert.equal(chineseTaipei[0].confirmPhoto.photoSource,'Example Photographer · CC BY-SA 4.0')
  assert.equal((await legacyResearch(taipeiInput)).status,422)
  const pinUrl='https://www.google.com/maps/place/Taipei+101/@25,121,17z/data=!3d25.03361111!4d121.56444444'
  const pinMatch=(await (await research({...taipeiInput,mapUrl:pinUrl})).json()).candidates
  assert.equal(pinMatch[0].match,'same-place')
  assert.equal(pinMatch[0].imageUrl,'https://upload.wikimedia.org/taipei.jpg')
  const mismatch=(await (await research({...taipeiInput,mapUrl:'https://www.google.com/maps/place/Taipei+101/data=!3d35!4d139'})).json()).candidates
  assert.ok(mismatch.every(item=>item.match==='review' && !item.imageUrl && !item.confirmPhoto))
  const viewport=(await (await research({...taipeiInput,mapUrl:'https://www.google.com/maps/place/Taipei+101/@25.03361111,121.56444444,17z'})).json()).candidates
  assert.equal(viewport[0].match,'review')
  assert.ok(viewport[0].confirmPhoto)
  photoLicense='All rights reserved'
  const taipeiUnlicensed=(await (await research(taipeiInput)).json()).candidates
  assert.ok(taipeiUnlicensed.every(item=>!item.confirmPhoto && !item.imageUrl))
  photoLicense='CC BY-SA 4.0'
  photoIsLogo=true
  const logoMetadata=(await (await research(taipeiInput)).json()).candidates
  assert.ok(logoMetadata.every(item=>!item.confirmPhoto && !item.imageUrl))
  photoIsLogo=false
  const taipei=(await (await research({name:'Taipei 101',address:'',destination:'Taipei',findPhoto:true})).json()).candidates
  assert.ok(taipei.length>0)
  assert.ok(taipei.every(item=>item.match==='review' && !item.imageUrl && !item.photoSource))
  const ambiguous=(await (await research({name:'Ambiguous',address:'',findPhoto:true})).json()).candidates
  assert.ok(ambiguous.length>=2)
  assert.ok(ambiguous.every(item=>item.match==='review' && !item.imageUrl))
  assert.ok(ambiguous.some(item=>item.excerpt.includes('Paris')))
  assert.equal((await (await legacyResearch({name:'Ambiguous',address:'',findPhoto:true})).json()).error,'NO_PLACE_SOURCE')
  assert.deepEqual((await (await research({name:'Missing venue',address:'',findPhoto:true})).json()).candidates,[])
  assert.equal((await legacyResearch({name:'Missing venue',address:'',findPhoto:true})).status,422)
  assert.equal((await legacyResearch({...exactInput,lookupVersion:3})).status,400)
  photoLicense='All rights reserved'
  const unlicensed=(await (await research(exactInput)).json()).candidates
  assert.ok(unlicensed.every(item=>!item.imageUrl && !item.photoSource))
  const legacyNoPhoto=await (await legacyResearch(exactInput)).json()
  assert.equal(legacyNoPhoto.imageUrl,undefined)
  photoLicense='CC BY-SA 4.0'
  assert.equal(calls,sourceCalls)
  env.GROQ_API_KEY=sourceKey
  const batchResearch = items => send(signed, JSON.stringify(items), origin, 'research-trip-places')
  const items = [{ name: 'Hoan Kiem Lake', address: 'Hanoi' }, { name: 'Airport', address: 'Hanoi' }]
  const cathedral = { name: '河內大教堂 St. Joseph’ s Cathedral', address: 'Hanoi' }
  result = { places: [{ index: 0, name: 'Hoan Kiem Lake', category: 'attraction', source: 0, description: 'A lake in Hanoi.' },
    { index: 1, name: 'Airport', category: 'transport', source: -1 }] }
  assert.deepEqual(await (await batchResearch(items)).json(), { places: [{
    index: 0, name: 'Hoan Kiem Lake', category: 'attraction', description: 'A lake in Hanoi.',
    websiteUrl: 'https://en.wikipedia.org/?curid=42',
  }] })
  result = { places: [{ index: 0, name: '河內大教堂', category: 'attraction', source: 0, description: 'A cathedral in Hanoi.' }] }
  const cathedralResult = await (await batchResearch([cathedral, { name: '漫遊三十六古街', address: 'Hanoi' }])).json()
  assert.equal(cathedralResult.places[0].websiteUrl, 'https://en.wikipedia.org/?curid=43')
  assert.ok(wikiQueries.has('Old Quarter Hanoi'))
  assert.equal((await batchResearch(Array(9).fill(items[0]))).status, 400)
  env.TAVILY_API_KEY = 'test-search'
  result = { places: [
    { index: 0, name: 'Hoan Kiem Lake', category: 'attraction', source: 0, description: 'A lake in Hanoi.' },
    { index: 1, name: 'Example Restaurant', category: 'restaurant', source: -1, description: '' },
  ] }
  const sample = [items[0], { name: 'Example Restaurant', address: '', destination: 'Hanoi' }]
  const requestBatch = allowance => send(signed, JSON.stringify({ candidates: sample, tavilyAllowance: allowance }), origin, 'research-trip-places')
  const withoutBudget = await requestBatch(0)
  assert.equal(withoutBudget.status, 200)
  assert.equal(tavilyCalls, 0)
  assert.equal((await withoutBudget.json()).places[1].websiteUrl, undefined)
  assert.equal((await requestBatch(11)).status, 400)
  includeUsage = true
  const withBudget = await requestBatch(1)
  includeUsage = false
  assert.equal(withBudget.headers.get('X-Tavily-Search-Count'), '1')
  const supplemented = await withBudget.json()
  assert.equal(tavilyCalls, 1)
  assert.equal(supplemented.places[0].websiteUrl, 'https://en.wikipedia.org/?curid=42')
  assert.equal(supplemented.places[1].websiteUrl, 'https://restaurant.example/menu')
  assert.equal(guideMetrics.at(-1).retry, 0)
  assert.equal(guideMetrics.at(-1).unknownUsage, 0)
  assert.equal(guideMetrics.at(-1).promptTokens, 123)
  assert.equal(guideMetrics.at(-1).completionTokens, 45)

  const guideInventory = body => send(signed, JSON.stringify(body), origin, 'inventory-guide')
  result = { topics: [
    { day: 0, kind: 'region', name: 'Ninh Binh', area: 'Ninh Binh' },
    { day: 0, kind: 'recommendation', name: 'Egg coffee', area: 'Hanoi' },
    { day: 5, kind: 'region', name: 'Outside trip', area: '' },
  ] }
  const inventory = await guideInventory({ destination: 'Hanoi', days: [{ title: 'Ninh Binh', stops: [], terms: ['Egg coffee'] }] })
  assert.equal(inventory.status, 200)
  assert.equal((await inventory.json()).topics.length, 2)
  assert.equal(tavilyCalls, 1)

  const food = { name: 'Egg coffee', address: '', destination: 'Hanoi', kind: 'recommendation', excludeNames: ['Phở 10 Lý Quốc Sư 牛肉河粉'] }
  const batchMixed = allowance => send(signed, JSON.stringify({
    candidates: [items[0], food], tavilyAllowance: allowance,
  }), origin, 'research-trip-places')
  result = { places: [{ index: 0, name: 'Hoan Kiem Lake', category: 'attraction', source: 0, description: 'A lake in Hanoi.' }] }
  const waiting = await batchMixed(0)
  assert.equal((await waiting.json()).places[1].status, 'pending')
  assert.equal(tavilyCalls, 1)
  const researched = await batchMixed(1)
  assert.equal(researched.headers.get('X-Tavily-Search-Count'), '1')
  const researchedPlaces = (await researched.json()).places
  assert.equal(researchedPlaces[0].websiteUrl, 'https://en.wikipedia.org/?curid=42')
  assert.deepEqual(researchedPlaces[1].suggestions, [{ name: 'Egg Coffee Cafe', category: 'restaurant',
    address: 'Old Quarter', description: 'A cafe serving egg coffee.', websiteUrl: 'https://cafe.example/menu' }])
  assert.equal(tavilyCalls, 2)
  forceVerificationLimit = true
  result = { places: [{ index: 0, name: 'Hoan Kiem Lake', category: 'attraction', source: 0, description: 'A lake in Hanoi.' }] }
  const partial = await batchMixed(1)
  assert.equal(partial.headers.get('X-Guide-Notices'), 'GROQ_RATE_LIMITED')
  assert.equal(guideMetrics.at(-1).retry, 0)
  assert.equal(guideMetrics.at(-1).unknownUsage, 1)
  const partialPlaces = (await partial.json()).places
  assert.equal(partialPlaces[0].websiteUrl, 'https://en.wikipedia.org/?curid=42')
  assert.equal(partialPlaces[1].status, 'verifying')
  const evidence = partialPlaces[1].evidenceToken
  assert.ok(evidence)
  assert.ok(!evidence.includes('cafe.example'))
  forceVerificationLimit = false
  forceVerificationTimeout = true
  await batchMixed(1)
  assert.equal(guideMetrics.at(-1).retry, 0)
  assert.equal(guideMetrics.at(-1).unknownUsage, 1)
  forceVerificationTimeout = false
  const attempted = tavilyCalls
  forceVerificationLimit = false
  const verify = value => send(signed, JSON.stringify({ tokens: [value] }), origin, 'verify-guide-sources')
  const verified = await verify(evidence)
  assert.equal(verified.status, 200)
  assert.equal(verified.headers.get('X-Tavily-Search-Count'), '0')
  assert.equal((await verified.json()).places[0].suggestions[0].websiteUrl, 'https://cafe.example/menu')
  assert.equal(tavilyCalls, attempted)
  assert.deepEqual((await (await verify('corrupted')).json()).unavailable, [0])
  const anotherUser = await send(await token({ sub: 'another-user' }), JSON.stringify({ tokens: [evidence] }), origin, 'verify-guide-sources')
  assert.deepEqual((await anotherUser.json()).unavailable, [0])
  assert.equal(tavilyCalls, attempted)

  const beforeCollection = calls
  const beforeTavily = tavilyCalls
  const collected = await send(signed, JSON.stringify({
    collectOnly: true, tavilyAllowance: 0,
    candidates: ['Hoan Kiem Lake', '河內大教堂'].map(name => ({
      name, address: '', destination: 'Hanoi', category: 'attraction', findDescription: true,
    })),
  }), origin, 'research-trip-places')
  assert.equal(collected.status, 200)
  const staged = (await collected.json()).places
  assert.equal(staged.length, 2)
  assert.ok(staged.every(place => place.evidenceToken && place.status === 'verifying'))
  assert.equal(calls, beforeCollection)
  assert.equal(tavilyCalls, beforeTavily)
  const combined = await send(signed, JSON.stringify({ tokens: staged.map(place => place.evidenceToken) }), origin, 'verify-guide-sources')
  assert.equal(combined.status, 200)
  assert.ok((await combined.json()).places.every(place => place.description === 'Matched article.'))
  assert.equal(calls, beforeCollection + 1)

  const photoOnly = await send(signed, JSON.stringify({
    collectOnly: true, tavilyAllowance: 0,
    candidates: [{ name: 'Hoan Kiem Lake', address: '', findPhoto: true, findDescription: false,
      photoArticle: 'https://en.wikipedia.org/?curid=42' }],
  }), origin, 'research-trip-places')
  assert.equal(photoOnly.status, 200)
  assert.equal((await photoOnly.json()).places[0].imageUrl, 'https://upload.wikimedia.org/lake.jpg')
  assert.equal(calls, beforeCollection + 1)

})

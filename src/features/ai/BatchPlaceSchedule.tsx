import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AiRateLimitError, optimizePlaceBatch, parsePlaceLinks, type PlaceSuggestion } from '../../services/aiImport'
import { stopCategories, type StopCategory } from '../../shared/stopCategories'
import { splitScheduleNotes } from '../../shared/splitSchedule'
import { isShortMapsLink, mapsLink, parseStopTime, type Trip } from '../trips/trips'

type Row = { link: string; status: 'pending' | 'ready' | 'failed' | 'invalid'; selected: boolean; suggestion?: PlaceSuggestion; message?: string; editedTime?: boolean; editedCategory?: boolean; pin?: [number, number] | null }
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
function splitLinks(input: string) {
  return input.replace(/[,，](?=\s*https?:\/\/)/giu, '\n').split(/(?=https?:\/\/)|\s+/iu).map(item => item.trim()).filter(Boolean)
}
function supported(link: string) {
  const valid = mapsLink(link)
  if (!valid) return false
  const url = new URL(valid)
  return isShortMapsLink(valid) || (url.pathname.startsWith('/maps/place/') || url.pathname.startsWith('/maps/search'))
}
function overlaps(day: Trip['days'][number], time: string) {
  const parse = (value: string) => {
    const parts = value.split(':').map(Number)
    return parts[0] * 60 + parts[1]
  }
  const start = parse(time)
  if (start + 60 > 24 * 60) return true
  // Titles are irrelevant to overlap checks; truncate so long note text remains parseable.
  const noteLines = day.notes.split(/\r?\n/)
  const timedNotes = splitScheduleNotes(noteLines.map(line => line.slice(0, 120)).join('\n'), [], 2000).additions
  const bareTimes = noteLines.map(time => ({ time }))
  return [...day.stops, ...timedNotes, ...bareTimes].some(stop => {
    const normalized = stop.time.replace(/(^|–)(\d):/g, (_, prefix: string, hour: string) => prefix + '0' + hour + ':')
    const parsed = parseStopTime(normalized)
    if (!parsed) return false
    const from = parse(parsed.start), to = parsed.end ? parse(parsed.end) : from + 60
    return to <= from || (start < to && start + 60 > from)
  })
}

function normalizeInterval(value: string) {
  const normalized = value.replaceAll('：', ':').replace(/[-–—~～至]/g, '–').replace(/\s/g, '')
    .replace(/(^|–)(\d):/g, (_, prefix: string, hour: string) => prefix + '0' + hour + ':')
  const parsed = parseStopTime(normalized)
  if (!parsed || (parsed.end && parsed.end <= parsed.start)) return null
  return parsed.end ? parsed.start + '–' + parsed.end : parsed.start
}
function reservationTimes(day: Trip['days'][number]): string[] | null {
  const times = new Set<string>()
  for (const stop of day.stops) {
    if (!stop.time.trim()) continue
    const time = normalizeInterval(stop.time)
    if (!time) return null
    times.add(time)
  }
  const prefix = /^\s*(?:(?:[-*•]|[0-9]+[.)、])\s+)?(?:\*\*)?((?:[01]?[0-9]|2[0-3])[:：][0-5][0-9](?:\s*[-–—~～至]\s*(?:[01]?[0-9]|2[0-3])[:：][0-5][0-9])?)(?:\*\*)?(?=$|\s|[:：|｜、]|\p{L})/u
  const looksTimed = /^\s*(?:(?:[-*•]|[0-9]+[.)、])\s+)?(?:\*\*)?\d{1,2}[:：]/u
  for (const line of day.notes.split(/\r?\n/)) {
    const match = prefix.exec(line)
    if (!match) { if (looksTimed.test(line)) return null; continue }
    const time = normalizeInterval(match[1])
    if (!time) return null
    times.add(time)
  }
  return times.size <= 100 ? [...times] : null
}

function inferredCategory(title: string): StopCategory {
  if (/咖啡|coffee|café|cafe/iu.test(title)) return 'cafe'
  if (/餐廳|餐館|食堂|牛肉麵|拉麵|小吃|restaurant|ramen|noodle/iu.test(title)) return 'restaurant'
  return 'other'
}
function ruleSlot(trip: Trip, category: StopCategory) {
  const meal = category === 'restaurant' || category === 'cafe'
  const preferred = meal ? ['12:00', '18:00', '11:00', '19:00'] : ['09:00', '10:30', '14:00', '15:30', '17:00']
  const fallback = Array.from({ length: 27 }, (_, i) => {
    const minutes = 8 * 60 + i * 30
    return String(Math.floor(minutes / 60)).padStart(2, '0') + ':' + String(minutes % 60).padStart(2, '0')
  })
  for (let day = 0; day < trip.days.length; day++) {
    const entry = trip.days[day]
    if (entry.stops.length >= 40) continue
    for (const time of [...preferred, ...fallback]) if (!overlaps(entry, time)) return { day, time }
  }
  return null
}

export default function BatchPlaceSchedule({ raw, trip, saving, apply, onCancel }: {
  raw: string; trip: Trip; saving: boolean
  apply: (items: PlaceSuggestion[], base: Trip) => Promise<void>
  onCancel: () => void
}) {
  const [rows, setRows] = useState<Row[]>(() => splitLinks(raw).map(link => ({
    link, status: supported(link) ? 'pending' : 'invalid', selected: false,
    message: supported(link) ? '' : '不支援或無效的 Google Maps 連結。',
  })))
  const [working, setWorking] = useState(false)
  const [message, setMessage] = useState('')
  const [cooldown, setCooldown] = useState(0)
  const [paused, setPaused] = useState(false)
  const [applied, setApplied] = useState(false)
  const [aiConsent, setAiConsent] = useState(false)
  const [aiUsed, setAiUsed] = useState(false)
  const [base] = useState(trip)
  const controller = useRef<AbortController | null>(null)
  const busy = useRef(false)
  const aiConsumed = useRef(false)
  const deadline = useRef(0)
  const remaining = useRef(0)
  const applying = useRef(false)
  useLayoutEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (!cooldown || paused) return
    const timer = window.setInterval(() => {
      if (Date.now() >= deadline.current) { setCooldown(0); window.clearInterval(timer) }
      else setCooldown(Math.ceil((deadline.current - Date.now()) / 1000))
    }, 250)
    return () => window.clearInterval(timer)
  }, [cooldown, paused])
  const stale = base !== trip && !applied
  useLayoutEffect(() => { if (stale) controller.current?.abort() }, [stale])
  async function parseLinks() {
    if (busy.current || stale) return
    if (rows.length > 10) { setMessage('一次最多讀取 10 筆連結。'); return }
    const abort = new AbortController()
    controller.current = abort
    busy.current = true
    setWorking(true)
    setMessage('')
    try {
      const results = await parsePlaceLinks(rows.map(row => row.link), abort.signal)
      if (abort.signal.aborted) return
      const reservations = structuredClone(base)
      setRows(rows.map((row, index) => {
        const result = results[index]
        if (!result || result.link !== row.link || !['place', 'search', 'unresolved', 'invalid'].includes(result.status)
          || typeof result.title !== 'string' || typeof result.address !== 'string') return { ...row, status: 'invalid', selected: false, message: '無法讀取此連結。' }
        if (result.status === 'invalid' || !supported(row.link)) return { ...row, status: 'invalid', selected: false, message: '不支援或無效的 Google Maps 連結。' }
        const category = inferredCategory(result.title)
        const slot = result.title.trim() ? ruleSlot(reservations, category) : null
        if (slot) reservations.days[slot.day].stops.push({ id: crypto.randomUUID(), title: result.title, time: slot.time, location: '', note: '' })
        const warning = result.status === 'search' ? '搜尋結果尚未核實。' : result.status === 'unresolved' ? '無法解析，請手動輸入地點名稱。' : ''
        return { ...row, status: 'ready', selected: true, pin: result.pin,
          message: warning + (slot ? '建議時間未核實營業時間，請確認。' : '找不到可用時段，請手動選擇；營業時間未核實。'),
          suggestion: { title: result.title.slice(0, 120), address: result.address.slice(0, 160), mapLink: row.link, day: slot?.day ?? 0, before: 0, time: slot?.time ?? '', category, reason: '營業時間未核實' } }
      }))
    } catch { if (!abort.signal.aborted) setMessage('暫時無法讀取連結，請稍後再試。') }
    finally { controller.current = null; busy.current = false; setWorking(false) }
  }
  async function optimize() {
    if (busy.current || stale || !aiConsent || aiConsumed.current || paused || Date.now() < deadline.current) return
    const chosen = rows.filter(row => row.selected && row.suggestion)
    const targets = chosen.filter(row => !row.editedTime)
    if (!targets.length || targets.some(row => !row.suggestion!.title.trim())) { setMessage('請先確認地點名稱；已手動調整的時段會保留。'); return }
    const reserved = structuredClone(base)
    for (const row of chosen.filter(item => item.editedTime)) {
      const item = row.suggestion!
      const day = reserved.days[item.day]
      if (!day || !timePattern.test(item.time) || overlaps(day, item.time) || day.stops.length >= 40) { setMessage('手動調整的時段有衝突，請先修正。'); return }
      day.stops.push({ id: crypto.randomUUID(), title: item.title, time: item.time, location: '', note: '' })
    }
    const dayTimes = reserved.days.map(reservationTimes)
    if (dayTimes.some(times => times === null)) {
      setMessage('行程時間無法完整提供給 AI，請保留規則建議或手動安排。')
      return
    }
    const days = dayTimes.map(times => ({ times: times! }))
    const places = targets.map((row, index) => ({ index, title: row.suggestion!.title.trim(), address: row.suggestion!.address }))
    if (JSON.stringify({ places, days }).length > 22000) {
      setMessage('行程時間過多，無法完整提供給 AI；請保留規則建議或手動安排。')
      return
    }
    aiConsumed.current = true
    setAiUsed(true)
    const abort = new AbortController()
    controller.current = abort
    busy.current = true
    setWorking(true)
    setMessage('')
    try {
      const slots = await optimizePlaceBatch(places, days, abort.signal)
      if (abort.signal.aborted) return
      if (slots.length !== targets.length || new Set(slots.map(slot => slot.index)).size !== targets.length) throw Error('INVALID')
      const changes = new Map<Row, { day: number; time: string }>()
      for (const slot of slots) {
        const row = Number.isInteger(slot?.index) ? targets[slot.index] : undefined
        const day = Number.isInteger(slot?.day) ? reserved.days[slot.day] : undefined
        if (!row || !day || typeof slot.time !== 'string' || !timePattern.test(slot.time) || overlaps(day, slot.time) || day.stops.length >= 40) throw Error('INVALID')
        day.stops.push({ id: crypto.randomUUID(), title: row.suggestion!.title, time: slot.time, location: '', note: '' })
        changes.set(row, { day: slot.day, time: slot.time })
      }
      setRows(rows.map(row => changes.has(row) ? { ...row, suggestion: { ...row.suggestion!, ...changes.get(row)! }, message: 'AI 建議時間未核實營業時間，請確認。' } : row))
      setMessage('已產生建議，請確認日期、時間及營業時間。')
    } catch (error) {
      if (!abort.signal.aborted) {
        if (error instanceof AiRateLimitError) {
          deadline.current = Date.now() + error.retryAfter * 1000
          setCooldown(error.retryAfter)
          setMessage('目前用量已達上限；此預覽已使用一次 AI 優化，不會自動重試，仍可手動安排。')
        } else setMessage('無法取得安全建議，已保留原本資料，請自行調整。')
      }
    } finally { controller.current = null; busy.current = false; setWorking(false) }
  }
  function update(index: number, change: Partial<Row>) {
    setRows(previous => previous.map((row, position) => position === index ? { ...row, ...change } : row))
  }
  async function submit() {
    if (busy.current || stale || saving) return
    const chosen = rows.filter(row => row.selected)
    if (!chosen.length) return
    const candidate = structuredClone(base)
    const items: PlaceSuggestion[] = []
    for (const row of chosen) {
      const item = row.suggestion
      const day = item && candidate.days[item.day]
      if (!item || !item.title.trim() || item.title.length > 120 || item.address.length > 160 || !day || !supported(row.link) || !timePattern.test(item.time) || overlaps(day, item.time) || day.stops.length >= 40) {
        setMessage('選取的日期或時間無效、重疊或已滿，請調整後再試。')
        return
      }
      day.stops.push({ id: crypto.randomUUID(), title: item.title, time: item.time, location: '', note: '' })
      items.push({ ...item, mapLink: row.link, categoryEdited: row.editedCategory === true })
    }
    busy.current = true
    setWorking(true)
    applying.current = true
    try { await apply(items, base); setApplied(true); setMessage('已加入選取的地點。'); setRows([]) }
    catch { setMessage('旅程可能已更新，尚未套用。請重新整理後再試。') }
    finally { applying.current = false; busy.current = false; setWorking(false) }
  }
  return <section className="ai-place-result" aria-label="批次安排預覽">
    {stale && !applying.current && <p role="alert">旅程已有變更，請重新建立預覽。</p>}
    <>
      <button type="button" className="button" disabled={working || stale || !rows.some(row => row.status === 'pending')} onClick={() => void parseLinks()}>讀取地點資料</button>
      {rows.some(row => row.status === 'ready') && <>
        <p>建議僅依已知行程推算；營業時間未核實，請自行確認。</p>
        <label><input type="checkbox" checked={aiConsent} disabled={working} onChange={event => setAiConsent(event.target.checked)} />同意將選取的地點名稱、地址及行程時間傳送給 AI 優化</label>
        {aiUsed && <p>此預覽已使用一次 AI 優化，仍可手動調整。</p>}
        <button type="button" className="map" disabled={!aiConsent || aiUsed || working || stale || paused || !!cooldown} onClick={() => void optimize()}>AI 優化建議</button>
        {cooldown > 0 && !paused && <button type="button" className="map" onClick={() => { remaining.current = Math.max(0, deadline.current - Date.now()); setCooldown(Math.ceil(remaining.current / 1000)); setPaused(true) }}>暫停等待</button>}
        {paused && <button type="button" className="map" onClick={() => { deadline.current = Date.now() + remaining.current; setPaused(false) }}>繼續等待</button>}
      </>}
    </>
    <button type="button" className="map" disabled={working || saving} onClick={onCancel}>取消預覽</button>
    {paused && cooldown > 0 && <p aria-live="polite">已暫停，剩餘 {cooldown} 秒</p>}
    <ol>{rows.map((row, index) => <li key={index}>
      <p>{row.link}</p><p>{row.message || (row.status === 'pending' ? '等待安排' : row.status === 'ready' ? '已取得建議' : '')}</p>
      {row.suggestion && <div>
        <label><input type="checkbox" disabled={working} checked={row.selected} onChange={event => update(index, { selected: event.target.checked })} />{row.suggestion.title}</label>
        <>
          {row.pin && <p>連結中的地點座標：{row.pin.join(', ')}</p>}
          <label>地點名稱<input disabled={working} maxLength={120} value={row.suggestion.title} onChange={event => update(index, { suggestion: { ...row.suggestion!, title: event.target.value } })}/></label>
          <label>地址<input disabled={working} maxLength={160} value={row.suggestion.address} onChange={event => update(index, { suggestion: { ...row.suggestion!, address: event.target.value } })}/></label>
          <label>類別<select disabled={working} value={row.suggestion.category || 'other'} onChange={event => update(index, { editedCategory: true, suggestion: { ...row.suggestion!, category: event.target.value as StopCategory } })}>{Object.entries(stopCategories).map(([value,label]) => <option key={value} value={value}>{label}</option>)}</select></label>
        </>
        <label>日期<select disabled={working} value={row.suggestion.day} onChange={event => update(index, { editedTime: true, suggestion: { ...row.suggestion!, day: Number(event.target.value) } })}>{base.days.map((day, i) => <option key={day.id} value={i}>Day {i + 1}</option>)}</select></label>
        <label>時間<input disabled={working} placeholder="HH:mm" value={row.suggestion.time} maxLength={5} onChange={event => update(index, { editedTime: true, suggestion: { ...row.suggestion!, time: event.target.value } })}/></label>
      </div>}
    </li>)}</ol>
    {message && <p role="status">{message}</p>}
    <button type="button" className="button" disabled={working || stale || saving || !rows.some(row => row.selected)} onClick={() => void submit()}>確認加入</button>
  </section>
}

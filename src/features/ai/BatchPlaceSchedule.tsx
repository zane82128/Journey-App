import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { AiRateLimitError, schedulePlace, type PlaceSuggestion } from '../../services/aiImport'
import { splitScheduleNotes } from '../../shared/splitSchedule'
import { mapsLink, parseStopTime, type Trip } from '../trips/trips'

type Row = { link: string; status: 'pending' | 'ready' | 'failed' | 'invalid'; selected: boolean; suggestion?: PlaceSuggestion; message?: string; autoRetries?: number }
const timePattern = /^([01]\d|2[0-3]):[0-5]\d$/
function splitLinks(input: string) {
  return input.replace(/[,，](?=\s*https?:\/\/)/giu, '\n').split(/(?=https?:\/\/)|\s+/iu).map(item => item.trim()).filter(Boolean)
}
function supported(link: string) {
  const valid = mapsLink(link)
  if (!valid) return false
  const url = new URL(valid)
  return url.hostname === 'maps.app.goo.gl' || url.pathname.startsWith('/maps/place/')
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
  const [currentRow, setCurrentRow] = useState<number | null>(null)
  const [base] = useState(trip)
  const controller = useRef<AbortController | null>(null)
  const busy = useRef(false)
  const deadline = useRef(0)
  useLayoutEffect(() => () => controller.current?.abort(), [])
  useEffect(() => {
    if (!cooldown) return
    const timer = window.setInterval(() => {
      if (Date.now() >= deadline.current) { setCooldown(0); window.clearInterval(timer) }
      else setCooldown(Math.ceil((deadline.current - Date.now()) / 1000))
    }, 250)
    return () => window.clearInterval(timer)
  }, [cooldown])
  const stale = base !== trip
  useLayoutEffect(() => { if (stale) controller.current?.abort() }, [stale])
  async function process(target: 'pending' | 'failed' | number) {
    if (busy.current || stale || Date.now() < deadline.current) return
    busy.current = true
    setWorking(true)
    setMessage('')
    const abort = new AbortController()
    controller.current = abort
    const next = rows.map(row => ({ ...row }))
    const reservations = structuredClone(base)
    for (const row of next) {
      if (row.status !== 'ready' || !row.suggestion || !timePattern.test(row.suggestion.time)) continue
      const day = reservations.days[row.suggestion.day]
      if (day) day.stops.push({ id: crypto.randomUUID(), title: row.suggestion.title, time: row.suggestion.time, location: '', note: '' })
    }
    const waitForCooldown = () => new Promise<void>(resolve => {
      if (abort.signal.aborted || Date.now() >= deadline.current) { resolve(); return }
      const finish = () => { window.clearTimeout(timer); abort.signal.removeEventListener('abort', finish); resolve() }
      const timer = window.setTimeout(finish, Math.max(0, deadline.current - Date.now()))
      abort.signal.addEventListener('abort', finish, { once: true })
    })
    let activeIndex: number | null = null
    try {
      for (let index = 0; index < next.length && !abort.signal.aborted; index++) {
        let row = next[index]
        if (typeof target === 'number' ? index !== target || row.status !== 'failed' : row.status !== target) continue
        if (row.status === 'failed') row = next[index] = { ...row, autoRetries: 0, message: '' }
        activeIndex = index
        setCurrentRow(index)
        while (!abort.signal.aborted) {
          await waitForCooldown()
          if (abort.signal.aborted) break
          try {
            const suggestion = await schedulePlace(row.link, reservations, abort.signal)
            if (abort.signal.aborted) break
            if (!suggestion || typeof suggestion.title !== 'string' || !suggestion.title.trim() ||
              !Number.isInteger(suggestion.day) || !reservations.days[suggestion.day] ||
              typeof suggestion.time !== 'string') throw new Error('INCOMPLETE_RESULT')
            const day = reservations.days[suggestion.day]
            const validTime = timePattern.test(suggestion.time) && !overlaps(day, suggestion.time)
            next[index] = { ...row, status: 'ready', selected: validTime, suggestion: { ...suggestion, mapLink: row.link, time: validTime ? suggestion.time : '' }, message: validTime ? '' : '請手動選擇未衝突的時間。' }
            if (validTime) day.stops.push({ id: crypto.randomUUID(), title: suggestion.title, time: suggestion.time, location: '', note: '' })
            setRows([...next])
            break
          } catch (error) {
            if (abort.signal.aborted) break
            if (error instanceof AiRateLimitError) {
              deadline.current = Date.now() + error.retryAfter * 1000
              setCooldown(error.retryAfter)
              if (!(row.autoRetries ?? 0)) {
                row = next[index] = { ...row, autoRetries: 1, message: '已達用量上限，等待自動重試。' }
                setRows([...next])
                continue
              }
            }
            next[index] = { ...row, status: 'failed', selected: false, message: error instanceof AiRateLimitError ? '已達用量上限，請稍後重試。' : '無法安排此地點，可重試。' }
            setRows([...next])
            break
          }
        }
      }
    } finally {
      if (abort.signal.aborted && activeIndex !== null) {
        const active = next[activeIndex]
        if (active.status === 'pending' || active.status === 'failed') {
          next[activeIndex] = { ...active, message: active.status === 'failed' ? '已暫停，請重試此項目。' : '已暫停，繼續後重試。' }
        }
      }
      if (controller.current === abort) controller.current = null
      busy.current = false
      setWorking(false)
      setCurrentRow(null)
      setRows([...next])
    }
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
      if (!item || !day || !supported(row.link) || !timePattern.test(item.time) || overlaps(day, item.time) || day.stops.length >= 40) {
        setMessage('選取的日期或時間無效、重疊或已滿，請調整後再試。')
        return
      }
      day.stops.push({ id: crypto.randomUUID(), title: item.title, time: item.time, location: '', note: '' })
      items.push({ ...item, mapLink: row.link })
    }
    busy.current = true
    setWorking(true)
    try { await apply(items, base); setMessage('已加入選取的地點。'); setRows([]) }
    catch { setMessage('旅程可能已更新，尚未套用。請重新整理後再試。') }
    finally { busy.current = false; setWorking(false) }
  }
  return <section className="ai-place-result" aria-label="批次安排預覽">
    {stale && <p role="alert">旅程已有變更，請重新建立預覽。</p>}
    <button type="button" className="button" disabled={working || stale || !!cooldown || !rows.some(row => row.status === 'pending')} onClick={() => void process('pending')}>逐筆安排</button>
    <button type="button" className="map" disabled={working || stale || !!cooldown || !rows.some(row => row.status === 'failed')} onClick={() => void process('failed')}>{cooldown ? `請於 ${cooldown} 秒後重試` : '重試失敗項目'}</button>
    {working && currentRow !== null && <button type="button" className="map" onClick={() => controller.current?.abort()}>暫停安排</button>}
    <button type="button" className="map" disabled={working || saving} onClick={onCancel}>取消預覽</button>
    {currentRow !== null && <p aria-live="polite">第 {currentRow + 1} / {rows.length} 筆{cooldown ? `，等待 ${cooldown} 秒` : '，安排中'}</p>}
    <ol>{rows.map((row, index) => <li key={index}>
      <p>{row.link}</p><p>{row.message || (row.status === 'pending' ? '等待安排' : row.status === 'ready' ? '已取得建議' : '')}</p>
      {row.status === 'failed' && <button type="button" className="map" disabled={working || stale || !!cooldown} onClick={() => void process(index)}>重試此項目</button>}
      {row.suggestion && <div>
        <label><input type="checkbox" disabled={working} checked={row.selected} onChange={event => update(index, { selected: event.target.checked })} />{row.suggestion.title}</label>
        <p>{row.suggestion.category || '其他'} · {row.suggestion.reason}</p>
        <label>日期<select disabled={working} value={row.suggestion.day} onChange={event => update(index, { suggestion: { ...row.suggestion!, day: Number(event.target.value) } })}>{base.days.map((day, i) => <option key={day.id} value={i}>Day {i + 1}</option>)}</select></label>
        <label>時間<input disabled={working} placeholder="HH:mm" value={row.suggestion.time} maxLength={5} onChange={event => update(index, { suggestion: { ...row.suggestion!, time: event.target.value } })}/></label>
      </div>}
    </li>)}</ol>
    {message && <p role="status">{message}</p>}
    <button type="button" className="button" disabled={working || stale || saving || !rows.some(row => row.selected)} onClick={() => void submit()}>確認加入</button>
  </section>
}

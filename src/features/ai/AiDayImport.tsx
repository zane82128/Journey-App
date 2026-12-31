import { useEffect, useRef, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { AiRateLimitError, importNotes, maxNotesLength } from '../../services/aiImport'
import { confirmAction } from '../../shared/confirmAction'
import { orderedStops, placeLocation, type Trip, type TripDay, type TripStop } from '../trips/trips'
import { prepareDayImport, validImportTime, type SourceLink } from './dayImport'
import { pasteDay, verifiedDay, type DayProvenance } from '../trips/dayClipboard'
import { parseExportedDay } from '../trips/tripExport'
import './aiDayImport.css'

export default function AiDayImport({ date, dayNumber, existingCount, text, setText, close, manual, apply, sourceTrip, targetDayId }: {
  date: string; dayNumber: number; existingCount: number; text: string; setText: (text: string) => void
  sourceTrip?: Trip; targetDayId: string
  close: () => void; manual: () => void; apply: (stops: TripStop[], mode: 'append' | 'replace', dayData?: { title:string; lodging:string; notes:string; stopOrder:TripDay['stopOrder'] | null }, provenance?: DayProvenance) => Promise<void>
}) {
  const dialog = useRef<HTMLDialogElement>(null)
  const request = useRef<AbortController | null>(null)
  const [stops, setStops] = useState<TripStop[] | null>(null)
  const [links, setLinks] = useState<SourceLink[]>([])
  const [warnings, setWarnings] = useState<string[]>([])
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  const [loading, setLoading] = useState(false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const [retryUntil, setRetryUntil] = useState(0)
  const [waiting, setWaiting] = useState(false)
  const [localDay, setLocalDay] = useState<TripDay | null>(null)
  const [textDay, setTextDay] = useState<TripDay | null>(null)
  const [localTimes, setLocalTimes] = useState<Record<string,string>>({})
  const [localUrls, setLocalUrls] = useState<Record<string,string>>({})
  const [receipt, setReceipt] = useState('')
  useEffect(() => { dialog.current?.showModal(); return () => { request.current?.abort(); dialog.current?.close() } }, [])
  useEffect(() => {
    if (!retryUntil) return
    const timer = window.setTimeout(() => setWaiting(false), Math.max(0, retryUntil - Date.now()))
    return () => window.clearTimeout(timer)
  }, [retryUntil])

  async function convert() {
    if (!text.trim() || loading || waiting) return
    const controller = new AbortController(); request.current = controller
    setLoading(true); setError('')
    try {
      const local = sourceTrip && verifiedDay(receipt, sourceTrip, text)
      if (local) {
        setTextDay(null)
        const items = orderedStops(local).map(stop => ({ ...stop }))
        const originalUrls = Object.fromEntries(items.map(stop=>[stop.id,placeLocation(stop,sourceTrip!.places.find(place=>place.id===stop.placeId)).mapUrl]))
        setLocalDay(local); setLocalTimes(Object.fromEntries(items.map(item=>[item.id,item.time])))
        setLocalUrls(originalUrls)
        setLinks(items.flatMap(stop=>originalUrls[stop.id] ? [{ url:originalUrls[stop.id], stopId:stop.id, excluded:false }] : []))
        setWarnings(local.id !== targetDayId ? ['文字來自這趟旅程的另一日，請確認目標日期。'] : [])
        setStops(items); return
      }
      const parsed = parseExportedDay(text)
      if (parsed) {
        setLocalDay(null); setTextDay(parsed)
        setLocalTimes(Object.fromEntries(parsed.stops.map(stop=>[stop.id,stop.time])))
        setLocalUrls({})
        setLinks(parsed.stops.flatMap(stop=>stop.mapUrl ? [{ url:stop.mapUrl, stopId:stop.id, excluded:false }] : []))
        setWarnings([]); setStops(parsed.stops); return
      }
      if (text.length > maxNotesLength) throw new Error('INPUT_TOO_LONG')
      setLocalDay(null); setTextDay(null); setLocalTimes({}); setLocalUrls({})
      const result = await importNotes(text.trim(), controller.signal, () => {})
      if (controller.signal.aborted) return
      const all = result.seed.days.flatMap(day => day.stops)
      if (!all.length) throw new Error('INCOMPLETE_RESULT')
      const prepared = prepareDayImport(text, all)
      const headings = new Set([...text.matchAll(/\bday\s*([0-9]+)/giu)].map(match => match[1]))
      const dates = new Set([...text.matchAll(/(?:\b(20\d{2})[-/.])?\b(1[0-2]|0?[1-9])[-/.](3[01]|[12]\d|0?[1-9])\b/gu)].map(match => `${match[1] || ''}:${Number(match[2])}:${Number(match[3])}`))
      const warning = [...result.warnings]
      if (result.seed.days.length > 1 || headings.size > 1 || dates.size > 1) warning.unshift('內容包含多天，所有項目都列在下方；請刪除不屬於這一天的項目。')
      const targetParts = date.split('-').map(Number)
      const mismatchedDate = date && [...dates].some(item => { const [year,month,day] = item.split(':').map(Number); return (year && year !== targetParts[0]) || month !== targetParts[1] || day !== targetParts[2] })
      if (date && ((result.seed.startDate && result.seed.startDate !== date) || mismatchedDate)) warning.unshift('文字日期與所選日期可能不同，請核對後再套用。')
      setWarnings(warning); setStops(prepared.stops); setLinks(prepared.links)
    } catch (reason) {
      if (controller.signal.aborted) return
      if (reason instanceof AiRateLimitError) {
        setWaiting(true); setRetryUntil(Date.now() + reason.retryAfter * 1000)
        setError(`${reason.source === 'site' ? '網站使用次數已達上限' : reason.source === 'provider' ? 'AI 服務使用次數已達上限' : '目前使用次數受限'}，請稍後重試；原文仍保留，也可手動新增。`)
      } else setError(reason instanceof Error && reason.message === 'INPUT_TOO_LONG' ? `一般文字最多 ${maxNotesLength} 字；原文仍保留。`
        : reason instanceof Error && reason.message === 'INVALID_DAY_EXPORT'
        ? '匯出文字不完整或包含多天，請完整貼上單日匯出；原文仍保留。'
        : reason instanceof Error && reason.message === 'UNSUPPORTED_MAP_LINK'
        ? '原文含目前無法保留的 Google Maps 連結格式，請改用 Google Maps 分享連結或手動新增；原文仍保留。'
        : reason instanceof Error && reason.message === 'INVALID_INPUT'
        ? '內容未通過檢查。請確認有行程文字，或縮短內容後重試；原文仍保留，也可手動新增。'
        : reason instanceof Error && reason.message === 'INCOMPLETE_RESULT'
        ? '未取得完整行程。可試著每行寫一個時間與地點，或分段重試；原文仍保留，也可手動新增。'
        : reason instanceof Error && reason.message === 'AI_TIMEOUT'
        ? 'AI 服務回應逾時，請稍後重試；原文仍保留，也可手動新增。'
        : reason instanceof Error && reason.message === 'NETWORK_ERROR'
        ? '無法連線，請檢查網路後重試；原文仍保留，也可手動新增。'
        : reason instanceof Error && reason.message === 'LOGIN_REQUIRED'
        ? '登入已過期，請重新登入；原文仍保留，也可手動新增。'
        : 'AI 暫時無法整理，原文仍保留；請重試或手動新增。')
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }
  async function commit() {
    const sourceDay = localDay ?? textDay
    if (!stops || saving || (!stops.length && !(sourceDay && mode === 'replace'))) return
    if (stops.some(stop => (!stop.title.trim() && (!sourceDay || sourceDay.stops.find(item => item.id === stop.id)?.title !== stop.title)) || (!validImportTime(stop.time) && (!sourceDay || localTimes[stop.id] !== stop.time)))) { setError('請確認每筆名稱及同日時間，例如 09:30 或上午。'); return }
    if (links.some(link => !link.excluded && !link.stopId)) { setError('請為每個 Maps 連結指定項目，或明確選擇不匯入。'); return }
    const assigned = links.filter(link => !link.excluded)
    if (new Set(assigned.map(link => link.stopId)).size !== assigned.length) { setError('每個行程項目只能選擇一個 Maps 連結。'); return }
    if ((mode === 'append' ? existingCount : 0) + stops.length > 40) { setError('一天最多 40 個行程項目，請先移除多餘項目。'); return }
    if (mode === 'replace' && existingCount && !await confirmAction(`取代 Day ${dayNumber} 將移除 ${existingCount} 筆行程${sourceDay ? '，並套用來源的標題、排序、住宿與備註' : ''}，確定繼續？`)) return
    let prepared = stops.map(stop => {
      const link = assigned.find(item => item.stopId === stop.id)
      if (localDay && (link?.url || '') === (localUrls[stop.id] || '')) return stop
      const next = { ...stop }
      if (textDay) delete next.mapUrl
      if (localDay) {
        next.location = placeLocation(stop,sourceTrip?.places.find(place=>place.id===stop.placeId)).address
        delete next.placeId; delete next.mapUrl
      }
      return link ? { ...next, mapUrl: link.url } : next
    })
    const sourceIds: Record<string,string> = {}
    if (localDay) {
      const positions = new Map(localDay.stops.map((stop,index)=>[stop.id,index]))
      prepared = prepared.sort((a,b)=>(positions.get(a.id) ?? 0)-(positions.get(b.id) ?? 0))
      prepared = prepared.map(stop=>{ const id = mode === 'append' || localDay.id !== targetDayId ? crypto.randomUUID() : stop.id; sourceIds[id] = stop.id; return { ...stop, id } })
    }
    setSaving(true); setError('')
    try { await apply(prepared, mode, sourceDay && mode === 'replace' ? { title:sourceDay.title, lodging:sourceDay.lodging, notes:sourceDay.notes, stopOrder:sourceDay.stopOrder ?? null } : undefined, localDay ? { receipt, text, sourceIds } : undefined); close() }
    catch (reason) { setError(reason instanceof Error && reason.message === 'TRIP_CHANGED' ? '旅程已有更新，請重新整理後再匯入。' : '無法套用，請確認權限及網路後重試。') }
    finally { setSaving(false) }
  }
  return <dialog ref={dialog} className="trip-edit-dialog motion-dialog ai-day-dialog" aria-labelledby="ai-day-title" onCancel={event => { event.preventDefault(); if (!saving) close() }}>
    <section className="trip-edit-sheet ai-day-sheet">
      <header><h2 id="ai-day-title">{stops ? '匯入預覽' : 'AI 匯入這一天'}</h2><button type="button" className="icon-button" aria-label="關閉單日匯入" disabled={saving} onClick={close}><X size={20}/></button></header>
      <p>Day {dayNumber}{date && ` · ${date}`}。Google Maps 連結會一起保留。</p>
      {!stops ? <form onSubmit={event => { event.preventDefault(); void convert() }}>
        <label>貼上這一天的行程<textarea rows={8} maxLength={300000} value={text} onChange={event => { setReceipt(''); setText(event.target.value) }} disabled={loading} /></label>
        <button type="button" className="map" disabled={loading} onClick={()=>void pasteDay().then(value=>{setText(value.text);setReceipt(value.receipt);setError('')}).catch(()=>setError('無法讀取剪貼簿，請手動貼上文字並使用 AI 整理。'))}>貼上剛複製的這一天</button>
        <small>貼上有欄位標籤的單日匯出可直接預覽；其他文字會使用 AI 整理。</small>
        <small>送出至 Groq 前，請移除訂位代碼等私人資料。</small>
        <div className="actions"><button className="button" type="submit" disabled={!text.trim() || loading || waiting}><Sparkles size={18}/>{loading ? 'AI 整理中…' : waiting ? '稍後重試' : 'AI 整理'}</button><button type="button" className="map" onClick={manual}>手動新增</button><button type="button" className="map" onClick={close}>取消</button></div>
      </form> : <>
        {localDay && <p>已辨識這趟旅程的單日匯出，無須 AI。選擇取代時會一併套用來源的標題、排序、住宿與備註。</p>}
        {textDay && <p>已辨識欄位標示的單日文字，無須 AI；只匯入文字中列出的內容，不連結原地點。</p>}
        {(localDay || textDay) && <div className="ai-day-notes"><p>住宿：{(localDay ?? textDay)?.lodging || '未填寫'}</p><p>當日備註：{(localDay ?? textDay)?.notes || '未填寫'}</p></div>}
        {warnings.length > 0 && <ul className="ai-warnings" aria-label="待確認事項">{warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>}
        <div className="ai-day-list">{stops.map((stop,index) => <div className="ai-day-item" key={stop.id}>
          <label>時間<input aria-label={`時間 ${index+1}`} value={stop.time} maxLength={40} onChange={event => setStops(items => items?.map(item => item.id === stop.id ? { ...item, time:event.target.value } : item) ?? null)} /></label>
          <label>項目<input aria-label={`項目 ${index+1}`} value={stop.title} maxLength={120} onChange={event => setStops(items => items?.map(item => item.id === stop.id ? { ...item, title:event.target.value } : item) ?? null)} /></label>
          <span>{links.some(link => !link.excluded && link.stopId === stop.id) ? 'Maps 已保留' : '無 Maps 連結'}</span>
          {stop.note && <p className="ai-day-item-note">備註：{stop.note}</p>}
          <button type="button" className="icon-button" aria-label={`移除項目 ${index+1}`} onClick={() => { setStops(items => items?.filter(item => item.id !== stop.id) ?? null); setLinks(items => items.map(link => link.stopId === stop.id ? { ...link, stopId:'', excluded:true } : link)) }}><X size={19}/></button>
        </div>)}</div>
        {links.length > 0 && <section className="ai-day-links" aria-label="原文 Maps 連結"><h3>核對原文連結</h3>{links.map((link,index)=><label key={index}><span>{link.url}</span><select aria-label={`連結 ${index+1} 指定項目`} value={link.excluded ? 'excluded' : link.stopId} onChange={event => setLinks(items => items.map((item,i) => i === index ? { ...item, stopId: event.target.value === 'excluded' ? '' : event.target.value, excluded:event.target.value === 'excluded' } : item))}><option value="">請指定項目</option>{stops.map(stop=><option key={stop.id} value={stop.id}>{stop.title}</option>)}<option value="excluded">不匯入此連結</option></select></label>)}</section>}
        <div className="ai-day-mode" role="group" aria-label="套用方式"><button type="button" aria-pressed={mode==='append'} onClick={()=>setMode('append')}>附加到這一天</button><button type="button" aria-pressed={mode==='replace'} onClick={()=>setMode('replace')}>取代這一天</button></div>
        <div className="actions"><button className="button" type="button" disabled={saving || (!stops.length && !((localDay || textDay) && mode==='replace'))} onClick={()=>void commit()}>{saving ? '儲存中…' : `套用到 Day ${dayNumber}（${stops.length} 筆）`}</button><button className="map" type="button" disabled={saving} onClick={()=>{setStops(null);setError('')}}>返回原文</button><button className="map" type="button" disabled={saving} onClick={close}>取消</button></div>
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  </dialog>
}

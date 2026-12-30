import { useEffect, useRef, useState } from 'react'
import { Sparkles, X } from 'lucide-react'
import { AiRateLimitError, importNotes, maxNotesLength } from '../../services/aiImport'
import { confirmAction } from '../../shared/confirmAction'
import type { TripStop } from '../trips/trips'
import { prepareDayImport, validImportTime, type SourceLink } from './dayImport'
import './aiDayImport.css'

export default function AiDayImport({ date, dayNumber, existingCount, text, setText, close, manual, apply }: {
  date: string; dayNumber: number; existingCount: number; text: string; setText: (text: string) => void
  close: () => void; manual: () => void; apply: (stops: TripStop[], mode: 'append' | 'replace') => Promise<void>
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
        setError('AI 目前用量受限，請稍後重試；原文仍保留。')
      } else setError(reason instanceof Error && reason.message === 'UNSUPPORTED_MAP_LINK'
        ? '原文含目前無法保留的 Google Maps 連結格式，請改用 Google Maps 分享連結或手動新增；原文仍保留。'
        : 'AI 暫時無法整理，原文仍保留；請重試或手動新增。')
    } finally { if (!controller.signal.aborted) setLoading(false) }
  }
  async function commit() {
    if (!stops || saving || !stops.length) return
    if (stops.some(stop => !stop.title.trim() || !validImportTime(stop.time))) { setError('請確認每筆名稱及同日時間，例如 09:30 或上午。'); return }
    if (links.some(link => !link.excluded && !link.stopId)) { setError('請為每個 Maps 連結指定項目，或明確選擇不匯入。'); return }
    const assigned = links.filter(link => !link.excluded)
    if (new Set(assigned.map(link => link.stopId)).size !== assigned.length) { setError('每個行程項目只能選擇一個 Maps 連結。'); return }
    if ((mode === 'append' ? existingCount : 0) + stops.length > 40) { setError('一天最多 40 個行程項目，請先移除多餘項目。'); return }
    if (mode === 'replace' && existingCount && !await confirmAction(`取代 Day ${dayNumber} 將移除 ${existingCount} 筆行程，確定繼續？`)) return
    const prepared = stops.map(stop => {
      const link = assigned.find(item => item.stopId === stop.id)
      return link ? { ...stop, mapUrl: link.url } : stop
    })
    setSaving(true); setError('')
    try { await apply(prepared, mode); close() }
    catch (reason) { setError(reason instanceof Error && reason.message === 'TRIP_CHANGED' ? '旅程已有更新，請重新整理後再匯入。' : '無法套用，請確認權限及網路後重試。') }
    finally { setSaving(false) }
  }
  return <dialog ref={dialog} className="trip-edit-dialog motion-dialog ai-day-dialog" aria-labelledby="ai-day-title" onCancel={event => { event.preventDefault(); if (!saving) close() }}>
    <section className="trip-edit-sheet ai-day-sheet">
      <header><h2 id="ai-day-title">{stops ? '匯入預覽' : 'AI 匯入這一天'}</h2><button type="button" className="icon-button" aria-label="關閉單日匯入" disabled={saving} onClick={close}><X size={20}/></button></header>
      <p>Day {dayNumber}{date && ` · ${date}`}。Google Maps 連結會一起保留。</p>
      {!stops ? <form onSubmit={event => { event.preventDefault(); void convert() }}>
        <label>貼上這一天的行程<textarea rows={8} maxLength={maxNotesLength} value={text} onChange={event => setText(event.target.value)} disabled={loading} /></label>
        <small>送出至 Groq 前，請移除訂位代碼等私人資料。</small>
        <div className="actions"><button className="button" type="submit" disabled={!text.trim() || loading || waiting}><Sparkles size={18}/>{loading ? 'AI 整理中…' : waiting ? '稍後重試' : 'AI 整理'}</button><button type="button" className="map" onClick={manual}>手動新增</button><button type="button" className="map" onClick={close}>取消</button></div>
      </form> : <>
        {warnings.length > 0 && <ul className="ai-warnings" aria-label="待確認事項">{warnings.map((warning,index)=><li key={index}>{warning}</li>)}</ul>}
        <div className="ai-day-list">{stops.map((stop,index) => <div className="ai-day-item" key={stop.id}>
          <label>時間<input aria-label={`時間 ${index+1}`} value={stop.time} maxLength={40} onChange={event => setStops(items => items?.map(item => item.id === stop.id ? { ...item, time:event.target.value } : item) ?? null)} /></label>
          <label>項目<input aria-label={`項目 ${index+1}`} value={stop.title} maxLength={120} onChange={event => setStops(items => items?.map(item => item.id === stop.id ? { ...item, title:event.target.value } : item) ?? null)} /></label>
          <span>{links.some(link => !link.excluded && link.stopId === stop.id) ? 'Maps 已保留' : '無 Maps 連結'}</span>
          <button type="button" className="icon-button" aria-label={`移除項目 ${index+1}`} onClick={() => { setStops(items => items?.filter(item => item.id !== stop.id) ?? null); setLinks(items => items.map(link => link.stopId === stop.id ? { ...link, stopId:'', excluded:true } : link)) }}><X size={19}/></button>
        </div>)}</div>
        {links.length > 0 && <section className="ai-day-links" aria-label="原文 Maps 連結"><h3>核對原文連結</h3>{links.map((link,index)=><label key={index}><span>{link.url}</span><select aria-label={`連結 ${index+1} 指定項目`} value={link.excluded ? 'excluded' : link.stopId} onChange={event => setLinks(items => items.map((item,i) => i === index ? { ...item, stopId: event.target.value === 'excluded' ? '' : event.target.value, excluded:event.target.value === 'excluded' } : item))}><option value="">請指定項目</option>{stops.map(stop=><option key={stop.id} value={stop.id}>{stop.title}</option>)}<option value="excluded">不匯入此連結</option></select></label>)}</section>}
        <div className="ai-day-mode" role="group" aria-label="套用方式"><button type="button" aria-pressed={mode==='append'} onClick={()=>setMode('append')}>附加到這一天</button><button type="button" aria-pressed={mode==='replace'} onClick={()=>setMode('replace')}>取代這一天</button></div>
        <div className="actions"><button className="button" type="button" disabled={saving || !stops.length} onClick={()=>void commit()}>{saving ? '儲存中…' : `套用到 Day ${dayNumber}（${stops.length} 筆）`}</button><button className="map" type="button" disabled={saving} onClick={()=>{setStops(null);setError('')}}>返回原文</button><button className="map" type="button" disabled={saving} onClick={close}>取消</button></div>
      </>}
      {error && <p role="alert">{error}</p>}
    </section>
  </dialog>
}

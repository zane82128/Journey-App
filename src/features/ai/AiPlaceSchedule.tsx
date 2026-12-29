import { useEffect, useRef, useState, type FormEvent } from 'react'
import { Sparkles } from 'lucide-react'
import BatchPlaceSchedule from './BatchPlaceSchedule'
import { AiResponseError, schedulePlace, type PlaceSuggestion } from '../../services/aiImport'
import { mapsLink, parseStopTime, type Trip } from '../trips/trips'

const errors: Record<string, string> = {
  INVALID_INPUT: '請貼上 Google Maps 的地點分享連結。',
  PLACE_UNRESOLVED: '無法從連結讀取地點。請從 Google Maps 的地點頁重新複製分享連結。',
  PLACE_OUTSIDE_TRIP: '這個地點與本次旅程的目的地或每日行程距離不合理，請檢查是否貼錯連結。',
  PLACE_UNVERIFIED: 'AI 無法從網路確認地點與行程的地理位置相符，請檢查連結或補充旅程目的地。',
  NETWORK_ERROR: '連不上行程安排服務，請確認網路後再試。',
  AUTH_UNAVAILABLE: '暫時無法驗證 Google 登入，請稍後再試。',
  SEARCH_UNAVAILABLE: '網路搜尋服務暫時無法使用，請稍後再試。',
  AI_UNAVAILABLE: 'Groq 暫時無法處理安排請求，請稍後再試。',
  AI_TIMEOUT: 'AI 回應逾時，請再試一次。',
  LOGIN_REQUIRED: '請重新使用 Google 登入後再試。',
  SITE_RATE_LIMITED: '已達網站每分鐘使用上限，請稍後再試。',
  PROVIDER_RATE_LIMITED: 'Groq 目前達到用量上限，請稍後再試。',
  INCOMPLETE_RESULT: 'AI 沒有找到有效的安排，請再試一次。',
  CONTEXT_LIMIT: '目前行程內容太長，無法一次交給 AI 安排。',
  NO_SPACE: '每天的行程項目都已滿，請先騰出一個位置。',
}

export default function AiPlaceSchedule({ trip, saving, add, addBatch, result }: {
  trip: Trip; saving: boolean; add: (suggestion: PlaceSuggestion) => void; addBatch: (items: PlaceSuggestion[], base: Trip) => Promise<void>
  result?: { title: string; day: number; time: string; reason: string; show: () => void; undo: () => void }
}) {
  const [link, setLink] = useState('')
  const [busy, setBusy] = useState(false)
  const [proposal, setProposal] = useState<{ trip: Trip; suggestion: PlaceSuggestion } | null>(null)
  const [error, setError] = useState('')
  const [batch, setBatch] = useState('')
  const [batchMode, setBatchMode] = useState<'parse' | 'ai'>('parse')
  const [manual, setManual] = useState(false)
  const [manualDay, setManualDay] = useState('')
  const [manualTime, setManualTime] = useState('')
  const [manualTitle, setManualTitle] = useState('')
  const [failures, setFailures] = useState(0)
  const request = useRef<AbortController | null>(null)

  useEffect(() => () => request.current?.abort(), [trip, saving])

  async function arrange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (request.current || !link.trim()) return
    const input = link.trim()
    const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
    if (submitter?.value !== 'ai') {
      setBatchMode('parse')
      setBatch(link)
      setError('')
      setProposal(null)
      return
    }
    if (/\s/u.test(input) || (input.match(/https?:\/\//gi)?.length ?? 0) > 1) {
      setBatchMode('ai')
      setBatch(link)
      setError('')
      return
    }
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setError('')
    setProposal(null)
    try {
      const suggestion = await schedulePlace(input, trip, controller.signal)
      if (controller.signal.aborted) return
      if (!suggestion || typeof suggestion.title !== 'string' || !suggestion.title.trim()) throw new Error('INCOMPLETE_RESULT')
      const parsedTime = typeof suggestion.time === 'string' ? parseStopTime(suggestion.time) : null
      const validTime = !!parsedTime && (!parsedTime.end || parsedTime.end >= parsedTime.start)
      const validDay = Number.isInteger(suggestion.day) && suggestion.day >= 0 && suggestion.day < trip.days.length && trip.days[suggestion.day].stops.length < 40
      setProposal({ trip, suggestion: { ...suggestion, time: validTime ? suggestion.time : '' } })
      setManualDay('')
      setManualTime('')
      setManual(!validTime || !validDay)
      setFailures(0)
    } catch (cause) {
      if (controller.signal.aborted) setError('行程已更新，請用最新的行程重新安排。')
      else if (cause instanceof AiResponseError && cause.detail) setError(cause.detail)
      else setError(errors[cause instanceof Error ? cause.message : ''] ?? 'AI 暫時無法安排，請稍後再試。')
      if (!controller.signal.aborted) setFailures(value => value + 1)
    } finally {
      request.current = null
      setBusy(false)
    }
  }

  return <section className="panel ai-place-schedule">
    <h2 className="trip-editor-tool-heading"><Sparkles size={20} aria-hidden="true" />AI 安排地點</h2>
    <form className="planner-create" onSubmit={arrange}>
      <p>先讀取地點連結，再自行確認名稱、日期與時間。也可選擇 AI 安排。</p>
      <label>Google Maps 地點連結
        <textarea inputMode="url" rows={3} required value={link} disabled={busy}
          onChange={event => {setLink(event.target.value);setManual(false);setProposal(null);setFailures(0);setError('');setBatch('')}} placeholder="https://maps.app.goo.gl/…" />
      </label>
      <button className="button" value="parse" aria-busy={busy} disabled={busy || !link.trim()}>讀取連結</button>
      <button className="map" value="ai" disabled={busy || !link.trim()}>{busy ? '正在安排…' : 'AI 安排到行程'}</button>
      {error && <p role="alert">{error}</p>}
    </form>
    {batch && <BatchPlaceSchedule key={batchMode + batch} mode={batchMode} raw={batch} trip={trip} saving={saving} apply={addBatch} onCancel={() => setBatch('')}/>}
    {error && failures >= 2 && !manual && <button type="button" className="map" onClick={() => { setManual(true);setManualDay('');setManualTime('');setManualTitle('') }}>自行加入行程</button>}
    {proposal?.trip === trip && <section className="ai-place-result" aria-label="安排建議">
      <p><strong>{proposal.suggestion.title}</strong>{!manual && ` · Day ${proposal.suggestion.day + 1} · ${proposal.suggestion.time}`}</p>
      <p>{proposal.suggestion.reason}</p>
      <div className="actions">
        {!manual && <button type="button" className="button" onClick={() => {
          add(proposal.suggestion)
          setLink('')
          setProposal(null)
        }}>加入行程</button>}
        <button type="button" className="map" onClick={() => setProposal(null)}>取消建議</button>
      </div>
    </section>}
    {manual && (proposal?.trip === trip || (!proposal && failures >= 2)) && <section className="ai-place-result" aria-label="手動安排">
      <p>請自行選擇日期與時間，確認後加入行程。</p>
      {!proposal && <label>地點名稱<input value={manualTitle} maxLength={120} onChange={event=>setManualTitle(event.target.value)}/></label>}
      <label>日期<select value={manualDay} onChange={event=>setManualDay(event.target.value)}>
        <option value="">請選擇日期</option>{trip.days.map((day,index)=><option key={day.id} value={day.id} disabled={day.stops.length >= 40}>Day {index+1}</option>)}
      </select></label>
      <label>開始時間<input placeholder="HH:mm" maxLength={5} value={manualTime} onChange={event=>setManualTime(event.target.value)}/></label>
      <button className="button" type="button" disabled={!manualDay || !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(manualTime) || (!proposal && (!manualTitle.trim() || !mapsLink(link)))} onClick={()=>{
        const day = trip.days.findIndex(item=>item.id===manualDay)
        if (day < 0 || trip.days[day].stops.length >= 40 || (proposal && proposal.trip !== trip)) return
        add({ ...(proposal?.suggestion ?? {title:manualTitle.trim(),address:'',mapLink:mapsLink(link),reason:'自行安排'}),day,before:trip.days[day].stops.length,time:manualTime })
        setProposal(null);setManual(false);setLink('');setFailures(0)
      }}>加入行程</button>
      <button className="map" type="button" onClick={()=>{setManual(false);setProposal(null)}}>取消</button>
    </section>}
    {result && <div className="ai-place-result">
      <p role="status"><strong>已加入 Day {result.day}</strong> · {[result.time, result.title].filter(Boolean).join(' · ')}</p>
      <p>{result.reason}</p>
      <div className="actions">
        <button className="map planner-secondary" type="button" onClick={result.show}>查看項目</button>
        <button className="map planner-secondary" type="button" onClick={result.undo}>復原</button>
      </div>
    </div>}
  </section>
}

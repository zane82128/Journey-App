import { useState, type FormEvent } from 'react'
import { Sparkles } from 'lucide-react'
import BatchPlaceSchedule from './BatchPlaceSchedule'
import type { PlaceSuggestion } from '../../services/aiImport'
import type { Trip } from '../trips/trips'

export default function AiPlaceSchedule({ trip, saving, addBatch, result }: {
  trip: Trip; saving: boolean; add: (suggestion: PlaceSuggestion) => void; addBatch: (items: PlaceSuggestion[], base: Trip) => Promise<void>
  result?: { title: string; day: number; time: string; reason: string; show: () => void; undo: () => void }
}) {
  const [link, setLink] = useState('')
  const [batch, setBatch] = useState('')
  function arrange(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (link.trim()) setBatch(link)
  }
  return <section className="panel ai-place-schedule">
    <h2 className="trip-editor-tool-heading"><Sparkles size={20} aria-hidden="true" />安排地點</h2>
    <form className="planner-create" onSubmit={arrange}>
      <p>讀取地點連結後，先確認建議。可選擇是否使用 AI 優化。</p>
      <label>Google Maps 地點連結
        <textarea inputMode="url" rows={3} required value={link}
          onChange={event => { setLink(event.target.value); setBatch('') }} placeholder="https://maps.app.goo.gl/…" />
      </label>
      <button className="button" disabled={!link.trim()}>讀取連結</button>
    </form>
    {batch && <BatchPlaceSchedule key={batch} raw={batch} trip={trip} saving={saving} apply={addBatch} onCancel={() => setBatch('')}/>}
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

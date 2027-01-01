import { resolveMapPin } from '../trips/mapPins'
import { useEffect, useLayoutEffect, useRef, useState, type FormEvent } from 'react'
import { emptyPlace, mapsIdentity, placeCategories, type TripDay, type TripPlace } from '../trips/trips'
import type { WarehouseVote } from './warehouseVotes'

export type WarehouseCategory = TripPlace['category'] | 'shopping'
const exportCategoryLabels: Record<WarehouseCategory, string> = { ...placeCategories, restaurant: '美食', shopping: '購物' }
export function warehouseCategory(place: TripPlace): WarehouseCategory { return place.warehouseCategory === 'shopping' ? 'shopping' : place.category }
export function withWarehouseCategory(place: TripPlace, category: WarehouseCategory): TripPlace {
  const next = { ...place, category: category === 'shopping' ? 'other' as const : category }
  if (category === 'shopping') next.warehouseCategory = 'shopping'
  else delete next.warehouseCategory
  return next
}

export type WarehouseStatus = 'want' | 'scheduled' | 'visited'
export function warehouseStatus(place: TripPlace, days: TripDay[]): WarehouseStatus {
  return place.visited ? 'visited' : days.some(day => day.stops.some(stop => stop.placeId === place.id)) ? 'scheduled' : 'want'
}
export const statusLabels: Record<WarehouseStatus, string> = { want: '想去', scheduled: '已排入', visited: '已去過' }

export function WarehouseQuickAdd({ places, add, duplicate }: { places: TripPlace[]; add: (place: TripPlace) => boolean; duplicate: (id: string) => void }) {
  const [url, setUrl] = useState('')
  const [name, setName] = useState('')
  const [category, setCategory] = useState<WarehouseCategory>('other')
  const [note, setNote] = useState('')
  const [error, setError] = useState('')
  const latest=useRef({places,add,duplicate})
  useLayoutEffect(()=>{latest.current={places,add,duplicate}},[places,add,duplicate])
  const pending = useRef('')
  const resolveAbort = useRef<AbortController | null>(null)
  const [resolving,setResolving] = useState(false)
  const [pinNotice,setPinNotice] = useState('')
  useLayoutEffect(()=>()=>{resolveAbort.current?.abort();resolveAbort.current=null},[])
  function cancelResolution() { resolveAbort.current?.abort();resolveAbort.current=null;setResolving(false);setPinNotice('') }
  const [waiting, setWaiting] = useState(false)
  useEffect(() => {
    if (!pending.current || !places.some(place => mapsIdentity(place.mapUrl) === pending.current)) return
    pending.current = ''
    setWaiting(false)
    setUrl(''); setName(''); setCategory('other'); setNote(''); setError('')
  }, [places])
  useEffect(() => {
    if (!waiting) return
    const timer = window.setTimeout(() => {
      pending.current = ''
      setWaiting(false)
      setError('新增尚未完成，請確認旅程狀態後重試。')
    }, 2000)
    return () => window.clearTimeout(timer)
  }, [waiting])
  async function submit(event: FormEvent) {
    event.preventDefault()
    const key = mapsIdentity(url)
    if (pending.current) { setError('正在新增地點，請稍候。'); return }
    if (!key) { setError('請貼上有效的 Google Maps 連結。'); return }
    const existing = places.find(place => mapsIdentity(place.mapUrl) === key)
    if (existing) { setError('這個連結已存在，已標示原地點。'); duplicate(existing.id); return }
    if (resolveAbort.current) return
    const abort=new AbortController();resolveAbort.current=abort;setResolving(true)
    const timer=window.setTimeout(()=>abort.abort(),6000)
    const pin=await resolveMapPin(url,abort.signal)
    window.clearTimeout(timer)
    if (resolveAbort.current!==abort) return
    resolveAbort.current=null;setResolving(false)
    const current=latest.current
    const duplicatePlace=current.places.find(item=>mapsIdentity(item.mapUrl)===key)
    if (duplicatePlace) {setError('\u9019\u500b\u9023\u7d50\u5df2\u5b58\u5728\uff0c\u5df2\u6a19\u793a\u539f\u5730\u9ede\u3002');current.duplicate(duplicatePlace.id);return}
    setPinNotice(pin ? '' : '\u672a\u53d6\u5f97\u53ef\u9a57\u8b49\u5ea7\u6a19\uff0c\u5730\u5716\u5c07\u7565\u904e\u6b64\u5730\u9ede\uff1b\u4e0d\u5f71\u97ff\u5132\u5b58\u3002')
    pending.current = key
    setWaiting(true)
    if (!current.add(withWarehouseCategory({ ...emptyPlace(), mapUrl: url.trim(), name: name.trim(), warehouseNote: note.trim(), ...(pin ? {mapPin:pin} : {}) }, category))) {
      pending.current = ''
      setWaiting(false)
      setError('無法新增，請確認最新旅程或地點數量。')
      return
    }
    setError('')
  }
  return <form className="warehouse-quick form-grid" aria-label="新增想去地點" onSubmit={submit}>
    <h3 className="wide">存一個想去的地方</h3>
    <label className="wide">Google Maps 連結（必填）<input type="text" inputMode="url" value={url} onChange={event => { cancelResolution();setUrl(event.target.value); setError('') }} aria-describedby="warehouse-link-help" /></label>
    <p id="warehouse-link-help" className="wide" role={error ? 'alert' : undefined}>{error || '名稱可稍後補上。'}</p>
    {pinNotice && <p className="wide" role="status">{pinNotice}</p>}
    <label>名稱（選填）<input maxLength={120} value={name} onChange={event => {cancelResolution();setName(event.target.value)}} /></label>
    <label>分類<select value={category} onChange={event => {cancelResolution();setCategory(event.target.value as WarehouseCategory)}}>
      <option value="other">其他</option><option value="restaurant">餐廳</option><option value="attraction">景點</option><option value="shopping">購物</option><option value="lodging">住宿</option>
    </select></label>
    <label className="wide">備註（選填）<input maxLength={600} value={note} onChange={event => {cancelResolution();setNote(event.target.value)}} /></label>
    <p className="wide">持有旅程檢視連結的人可查看備註。</p>
    <button className="button" type="submit" disabled={waiting || resolving}>{waiting || resolving ? '正在新增…' : '存入倉庫'}</button>
  </form>
}

export function WarehouseExport({ itinerary, places, days, single, votes }: { itinerary: string; places: TripPlace[]; days: TripDay[]; single?: TripPlace; votes?: WarehouseVote[] }) {
  const [text, setText] = useState<string | null>(null)
  const [message, setMessage] = useState('')
  const exportHasVotes = useRef(false)
  useEffect(() => { if (!votes && exportHasVotes.current) { setText(null); exportHasVotes.current = false } }, [votes])
  const list = single ? [single] : places
  function open() {
    exportHasVotes.current = !!votes
    const rows = list.map(place => {
      const results = votes && (['want', 'neutral', 'no'] as const).map(choice => {
        const names = votes.filter(vote => vote.placeId === place.id && vote.choice === choice).map(vote => vote.name)
        return `${{ want: '想去', neutral: '普通', no: '不想去' }[choice]} ${names.length} 票${names.length ? `（${names.join('、')}）` : ''}`
      }).join('；')
      return [place.name.trim() || '未命名地點', place.mapUrl, exportCategoryLabels[warehouseCategory(place)], place.warehouseNote || '', statusLabels[warehouseStatus(place, days)], results].filter(Boolean).join(' · ')
    })
    setText([single ? '' : itinerary.trim(), '想去清單', ...rows, '', '請依餐別與動線安排，優先安排想去票數高的地點，避開有人不想去的地點及既有行程；保留原始地圖連結，並回傳完整行程與未排入地點。'].filter(Boolean).join('\n'))
    setMessage('')
  }
  function download() {
    if (text === null) return
    const url = URL.createObjectURL(new Blob(['\uFEFF', text], { type: 'text/plain;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url; link.download = single ? '地點匯出.txt' : '旅程倉庫匯出.txt'; link.click()
    window.setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <div className="warehouse-export">
    <button className="map" type="button" onClick={open}>{single ? '匯出這一張' : '整頁匯出'}</button>
    {text !== null && (!exportHasVotes.current || !!votes) && <section className="panel" aria-label={single ? '單一地點匯出' : '整頁匯出預覽'}>
      <label>匯出內容<textarea rows={10} value={text} onChange={event => setText(event.target.value)} /></label>
      <div className="actions"><button className="map" type="button" onClick={download}>下載 .txt</button>
        <button className="button" type="button" onClick={() => { void (navigator.clipboard ? navigator.clipboard.writeText(text) : Promise.reject(new Error('UNAVAILABLE'))).then(() => setMessage('已複製')).catch(() => setMessage('無法複製，請選取文字手動複製。')) }}>複製全部</button>
        <button className="map" type="button" onClick={() => setText(null)}>關閉</button></div>
      {message && <p role="status">{message}</p>}
    </section>}
  </div>
}

import { localMapPin, resolveMapPin } from '../trips/mapPins'
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUpRight, CalendarDays, ChevronRight, Image, MapPin, Plus, Trash2, X, Search, LayoutGrid, Map, Landmark, Utensils, BedDouble, Ellipsis, ShoppingBag, Tag, Smile, Meh, Frown } from 'lucide-react'
import { aiImportEnabled, researchPlace, type PublicPlaceCandidate } from '../../services/aiImport'
import { useSheetGesture } from '../../shared/gestures'
import { closeDialog } from '../../shared/motion'
import { MapLink } from '../../shared/components'
import TripGuideResearch from './TripGuideResearch'
import TripToolbarMenu from '../trips/TripToolbarMenu'
import { WarehouseExport, WarehouseQuickAdd, warehouseStatus, warehouseCategory, withWarehouseCategory, type WarehouseStatus, type WarehouseCategory } from './WarehouseControls'
import { saveTripNickname, type TripNicknames } from '../trips/tripCompanions'
import { sortWarehouse, toggleWarehouseVote, watchWarehouseVotes, type VoteAccess, type VoteChoice, type WarehouseSort, type WarehouseVote } from './warehouseVotes'
import './tripGuide.css'
import { canSchedulePlace, guideStatuses, httpsLink, mapsLink, maxTripPlaces, orderedStops, placeCategories, type TripDay, type TripPlace } from '../trips/trips'

export function PlacePhoto({ place }: { place: TripPlace }) {
  const src = httpsLink(place.imageUrl)
  return src ? <Photo key={src} src={src} place={place} /> : null
}

const guidePhotoExamples: [RegExp, string, string][] = [
  [/^(?:河[內内]|hanoi|hà nội)$/iu, 'old-quarter', '河內老城區'],
  [/^(?:[寧宁]平|ninh bình|ninh binh)$/iu, 'trang-an', '寧平長安名勝群'],
  [/^(?:下[龍龙][灣湾]|(?:ha long|hạ long) bay|vịnh hạ long)$/iu, 'ha-long', '下龍灣'],
  [/^(?:漫遊)?(?:三十六古街|河內老城區|hanoi old quarter)$/iu, 'old-quarter', '河內老城區'],
  [/^還劍湖(?:、玉山祠)?$/u, 'hoan-kiem', '還劍湖'],
  [/^河內火車街(?:\s+Trần Phú)?$/iu, 'train-street', '河內火車街'],
  [/^長安名勝群(?:\s+Tràng An)?$/iu, 'trang-an', '長安名勝群'],
  [/^舞洞(?:\s+Hang Múa)?$/iu, 'hang-mua', '舞洞'],
  [/^八場陶瓷村(?:\s+Bát Tràng)?$/iu, 'bat-trang', '八場陶瓷村'],
  [/^西湖(?:\s+Hồ Tây)?(?:、鎮國寺(?:\s+Trấn Quốc)?)?$/iu, 'west-lake', '河內西湖'],
]

export function guidePhotoExample(name: string) {
  const example = guidePhotoExamples.find(([pattern]) => pattern.test(name.trim()))
  if (!example) return null
  const [, slug, subject] = example
  return { src: `${import.meta.env.BASE_URL}images/${slug}.webp`, subject }
}

function GuideCardPhoto({ place }: { place: TripPlace }) {
  const [failed,setFailed] = useState('')
  if (httpsLink(place.imageUrl)) return <PlacePhoto place={place} />
  const example = place.category !== 'restaurant' && guidePhotoExample(place.name)
  if (!example || failed===example.src) return <div className="trip-guide-photo-placeholder" aria-hidden="true"><Image size={23} /></div>
  const { src, subject } = example
  return <figure className="trip-place-photo">
    <img src={src} alt={subject} loading="lazy" decoding="async" onError={()=>setFailed(src)} />
    <figcaption>{subject} · <a href={`${import.meta.env.BASE_URL}image-credits.html`} target="_blank" rel="noreferrer">攝影來源與授權</a></figcaption>
  </figure>
}

function Photo({ src, place }: { src: string; place: TripPlace }) {
  const [failed, setFailed] = useState(false)
  if (failed) return <span className="trip-place-photo-missing"><Image size={23} aria-hidden="true" />照片無法載入</span>
  return <figure className="trip-place-photo">
    <img src={src} alt={place.name || '地點照片'} loading="lazy" decoding="async" referrerPolicy="no-referrer"
      onError={() => setFailed(true)} />
    {place.photoSource && <figcaption>{httpsLink(place.photoCreditUrl)
      ? <a href={httpsLink(place.photoCreditUrl)} target="_blank" rel="noreferrer">{place.photoSource}</a>
      : place.photoSource}</figcaption>}
  </figure>
}

export function PlacesPanel({ places, selected, select, days, showStop, editing, itinerary, voteAccess, nicknames, destination = '', editRequest = 0, focusRequest = 0, active = true }: {
  itinerary: string; places: TripPlace[]; active?: boolean; editRequest?: number; focusRequest?: number; selected: string; select: (id: string) => void; destination?: string
  voteAccess?: VoteAccess
  nicknames?: TripNicknames | null
  days: TripDay[]; showStop: (dayId: string, stopId?: string) => void
  editing?: { add: () => void; quickAdd: (place: TripPlace) => boolean; rename: (place: TripPlace, name: string) => void; undoDelete: () => boolean; canUndoDelete: boolean; change: (place: TripPlace) => void; remove: (place: TripPlace) => void; count: (id: string) => number
    draft?: TripPlace; draftError?: string; changeDraft: (place: TripPlace) => void; cancelDraft: () => void; saveDraft: () => void
    linkPlace: (placeId: string, dayId: string, stopId: string) => void
    applyGuide: (days: TripDay[], places: TripPlace[], inputKey: string) => boolean; addRecommendation: (place: TripPlace, dayId: string, time?: string) => void }
}) {
  const draft = editing?.draft
  const draftRef=useRef({draft,editing})
  useLayoutEffect(()=>{draftRef.current={draft,editing}})
  const [pinPending,setPinPending]=useState(false)
  const [pinNotice,setPinNotice]=useState('')
  useEffect(()=>{
    const url=draft?.mapUrl.trim() ?? ''
    if (!draft || !url) {setPinPending(false);setPinNotice('');return}
    const controller=new AbortController()
    let active=true
    setPinPending(true);setPinNotice('')
    const timer=window.setTimeout(()=>{
      const timeout=window.setTimeout(()=>controller.abort(),6000)
      void resolveMapPin(url,controller.signal).then(pin=>{
        const latest=draftRef.current
        if (active && !pin) setPinNotice('\u672a\u53d6\u5f97\u53ef\u9a57\u8b49\u5ea7\u6a19\uff0c\u5730\u5716\u5c07\u7565\u904e\u6b64\u5730\u9ede\uff1b\u4e0d\u5f71\u97ff\u5132\u5b58\u3002')
        if (!controller.signal.aborted && pin && latest.draft?.id===draft.id && latest.draft.mapUrl.trim()===url) latest.editing?.changeDraft({...latest.draft,mapPin:pin})
      }).finally(()=>{window.clearTimeout(timeout);if(active)setPinPending(false)})
    },350)
    return ()=>{active=false;window.clearTimeout(timer);controller.abort()}
  },[draft?.id,draft?.mapUrl])
  const place = draft ?? places.find(entry => entry.id === selected)
  const changePlace = draft ? editing?.changeDraft : editing?.change
  const [editorOpen, setEditorOpen] = useState(false)
  const [query, setQuery] = useState('')
  const [filter, setFilter] = useState<GuideFilter>('all')
  const [statusFilter, setStatusFilter] = useState<WarehouseStatus | 'all'>('all')
  const [highlight, setHighlight] = useState('')
  const [sort, setSort] = useState<WarehouseSort>('newest')
  const [legend, setLegend] = useState(false)
  const [nickname, setNickname] = useState('')
  const [nicknameError, setNicknameError] = useState('')
  const [voteState, setVoteState] = useState<{ key: string; votes: WarehouseVote[] } | null>(null)
  const voteKey = voteAccess ? `${voteAccess.tripId}:${voteAccess.uid}` : ''
  useEffect(() => {
    if (!voteAccess) return
    let active = true
    const stop = watchWarehouseVotes(voteAccess.tripId, votes => { if (active) setVoteState({ key: voteKey, votes }) }, () => { if (active) setVoteState(null) })
    return () => { active = false; stop() }
  }, [voteAccess?.tripId, voteAccess?.uid, voteKey])
  const votes = voteKey && voteState?.key === voteKey ? voteState.votes : undefined
  const showVotes = !!votes
  const nicknameReady = !voteAccess?.canVote || !!nicknames?.get(voteAccess.uid)?.trim()
  useEffect(() => {
    if (!active || !showVotes) return
    try { if (localStorage.getItem('warehouse-vote-legend-v1')) return } catch { /* Storage is optional. */ }
    setLegend(true)
    const timer = window.setTimeout(() => { setLegend(false); try { localStorage.setItem('warehouse-vote-legend-v1', '1') } catch { /* Storage is optional. */ } }, 6000)
    return () => window.clearTimeout(timer)
  }, [active, showVotes])
  useEffect(()=>{
    if(!focusRequest)return
    setFilter('all');setQuery('')
    const frame=requestAnimationFrame(()=>{
      const card=document.getElementById(`trip-guide-place-${selected}`)
      card?.focus({preventScroll:true});card?.scrollIntoView({block:'nearest'})
    })
    return ()=>cancelAnimationFrame(frame)
  },[focusRequest])
  useEffect(()=>{
    if(!editRequest)return
    setEditorOpen(true)
    const frame=requestAnimationFrame(()=>document.getElementById('guide-place-editor')?.scrollIntoView({block:'start'}))
    return ()=>cancelAnimationFrame(frame)
  },[editRequest])
  const addButton = editing && <button type="button" className="button" onClick={editing.add} disabled={!!draft || places.length >= maxTripPlaces}><Plus size={18} />新增地點</button>
  const heading = <h2 id="trip-guide-heading">想去倉庫</h2>
  return <section className="panel trip-places" aria-labelledby="trip-guide-heading">
    {editing ? <TripGuideResearch heading={heading} addButton={addButton} days={days} places={places} destination={destination} apply={editing.applyGuide} /> : <div className="trip-places-heading">{heading}</div>}
    {editing && <WarehouseQuickAdd places={places} add={editing.quickAdd} duplicate={id => {
      setFilter('all'); setStatusFilter('all'); setQuery(''); setHighlight(id); select(id)
      requestAnimationFrame(() => { const card = document.getElementById(`trip-guide-place-${id}`); card?.focus(); card?.scrollIntoView({ block: 'center' }) })
    }} />}
    <WarehouseExport itinerary={itinerary} places={sortWarehouse(places, votes ?? [], sort)} days={days} votes={votes} />
    <div className="guide-filters" role="group" aria-label="依狀態篩選">{([['all','全部'],['want','想去'],['scheduled','已排入'],['visited','已去過']] as const).map(([value,label]) =>
      <button key={value} type="button" aria-pressed={statusFilter === value} onClick={() => setStatusFilter(value)}>{label}</button>)}</div>
    <div className="guide-filters" role="group" aria-label="倉庫排序">{([['newest','最新加入'],['name','名稱 A→Z'],...(votes ? [['want','最多人想去']] as const : [])] as const).map(([value,label]) =>
      <button key={value} type="button" aria-pressed={sort === value} onClick={() => setSort(value)}>{label}</button>)}</div>
    <label className="guide-search"><Search size={20} aria-hidden="true"/><input type="search" aria-label="搜尋地點" placeholder="搜尋地點、地區或地址" value={query} onChange={event=>setQuery(event.target.value)}/>{query && <button type="button" aria-label="清除搜尋" onClick={()=>setQuery('')}><X size={18}/></button>}</label>
    <div className="guide-filters" role="group" aria-label="地點分類">{guideFilters.map(({key,label,icon:Icon})=><button key={key} type="button" aria-pressed={filter===key} onClick={()=>setFilter(key)}><Icon size={17} aria-hidden="true"/>{label}</button>)}</div>
    {legend && <p className="warehouse-legend" role="status">😊 想去　😐 普通　😢 不想去</p>}
    {voteAccess?.canVote && !nicknameReady && <form className="warehouse-nickname" onSubmit={event => {
      event.preventDefault()
      if (!nickname.trim() || !nicknames) return
      void saveTripNickname(voteAccess.tripId, voteAccess.uid, nickname).then(() => { setNickname(''); setNicknameError('') }).catch(() => setNicknameError('無法儲存暱稱，請再試一次。'))
    }}><label>設定旅程暱稱後即可投票<input value={nickname} maxLength={40} onChange={event => setNickname(event.target.value)} disabled={!nicknames} /></label><button type="submit" className="map" disabled={!nickname.trim() || !nicknames}>儲存暱稱</button>{nicknameError && <p role="alert">{nicknameError}</p>}</form>}
    {!places.length && <div><p>{editing ? '新增景點或餐廳，或從每日行程連結已有的項目。' : '這趟旅程還沒有景點或餐廳介紹。'}</p>
      {editing && !draft && <button type="button" className="button" onClick={editing.add}><Plus size={18} aria-hidden="true"/>新增第一個地點</button>}
    </div>}
    {places.length > 0 && <GuideSections places={sortWarehouse(places, votes ?? [], votes ? sort : sort === 'want' ? 'newest' : sort)} votes={votes} voteAccess={voteAccess} nicknames={nicknames} nicknameReady={nicknameReady} filter={filter} statusFilter={statusFilter} highlight={highlight} itinerary={itinerary} query={query} days={days} showStop={showStop} active={active}
      editPlace={editing ? id => {
        select(id)
        setEditorOpen(true)
        window.requestAnimationFrame(() => document.getElementById('guide-place-editor')?.scrollIntoView({ block: 'start' }))
      } : undefined} renamePlace={editing?.rename} changePlace={editing?.change} removePlace={editing?.remove} addRecommendation={editing?.addRecommendation} linkPlace={editing?.linkPlace} />}
    {editing && changePlace && place && (draft || editorOpen) && <div id="guide-place-editor" className="trip-place-detail">
      <div className="guide-editor-header"><h3>{draft ? '新增地點' : '編輯地點'}</h3><button type="button" className="icon-button" aria-label={draft ? '取消新增地點' : '收合編輯地點'} onClick={draft ? editing.cancelDraft : () => setEditorOpen(false)}><X size={20}/></button></div>
      <PlacePhoto place={place} />
      {draft && editing.draftError && <p role="alert">{editing.draftError}</p>}
      <div className="form-grid">
        <label>地點名稱<input required maxLength={120} value={place.name} onChange={e => changePlace({ ...place, name: e.target.value })} /></label>
        <label>類別<select value={warehouseCategory(place)} onChange={e => changePlace(withWarehouseCategory(place, e.target.value as WarehouseCategory))}>
          {Object.entries({ ...placeCategories, shopping:'購物' }).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select></label>
        {aiImportEnabled && <PlaceResearch key={place.id} place={place} destination={destination} change={changePlace} />}
        <label className="wide">簡短介紹<textarea maxLength={1200} value={place.description ?? ''}
          onChange={e => changePlace({ ...place, description: e.target.value })} /></label>
        <label className="wide">相關網址<input type="url" maxLength={2048} value={place.websiteUrl ?? ''}
          onChange={e => changePlace({ ...place, websiteUrl: e.target.value })} /></label>
        <label className="wide">倉庫備註<input maxLength={600} value={place.warehouseNote ?? ''} onChange={e => changePlace({ ...place, warehouseNote: e.target.value })} /></label>
        <label className="wide">地址<input maxLength={160} value={place.address} onChange={e => changePlace({ ...place, address: e.target.value })} /></label>
        <label className="wide">Google Maps 連結<input type="url" maxLength={2048} value={place.mapUrl} onChange={e => { const mapUrl=e.target.value;const next={...place,mapUrl};delete next.mapPin;const pin=localMapPin(mapUrl);if(pin)next.mapPin=pin;changePlace(next) }} /></label>
        {draft && pinNotice && <p className="wide" role="status">{pinNotice}</p>}
        <label className="wide">圖片網址<input type="url" maxLength={2048} value={place.imageUrl} onChange={e => changePlace({ ...place, imageUrl: e.target.value, guidePhotoStatus: e.target.value.trim() ? 'confirmed' : 'pending', photoCreditUrl: '', photoSource: place.photoCreditUrl ? '' : place.photoSource })} /></label>
        <label className="wide">照片來源<input maxLength={160} value={place.photoSource} onChange={e => changePlace({ ...place, photoSource: e.target.value })} /></label>
        <div className="wide actions">
          {(place.name.trim() || mapsLink(place.mapUrl)) && <MapLink query={[place.name, place.address].filter(Boolean).join(' ')} url={place.mapUrl} />}
          {draft ? <><button type="button" className="map" onClick={editing.cancelDraft}>取消</button>
            <button type="button" className="button" disabled={!place.name.trim() || pinPending} onClick={editing.saveDraft}>儲存地點</button></>
            : <button type="button" className="map planner-card-delete" onClick={() => editing.remove(place)}><Trash2 size={16} />刪除地點</button>}
          {editing.count(place.id) > 0 && <span>{editing.count(place.id)} 個行程項目使用此地點</span>}
        </div>
      </div>
    </div>}
  </section>
}

const guideFilters = [
  {key:'all',label:'全部',icon:LayoutGrid},
  {key:'region',label:'地區',icon:Map},
  {key:'attraction',label:'景點',icon:Landmark},
  {key:'restaurant',label:'美食',icon:Utensils},
  {key:'shopping',label:'購物',icon:ShoppingBag},
  {key:'lodging',label:'住宿',icon:BedDouble},
  {key:'other',label:'其他',icon:Ellipsis},
] as const
type GuideFilter = typeof guideFilters[number]['key']
function guideGroup(place: TripPlace): Exclude<GuideFilter,'all'> {
  return place.guideKind === 'region' ? 'region' : warehouseCategory(place)
}
function searchable(value: string) {
  return value.normalize('NFD').replace(/\p{Diacritic}/gu,'').toLocaleLowerCase().trim()
}

interface GuideActions {
  active?: boolean
  itinerary: string
  votes?: WarehouseVote[]
  voteAccess?: VoteAccess
  nicknames?: TripNicknames | null
  nicknameReady?: boolean
  highlight?: string
  renamePlace?: (place: TripPlace, name: string) => void
  changePlace?: (place: TripPlace) => void
  removePlace?: (place: TripPlace) => void
  days: TripDay[]
  showStop: (dayId: string, stopId?: string) => void
  editPlace?: (id: string) => void
  addRecommendation?: (place: TripPlace, dayId: string, time?: string) => void
  linkPlace?: (placeId: string, dayId: string, stopId: string) => void
}

function GuideSections({ places, filter, statusFilter, query, ...actions }: GuideActions & { places: TripPlace[]; filter: GuideFilter; statusFilter: WarehouseStatus | 'all'; query: string }) {
  const terms = searchable(query).split(/\s+/).filter(Boolean)
  const visible = places.filter(place => {
    if (place.guidePendingSuggestion && place.guideStatus === 'confirmed') return false
    if (filter !== 'all' && guideGroup(place) !== filter) return false
    if (statusFilter !== 'all' && warehouseStatus(place, actions.days) !== statusFilter) return false
    const text = searchable([place.name,place.address,place.guideArea,place.description,place.warehouseNote].filter(Boolean).join(' '))
    return terms.every(term=>text.includes(term))
  })
  if (!visible.length) return <p className="guide-empty" role="status">找不到符合的地點。</p>
  return <div className="trip-guide-grid">{visible.map(place=><GuideCard key={place.id} place={place} {...actions}/>)}</div>
}

function GuideCard({ place, ...actions }: GuideActions & { place: TripPlace }) {
  const [open, setOpen] = useState(false)
  const [linking, setLinking] = useState(false)
  const [renaming, setRenaming] = useState(false)
  const [rename, setRename] = useState('')
  const cancelled = useRef(false)
  useEffect(() => { if (actions.active === false) setLinking(false) }, [actions.active])
  const trigger = useRef<HTMLButtonElement>(null)
  const [voteBusy, setVoteBusy] = useState(false)
  const [voteError, setVoteError] = useState('')
  const group = warehouseCategory(place)
  const categories = { restaurant: { label:'美食', icon:Utensils }, attraction: { label:'景點', icon:Landmark }, shopping: { label:'購物', icon:ShoppingBag }, lodging: { label:'住宿', icon:BedDouble }, other: { label:'其他', icon:Tag } }
  const { label:category, icon:CategoryIcon } = categories[group]
  const name = !place.name.trim() || /^https?:\/\//i.test(place.name.trim()) ? '未命名地點' : place.name.trim()
  const dayLabels = actions.days.flatMap((day,index) => day.stops.some(stop => stop.placeId === place.id) ? [`Day ${index+1}`] : [])
  const allVoters = (actions.votes ?? []).filter(vote => vote.placeId === place.id)
  const names = allVoters.map(vote => actions.nicknames?.get(vote.uid)?.trim() || vote.name).join('、')
  const wantCount = allVoters.filter(vote => vote.choice === 'want').length
  return <article id={`trip-guide-place-${place.id}`} className="trip-guide-card" data-duplicate={actions.highlight === place.id || undefined} tabIndex={-1}>
    <div className="warehouse-card-row">
      <div className="warehouse-category" data-category={group} role={actions.changePlace ? undefined : "img"} aria-label={actions.changePlace ? undefined : category}>
        <CategoryIcon size={20} aria-hidden="true" />
        {actions.changePlace && <select aria-label={`變更分類：${name}`} value={group} onChange={event => actions.changePlace?.(withWarehouseCategory(place, event.target.value as WarehouseCategory))}>
          {Object.entries(categories).map(([value, item]) => <option key={value} value={value}>{item.label}</option>)}
        </select>}
      </div>
      {renaming ? <input className="warehouse-rename" autoFocus aria-label="重新命名地點" maxLength={120} value={rename}
        onChange={event => setRename(event.target.value)}
        onBlur={() => { if (!cancelled.current) actions.renamePlace?.(place, rename.trim()); cancelled.current = false; setRenaming(false) }}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur() }
          else if (event.key === 'Escape') { event.preventDefault(); cancelled.current = true; event.currentTarget.blur() } }} /> :
      <button ref={trigger} type="button" className="warehouse-card-body" aria-haspopup="dialog" aria-label={`查看詳細資料：${name}`} onClick={() => setOpen(true)}>
        <span className="warehouse-card-name">{name}</span>{(dayLabels.length > 0 || place.visited) && <span className="warehouse-card-meta">{dayLabels.length ? `\u5df2\u6392\u5165 ${dayLabels.join('\u3001')}` : '\u5df2\u53bb\u904e'}</span>}
      </button>}
      {actions.linkPlace && canSchedulePlace(place) && <button type="button" className="warehouse-add" aria-label={`加入行程：${name}`} aria-expanded={linking} onClick={() => setLinking(value => !value)}><Plus size={20} /></button>}
      {actions.changePlace && <TripToolbarMenu label={`地點操作：${name}`} icon={<Ellipsis size={20} />}>
        <button type="button" onClick={event => { event.currentTarget.closest('details')!.open=false; actions.editPlace?.(place.id) }}>編輯</button>
        <button type="button" onClick={event => { event.currentTarget.closest('details')!.open=false; setRename(place.name); setRenaming(true) }}>重新命名</button>
        {actions.addRecommendation && canSchedulePlace(place) && <button type="button" onClick={event => { event.currentTarget.closest('details')!.open=false; setLinking(true) }}>加入行程</button>}
        <WarehouseExport itinerary={actions.itinerary} places={[place]} days={actions.days} single={place} votes={actions.votes} />
        <button type="button" onClick={event => { event.currentTarget.closest('details')!.open=false; actions.changePlace?.({ ...place, visited: !place.visited }) }}>{place.visited ? '標記想去' : '標記已去過'}</button>
        <button type="button" onClick={event => { event.currentTarget.closest('details')!.open=false; actions.removePlace?.(place) }}>刪除</button>
      </TripToolbarMenu>}
    </div>
    {actions.votes && <div className="warehouse-votes" aria-label={`投票：${name}`}>
      <div className="warehouse-vote-buttons">{([['want','想去',Smile],['neutral','普通',Meh],['no','不想去',Frown]] as const).map(([choice,label,Icon]) => {
        const voters = allVoters.filter(vote => vote.choice === choice)
        const mine = voters.some(vote => vote.uid === actions.voteAccess?.uid)
        return <VoteButton key={choice} label={label} count={voters.length} selected={mine} disabled={!actions.voteAccess?.canVote || (!actions.nicknameReady && !mine) || voteBusy} icon={<Icon size={18} aria-hidden="true" />} onVote={() => {
          if (!actions.voteAccess) return
          setVoteBusy(true); setVoteError('')
          void toggleWarehouseVote(actions.voteAccess, place.id, choice as VoteChoice).catch(() => setVoteError('投票未完成，請確認權限與網路後重試。')).finally(() => setVoteBusy(false))
        }} />
      })}<span className="warehouse-voter-summary" title={names}>{wantCount >= 3 ? '大家想去' : names}</span></div>{voteError && <p role="alert">{voteError}</p>}
    </div>}
    {actions.linkPlace && linking && canSchedulePlace(place) && <div className="trip-guide-card-link">
      <PlaceLinkChooser days={actions.days} onCreate={(dayId, time) => { actions.addRecommendation?.(place, dayId, time); setLinking(false) }} onLink={(dayId, stopId) => {
        actions.linkPlace?.(place.id, dayId, stopId)
        setLinking(false)
      }} />
    </div>}
    {open && <GuideDetails photoOrigin={null} place={place} category={category} {...actions} onClose={() => {
      setOpen(false)
      trigger.current?.focus({ preventScroll: true })
    }} />}
  </article>
}

function VoteButton({ label, count, selected, disabled, icon, onVote }: { label:string; count:number; selected:boolean; disabled:boolean; icon:ReactNode; onVote:()=>void }) {
  const [tip, setTip] = useState(false)
  const timer = useRef<number | undefined>(undefined)
  const long = useRef(false)
  useEffect(() => () => window.clearTimeout(timer.current), [])
  return <span className="warehouse-vote-wrap"><button type="button" aria-label={`${label} ${count}`} disabled={disabled} aria-pressed={selected}
    onPointerDown={() => { long.current=false; timer.current=window.setTimeout(() => { long.current=true; setTip(true) }, 550) }}
    onPointerUp={() => window.clearTimeout(timer.current)} onPointerCancel={() => { window.clearTimeout(timer.current); setTip(false) }}
    onPointerMove={event => { if (event.buttons) window.clearTimeout(timer.current) }} onContextMenu={event => event.preventDefault()}
    onClick={event => { if (long.current) { event.preventDefault(); setTip(false); return } onVote() }}>{icon}<span>{count}</span></button>
    {tip && <span className="warehouse-vote-tip" role="tooltip">{label}</span>}</span>
}

function PlaceLinkChooser({ days, onLink, onCreate }: { days: TripDay[]; onLink: (dayId: string, stopId: string) => void; onCreate?: (dayId: string, time: string) => void }) {
  const [dayId, setDayId] = useState('')
  const [time, setTime] = useState('')
  const [fuzzy, setFuzzy] = useState('')
  const [selection, setSelection] = useState('')
  const options = days.flatMap((day, index) => orderedStops({ ...day, stopOrder: 'time' }).filter(stop => !stop.placeId)
    .map(stop => ({ dayId: day.id, stopId: stop.id, label: `Day ${index + 1} · ${stop.time || '未定'} · ${stop.title}` })))
  const target = options.find(item => `${item.dayId}/${item.stopId}` === selection)
  return <div className="actions trip-guide-schedule">
    {options.length > 0 && <>
    <label>連結到行程 <select aria-label="連結到行程" value={selection} onChange={event => setSelection(event.target.value)}>
      <option value="">選擇日期與項目</option>
      {options.map(item => <option key={`${item.dayId}/${item.stopId}`} value={`${item.dayId}/${item.stopId}`}>{item.label}</option>)}
    </select></label>
    <button type="button" className="map" disabled={!target} onClick={() => {
      if (target) onLink(target.dayId, target.stopId)
    }}>連結</button></>}
    {onCreate && <><label>選擇日期<select value={dayId} onChange={event => setDayId(event.target.value)}>
      <option value="">請選擇日期</option>{days.map((day,index)=><option key={day.id} value={day.id} disabled={day.stops.length >= 40}>Day {index+1}</option>)}
    </select></label><label>模糊時間<select value={fuzzy} onChange={event=>setFuzzy(event.target.value)}><option value="">未定</option>{['上午','中午','下午','傍晚','晚上'].map(value=><option key={value} value={value}>{value}</option>)}</select></label>
    <label>開始時間（選填）<input placeholder="HH:mm" maxLength={5} value={time} onChange={event=>setTime(event.target.value)}/></label>
    <button type="button" className="button" disabled={!dayId || (!!time && !/^([01][0-9]|2[0-3]):[0-5][0-9]$/.test(time))} onClick={()=>onCreate(dayId,time || fuzzy)}>新建行程項目</button></>}
  </div>
}

function GuideDetails({ place, category, days, showStop, editPlace, addRecommendation, linkPlace, onClose, photoOrigin }: GuideActions & {
  place: TripPlace; category: string; onClose: () => void; photoOrigin: DOMRect | null
}) {
  const dialog = useRef<HTMLDialogElement>(null)

  function photoMotion(element: HTMLDialogElement, exiting: boolean) {
    const image = element.querySelector<HTMLImageElement>('.trip-guide-dialog-body img')
    if (!image || !photoOrigin?.width || matchMedia('(prefers-reduced-motion: reduce)').matches) return
    const previous = image.getAnimations().find(animation => animation.id === 'guide-photo')
    const from = getComputedStyle(image).transform
    previous?.cancel()
    const bounds = image.getBoundingClientRect()
    if (!bounds.width || !bounds.height) return
    const destination = `translate(${photoOrigin.left - bounds.left}px, ${photoOrigin.top - bounds.top}px) scale(${photoOrigin.width / bounds.width}, ${photoOrigin.height / bounds.height})`
    const style = getComputedStyle(element)
    const animation = image.animate([
      {transformOrigin: 'top left', transform: exiting ? from : destination},
      {transformOrigin: 'top left', transform: exiting ? destination : 'none'},
    ], {duration: parseFloat(style.getPropertyValue(exiting ? '--motion-standard' : '--motion-modal')), easing: style.getPropertyValue('--ease-out').trim(), fill: exiting ? 'forwards' : 'none'})
    animation.id = 'guide-photo'
  }
  useLayoutEffect(() => {
    const element = dialog.current
    if (!element) return
    element.showModal()
    photoMotion(element, false)
    return () => { if (element.open) element.close() }
  // The origin belongs to the opening gesture and remains fixed until dismissal.

  }, [photoOrigin])

  function go(action?: () => void) {
    const element = dialog.current
    if (!element || element.dataset.closing === 'true') return
    photoMotion(element, true)
    closeDialog(element, action)
  }
  const sheet = useSheetGesture(dialog, () => go())
  const website = httpsLink(place.websiteUrl)
  const researchSource = httpsLink(place.researchSourceUrl)
  const recommendation = place.guideKind === 'recommendation'
  const linkedStops = days.flatMap((day, index) => day.stops.filter(stop => stop.placeId === place.id)
    .map(stop => ({ day, index, stop })))
  const eligible = days.filter(day => day.stops.length < 40 && !day.stops.some(stop => stop.placeId === place.id))
  const [preferredDay, setPreferredDay] = useState(place.guideDayIds?.[0] ?? '')
  const target = eligible.find(day => day.id === preferredDay) ?? eligible[0]
  const regionDays = (place.guideKind === 'region' || (!linkedStops.length && !recommendation)) ? days.filter(day => place.guideDayIds?.includes(day.id)) : []
  const areaStops = place.guideKind === 'region' ? regionDays.flatMap(day =>
    day.stops.filter(stop => stop.placeId && stop.placeId !== place.id).map(stop => ({ day, stop }))) : []
  return <dialog ref={dialog} className="trip-guide-dialog motion-dialog" onCancel={event => { event.preventDefault(); go() }} aria-labelledby={`trip-guide-title-${place.id}`}
    onClose={() => { if (!dialog.current?.open) onClose() }}>
    <div className="trip-guide-dialog-header gesture-sheet-handle" {...sheet}>
      <div>
        <span className="trip-guide-category">{category}</span>
        <h2 id={`trip-guide-title-${place.id}`}>{place.name}</h2>
      </div>
      <button type="button" className="icon-button" aria-label="關閉詳細資料" autoFocus onClick={() => go()}>
        <X size={22} aria-hidden="true" />
      </button>
    </div>
    <div className="trip-guide-dialog-body">
      <GuideCardPhoto place={place} />
      <section className="trip-guide-overview" aria-label="地點介紹">
      {editPlace && place.guideStatus && guideStatuses[place.guideStatus] && <p className="trip-guide-status">{guideStatuses[place.guideStatus]}</p>}
      {editPlace && !place.imageUrl && place.guidePhotoStatus === 'missing' && <p className="trip-guide-status">未找到可用照片</p>}
      {editPlace && !place.imageUrl && place.guidePhotoStatus === 'failed' && <p className="trip-guide-status">照片搜尋失敗，可以重試</p>}
      {recommendation && place.guideTarget && !place.guidePendingSuggestion && <p>推薦給想體驗「{place.guideTarget}」的旅伴。</p>}
      {place.description ? <p className="trip-guide-description">{place.description}</p> : <p>這個地點還沒有介紹。</p>}
      {place.address && <p><strong>地址</strong> {place.address}</p>}
      <div className="actions">
        {!place.guidePendingSuggestion && <MapLink query={[place.name, place.address || place.guideArea].filter(Boolean).join(' ')} url={place.mapUrl} />}
        {!httpsLink(place.imageUrl) && mapsLink(place.mapUrl) && <a className="map" href={mapsLink(place.mapUrl)} target="_blank" rel="noreferrer"><MapPin size={15} />看地圖照片</a>}
        {researchSource && researchSource !== website && <a className="map" href={researchSource} target="_blank" rel="noreferrer">介紹來源 ↗</a>}
        {website && <a className="map" href={website} target="_blank" rel="noreferrer">相關網站 <ArrowUpRight size={15} /></a>}
        {editPlace && <button type="button" className="map planner-secondary" onClick={() => go(() => editPlace(place.id))}>編輯地點</button>}
      </div>
      {linkPlace && canSchedulePlace(place) && <PlaceLinkChooser days={days} onCreate={addRecommendation ? (dayId,time) => go(() => addRecommendation(place,dayId,time)) : undefined}
        onLink={(dayId, stopId) => go(() => linkPlace(place.id, dayId, stopId))} />}
      </section>
      {(regionDays.length > 0 || linkedStops.length > 0) && <section className="trip-guide-visit">
        <h3><CalendarDays size={19} aria-hidden="true" /> 旅程安排</h3>
        {areaStops.length > 0 && <ul className="trip-guide-visit-list">{areaStops.map(({ day, stop }) =>
          <li key={stop.id}>
            <button type="button" onClick={() => go(() => showStop(day.id, stop.id))}>
              <span>{stop.title}</span>
              <span>Day {days.indexOf(day) + 1}{stop.time && ` · ${stop.time}`} <ChevronRight size={16} aria-hidden="true" /></span>
            </button>
          </li>)}</ul>}
      <div className="actions trip-guide-schedule">
        {regionDays.map(day => <button key={day.id} className="map planner-secondary" type="button" onClick={() => go(() => showStop(day.id))}>
          Day {days.indexOf(day) + 1} 行程
        </button>)}
        {linkedStops.map(({ day, index, stop }) =>
          <button key={stop.id} className="map planner-secondary" type="button" onClick={() => go(() => showStop(day.id, stop.id))}
            aria-label={`前往 Day ${index + 1} ${stop.time} ${stop.title}`}>
            Day {index + 1}{stop.time && ` · ${stop.time}`} · {stop.title}
          </button>)}
      </div>
      </section>}
      {recommendation && canSchedulePlace(place) && addRecommendation && target && !linkedStops.length && <div className="actions trip-guide-schedule">
        <label>排入日期 <select value={target.id} onChange={event => setPreferredDay(event.target.value)}>
          {eligible.map(day => <option key={day.id} value={day.id}>Day {days.indexOf(day) + 1}{day.title ? ` · ${day.title}` : ''}</option>)}
        </select></label>
        <button type="button" className="button" onClick={() => go(() => addRecommendation(place, target.id))}>加入行程</button>
      </div>}
    </div>
  </dialog>
}

const researchErrors: Record<string, string> = {
  SEARCH_UNAVAILABLE: '維基百科搜尋暫時無法使用，請稍後再試。',
  SITE_RATE_LIMITED: '已達網站每分鐘使用上限，請稍後再試。',
  LOGIN_REQUIRED: '請重新登入 Google 後再試。',
}

function wikipediaSource(value: string) {
  const safe = httpsLink(value)
  if (!safe) return ''
  const url = new URL(safe)
  return /^[a-z]{2,3}\.wikipedia\.org$/.test(url.hostname) && url.pathname === '/'
    && /^[1-9]\d{0,11}$/.test(url.searchParams.get('curid') || '') ? safe : ''
}

function PlaceResearch({ place, destination, change }: { place: TripPlace; destination: string; change: (place: TripPlace) => void }) {
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [preview, setPreview] = useState<{ name: string; address: string; destination: string; mapUrl: string; candidates: PublicPlaceCandidate[] } | null>(null)
  const [confirmedPhoto, setConfirmedPhoto] = useState('')
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [place, destination])

  async function find() {
    if (request.current || !place.name.trim()) return
    const controller = new AbortController()
    request.current = controller
    setBusy(true)
    setMessage('')
    setPreview(null)
    setConfirmedPhoto('')
    const snapshot = { name: place.name.trim(), address: place.address.trim(), destination: destination.trim(), mapUrl: place.mapUrl.trim() }
    try {
      const candidates = await researchPlace(snapshot.name, snapshot.address, snapshot.destination, snapshot.mapUrl, !place.imageUrl.trim(), controller.signal)
      if (controller.signal.aborted) return
      setPreview({ ...snapshot, candidates })
      if (!candidates.length) setMessage('沒有找到可確認的公開來源，可手動補充。')
    } catch (error) {
      setMessage(controller.signal.aborted ? '地點資料已更新，請重新搜尋。'
        : researchErrors[error instanceof Error ? error.message : ''] ?? '目前無法查找公開資料，請稍後再試。')
    } finally { request.current = null; setBusy(false) }
  }

  function choose(candidate: PublicPlaceCandidate) {
    if (!preview || preview.name !== place.name.trim() || preview.address !== place.address.trim()
      || preview.destination !== destination.trim() || preview.mapUrl !== place.mapUrl.trim()) { setMessage('地點資料已更新，請重新搜尋。'); return }
    const sourceUrl = wikipediaSource(candidate.sourceUrl)
    if (!sourceUrl || typeof candidate.excerpt !== 'string' || !candidate.excerpt.trim()) { setMessage('來源資料無效，請重新搜尋。'); return }
    const photoCandidate = candidate.match === 'same-place' ? candidate
      : confirmedPhoto === candidate.sourceUrl ? candidate.confirmPhoto : undefined
    const imageUrl = httpsLink(photoCandidate?.imageUrl)
    const creditUrl = httpsLink(photoCandidate?.photoCreditUrl)
    const photo = !place.imageUrl.trim() && !place.photoSource.trim() && !place.photoCreditUrl?.trim() && imageUrl && creditUrl
      && new URL(imageUrl).hostname === 'upload.wikimedia.org'
      && new URL(creditUrl).hostname === 'commons.wikimedia.org' && photoCandidate?.photoSource
      ? { imageUrl, photoCreditUrl: creditUrl, photoSource: photoCandidate.photoSource } : {}
    const emptyDescription = !place.description?.trim() && (!place.researchSourceUrl?.trim() || place.researchSourceUrl === sourceUrl)
    change({ ...place, ...photo,
      description: emptyDescription ? candidate.excerpt.slice(0, 400) : place.description,
      websiteUrl: place.websiteUrl?.trim() ? place.websiteUrl : sourceUrl,
      researchSourceUrl: emptyDescription && !place.researchSourceUrl?.trim() ? sourceUrl : place.researchSourceUrl })
    setPreview(null)
    setMessage('已將選擇的來源填入空白欄位；地址與位置仍請自行確認。' +
      (!place.imageUrl.trim() && !('imageUrl' in photo) ? ' 目前沒有可確認屬於此地點的授權照片。' : ''))
  }

  const outdated = !!preview && (preview.name !== place.name.trim() || preview.address !== place.address.trim() || preview.destination !== destination.trim() || preview.mapUrl !== place.mapUrl.trim())
  return <div className="wide">
    <button type="button" className="map planner-secondary" disabled={busy || !place.name.trim()} onClick={() => void find()}>
      <Search size={16} />{busy ? '正在搜尋…' : '搜尋公開資料'}
    </button>
    {message && <p role="status">{message}</p>}
    {preview && preview.candidates.length > 0 && <section aria-label="公開資料候選">
      <p>{outdated ? '地點資料已更新，請重新搜尋。' : '請核對名稱與地點脈絡，再選擇來源；僅補入空白欄位。'}</p>
      <ol>{preview.candidates.map((candidate, index) => <li key={candidate.sourceUrl + index}>
        <strong>{candidate.title}</strong>
        <p>{candidate.match === 'same-place' ? '名稱及所在地線索相符，仍請確認。' : '地點身分尚未確認，請核對所在地。'}</p>
        <p>{candidate.excerpt}</p>
        {wikipediaSource(candidate.sourceUrl) && <a href={wikipediaSource(candidate.sourceUrl)} target="_blank" rel="noreferrer">維基百科來源 ↗</a>}
        {candidate.match === 'same-place' && candidate.photoSource
          ? <p>照片：{candidate.photoSource}</p>
          : candidate.confirmPhoto && !place.imageUrl.trim() ? <>
            <p>找到可能的授權照片：{candidate.confirmPhoto.photoSource}。地點身分尚未確認。</p>
            <label><input type="checkbox" checked={confirmedPhoto === candidate.sourceUrl} disabled={outdated}
              onChange={event => setConfirmedPhoto(event.target.checked ? candidate.sourceUrl : '')} />我已核對來源，確認照片與我的地點相同</label>
          </> : !place.imageUrl.trim() && <p>目前沒有可確認屬於此地點的授權照片。</p>}
        <button type="button" className="map" disabled={outdated} onClick={() => choose(candidate)}>選擇此來源</button>
      </li>)}</ol>
      <button type="button" className="map" onClick={() => { setPreview(null); setConfirmedPhoto(''); setMessage('') }}>取消搜尋結果</button>
    </section>}
    {!message && !preview && <p>查找維基百科來源供你核對；不會自動修改地點資料。</p>}
  </div>
}

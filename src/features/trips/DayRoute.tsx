import { Component, lazy, Suspense, useEffect, useEffectEvent, useMemo, useRef, useState, type ReactNode } from 'react'
import { orderedStops } from './tripModels'
import { dayMapPoints } from './mapPins'
import { MapPin } from 'lucide-react'
import { dayRoute } from './routeDirections'
import type { TripDay, TripPlace } from './tripModels'

const RouteMap=lazy(()=>import('./DayRouteMap'))
class MapError extends Component<{children:ReactNode},{failed:boolean}> {
  state={failed:false}
  static getDerivedStateFromError(){return {failed:true}}
  render(){return this.state.failed ? <p role="status">{'\u5730\u5716\u8f09\u5165\u5931\u6557\uff0c\u8acb\u7a0d\u5f8c\u91cd\u8a66\u3002'}</p> : this.props.children}
}
const storageKey='journey-day-route-enabled'
function initialEnabled() { try { return localStorage.getItem(storageKey)==='1' } catch { return false } }
function isMobile() { return window.matchMedia('(max-width: 767px), (pointer: coarse)').matches }
export default function DayRoute({day,places,onBackfill,tripKey}:{day:TripDay;places:TripPlace[];tripKey?:string;onBackfill?:(day:TripDay,places:TripPlace[],signal:AbortSignal,retry?:boolean)=>Promise<string>}) {
  const [enabled,setEnabled]=useState(initialEnabled)
  const [mobile,setMobile]=useState(isMobile)
  const [feedback,setFeedback]=useState('')
  const [retry,setRetry]=useState(0)
  const handledRetry=useRef(0)
  const runBackfill=useEffectEvent((signal:AbortSignal, retryRequested:boolean)=>onBackfill?.(day,places,signal,retryRequested))
  useEffect(()=>{if(!enabled || !onBackfill)return;const controller=new AbortController();setFeedback('正在確認短連結座標…');const timer=window.setTimeout(()=>{const retryRequested=retry!==handledRetry.current;handledRetry.current=retry;void runBackfill(controller.signal,retryRequested)?.then(message=>{if(!controller.signal.aborted)setFeedback(message)}).catch(()=>{if(!controller.signal.aborted)setFeedback('座標解析失敗，請檢查網路和登入後重試。')})},0);return()=>{window.clearTimeout(timer);controller.abort()}},[enabled,day.id,tripKey,!!onBackfill,retry])
  useEffect(()=>{const media=window.matchMedia('(max-width: 767px), (pointer: coarse)');const change=()=>setMobile(media.matches);media.addEventListener('change',change);return()=>media.removeEventListener('change',change)},[])
  const route=enabled ? dayRoute(day,places,mobile ? 3 : 9) : null
  const mapPoints=useMemo(()=>enabled ? dayMapPoints({...day,stops:orderedStops(day)},places) : [],[enabled,day,places])
  const points=useMemo(()=>mapPoints.filter(point=>point.pin !== undefined).map(point=>({ ...point, pin:point.pin! })),[mapPoints])
  return <section className="day-route" aria-label={'\u7576\u65e5\u8def\u7dda'}>
    <label className="day-route-toggle"><input type="checkbox" checked={enabled} onChange={event=>{const value=event.target.checked;setEnabled(value);try {localStorage.setItem(storageKey,value?'1':'0')} catch { /* storage is optional */ }}} /> <span>{'\u986f\u793a\u4eca\u65e5\u8def\u7dda'}</span></label>
    {route && <div className="day-route-content">
      {onBackfill && feedback && <p role="status">{feedback}{feedback!=='正在確認短連結座標…' && <> <button type="button" className="map" onClick={()=>setRetry(value=>value+1)}>重試座標解析</button></>}</p>}
      {points.length ? <MapError><Suspense fallback={<p>{'\u5730\u5716\u8f09\u5165\u4e2d\u2026'}</p>}><RouteMap points={points} /></Suspense></MapError> : <p>{'\u6c92\u6709\u53ef\u7528\u7684\u5ea7\u6a19\uff0c\u7121\u6cd5\u986f\u793a\u5730\u5716\u3002'}</p>}
      {mapPoints.length>points.length && <p>{`${mapPoints.length-points.length} \u500b\u884c\u7a0b\u9805\u76ee\u7f3a\u5c11\u5ea7\u6a19\uff0c\u5df2\u7565\u904e\u3002`}</p>}
      {points.length>0 && <p>{'\u7bad\u982d\u70ba\u884c\u9032\u65b9\u5411\u30fb\u76f4\u7dda\u9023\u63a5\u793a\u610f\uff0c\u5be6\u969b\u9053\u8def\u4ee5 Google Maps \u70ba\u6e96\u3002'}</p>}

      {route.url ? <a className="map day-route-link" href={route.url} target="_blank" rel="noopener noreferrer"><MapPin size={18} aria-hidden="true" />{'\u5728 Google Maps \u770b\u4eca\u65e5\u8def\u7dda'}</a> : <button className="map day-route-link" type="button" disabled><MapPin size={18} aria-hidden="true" />{'\u5728 Google Maps \u770b\u4eca\u65e5\u8def\u7dda'}</button>}
      {route.tooLong ? <p>{'\u8d77\u9ede\u6216\u7d42\u9ede\u5730\u5740\u904e\u9577\uff0c\u7121\u6cd5\u7522\u751f\u8def\u7dda\u9023\u7d50\u3002'}</p> : !route.url && <p>{'\u81f3\u5c11\u9700\u8981\u5169\u500b\u6709\u5730\u5740\u6216\u5ea7\u6a19\u7684\u884c\u7a0b\u9805\u76ee\u624d\u80fd\u5efa\u7acb\u8def\u7dda\u3002'}</p>}
      {route.missing>0 && <p>{`${route.missing} \u500b\u884c\u7a0b\u9805\u76ee\u7f3a\u5c11\u53ef\u78ba\u8a8d\u7684\u5730\u5740\u6216\u5ea7\u6a19\uff0c\u5df2\u7565\u904e\u3002`}</p>}
      {route.omitted>0 && <p>{`\u56e0\u4e2d\u7e7c\u7ad9\u6578\u6216\u9023\u7d50\u9577\u5ea6\u9650\u5236\uff0c\u7565\u904e ${route.omitted} \u500b\u4e2d\u7e7c\u7ad9\uff1b\u7d42\u9ede\u4e0d\u8b8a\u3002`}</p>}
    </div>}
  </section>
}

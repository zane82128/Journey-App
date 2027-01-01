import { parsePlaceLinks } from '../../services/aiImport'
import { mapsLink, type MapPin, type TripDay, type TripPlace } from './tripModels'

export function validPin(pin: unknown, sourceUrl: string): pin is MapPin {
  if (!pin || typeof pin !== 'object') return false
  const p=pin as MapPin
  return Number.isFinite(p.lat) && Math.abs(p.lat)<=90 && Number.isFinite(p.lng) && Math.abs(p.lng)<=180 && !!mapsLink(sourceUrl) && p.sourceUrl===sourceUrl
}
// Prefer an explicit place pin; fall back to coordinates in a Google Maps
// pathname when no explicit pin is present. Query strings are never parsed.
export function localMapPin(raw: string): MapPin | undefined {
  const sourceUrl=raw.trim(),safe=mapsLink(sourceUrl)
  if (!safe) return
  try {
    const url=new URL(safe)
    if (url.hostname!=='www.google.com') return
    const place=/^\/maps\/place\/[^/]+/.exec(url.pathname)
    const data=place && url.pathname.slice(place[0].length).split('/').find(segment=>segment.startsWith('data='))
    const explicit=data && /!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/.exec(data)
    const fallback=/(?:^|\/)@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/.exec(url.pathname)
    const match=explicit || fallback
    if (!match) return
    const pin={lat:Number(match[1]),lng:Number(match[2]),sourceUrl}
    return validPin(pin,sourceUrl) ? pin : undefined
  } catch { return }
}

export async function resolveMapPin(raw:string, signal:AbortSignal):Promise<MapPin | undefined> {
  const sourceUrl=raw.trim(),local=localMapPin(sourceUrl)
  if (local) return local
  try {
    const url=new URL(sourceUrl)
    if (url.hostname!=='maps.app.goo.gl' || !mapsLink(sourceUrl)) return
    const [result]=await parsePlaceLinks([sourceUrl],signal)
    if (signal.aborted || result?.link!==sourceUrl || result.status!=='place' || !Array.isArray(result.pin) || result.pin.length!==2) return
    const pin={lat:result.pin[0],lng:result.pin[1],sourceUrl}
    return validPin(pin,sourceUrl) ? pin : undefined
  } catch { return }
}
export function dayMapPoints(day:TripDay, places:TripPlace[]) {
  return day.stops.map(stop=>{
    const place=places.find(item=>item.id===stop.placeId)
    const placeUrl=place?.mapUrl?.trim() ?? ''
    const stopUrl=(stop.mapUrl || stop.location).trim()
    const pin=place && validPin(place.mapPin,placeUrl) ? place.mapPin : place && localMapPin(placeUrl)
      || (validPin(stop.mapPin,stopUrl) ? stop.mapPin : localMapPin(stopUrl))
    return {id:stop.id,title:stop.title,pin}
  })
}

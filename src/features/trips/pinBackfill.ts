import { localMapPin, validPin } from './mapPins'
import { mapsLink, type MapPin, type Trip, type TripDay, type TripPlace } from './tripModels'

export type PinCandidate={ stopId:string; placeId?:string; target:'place'|'stop'; source:string }
export function pinCandidates(day:TripDay,places:TripPlace[]):PinCandidate[] {
  return day.stops.flatMap<PinCandidate>(stop=>{
    const place=places.find(item=>item.id===stop.placeId)
    const placeSource=place?.mapUrl.trim() ?? ''
    if (place && mapsLink(placeSource)) {
      if (validPin(place.mapPin,placeSource)) return []
      return [{stopId:stop.id,placeId:place.id,target:'place' as const,source:placeSource}]
    }
    const source=(stop.mapUrl || stop.location).trim()
    if (!mapsLink(source) || validPin(stop.mapPin,source)) return []
    return [{stopId:stop.id,placeId:stop.placeId,target:'stop' as const,source}]
  })
}
export function mergeDayPins(trip:Trip, dayId:string, candidates:PinCandidate[], pins:Map<string,MapPin>) {
  const day=trip.days.find(item=>item.id===dayId)
  if (!day) return null
  let changed=false
  const updates=new Map<string,MapPin>(),placeUpdates=new Map<string,MapPin>()
  for (const candidate of candidates) {
    const stop=day.stops.find(item=>item.id===candidate.stopId)
    const pin=pins.get(candidate.source)
    if (!stop || stop.placeId!==candidate.placeId || !pin || !validPin(pin,candidate.source)) continue
    if (candidate.target==='place') {
      const place=trip.places.find(item=>item.id===candidate.placeId)
      if (!place || place.mapUrl.trim()!==candidate.source || validPin(place.mapPin,candidate.source)) continue
      placeUpdates.set(place.id,pin);changed=true
    } else {
      if ((stop.mapUrl || stop.location).trim()!==candidate.source || validPin(stop.mapPin,candidate.source)) continue
      updates.set(stop.id,pin);changed=true
    }
  }
  if (!changed) return null
  return { days:trip.days.map(item=>item.id===dayId ? {...item,stops:item.stops.map(stop=>updates.has(stop.id) ? {...stop,mapPin:updates.get(stop.id)!} : stop)} : item),
    places:trip.places.map(place=>placeUpdates.has(place.id) ? {...place,mapPin:placeUpdates.get(place.id)!} : place) }
}
export function localCandidatePin(source:string) {return localMapPin(source)}

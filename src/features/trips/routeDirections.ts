import { dayMapPoints } from './mapPins'
import { orderedStops, type TripDay, type TripPlace } from './tripModels'

// A free-text stop may be a venue name rather than an address. Only use it
// when it contains an identifiable street/building address marker.
function stopAddress(value: string): string {
  const text = value.trim()
  if (!text || /(?:\||https?:\/\/|www\.|maps\.app\.goo\.gl)/i.test(text)) return ''
  const english = /^\d+[a-z]?(?:[/-]\d+)?\s+[^,]+\b(?:street|st\.?|road|rd\.?|avenue|ave\.?|lane|ln\.?|boulevard|blvd\.?)(?:\s*,\s*.+)?$/iu
  const vietnamese = /^\d+[a-z]?(?:[/-]\d+)?\s+(?:ph\u1ed1|p\.|\u0111\u01b0\u1eddng|\u0111\.|ng\u00f5|h\u00e0ng)\s+[^,]+(?:,\s*.+)?$/iu
  const chinese = /(?:\u8def|\u8857|\u5df7|\u6bb5).{0,30}\d+\s*\u865f/u
  return english.test(text) || vietnamese.test(text) || chinese.test(text) ? text : ''
}

export function dayRoute(day: TripDay, places: TripPlace[], maxWaypoints: number) {
  const stops = orderedStops(day)
  const pins = dayMapPoints({ ...day, stops }, places)
  const addresses = stops.map((stop,index) => {
    const place = places.find(item => item.id === stop.placeId)
    const address = stopAddress(place?.address ?? '') || stopAddress(stop.location)
    const pin = pins[index].pin
    return address || (pin ? `${pin.lat},${pin.lng}` : '')
  })
  const missing = addresses.filter(address => !address).length
  const valid = addresses.filter(Boolean)
  if (valid.length < 2) return { url:'', missing, omitted:0, tooLong:false }
  const origin=valid[0], destination=valid[valid.length-1]
  const middle=valid.slice(1,-1).slice(0,maxWaypoints)
  const build=()=> {
    const params=new URLSearchParams({ api:'1',origin,destination })
    if (middle.length) params.set('waypoints',middle.join('|'))
    return `https://www.google.com/maps/dir/?${params.toString()}`
  }
  let url=build()
  while (url.length>2048 && middle.length) { middle.pop();url=build() }
  const omitted=valid.length-2-middle.length
  if (url.length>2048) return { url:'', missing, omitted, tooLong:true }
  return { url, missing, omitted, tooLong:false }
}

import { orderedStops, placeLocation, tripDate, type Trip } from './tripModels'

export function itineraryText(trip: Trip, dayId?: string) {
  return [trip.title, trip.destination, ...trip.days.map((day, index) => {
    const date = tripDate(trip.startDate, index)
    return [
      [`Day ${index + 1}`, date, day.title].filter(Boolean).join(' · '),
      ...orderedStops(day).map(stop => {
        const { address, mapUrl } = placeLocation(stop, trip.places.find(place => place.id === stop.placeId))
        return [stop.time, stop.title, address, stop.note, mapUrl].filter(Boolean).join(' · ')
      }),
      ...(day.lodging ? [`住宿：${day.lodging}`] : []),
      ...(day.notes ? [`備註：${day.notes}`] : []),
    ].join('\n')
  }).filter((_,index) => dayId === undefined || trip.days[index].id === dayId)].filter(Boolean).join('\n\n') + '\n'
}

export function dayExportText(trip: Trip, dayId: string) {
  if (!trip.days.some(day => day.id === dayId)) throw new Error('DAY_NOT_FOUND')
  return itineraryText(trip, dayId)
}

export function downloadTrip(trip: Trip) {
  const blob = new Blob(['\uFEFF', itineraryText(trip)], { type: 'text/plain;charset=utf-8' })
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = trip.title.replace(/[<>:"/\\|?*]/g, '_') + '.txt'
  link.click()
  window.setTimeout(() => URL.revokeObjectURL(url), 1000)
}

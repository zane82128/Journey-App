import { mapsLink, orderedStops, placeLocation, tripDate, type Trip, type TripDay, type TripStop } from './tripModels'

const heading = '【旅程文字匯出 1】'
const field = (label: string, value: string) => `${label}：${JSON.stringify(value)}`

export function itineraryText(trip: Trip, dayId?: string) {
  const days = trip.days.flatMap((day, index) => {
    if (dayId !== undefined && day.id !== dayId) return []
    return [[
      `Day ${index + 1}${tripDate(trip.startDate, index) ? ` · ${tripDate(trip.startDate, index)}` : ''}`,
      field('標題', day.title), field('排序', day.stopOrder === 'manual' ? '手動' : '時間'),
      field('住宿', day.lodging), field('當日備註', day.notes),
      ...orderedStops(day).flatMap(stop => {
        const { address, mapUrl } = placeLocation(stop, trip.places.find(place => place.id === stop.placeId))
        return ['【項目】', field('時間', stop.time), field('名稱', stop.title), field('地點', address), field('項目備註', stop.note), field('Maps', mapUrl)]
      }),
      '【本日結束】',
    ].join('\n')]
  })
  return [heading, field('旅程', trip.title), field('目的地', trip.destination), ...days].join('\n') + '\n'
}

export function dayExportText(trip: Trip, dayId: string) {
  if (!trip.days.some(day => day.id === dayId)) throw new Error('DAY_NOT_FOUND')
  return itineraryText(trip, dayId)
}

// Only this visibly labelled format is parsed locally. Older prose is ambiguous.
export function parseExportedDay(text: string): TripDay | null {
  const lines = text.replace(/\r\n/g, '\n').split('\n')
  if (lines[0] !== heading) return null
  if (text.length > 300000) throw new Error('INVALID_DAY_EXPORT')
  let index = 1
  function read(label: string, max: number) {
    const prefix = label + '：', line = lines[index++]
    if (!line?.startsWith(prefix)) throw new Error('INVALID_DAY_EXPORT')
    let value: unknown
    try { value = JSON.parse(line.slice(prefix.length)) } catch { throw new Error('INVALID_DAY_EXPORT') }
    if (typeof value !== 'string' || value.length > max) throw new Error('INVALID_DAY_EXPORT')
    return value
  }
  read('旅程', 300000); read('目的地', 300000)
  if (!/^Day [1-9]\d?(?: · \d{4}-\d{2}-\d{2})?$/.test(lines[index++] || '')) throw new Error('INVALID_DAY_EXPORT')
  const title = read('標題', 300000), order = read('排序', 2), lodging = read('住宿', 300000), notes = read('當日備註', 300000)
  if (order !== '手動' && order !== '時間') throw new Error('INVALID_DAY_EXPORT')
  const stops: TripStop[] = []
  while (lines[index] === '【項目】') {
    index++
    const time = read('時間', 300000), name = read('名稱', 300000), location = read('地點', 300000), note = read('項目備註', 300000), mapUrl = read('Maps', 2048)
    if (mapUrl && !mapsLink(mapUrl)) throw new Error('INVALID_DAY_EXPORT')
    stops.push({ id:crypto.randomUUID(), time, title:name, location, note, ...(mapUrl ? { mapUrl } : {}) })
    if (stops.length > 40) throw new Error('INVALID_DAY_EXPORT')
  }
  if (lines[index++] !== '【本日結束】' || lines.slice(index).some(line => line !== '')) throw new Error('INVALID_DAY_EXPORT')
  return { id:crypto.randomUUID(), title, lodging, notes, stops, stopOrder:order === '手動' ? 'manual' : 'time' }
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

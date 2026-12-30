import type { Trip } from './tripModels'
import { dayExportText } from './tripExport'

const receiptType = 'web application/x-journey-day-receipt'
const receipts = new Map<string, { tripId: string; revision: number; dayId: string; text: string; day: string; places: string }>()
const normalize = (text: string) => text.replace(/\r\n/g, '\n')

export type DayProvenance = { receipt: string; text: string; sourceIds: Record<string, string> }

export async function copyDay(trip: Trip, dayId: string, text: string) {
  const day = trip.days.find(item => item.id === dayId)
  if (!day) throw new Error('DAY_NOT_FOUND')
  const receipt = crypto.randomUUID()
  if (navigator.clipboard?.write && typeof ClipboardItem !== 'undefined') {
    try {
      await navigator.clipboard.write([new ClipboardItem({
        'text/plain': new Blob([text], { type: 'text/plain' }),
        [receiptType]: new Blob([receipt], { type: 'application/x-journey-day-receipt' }),
      })])
      receipts.set(receipt, { tripId: trip.id, revision: trip.revision, dayId, text, day: JSON.stringify(day), places: JSON.stringify(trip.places) })
      return
    } catch { /* Older browsers can still copy the visible text. */ }
  }
  await navigator.clipboard.writeText(text)
}

export async function pasteDay() {
  if (navigator.clipboard?.read) {
    const items = await navigator.clipboard.read()
    const item = items.find(value => value.types.includes('text/plain'))
    if (item) return {
      text: await (await item.getType('text/plain')).text(),
      receipt: item.types.includes(receiptType) ? await (await item.getType(receiptType)).text() : '',
    }
  }
  return { text: await navigator.clipboard.readText(), receipt: '' }
}

export function verifiedDay(receipt: string, trip: Trip, text: string) {
  const saved = receipts.get(receipt)
  const day = saved && trip.days.find(item => item.id === saved.dayId)
  if (!saved || !day || saved.tripId !== trip.id || saved.revision !== trip.revision ||
    normalize(saved.text) !== normalize(text) || normalize(dayExportText(trip, day.id)) !== normalize(text) ||
    saved.day !== JSON.stringify(day) || saved.places !== JSON.stringify(trip.places)) return null
  return day
}

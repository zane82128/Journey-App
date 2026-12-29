const point = /^([01]\d|2[0-3]):([0-5]\d)$/
const canonical = /^([01]\d|2[0-3]):([0-5]\d)(?:–([01]\d|2[0-3]):([0-5]\d))?$/
const range = /^([01]\d|2[0-3]):([0-5]\d)(?:\s*[-–—~～]\s*([01]\d|2[0-3]):([0-5]\d))?$/
export function validReservationTimes(times) {
  if (!Array.isArray(times) || times.length > 100 || new Set(times).size !== times.length) return false
  return times.every(time => {
    if (typeof time !== 'string') return false
    const match = canonical.exec(time)
    if (!match) return false
    const from = Number(match[1]) * 60 + Number(match[2])
    const to = match[3] ? Number(match[3]) * 60 + Number(match[4]) : from + 60
    return to > from
  })
}
export function validOptimizedSlots(slots, input) {
  if (!Array.isArray(slots) || slots.length !== input.places.length
    || new Set(slots.map(slot => slot?.index)).size !== slots.length) return false
  const intervals = input.days.map(day => day.times.flatMap(time => {
    const normalized = time.trim().replace(/(^|[-–—~～]\s*)(\d):/g, (_, prefix, hour) => prefix + '0' + hour + ':')
    const match = range.exec(normalized)
    if (!match) return []
    const start = Number(match[1]) * 60 + Number(match[2])
    const end = match[3] ? Number(match[3]) * 60 + Number(match[4]) : start + 60
    return [[start, end]]
  }))
  for (const slot of slots) {
    if (!Number.isInteger(slot?.index) || slot.index < 0 || slot.index >= input.places.length
      || !Number.isInteger(slot.day) || slot.day < 0 || slot.day >= input.days.length || typeof slot.time !== 'string') return false
    const match = point.exec(slot.time)
    if (!match) return false
    const start = Number(match[1]) * 60 + Number(match[2]), end = start + 60
    if (end > 1440 || intervals[slot.day].some(([from, to]) => to <= from || (start < to && end > from))) return false
    intervals[slot.day].push([start, end])
  }
  return true
}

import { mapsLink, parseStopTime, type TripStop } from '../trips/trips'
import { isStopCategory } from '../../shared/stopCategories'

export interface SourceLink { url: string; stopId: string; excluded: boolean }
const urls = /https?:\/\/[^\s<>"']+/giu
const normalize = (value: string) => value.normalize('NFKC').toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, '')
const contextKey = (value: string) => normalize(value.replace(/^\s*(?:(?:[-*•]|\d+[.)、])\s*)?(?:(?:[01]?\d|2[0-3])[:：][0-5]\d(?:\s*[-–—~～]\s*(?:[01]?\d|2[0-3])[:：][0-5]\d)?|上午|中午|下午|傍晚|晚上)?\s*/u, ''))

export function prepareDayImport(text: string, stops: TripStop[]) {
  const lines = text.split(/\r?\n/)
  const sources: { url: string; context: string }[] = []
  lines.forEach((line, index) => {
    for (const match of line.matchAll(urls)) {
      let url = match[0]
      if (!mapsLink(url)) url = url.replace(/[),，。；;]+$/u, '')
      if (!mapsLink(url)) {
        try {
          const candidate = new URL(url)
          if (/^maps\.google\./i.test(candidate.hostname) || (/(^|\.)google\./i.test(candidate.hostname) && /^\/maps(?:\/|$)/i.test(candidate.pathname)) || (candidate.hostname === 'goo.gl' && /^\/maps\//i.test(candidate.pathname))) throw new Error('UNSUPPORTED_MAP_LINK')
        } catch (error) { if (error instanceof Error && error.message === 'UNSUPPORTED_MAP_LINK') throw error }
        continue
      }
      const own = line.replace(urls, '').trim()
      let previous = index - 1
      while (previous >= 0 && lines[previous].trim() && !lines[previous].replace(urls, '').trim()) previous--
      sources.push({ url, context: own || lines[previous] || '' })
    }
  })
  // Maps links are attached only through the explicitly reviewed source assignments.
  const clean = (value: string) => value.replace(urls, url => !mapsLink(url) && text.includes(url) ? url : '').trim()
  const result = stops.map(stop => ({ id: stop.id, title: clean(stop.title), time: clean(stop.time),
    location: clean(stop.location), note: clean(stop.note), ...(isStopCategory(stop.category) ? { category: stop.category } : {}) }))
  const used = new Set<string>()
  const contexts = sources.map(source => contextKey(source.context))
  const links: SourceLink[] = sources.map(({ url, context }) => {
    const line = contextKey(context)
    const candidates = result.filter(stop => {
      const name = normalize(stop.title)
      return name.length >= 3 && line === name
    })
    const stopId = line && contexts.filter(item => item === line).length === 1 && candidates.length === 1 && !used.has(candidates[0].id) ? candidates[0].id : ''
    if (stopId) used.add(stopId)
    return { url, stopId, excluded: false }
  })
  return { stops: result, links }
}

export function validImportTime(value: string) {
  if (!value.trim() || ['上午','中午','下午','傍晚','晚上'].includes(value.trim())) return true
  const time = parseStopTime(value)
  return !!time && (!time.end || time.end >= time.start)
}

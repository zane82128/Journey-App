// Parse public map links only. Redirects are never followed automatically.
function allowed(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    if (url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9]{5,40}\/?$/.test(url.pathname)) return url
    if (url.hostname === 'goo.gl' && /^\/maps\/[A-Za-z0-9]{5,40}\/?$/.test(url.pathname)) return url
    if (url.hostname === 'www.google.com' && /^\/maps(?:\/|$)/.test(url.pathname)) return url
  } catch { /* invalid URL */ }
  return null
}
export async function parseMapLinks(links) {
  if (!Array.isArray(links) || !links.length || links.length > 10 || links.some(link => typeof link !== 'string' || link.length > 2048)) return null
  return Promise.all(links.map(async link => {
    const original = link
    let url = allowed(link)
    if (!url) return { link: original, status: 'invalid', title: '', address: '' }
    if (url.hostname === 'maps.app.goo.gl' || url.hostname === 'goo.gl') {
      try {
        const seen = new Set()
        const signal = AbortSignal.timeout(5000)
        let terminal = false
        for (let hop = 0; hop < 5; hop++) {
          if (seen.has(url.href)) throw Error('loop')
          seen.add(url.href)
          const response = await fetch(url, { method:'HEAD', redirect:'manual', signal })
          if (response.status >= 300 && response.status < 400) {
            const location = response.headers.get('location')
            const resolved = location && allowed(new URL(location, url).href)
            if (!resolved) throw Error('unsafe redirect')
            url = resolved
            continue
          }
          if (response.status >= 200 && response.status < 300 && url.hostname === 'www.google.com') {terminal=true;break}
          throw Error('unresolved')
        }
        if (!terminal) throw Error('too many redirects')
      } catch { return { link: original, status: 'unresolved', title: '', address: '' } }
    }
    try {
      const place = /^\/maps\/place\/([^/]+)/.exec(url.pathname)
      const data = place ? (url.pathname.slice(place[0].length).split('/').find(segment => segment.startsWith('data=')) || '') : ''
      const explicit = data.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/)
      const fallback = url.pathname.match(/(?:^|\/)@(-?\d+(?:\.\d+)?),(-?\d+(?:\.\d+)?)(?=,|\/|$)/)
      const match = explicit || fallback
      const lat = Number(match?.[1]), lng = Number(match?.[2])
      const pin = match && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null
      if (place) {
        const label = decodeURIComponent(place[1].replaceAll('+', ' ')).trim()
        const [name, ...address] = label.split(',')
        const title = name.trim().slice(0, 120)
        if (!title) return { link: original, status: 'unresolved', title: '', address: '' }
        return { link: original, status: 'place', title, address: address.join(',').trim().slice(0, 160), pin }
      }
      const pathQuery = /^\/maps\/search\/([^/]+)/.exec(url.pathname)?.[1] || ''
      const query = url.pathname.startsWith('/maps/search') ? (url.searchParams.get('query') || url.searchParams.get('q') || decodeURIComponent(pathQuery.replaceAll('+', ' '))) : ''
      return { link: original, status: query.trim() ? 'search' : 'unresolved', title: query.trim().slice(0, 120), address: '', ...(pin ? { pin } : {}) }
    } catch { return { link: original, status: 'unresolved', title: '', address: '' } }
  }))
}

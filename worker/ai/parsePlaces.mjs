// Parse public map links only. Redirects are never followed automatically.
function allowed(raw) {
  if (typeof raw !== 'string' || raw.length > 2048) return null
  try {
    const url = new URL(raw)
    if (url.protocol !== 'https:' || url.username || url.password || url.port) return null
    if (url.hostname === 'maps.app.goo.gl' && /^\/[A-Za-z0-9]{5,40}\/?$/.test(url.pathname)) return url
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
    if (url.hostname === 'maps.app.goo.gl') {
      try {
        const response = await fetch(url, { method: 'HEAD', redirect: 'manual', signal: AbortSignal.timeout(5000) })
        const location = response.headers.get('location')
        const resolved = location && allowed(new URL(location, url).href)
        if (response.status < 300 || response.status >= 400 || !resolved || resolved.hostname !== 'www.google.com') throw Error('unresolved')
        url = resolved
      } catch { return { link: original, status: 'unresolved', title: '', address: '' } }
    }
    try {
      const place = /^\/maps\/place\/([^/]+)/.exec(url.pathname)
      if (place) {
        const label = decodeURIComponent(place[1].replaceAll('+', ' ')).trim()
        const [name, ...address] = label.split(',')
        const title = name.trim().slice(0, 120)
        if (!title) return { link: original, status: 'unresolved', title: '', address: '' }
        const data = url.pathname.slice(place[0].length).split('/').find(segment => segment.startsWith('data=')) || ''
        const match = data.match(/!3d(-?\d+(?:\.\d+)?)!4d(-?\d+(?:\.\d+)?)/)
        const lat = Number(match?.[1]), lng = Number(match?.[2])
        const pin = match && Math.abs(lat) <= 90 && Math.abs(lng) <= 180 ? [lat, lng] : null
        return { link: original, status: 'place', title, address: address.join(',').trim().slice(0, 160), pin }
      }
      const pathQuery = /^\/maps\/search\/([^/]+)/.exec(url.pathname)?.[1] || ''
      const query = url.pathname.startsWith('/maps/search') ? (url.searchParams.get('query') || url.searchParams.get('q') || decodeURIComponent(pathQuery.replaceAll('+', ' '))) : ''
      return { link: original, status: query.trim() ? 'search' : 'unresolved', title: query.trim().slice(0, 120), address: '' }
    } catch { return { link: original, status: 'unresolved', title: '', address: '' } }
  }))
}

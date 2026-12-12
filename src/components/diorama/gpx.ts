export interface GpxPoint {
  lat: number
  lon: number
  ele: number | null
  time: number | null // epoch ms
}

export interface GpxWaypoint extends GpxPoint {
  name: string
  desc?: string
  type?: string
}

export interface GpxData {
  name: string
  points: GpxPoint[]
  waypoints: GpxWaypoint[]
}

const num = (el: Element, tag: string): number | null => {
  const t = el.getElementsByTagNameNS('*', tag)[0]?.textContent
  const v = t == null ? NaN : parseFloat(t)
  return Number.isFinite(v) ? v : null
}
const txt = (el: Element, tag: string) =>
  el.getElementsByTagNameNS('*', tag)[0]?.textContent?.trim() || undefined

function point(el: Element): GpxPoint {
  const t = txt(el, 'time')
  const ms = t ? Date.parse(t) : NaN
  return {
    lat: parseFloat(el.getAttribute('lat') ?? 'NaN'),
    lon: parseFloat(el.getAttribute('lon') ?? 'NaN'),
    ele: num(el, 'ele'),
    time: Number.isFinite(ms) ? ms : null,
  }
}

/** Parse GPX 1.0/1.1 text. Uses <trkpt>, falling back to <rtept>. */
export function parseGpx(xml: string): GpxData {
  const doc = new DOMParser().parseFromString(xml, 'application/xml')
  if (doc.getElementsByTagName('parsererror').length) throw new Error('Invalid GPX')
  let pts = Array.from(doc.getElementsByTagNameNS('*', 'trkpt'))
  if (!pts.length) pts = Array.from(doc.getElementsByTagNameNS('*', 'rtept'))
  const points = pts.map(point).filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
  if (points.length < 2) throw new Error('GPX has fewer than 2 track points')

  const waypoints = Array.from(doc.getElementsByTagNameNS('*', 'wpt')).map((w) => ({
    ...point(w),
    name: txt(w, 'name') ?? 'Waypoint',
    desc: txt(w, 'desc') ?? txt(w, 'cmt'),
    type: txt(w, 'type') ?? txt(w, 'sym'),
  }))

  const trk = doc.getElementsByTagNameNS('*', 'trk')[0]
  const name = (trk && txt(trk, 'name')) || txt(doc.documentElement, 'name') || 'Track'
  return { name, points, waypoints }
}

export function haversine(a: GpxPoint, b: GpxPoint): number {
  const R = 6371008.8
  const toR = Math.PI / 180
  const dLat = (b.lat - a.lat) * toR
  const dLon = (b.lon - a.lon) * toR
  const s = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * toR) * Math.cos(b.lat * toR) * Math.sin(dLon / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(s))
}

/** Tobler's hiking function: walking speed (m/s) for a slope dh/dx. */
export function toblerSpeed(slope: number): number {
  return (6 * Math.exp(-3.5 * Math.abs(slope + 0.05)) * 1000) / 3600
}

/** "00:30" | "0030" | "1:05:00" | 1800 -> seconds */
export function parseElapsed(v: string | number): number {
  if (typeof v === 'number') return v
  const s = v.trim()
  if (/^\d{3,4}$/.test(s)) {
    const p = s.padStart(4, '0')
    return +p.slice(0, 2) * 3600 + +p.slice(2) * 60
  }
  const parts = s.split(':').map(Number)
  if (parts.some((n) => !Number.isFinite(n))) throw new Error(`Bad time "${v}"`)
  if (parts.length === 2) return parts[0] * 3600 + parts[1] * 60 // hh:mm
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2]
  return parts[0]
}

export function formatElapsed(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

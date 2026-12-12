import type { LngLat } from '../data/types'

export function haversineKm([lng1, lat1]: LngLat, [lng2, lat2]: LngLat): number {
  const toRad = (d: number) => (d * Math.PI) / 180
  const dLat = toRad(lat2 - lat1)
  const dLng = toRad(lng2 - lng1)
  const a = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) ** 2
  return 6371 * 2 * Math.asin(Math.sqrt(a))
}

export function pathLengthKm(path: LngLat[]): number {
  let km = 0
  for (let i = 1; i < path.length; i++) km += haversineKm(path[i - 1], path[i])
  return km
}

/** Cumulative km at each vertex of a path. */
export function cumulativeKm(path: LngLat[]): number[] {
  const out = [0]
  for (let i = 1; i < path.length; i++) out.push(out[i - 1] + haversineKm(path[i - 1], path[i]))
  return out
}

/**
 * Closest point on a path to `p`: the point itself, km along the path, and how far
 * `p` is from it. Projects onto segments, so it works on sparse paths too.
 */
export function snapToPath(path: LngLat[], p: LngLat, cum = cumulativeKm(path)) {
  // local equirectangular metres around p
  const k = Math.cos((p[1] * Math.PI) / 180)
  const xy = ([lng, lat]: LngLat) => [lng * k * 111.32, lat * 110.57] as const
  const [px, py] = xy(p)
  let best = { coord: path[0], km: 0, offKm: Infinity }
  for (let i = 1; i < path.length; i++) {
    const [ax, ay] = xy(path[i - 1])
    const [bx, by] = xy(path[i])
    const dx = bx - ax
    const dy = by - ay
    const len2 = dx * dx + dy * dy
    const t = len2 > 0 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2)) : 0
    const off = Math.hypot(ax + t * dx - px, ay + t * dy - py)
    if (off < best.offKm) {
      const [a, b] = [path[i - 1], path[i]]
      best = {
        coord: [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t],
        km: cum[i - 1] + (cum[i] - cum[i - 1]) * t,
        offKm: off,
      }
    }
  }
  return best
}

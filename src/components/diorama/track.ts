import { formatElapsed, haversine, parseElapsed, toblerSpeed, type GpxData } from './gpx'
import { makeXZ } from './geo'
import { sceneYToElevation, type HeightSampler } from './terrain'
import type { MountainMeta, Track, TrackEvent, TrackEventInput, Vec3 } from './types'

/** Lift above the surface (scene metres) so the line doesn't z-fight. */
const LIFT = 12

/**
 * Turn parsed GPX + optional extra events into a draped, timed track.
 * - Positions are draped on the terrain (heights.bin), so the line hugs the
 *   model even when GPS elevation is noisy.
 * - Without GPX timestamps, timing is estimated with Tobler's hiking function.
 */
export function buildTrack(
  meta: MountainMeta,
  sample: HeightSampler,
  gpx: GpxData,
  extraEvents: TrackEventInput[] = [],
): Track {
  const xz = makeXZ(meta)
  const pts = gpx.points
  const n = pts.length

  const positions: Vec3[] = new Array(n)
  const elevation = new Array<number>(n)
  const distance = new Array<number>(n).fill(0)
  const ascent = new Array<number>(n).fill(0)

  for (let i = 0; i < n; i++) {
    const [x, z] = xz(pts[i].lon, pts[i].lat)
    const y = sample(x, z)
    positions[i] = [x, y + LIFT, z]
    elevation[i] = pts[i].ele ?? sceneYToElevation(meta, y)
    if (i > 0) distance[i] = distance[i - 1] + haversine(pts[i - 1], pts[i])
  }

  // cumulative ascent with 3 m hysteresis to ignore GPS jitter
  let ref = elevation[0]
  let acc = 0
  for (let i = 1; i < n; i++) {
    const d = elevation[i] - ref
    if (d > 3) {
      acc += d
      ref = elevation[i]
    } else if (d < -3) ref = elevation[i]
    ascent[i] = acc
  }

  const hasRealTime = pts.every((p) => p.time != null) && pts[n - 1].time! > pts[0].time!
  const elapsed = new Array<number>(n).fill(0)
  const clock: (number | null)[] = pts.map((p) => (hasRealTime ? p.time : null))
  for (let i = 1; i < n; i++) {
    if (hasRealTime) {
      elapsed[i] = Math.max(elapsed[i - 1], (pts[i].time! - pts[0].time!) / 1000)
    } else {
      const dx = distance[i] - distance[i - 1]
      const slope = dx > 0 ? (elevation[i] - elevation[i - 1]) / dx : 0
      elapsed[i] = elapsed[i - 1] + dx / toblerSpeed(slope)
    }
  }
  const duration = elapsed[n - 1]

  const nearestIndex = (lon: number, lat: number) => {
    let best = 0
    let bd = Infinity
    for (let i = 0; i < n; i++) {
      const d = (pts[i].lon - lon) ** 2 + (pts[i].lat - lat) ** 2
      if (d < bd) {
        bd = d
        best = i
      }
    }
    return best
  }

  const inputs: TrackEventInput[] = [
    ...gpx.waypoints.map((w) => ({
      title: w.name,
      description: w.desc,
      kind: (w.type ?? 'viewpoint').toLowerCase(),
      ...(w.time != null && hasRealTime
        ? { time: new Date(w.time).toISOString() }
        : { lat: w.lat, lon: w.lon }),
    })),
    ...extraEvents,
  ]

  const events: TrackEvent[] = inputs.map((e, k) => {
    let index: number
    if (e.at != null) index = indexAtTime(elapsed, parseElapsed(e.at))
    else if (e.time && hasRealTime) index = indexAtTime(elapsed, (Date.parse(e.time) - pts[0].time!) / 1000)
    else if (e.lat != null && e.lon != null) index = nearestIndex(e.lon, e.lat)
    else throw new Error(`Event "${e.title}" needs at, time or lat/lon`)
    const atSec = e.at != null ? parseElapsed(e.at) : elapsed[index]
    return {
      ...e,
      id: e.id ?? `ev-${k}`,
      kind: e.kind ?? 'viewpoint',
      index,
      elapsed: atSec,
      distance: distance[index],
      elevation: elevation[index],
      ascent: ascent[index],
      clock: clock[0] != null ? clock[0]! + atSec * 1000 : null,
      position: positions[index],
    }
  })
  events.sort((a, b) => a.elapsed - b.elapsed)

  return {
    name: gpx.name,
    positions,
    elapsed,
    distance,
    elevation,
    ascent,
    clock,
    hasRealTime,
    duration,
    events,
  }
}

/** Largest i with elapsed[i] <= t (binary search). */
export function indexAtTime(elapsed: number[], t: number): number {
  let lo = 0
  let hi = elapsed.length - 1
  if (t <= elapsed[0]) return 0
  if (t >= elapsed[hi]) return hi
  while (lo < hi - 1) {
    const mid = (lo + hi) >> 1
    if (elapsed[mid] <= t) lo = mid
    else hi = mid
  }
  return lo
}

/** Interpolated state at time t. */
export function stateAt(track: Track, t: number) {
  const i = indexAtTime(track.elapsed, t)
  const j = Math.min(i + 1, track.elapsed.length - 1)
  const span = track.elapsed[j] - track.elapsed[i]
  const f = span > 0 ? (t - track.elapsed[i]) / span : 0
  const lerp = (a: number, b: number) => a + (b - a) * f
  const [ax, ay, az] = track.positions[i]
  const [bx, by, bz] = track.positions[j]
  return {
    index: i,
    position: [lerp(ax, bx), lerp(ay, by), lerp(az, bz)] as Vec3,
    distance: lerp(track.distance[i], track.distance[j]),
    elevation: lerp(track.elevation[i], track.elevation[j]),
    ascent: lerp(track.ascent[i], track.ascent[j]),
  }
}

/**
 * Events that land on (nearly) the same spot, e.g. "Start trek" and "Lunch" at the
 * jump-off, get a stack level so their markers and timeline dots don't overlap.
 */
export function stackLevels(track: Track, minGapSec = track.duration * 0.02): Map<string, number> {
  const levels = new Map<string, number>()
  let groupStart = -Infinity
  let level = 0
  for (const ev of track.events) {
    if (ev.elapsed - groupStart <= minGapSec) level++
    else {
      groupStart = ev.elapsed
      level = 0
    }
    levels.set(ev.id, level)
  }
  return levels
}

export const EVENT_COLORS: Record<string, string> = {
  start: '#22c55e',
  jumpoff: '#22c55e',
  trailhead: '#22c55e',
  meal: '#fbbf24',
  registration: '#f59e0b',
  rest: '#a78bfa',
  water: '#38bdf8',
  camp: '#fb923c',
  viewpoint: '#f472b6',
  photo: '#f472b6',
  summit: '#f8fafc',
  hazard: '#ef4444',
  finish: '#22c55e',
}
export const eventColor = (kind: string) => EVENT_COLORS[kind] ?? '#e879f9'

export { formatElapsed }

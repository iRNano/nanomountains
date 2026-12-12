// Turns the app's own data (trails, POIs, plans, imported GPX) into what the
// 3D diorama timeline understands. Imports only the tiny GPX helpers so the
// main bundle doesn't pull in three.js.
import { haversine, type GpxData, type GpxPoint } from '../components/diorama/gpx'
import type { TrackEventInput } from '../components/diorama/types'
import type { ClimbPlan, Poi, Trail } from '../data/types'
import { snapToPath } from './geo'

/** Trail lines are simplified; densify so the line hugs the terrain. */
const STEP_M = 25

function densify(points: GpxPoint[]): GpxPoint[] {
  if (points.length < 2) return points
  const out: GpxPoint[] = [points[0]]
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const n = Math.max(1, Math.ceil(haversine(a, b) / STEP_M))
    for (let k = 1; k <= n; k++) {
      const f = k / n
      out.push({ lat: a.lat + (b.lat - a.lat) * f, lon: a.lon + (b.lon - a.lon) * f, ele: null, time: null })
    }
  }
  return out
}

export function trailToRoute(trail: Trail): GpxData {
  const points = trail.path.map(([lon, lat]) => ({ lat, lon, ele: null, time: null }))
  return { name: trail.name, points: densify(points), waypoints: [] }
}

/** The imported GPX if there is one, otherwise the trail line. */
export function routeFor(trail: Trail, imported?: GpxData): GpxData {
  return imported ?? trailToRoute(trail)
}

export const poiEventId = (poiId: string) => `poi-${poiId}`

/** Further than this from the trail line, a POI isn't drawn on the 3D track (it would snap to the wrong spot). */
const ON_TRAIL_KM = 0.3

export const isOnTrail = (trail: Trail, p: Poi) => snapToPath(trail.path, p.coord).offKm <= ON_TRAIL_KM

export function poiEvents(trail: Trail, pins: Poi[] = []): TrackEventInput[] {
  return [...trail.pois.filter((p) => p.km != null), ...pins.filter((p) => isOnTrail(trail, p))].map((p) => ({
    id: poiEventId(p.id),
    title: p.name,
    kind: p.kind,
    description: p.note,
    lon: p.coord[0],
    lat: p.coord[1],
    data: { poiId: p.id },
  }))
}

/** Itinerary stops and meals pinned to on-trail POIs become events labelled "D1 10:00". */
export function planEvents(plan: ClimbPlan, trail: Trail, pois: Poi[]): TrackEventInput[] {
  const onTrail = new Map(pois.filter((p) => isOnTrail(trail, p)).map((p) => [p.id, p]))
  const poi = (id?: string) => (id ? onTrail.get(id) : undefined)
  const out: TrackEventInput[] = []
  for (const item of plan.itinerary) {
    const p = poi(item.poiId)
    if (!p) continue
    out.push({
      id: `it-${item.id}`,
      title: item.activity || p.name,
      subtitle: `D${item.day} ${item.time}`,
      kind: p.kind,
      description: [p.name !== item.activity ? p.name : '', p.note].filter(Boolean).join(' · ') || undefined,
      lon: p.coord[0],
      lat: p.coord[1],
      data: { poiId: p.id, itineraryId: item.id },
    })
  }
  for (const meal of plan.meals) {
    const p = poi(meal.poiId)
    if (!p) continue
    const cook = plan.crew.find((c) => c.id === meal.cookId)?.name
    out.push({
      id: `meal-${meal.id}`,
      title: `${meal.slot}: ${meal.menu || 'TBD'}`,
      subtitle: `D${meal.day}`,
      kind: 'meal',
      description: [`At ${p.name}`, cook && `Cook: ${cook}`].filter(Boolean).join(' · '),
      lon: p.coord[0],
      lat: p.coord[1],
      data: { poiId: p.id, mealId: meal.id },
    })
  }
  return out
}

/* ---------------------------------------------------------- imported GPX */

const key = (mountainId: string, trailId: string) => `nanomountains.gpx.${mountainId}.${trailId}`

export function loadImportedGpx(mountainId: string, trailId: string): GpxData | undefined {
  try {
    const raw = localStorage.getItem(key(mountainId, trailId))
    return raw ? (JSON.parse(raw) as GpxData) : undefined
  } catch {
    return undefined
  }
}

export function saveImportedGpx(mountainId: string, trailId: string, data: GpxData | undefined) {
  try {
    if (data) localStorage.setItem(key(mountainId, trailId), JSON.stringify(data))
    else localStorage.removeItem(key(mountainId, trailId))
  } catch {
    // storage full or unavailable; the import still works for this session
  }
}

/** Trail with its line replaced by the imported track, for the 2D/3D map. */
export function trailWithImport(trail: Trail, imported?: GpxData): Trail {
  if (!imported) return trail
  return { ...trail, path: imported.points.map((p) => [p.lon, p.lat]) }
}

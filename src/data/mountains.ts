import batulaoData from './generated/batulao.json'
import pulagData from './generated/pulag.json'
import { pulagItineraries } from './itineraries/pulag'
import type { ItineraryPreset, LngLat, Mountain, Poi, Trail, TrailPoi } from './types'
import { cumulativeKm, snapToPath } from '../lib/geo'

// Trails and POIs are generated from OpenStreetMap by pipeline/osm_trails.py
// (© OpenStreetMap contributors, ODbL; ids in mountains/<id>/trails.json). Elevations other
// than the summits come from Copernicus GLO-30. Not yet reviewed: check against a club GPX
// track before relying on them on a real climb.

interface Generated {
  pois: Poi[]
  trails: {
    id: string
    name: string
    duration: string
    summary?: string
    path: number[][]
    poiIds: string[]
    beforeIds: string[]
    sources: string[]
  }[]
}

function trailsFrom(data: Generated, itineraries: Record<string, ItineraryPreset[]> = {}): Trail[] {
  const byId = new Map(data.pois.map((p) => [p.id, p]))
  return data.trails.map((t) => {
    const path = t.path as LngLat[]
    const cum = cumulativeKm(path)
    const on: TrailPoi[] = t.poiIds.map((id) => {
      const p = byId.get(id)!
      return { ...p, km: Math.round(snapToPath(path, p.coord, cum).km * 10) / 10 }
    })
    const before: TrailPoi[] = t.beforeIds.map((id) => ({ ...byId.get(id)! }))
    return {
      id: t.id,
      name: t.name,
      duration: t.duration,
      summary: t.summary,
      path,
      pois: [...before, ...on],
      itineraries: itineraries[t.id] ?? [],
      sources: t.sources,
    }
  })
}

// JSON imports type coords as number[]; the generator always writes [lon, lat] pairs.
const pulag = pulagData as unknown as Generated
const batulao = batulaoData as unknown as Generated

export const mountains: Mountain[] = [
  {
    id: 'pulag',
    name: 'Mt. Pulag',
    province: 'Benguet',
    elevation: 2926,
    difficulty: 3,
    summary:
      'Highest peak in Luzon, known for its sea of clouds and grassland summit. ' +
      'Climbs require DENR registration and an orientation at the visitor center.',
    center: [120.8946, 16.59],
    zoom: 12.4,
    pitch: 62,
    bearing: -20,
    approximate: true,
    pois: pulag.pois,
    trails: trailsFrom(pulag, pulagItineraries),
  },
  {
    id: 'batulao',
    name: 'Mt. Batulao',
    province: 'Batangas',
    elevation: 811,
    difficulty: 4,
    summary:
      'Popular dayhike south of Manila with rolling ridges and a rocky summit. ' +
      'Good for training climbs and BMC practice hikes.',
    center: [120.8121, 14.0477],
    zoom: 14,
    pitch: 60,
    bearing: 30,
    approximate: true,
    pois: batulao.pois,
    trails: trailsFrom(batulao),
  },
]

export function getMountain(id: string | undefined): Mountain | undefined {
  return mountains.find((m) => m.id === id)
}

export function getTrail(mountain: Mountain, trailId: string | undefined): Trail {
  return mountain.trails.find((t) => t.id === trailId) ?? mountain.trails[0]
}

export type Vec3 = [number, number, number]

export interface MountainPoint {
  id: string
  type: 'summit' | 'jumpoff' | 'registration' | 'campsite' | string
  label: string
  lon: number
  lat: number
  position: Vec3
}

export interface MountainMeta {
  slug: string
  name: string
  units: 'metres'
  crs: string // e.g. "EPSG:32651"
  origin: { easting: number; northing: number }
  elevation: { min: number; max: number; base_offset: number }
  vertical_exaggeration: number
  cell_size_m: number
  grid: { rows: number; cols: number }
  size_m: { width: number; depth: number }
  aor: { area_km2: number; outline: Vec3[] }
  points: MountainPoint[]
  files: { terrain: string; aor: string; heights?: string }
}

/* ------------------------------------------------------------------ track */

export type EventKind =
  | 'start'
  | 'jumpoff'
  | 'trailhead'
  | 'rest'
  | 'water'
  | 'camp'
  | 'viewpoint'
  | 'photo'
  | 'summit'
  | 'hazard'
  | 'registration'
  | 'meal'
  | 'finish'
  | string

/**
 * Something that happens along the track. Anchor it with ONE of:
 *  - `at`:   elapsed time since start, "00:30", "0030", "1:05:00" or seconds
 *  - `time`: ISO timestamp (needs a GPX with <time>)
 *  - `lat`/`lon`: snapped to the nearest track point
 */
export interface TrackEventInput {
  id?: string
  title: string
  /** short label shown on the marker and card, e.g. "D1 10:00" */
  subtitle?: string
  description?: string
  kind?: EventKind
  at?: string | number
  time?: string
  lat?: number
  lon?: number
  imageUrl?: string
  /** anything extra your app wants back in callbacks */
  data?: Record<string, unknown>
}

export interface TrackEvent extends TrackEventInput {
  id: string
  kind: EventKind
  /** index of the track point it snapped to */
  index: number
  /** seconds since start */
  elapsed: number
  /** metres along the track */
  distance: number
  /** metres above sea level */
  elevation: number
  /** metres climbed since start */
  ascent: number
  /** epoch ms if the GPX has real timestamps */
  clock: number | null
  position: Vec3
}

export interface Track {
  name: string
  positions: Vec3[]
  elapsed: number[] // seconds
  distance: number[] // metres
  elevation: number[] // metres a.s.l.
  ascent: number[] // metres, cumulative
  clock: (number | null)[] // epoch ms or null
  hasRealTime: boolean
  duration: number
  events: TrackEvent[]
}

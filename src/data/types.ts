export type LngLat = [number, number]

export type PoiKind =
  | 'jumpoff'
  | 'registration'
  | 'trailhead'
  | 'camp'
  | 'water'
  | 'shelter'
  | 'village'
  | 'viewpoint'
  | 'junction'
  | 'summit'
  /** a spot the user dropped on the trail */
  | 'pin'

export interface Poi {
  id: string
  name: string
  kind: PoiKind
  coord: LngLat
  /** meters above sea level */
  elevation: number
  note?: string
  /** where the coordinate comes from (e.g. an OpenStreetMap URL) */
  source?: string
}

/** A POI as it sits on one trail. */
export interface TrailPoi extends Poi {
  /** km from the trail's start; undefined for stops before the trail (e.g. registration in town) */
  km?: number
}

/** A published, timed itinerary for one trail. */
export interface ItineraryPreset {
  id: string
  name: string
  /** group, club or site that published it */
  group: string
  author?: string
  url: string
  /** when it was published or last updated, as the source shows it */
  date: string
  note?: string
  items: Omit<ItineraryItem, 'id'>[]
}

export interface Trail {
  id: string
  name: string
  /** ordered from jump-off to summit (or to the exit, for a traverse) */
  path: LngLat[]
  /** stops along the trail in order, then stops before it (registration in town) */
  pois: TrailPoi[]
  /** typical hiking time, e.g. "4–6 hrs to summit" */
  duration: string
  summary?: string
  /** first is the default */
  itineraries: ItineraryPreset[]
  sources: string[]
}

export interface Mountain {
  id: string
  name: string
  province: string
  elevation: number
  /** PinoyMountaineer-style 1–9 scale */
  difficulty: number
  summary: string
  center: LngLat
  zoom: number
  pitch: number
  bearing: number
  trails: Trail[]
  /** every POI on the mountain, so traverse itineraries can point at either trail */
  pois: Poi[]
  /** true until a human has reviewed the trail and POI coordinates */
  approximate: boolean
}

export type CrewRole =
  | 'Team Leader'
  | 'Sweeper'
  | 'Navigator'
  | 'Medic'
  | 'Cook'
  | 'Member'

export interface CrewMember {
  id: string
  name: string
  role: CrewRole
}

export interface ItineraryItem {
  id: string
  day: number
  time: string
  activity: string
  /** where this happens on the mountain, if anywhere */
  poiId?: string
}

export interface GearItem {
  id: string
  name: string
  kind: 'group' | 'individual'
  /** crew member id responsible for group gear */
  assigneeId?: string
  packed: boolean
}

export interface Meal {
  id: string
  day: number
  slot: 'Breakfast' | 'Lunch' | 'Dinner' | 'Trail food'
  menu: string
  cookId?: string
  poiId?: string
}

/** 'starter' and 'custom' are built in; anything else is an ItineraryPreset id. */
export type ItinerarySource = string

export interface ClimbPlan {
  id: string
  title: string
  mountainId: string
  trailId: string
  date: string
  crew: CrewMember[]
  itinerary: ItineraryItem[]
  /** which itinerary the plan started from */
  itinerarySource?: ItinerarySource
  /** true once the user changed the itinerary after picking it */
  itineraryEdited?: boolean
  /** spots the user dropped on the trail; usable like POIs */
  pins?: Poi[]
  gear: GearItem[]
  meals: Meal[]
}

import { lazy, Suspense, useState } from 'react'
import MountainMap, { type MapStop } from './MountainMap'
import type { GpxData } from './diorama/gpx'
import type { TrackEvent, TrackEventInput } from './diorama/types'
import type { LngLat, Mountain, Poi, Trail } from '../data/types'

// three.js is ~600 KB, so the diorama loads only when someone opens it.
const MountainDiorama = lazy(() => import('./diorama/MountainDiorama'))

type Mode = 'map' | 'diorama'
const MODE_KEY = 'nanomountains.view'

interface Props {
  mountain: Mountain
  trail: Trail
  /** map markers; defaults to the trail's POIs */
  pois?: Poi[]
  selectedPoiId?: string
  onSelectPoi?: (poi: Poi) => void
  stops?: MapStop[]
  otherTrails?: Trail[]
  onSelectTrail?: (trailId: string) => void
  /** while true, clicking the map or the 3D track calls onPick */
  pickMode?: boolean
  /** toleranceKm: how far from the trail a click may land (the 3D view is coarser) */
  onPick?: (coord: LngLat, toleranceKm: number) => void
  /** diorama: route to animate (trail line or imported GPX) */
  route: GpxData
  /** diorama: events on the timeline */
  events: TrackEventInput[]
  /** diorama: which event to highlight (derived from selectedPoiId by the page) */
  selectedEventId?: string | null
  onEventClick?: (ev: TrackEvent) => void
  /** diorama: playback reached an event */
  onEvent?: (ev: TrackEvent) => void
  onEventClose?: () => void
}

/** The 3D MapLibre map, or the three.js diorama with a GPX timeline. */
export default function MountainView(p: Props) {
  const [mode, setMode] = useState<Mode>(() => {
    try {
      return (localStorage.getItem(MODE_KEY) as Mode) || 'map'
    } catch {
      return 'map'
    }
  })
  const choose = (m: Mode) => {
    setMode(m)
    try {
      localStorage.setItem(MODE_KEY, m)
    } catch {
      // ignore
    }
  }

  return (
    <div className="map-wrap view-wrap">
      {mode === 'map' ? (
        <MountainMap
          mountain={p.mountain}
          trail={p.trail}
          pois={p.pois}
          stops={p.stops}
          selectedPoiId={p.selectedPoiId}
          onSelectPoi={p.onSelectPoi}
          otherTrails={p.otherTrails}
          onSelectTrail={p.onSelectTrail}
          pickMode={p.pickMode}
          onPick={(c) => p.onPick?.(c, 0.5)}
        />
      ) : (
        <Suspense fallback={<div className="view-loading">Loading 3D diorama…</div>}>
          <MountainDiorama
            slug={p.mountain.id}
            route={p.route}
            events={p.events}
            selectedEventId={p.selectedEventId}
            onEventClick={p.onEventClick}
            onEvent={p.onEvent}
            onClose={p.onEventClose}
            showPoints={false}
            pickMode={p.pickMode}
            onTrackPick={(lon, lat) => p.onPick?.([lon, lat], 1)}
          />
        </Suspense>
      )}
      <div className="view-switch" role="group" aria-label="View">
        <button className={mode === 'map' ? 'active' : ''} onClick={() => choose('map')}>Map</button>
        <button className={mode === 'diorama' ? 'active' : ''} onClick={() => choose('diorama')}>
          3D diorama
        </button>
      </div>
    </div>
  )
}

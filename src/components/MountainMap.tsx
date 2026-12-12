import { useEffect, useRef, useState } from 'react'
import {
  LngLatBounds, Map as MLMap, Marker, NavigationControl, ScaleControl, setWorkerUrl,
  type GeoJSONSource, type StyleSpecification,
} from 'maplibre-gl'
import workerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url'
import 'maplibre-gl/dist/maplibre-gl.css'
import type { LngLat, Mountain, Poi, Trail } from '../data/types'
import { POI_ICON } from '../data/poiIcons'

// The bundler can't see MapLibre's worker file, so point MapLibre at the copy Vite emits.
setWorkerUrl(workerUrl)

// Free, keyless elevation tiles (Mapzen/Tilezen on AWS Open Data, Terrarium encoding).
const DEM_TILES = ['https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png']

const BASEMAPS = {
  terrain: { label: 'Terrain', tiles: null },
  topo: {
    label: 'Topo',
    tiles: ['https://tile.opentopomap.org/{z}/{x}/{y}.png'],
    attribution: '© OpenTopoMap (CC-BY-SA), © OpenStreetMap contributors',
  },
  satellite: {
    label: 'Satellite',
    tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
    attribution: 'Imagery © Esri',
  },
} as const
type BasemapId = keyof typeof BASEMAPS

export interface MapStop {
  poiId: string
  /** short badge text, e.g. "1" or "D1 05:00" */
  badge: string
}

interface Props {
  mountain: Mountain
  trail: Trail
  /** markers to show; defaults to the trail's POIs */
  pois?: Poi[]
  selectedPoiId?: string
  onSelectPoi?: (poi: Poi) => void
  /** plan overlay: numbered itinerary stops pinned to POIs */
  stops?: MapStop[]
  /** the mountain's other trails, drawn faintly; click one to switch */
  otherTrails?: Trail[]
  onSelectTrail?: (trailId: string) => void
  /** while true, a click on the map calls onPick instead of panning */
  pickMode?: boolean
  onPick?: (coord: LngLat) => void
}

const EMPTY = { type: 'FeatureCollection' as const, features: [] }

function buildStyle(): StyleSpecification {
  return {
    version: 8,
    sources: {
      dem: { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 15 },
      hillshadeDem: { type: 'raster-dem', tiles: DEM_TILES, encoding: 'terrarium', tileSize: 256, maxzoom: 15 },
    },
    layers: [
      { id: 'background', type: 'background', paint: { 'background-color': '#dfe6d5' } },
      {
        id: 'relief',
        type: 'color-relief',
        source: 'hillshadeDem',
        paint: {
          'color-relief-color': [
            'interpolate', ['linear'], ['elevation'],
            0, '#9cc5a1',
            500, '#b7d39b',
            1200, '#d8d49a',
            2000, '#c9ad85',
            2600, '#b89a83',
            3000, '#efe9e2',
          ],
        },
      },
      {
        id: 'hillshade',
        type: 'hillshade',
        source: 'hillshadeDem',
        paint: { 'hillshade-exaggeration': 0.6, 'hillshade-shadow-color': '#3d4a3a' },
      },
    ],
    terrain: { source: 'dem', exaggeration: 1.4 },
    sky: {
      'sky-color': '#9ec9ef',
      'horizon-color': '#e8f1f8',
      'fog-color': '#ffffff',
      'sky-horizon-blend': 0.6,
      'horizon-fog-blend': 0.6,
      'fog-ground-blend': 0.8,
    },
  }
}

const lineFeature = (path: LngLat[], props: Record<string, string> = {}) => ({
  type: 'Feature' as const,
  properties: props,
  geometry: { type: 'LineString' as const, coordinates: path },
})

function bounds(path: LngLat[]) {
  const b = new LngLatBounds(path[0], path[0])
  path.forEach((p) => b.extend(p))
  return b
}

export default function MountainMap({
  mountain, trail, pois, selectedPoiId, onSelectPoi, stops, otherTrails, onSelectTrail, pickMode, onPick,
}: Props) {
  const container = useRef<HTMLDivElement>(null)
  const mapRef = useRef<MLMap | null>(null)
  const markersRef = useRef<Marker[]>([])
  const cb = useRef({ onSelectPoi, onSelectTrail, onPick, pickMode })
  const [ready, setReady] = useState(false)
  const [basemap, setBasemap] = useState<BasemapId>('terrain')
  const shown = pois ?? trail.pois

  useEffect(() => {
    cb.current = { onSelectPoi, onSelectTrail, onPick, pickMode }
    const canvas = mapRef.current?.getCanvas()
    if (canvas) canvas.style.cursor = pickMode ? 'crosshair' : ''
  }, [onSelectPoi, onSelectTrail, onPick, pickMode])

  // One map per mountain; trails, AOR and markers update in place.
  useEffect(() => {
    if (!container.current) return
    const map = new MLMap({
      container: container.current,
      style: buildStyle(),
      center: mountain.center,
      zoom: mountain.zoom,
      pitch: mountain.pitch,
      bearing: mountain.bearing,
      maxPitch: 80,
      attributionControl: {
        compact: true,
        customAttribution: 'Elevation: Mapzen Terrain Tiles (AWS Open Data) · Trails © OpenStreetMap contributors',
      },
    })
    map.addControl(new NavigationControl({ visualizePitch: true }), 'top-right')
    map.addControl(new ScaleControl({ unit: 'metric' }), 'bottom-left')
    map.on('load', () => {
      map.addSource('aor', { type: 'geojson', data: EMPTY })
      map.addLayer({ id: 'aor-fill', type: 'fill', source: 'aor', paint: { 'fill-color': '#facc15', 'fill-opacity': 0.06 } })
      map.addLayer({
        id: 'aor-line', type: 'line', source: 'aor',
        paint: { 'line-color': '#ca8a04', 'line-width': 2, 'line-dasharray': [3, 2] },
      })
      map.addSource('other-trails', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'other-trails', type: 'line', source: 'other-trails',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#475569', 'line-width': 2.5, 'line-opacity': 0.55 },
      })
      // wide invisible hit area so faint trails are easy to click
      map.addLayer({
        id: 'other-trails-hit', type: 'line', source: 'other-trails',
        paint: { 'line-color': '#000', 'line-width': 14, 'line-opacity': 0 },
      })
      map.addSource('trail', { type: 'geojson', data: EMPTY })
      map.addLayer({
        id: 'trail-casing', type: 'line', source: 'trail',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#ffffff', 'line-width': 7, 'line-opacity': 0.9 },
      })
      map.addLayer({
        id: 'trail-line', type: 'line', source: 'trail',
        layout: { 'line-join': 'round', 'line-cap': 'round' },
        paint: { 'line-color': '#d9480f', 'line-width': 4, 'line-dasharray': [2, 1] },
      })
      map.on('click', 'other-trails-hit', (e) => {
        if (cb.current.pickMode) return
        const id = e.features?.[0]?.properties?.id
        if (id) cb.current.onSelectTrail?.(id)
      })
      map.on('mouseenter', 'other-trails-hit', () => {
        if (!cb.current.pickMode) map.getCanvas().style.cursor = 'pointer'
      })
      map.on('mouseleave', 'other-trails-hit', () => {
        map.getCanvas().style.cursor = cb.current.pickMode ? 'crosshair' : ''
      })
      map.on('click', (e) => {
        if (cb.current.pickMode) cb.current.onPick?.([e.lngLat.lng, e.lngLat.lat])
      })
      setReady(true)
    })
    mapRef.current = map
    return () => {
      setReady(false)
      map.remove()
      mapRef.current = null
    }
  }, [mountain])

  // Official AOR outline from the diorama bundle, if the mountain has one.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    let alive = true
    fetch(`/mountains/${mountain.id}/aor.geojson`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((fc) => {
        if (alive) (map.getSource('aor') as GeoJSONSource | undefined)?.setData(fc)
      })
      .catch(() => {})
    return () => {
      alive = false
    }
  }, [mountain, ready])

  // Selected trail and the others.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    ;(map.getSource('trail') as GeoJSONSource).setData(lineFeature(trail.path))
    ;(map.getSource('other-trails') as GeoJSONSource).setData({
      type: 'FeatureCollection',
      features: (otherTrails ?? []).map((t) => lineFeature(t.path, { id: t.id, name: t.name })),
    })
  }, [trail, otherTrails, ready])

  // Basemap switcher: raster layer slotted under the hillshade.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    if (map.getLayer('basemap')) map.removeLayer('basemap')
    if (map.getSource('basemap')) map.removeSource('basemap')
    const def = BASEMAPS[basemap]
    if (def.tiles) {
      map.addSource('basemap', { type: 'raster', tiles: [...def.tiles], tileSize: 256, maxzoom: 17, attribution: def.attribution })
      map.addLayer({ id: 'basemap', type: 'raster', source: 'basemap' }, 'hillshade')
    }
    map.setLayoutProperty('relief', 'visibility', def.tiles ? 'none' : 'visible')
  }, [basemap, ready])

  // POI markers, with itinerary badges when a plan is shown.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    markersRef.current.forEach((m) => m.remove())
    markersRef.current = shown.map((poi) => {
      const el = document.createElement('button')
      el.className = `poi-marker kind-${poi.kind}` + (poi.id === selectedPoiId ? ' selected' : '')
      el.title = `${poi.name} · ${poi.elevation} m`
      const badges = (stops ?? []).filter((s) => s.poiId === poi.id).map((s) => s.badge)
      el.innerHTML =
        `<span class="poi-icon">${POI_ICON[poi.kind]}</span>` +
        `<span class="poi-label"></span>` +
        badges.map((b) => `<span class="poi-badge">${b}</span>`).join('')
      // names come from data and user pins: set as text, never as HTML
      el.querySelector('.poi-label')!.textContent = poi.name
      el.addEventListener('click', (e) => {
        e.stopPropagation()
        if (!cb.current.pickMode) cb.current.onSelectPoi?.(poi)
      })
      return new Marker({ element: el, anchor: 'bottom' }).setLngLat(poi.coord).addTo(map)
    })
  }, [shown, stops, selectedPoiId, ready])

  // Fly to the selected POI; otherwise frame the whole trail.
  useEffect(() => {
    const map = mapRef.current
    if (!map || !ready) return
    const poi = shown.find((p) => p.id === selectedPoiId)
    if (poi) {
      map.flyTo({ center: poi.coord, zoom: 15.2, pitch: 68, bearing: map.getBearing(), duration: 1800, essential: true })
    } else {
      map.fitBounds(bounds(trail.path), {
        padding: 60, pitch: mountain.pitch, bearing: mountain.bearing, duration: 1500, maxZoom: 15,
      })
    }
    // shown changes on every pin edit; only re-frame for selection or trail changes
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedPoiId, ready, trail, mountain])

  return (
    <div className={`map-wrap${pickMode ? ' picking' : ''}`}>
      <div ref={container} className="map" />
      <div className="basemap-switch" role="group" aria-label="Basemap">
        {(Object.keys(BASEMAPS) as BasemapId[]).map((id) => (
          <button key={id} className={id === basemap ? 'active' : ''} onClick={() => setBasemap(id)}>
            {BASEMAPS[id].label}
          </button>
        ))}
      </div>
      {pickMode && <div className="map-hint">Click the trail to drop a pin</div>}
      {mountain.approximate && !pickMode && (
        <div className="map-note">Trails from OpenStreetMap, not yet reviewed. Check them against a club GPX.</div>
      )}
    </div>
  )
}

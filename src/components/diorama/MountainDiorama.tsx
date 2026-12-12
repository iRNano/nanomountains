import { Suspense, useEffect, useMemo, useRef, useState } from 'react'
import { Canvas, type ThreeEvent } from '@react-three/fiber'
import { Bounds, Html, Line, OrbitControls, useGLTF } from '@react-three/drei'
import { Vector3 } from 'three'
import type { MountainMeta, MountainPoint, Track, TrackEvent, TrackEventInput, Vec3 } from './types'
import { parseGpx, type GpxData } from './gpx'
import { useHeights } from './terrain'
import { buildTrack } from './track'
import { makeLonLat } from './geo'
import { usePlayback } from './usePlayback'
import { TrackLayer } from './TrackLayer'
import { Timeline } from './Timeline'
import { EventCard } from './EventCard'
import './styles.css'

/** Scene units are metres; the whole diorama is scaled to ~10 units wide. */
const TARGET_SIZE = 10
/** Pick mode: how close (screen pixels) a click must be to the track to snap onto it. */
const PICK_PX = 24

const POINT_COLORS: Record<string, string> = {
  summit: '#f5f5f4',
  jumpoff: '#22c55e',
  registration: '#f59e0b',
}

export interface MountainDioramaProps {
  slug: string
  /** Where bundles are served from (public/ folder, R2 bucket, CDN...) */
  baseUrl?: string
  /** GPX text, or a URL to fetch it from */
  gpx?: string
  gpxUrl?: string
  /** Already-parsed route (e.g. an app's own trail data). Takes priority over gpx/gpxUrl. */
  route?: GpxData
  /** Select an event from outside (e.g. a side panel). null closes the card. */
  selectedEventId?: string | null
  /** Fired when the user closes the card or taps empty space */
  onClose?: () => void
  /** Extra events on top of the GPX <wpt>s, e.g. { at: '00:30', title: 'Water source' } */
  events?: TrackEventInput[]
  /** Fired when playback reaches an event */
  onEvent?: (ev: TrackEvent) => void
  /** Fired when the user taps an event (3D marker, timeline dot, or prev/next) */
  onEventClick?: (ev: TrackEvent) => void
  /** Open the details card when playback reaches an event (default true) */
  autoOpen?: boolean
  /** Pause when playback reaches an event (default false) */
  pauseOnEvent?: boolean
  /** Track seconds per real second (default 600 = 10 min/s) */
  speed?: number
  /** Show the mountain's own pins (summit, jump-off, registration) */
  showPoints?: boolean
  /** While true, clicking the track calls onTrackPick with that spot instead of seeking */
  pickMode?: boolean
  onTrackPick?: (lon: number, lat: number) => void
  aorColor?: string
  className?: string
}

function useJson<T>(url: string) {
  const [data, setData] = useState<T | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    fetch(url)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(`${r.status} ${url}`))))
      .then((m) => alive && setData(m))
      .catch((e) => alive && setError(String(e)))
    return () => {
      alive = false
    }
  }, [url])
  return { data, error }
}

function useGpxText(gpx?: string, gpxUrl?: string) {
  const [fetched, setFetched] = useState<{ url: string; text: string } | null>(null)
  useEffect(() => {
    if (gpx || !gpxUrl) return
    let alive = true
    fetch(gpxUrl)
      .then((r) => r.text())
      .then((text) => alive && setFetched({ url: gpxUrl, text }))
    return () => {
      alive = false
    }
  }, [gpx, gpxUrl])
  if (gpx) return gpx
  return fetched && fetched.url === gpxUrl ? fetched.text : null
}

function Terrain({ url }: { url: string }) {
  const { scene } = useGLTF(url)
  return <primitive object={scene} />
}

function Marker({ point, unit }: { point: MountainPoint; unit: number }) {
  const [x, y, z] = point.position
  const stem = 0.12 * unit
  const color = POINT_COLORS[point.type] ?? '#38bdf8'
  return (
    <group position={[x, y, z]}>
      <Line
        points={[
          [0, 0, 0],
          [0, stem, 0],
        ]}
        color={color}
        lineWidth={2}
      />
      <mesh position={[0, stem, 0]}>
        <sphereGeometry args={[0.03 * unit, 16, 16]} />
        <meshBasicMaterial color={color} />
      </mesh>
      <Html position={[0, stem, 0]} center distanceFactor={8} style={{ pointerEvents: 'none' }}>
        <div className="md-label" style={{ borderColor: color }}>
          {point.label}
        </div>
      </Html>
    </group>
  )
}

export function MountainDiorama({
  slug,
  baseUrl = '/mountains',
  gpx,
  gpxUrl,
  route,
  selectedEventId,
  onClose,
  events,
  onEvent,
  onEventClick,
  autoOpen = true,
  pauseOnEvent = false,
  speed: initialSpeed = 600,
  showPoints = true,
  pickMode = false,
  onTrackPick,
  aorColor = '#facc15',
  className,
}: MountainDioramaProps) {
  const { data: meta, error } = useJson<MountainMeta>(`${baseUrl}/${slug}/meta.json`)
  const sampler = useHeights(meta, baseUrl)
  const gpxText = useGpxText(gpx, gpxUrl)

  const { track, trackError, points } = useMemo((): { track: Track | null; trackError: string | null; points: GpxData['points'] } => {
    if (!meta || !sampler || (!route && !gpxText)) return { track: null, trackError: null, points: [] }
    try {
      const data = route ?? parseGpx(gpxText!)
      return { track: buildTrack(meta, sampler, data, events), trackError: null, points: data.points }
    } catch (e) {
      return { track: null, trackError: String(e), points: [] }
    }
  }, [meta, sampler, gpxText, route, events])

  const pb = usePlayback(track?.duration ?? 0, initialSpeed)
  // Uncontrolled by default; controlled when the parent passes selectedEventId.
  const [internalId, setInternalId] = useState<string | null>(null)
  const controlled = selectedEventId !== undefined
  const selectedId = controlled ? selectedEventId : internalId
  const selected = track?.events.find((e) => e.id === selectedId) ?? null
  /** last id we picked ourselves, so the sync effect below doesn't re-seek */
  const ownPick = useRef<string | null>(null)

  // fire onEvent / auto-open when playback crosses an event
  const prevT = useRef(0)
  useEffect(() => {
    const t0 = prevT.current
    prevT.current = pb.time
    if (!track || !pb.playing || pb.time <= t0) return
    const crossed = track.events.filter((ev) => ev.elapsed > t0 && ev.elapsed <= pb.time)
    if (!crossed.length) return
    const last = crossed[crossed.length - 1]
    if (autoOpen) {
      ownPick.current = last.id
      setInternalId(last.id)
    }
    crossed.forEach((ev) => onEvent?.(ev))
    if (pauseOnEvent) pb.setPlaying(false)
  }, [pb.time, pb.playing, track, onEvent, autoOpen, pauseOnEvent, pb])

  // Parent picked an event (side panel, itinerary player): move the timeline there.
  const { setTime } = pb
  useEffect(() => {
    if (!controlled || !selectedEventId || selectedEventId === ownPick.current || !track) return
    const ev = track.events.find((e) => e.id === selectedEventId)
    if (!ev) return
    ownPick.current = ev.id
    setTime(ev.elapsed)
    prevT.current = ev.elapsed
  }, [controlled, selectedEventId, track, setTime])

  const close = () => {
    ownPick.current = null
    setInternalId(null)
    onClose?.()
  }

  const selectEvent = (ev: TrackEvent) => {
    ownPick.current = ev.id
    setInternalId(ev.id)
    pb.setPlaying(false)
    pb.setTime(ev.elapsed)
    prevT.current = ev.elapsed
    onEventClick?.(ev)
  }

  // Pick mode: a click on the terrain picks the track point nearest the pointer ON SCREEN.
  // The track is drawn over the terrain, so it can show through a ridge; the ray would hit the
  // nearer ridge instead. If no track point is close on screen, report the terrain spot and let
  // the page decide (it rejects clicks far from the trail).
  const toLonLat = useMemo(() => (meta ? makeLonLat(meta) : null), [meta])
  const terrainPick = (e: ThreeEvent<MouseEvent>) => {
    if (e.delta > 6 || !toLonLat || !onTrackPick) return
    e.stopPropagation()
    if (track) {
      const el = e.nativeEvent.target as HTMLElement
      const [w, h] = [el.clientWidth / 2, el.clientHeight / 2]
      const world = e.eventObject.matrixWorld
      const v = new Vector3()
      let best = -1
      let bd = PICK_PX * PICK_PX
      track.positions.forEach(([x, y, z], i) => {
        v.set(x, y, z).applyMatrix4(world).project(e.camera)
        const d = ((v.x - e.pointer.x) * w) ** 2 + ((v.y - e.pointer.y) * h) ** 2
        if (v.z < 1 && d < bd) {
          bd = d
          best = i
        }
      })
      if (best >= 0 && points[best]) {
        onTrackPick(points[best].lon, points[best].lat)
        return
      }
    }
    const p = e.eventObject.worldToLocal(e.point.clone())
    const [lon, lat] = toLonLat(p.x, p.z)
    onTrackPick(lon, lat)
  }

  const scale = meta ? TARGET_SIZE / Math.max(meta.size_m.width, meta.size_m.depth) : 1
  const unit = 1 / scale
  const outline = useMemo<Vec3[]>(
    () => (meta ? meta.aor.outline.map(([x, y, z]) => [x, y + 15, z]) : []),
    [meta],
  )

  return (
    <div className={`md-root ${className ?? ''}`}>
      {error && (
        <div className="md-unavailable" role="status">
          <strong>No 3D diorama for this mountain yet.</strong>
          <span>
            Build it with <code>python pipeline/run.py {slug}</code>, or ask the Mountain Scout agent.
          </span>
        </div>
      )}
      {trackError && (
        <p role="alert" className="md-error">
          Track error: {trackError}
        </p>
      )}
      {meta && (
        <>
          <div className="md-stage">
            <Canvas camera={{ position: [6, 6, 9], fov: 40 }} dpr={[1, 2]} onPointerMissed={close}>
              <color attach="background" args={['#0b1220']} />
              <hemisphereLight args={['#dbeafe', '#1e293b', 0.9]} />
              <directionalLight position={[-5, 8, 4]} intensity={1.6} />
              <Suspense
                fallback={
                  <Html center>
                    <span className="md-loading">Loading terrain…</span>
                  </Html>
                }
              >
                <Bounds fit clip margin={1.1}>
                  <group scale={scale}>
                    <group onClick={pickMode && onTrackPick ? terrainPick : undefined}>
                      <Terrain url={`${baseUrl}/${meta.slug}/${meta.files.terrain}`} />
                    </group>
                    <Line points={outline} color={aorColor} lineWidth={8} transparent opacity={0.25} />
                    <Line points={outline} color={aorColor} lineWidth={2.5} />
                    {showPoints &&
                      !track &&
                      meta.points.map((p) => <Marker key={p.id} point={p} unit={unit} />)}
                    {track && (
                      <TrackLayer
                        track={track}
                        time={pb.time}
                        unit={unit}
                        selectedId={selected?.id ?? null}
                        onSelect={selectEvent}
                        onTrackClick={(i) => {
                          if (pickMode && onTrackPick && points[i]) {
                            onTrackPick(points[i].lon, points[i].lat)
                            return
                          }
                          pb.setPlaying(false)
                          pb.setTime(track.elapsed[i])
                        }}
                      />
                    )}
                  </group>
                </Bounds>
              </Suspense>
              <OrbitControls makeDefault enableDamping maxPolarAngle={Math.PI / 2.1} />
            </Canvas>

            <div className="md-caption">
              <strong>{meta.name}</strong>
              <span>
                {Math.round(meta.elevation.max).toLocaleString()} m · AOR {meta.aor.area_km2} km²
                {track && ` · ${track.name}`}
              </span>
            </div>

            {pickMode && <div className="md-pick-hint">Click the trail to drop a pin</div>}

            {selected && track && (
              <EventCard ev={selected} track={track} onClose={close} onNavigate={selectEvent} />
            )}
          </div>

          {track && (
            <Timeline
              track={track}
              time={pb.time}
              playing={pb.playing}
              speed={pb.speed}
              selectedId={selected?.id ?? null}
              onToggle={pb.toggle}
              onSeek={(t) => {
                pb.setTime(t)
                prevT.current = t
              }}
              onSpeed={pb.setSpeed}
              onSelect={selectEvent}
            />
          )}
        </>
      )}
    </div>
  )
}

export default MountainDiorama

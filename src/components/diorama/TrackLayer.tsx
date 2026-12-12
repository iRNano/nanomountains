import { useMemo, useRef } from 'react'
import { useFrame, type ThreeEvent } from '@react-three/fiber'
import { Html, Line } from '@react-three/drei'
import type * as THREE from 'three'
import { eventColor, stackLevels, stateAt } from './track'
import type { Track, TrackEvent, Vec3 } from './types'

interface Props {
  track: Track
  time: number
  /** 1 / group scale, so marker sizes are constant on screen-ish */
  unit: number
  selectedId: string | null
  onSelect: (ev: TrackEvent) => void
  onTrackClick?: (index: number) => void
}

/** Ignore clicks that were really orbit drags (pixels). */
const DRAG_PX = 6

function EventMarker({
  ev,
  unit,
  level,
  selected,
  reached,
  onSelect,
}: {
  ev: TrackEvent
  unit: number
  /** stack level for events sharing a spot: taller stems */
  level: number
  selected: boolean
  reached: boolean
  onSelect: (ev: TrackEvent) => void
}) {
  const ring = useRef<THREE.Mesh>(null)
  const color = eventColor(ev.kind)
  const stem = (0.12 + level * 0.2) * unit

  useFrame(({ clock }) => {
    if (ring.current) {
      const s = selected ? 1 + 0.35 * Math.sin(clock.elapsedTime * 5) : 1
      ring.current.scale.setScalar(s)
    }
  })

  const handle = (e: ThreeEvent<MouseEvent>) => {
    e.stopPropagation()
    if (e.delta > DRAG_PX) return
    onSelect(ev)
  }

  return (
    <group position={ev.position}>
      <Line
        points={[
          [0, 0, 0],
          [0, stem, 0],
        ]}
        color={color}
        lineWidth={1.5}
        transparent
        opacity={reached ? 1 : 0.5}
      />
      <mesh position={[0, stem, 0]}>
        <sphereGeometry args={[0.035 * unit, 20, 20]} />
        <meshBasicMaterial color={color} transparent opacity={reached ? 1 : 0.55} />
      </mesh>
      <mesh ref={ring} position={[0, stem, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[0.05 * unit, 0.065 * unit, 32]} />
        <meshBasicMaterial color={color} transparent opacity={selected ? 0.9 : 0} />
      </mesh>
      {/* invisible, finger-sized hit target */}
      <mesh
        position={[0, stem, 0]}
        onClick={handle}
        onPointerOver={() => (document.body.style.cursor = 'pointer')}
        onPointerOut={() => (document.body.style.cursor = '')}
      >
        <sphereGeometry args={[0.11 * unit, 12, 12]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} />
      </mesh>
      <Html
        position={[0, stem, 0]}
        center
        distanceFactor={8}
        zIndexRange={[10, 0]}
        style={{ pointerEvents: 'none' }}
      >
        <div className={`md-ev-tag${selected ? ' is-selected' : ''}`} style={{ borderColor: color }}>
          {ev.subtitle ? `${ev.subtitle} · ` : ev.at != null ? `${String(ev.at)} · ` : ''}
          {ev.title}
        </div>
      </Html>
    </group>
  )
}

export function TrackLayer({ track, time, unit, selectedId, onSelect, onTrackClick }: Props) {
  const state = stateAt(track, time)
  const levels = useMemo(() => stackLevels(track), [track])

  // Done part of the line only rebuilds when we pass a new GPS point.
  const done = useMemo<Vec3[]>(() => track.positions.slice(0, state.index + 1), [track, state.index])

  const trackClick = (e: ThreeEvent<MouseEvent>) => {
    if (!onTrackClick || e.delta > DRAG_PX) return
    e.stopPropagation()
    // nearest vertex to the hit point
    const p = e.point.clone()
    ;(e.eventObject.parent ?? e.eventObject).worldToLocal(p)
    let best = 0
    let bd = Infinity
    track.positions.forEach(([x, , z], i) => {
      const d = (x - p.x) ** 2 + (z - p.z) ** 2
      if (d < bd) {
        bd = d
        best = i
      }
    })
    onTrackClick(best)
  }

  return (
    <group>
      <Line
        points={track.positions}
        color="#fecaca"
        lineWidth={2}
        transparent
        opacity={0.45}
        onClick={trackClick}
      />
      {done.length > 1 && <Line points={[...done, state.position]} color="#ef4444" lineWidth={3.5} />}

      {/* hiker */}
      <group position={state.position}>
        <mesh position={[0, 0.03 * unit, 0]}>
          <sphereGeometry args={[0.045 * unit, 24, 24]} />
          <meshStandardMaterial color="#ef4444" emissive="#7f1d1d" />
        </mesh>
        <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 2, 0]}>
          <ringGeometry args={[0.06 * unit, 0.075 * unit, 32]} />
          <meshBasicMaterial color="#fff" transparent opacity={0.8} />
        </mesh>
      </group>

      {track.events.map((ev) => (
        <EventMarker
          key={ev.id}
          ev={ev}
          unit={unit}
          level={levels.get(ev.id) ?? 0}
          selected={ev.id === selectedId}
          reached={time >= ev.elapsed}
          onSelect={onSelect}
        />
      ))}
    </group>
  )
}

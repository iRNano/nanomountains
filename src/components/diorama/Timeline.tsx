import { useMemo, useRef } from 'react'
import { eventColor, formatElapsed, stackLevels, stateAt } from './track'
import type { Track, TrackEvent } from './types'

interface Props {
  track: Track
  time: number
  playing: boolean
  speed: number
  selectedId: string | null
  onToggle: () => void
  onSeek: (t: number) => void
  onSpeed: (s: number) => void
  onSelect: (ev: TrackEvent) => void
}

const W = 1000
const H = 120
const PAD = 6
const SPEEDS = [
  { v: 120, label: '2 min/s' },
  { v: 600, label: '10 min/s' },
  { v: 1800, label: '30 min/s' },
]

/** Elevation profile doubles as the scrubber; event dots sit on it. */
export function Timeline(p: Props) {
  const { track, time } = p
  const svgRef = useRef<SVGSVGElement>(null)
  const dragging = useRef(false)

  const { path, area, x, y } = useMemo(() => {
    const lo = Math.min(...track.elevation)
    const hi = Math.max(...track.elevation)
    const x = (t: number) => (t / Math.max(track.duration, 1)) * W
    const y = (e: number) => H - PAD - ((e - lo) / Math.max(hi - lo, 1)) * (H - 2 * PAD)
    const step = Math.max(1, Math.floor(track.elapsed.length / 600))
    let d = ''
    for (let i = 0; i < track.elapsed.length; i += step)
      d += `${d ? 'L' : 'M'}${x(track.elapsed[i]).toFixed(1)},${y(track.elevation[i]).toFixed(1)}`
    return { path: d, area: `${d}L${W},${H}L0,${H}Z`, x, y }
  }, [track])

  const s = stateAt(track, time)
  const levels = useMemo(() => stackLevels(track), [track])

  const seekFromPointer = (clientX: number) => {
    const r = svgRef.current!.getBoundingClientRect()
    p.onSeek(((clientX - r.left) / r.width) * track.duration)
  }

  return (
    <div className="md-timeline">
      <div className="md-tl-row">
        <button className="md-btn" onClick={p.onToggle} aria-label={p.playing ? 'Pause' : 'Play'}>
          {p.playing ? '❚❚' : '▶'}
        </button>
        <div className="md-tl-stats">
          <strong>{formatElapsed(time)}</strong>
          <span>{(s.distance / 1000).toFixed(1)} km</span>
          <span>{Math.round(s.elevation).toLocaleString()} m</span>
          <span>↑ {Math.round(s.ascent).toLocaleString()} m</span>
        </div>
        <select
          className="md-speed"
          value={p.speed}
          onChange={(e) => p.onSpeed(+e.target.value)}
          aria-label="Playback speed"
        >
          {SPEEDS.map((o) => (
            <option key={o.v} value={o.v}>
              {o.label}
            </option>
          ))}
        </select>
      </div>

      <svg
        ref={svgRef}
        className="md-profile"
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="none"
        role="slider"
        tabIndex={0}
        aria-label="Track timeline"
        aria-valuemin={0}
        aria-valuemax={Math.round(track.duration)}
        aria-valuenow={Math.round(time)}
        aria-valuetext={formatElapsed(time)}
        onPointerDown={(e) => {
          dragging.current = true
          ;(e.target as Element).setPointerCapture?.(e.pointerId)
          seekFromPointer(e.clientX)
        }}
        onPointerMove={(e) => dragging.current && seekFromPointer(e.clientX)}
        onPointerUp={() => (dragging.current = false)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') p.onSeek(time + 300)
          if (e.key === 'ArrowLeft') p.onSeek(time - 300)
          if (e.key === ' ') {
            e.preventDefault()
            p.onToggle()
          }
        }}
      >
        <path d={area} className="md-profile-area" />
        <rect x={0} y={0} width={x(time)} height={H} className="md-profile-done" />
        <path d={path} className="md-profile-line" vectorEffect="non-scaling-stroke" />
        <line
          x1={x(time)}
          x2={x(time)}
          y1={0}
          y2={H}
          className="md-profile-cursor"
          vectorEffect="non-scaling-stroke"
        />
      </svg>

      {/* event dots as real buttons, positioned over the profile */}
      <div className="md-tl-events">
        {track.events.map((ev) => (
          <button
            key={ev.id}
            className={`md-tl-dot${ev.id === p.selectedId ? ' is-selected' : ''}`}
            style={{
              left: `${(x(ev.elapsed) / W) * 100}%`,
              top: `calc(${(y(ev.elevation) / H) * 100}% - ${(levels.get(ev.id) ?? 0) * 18}px)`,
              background: eventColor(ev.kind),
            }}
            title={`${formatElapsed(ev.elapsed)} · ${ev.title}`}
            aria-label={`${formatElapsed(ev.elapsed)} ${ev.title}`}
            onClick={() => p.onSelect(ev)}
          />
        ))}
      </div>
      <div className="md-tl-axis">
        <span>00:00</span>
        <span>
          {formatElapsed(track.duration)}
          {track.hasRealTime ? '' : ' (est.)'}
        </span>
      </div>
    </div>
  )
}

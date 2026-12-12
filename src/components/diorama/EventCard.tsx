import { eventColor, formatElapsed } from './track'
import type { Track, TrackEvent } from './types'

interface Props {
  ev: TrackEvent
  track: Track
  onClose: () => void
  onNavigate: (ev: TrackEvent) => void
}

export function EventCard({ ev, track, onClose, onNavigate }: Props) {
  const i = track.events.findIndex((e) => e.id === ev.id)
  const prev = track.events[i - 1]
  const next = track.events[i + 1]
  const color = eventColor(ev.kind)
  const clock = ev.clock
    ? new Date(ev.clock).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    : null

  return (
    <div className="md-card" role="dialog" aria-label={ev.title} style={{ borderTopColor: color }}>
      <button className="md-card-close" onClick={onClose} aria-label="Close">
        ×
      </button>
      <div className="md-card-kind" style={{ color }}>
        {ev.kind}
        {ev.subtitle && <span className="md-card-sub"> · {ev.subtitle}</span>}
      </div>
      <h3>{ev.title}</h3>
      {ev.imageUrl && <img src={ev.imageUrl} alt="" className="md-card-img" />}
      {ev.description && <p>{ev.description}</p>}
      <dl>
        <div>
          <dt>{track.hasRealTime ? 'Elapsed' : 'Est. hiking time'}</dt>
          <dd>{formatElapsed(ev.elapsed)}</dd>
        </div>
        {clock && (
          <div>
            <dt>Clock</dt>
            <dd>{clock}</dd>
          </div>
        )}
        <div>
          <dt>Distance</dt>
          <dd>{(ev.distance / 1000).toFixed(1)} km</dd>
        </div>
        <div>
          <dt>Elevation</dt>
          <dd>{Math.round(ev.elevation).toLocaleString()} m</dd>
        </div>
        <div>
          <dt>Climbed</dt>
          <dd>{Math.round(ev.ascent).toLocaleString()} m</dd>
        </div>
      </dl>
      <div className="md-card-nav">
        <button className="md-btn" disabled={!prev} onClick={() => prev && onNavigate(prev)}>
          ‹ Prev
        </button>
        <span>
          {i + 1} / {track.events.length}
        </span>
        <button className="md-btn" disabled={!next} onClick={() => next && onNavigate(next)}>
          Next ›
        </button>
      </div>
    </div>
  )
}

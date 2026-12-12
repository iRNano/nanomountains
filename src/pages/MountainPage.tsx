import { useMemo, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import MountainView from '../components/MountainView'
import { parseGpx, type GpxData } from '../components/diorama/gpx'
import { POI_ICON } from '../data/poiIcons'
import { getMountain, getTrail } from '../data/mountains'
import { CUSTOM, listPlans, newPlan, savePlan, STARTER } from '../data/plans'
import type { ItinerarySource } from '../data/types'
import { pathLengthKm } from '../lib/geo'
import {
  loadImportedGpx, poiEventId, poiEvents, routeFor, saveImportedGpx, trailWithImport,
} from '../lib/route'

export default function MountainPage() {
  const { mountainId } = useParams()
  const navigate = useNavigate()
  const [search, setSearch] = useSearchParams()
  const mountain = getMountain(mountainId)
  const [selectedPoiId, setSelectedPoiId] = useState<string>()
  const [gpxError, setGpxError] = useState<string>()
  // latest import/reset this session; otherwise read what was saved earlier
  const [justImported, setJustImported] = useState<{ key: string; data?: GpxData }>()

  const baseTrail = mountain && getTrail(mountain, search.get('trail') ?? undefined)
  const setTrailId = (id: string) => {
    setSelectedPoiId(undefined)
    setSearch({ trail: id }, { replace: true })
  }
  const importKey = `${mountain?.id}/${baseTrail?.id}`
  const imported = useMemo(() => {
    if (!mountain || !baseTrail) return undefined
    if (justImported?.key === importKey) return justImported.data
    return loadImportedGpx(mountain.id, baseTrail.id)
  }, [mountain, baseTrail, importKey, justImported])
  const route = useMemo(() => (baseTrail ? routeFor(baseTrail, imported) : undefined), [baseTrail, imported])
  const events = useMemo(() => (baseTrail ? poiEvents(baseTrail) : []), [baseTrail])
  const trail = useMemo(() => baseTrail && trailWithImport(baseTrail, imported), [baseTrail, imported])
  const otherTrails = useMemo(
    () => mountain?.trails.filter((t) => t.id !== baseTrail?.id) ?? [],
    [mountain, baseTrail],
  )

  if (!mountain || !baseTrail || !trail || !route) return <p className="page">Mountain not found. <Link to="/">Back</Link></p>
  const plans = listPlans(mountain.id)

  const importGpx = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    e.target.value = ''
    if (!file) return
    try {
      const data = parseGpx(await file.text())
      const named = { ...data, name: data.name || file.name }
      saveImportedGpx(mountain.id, baseTrail.id, named)
      setGpxError(undefined)
      setJustImported({ key: importKey, data: named })
    } catch (err) {
      setGpxError(err instanceof Error ? err.message : String(err))
    }
  }
  const resetGpx = () => {
    saveImportedGpx(mountain.id, baseTrail.id, undefined)
    setJustImported({ key: importKey, data: undefined })
  }

  const startPlan = (source?: ItinerarySource) => {
    const plan = newPlan(mountain, baseTrail, source)
    savePlan(plan)
    navigate(`/mountains/${mountain.id}/plans/${plan.id}`)
  }

  return (
    <div className="split">
      <aside className="panel">
        <Link to="/" className="muted">← All mountains</Link>
        <h1>{mountain.name}</h1>
        <p className="muted">
          {mountain.province} · {mountain.elevation.toLocaleString()} MASL · Difficulty {mountain.difficulty}/9
        </p>
        <p>{mountain.summary}</p>

        {mountain.trails.length > 1 && (
          <>
            <h3>Trails</h3>
            <div className="trail-picker" role="radiogroup" aria-label="Trail">
              {mountain.trails.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={t.id === trail.id}
                  className={t.id === trail.id ? 'active' : ''}
                  onClick={() => setTrailId(t.id)}
                >
                  <strong>{t.name}</strong>
                  <span className="muted">
                    {pathLengthKm(t.path).toFixed(1)} km · {t.itineraries.length || 'no'} published{' '}
                    {t.itineraries.length === 1 ? 'itinerary' : 'itineraries'}
                  </span>
                </button>
              ))}
            </div>
          </>
        )}

        <h2>{trail.name}</h2>
        <p className="muted">~{pathLengthKm(trail.path).toFixed(1)} km · {trail.duration}</p>
        {trail.summary && <p className="trail-summary">{trail.summary}</p>}
        <div className="gpx-import">
          <label>
            {imported ? 'Replace GPX' : 'Import GPX track'}
            <input type="file" accept=".gpx,application/gpx+xml" onChange={importGpx} />
          </label>
          {imported && (
            <>
              <span className="muted">Using {imported.name}</span>
              <button className="icon" title="Back to the OpenStreetMap trail" onClick={resetGpx}>×</button>
            </>
          )}
          {gpxError && <span className="error">{gpxError}</span>}
        </div>

        <h3>Along the trail</h3>
        <ol className="poi-list">
          {trail.pois.map((p) => (
            <li key={p.id}>
              <button
                className={p.id === selectedPoiId ? 'active' : ''}
                onClick={() => setSelectedPoiId(p.id === selectedPoiId ? undefined : p.id)}
              >
                <span>{POI_ICON[p.kind]} {p.name}</span>
                <span className="muted">
                  {p.km != null ? `km ${p.km.toFixed(1)} · ` : 'before the trail · '}
                  {p.elevation.toLocaleString()} m
                </span>
              </button>
              {p.id === selectedPoiId && p.note && <p className="poi-note">{p.note}</p>}
            </li>
          ))}
        </ol>

        <div className="cta">
          <button className="primary" onClick={() => startPlan()}>Plan your climb</button>
          <h3>Start from an itinerary</h3>
          <ul className="plain itinerary-list">
            {trail.itineraries.map((it, i) => (
              <li key={it.id}>
                <button onClick={() => startPlan(it.id)}>
                  <strong>{it.name}</strong>
                  {i === 0 && <span className="tag">default</span>}
                  <span className="muted">{it.group}{it.author ? ` (${it.author})` : ''} · {it.date}</span>
                </button>
                <a href={it.url} target="_blank" rel="noreferrer" className="muted">source ↗</a>
              </li>
            ))}
            <li>
              <button onClick={() => startPlan(STARTER)}>
                <strong>Starter template</strong>
                {trail.itineraries.length === 0 && <span className="tag">default</span>}
                <span className="muted">Generic BMC-style stops, not from a published trip</span>
              </button>
            </li>
            <li>
              <button onClick={() => startPlan(CUSTOM)}>
                <strong>Custom itinerary</strong>
                <span className="muted">Start blank and pin your own stops on the trail</span>
              </button>
            </li>
          </ul>
          {plans.length > 0 && (
            <>
              <h3>Your plans</h3>
              <ul className="plain">
                {plans.map((p) => (
                  <li key={p.id}>
                    <Link to={`/mountains/${mountain.id}/plans/${p.id}`}>{p.title}</Link>{' '}
                    <span className="muted">{getTrail(mountain, p.trailId).name} · {p.date}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </div>
      </aside>
      <MountainView
        mountain={mountain}
        trail={trail}
        otherTrails={otherTrails}
        onSelectTrail={setTrailId}
        selectedPoiId={selectedPoiId}
        onSelectPoi={(p) => setSelectedPoiId(p.id)}
        route={route}
        events={events}
        selectedEventId={selectedPoiId ? poiEventId(selectedPoiId) : null}
        onEventClick={(ev) => setSelectedPoiId(ev.data?.poiId as string | undefined)}
        onEvent={(ev) => setSelectedPoiId(ev.data?.poiId as string | undefined)}
        onEventClose={() => setSelectedPoiId(undefined)}
      />
    </div>
  )
}

import { useMemo, useState, type ChangeEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import MountainView from '../components/MountainView'
import { parseGpx, type GpxData } from '../components/diorama/gpx'
import { POI_ICON } from '../data/poiIcons'
import { getMountain } from '../data/mountains'
import { listPlans, newPlan, savePlan } from '../data/plans'
import { pathLengthKm } from '../lib/geo'
import {
  loadImportedGpx, poiEventId, poiEvents, routeFor, saveImportedGpx, trailWithImport,
} from '../lib/route'

export default function MountainPage() {
  const { mountainId } = useParams()
  const navigate = useNavigate()
  const mountain = getMountain(mountainId)
  const [trailId, setTrailId] = useState(mountain?.trails[0].id)
  const [selectedPoiId, setSelectedPoiId] = useState<string>()
  const [gpxError, setGpxError] = useState<string>()
  // latest import/reset this session; otherwise read what was saved earlier
  const [justImported, setJustImported] = useState<{ key: string; data?: GpxData }>()

  const baseTrail = mountain?.trails.find((t) => t.id === trailId) ?? mountain?.trails[0]
  const importKey = `${mountain?.id}/${baseTrail?.id}`
  const imported = useMemo(() => {
    if (!mountain || !baseTrail) return undefined
    if (justImported?.key === importKey) return justImported.data
    return loadImportedGpx(mountain.id, baseTrail.id)
  }, [mountain, baseTrail, importKey, justImported])
  const route = useMemo(() => (baseTrail ? routeFor(baseTrail, imported) : undefined), [baseTrail, imported])
  const events = useMemo(() => (baseTrail ? poiEvents(baseTrail) : []), [baseTrail])

  if (!mountain || !baseTrail || !route) return <p className="page">Mountain not found. <Link to="/">Back</Link></p>
  const trail = trailWithImport(baseTrail, imported)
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

  const startPlan = () => {
    const plan = newPlan(mountain)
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
          <select value={trail.id} onChange={(e) => setTrailId(e.target.value)}>
            {mountain.trails.map((t) => (
              <option key={t.id} value={t.id}>{t.name}</option>
            ))}
          </select>
        )}
        <h2>{trail.name}</h2>
        <p className="muted">
          ~{pathLengthKm(trail.path).toFixed(1)} km · {trail.duration}
        </p>
        <div className="gpx-import">
          <label>
            {imported ? 'Replace GPX' : 'Import GPX track'}
            <input type="file" accept=".gpx,application/gpx+xml" onChange={importGpx} />
          </label>
          {imported && (
            <>
              <span className="muted">Using {imported.name}</span>
              <button className="icon" title="Back to the hand-placed trail" onClick={resetGpx}>×</button>
            </>
          )}
          {gpxError && <span className="error">{gpxError}</span>}
        </div>

        <ol className="poi-list">
          {trail.pois.map((p) => (
            <li key={p.id}>
              <button
                className={p.id === selectedPoiId ? 'active' : ''}
                onClick={() => setSelectedPoiId(p.id === selectedPoiId ? undefined : p.id)}
              >
                <span>{POI_ICON[p.kind]} {p.name}</span>
                <span className="muted">{p.elevation} m</span>
              </button>
              {p.id === selectedPoiId && p.note && <p className="poi-note">{p.note}</p>}
            </li>
          ))}
        </ol>

        <div className="cta">
          <button className="primary" onClick={startPlan}>Plan your climb</button>
          {plans.length > 0 && (
            <>
              <h3>Your plans</h3>
              <ul className="plain">
                {plans.map((p) => (
                  <li key={p.id}>
                    <Link to={`/mountains/${mountain.id}/plans/${p.id}`}>{p.title}</Link>{' '}
                    <span className="muted">{p.date}</span>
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

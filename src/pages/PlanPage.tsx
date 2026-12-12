import { useEffect, useMemo, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { type MapStop } from '../components/MountainMap'
import MountainView from '../components/MountainView'
import { POI_ICON } from '../data/poiIcons'
import { getMountain, getTrail } from '../data/mountains'
import {
  CUSTOM, decodePlan, defaultSource, encodePlan, itineraryFor, loadPlan, planPois, savePlan, sourceLabel, STARTER, uid,
} from '../data/plans'
import type { ClimbPlan, CrewRole, ItineraryItem, LngLat, Meal, Poi, Trail } from '../data/types'
import { elevationAt } from '../lib/elevation'
import { snapToPath } from '../lib/geo'
import { isOnTrail, loadImportedGpx, planEvents, routeFor, trailWithImport } from '../lib/route'

const TABS = ['Itinerary', 'Crew', 'Gear', 'Meals'] as const
type Tab = (typeof TABS)[number]
const ROLES: CrewRole[] = ['Team Leader', 'Sweeper', 'Navigator', 'Medic', 'Cook', 'Member']
const MEAL_SLOTS: Meal['slot'][] = ['Breakfast', 'Lunch', 'Dinner', 'Trail food']

interface PendingPin {
  coord: LngLat
  km: number
  elevation?: number
  name: string
  day: number
  time: string
  activity: string
}

export default function PlanPage() {
  const { mountainId, planId } = useParams()
  const [search] = useSearchParams()
  const mountain = getMountain(mountainId)

  const [plan, setPlan] = useState<ClimbPlan | undefined>(() => {
    const shared = search.get('p')
    return (shared && decodePlan(shared)) || (planId ? loadPlan(planId) : undefined)
  })
  const [tab, setTab] = useState<Tab>('Itinerary')
  const [selectedPoiId, setSelectedPoiId] = useState<string>()
  const [playing, setPlaying] = useState(false)
  const [copied, setCopied] = useState(false)
  const [pickMode, setPickMode] = useState(false)
  const [pending, setPending] = useState<PendingPin>()
  const [pickError, setPickError] = useState<string>()
  /** what the last trail / itinerary switch replaced, so it can be undone */
  const [undo, setUndo] = useState<{ label: string; plan: ClimbPlan }>()

  useEffect(() => {
    if (plan) savePlan(plan)
  }, [plan])

  const baseTrail = mountain && getTrail(mountain, plan?.trailId)
  const imported = useMemo(
    () => (mountain && baseTrail ? loadImportedGpx(mountain.id, baseTrail.id) : undefined),
    [mountain, baseTrail],
  )
  const trail = useMemo(() => baseTrail && trailWithImport(baseTrail, imported), [baseTrail, imported])
  const route = useMemo(() => (baseTrail ? routeFor(baseTrail, imported) : undefined), [baseTrail, imported])
  const pins = useMemo(() => plan?.pins ?? [], [plan?.pins])
  const allPois = useMemo(() => (mountain ? planPois(mountain, { pins }) : []), [mountain, pins])
  const mapPois = useMemo(() => [...(trail?.pois ?? []), ...pins], [trail, pins])
  const events = useMemo(
    () => (plan && baseTrail ? planEvents(plan, baseTrail, allPois) : []),
    [plan, baseTrail, allPois],
  )
  const otherTrails = useMemo(
    () => mountain?.trails.filter((t) => t.id !== baseTrail?.id) ?? [],
    [mountain, baseTrail],
  )
  const [clickedEventId, setClickedEventId] = useState<string>()
  const itinerary = useMemo(
    () => [...(plan?.itinerary ?? [])].sort((a, b) => a.day - b.day || a.time.localeCompare(b.time)),
    [plan?.itinerary],
  )
  const stops: MapStop[] = useMemo(
    () => itinerary.filter((i) => i.poiId).map((i) => ({ poiId: i.poiId!, badge: `D${i.day} ${i.time}` })),
    [itinerary],
  )

  // Several events can share a POI (e.g. dinner and camp), so remember which one was tapped.
  const selectedEventId = useMemo(() => {
    if (!selectedPoiId) return null
    const clicked = events.find((e) => e.id === clickedEventId)
    if (clicked?.data?.poiId === selectedPoiId) return clicked.id!
    const item = itinerary.find((i) => i.poiId === selectedPoiId)
    return item ? `it-${item.id}` : (events.find((e) => e.data?.poiId === selectedPoiId)?.id ?? null)
  }, [selectedPoiId, clickedEventId, events, itinerary])

  const togglePlay = () => {
    if (playing) {
      setPlaying(false)
      setSelectedPoiId(undefined)
    } else if (stops.length > 0) {
      setSelectedPoiId(stops[0].poiId)
      setPlaying(true)
    }
  }

  // "Fly the itinerary": step through each stop on the 3D map.
  useEffect(() => {
    if (!playing) return
    const route = stops.map((s) => s.poiId)
    let i = 0
    const timer = setInterval(() => {
      i++
      if (i >= route.length) {
        setPlaying(false)
        setSelectedPoiId(undefined)
      } else setSelectedPoiId(route[i])
    }, 3200)
    return () => clearInterval(timer)
  }, [playing, stops])

  if (!mountain || !baseTrail || !trail || !route) return <p className="page">Mountain not found. <Link to="/">Back</Link></p>
  if (!plan) {
    return (
      <p className="page">
        This plan isn't saved on this device. Ask your team leader for the share link, or{' '}
        <Link to={`/mountains/${mountain.id}`}>start a new plan</Link>.
      </p>
    )
  }

  const update = (patch: Partial<ClimbPlan>) => setPlan({ ...plan, ...patch })
  /** itinerary edits mark a published itinerary as changed */
  const setItinerary = (items: ItineraryItem[]) => update({ itinerary: items, itineraryEdited: true })
  const crewName = (id?: string) => plan.crew.find((c) => c.id === id)?.name ?? 'Unassigned'
  const preset = trail.itineraries.find((i) => i.id === plan.itinerarySource)
  const selectedPoi = allPois.find((p) => p.id === selectedPoiId)

  const chooseSource = (source: string) => {
    setUndo({ label: `Replaced "${sourceLabel(trail, plan.itinerarySource)}"`, plan })
    update({ itinerary: itineraryFor(trail, source), itinerarySource: source, itineraryEdited: false })
  }

  const chooseTrail = (next: Trail) => {
    const source = defaultSource(next)
    setUndo({ label: `Switched from ${trail.name}`, plan })
    setSelectedPoiId(undefined)
    setPending(undefined)
    update({ trailId: next.id, itinerary: itineraryFor(next, source), itinerarySource: source, itineraryEdited: false })
  }

  const addStop = (poi: Poi) => {
    const last = itinerary[itinerary.length - 1]
    setItinerary([...plan.itinerary, { id: uid(), day: last?.day ?? 1, time: last?.time ?? '12:00', activity: poi.name, poiId: poi.id }])
    setTab('Itinerary')
  }

  const pick = async (coord: LngLat, toleranceKm: number) => {
    const snap = snapToPath(trail.path, coord)
    if (snap.offKm > toleranceKm) {
      setPickError(`That's ${snap.offKm.toFixed(1)} km from the ${trail.name}. Click on the trail line.`)
      return
    }
    setPickError(undefined)
    const last = itinerary[itinerary.length - 1]
    const at = snap.coord.map((v) => Math.round(v * 1e5) / 1e5) as LngLat
    const base: PendingPin = {
      coord: at,
      km: snap.km,
      name: `Pin at km ${snap.km.toFixed(1)}`,
      day: last?.day ?? 1,
      time: last?.time ?? '12:00',
      activity: '',
    }
    setPending(base)
    setPickMode(false)
    setTab('Itinerary')
    const elevation = await elevationAt(mountain.id, at[0], at[1])
    setPending((p) => (p && p.coord === at ? { ...p, elevation } : p))
  }

  const savePin = (asStop: boolean) => {
    if (!pending) return
    const pin: Poi = {
      id: `pin-${uid()}`,
      name: pending.name.trim() || `Pin at km ${pending.km.toFixed(1)}`,
      kind: 'pin',
      coord: pending.coord,
      elevation: pending.elevation ?? 0,
    }
    const itinerary = asStop
      ? [...plan.itinerary, { id: uid(), day: pending.day, time: pending.time, activity: pending.activity || pin.name, poiId: pin.id }]
      : plan.itinerary
    update({ pins: [...pins, pin], itinerary, itineraryEdited: plan.itineraryEdited || asStop })
    setPending(undefined)
    setSelectedPoiId(pin.id)
  }

  const removePin = (id: string) => {
    const clear = <T extends { poiId?: string }>(x: T) => (x.poiId === id ? { ...x, poiId: undefined } : x)
    update({ pins: pins.filter((p) => p.id !== id), itinerary: plan.itinerary.map(clear), meals: plan.meals.map(clear) })
    if (selectedPoiId === id) setSelectedPoiId(undefined)
  }

  const copyShareLink = async () => {
    const url = `${location.origin}/mountains/${mountain.id}/plans/${plan.id}?p=${encodePlan(plan)}`
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
      setTimeout(() => setCopied(false), 2000)
    } catch {
      prompt('Copy this link', url)
    }
  }

  return (
    <div className="split">
      <aside className="panel plan-panel">
        <Link to={`/mountains/${mountain.id}?trail=${trail.id}`} className="muted">← {mountain.name}</Link>
        <input className="title-input" value={plan.title} onChange={(e) => update({ title: e.target.value })} />
        <div className="row">
          <label>
            Climb date <input type="date" value={plan.date} onChange={(e) => update({ date: e.target.value })} />
          </label>
          {mountain.trails.length > 1 ? (
            <label>
              Trail{' '}
              <select value={trail.id} onChange={(e) => chooseTrail(getTrail(mountain, e.target.value))}>
                {mountain.trails.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
              </select>
            </label>
          ) : (
            <span className="muted">{trail.name}</span>
          )}
        </div>
        <div className="row actions">
          <button onClick={togglePlay} disabled={stops.length === 0}>
            {playing ? '■ Stop' : '▶ Fly the itinerary'}
          </button>
          <button onClick={copyShareLink}>{copied ? 'Link copied' : 'Copy share link'}</button>
          <button onClick={() => window.print()}>Print</button>
        </div>
        {undo && (
          <div className="notice">
            <span>{undo.label}.</span>
            <button onClick={() => { setPlan(undo.plan); setUndo(undefined) }}>Undo</button>
            <button className="icon" title="Dismiss" onClick={() => setUndo(undefined)}>×</button>
          </div>
        )}

        <nav className="tabs">
          {TABS.map((t) => (
            <button key={t} className={t === tab ? 'active' : ''} onClick={() => setTab(t)}>
              {t}
            </button>
          ))}
        </nav>

        {tab === 'Itinerary' && (
          <section>
            <label className="source-select">
              Itinerary{' '}
              <select value={preset ? preset.id : (plan.itinerarySource ?? CUSTOM)} onChange={(e) => chooseSource(e.target.value)}>
                {trail.itineraries.length > 0 && (
                  <optgroup label="Published itineraries">
                    {trail.itineraries.map((it, i) => (
                      <option key={it.id} value={it.id}>
                        {it.group}: {it.name}{i === 0 ? ' (default)' : ''}
                      </option>
                    ))}
                  </optgroup>
                )}
                <optgroup label="Your own">
                  <option value={STARTER}>Starter template{trail.itineraries.length === 0 ? ' (default)' : ''}</option>
                  <option value={CUSTOM}>Custom (start blank)</option>
                </optgroup>
              </select>
            </label>
            {preset ? (
              <p className="source-card">
                {preset.group}{preset.author ? `, ${preset.author}` : ''} · {preset.date} ·{' '}
                <a href={preset.url} target="_blank" rel="noreferrer">source ↗</a>
                {plan.itineraryEdited && <span className="tag">edited</span>}
                {preset.note && <><br /><span className="muted">{preset.note}</span></>}
              </p>
            ) : plan.itinerarySource === STARTER ? (
              <p className="source-card muted">Generic stops for this trail, not from a published trip. Edit freely.</p>
            ) : (
              <p className="source-card muted">Your own itinerary. Pin stops on the trail or pick POIs below.</p>
            )}

            <div className="row pin-bar">
              <button className={pickMode ? 'active' : ''} onClick={() => { setPickMode(!pickMode); setPickError(undefined) }}>
                {pickMode ? 'Cancel pinning' : '📌 Pin a stop on the trail'}
              </button>
              {selectedPoi && !pickMode && (
                <button onClick={() => addStop(selectedPoi)}>+ Add stop at {selectedPoi.name}</button>
              )}
            </div>
            {pickMode && <p className="muted">Click the trail on the map or on the 3D diorama.</p>}
            {pickError && <p className="error">{pickError}</p>}
            {pending && (
              <div className="pin-form">
                <strong>New pin · km {pending.km.toFixed(1)}{pending.elevation != null ? ` · ${pending.elevation.toLocaleString()} m` : ''}</strong>
                <input value={pending.name} onChange={(e) => setPending({ ...pending, name: e.target.value })} placeholder="Pin name" aria-label="Pin name" />
                <div className="row">
                  <input type="number" min={0} value={pending.day} onChange={(e) => setPending({ ...pending, day: +e.target.value || 0 })} aria-label="Day" />
                  <input type="time" value={pending.time} onChange={(e) => setPending({ ...pending, time: e.target.value })} aria-label="Time" />
                  <input value={pending.activity} onChange={(e) => setPending({ ...pending, activity: e.target.value })} placeholder="Activity (optional)" aria-label="Activity" />
                </div>
                <div className="row">
                  <button className="primary" onClick={() => savePin(true)}>Add to itinerary</button>
                  <button onClick={() => savePin(false)}>Save pin only</button>
                  <button className="icon" onClick={() => setPending(undefined)}>Cancel</button>
                </div>
              </div>
            )}

            <table className="grid">
              <thead>
                <tr><th>Day</th><th>Time</th><th>Activity</th><th>Where</th><th /></tr>
              </thead>
              <tbody>
                {itinerary.map((item) => {
                  const set = (patch: Partial<typeof item>) =>
                    setItinerary(plan.itinerary.map((i) => (i.id === item.id ? { ...i, ...patch } : i)))
                  return (
                    <tr key={item.id} className={item.poiId && item.poiId === selectedPoiId ? 'hl' : ''}>
                      <td><input type="number" min={0} value={item.day} onChange={(e) => set({ day: +e.target.value || 0 })} /></td>
                      <td><input type="time" value={item.time} onChange={(e) => set({ time: e.target.value })} /></td>
                      <td><input value={item.activity} onChange={(e) => set({ activity: e.target.value })} /></td>
                      <td>
                        <PoiSelect trail={trail} pins={pins} pois={allPois} value={item.poiId} onChange={(poiId) => set({ poiId })} onFocusPoi={setSelectedPoiId} />
                      </td>
                      <td>
                        <button className="icon" title="Remove" onClick={() => setItinerary(plan.itinerary.filter((i) => i.id !== item.id))}>×</button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            {itinerary.length === 0 && <p className="muted">No stops yet. Pin a spot on the trail, or add a stop.</p>}
            <button
              onClick={() => {
                const last = itinerary[itinerary.length - 1]
                setItinerary([...plan.itinerary, { id: uid(), day: last?.day ?? 1, time: '12:00', activity: '' }])
              }}
            >
              + Add stop
            </button>

            {pins.length > 0 && (
              <>
                <h3>Your pins</h3>
                <ul className="plain">
                  {pins.map((p) => (
                    <li key={p.id} className="row">
                      <button className="icon" title="Show on map" onClick={() => setSelectedPoiId(p.id)}>📌</button>
                      <input
                        value={p.name}
                        aria-label="Pin name"
                        onChange={(e) => update({ pins: pins.map((x) => (x.id === p.id ? { ...x, name: e.target.value } : x)) })}
                      />
                      <span className="muted">
                        {isOnTrail(trail, p) ? `km ${snapToPath(trail.path, p.coord).km.toFixed(1)}` : 'off this trail'}
                        {p.elevation ? ` · ${p.elevation.toLocaleString()} m` : ''}
                      </span>
                      <button className="icon" title="Delete pin" onClick={() => removePin(p.id)}>×</button>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </section>
        )}

        {tab === 'Crew' && (
          <section>
            <ul className="plain">
              {plan.crew.map((c) => {
                const set = (patch: Partial<typeof c>) =>
                  update({ crew: plan.crew.map((x) => (x.id === c.id ? { ...x, ...patch } : x)) })
                return (
                  <li key={c.id} className="row">
                    <input value={c.name} onChange={(e) => set({ name: e.target.value })} />
                    <select value={c.role} onChange={(e) => set({ role: e.target.value as CrewRole })}>
                      {ROLES.map((r) => <option key={r}>{r}</option>)}
                    </select>
                    <button className="icon" title="Remove" onClick={() => update({ crew: plan.crew.filter((x) => x.id !== c.id) })}>×</button>
                  </li>
                )
              })}
            </ul>
            <button onClick={() => update({ crew: [...plan.crew, { id: uid(), name: 'New member', role: 'Member' }] })}>
              + Add member
            </button>
          </section>
        )}

        {tab === 'Gear' && (
          <section>
            {(['group', 'individual'] as const).map((kind) => (
              <div key={kind}>
                <h3>{kind === 'group' ? 'Group gear' : 'Individual gear (everyone brings)'}</h3>
                <ul className="plain">
                  {plan.gear.filter((g) => g.kind === kind).map((g) => {
                    const set = (patch: Partial<typeof g>) =>
                      update({ gear: plan.gear.map((x) => (x.id === g.id ? { ...x, ...patch } : x)) })
                    return (
                      <li key={g.id} className="row">
                        <input type="checkbox" checked={g.packed} onChange={(e) => set({ packed: e.target.checked })} title="Packed" />
                        <input value={g.name} onChange={(e) => set({ name: e.target.value })} />
                        {kind === 'group' && (
                          <select value={g.assigneeId ?? ''} onChange={(e) => set({ assigneeId: e.target.value || undefined })}>
                            <option value="">Unassigned</option>
                            {plan.crew.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                          </select>
                        )}
                        <button className="icon" title="Remove" onClick={() => update({ gear: plan.gear.filter((x) => x.id !== g.id) })}>×</button>
                      </li>
                    )
                  })}
                </ul>
                <button onClick={() => update({ gear: [...plan.gear, { id: uid(), name: '', kind, packed: false }] })}>
                  + Add {kind} gear
                </button>
              </div>
            ))}
          </section>
        )}

        {tab === 'Meals' && (
          <section>
            <table className="grid">
              <thead>
                <tr><th>Day</th><th>Meal</th><th>Menu</th><th>Cook</th><th>Where</th><th /></tr>
              </thead>
              <tbody>
                {[...plan.meals].sort((a, b) => a.day - b.day || MEAL_SLOTS.indexOf(a.slot) - MEAL_SLOTS.indexOf(b.slot)).map((m) => {
                  const set = (patch: Partial<Meal>) =>
                    update({ meals: plan.meals.map((x) => (x.id === m.id ? { ...x, ...patch } : x)) })
                  return (
                    <tr key={m.id}>
                      <td><input type="number" min={0} value={m.day} onChange={(e) => set({ day: +e.target.value || 0 })} /></td>
                      <td>
                        <select value={m.slot} onChange={(e) => set({ slot: e.target.value as Meal['slot'] })}>
                          {MEAL_SLOTS.map((s) => <option key={s}>{s}</option>)}
                        </select>
                      </td>
                      <td><input value={m.menu} onChange={(e) => set({ menu: e.target.value })} /></td>
                      <td>
                        <select value={m.cookId ?? ''} onChange={(e) => set({ cookId: e.target.value || undefined })} title={crewName(m.cookId)}>
                          <option value="">—</option>
                          {plan.crew.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                        </select>
                      </td>
                      <td><PoiSelect trail={trail} pins={pins} pois={allPois} value={m.poiId} onChange={(poiId) => set({ poiId })} onFocusPoi={setSelectedPoiId} /></td>
                      <td><button className="icon" title="Remove" onClick={() => update({ meals: plan.meals.filter((x) => x.id !== m.id) })}>×</button></td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
            <button onClick={() => update({ meals: [...plan.meals, { id: uid(), day: 1, slot: 'Dinner', menu: '' }] })}>+ Add meal</button>
          </section>
        )}
      </aside>
      <MountainView
        mountain={mountain}
        trail={trail}
        pois={mapPois}
        stops={stops}
        selectedPoiId={selectedPoiId}
        onSelectPoi={(p) => setSelectedPoiId(p.id)}
        otherTrails={otherTrails}
        onSelectTrail={(id) => chooseTrail(getTrail(mountain, id))}
        pickMode={pickMode}
        onPick={pick}
        route={route}
        events={events}
        selectedEventId={selectedEventId}
        onEventClick={(ev) => {
          setClickedEventId(ev.id)
          setSelectedPoiId(ev.data?.poiId as string | undefined)
        }}
        onEvent={(ev) => {
          setClickedEventId(ev.id)
          setSelectedPoiId(ev.data?.poiId as string | undefined)
        }}
        onEventClose={() => setSelectedPoiId(undefined)}
      />
    </div>
  )
}

/** Where a row happens: this trail's stops in order, the plan's pins, then the rest of the mountain. */
function PoiSelect({
  trail,
  pins,
  pois,
  value,
  onChange,
  onFocusPoi,
}: {
  trail: Trail
  pins: Poi[]
  pois: Poi[]
  value?: string
  onChange: (poiId?: string) => void
  onFocusPoi: (poiId?: string) => void
}) {
  const onTrail = new Set(trail.pois.map((p) => p.id))
  const pinIds = new Set(pins.map((p) => p.id))
  const elsewhere = pois.filter((p) => !onTrail.has(p.id) && !pinIds.has(p.id))
  return (
    <div className="poi-select">
      <select value={value ?? ''} onChange={(e) => onChange(e.target.value || undefined)}>
        <option value="">Off-trail</option>
        <optgroup label={`Along ${trail.name}`}>
          {trail.pois.map((p) => (
            <option key={p.id} value={p.id}>
              {POI_ICON[p.kind]} {p.name}{p.km != null ? ` · km ${p.km.toFixed(1)}` : ''}
            </option>
          ))}
        </optgroup>
        {pins.length > 0 && (
          <optgroup label="Your pins">
            {pins.map((p) => <option key={p.id} value={p.id}>{POI_ICON.pin} {p.name}</option>)}
          </optgroup>
        )}
        {elsewhere.length > 0 && (
          <optgroup label="Elsewhere on the mountain">
            {elsewhere.map((p) => <option key={p.id} value={p.id}>{POI_ICON[p.kind]} {p.name}</option>)}
          </optgroup>
        )}
      </select>
      {value && (
        <button className="icon" title="Show on map" onClick={() => onFocusPoi(value)}>📍</button>
      )}
    </div>
  )
}

# nanomountains

A Philippine mountain guide with a pre-climb planner for clubs and groups.

- **Browse** any mountain in 3D: terrain, trail, and POIs from jump-off to summit.
- **Plan your climb** from a mountain page: itinerary pinned to POIs, climb crew and roles, group vs individual gear, and meal planning, all shown on the same 3D view.
- **Fly the itinerary** steps the camera through each stop in order, so the whole group can see the climb during the pre-climb meeting.
- **3D diorama** (Map / 3D diorama toggle): a three.js model of the mountain and its area of responsibility, with the trail or an imported GPX track on a playable timeline. POIs, itinerary stops and meals are events you can tap for details.
- **GPX import** on the mountain page replaces the hand-placed trail on both views, with real timings when the GPX has timestamps.

This is a prototype. Plans are saved in the browser and shared by link (the plan is encoded in the URL); there is no backend yet.

## Run it

```bash
npm install
npm run dev
```

Open http://localhost:5173.

## How it's built

| Piece | Choice | Cost |
|---|---|---|
| UI | React + TypeScript + Vite | free |
| 3D map | [MapLibre GL JS](https://maplibre.org/) with terrain, hillshade and color relief | free, open source |
| Elevation | [Mapzen Terrain Tiles on AWS Open Data](https://registry.opendata.aws/terrain-tiles/) (Terrarium) | free, no API key |
| Optional basemaps | OpenTopoMap, Esri World Imagery | free with attribution |
| 3D diorama | [three.js](https://threejs.org/) via React Three Fiber + drei, loaded on demand | free, open source |
| Diorama elevation | [Copernicus GLO-30](https://registry.opendata.aws/copernicus-dem/) via `pipeline/` | free, no API key |
| Hosting | Cloudflare Pages (`public/_redirects` handles SPA routes) | free |

## Project layout

```
src/
  data/types.ts        Mountain, Trail, Poi, ClimbPlan types
  data/mountains.ts    Mountain data (one entry per mountain)
  data/plans.ts        Plan storage, share links, BMC-style starter plan
  components/MountainMap.tsx   The reusable 3D mountain view (MapLibre)
  components/MountainView.tsx  Map / 3D diorama toggle (diorama is lazy-loaded)
  components/diorama/          three.js diorama: terrain, GPX timeline, events, cards
  lib/route.ts                 Trail, POIs, plans and imported GPX -> diorama route + events
pipeline/              Python: build a diorama bundle per mountain (see AGENTS.md)
mountains/<id>/        Pipeline inputs: config.json, aor.geojson (dem.tif is gitignored)
public/mountains/<id>/ Built bundles: terrain.glb, heights.bin, meta.json, aor.geojson
.github/agents/        Copilot agents: mountain-scout (research) and mountain-builder (bundle)
  pages/               Home, mountain page, plan page
```

Routes: `/mountains/:mountainId` (browse) and `/mountains/:mountainId/plans/:planId` (plan).

## Adding a mountain

Every mountain uses the same 3D view, so a new mountain is just data in `src/data/mountains.ts`: a center/camera, one or more trails (`path` as `[lng, lat]` points from jump-off to summit), and POIs along the trail.

The trail lines and POIs for Mt. Pulag (Ambangeg) and Mt. Batulao (New Trail) come from
GPS-traced routes on [OpenStreetMap](https://www.openstreetmap.org/copyright) (© OpenStreetMap
contributors, ODbL). They have not been reviewed yet: check them against a club GPX track before
relying on them.

## 3D diorama bundles

Each mountain's diorama is prebuilt from free elevation data and served from `public/mountains/<id>/`.

```bash
# Needs Python 3.10+. Windows: winget install -e --id Python.Python.3.12
# (or python.org with "Add python.exe to PATH" ticked), then open a new terminal.
py -m pip install -r pipeline/requirements.txt     # macOS/Linux: python3 -m pip ...

# Windows PowerShell: call Node directly so --allow-draft and --draco reach the pipeline.
node scripts/terrain.mjs pulag --allow-draft --draco

# npm works too in shells that preserve the separator.
npm run terrain -- pulag --draco
```

`npm run terrain` finds Python for you (`py`, `python3` or `python`). In PowerShell, use the
`node scripts/terrain.mjs` form above if npm drops `--allow-draft` or `--draco`. To call the scripts
directly on Windows, use `py pipeline/run.py ...`.

`run.py` refuses to build until a human sets `"status": "reviewed"` in `mountains/<id>/config.json`
(use `--allow-draft` for a preview build). The configs for Pulag and Batulao are drafts with
coordinates from OpenStreetMap and waypoints.ph (URLs in each `config.json`), and an auto-generated
AOR around the trail. Replace the AOR with the official boundary. Pulag's DENR Visitor Center is in
Bokod, about 9 km from the summit, so it is a map POI but not a pipeline point.

In VS Code, run `/add-mountain <name>` in Copilot Chat to have the **mountain-scout** agent research and
scaffold a new mountain, then hand off to **mountain-builder**. See `AGENTS.md`.

## Next steps

- Supabase (Postgres + PostGIS, auth, realtime) so crews can edit a plan together during the pre-climb
- Weather at camp and summit (Open-Meteo)
- Post-climb: compare the actual GPX track with the plan

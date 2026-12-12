# Agent guide

nanomountains is a Vite + React 19 + TypeScript app (see README). App data lives in
`src/data/mountains.ts`. The 3D diorama (`src/components/diorama/`, three.js via
React Three Fiber) loads a prebuilt bundle per mountain from `public/mountains/<id>/`.
The slug used by the pipeline **must equal the mountain `id`** in `src/data/mountains.ts`.

App checks: `npm run build` (tsc + vite) and `npm run lint` (oxlint). Code style: no semicolons,
single quotes.

# Mountain diorama pipeline

Each mountain goes through: **Scout** (research + scaffold) → **human review** → **Builder** (bundle).

```
mountains/<slug>/config.json     name, points, sources, status, build settings   (committed)
mountains/<slug>/aor.geojson     AOR polygon; properties.draft=true if auto-made  (committed)
mountains/<slug>/trails.json     trails + POIs as OpenStreetMap ids               (committed)
mountains/<slug>/trails.geojson  trail lines written by osm_trails.py             (committed)
mountains/<slug>/dem.tif         fetched elevation data                           (gitignored)
src/data/generated/<slug>.json   app trails + POIs written by osm_trails.py       (committed)
src/data/itineraries/<slug>.ts   published itineraries per trail, with source URL (committed)
public/mountains/<slug>/         generated bundle: terrain.glb, meta.json, aor.geojson
public/mountains/index.json      catalog of all built mountains
```

| Command | Purpose |
|---|---|
| `python pipeline/new_mountain.py <slug> ...` | scaffold config + AOR (draft hull if no file) |
| `python pipeline/osm_trails.py <slug> [--cached]` | trails + POIs from the OSM ids in `trails.json` |
| `python pipeline/fetch_dem.py <slug>` | Copernicus GLO-30 for AOR + trails + buffer |
| `python pipeline/validate.py <slug> --stage source\|bundle [--json]` | checks; exit 1 on error |
| `python pipeline/run.py <slug>\|--all [--draco] [--allow-draft]` | fetch → validate → build → validate |

## Hard rules
1. Coordinates are **lat,lon** on the CLI, and **lon,lat** inside GeoJSON.
2. Every point needs a source URL in `config.json.sources`. Don't invent data.
3. Only a human sets `"status": "reviewed"`. Without it, `run.py` refuses to build unless given `--allow-draft`.
4. A validation ERROR means the data is wrong. Fix the data, never the validator.
5. Keep each bundle's `terrain.glb` ≤ 8 MB (use `--draco`).
6. Keep `mountains/<id>/config.json` points and the matching POIs in `src/data/generated/<id>.json` in
   sync. Trail and POI coordinates come from OSM ids in `trails.json`; change the ids and rerun
   `osm_trails.py`, never hand-edit the generated JSON. Set `approximate: false` in
   `src/data/mountains.ts` only after a human review.
7. Itinerary presets must come from a published source (group, URL, date). Keep times as published,
   paraphrase activities in a few words, and pin a row to a POI only when the source names that place.
   A trail with no published itinerary gets none; the app falls back to its starter template.

## Adding or changing trails
1. List POIs (`"osm": "node/<id>"`, `"way/<id>"` for a building centroid, `"way/<id>@start"`) and
   trails (legs of `{"relation": id}` or `{"ways": [ids]}`, `"reverse": true` to flip) in
   `mountains/<slug>/trails.json`. `expect` lists POIs that must end up on the trail.
2. `python pipeline/osm_trails.py <slug>`, then `fetch_dem.py <slug> --force`, then
   `osm_trails.py <slug> --cached` so POI elevations come from the new DEM.
3. Rebuild the bundle with `run.py`; the terrain now covers the AOR and every trail.

## Setup
```bash
python -m pip install -r pipeline/requirements.txt   # Windows: py -m pip ...
npm install
```
On Windows, run the scripts with `py` (e.g. `py pipeline/run.py pulag`) or use `npm run terrain -- <slug>`.
`python` may be the Microsoft Store alias that only prints "Python was not found".

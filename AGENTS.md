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
mountains/<slug>/dem.tif         fetched elevation data                           (gitignored)
public/mountains/<slug>/         generated bundle: terrain.glb, meta.json, aor.geojson
public/mountains/index.json      catalog of all built mountains
```

| Command | Purpose |
|---|---|
| `python pipeline/new_mountain.py <slug> ...` | scaffold config + AOR (draft hull if no file) |
| `python pipeline/fetch_dem.py <slug>` | Copernicus GLO-30 for AOR + buffer |
| `python pipeline/validate.py <slug> --stage source\|bundle [--json]` | checks; exit 1 on error |
| `python pipeline/run.py <slug>\|--all [--draco] [--allow-draft]` | fetch → validate → build → validate |

## Hard rules
1. Coordinates are **lat,lon** on the CLI, and **lon,lat** inside GeoJSON.
2. Every point needs a source URL in `config.json.sources`. Don't invent data.
3. Only a human sets `"status": "reviewed"`. Without it, `run.py` refuses to build unless given `--allow-draft`.
4. A validation ERROR means the data is wrong. Fix the data, never the validator.
5. Keep each bundle's `terrain.glb` ≤ 8 MB (use `--draco`).
6. Keep `mountains/<id>/config.json` points and the matching POIs in `src/data/mountains.ts` in sync.
   When coordinates are corrected from a real source, update both and set `approximate: false` only
   after a human review.

## Setup
```bash
python -m pip install -r pipeline/requirements.txt   # Windows: py -m pip ...
npm install
```
On Windows, run the scripts with `py` (e.g. `py pipeline/run.py pulag`) or use `npm run terrain -- <slug>`.
`python` may be the Microsoft Store alias that only prints "Python was not found".

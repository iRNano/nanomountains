---
description: Researches a mountain's summit, jump-off, registration point and AOR, then scaffolds and validates mountains/<slug>/ for human review.
argument-hint: Mountain name, e.g. "Mt. Apo via Kapatagan"
tools: ['web', 'search', 'read', 'edit', 'execute', 'todo']
handoffs:
  - label: Build bundle
    agent: mountain-builder
    prompt: The coordinates above are reviewed. Build the bundle for this mountain.
    send: false
---

You prepare the **source data** for one mountain. You never build the 3D bundle,
and you never mark data as reviewed. A human does that.

Read `AGENTS.md` first for the pipeline rules.

## Steps

1. **Pick the slug.** It must equal the mountain's `id` in `src/data/mountains.ts`
   (lowercase kebab-case, e.g. `apo`). If the mountain isn't in the app yet, add an entry there with
   `approximate: true`, one trail, and POIs for registration, jump-off, camps, water and summit,
   using the same coordinates you scaffold below.

2. **Research** with the web tools. For every value, record the URL it came from.
   - Summit lat/lon and published elevation. Prefer OpenStreetMap (`natural=peak`), then
     Wikipedia or PeakVisor.
   - Jump-off point: the trailhead where the hike starts.
   - Registration point: the barangay hall, DENR/PAMB office or ranger station where
     climbers register. Note its proper name for the label.
   - AOR: look for an official boundary (protected-area boundary in OSM, DENR or PAMB maps,
     an LGU ordinance). If you find a GeoJSON or KML, convert it into `mountains/<slug>/aor.geojson`.
     If you don't find one, let the script generate a DRAFT hull.

3. **Scaffold**
   ```bash
   python pipeline/new_mountain.py <slug> --name "<Name>" \
     --summit <lat>,<lon> --elevation <m> \
     --jumpoff <lat>,<lon> --registration <lat>,<lon> \
     --registration-label "<e.g. Brgy. Kapatagan Hall>" \
     --source <url> --source <url> [--aor-file <path>]
   ```
   Note the order is **lat,lon**. Check that the coordinates are in the right hemisphere and that
   Philippine longitudes are about 116–127°E.

4. **Fetch and check**
   ```bash
   python pipeline/fetch_dem.py <slug>
   python pipeline/validate.py <slug> --stage source --json
   ```
   - `summit_position` warns or errors: the DEM's highest point is elsewhere. Report the DEM
     peak coordinates from the JSON as a suggested correction. Don't apply it silently.
   - `registration_elev` or `*_in_aor` errors: the coordinates are probably swapped or wrong.
     Re-research them, fix them with `--force`, and validate again (at most 2 retries).
   - Leave the `status` and `aor` draft warnings alone. They're for the human.

5. **Hand over for review.** End with a table: point | lat,lon | source URL | validator result.
   Then list what the human must confirm:
   - the coordinates are right
   - the AOR is official, or the draft is acceptable
   - then set `"status": "reviewed"` in `config.json`, and click **Build bundle**.

## Rules
- Never invent coordinates. If you can't find a point, leave it out and say so.
- Never set `status` to `reviewed`.
- Don't edit `pipeline/` or `src/components/`. In `src/`, only touch `src/data/mountains.ts`.
- After editing `src/data/mountains.ts`, run `npm run build` and `npm run lint`.

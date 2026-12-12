#!/usr/bin/env python3
"""
Scaffold mountains/<slug>/ with config.json and an AOR.

  python pipeline/new_mountain.py apo --name "Mt. Apo" --summit 6.9874,125.2706 \
      --elevation 2954 \
      --jumpoff 7.0040,125.2560 --registration 7.0100,125.2500 \
      --source "https://..."           # where the coordinates came from

If --aor-file is not given, a DRAFT AOR is generated (a hull around summit,
jump-off and registration, buffered by --aor-buffer-km). Drafts are flagged
and validate.py will warn until a human replaces or approves them.
"""
from __future__ import annotations

import argparse
import json
import re
import shutil

import shapely
from pyproj import Transformer
from shapely.geometry import MultiPoint, mapping

from common import src_dir, to_crs, utm_crs_for


def latlon(s: str):
    lat, lon = (float(v) for v in s.split(","))
    if not (-90 <= lat <= 90 and -180 <= lon <= 180):
        raise argparse.ArgumentTypeError(f"bad lat,lon: {s}")
    return lat, lon


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--name", required=True)
    ap.add_argument("--summit", type=latlon, required=True, help="lat,lon")
    ap.add_argument("--elevation", type=float, help="published summit elevation (m)")
    ap.add_argument("--jumpoff", type=latlon, help="lat,lon")
    ap.add_argument("--registration", type=latlon, help="lat,lon (brgy hall / ranger station)")
    ap.add_argument("--registration-label", default="Registration")
    ap.add_argument("--source", action="append", default=[], help="URL backing the coordinates")
    ap.add_argument("--aor-file", help="existing AOR GeoJSON to copy in")
    ap.add_argument("--aor-buffer-km", type=float, default=1.5)
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    if not re.fullmatch(r"[a-z0-9]+(-[a-z0-9]+)*", a.slug):
        ap.error("slug must be lowercase-kebab-case")
    d = src_dir(a.slug)
    if (d / "config.json").exists() and not a.force:
        ap.error(f"{d} already exists (use --force to overwrite)")
    d.mkdir(parents=True, exist_ok=True)

    points = [{"id": "summit", "type": "summit", "label": "Summit",
               "lat": a.summit[0], "lon": a.summit[1]}]
    if a.jumpoff:
        points.append({"id": "jumpoff", "type": "jumpoff", "label": "Jump-off",
                       "lat": a.jumpoff[0], "lon": a.jumpoff[1]})
    if a.registration:
        points.append({"id": "registration", "type": "registration",
                       "label": a.registration_label,
                       "lat": a.registration[0], "lon": a.registration[1]})

    cfg = {
        "name": a.name,
        "summit_elevation_m": a.elevation,
        "sources": a.source,
        "status": "draft",          # draft -> reviewed (human sets this)
        "points": points,
        "build": {"buffer_m": 1500, "resolution_m": 30, "vertical_exaggeration": 1.5},
    }
    (d / "config.json").write_text(json.dumps(cfg, indent=2) + "\n")

    if a.aor_file:
        shutil.copy(a.aor_file, d / "aor.geojson")
    else:
        lon0, lat0 = a.summit[1], a.summit[0]
        utm = utm_crs_for(lon0, lat0)
        fwd = Transformer.from_crs("EPSG:4326", utm, always_xy=True)
        inv = Transformer.from_crs(utm, "EPSG:4326", always_xy=True)
        pts = MultiPoint([(p["lon"], p["lat"]) for p in points])
        hull_m = to_crs(pts, fwd).convex_hull.buffer(a.aor_buffer_km * 1000, quad_segs=8)
        hull_m = shapely.simplify(hull_m, 50)
        aor = shapely.set_precision(to_crs(hull_m, inv), 1e-5)
        fc = {"type": "FeatureCollection", "features": [{
            "type": "Feature",
            "properties": {"name": f"{a.name} AOR", "draft": True,
                           "note": "Auto-generated hull. Replace with the official AOR."},
            "geometry": mapping(aor)}]}
        (d / "aor.geojson").write_text(json.dumps(fc) + "\n")

    print(f"✓ scaffolded {d}  ({len(points)} points, "
          f"AOR {'copied' if a.aor_file else 'DRAFT hull'})")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Sanity-check a mountain before and after building.

  python pipeline/validate.py apo --stage source   # config, AOR, DEM, coordinates
  python pipeline/validate.py apo --stage bundle   # generated files
  add --json for a machine-readable report (agents use this)

Exit code 1 if any ERROR. WARNs need a human (or agent) decision, not a fix.
"""
from __future__ import annotations

import argparse
import json
import sys

import numpy as np
import rasterio
import rasterio.mask
from pyproj import Transformer
from shapely.geometry import Point, mapping

from common import load_aor, load_config, out_dir, src_dir, to_crs, utm_crs_for


class Report:
    def __init__(self):
        self.items: list[dict] = []

    def add(self, level, check, msg, **data):
        self.items.append({"level": level, "check": check, "message": msg, **data})

    ok = lambda s, c, m, **d: s.add("ok", c, m, **d)
    warn = lambda s, c, m, **d: s.add("warn", c, m, **d)
    error = lambda s, c, m, **d: s.add("error", c, m, **d)

    @property
    def failed(self):
        return any(i["level"] == "error" for i in self.items)


def check_source(slug: str, r: Report):
    d = src_dir(slug)
    for f in ("config.json", "aor.geojson"):
        if not (d / f).exists():
            r.error("files", f"missing mountains/{slug}/{f}")
    if r.failed:
        return

    cfg = load_config(slug)
    pts = {p["id"]: p for p in cfg.get("points", [])}
    if cfg.get("status") != "reviewed":
        r.warn("status", "config status is not 'reviewed'; a human must confirm the coordinates")
    if not cfg.get("sources"):
        r.warn("sources", "no sources recorded for the coordinates")
    if "summit" not in pts:
        r.error("points", "no point with id 'summit'")
        return
    for k in ("jumpoff", "registration"):
        if k not in pts:
            r.warn("points", f"no '{k}' point")

    aor, props = load_aor(slug)
    if not aor.is_valid:
        r.error("aor", "AOR geometry is invalid (self-intersecting?)")
        return
    if aor.geom_type not in ("Polygon", "MultiPolygon"):
        r.error("aor", f"AOR must be a polygon, got {aor.geom_type}")
        return
    if props.get("draft"):
        r.warn("aor", "AOR is an auto-generated DRAFT, not an official boundary")

    utm = utm_crs_for(aor.centroid.x, aor.centroid.y)
    fwd = Transformer.from_crs("EPSG:4326", utm, always_xy=True)
    aor_m = to_crs(aor, fwd)
    km2 = aor_m.area / 1e6
    (r.ok if 0.5 <= km2 <= 1000 else r.error)("aor_area", f"AOR area {km2:.1f} km²", km2=km2)

    def pm(p):
        return Point(fwd.transform(p["lon"], p["lat"]))

    s_pt = pm(pts["summit"])
    if aor_m.contains(s_pt):
        r.ok("summit_in_aor", "summit is inside the AOR")
    else:
        r.error("summit_in_aor", f"summit is {aor_m.exterior.distance(s_pt):.0f} m outside the AOR")
    for k in ("jumpoff", "registration"):
        if k in pts:
            dist = aor_m.distance(pm(pts[k]))
            if dist == 0:
                r.ok(f"{k}_in_aor", f"{k} is inside the AOR")
            elif dist < 3000:
                r.warn(f"{k}_in_aor", f"{k} is {dist:.0f} m outside the AOR", distance_m=dist)
            else:
                r.error(f"{k}_in_aor", f"{k} is {dist/1000:.1f} km from the AOR; wrong coordinates?")

    dem_p = d / "dem.tif"
    if not dem_p.exists():
        r.error("dem", "missing dem.tif (run fetch_dem.py)")
        return
    with rasterio.open(dem_p) as dem:
        aor_dem = to_crs(aor, Transformer.from_crs("EPSG:4326", dem.crs, always_xy=True))
        need = to_crs(aor_m.buffer(cfg.get("build", {}).get("buffer_m", 1500)),
                      Transformer.from_crs(utm, dem.crs, always_xy=True)).bounds
        b = dem.bounds
        if b.left > need[0] or b.bottom > need[1] or b.right < need[2] or b.top < need[3]:
            r.warn("dem_coverage", "DEM does not fully cover AOR + buffer; edges will be flat")
        else:
            r.ok("dem_coverage", "DEM covers AOR + buffer")

        arr, _ = rasterio.mask.mask(dem, [mapping(aor_dem)], crop=True, filled=False)
        band = arr[0]
        inside = band.compressed()
        if inside.size == 0:
            r.error("dem_values", "no DEM values inside the AOR")
            return
        bad = float(np.mean((inside < -100) | (inside > 9000)))
        (r.ok if bad < 0.02 else r.warn)("dem_values", f"{bad:.1%} implausible cells in AOR")

        # find highest DEM cell within 2 km of the given summit
        s_dem = Point(Transformer.from_crs("EPSG:4326", dem.crs, always_xy=True)
                      .transform(pts["summit"]["lon"], pts["summit"]["lat"]))
        deg = 2000 / 111_000 if dem.crs.is_geographic else 2000
        win, wtf = rasterio.mask.mask(dem, [mapping(s_dem.buffer(deg))], crop=True, filled=False)
        w = win[0]
        if w.count() == 0:
            r.error("summit_dem", "summit is outside the DEM")
            return
        rr, cc = np.unravel_index(np.ma.argmax(w), w.shape)
        px, py = rasterio.transform.xy(wtf, rr, cc)
        peak_m = Point(Transformer.from_crs(dem.crs, utm, always_xy=True).transform(px, py))
        peak_lon, peak_lat = Transformer.from_crs(dem.crs, "EPSG:4326", always_xy=True).transform(px, py)
        offset = peak_m.distance(s_pt)
        peak_elev = float(w[rr, cc])
        lvl = r.ok if offset <= 300 else r.warn if offset <= 1000 else r.error
        lvl("summit_position",
            f"highest DEM point is {offset:.0f} m from the given summit ({peak_elev:.0f} m)",
            offset_m=offset, dem_peak_m=peak_elev,
            dem_peak_lat=float(peak_lat), dem_peak_lon=float(peak_lon))

        pub = cfg.get("summit_elevation_m")
        if pub:
            diff = peak_elev - pub
            lvl = r.ok if abs(diff) <= 75 else r.warn if abs(diff) <= 200 else r.error
            lvl("summit_elevation", f"DEM peak {peak_elev:.0f} m vs published {pub:.0f} m "
                f"({diff:+.0f} m)", diff_m=diff)
        else:
            r.warn("summit_elevation", "no published summit_elevation_m to compare against")

        if "registration" in pts:
            reg = Point(Transformer.from_crs("EPSG:4326", dem.crs, always_xy=True)
                        .transform(pts["registration"]["lon"], pts["registration"]["lat"]))
            v = next(dem.sample([(reg.x, reg.y)]))[0]
            if v >= peak_elev - 100:
                r.error("registration_elev", f"registration point is at {v:.0f} m, "
                        "near summit height; coordinates likely wrong")
            else:
                r.ok("registration_elev", f"registration point at {v:.0f} m")


def check_bundle(slug: str, r: Report):
    d = out_dir(slug)
    for f in ("terrain.glb", "meta.json", "aor.geojson", "heights.bin"):
        if not (d / f).exists():
            r.error("files", f"missing public/mountains/{slug}/{f}")
    if r.failed:
        return
    meta = json.loads((d / "meta.json").read_text())
    mb = (d / "terrain.glb").stat().st_size / 1e6
    (r.ok if mb <= 8 else r.warn if mb <= 20 else r.error)(
        "glb_size", f"terrain.glb is {mb:.1f} MB" + (" (try --draco)" if mb > 8 else ""), mb=mb)
    if len(meta["aor"]["outline"]) < 16:
        r.error("outline", "AOR outline has too few points")
    hw, hd = meta["size_m"]["width"] / 2, meta["size_m"]["depth"] / 2
    for p in meta["points"]:
        x, _, z = p["position"]
        if abs(x) > hw or abs(z) > hd:
            r.error("points", f"point '{p['id']}' falls outside the terrain")
    if not r.failed:
        r.ok("bundle", f"bundle OK: {len(meta['points'])} points, "
             f"{meta['elevation']['min']:.0f}–{meta['elevation']['max']:.0f} m")


def run(slug: str, stage: str) -> Report:
    r = Report()
    (check_source if stage == "source" else check_bundle)(slug, r)
    return r


def print_report(slug, stage, r: Report):
    icon = {"ok": "✓", "warn": "!", "error": "✗"}
    print(f"{slug} [{stage}]")
    for i in r.items:
        print(f"  {icon[i['level']]} {i['check']}: {i['message']}")
        if i["check"] == "summit_position" and "dem_peak_lat" in i:
            print(f"  Highest DEM coordinate: {i['dem_peak_lat']:.7f}, {i['dem_peak_lon']:.7f}")
            print(f"  Recheck: py pipeline/validate.py {slug} --stage source --json")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--stage", choices=["source", "bundle"], default="source")
    ap.add_argument("--json", action="store_true")
    a = ap.parse_args()
    rep = run(a.slug, a.stage)
    if a.json:
        print(json.dumps({"slug": a.slug, "stage": a.stage, "failed": rep.failed,
                          "items": rep.items}, indent=2, default=float))
    else:
        print_report(a.slug, a.stage, rep)
    sys.exit(1 if rep.failed else 0)

#!/usr/bin/env python3
"""
Download Copernicus GLO-30 elevation for a mountain's AOR (+ buffer) and save
mountains/<slug>/dem.tif. Reads only the needed windows of the public
Cloud-Optimized GeoTIFFs on AWS Open Data, so no full-tile downloads.

  python pipeline/fetch_dem.py apo

COPDEM_ROOT overrides the tile source (a local folder or another mirror).
Data: Copernicus DEM © DLR e.V. 2010-2014 and © Airbus 2014-2018, provided
under COPERNICUS by the European Union and ESA.
"""
from __future__ import annotations

import argparse
import math
import os

import rasterio
from pyproj import Transformer
from rasterio.errors import RasterioIOError
from rasterio.merge import merge

from common import load_config, load_extent, src_dir, to_crs, utm_crs_for

DEFAULT_ROOT = "/vsicurl/https://copernicus-dem-30m.s3.amazonaws.com"


def tile_name(lat: int, lon: int) -> str:
    ns = f"{'N' if lat >= 0 else 'S'}{abs(lat):02d}_00"
    ew = f"{'E' if lon >= 0 else 'W'}{abs(lon):03d}_00"
    return f"Copernicus_DSM_COG_10_{ns}_{ew}_DEM"


def tile_path(root: str, name: str) -> str:
    return f"{root.rstrip('/')}/{name}/{name}.tif"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--extra-km", type=float, default=1.0,
                    help="margin beyond the build buffer")
    ap.add_argument("--force", action="store_true")
    a = ap.parse_args()

    out = src_dir(a.slug) / "dem.tif"
    if out.exists() and not a.force:
        print(f"• {out} exists, skipping (use --force)")
        return

    cfg = load_config(a.slug)
    aor = load_extent(a.slug)   # AOR + trails
    buf_m = cfg.get("build", {}).get("buffer_m", 1500) + a.extra_km * 1000
    c = aor.centroid
    utm = utm_crs_for(c.x, c.y)
    fwd = Transformer.from_crs("EPSG:4326", utm, always_xy=True)
    inv = Transformer.from_crs(utm, "EPSG:4326", always_xy=True)
    w, s, e, n = to_crs(to_crs(aor, fwd).buffer(buf_m), inv).bounds

    root = os.environ.get("COPDEM_ROOT", DEFAULT_ROOT)
    os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")
    os.environ.setdefault("CPL_VSIL_CURL_ALLOWED_EXTENSIONS", ".tif")

    srcs, missing = [], []
    for lat in range(math.floor(s), math.floor(n) + 1):
        for lon in range(math.floor(w), math.floor(e) + 1):
            name = tile_name(lat, lon)
            try:
                srcs.append(rasterio.open(tile_path(root, name)))
            except RasterioIOError:
                missing.append(name)   # ocean tiles don't exist upstream
    if not srcs:
        raise SystemExit(f"✗ no DEM tiles found for bbox {w:.3f},{s:.3f},{e:.3f},{n:.3f} "
                         f"(tried {missing}) under {root}")

    mosaic, tf = merge(srcs, bounds=(w, s, e, n), nodata=-9999)
    profile = srcs[0].profile | {
        "driver": "GTiff", "height": mosaic.shape[1], "width": mosaic.shape[2],
        "transform": tf, "count": 1, "nodata": -9999, "compress": "deflate",
        "tiled": True, "blockxsize": 256, "blockysize": 256,
    }
    for k in ("interleave", "photometric"):
        profile.pop(k, None)
    with rasterio.open(out, "w", **profile) as dst:
        dst.write(mosaic[:1])
    for s_ in srcs:
        s_.close()

    print(f"✓ {out.relative_to(src_dir(a.slug).parent.parent)}  "
          f"{mosaic.shape[2]}x{mosaic.shape[1]} px from {len(srcs)} tile(s)"
          + (f", {len(missing)} missing (ocean?)" if missing else ""))


if __name__ == "__main__":
    main()

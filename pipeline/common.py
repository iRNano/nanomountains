"""Shared helpers for the mountain pipeline."""
from __future__ import annotations

import json
from pathlib import Path

import numpy as np
import shapely
from pyproj import CRS, Transformer
from shapely.geometry import shape

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / "mountains"
OUT = ROOT / "public" / "mountains"


def src_dir(slug: str) -> Path:
    return SRC / slug


def out_dir(slug: str) -> Path:
    return OUT / slug


def load_config(slug: str) -> dict:
    return json.loads((src_dir(slug) / "config.json").read_text())


def load_aor(slug: str):
    """Return (shapely geometry in lon/lat, feature properties)."""
    fc = json.loads((src_dir(slug) / "aor.geojson").read_text())
    feat = fc["features"][0] if fc.get("type") == "FeatureCollection" else fc
    return shape(feat["geometry"]), feat.get("properties", {}) or {}


def load_extent(slug: str):
    """AOR plus any trail lines (trails.geojson): the area the terrain must cover."""
    aor, _ = load_aor(slug)
    p = src_dir(slug) / "trails.geojson"
    if not p.exists():
        return aor
    lines = [shape(f["geometry"]) for f in json.loads(p.read_text())["features"]]
    return shapely.union_all([aor, *lines])


def utm_crs_for(lon: float, lat: float) -> CRS:
    zone = int((lon + 180) // 6) + 1
    return CRS.from_epsg((32600 if lat >= 0 else 32700) + zone)


def to_crs(geom, transformer: Transformer):
    return shapely.transform(
        geom, lambda xy: np.column_stack(transformer.transform(xy[:, 0], xy[:, 1])))

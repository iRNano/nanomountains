#!/usr/bin/env python3
"""
Build a reusable 3D "diorama" bundle for one mountain.

Input  (mountains/<slug>/):
  config.json   name, points (jump-off, registration hall...), build settings
  aor.geojson   Area of Responsibility polygon (lon/lat, EPSG:4326)
  dem.tif       any GeoTIFF DEM covering the AOR (e.g. Copernicus GLO-30)
  imagery.tif   OPTIONAL RGB GeoTIFF to drape (e.g. Sentinel-2 true colour)

Output (public/mountains/<slug>/):
  terrain.glb   textured terrain mesh, units = metres, Y up, origin = AOR centre
  meta.json     projection + origin (to place GPX tracks), draped AOR outline,
                points of interest in scene coordinates, stats
  aor.geojson   copy of the source polygon

Usage:
  python pipeline/build.py pulag
  python pipeline/build.py pulag --draco      # needs: npm i -g @gltf-transform/cli
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
from pathlib import Path

import numpy as np
import rasterio
import trimesh
from PIL import Image
from pyproj import CRS, Transformer
from rasterio.warp import Resampling, reproject
from rasterio.transform import from_origin

from common import ROOT, OUT, load_aor, load_extent, to_crs, utm_crs_for


def find_gltf_transform() -> str:
    found = shutil.which("gltf-transform")
    if found:
        return found

    local_bin = ROOT / "node_modules" / ".bin"
    for name in ("gltf-transform.cmd", "gltf-transform.exe", "gltf-transform"):
        candidate = local_bin / name
        if candidate.exists():
            return str(candidate)

    raise RuntimeError(
        "gltf-transform is required for --draco; run npm install"
    )


DEFAULTS = {
    "buffer_m": 1500,          # terrain margin around the AOR
    "resolution_m": 30,        # output grid spacing (match your DEM)
    "max_grid": 512,           # cap vertices per side (512² ≈ 260k verts)
    "texture_px": 2048,
    "vertical_exaggeration": 1.5,
    "base_depth_m": 150,       # thickness of the diorama "slab" sides
}


# ---------------------------------------------------------------- helpers
def read_resampled(path: Path, dst_crs: CRS, dst_transform, shape_hw, bands=None,
                   resampling=Resampling.bilinear) -> np.ndarray:
    with rasterio.open(path) as src:
        idx = bands or list(range(1, src.count + 1))
        out = np.full((len(idx), *shape_hw), np.nan, dtype=np.float32)
        for i, b in enumerate(idx):
            reproject(
                source=rasterio.band(src, b),
                destination=out[i],
                src_transform=src.transform,
                src_crs=src.crs,
                src_nodata=src.nodata,
                dst_transform=dst_transform,
                dst_crs=dst_crs,
                dst_nodata=np.nan,
                resampling=resampling,
            )
    return out


def fill_nans(a: np.ndarray) -> np.ndarray:
    if not np.isnan(a).any():
        return a
    a = a.copy()
    a[np.isnan(a)] = np.nanmin(a)
    return a


def hillshade(z: np.ndarray, cell: float, az=315.0, alt=45.0) -> np.ndarray:
    dy, dx = np.gradient(z, cell)
    slope = np.pi / 2 - np.arctan(np.hypot(dx, dy))
    aspect = np.arctan2(-dx, dy)
    azr, altr = np.radians(az), np.radians(alt)
    hs = np.sin(altr) * np.sin(slope) + np.cos(altr) * np.cos(slope) * np.cos(azr - aspect)
    return np.clip(hs, 0, 1)


def hypsometric(z: np.ndarray) -> np.ndarray:
    """Elevation colour ramp: lowland green -> mossy forest -> grassland -> rock."""
    stops = np.array([0.0, 0.35, 0.65, 0.85, 1.0])
    cols = np.array([[70, 110, 60], [52, 92, 54], [120, 130, 80],
                     [170, 160, 120], [215, 210, 200]], dtype=np.float32)
    t = (z - z.min()) / max(np.ptp(z), 1e-6)
    rgb = np.stack([np.interp(t, stops, cols[:, c]) for c in range(3)], axis=-1)
    return rgb


def sample_height(heights, x_local, z_local, half_w, half_h, cell):
    """Bilinear sample of the grid at scene coordinates (x east, z south)."""
    rows, cols = heights.shape
    c = (x_local + half_w) / cell
    r = (z_local + half_h) / cell
    c = np.clip(c, 0, cols - 1.001)
    r = np.clip(r, 0, rows - 1.001)
    c0, r0 = np.floor(c).astype(int), np.floor(r).astype(int)
    fc, fr = c - c0, r - r0
    h = (heights[r0, c0] * (1 - fc) * (1 - fr) + heights[r0, c0 + 1] * fc * (1 - fr)
         + heights[r0 + 1, c0] * (1 - fc) * fr + heights[r0 + 1, c0 + 1] * fc * fr)
    return h


# ---------------------------------------------------------------- mesh
def build_mesh(heights: np.ndarray, cell: float, base_y: float, texture: Image.Image):
    rows, cols = heights.shape
    half_w, half_h = (cols - 1) * cell / 2, (rows - 1) * cell / 2
    xs = np.linspace(-half_w, half_w, cols)
    zs = np.linspace(-half_h, half_h, rows)          # row 0 = north = -Z
    X, Z = np.meshgrid(xs, zs)
    top_v = np.column_stack([X.ravel(), heights.ravel(), Z.ravel()])
    U, V = np.meshgrid(np.linspace(0, 1, cols), np.linspace(1, 0, rows))
    top_uv = np.column_stack([U.ravel(), V.ravel()])

    idx = np.arange(rows * cols).reshape(rows, cols)
    a, b = idx[:-1, :-1].ravel(), idx[:-1, 1:].ravel()
    c, d = idx[1:, :-1].ravel(), idx[1:, 1:].ravel()
    top_f = np.concatenate([np.column_stack([a, c, b]), np.column_stack([b, c, d])])

    # Skirt walls + base so it reads as a physical diorama block
    ring = np.concatenate([idx[0, :], idx[1:, -1], idx[-1, -2::-1], idx[-2:0:-1, 0]])
    n_top, n_ring = len(top_v), len(ring)
    bottom = top_v[ring].copy()
    bottom[:, 1] = base_y
    verts = np.vstack([top_v, bottom])
    uvs = np.vstack([top_uv, top_uv[ring]])
    side_f = []
    for i in range(n_ring):
        j = (i + 1) % n_ring
        t0, t1 = ring[i], ring[j]
        b0, b1 = n_top + i, n_top + j
        side_f += [[t0, t1, b0], [t1, b1, b0]]
    faces = np.vstack([top_f, np.array(side_f)])

    mesh = trimesh.Trimesh(vertices=verts, faces=faces, process=False)
    mesh.fix_normals()
    mesh.visual = trimesh.visual.TextureVisuals(
        uv=uvs,
        material=trimesh.visual.material.PBRMaterial(
            baseColorTexture=texture, roughnessFactor=1.0, metallicFactor=0.0),
    )
    return mesh, half_w, half_h


# ---------------------------------------------------------------- main
def build(slug: str, draco: bool):
    src_dir = ROOT / "mountains" / slug
    out_dir = ROOT / "public" / "mountains" / slug
    out_dir.mkdir(parents=True, exist_ok=True)

    cfg = json.loads((src_dir / "config.json").read_text())
    opt = {**DEFAULTS, **cfg.get("build", {})}

    aor_ll, aor_props = load_aor(slug)

    # 1. Local metric frame: UTM zone of the AOR, origin at AOR centroid
    c = aor_ll.centroid
    utm = utm_crs_for(c.x, c.y)
    to_utm = Transformer.from_crs("EPSG:4326", utm, always_xy=True)
    aor_m = to_crs(aor_ll, to_utm)
    ox, oy = aor_m.centroid.x, aor_m.centroid.y

    # 2. Output grid = (AOR + trails) bbox + buffer, square cells, capped size
    minx, miny, maxx, maxy = to_crs(load_extent(slug), to_utm).buffer(opt["buffer_m"]).bounds
    span = max(maxx - minx, maxy - miny)
    cell = max(opt["resolution_m"], span / (opt["max_grid"] - 1))
    cols = int(np.ceil((maxx - minx) / cell)) + 1
    rows = int(np.ceil((maxy - miny) / cell)) + 1
    grid_tf = from_origin(minx - cell / 2, maxy + cell / 2, cell, cell)

    # 3. DEM -> heights
    dem = fill_nans(read_resampled(src_dir / "dem.tif", utm, grid_tf, (rows, cols), [1])[0])
    elev_min, elev_max = float(dem.min()), float(dem.max())
    ex = opt["vertical_exaggeration"]
    heights = (dem - elev_min) * ex

    # 4. Texture: draped imagery if provided, else hypsometric tint x hillshade
    tex_px = opt["texture_px"]
    img_path = src_dir / "imagery.tif"
    if img_path.exists():
        tex_tf = from_origin(minx - cell / 2, maxy + cell / 2,
                             (cols * cell) / tex_px, (rows * cell) / tex_px)
        rgb = read_resampled(img_path, utm, tex_tf, (tex_px, tex_px), [1, 2, 3])
        rgb = np.nan_to_num(np.moveaxis(rgb, 0, -1))
        lo, hi = np.percentile(rgb, [2, 98])          # simple contrast stretch
        rgb = np.clip((rgb - lo) / max(hi - lo, 1e-6) * 255, 0, 255)
        texture = Image.fromarray(rgb.astype(np.uint8))
    else:
        hs = hillshade(dem, cell)[..., None]
        rgb = hypsometric(dem) * (0.45 + 0.55 * hs)
        texture = Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).resize(
            (tex_px, tex_px), Image.BICUBIC)

    # 5. Mesh -> GLB
    mesh, half_w, half_h = build_mesh(heights, cell, -opt["base_depth_m"], texture)
    # grid centre vs AOR centroid offset (scene origin = grid centre)
    gcx, gcy = minx + half_w, maxy - half_h
    glb_path = out_dir / "terrain.glb"
    glb_path.write_bytes(trimesh.exchange.gltf.export_glb(trimesh.Scene(mesh)))
    # Raw height grid (scene Y, row 0 = north) so the app can drape GPX tracks
    # and probe elevation without raycasting the mesh. Survives Draco compression.
    heights.astype("<f4").tofile(out_dir / "heights.bin")

    def to_scene(lon, lat):
        e, n = to_utm.transform(lon, lat)
        x, z = e - gcx, -(n - gcy)
        return x, z

    # 6. AOR outline draped on terrain (densified so it hugs ridges)
    ring_m = aor_m.exterior if aor_m.geom_type == "Polygon" else max(
        aor_m.geoms, key=lambda g: g.area).exterior
    n_pts = max(64, int(ring_m.length / cell))
    pts = [ring_m.interpolate(t, normalized=True) for t in np.linspace(0, 1, n_pts)]
    xs = np.array([p.x - gcx for p in pts])
    zs = np.array([-(p.y - gcy) for p in pts])
    ys = sample_height(heights, xs, zs, half_w, half_h, cell)
    aor_line = np.round(np.column_stack([xs, ys, zs]), 2).tolist()

    # 7. Points of interest -> scene coords
    pois = []
    for p in cfg.get("points", []):
        x, z = to_scene(p["lon"], p["lat"])
        y = float(sample_height(heights, np.array([x]), np.array([z]), half_w, half_h, cell)[0])
        pois.append({**p, "position": [round(x, 2), round(y, 2), round(z, 2)]})

    meta = {
        "slug": slug,
        "name": cfg["name"],
        "units": "metres",
        "axes": "x=east, y=up, z=south",
        "crs": utm.to_string(),
        "origin": {"easting": gcx, "northing": gcy},   # scene (0,0,0) in UTM
        "elevation": {"min": elev_min, "max": elev_max, "base_offset": elev_min},
        "vertical_exaggeration": ex,
        "cell_size_m": cell,
        "grid": {"rows": rows, "cols": cols},
        "size_m": {"width": half_w * 2, "depth": half_h * 2},
        "aor": {"area_km2": round(aor_m.area / 1e6, 2), "outline": aor_line},
        "points": pois,
        "status": cfg.get("status", "draft"),
        "aor_is_draft": bool(aor_props.get("draft")),
        "sources": cfg.get("sources", []),
        "files": {"terrain": "terrain.glb", "aor": "aor.geojson", "heights": "heights.bin"},
    }
    (out_dir / "meta.json").write_text(json.dumps(meta, indent=2))
    shutil.copy(src_dir / "aor.geojson", out_dir / "aor.geojson")

    if draco:
        gltf_transform = find_gltf_transform()
        subprocess.run([gltf_transform, "optimize", str(glb_path), str(glb_path),
                        "--compress", "draco", "--texture-compress", "webp"], check=True)

    update_catalog(meta, glb_path)

    kb = glb_path.stat().st_size / 1024
    print(f"✓ {cfg['name']}: {rows}x{cols} grid @ {cell:.1f} m, "
          f"{elev_min:.0f}–{elev_max:.0f} m, AOR {meta['aor']['area_km2']} km², "
          f"terrain.glb {kb:.0f} KB -> {out_dir.relative_to(ROOT)}")


def update_catalog(meta: dict, glb_path: Path):
    """public/mountains/index.json lists every built mountain for the app's picker."""
    idx_path = OUT / "index.json"
    idx = json.loads(idx_path.read_text()) if idx_path.exists() else {"mountains": []}
    entry = {
        "slug": meta["slug"],
        "name": meta["name"],
        "summit_m": round(meta["elevation"]["max"]),
        "aor_km2": meta["aor"]["area_km2"],
        "status": meta["status"],
        "aor_is_draft": meta["aor_is_draft"],
        "glb_kb": round(glb_path.stat().st_size / 1024),
    }
    idx["mountains"] = sorted(
        [m for m in idx["mountains"] if m["slug"] != meta["slug"]] + [entry],
        key=lambda m: m["name"])
    idx_path.write_text(json.dumps(idx, indent=2) + "\n")


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--draco", action="store_true", help="compress with gltf-transform")
    a = ap.parse_args()
    build(a.slug, a.draco)

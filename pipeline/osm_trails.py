#!/usr/bin/env python3
"""
Build a mountain's trails and POIs from OpenStreetMap, as listed in
mountains/<slug>/trails.json (OSM ids only, so every coordinate has a source).

  python pipeline/osm_trails.py pulag            # fetch from Overpass, write outputs
  python pipeline/osm_trails.py pulag --cached   # reuse mountains/<slug>/osm_cache.json

Writes:
  src/data/generated/<slug>.json   trails (path + ordered POI ids) and POIs for the app
  mountains/<slug>/trails.geojson  trail lines; build.py and fetch_dem.py extend the
                                   terrain to cover them

A trail is a list of legs. Each leg is an OSM route relation or a list of ways,
chained in order; "reverse": true flips the leg. Each leg after the first is
trimmed to start at the vertex nearest the previous leg's end (junctions often
sit in the middle of a way); a gap over MAX_GAP_M is an error. A ways leg with
"from" and "to" node ids instead takes the shortest path between those nodes over
its ways, for routes that use only part of a long road.

POI elevations come from dem.tif when it covers the point, else the OSM ele tag,
unless trails.json gives "elevation". Run fetch_dem.py after the first run, then
run this again with --cached so every elevation comes from the same DEM.

Data © OpenStreetMap contributors, ODbL 1.0.
"""
from __future__ import annotations

import argparse
import heapq
import json
import math
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import date

import rasterio
from pyproj import Transformer
from shapely.geometry import LineString, Point, mapping, MultiLineString

from common import ROOT, src_dir, utm_crs_for

OVERPASS = "https://overpass-api.de/api/interpreter"
MAX_GAP_M = 250
ON_TRAIL_M = 150
SIMPLIFY_DEG = 0.00002


def fetch(spec: dict) -> dict:
    rel, ways, nodes = set(), set(), set()
    for t in spec["trails"]:
        for leg in t["legs"]:
            if "relation" in leg:
                rel.add(leg["relation"])
            else:
                ways.update(leg["ways"])
    for p in spec["pois"]:
        kind, ref = p["osm"].split("@")[0].split("/")
        (nodes if kind == "node" else ways).add(int(ref))
    q = "[out:json][timeout:180];("
    if rel:
        q += f"relation(id:{','.join(map(str, sorted(rel)))});"
    if ways:
        q += f"way(id:{','.join(map(str, sorted(ways)))});"
    if nodes:
        q += f"node(id:{','.join(map(str, sorted(nodes)))});"
    q += ");out geom;"
    req = urllib.request.Request(
        OVERPASS, data=urllib.parse.urlencode({"data": q}).encode(),
        headers={"User-Agent": "mountain-pipeline/0.1"})
    for attempt in range(4):   # Overpass often answers 429/502/504 when busy
        try:
            with urllib.request.urlopen(req, timeout=240) as r:
                return json.load(r)
        except urllib.error.HTTPError as e:
            if e.code not in (429, 502, 503, 504) or attempt == 3:
                raise
            print(f"  Overpass {e.code}, retrying in {15 * (attempt + 1)} s")
            time.sleep(15 * (attempt + 1))
        except (TimeoutError, urllib.error.URLError) as e:
            if attempt == 3:
                raise
            print(f"  Overpass {e}, retrying in {15 * (attempt + 1)} s")
            time.sleep(15 * (attempt + 1))


def dist_m(a, b) -> float:
    (lon1, lat1), (lon2, lat2) = a, b
    k = math.pi / 180
    x = (lon2 - lon1) * k * math.cos((lat1 + lat2) / 2 * k)
    y = (lat2 - lat1) * k
    return 6371000 * math.hypot(x, y)


def nearest_index(line, pt) -> int:
    return min(range(len(line)), key=lambda i: dist_m(line[i], pt))


def chain(parts: list[list]) -> list:
    """Join ways in the given order, orienting and trimming each to the last end."""
    if len(parts) == 1:
        return list(parts[0])
    first, second = parts[0], parts[1]
    ends2 = (second[0], second[-1])
    if min(dist_m(first[0], e) for e in ends2) < min(dist_m(first[-1], e) for e in ends2):
        first = first[::-1]
    out = list(first)
    for w in parts[1:]:
        if dist_m(w[-1], out[-1]) < dist_m(w[0], out[-1]):
            w = w[::-1]
        i = nearest_index(w, out[-1])
        gap = dist_m(w[i], out[-1])
        if gap > MAX_GAP_M:
            raise SystemExit(f"✗ gap of {gap:.0f} m between ways")
        out += w[i + 1:] if gap < 1 else w[i:]
    return out


def route(elems: list[dict], frm: int, to: int) -> list:
    """Shortest path from node frm to node to over the given ways (for legs that use
    only part of a long road, or ways that cross each other mid-way)."""
    coord, adj = {}, {}
    for w in elems:
        for n, g in zip(w["nodes"], w["geometry"]):
            coord[n] = (g["lon"], g["lat"])
        for a, b in zip(w["nodes"], w["nodes"][1:]):
            dd = dist_m(coord[a], coord[b])
            adj.setdefault(a, []).append((b, dd))
            adj.setdefault(b, []).append((a, dd))
    for n in (frm, to):
        if n not in coord:
            raise SystemExit(f"✗ node {n} is not on any of the leg's ways")
    best, prev, pq = {frm: 0.0}, {}, [(0.0, frm)]
    while pq:
        dd, u = heapq.heappop(pq)
        if u == to:
            break
        if dd > best[u]:
            continue
        for v, w in adj.get(u, []):
            if dd + w < best.get(v, math.inf):
                best[v], prev[v] = dd + w, u
                heapq.heappush(pq, (dd + w, v))
    if to not in best:
        raise SystemExit(f"✗ no path from node {frm} to node {to} over the leg's ways")
    seq = [to]
    while seq[-1] != frm:
        seq.append(prev[seq[-1]])
    return [coord[n] for n in reversed(seq)]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("slug")
    ap.add_argument("--cached", action="store_true")
    a = ap.parse_args()

    d = src_dir(a.slug)
    spec = json.loads((d / "trails.json").read_text(encoding="utf-8"))
    cache = d / "osm_cache.json"
    if a.cached and cache.exists():
        osm = json.loads(cache.read_text(encoding="utf-8"))
    else:
        osm = fetch(spec)
        cache.write_text(json.dumps(osm), encoding="utf-8")

    rels = {e["id"]: e for e in osm["elements"] if e["type"] == "relation"}
    ways = {e["id"]: e for e in osm["elements"] if e["type"] == "way"}
    nodes = {e["id"]: e for e in osm["elements"] if e["type"] == "node"}

    def way_coords(geom):
        return [(g["lon"], g["lat"]) for g in geom]

    # ---- POIs
    dem = rasterio.open(d / "dem.tif") if (d / "dem.tif").exists() else None
    to_dem = Transformer.from_crs("EPSG:4326", dem.crs, always_xy=True) if dem else None

    def dem_elev(lon, lat):
        if not dem:
            return None
        x, y = to_dem.transform(lon, lat)
        l, b, r, t = dem.bounds
        if not (l <= x <= r and b <= y <= t):
            return None
        v = float(next(dem.sample([(x, y)]))[0])
        return None if v <= -1000 else round(v)

    pois, no_elev = [], []
    for p in spec["pois"]:
        ref, _, where = p["osm"].partition("@")
        kind, oid = ref.split("/")
        if kind == "node":
            e = nodes[int(oid)]
            lon, lat = e["lon"], e["lat"]
        else:
            e = ways[int(oid)]
            g = way_coords(e["geometry"])
            if where == "start":
                lon, lat = g[0]
            elif where == "end":
                lon, lat = g[-1]
            else:  # centroid of a building outline
                lon, lat = sum(x for x, _ in g) / len(g), sum(y for _, y in g) / len(g)
        tags = e.get("tags", {})
        elev = p.get("elevation") or dem_elev(lon, lat)
        if elev is None and tags.get("ele"):
            elev = round(float(tags["ele"]))
        if elev is None:
            no_elev.append(p["id"])
        pois.append({
            "id": p["id"], "name": p["name"], "kind": p["kind"],
            "coord": [round(lon, 5), round(lat, 5)], "elevation": elev,
            **({"note": p["note"]} if p.get("note") else {}),
            "source": f"https://www.openstreetmap.org/{ref}",
        })
    by_id = {p["id"]: p for p in pois}

    # ---- trails
    trails, lines = [], []
    for t in spec["trails"]:
        path = []
        sources = []
        for leg in t["legs"]:
            if "relation" in leg:
                r = rels[leg["relation"]]
                parts = [way_coords(m["geometry"]) for m in r["members"]
                         if m["type"] == "way" and m.get("geometry")]
                sources.append(f"https://www.openstreetmap.org/relation/{leg['relation']}")
            else:
                parts = [way_coords(ways[w]["geometry"]) for w in leg["ways"]]
                sources += [f"https://www.openstreetmap.org/way/{w}" for w in leg["ways"]]
            if "from" in leg:
                line = route([ways[w] for w in leg["ways"]], leg["from"], leg["to"])
            else:
                line = chain(parts)
            if leg.get("reverse"):
                line = line[::-1]
            if path:
                i = nearest_index(line, path[-1])
                gap = dist_m(line[i], path[-1])
                if gap > MAX_GAP_M:
                    raise SystemExit(f"✗ {t['id']}: legs are {gap:.0f} m apart")
                line = line[i + 1:] if gap < 1 else line[i:]
            path += line

        simple = LineString(path).simplify(SIMPLIFY_DEG)
        coords = [(round(x, 5), round(y, 5)) for x, y in simple.coords]
        lines.append(coords)

        # POIs within ON_TRAIL_M, ordered by distance along the trail
        lon0, lat0 = coords[0]
        fwd = Transformer.from_crs("EPSG:4326", utm_crs_for(lon0, lat0), always_xy=True)
        line_m = LineString([fwd.transform(x, y) for x, y in coords])
        on = []
        for p in pois:
            pt = Point(fwd.transform(*p["coord"]))
            if line_m.distance(pt) <= ON_TRAIL_M:
                on.append((line_m.project(pt), p["id"]))
        on.sort()
        poi_ids = [i for _, i in on]
        before = [i for i in t.get("before", []) if i not in poi_ids]

        trails.append({
            "id": t["id"], "name": t["name"], "duration": t["duration"],
            **({"summary": t["summary"]} if t.get("summary") else {}),
            "path": coords, "poiIds": poi_ids, "beforeIds": before, "sources": sources,
        })
        missing = [i for i in t.get("expect", []) if i not in poi_ids]
        if missing:
            raise SystemExit(f"✗ {t['id']}: expected POIs not on the trail: {missing}")
        print(f"✓ {t['id']}: {len(coords)} pts, {line_m.length / 1000:.1f} km, POIs {poi_ids}")

    out = ROOT / "src" / "data" / "generated" / f"{a.slug}.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    out.write_text(json.dumps({
        "attribution": "© OpenStreetMap contributors (ODbL); elevations: Copernicus GLO-30",
        "generated": date.today().isoformat(),
        "pois": pois, "trails": trails,
    }, indent=1, ensure_ascii=False) + "\n", encoding="utf-8")

    fc = {"type": "FeatureCollection", "features": [
        {"type": "Feature", "properties": {"id": t["id"], "name": t["name"]},
         "geometry": mapping(LineString(c))} for t, c in zip(trails, lines)]}
    (d / "trails.geojson").write_text(json.dumps(fc) + "\n", encoding="utf-8")
    print(f"✓ wrote {out.relative_to(ROOT)} and mountains/{a.slug}/trails.geojson "
          f"(extent {MultiLineString(lines).bounds})")
    if no_elev:
        raise SystemExit(f"✗ no elevation for {no_elev}: run fetch_dem.py {a.slug} --force, "
                         f"then osm_trails.py {a.slug} --cached")


if __name__ == "__main__":
    main()

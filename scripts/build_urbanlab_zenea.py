#!/usr/bin/env python3
"""
Build the UrbanLab Qro (Catastro 2016) pilot building dataset for the first ring
of blocks around Jardín Zenea (Santiago de Querétaro).

Inputs:
  - refs/urbanlab/cache_centro.pkl  (extracted from Centro_Historico.dxf, local only)
  - refs/urbanlab/transform.json    (rigid fit against OSM roads: ~0.526 deg UTM 14N)
  - public/data/queretaro.json
  - public/data/queretaro_heights.json
  - public/data/queretaro_aerial.jpg

Output:
  - public/data/urbanlab_zenea.json (compact local-coordinate footprints for Three.js)
"""

from __future__ import annotations

import json
import math
import pickle
from pathlib import Path

import numpy as np
from PIL import Image
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import polygonize, unary_union
from shapely.strtree import STRtree

ROOT = Path(__file__).resolve().parent.parent
CACHE_PKL = ROOT / "refs" / "urbanlab" / "cache_centro.pkl"
TRANSFORM_JSON = ROOT / "refs" / "urbanlab" / "transform.json"
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
DENUE_JSON = ROOT / "public" / "data" / "denue_queretaro.json"
HEIGHTS_JSON = ROOT / "public" / "data" / "queretaro_heights.json"
AERIAL_JPG = ROOT / "public" / "data" / "queretaro_aerial.jpg"
OUT_JSON = ROOT / "public" / "data" / "urbanlab_zenea.json"
PREVIEW_PNG = ROOT / "refs" / "urbanlab" / "zenea_pilot_final.png"

# Exact world bounds from public/data/queretaro_dem.json / scripts/build_satellite_aerial.py
AERIAL_X_MIN, AERIAL_X_MAX = -1600.0, 1920.0
AERIAL_Z_MIN, AERIAL_Z_MAX = -1000.0, 1120.0

# Real OSM footprints kept untouched inside the pilot blocks (avoid z-fighting)
KEEP_OSM_INDICES = (38, 39, 45)  # Museo Regional / Ex-Convento, Teatro de la República, Templo San Francisco


def load_transform():
    tr = json.loads(TRANSFORM_JSON.read_text(encoding="utf-8"))
    cx_d, cy_d = tr["pivot_dxf"]
    p = tr["rigid"]
    tx, ty, th, s = p["tx"], p["ty"], p["th"], p["s"]
    c, si = math.cos(th), math.sin(th)

    def to_game(dx: float, dy: float) -> tuple[float, float]:
        u = dx - cx_d
        v = dy - cy_d
        return (tx + s * (c * u - si * v), ty - s * (si * u + c * v))

    return to_game, {"pivotDxf": [cx_d, cy_d], "tx": round(tx, 3), "ty": round(ty, 3), "thetaRad": round(th, 6), "scale": s}


def denue_host_indices(city) -> set[int]:
    """OSM building indices anchoring DENUE storefronts (signs snapped to their
    facades in build_denue.py). These buildings must NEVER be suppressed by a
    pilot, or the storefront floats/cuts into the replacement footprint."""
    data = json.loads(DENUE_JSON.read_text(encoding="utf-8"))
    polys = []
    for b in city["buildings"]:
        p = Polygon(b["p"])
        if not p.is_valid:
            p = p.buffer(0)
        polys.append(p)
    tree = STRtree(polys)
    hosts: set[int] = set()
    for st in data["stores"]:
        pt = Point(float(st["x"]), float(st["z"]))
        best = None
        for i in tree.query(pt.buffer(1.0), predicate="intersects"):
            d = polys[int(i)].distance(pt)
            if best is None or d < best[0]:
                best = (d, int(i))
        if best is not None and best[0] <= 1.0:
            hosts.add(best[1])
    return hosts


def sample_aerial_hex(aerial_arr: np.ndarray, poly: Polygon) -> str:
    h, w, _ = aerial_arr.shape
    minx, minz, maxx, maxz = poly.bounds
    step = 2.0
    xs = np.arange(minx + 1.0, maxx, step)
    zs = np.arange(minz + 1.0, maxz, step)
    samples = []
    if len(xs) == 0 or len(zs) == 0:
        pt = poly.representative_point()
        xs, zs = np.array([pt.x]), np.array([pt.y])
    for x in xs:
        for z in zs:
            if not poly.contains(Point(float(x), float(z))):
                continue
            u = (x - AERIAL_X_MIN) / (AERIAL_X_MAX - AERIAL_X_MIN)
            v = (z - AERIAL_Z_MIN) / (AERIAL_Z_MAX - AERIAL_Z_MIN)
            px = int(np.clip(round(u * (w - 1)), 0, w - 1))
            py = int(np.clip(round(v * (h - 1)), 0, h - 1))
            samples.append(aerial_arr[py, px])
    if not samples:
        pt = poly.representative_point()
        u = (pt.x - AERIAL_X_MIN) / (AERIAL_X_MAX - AERIAL_X_MIN)
        v = (pt.y - AERIAL_Z_MIN) / (AERIAL_Z_MAX - AERIAL_Z_MIN)
        px = int(np.clip(round(u * (w - 1)), 0, w - 1))
        py = int(np.clip(round(v * (h - 1)), 0, h - 1))
        rgb = aerial_arr[py, px]
    else:
        rgb = np.median(np.array(samples, dtype=np.float32), axis=0)
    # Slightly desaturate/warm for natural PS1 azotea tone
    r, g, b = [int(np.clip(round(c), 45, 225)) for c in rgb]
    return f"#{r:02x}{g:02x}{b:02x}"


def main() -> None:
    with CACHE_PKL.open("rb") as fh:
        dxf = pickle.load(fh)
    city = json.loads(CITY_JSON.read_text(encoding="utf-8"))
    heights_data = json.loads(HEIGHTS_JSON.read_text(encoding="utf-8"))
    aerial_arr = np.array(Image.open(AERIAL_JPG).convert("RGB"))
    to_game, tr_meta = load_transform()

    # 1. Polygonize Manzanas_Frentes_Qro around Jardín Zenea
    lines = []
    for pts_d, closed in dxf["Manzanas_Frentes_Qro"]:
        if len(pts_d) < 2:
            continue
        g = [to_game(x, y) for x, y in pts_d]
        if not any(-1050 <= a <= -450 and -320 <= b <= 300 for a, b in g):
            continue
        if closed and g[0] != g[-1]:
            g.append(g[0])
        lines.append(LineString([(round(a, 1), round(b, 1)) for a, b in g]))
    for p1, p2 in dxf["Manzanas_Lines"]:
        g = [to_game(*p1), to_game(*p2)]
        if not any(-1050 <= a <= -450 and -320 <= b <= 300 for a, b in g):
            continue
        lines.append(LineString([(round(a, 1), round(b, 1)) for a, b in g]))

    all_manz = [
        p
        for p in polygonize(unary_union(lines))
        if p.area > 300 and -980 <= p.centroid.x <= -520 and -240 <= p.centroid.y <= 220
    ]

    # Select the 1-ring of built historic blocks immediately surrounding Jardín Zenea.
    # Explicitly exclude Jardín Zenea (center ~ -740.7, -3.2) and Plaza Constitución (~ -675.6, 147.7).
    zenea_pt = Point(-740.7, -3.2)
    constitucion_pt = Point(-675.6, 147.7)
    pilot_manz: list[Polygon] = []
    for m in all_manz:
        cx, cz = m.centroid.x, m.centroid.y
        if not (-915 <= cx <= -585 and -175 <= cz <= 170):
            continue
        if m.contains(zenea_pt) or m.contains(constitucion_pt):
            continue
        pilot_manz.append(m)

    pilot_manz.sort(key=lambda m: (round(m.centroid.x, 1), round(m.centroid.y, 1)))
    pilot_union = unary_union(pilot_manz)
    print(f"Selected {len(pilot_manz)} built Manzanas around Jardín Zenea:")
    for i, m in enumerate(pilot_manz):
        print(f"  M[{i}] area={m.area:7.0f} m2  center=({m.centroid.x:6.1f}, {m.centroid.y:6.1f})")

    # 2. Gather existing WSF3D/OSM heights for smooth IDW interpolation inside the pilot
    h_pts = []
    for i, b in enumerate(city["buildings"]):
        pts = b["p"]
        cx = sum(p[0] for p in pts) / len(pts)
        cz = sum(p[1] for p in pts) / len(pts)
        if -1150 <= cx <= -350 and -380 <= cz <= 380:
            h_pts.append((cx, cz, float(heights_data["heights"][i])))
    h_xy = np.array([(x, z) for x, z, _ in h_pts], dtype=np.float64)
    h_vals = np.array([h for _, _, h in h_pts], dtype=np.float64)

    def interp_height(cx: float, cz: float, area: float) -> float:
        d2 = (h_xy[:, 0] - cx) ** 2 + (h_xy[:, 1] - cz) ** 2
        idx = np.argsort(d2)[:6]
        w = 1.0 / np.maximum(d2[idx], 25.0)
        base_h = float(np.sum(w * h_vals[idx]) / np.sum(w))
        # Subtle authentic Centro lot-to-lot variation (deterministic hash)
        s = math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453
        rnd = s - math.floor(s)
        jitter = (rnd - 0.5) * 1.6
        # Very large colonial lots/convents tend to be slightly taller
        area_bonus = 0.8 if area > 1800 else 0.0
        return round(max(5.8, min(13.2, base_h + jitter + area_bonus)), 2)

    # 3. Impossible-to-overlap rule: OSM buildings inside the pilot that are
    # heroes, specials/named, or anchor a DENUE storefront are KEPT untouched
    # (generated footprints are clipped around them). Only generic boxes with
    # no business anchor may be suppressed/replaced.
    denue_hosts = denue_host_indices(city)
    pilot_zone = pilot_union.buffer(2.0, join_style=2)
    keep_set = set(KEEP_OSM_INDICES)
    for i, b in enumerate(city["buildings"]):
        bp = Polygon(b["p"])
        if not bp.is_valid:
            bp = bp.buffer(0)
        if bp.geom_type != "Polygon" or not bp.intersects(pilot_zone):
            continue
        is_special = b["t"] not in ("hist", "") or bool(b.get("n"))
        if is_special or i in denue_hosts:
            keep_set.add(i)
    keep_indices = sorted(keep_set)
    print(f"Kept OSM buildings (heroes/specials/DENUE hosts): {keep_indices}")

    keep_polys = []
    for idx in keep_indices:
        p = Polygon(city["buildings"][idx]["p"]).buffer(0.25, join_style=2)
        if not p.is_valid:
            p = p.buffer(0)
        keep_polys.append(p)
    keep_union = unary_union(keep_polys)

    # Build road & pedestrian andador clearance mask so no building clips across a street or walkway
    major_road_buffers = []
    for r in city["roads"]:
        if r["k"] not in ("T", "P", "S", "R", "L", "D"):
            continue
        ls = LineString(r["p"])
        mult = 0.43 if r["k"] == "D" else 0.42
        major_road_buffers.append(ls.buffer(r["w"] * mult, cap_style=2, join_style=2))
    major_roads_union = unary_union(major_road_buffers) if major_road_buffers else Polygon()

    # 4. Load Construcciones and Predios inside pilot_union
    c_polys: list[Polygon] = []
    for pts_d, closed in dxf["ConstruccionesCatastro2016"]:
        if not closed or len(pts_d) < 3:
            continue
        g = [to_game(x, y) for x, y in pts_d]
        p = Polygon(g)
        if not p.is_valid:
            p = p.buffer(0)
        if p.geom_type == "Polygon" and p.area >= 4.0 and pilot_union.intersects(p.centroid):
            c_polys.append(p)

    p_polys: list[tuple[int, Polygon]] = []
    for pts_d, closed in dxf["PrediosCatastro2016"]:
        if not closed or len(pts_d) < 3:
            continue
        g = [to_game(x, y) for x, y in pts_d]
        p = Polygon(g)
        if not p.is_valid:
            p = p.buffer(0)
        if p.geom_type == "Polygon" and p.area >= 12.0:
            ct = p.centroid
            mi = next((i for i, m in enumerate(pilot_manz) if m.contains(ct)), -1)
            if mi >= 0:
                p_polys.append((mi, p))

    c_tree = STRtree(c_polys)

    def simplify_ring(coords) -> list[list[float]]:
        pts = [[round(float(x), 2), round(float(z), 2)] for x, z in list(coords)[:-1]]
        return pts

    buildings_out = []
    seen_c_mask = np.zeros(len(c_polys), dtype=bool)
    clipped_by_keep = 0

    for mi, predio in p_polys:
        idxs = c_tree.query(predio, predicate="intersects")
        if len(idxs) == 0:
            continue
        parts = []
        for i in idxs:
            seen_c_mask[i] = True
            inter = predio.intersection(c_polys[i])
            if not inter.is_empty and inter.area >= 2.0:
                parts.append(inter)
        if not parts:
            continue
        merged = unary_union(parts).buffer(0.22, join_style=2).buffer(-0.22, join_style=2)
        if merged.intersects(keep_union):
            before_a = merged.area
            merged = merged.difference(keep_union)
            if merged.area < before_a - 1.0:
                clipped_by_keep += 1
        if merged.intersects(major_roads_union):
            merged = merged.difference(major_roads_union)
        merged = merged.simplify(0.35, preserve_topology=True)
        geoms = list(merged.geoms) if isinstance(merged, MultiPolygon) else [merged]
        for gp in geoms:
            if gp.geom_type != "Polygon" or gp.area < 18.0:
                continue
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            # Preserve real interior colonial courtyards (>= 30 m2)
            holes = []
            for ring in gp.interiors:
                hp = Polygon(ring)
                if hp.area >= 30.0:
                    hc = simplify_ring(ring.coords)
                    if len(hc) >= 3:
                        holes.append(hc)
            ct = gp.centroid
            buildings_out.append({
                "p": ext,
                **({"holes": holes} if holes else {}),
                "h": interp_height(ct.x, ct.y, gp.area),
                "r": sample_aerial_hex(aerial_arr, gp),
                "m": mi,
            })

    # Include any uncovered construction parts (e.g. Corregidora arcade front) >= 12 m2
    uncovered = [c_polys[i] for i in range(len(c_polys)) if not seen_c_mask[i] and c_polys[i].area >= 12.0]
    if uncovered:
        uu = unary_union(uncovered).difference(keep_union).difference(major_roads_union).simplify(0.35, preserve_topology=True)
        ugeoms = list(uu.geoms) if isinstance(uu, MultiPolygon) else [uu]
        for gp in ugeoms:
            if gp.geom_type != "Polygon" or gp.area < 12.0:
                continue
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            ct = gp.centroid
            mi = next((i for i, m in enumerate(pilot_manz) if m.contains(ct)), -1)
            buildings_out.append({
                "p": ext,
                "h": interp_height(ct.x, ct.y, gp.area),
                "r": sample_aerial_hex(aerial_arr, gp),
                "m": mi,
            })

    # Count replaced 'hist' buildings inside the 9 pilot Manzanas (with 2m buffer matching runtime skip)
    skip_manz_polys = [m.buffer(2.0, join_style=2).simplify(0.5, preserve_topology=True) for m in pilot_manz]
    skip_hist_count = 0
    for bi, b in enumerate(city["buildings"]):
        if b["t"] != "hist" or bi in keep_set:
            continue
        cx = sum(p[0] for p in b["p"]) / len(b["p"])
        cz = sum(p[1] for p in b["p"]) / len(b["p"])
        pt = Point(cx, cz)
        if any(sm.contains(pt) for sm in skip_manz_polys):
            skip_hist_count += 1

    # Output +2.0m buffered Manzanas polygons for exact runtime 'hist' suppression
    skip_rings = [simplify_ring(sm.exterior.coords) for sm in skip_manz_polys]

    payload = {
        "source": "UrbanLab Qro (Centro_Historico.dxf, Catastro 2016) + DLR WSF3D heights + Esri aerial roof colors",
        "zone": "jardin_zenea_ring1",
        "note": "Piloto de geometría fina en las 9 manzanas construidas alrededor de Jardín Zenea (excluye Jardín Zenea y Plaza Constitución).",
        "transform": tr_meta,
        "keepOsmIndices": keep_indices,
        "replacedHistCount": skip_hist_count,
        "skipHistManzanas": skip_rings,
        "buildings": buildings_out,
    }
    OUT_JSON.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

    # Stats
    total_verts = sum(len(b["p"]) + sum(len(h) for h in b.get("holes", [])) for b in buildings_out)
    total_holes = sum(len(b.get("holes", [])) for b in buildings_out)
    hs = [b["h"] for b in buildings_out]
    print(f"\nBuilt {len(buildings_out)} Catastro footprints ({total_holes} courtyard holes, {total_verts} verts)")
    print(f"Replaced {skip_hist_count} generic 'hist' filler boxes; clipped {clipped_by_keep} lots around kept OSM heroes")
    print(f"Heights: min={min(hs):.1f}m med={np.median(hs):.1f}m max={max(hs):.1f}m")
    print(f"Saved {OUT_JSON} ({OUT_JSON.stat().st_size / 1024:.1f} KB)")

    # Diagnostic preview image
    from PIL import ImageDraw
    X0, X1, Z0, Z1 = -980, -520, -240, 220
    S = 1000
    def pt(gx, gz): return ((gx - X0) / (X1 - X0) * S, (gz - Z0) / (Z1 - Z0) * S)
    img = Image.new("RGB", (S, S), (247, 243, 234))
    draw = ImageDraw.Draw(img, "RGBA")
    for r in city["roads"]:
        pts = [pt(p[0], p[1]) for p in r["p"]]
        if len(pts) >= 2:
            pxw = max(2, int(round(r["w"] * 0.42 * 2 / (X1 - X0) * S)))
            draw.line(pts, fill=(210, 212, 218, 255) if r["k"] != "D" else (232, 224, 205, 255), width=pxw)
    for pk in city["parks"]:
        pts = [pt(p[0], p[1]) for p in pk["p"]]
        if len(pts) >= 3 and any(0 <= a <= S and 0 <= b <= S for a, b in pts):
            draw.polygon(pts, fill=(170, 216, 150, 180), outline=(92, 150, 72, 255))
    for b in buildings_out:
        hx = b["r"].lstrip("#")
        rgb = (int(hx[0:2], 16), int(hx[2:4], 16), int(hx[4:6], 16))
        draw.polygon([pt(x, z) for x, z in b["p"]], fill=(*rgb, 210), outline=(60, 38, 26, 255))
        for hole in b.get("holes", []):
            draw.polygon([pt(x, z) for x, z in hole], fill=(247, 243, 234, 255), outline=(90, 60, 40, 255))
    for idx in keep_indices:
        draw.polygon([pt(x, z) for x, z in city["buildings"][idx]["p"]], fill=(45, 115, 225, 110), outline=(20, 70, 185, 255))
    img.save(PREVIEW_PNG)
    print(f"Saved preview {PREVIEW_PNG}")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Generate public/data/universidad_slice.json for the FULL playable 2.6 km
Av. Universidad x Rio Queretaro corridor (Ezequiel Montes x=-1538 -> BQ culvert x=+911).

Sources (all local, no Google Maps/Places):
- refs/avenida_universidad/osm_corridor_jugable_game.json (ODbL river, bridges, footways, trees)
- public/data/queretaro.json (exact road geometry used by city.ts collisions & traffic)
- refs/avenida_universidad/ortho/universidad_esri_z18.jpg + .json (0.559 m/px canopy detection)
- public/data/urbanlab_*.json & public/data/denue_queretaro.json (zero-overlap audit, AGENTS.md #7)

Projection note:
queretaro.json projects latitude at ~110700 m/deg (WGS84 meridional scale at 20.593 deg),
whereas osm_corridor_jugable_game.json used 111320 m/deg. We convert OSM Z -> game Z with
Z_SCALE = 110700.0 / 111320.0 (verified 0.01-0.03 m accuracy from x=-1538 to x=+881!).
"""

from __future__ import annotations

import glob
import json
import math
from pathlib import Path
from typing import List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image
from shapely.geometry import LineString, Point, Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
Z_SCALE = 110700.0 / 111320.0

SLICE_X_MIN = -1538.0
SLICE_X_MAX = 911.0  # West entrance of layer=-1 culvert 307370645 under Blvd. Bernardo Quintana

# Cross-section metrics (single source of truth shared with universidadSlice.ts)
ROAD_HALF_W = 3.85         # ~7.7 m crisp PBR asphalt carriageway
CURB_W = 0.30
PLANTER_W = 0.72           # Iconic yellow concrete planter curb with fountain grass
PLANTER_H = 0.34
CYCLEWAY_W = 2.15          # Segregated green riverside ciclovia (cycleway:left=track)
ANDADOR_MIN_W = 1.65       # Minimum riverside sidewalk clearance on tighter curves

WATER_HALF_W = 2.55        # ~5.1 m water surface (matches OSM width=5 m)
TRENCH_TOP_HALF_W = 4.85   # ~9.7 m top lip (clears tighter curves smoothly near x=-670)
TRENCH_FLOOR_Y = -3.15
WATER_SURFACE_Y = -2.30

Pt = Tuple[float, float]


def dist(a: Pt, b: Pt) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def smooth_polyline(pts: Sequence[Pt], passes: int = 2, weight: float = 0.25) -> List[Pt]:
    if len(pts) < 3:
        return list(pts)
    cur = list(pts)
    for _ in range(passes):
        nxt = [cur[0]]
        for i in range(1, len(cur) - 1):
            px = cur[i][0] * (1 - 2 * weight) + (cur[i - 1][0] + cur[i + 1][0]) * weight
            pz = cur[i][1] * (1 - 2 * weight) + (cur[i - 1][1] + cur[i + 1][1]) * weight
            nxt.append((px, pz))
        nxt.append(cur[-1])
        cur = nxt
    return cur


def resample_polyline(pts: Sequence[Pt], step: float) -> List[Pt]:
    if len(pts) < 2:
        return list(pts)
    cum = [0.0]
    for i in range(len(pts) - 1):
        cum.append(cum[-1] + dist(pts[i], pts[i + 1]))
    total = cum[-1]
    if total < 1e-4:
        return [pts[0]]
    n = max(2, int(round(total / step)) + 1)
    out: List[Pt] = []
    j = 0
    for k in range(n):
        s = (k / (n - 1)) * total
        while j < len(cum) - 2 and cum[j + 1] < s:
            j += 1
        seg = cum[j + 1] - cum[j]
        t = (s - cum[j]) / seg if seg > 1e-6 else 0.0
        out.append((pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t, pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t))
    return out


def simplify_pts(pts: Sequence[Pt], tol: float = 0.25) -> List[Pt]:
    if len(pts) < 3:
        return list(pts)
    ls = LineString(pts).simplify(tol, preserve_topology=True)
    return [(float(x), float(z)) for x, z in ls.coords]


def clip_by_x(pts: Sequence[Pt], x_min: float, x_max: float) -> List[Pt]:
    ls = LineString(pts)
    box_poly = Polygon([(x_min, -1200.0), (x_max, -1200.0), (x_max, -200.0), (x_min, -200.0)])
    clipped = ls.intersection(box_poly)
    if clipped.is_empty:
        return []
    if clipped.geom_type == "LineString":
        coords = list(clipped.coords)
    else:
        parts = [g for g in getattr(clipped, "geoms", []) if g.geom_type == "LineString"]
        if not parts:
            return []
        coords = list(max(parts, key=lambda g: g.length).coords)
    if coords[0][0] > coords[-1][0]:
        coords.reverse()
    return [(float(x), float(z)) for x, z in coords]


def polyline_normal_at(pts: Sequence[Pt], idx: int) -> Pt:
    if idx == 0:
        dx, dz = pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]
    elif idx == len(pts) - 1:
        dx, dz = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
    else:
        dx, dz = pts[idx + 1][0] - pts[idx - 1][0], pts[idx + 1][1] - pts[idx - 1][1]
    L = math.hypot(dx, dz) or 1.0
    return (-dz / L, dx / L)


def offset_polyline(pts: Sequence[Pt], offset_south: float) -> List[Pt]:
    return [
        (x + polyline_normal_at(pts, i)[0] * offset_south, z + polyline_normal_at(pts, i)[1] * offset_south)
        for i, (x, z) in enumerate(pts)
    ]


def interp_z_at_x(pts: Sequence[Pt], x: float) -> float:
    if x <= pts[0][0]:
        return pts[0][1]
    for i in range(len(pts) - 1):
        x0, z0 = pts[i]
        x1, z1 = pts[i + 1]
        if x0 <= x <= x1 and x1 > x0:
            t = (x - x0) / (x1 - x0)
            return z0 + t * (z1 - z0)
    return pts[-1][1]


def split_line_outside_union(pts: Sequence[Pt], mask_union, min_len: float = 4.0) -> List[List[Pt]]:
    if len(pts) < 2:
        return []
    diff = LineString(pts).difference(mask_union)
    if diff.is_empty:
        return []
    segs: List[List[Pt]] = []
    geoms = [diff] if diff.geom_type == "LineString" else list(getattr(diff, "geoms", []))
    for g in geoms:
        if g.geom_type == "LineString" and g.length >= min_len:
            coords = simplify_pts([(float(x), float(z)) for x, z in g.coords], tol=0.22)
            if len(coords) >= 2:
                segs.append(coords)
    return segs


def r1(pts: Sequence[Pt]) -> List[List[float]]:
    return [[round(float(x), 1), round(float(z), 1)] for x, z in pts]


def r2(pts: Sequence[Pt]) -> List[List[float]]:
    return [[round(float(x), 2), round(float(z), 2)] for x, z in pts]


def get_osm_feature(osm: dict, osm_id: int) -> List[Pt]:
    for feat in osm["features"]:
        if feat.get("osm_id") == osm_id:
            return [(float(x), float(z) * Z_SCALE) for x, z in feat["game_xy"]]
    raise KeyError(f"OSM feature {osm_id} not found")


def merge_ids_west_to_east(osm: dict, ids: Sequence[int]) -> List[Pt]:
    pts: List[Pt] = []
    for oid in ids:
        p = get_osm_feature(osm, oid)
        if p and p[0][0] > p[-1][0]:
            p.reverse()
        pts.extend(p)
    pts.sort(key=lambda p: p[0])
    dedup: List[Pt] = []
    for p in pts:
        if not dedup or abs(p[0] - dedup[-1][0]) + abs(p[1] - dedup[-1][1]) > 0.35:
            dedup.append(p)
    return dedup


def make_spot_yaw(x0: float, z0: float, x1: float, z1: float) -> float:
    return round(-math.atan2(x1 - x0, -(z1 - z0)), 4)


def detect_ortho_canopy_trees(
    ortho_path: Path,
    meta_path: Path,
    park_union,
    river_buf,
    road_buf,
    bridge_buf,
    building_buf,
) -> List[Tuple[float, float, float]]:
    """Detect real green tree canopy peaks across the entire 2.6 km linear park from Esri z18."""
    with open(meta_path) as f:
        meta = json.load(f)
    arr = np.array(Image.open(ortho_path).convert("RGB"), dtype=np.float32)
    x0, z0 = meta["game_at_crop00"]
    sx, sz = meta["scale_m_per_px"]

    h, w, _ = arr.shape
    px0 = max(0, int((SLICE_X_MIN - x0) / sx))
    px1 = min(w, int((SLICE_X_MAX - x0) / sx) + 1)
    py0 = max(0, int((-955.0 / Z_SCALE - z0) / sz))
    py1 = min(h, int((-390.0 / Z_SCALE - z0) / sz) + 1)

    sub = arr[py0:py1, px0:px1]
    r, g, b = sub[:, :, 0], sub[:, :, 1], sub[:, :, 2]
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    exg = 2.0 * g - r - b
    score = np.where((exg > 11.0) & (lum > 10.0) & (lum < 168.0), exg + np.clip(120.0 - lum, 0.0, 60.0) * 0.5, 0.0)

    k = 5
    pad = k // 2
    padded = np.pad(score, pad, mode="constant")
    smooth = np.zeros_like(score)
    for dy in range(k):
        for dx in range(k):
            smooth += padded[dy : dy + score.shape[0], dx : dx + score.shape[1]]
    smooth /= k * k

    candidates: List[Tuple[float, float, float]] = []
    win = 4
    sh, sw = smooth.shape
    for py in range(win, sh - win, 2):
        for px in range(win, sw - win, 2):
            v = float(smooth[py, px])
            if v < 18.0:
                continue
            patch = smooth[py - win : py + win + 1, px - win : px + win + 1]
            if v < float(patch.max()):
                continue
            gx = x0 + (px0 + px) * sx
            gz = (z0 + (py0 + py) * sz) * Z_SCALE
            pt = Point(gx, gz)
            if not park_union.contains(pt):
                continue
            if river_buf.contains(pt) or road_buf.contains(pt) or bridge_buf.contains(pt) or building_buf.contains(pt):
                continue
            candidates.append((v, gx, gz))

    candidates.sort(key=lambda t: -t[0])
    chosen: List[Tuple[float, float, float]] = []
    for v, gx, gz in candidates:
        if any(math.hypot(gx - cx, gz - cz) < 9.5 for _, cx, cz in chosen):
            continue
        chosen.append((v, gx, gz))
    return [(gx, gz, v) for v, gx, gz in chosen]


def main() -> None:
    with open(ROOT / "public/data/queretaro.json") as f:
        q = json.load(f)
    with open(ROOT / "refs/avenida_universidad/osm_corridor_jugable_game.json") as f:
        osm = json.load(f)
    with open(ROOT / "public/data/queretaro_canopy_trees.json") as f:
        canopy_raw = json.load(f)
    with open(ROOT / "public/data/denue_queretaro.json") as f:
        denue = json.load(f)

    # 1. Full 2.6 km river centerline (239908754 west tail + 245912024 + 245912030 up to BQ culvert x=+911)
    river_raw = merge_ids_west_to_east(osm, [239908754, 245912024, 245912030])
    river_clipped_ext = clip_by_x(river_raw, SLICE_X_MIN - 4.0, SLICE_X_MAX)
    river_dense = resample_polyline(river_clipped_ext, 8.0)
    river_smoothed = smooth_polyline(river_dense, passes=2, weight=0.24)
    river_inner = clip_by_x(river_smoothed, SLICE_X_MIN, SLICE_X_MAX)
    river_inner = simplify_pts(river_inner, tol=0.25)
    # Keep exact east culvert tip matching way 245912030 end (910.9, -828.6)
    river_end_raw = river_raw[-1]
    if river_end_raw[0] <= SLICE_X_MAX + 0.5:
        river_inner[-1] = (round(river_end_raw[0], 2), round(river_end_raw[1], 2))
    river_line = LineString(river_inner)

    # BQ culvert portal anchor (facing west into the trench)
    p_end = river_inner[-1]
    p_prev = river_inner[-2]
    cdx = p_end[0] - p_prev[0]
    cdz = p_end[1] - p_prev[1]
    cL = math.hypot(cdx, cdz) or 1.0
    bq_culvert = {
        "x": round(p_end[0], 2),
        "z": round(p_end[1], 2),
        "dirX": round(cdx / cL, 4),
        "dirZ": round(cdz / cL, 4),
        "width": round(TRENCH_TOP_HALF_W * 2.0 + 1.4, 2),
    }

    # 2. Full continuous north & south Av. Universidad carriageways (verified bad_n=0, bad_s=0)
    u_north_ids = [
        307517691, 307517699, 307649592, 1043495747,
        307651001, 892822818, 307652369, 307517686,
        307517703, 892815109, 1084369885, 308668955,
        307517692, 1084516718, 314516174, 307517687, 28692826,
    ]
    u_south_ids = [
        322691825, 1087278796, 308329918, 1552623356,
        1081274825, 307517684, 1084516732, 287776977,
        307651000, 307517697, 307517701, 1094615608,
        1094615607, 307517676, 307517695, 307517670,
        892815114, 307517700,
    ]
    north_raw = merge_ids_west_to_east(osm, u_north_ids)
    south_raw = merge_ids_west_to_east(osm, u_south_ids)
    north_pts = simplify_pts(smooth_polyline(resample_polyline(clip_by_x(north_raw, SLICE_X_MIN - 2.0, SLICE_X_MAX + 2.0), 8.0), 1, 0.16), 0.28)
    south_pts = simplify_pts(smooth_polyline(resample_polyline(clip_by_x(south_raw, SLICE_X_MIN - 2.0, SLICE_X_MAX + 2.0), 8.0), 1, 0.16), 0.28)
    north_line = LineString(north_pts)
    south_line = LineString(south_pts)

    # 3. Real bridges across the entire 2.6 km corridor
    def bridge_from_osm(oid: int, bid: str, name: str, kind: str, width: float, sidewalk_w: float, extend_to_roads: bool = True):
        pts = get_osm_feature(osm, oid)
        if extend_to_roads and len(pts) >= 2:
            # Order north -> south
            if pts[0][1] > pts[-1][1]:
                pts.reverse()
            dx = pts[-1][0] - pts[0][0]
            dz = pts[-1][1] - pts[0][1]
            slope = dx / dz if abs(dz) > 1e-3 else 0.0
            if kind == "vehicular":
                nz_t = interp_z_at_x(north_pts, pts[0][0])
                sz_t = interp_z_at_x(south_pts, pts[-1][0])
                p_n = (pts[0][0] + (nz_t - pts[0][1]) * slope, nz_t)
                p_s = (pts[-1][0] + (sz_t - pts[-1][1]) * slope, sz_t)
                # Keep endpoints only slightly extended if reasonable (< 14 m)
                if dist(p_n, pts[0]) < 14.0:
                    pts = [p_n] + pts
                if dist(p_s, pts[-1]) < 14.0:
                    pts = pts + [p_s]
            else:
                # Pedestrian bridges extend nicely over the trench lip + 2 m
                L = math.hypot(dx, dz) or 1.0
                ux, uz = dx / L, dz / L
                pts = [(pts[0][0] - ux * 2.2, pts[0][1] - uz * 2.2)] + pts[1:-1] + [(pts[-1][0] + ux * 2.2, pts[-1][1] + uz * 2.2)]
        return {
            "id": bid,
            "name": name,
            "kind": kind,
            "width": width,
            "sidewalkW": sidewalk_w,
            "pts": r2(pts),
        }

    # Straight Ezequiel Montes bridge (zero kink)
    ez_raw = sorted(get_osm_feature(osm, 205245552), key=lambda p: p[1])
    ez_slope = (ez_raw[-1][0] - ez_raw[0][0]) / (ez_raw[-1][1] - ez_raw[0][1])
    ez_n_z = interp_z_at_x(north_pts, ez_raw[0][0])
    ez_s_z = interp_z_at_x(south_pts, ez_raw[-1][0])
    ez_pts = [
        (ez_raw[0][0] + (ez_n_z - ez_raw[0][1]) * ez_slope, ez_n_z),
        (ez_raw[-1][0] + (ez_s_z - ez_raw[-1][1]) * ez_slope, ez_s_z),
    ]

    # Corregidora oval east link (3 ways chained)
    corr_link_pts = (
        get_osm_feature(osm, 307652370)
        + get_osm_feature(osm, 307652371)[1:]
        + get_osm_feature(osm, 307617203)[1:]
    )
    corr_link_pts.sort(key=lambda p: p[1])

    # Hero landmark: Puente de los Enamorados (way 307617202)
    enam_pts = sorted(get_osm_feature(osm, 307617202), key=lambda p: p[1])
    enam_ls = LineString(enam_pts)
    riv_hit = enam_ls.intersection(river_line)
    if riv_hit.is_empty:
        enam_mid = enam_ls.interpolate(enam_ls.length * 0.5)
    elif riv_hit.geom_type == "Point":
        enam_mid = riv_hit
    else:
        enam_mid = list(riv_hit.geoms)[0]
    edx = enam_pts[-1][0] - enam_pts[0][0]
    edz = enam_pts[-1][1] - enam_pts[0][1]
    eL = math.hypot(edx, edz) or 1.0
    # GLB span runs along local Z; rotate local +Z -> (edx/eL, edz/eL)
    enam_yaw = math.atan2(edx / eL, edz / eL)
    enamorados_anchor = {
        "x": round(float(enam_mid.x), 2),
        "z": round(float(enam_mid.y), 2),
        "yaw": round(enam_yaw, 4),
        "length": round(float(enam_ls.length), 2),
    }

    bridges = [
        {"id": "ezequiel_montes", "name": "Calle Ezequiel Montes", "kind": "vehicular", "width": 9.2, "sidewalkW": 1.65, "pts": r2(ez_pts)},
        bridge_from_osm(307617191, "enlace_melchor_ocampo", "Retorno Melchor Ocampo", "vehicular", 5.6, 1.0),
        bridge_from_osm(340467714, "melchor_ocampo", "Calle Melchor Ocampo", "vehicular", 8.0, 1.55),
        bridge_from_osm(307617188, "vicente_guerrero", "Calle Vicente Guerrero", "vehicular", 7.4, 1.35),
        bridge_from_osm(239328892, "ped_1153", "Puente Peatonal", "pedestrian", 2.8, 0.0),
        bridge_from_osm(307617199, "ped_1059", "Puente Peatonal", "pedestrian", 2.8, 0.0),
        bridge_from_osm(307617185, "benito_juarez_n", "Calle Benito Juárez Norte", "vehicular", 8.2, 1.45),
        bridge_from_osm(307617181, "corregidora_w", "Avenida Corregidora", "vehicular", 8.6, 1.4, extend_to_roads=False),
        bridge_from_osm(307617182, "corregidora_e", "Avenida Corregidora", "vehicular", 8.6, 1.4, extend_to_roads=False),
        {"id": "corregidora_link", "name": "Enlace Corregidora", "kind": "vehicular", "width": 5.2, "sidewalkW": 0.9, "pts": r2(corr_link_pts)},
        bridge_from_osm(307617197, "ped_755", "Puente Peatonal", "pedestrian", 3.0, 0.0),
        bridge_from_osm(892776609, "ped_347", "Puente Peatonal", "pedestrian", 3.0, 0.0),
        bridge_from_osm(307615335, "gutierrez_najera", "Calle Manuel Gutiérrez Nájera", "vehicular", 8.2, 1.5),
        bridge_from_osm(307615336, "damian_carmona_link_w", "Retorno Damián Carmona", "vehicular", 5.0, 0.8),
        bridge_from_osm(892210673, "damian_carmona_w", "Calle Damián Carmona", "vehicular", 7.6, 1.3),
        bridge_from_osm(307615328, "damian_carmona_e", "Calle Damián Carmona", "vehicular", 7.6, 1.3),
        bridge_from_osm(307615333, "damian_carmona_link_e", "Retorno Damián Carmona", "vehicular", 5.0, 0.8),
        bridge_from_osm(307615326, "mariano_arista", "Avenida Mariano Arista", "vehicular", 8.4, 1.45),
        bridge_from_osm(307615340, "mariano_arista_link", "Retorno Mariano Arista", "vehicular", 5.2, 0.85),
    ]

    # Mask polygons include Puente de los Enamorados hero GLB footprint so railings/trees/planters clear cleanly!
    enam_mask_poly = enam_ls.buffer(3.2, cap_style=2, join_style=2)
    bridge_deck_polys = [enam_mask_poly]
    bridge_clear_polys = [enam_ls.buffer(4.2, cap_style=2, join_style=2)]
    for br in bridges:
        ls = LineString(br["pts"])
        hw = br["width"] * 0.5 + br["sidewalkW"]
        bridge_deck_polys.append(ls.buffer(hw, cap_style=2, join_style=2))
        bridge_clear_polys.append(ls.buffer(hw + 0.7, cap_style=2, join_style=2))
    bridge_union = unary_union(bridge_deck_polys)
    bridge_clear_union = unary_union(bridge_clear_polys)

    # 4. Trench polygon for city.ts watertight cutout (from x=-1536.5 to x=+910.2)
    trench_lip_n = offset_polyline(river_inner, -(TRENCH_TOP_HALF_W - 0.12))
    trench_lip_s = offset_polyline(river_inner, +(TRENCH_TOP_HALF_W - 0.12))
    trench_poly_raw = trench_lip_n + list(reversed(trench_lip_s))
    trench_clip_box = Polygon([
        (SLICE_X_MIN + 1.5, -960.0),
        (river_inner[-1][0] - 0.4, -960.0),
        (river_inner[-1][0] - 0.4, -390.0),
        (SLICE_X_MIN + 1.5, -390.0),
    ])
    trench_geom = Polygon(trench_poly_raw).buffer(0).intersection(trench_clip_box).simplify(0.28, preserve_topology=True)
    if trench_geom.geom_type != "Polygon":
        trench_geom = max(trench_geom.geoms, key=lambda g: g.area)
    trench_poly = [(round(float(x), 1), round(float(z), 1)) for x, z in list(trench_geom.exterior.coords)[:-1]]

    # Outer corridor polygon suppressing legacy blocky icosahedron trees in city.ts
    north_outer = offset_polyline(north_pts, -(ROAD_HALF_W + 6.5))
    south_outer = offset_polyline(south_pts, +(ROAD_HALF_W + 5.5))
    corridor_raw = clip_by_x(north_outer, SLICE_X_MIN, SLICE_X_MAX) + list(reversed(clip_by_x(south_outer, SLICE_X_MIN, SLICE_X_MAX)))
    corridor_geom = Polygon(corridor_raw).buffer(0).simplify(0.5, preserve_topology=True)
    skip_tree_poly = [(round(float(x), 1), round(float(z), 1)) for x, z in list(corridor_geom.exterior.coords)[:-1]]

    # 5. Collect ALL existing buildings across queretaro.json + 7 urbanlab_*.json for zero-overlap audit
    q_buildings = []
    for i, b in enumerate(q["buildings"]):
        if len(b["p"]) >= 3:
            p = Polygon(b["p"]).buffer(0)
            if p.area > 0.5:
                q_buildings.append((i, b.get("t", ""), b.get("n", ""), p))

    ul_buildings = []
    for upath in sorted(glob.glob(str(ROOT / "public/data/urbanlab_*.json"))):
        with open(upath) as f:
            ud = json.load(f)
        nm = Path(upath).name
        for j, ub in enumerate(ud["buildings"]):
            if len(ub["p"]) >= 3:
                p = Polygon(ub["p"]).buffer(0)
                if p.area > 0.5:
                    ul_buildings.append((nm, j, p))

    nearby_buildings = [
        p for _, _, _, p in q_buildings
        if p.bounds[2] >= SLICE_X_MIN - 20 and p.bounds[0] <= SLICE_X_MAX + 20 and p.bounds[3] >= -960 and p.bounds[1] <= -380
    ] + [
        p for _, _, p in ul_buildings
        if p.bounds[2] >= SLICE_X_MIN - 20 and p.bounds[0] <= SLICE_X_MAX + 20 and p.bounds[3] >= -960 and p.bounds[1] <= -380
    ]
    building_union = unary_union(nearby_buildings).buffer(1.2) if nearby_buildings else Polygon()

    trench_q_overlaps = [(i, round(p.intersection(trench_geom).area, 2)) for i, _, _, p in q_buildings if p.intersects(trench_geom) and p.intersection(trench_geom).area > 0.5]
    trench_ul_overlaps = [(nm, j, round(p.intersection(trench_geom).area, 2)) for nm, j, p in ul_buildings if p.intersects(trench_geom) and p.intersection(trench_geom).area > 0.5]
    denue_overlaps = [
        s["n"] for s in denue["stores"]
        if SLICE_X_MIN <= s["x"] <= SLICE_X_MAX and -960 <= s["z"] <= -390 and trench_geom.contains(Point(s["x"], s["z"]))
    ]

    # 6. Segregated riverside green ciclovia (cycleway:left=track) & yellow planter curb
    north_inner_clip = clip_by_x(north_pts, SLICE_X_MIN, SLICE_X_MAX)
    south_inner_clip = clip_by_x(south_pts, SLICE_X_MIN, SLICE_X_MAX)
    planter_offset = ROAD_HALF_W + CURB_W + PLANTER_W * 0.5
    cycle_offset = ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.5

    n_planter_raw = offset_polyline(north_inner_clip, +planter_offset)
    n_cycle_raw = offset_polyline(north_inner_clip, +cycle_offset)
    s_planter_raw = offset_polyline(south_inner_clip, -planter_offset)
    s_cycle_raw = offset_polyline(south_inner_clip, -cycle_offset)

    # Group tightly paired bridge clusters cleanly so no stub cycleway/planter sits between twin spans
    veh_masks = []
    for br in bridges:
        if br["kind"] == "vehicular":
            veh_masks.append(LineString(br["pts"]).buffer(br["width"] * 0.5 + 0.55, cap_style=2, join_style=2))
    # Bridge cluster hull for Melchor Ocampo pair, Corregidora oval, Damian Carmona cluster, Mariano Arista pair
    pair_groups = [
        ["enlace_melchor_ocampo", "melchor_ocampo"],
        ["corregidora_w", "corregidora_e", "corregidora_link"],
        ["damian_carmona_link_w", "damian_carmona_w", "damian_carmona_e", "damian_carmona_link_e"],
        ["mariano_arista", "mariano_arista_link"],
    ]
    br_by_id = {b["id"]: b for b in bridges}
    cluster_hulls = []
    for grp in pair_groups:
        polys = [LineString(br_by_id[g]["pts"]).buffer(br_by_id[g]["width"] * 0.5 + 0.6, cap_style=2, join_style=2) for g in grp if g in br_by_id]
        if polys:
            cluster_hulls.append(unary_union(polys).convex_hull)

    cross_mask = unary_union(veh_masks + cluster_hulls)
    no_cycle_mask = unary_union([cross_mask, trench_geom.buffer(ANDADOR_MIN_W + 0.15)])
    no_planter_mask = unary_union([cross_mask, trench_geom.buffer(ANDADOR_MIN_W + CYCLEWAY_W * 0.95)])

    cycleway_segs = []
    for side, raw in (("north", n_cycle_raw), ("south", s_cycle_raw)):
        for seg in split_line_outside_union(raw, no_cycle_mask, min_len=9.0):
            cycleway_segs.append({"side": side, "width": CYCLEWAY_W, "pts": r1(seg)})

    planter_segs = []
    for side, raw in (("north", n_planter_raw), ("south", s_planter_raw)):
        for seg in split_line_outside_union(raw, no_planter_mask, min_len=9.0):
            planter_segs.append({"side": side, "width": PLANTER_W, "height": PLANTER_H, "pts": r1(seg)})

    # 7. Stone parapet walls (pretil) with ochre coping & wrought-iron railings
    parapet_offset = TRENCH_TOP_HALF_W + 0.16
    parapet_n_raw = offset_polyline(river_inner, -parapet_offset)
    parapet_s_raw = offset_polyline(river_inner, +parapet_offset)
    parapet_segs = []
    for side, raw in (("north", parapet_n_raw), ("south", parapet_s_raw)):
        for seg in split_line_outside_union(raw, bridge_union, min_len=3.0):
            parapet_segs.append({"side": side, "pts": r1(seg)})

    # 8. Linear park polygons between river parapet and cycleways
    n_park_river = offset_polyline(river_inner, -(TRENCH_TOP_HALF_W + 0.2))
    n_park_road = offset_polyline(north_inner_clip, +(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.05))
    north_park_poly = Polygon(n_park_road + list(reversed(n_park_river))).buffer(0)

    s_park_river = offset_polyline(river_inner, +(TRENCH_TOP_HALF_W + 0.2))
    s_park_road = offset_polyline(south_inner_clip, -(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.05))
    south_park_poly = Polygon(s_park_river + list(reversed(s_park_road))).buffer(0)

    east_of_ez = Polygon([
        (ez_pts[0][0] + 1.0, ez_pts[0][1] - 20.0),
        (SLICE_X_MAX, -960.0),
        (SLICE_X_MAX, -380.0),
        (ez_pts[-1][0] + 1.0, ez_pts[-1][1] + 20.0),
    ])

    north_park_clean = (
        north_park_poly.intersection(east_of_ez)
        .difference(bridge_union)
        .difference(trench_geom.buffer(0.1))
        .difference(north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W - 0.15))
    )
    south_park_clean = (
        south_park_poly.intersection(east_of_ez)
        .difference(bridge_union)
        .difference(trench_geom.buffer(0.1))
        .difference(south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W - 0.15))
    )

    def geom_to_polys(g) -> List[List[List[float]]]:
        out = []
        geoms = [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))
        for pg in geoms:
            if pg.geom_type == "Polygon" and pg.area >= 22.0:
                pg = pg.simplify(0.32, preserve_topology=True)
                ext = list(pg.exterior.coords)[:-1]
                if len(ext) >= 3:
                    out.append(r1(ext))
        return out

    park_polys = [{"side": "north", "pts": pts} for pts in geom_to_polys(north_park_clean)] + [
        {"side": "south", "pts": pts} for pts in geom_to_polys(south_park_clean)
    ]

    # 9. Riverside concrete paver andadores + real OSM park walkways
    footways = []
    andador_mask = unary_union([bridge_union, north_line.buffer(ROAD_HALF_W + 0.6), south_line.buffer(ROAD_HALF_W + 0.6)])
    for side, raw, width in (
        ("north", offset_polyline(river_inner, -(TRENCH_TOP_HALF_W + 1.25)), 1.85),
        ("south", offset_polyline(river_inner, +(TRENCH_TOP_HALF_W + 1.35)), 2.2),
    ):
        for seg in split_line_outside_union(raw, andador_mask, min_len=5.0):
            footways.append({"source": "andador", "side": side, "width": width, "pts": r1(seg)})

    # Plus curving OSM park walkways strictly inside the linear park
    clip_park_mask = unary_union([
        bridge_union,
        trench_geom.buffer(0.8),
        north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.4),
        south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.4),
    ])
    for feat in osm["features"]:
        if feat.get("osm_type") != "way":
            continue
        hw = feat.get("tags", {}).get("highway")
        if hw not in ("footway", "path"):
            continue
        if feat.get("tags", {}).get("bridge") == "yes":
            continue
        pts = [(float(x), float(z) * Z_SCALE) for x, z in feat["game_xy"]]
        if not any(SLICE_X_MIN <= x <= SLICE_X_MAX for x, z in pts):
            continue
        # Only keep longer park paths (>= 18 m) to keep JSON super lean
        if len(pts) < 2 or LineString(pts).length < 18.0:
            continue
        ls_clip = LineString(pts).intersection(unary_union([north_park_clean, south_park_clean]))
        if ls_clip.is_empty:
            continue
        geoms = [ls_clip] if ls_clip.geom_type == "LineString" else list(getattr(ls_clip, "geoms", []))
        for g in geoms:
            if g.geom_type == "LineString" and g.length >= 16.0:
                for seg in split_line_outside_union(list(g.coords), clip_park_mask, min_len=14.0):
                    footways.append({"source": "osm", "side": "park", "width": 1.85, "pts": r1(seg)})

    # 10. Real canopy trees across full 2.6 km (target ~260-320 instanced mid-poly trees!)
    road_clear_buf = unary_union([
        north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.25),
        south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.25),
    ])
    river_tree_buf = river_line.buffer(TRENCH_TOP_HALF_W + 0.28)
    safe_park = unary_union([north_park_clean, south_park_clean]).buffer(0.15)

    ortho_trees = detect_ortho_canopy_trees(
        ROOT / "refs/avenida_universidad/ortho/universidad_esri_z18.jpg",
        ROOT / "refs/avenida_universidad/ortho/universidad_esri_z18.json",
        park_union=safe_park,
        river_buf=river_tree_buf,
        road_buf=road_clear_buf,
        bridge_buf=bridge_clear_union,
        building_buf=building_union,
    )

    trees: List[dict] = []
    rng = np.random.default_rng(20261225)

    def can_place_tree(x: float, z: float, min_gap: float = 8.0, strict_bank: bool = False) -> bool:
        if x < SLICE_X_MIN + 4.0 or x > SLICE_X_MAX - 6.0:
            return False
        pt = Point(x, z)
        if not strict_bank and not safe_park.contains(pt):
            return False
        if strict_bank and not safe_park.buffer(1.2).contains(pt):
            return False
        if river_tree_buf.contains(pt) or road_clear_buf.contains(pt) or bridge_clear_union.contains(pt) or building_union.contains(pt):
            return False
        for t in trees:
            if abs(x - t["x"]) < min_gap and abs(z - t["z"]) < min_gap and math.hypot(x - t["x"], z - t["z"]) < min_gap:
                return False
        return True

    # A. Riverbank weeping willows + occasional shade laurels & spring jacarandas along full 2.6 km!
    n_riv_len = river_line.length
    for side_sign, side_name in ((-1.0, "north"), (+1.0, "south")):
        d = 9.0 if side_sign < 0 else 5.0
        while d < n_riv_len - 10.0:
            p = river_line.interpolate(d)
            p2 = river_line.interpolate(min(n_riv_len, d + 1.0))
            tx, tz = p2.x - p.x, p2.y - p.y
            tl = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / tl, tx / tl
            bank_off = TRENCH_TOP_HALF_W + (0.95 if side_sign < 0 else 1.25)
            wx = p.x + nx * side_sign * bank_off
            wz = p.y + nz * side_sign * bank_off
            if can_place_tree(wx, wz, min_gap=8.8, strict_bank=True):
                inward_x, inward_z = -nx * side_sign, -nz * side_sign
                roll = float(rng.random())
                if roll < 0.56:
                    sp = "willow"
                    yaw = math.atan2(-inward_x, -inward_z) + float(rng.uniform(-0.30, 0.30))
                elif roll < 0.87:
                    sp = "laurel"
                    yaw = float(rng.uniform(0.0, math.tau))
                else:
                    sp = "jacaranda"
                    yaw = float(rng.uniform(0.0, math.tau))
                trees.append({
                    "x": round(wx, 1),
                    "z": round(wz, 1),
                    "species": sp,
                    "scale": round(float(rng.uniform(0.84, 1.18)), 2),
                    "yaw": round(yaw, 2),
                    "bank": side_name,
                })
            d += float(rng.uniform(10.0, 14.5))

    # B. Real Esri z18 detected canopy crowns across all 2.6 km!
    for idx, (gx, gz, _score) in enumerate(ortho_trees):
        if not can_place_tree(gx, gz, min_gap=8.5):
            continue
        sp = "jacaranda" if (idx % 5 == 2) else ("willow" if river_line.distance(Point(gx, gz)) < TRENCH_TOP_HALF_W + 2.8 else "laurel")
        trees.append({
            "x": round(gx, 1),
            "z": round(gz, 1),
            "species": sp,
            "scale": round(float(rng.uniform(0.88, 1.22)), 2),
            "yaw": round(float(rng.uniform(0.0, math.tau)), 2),
            "bank": "north" if gz < interp_z_at_x(river_inner, gx) else "south",
        })

    # C. OSM natural=tree & existing canopy JSON points strictly inside linear park
    osm_tree_pts = [
        (float(f["game_xy"][0][0]), float(f["game_xy"][0][1]) * Z_SCALE)
        for f in osm["features"]
        if f.get("tags", {}).get("natural") == "tree"
    ]
    canopy_list = canopy_raw.get("trees", canopy_raw) if isinstance(canopy_raw, dict) else canopy_raw
    for gx, gz in osm_tree_pts + [(float(p[0]), float(p[1])) for p in canopy_list]:
        if can_place_tree(gx, gz, min_gap=8.0):
            trees.append({
                "x": round(gx, 1),
                "z": round(gz, 1),
                "species": "laurel",
                "scale": round(float(rng.uniform(0.92, 1.18)), 2),
                "yaw": round(float(rng.uniform(0.0, math.tau)), 2),
                "bank": "north" if gz < interp_z_at_x(river_inner, gx) else "south",
            })

    # D. Curated park shade fill in wider linear park pockets AND narrow bank strips (target ~240-310 trees!)
    for side_sign, side_name in ((+1.0, "south"), (-1.0, "north")):
        x_scan = SLICE_X_MIN + 10.0
        while x_scan < SLICE_X_MAX - 10.0 and len(trees) < 310:
            rz = interp_z_at_x(river_inner, x_scan)
            nz_r = interp_z_at_x(north_pts, x_scan)
            sz_r = interp_z_at_x(south_pts, x_scan)
            if side_sign > 0:
                z_lo = rz + TRENCH_TOP_HALF_W + 0.9
                z_hi = sz_r - (ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.35)
            else:
                z_lo = nz_r + (ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.35)
                z_hi = rz - TRENCH_TOP_HALF_W - 0.9
            if z_hi - z_lo > 0.4:
                tz = (z_lo + z_hi) * 0.5 + float(rng.uniform(-0.32, 0.32)) * (z_hi - z_lo)
                if can_place_tree(x_scan, tz, min_gap=8.2, strict_bank=True):
                    sp = "jacaranda" if rng.random() < 0.24 else ("willow" if abs(tz - rz) < TRENCH_TOP_HALF_W + 2.2 else "laurel")
                    yaw = (
                        math.atan2(0.0, side_sign) + float(rng.uniform(-0.3, 0.3))
                        if sp == "willow"
                        else float(rng.uniform(0.0, math.tau))
                    )
                    trees.append({
                        "x": round(x_scan, 1),
                        "z": round(tz, 1),
                        "species": sp,
                        "scale": round(float(rng.uniform(0.84, 1.20)), 2),
                        "yaw": round(yaw, 2),
                        "bank": side_name,
                    })
            x_scan += float(rng.uniform(8.0, 12.5))

    # 11. Colonial twin-arm lampposts, benches & stone bollards
    lamps: List[dict] = []
    for side_sign, side_name in ((-1.0, "north"), (+1.0, "south")):
        d = 12.0 if side_sign < 0 else 28.0
        while d < n_riv_len - 12.0:
            p = river_line.interpolate(d)
            p2 = river_line.interpolate(min(n_riv_len, d + 1.0))
            tx, tz = p2.x - p.x, p2.y - p.y
            tl = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / tl, tx / tl
            lx = p.x + nx * side_sign * (TRENCH_TOP_HALF_W + 0.72)
            lz = p.y + nz * side_sign * (TRENCH_TOP_HALF_W + 0.72)
            pt = Point(lx, lz)
            if (
                SLICE_X_MIN + 4.0 <= lx <= SLICE_X_MAX - 6.0
                and not bridge_clear_union.contains(pt)
                and not road_clear_buf.contains(pt)
                and not any(abs(lx - t["x"]) < 2.2 and abs(lz - t["z"]) < 2.2 for t in trees)
            ):
                lamps.append({"x": round(lx, 1), "z": round(lz, 1), "yaw": round(math.atan2(-tx / tl, -tz / tl), 2), "bank": side_name})
            d += 38.0

    benches: List[dict] = []
    for side_sign, side_name in ((+1.0, "south"), (-1.0, "north")):
        d = 22.0
        while d < n_riv_len - 14.0:
            p = river_line.interpolate(d)
            p2 = river_line.interpolate(min(n_riv_len, d + 1.0))
            tx, tz = p2.x - p.x, p2.y - p.y
            tl = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / tl, tx / tl
            off = TRENCH_TOP_HALF_W + (3.65 if side_sign > 0 else 2.25)
            bx = p.x + nx * side_sign * off
            bz = p.y + nz * side_sign * off
            pt = Point(bx, bz)
            if (
                SLICE_X_MIN + 6.0 <= bx <= SLICE_X_MAX - 10.0
                and safe_park.contains(pt)
                and not bridge_clear_union.contains(pt)
                and not road_clear_buf.contains(pt)
                and not any(abs(bx - t["x"]) < 2.4 and abs(bz - t["z"]) < 2.4 for t in trees)
                and not any(abs(bx - l["x"]) < 2.0 and abs(bz - l["z"]) < 2.0 for l in lamps)
            ):
                face_x, face_z = -nx * side_sign, -nz * side_sign
                benches.append({"x": round(bx, 1), "z": round(bz, 1), "yaw": round(math.atan2(-face_x, -face_z), 2), "bank": side_name})
            d += 46.0

    bollards: List[dict] = []
    for br in bridges:
        if br["kind"] != "vehicular":
            continue
        bls = LineString(br["pts"])
        hw = br["width"] * 0.5 + br["sidewalkW"] + 0.55
        dx = br["pts"][-1][0] - br["pts"][0][0]
        dz = br["pts"][-1][1] - br["pts"][0][1]
        L = math.hypot(dx, dz) or 1.0
        px, pz = -dz / L, dx / L
        for t_in in (0.20, 0.80):
            mp = bls.interpolate(t_in * bls.length)
            for sgn in (-1.0, 1.0):
                bx = mp.x + px * sgn * (hw + 0.25)
                bz = mp.y + pz * sgn * (hw + 0.25)
                pt = Point(bx, bz)
                if not north_line.buffer(ROAD_HALF_W + 0.5).contains(pt) and not south_line.buffer(ROAD_HALF_W + 0.5).contains(pt):
                    bollards.append({"x": round(bx, 1), "z": round(bz, 1), "bridge": br["id"]})

    # Also 2 bollard pairs flanking Puente de los Enamorados entrances
    for end_pt in (enam_pts[0], enam_pts[-1]):
        px, pz = -edz / eL, edx / eL
        for sgn in (-1.0, 1.0):
            bx, bz = end_pt[0] + px * sgn * 2.2, end_pt[1] + pz * sgn * 2.2
            pt = Point(bx, bz)
            if not north_line.buffer(ROAD_HALF_W + 0.4).contains(pt) and not south_line.buffer(ROAD_HALF_W + 0.4).contains(pt):
                bollards.append({"x": round(bx, 1), "z": round(bz, 1), "bridge": "puente_enamorados"})

    # 12. Quick-jump teleport spots (all strictly centered on drivable carriageways!)
    def road_spot(x_pos: float, look_dx: float = 70.0):
        z_pos = interp_z_at_x(south_pts, x_pos)
        lx = x_pos + look_dx
        lz = interp_z_at_x(south_pts, lx)
        return {"x": round(x_pos, 2), "z": round(z_pos, 2), "yaw": make_spot_yaw(x_pos, z_pos, lx, lz)}

    spots = {
        "universidad": road_spot(-1482.0, 72.0),
        "univ-corregidora": road_spot(-962.0, 68.0),
        "univ-enamorados": road_spot(-505.0, 62.0),
        "univ-bq": road_spot(842.0, 68.0),
    }

    # Estimate grass tufts count generated client-side from planterCurbs (~0.95m spacing)
    est_tufts = sum(max(0, int(LineString(ps["pts"]).length / 0.95) - 1) for ps in planter_segs)

    # Audits
    tree_road_v = sum(1 for t in trees if north_line.buffer(ROAD_HALF_W + 0.4).contains(Point(t["x"], t["z"])) or south_line.buffer(ROAD_HALF_W + 0.4).contains(Point(t["x"], t["z"])))
    tree_bldg_v = sum(1 for t in trees if building_union.contains(Point(t["x"], t["z"])))
    tree_bridge_v = sum(1 for t in trees if bridge_union.contains(Point(t["x"], t["z"])))

    out = {
        "id": "universidad_full_corridor",
        "label": "Av. Universidad · Río Querétaro (2.6 km, 2024–2026)",
        "bounds": {"xMin": SLICE_X_MIN, "xMax": SLICE_X_MAX},
        "zScaleFromOsm": round(Z_SCALE, 8),
        "defaultView": spots["universidad"],
        "spots": spots,
        "bqCulvert": bq_culvert,
        "enamoradosAnchor": enamorados_anchor,
        "crossSection": {
            "roadHalfW": ROAD_HALF_W,
            "curbW": CURB_W,
            "planterW": PLANTER_W,
            "planterH": PLANTER_H,
            "cyclewayW": CYCLEWAY_W,
            "waterHalfW": WATER_HALF_W,
            "trenchTopHalfW": TRENCH_TOP_HALF_W,
            "trenchFloorY": TRENCH_FLOOR_Y,
            "waterSurfaceY": WATER_SURFACE_Y,
        },
        "riverPts": r1(river_inner),
        "riverPtsExtended": r1(river_inner),
        "trenchPoly": r1(trench_poly),
        "skipTreePoly": r1(skip_tree_poly),
        "northRoad": r1(north_pts),
        "southRoad": r1(south_pts),
        "bridges": bridges,
        "cycleways": cycleway_segs,
        "planterCurbs": planter_segs,
        "parapets": parapet_segs,
        "parkPolys": park_polys,
        "footways": footways,
        "trees": trees,
        "lamps": lamps,
        "benches": benches,
        "bollards": bollards,
        "grassTufts": [],  # Generated procedurally from planterCurbs in universidadSlice.ts to keep JSON compact!
        "audit": {
            "riverLengthM": round(river_line.length, 1),
            "trenchAreaM2": round(trench_geom.area, 1),
            "trenchOverlapsQueretaro": trench_q_overlaps,
            "trenchOverlapsUrbanLab": trench_ul_overlaps,
            "trenchOverlapsDenue": denue_overlaps,
            "bridgeCount": len(bridges),
            "vehicularBridgeCount": sum(1 for b in bridges if b["kind"] == "vehicular"),
            "pedestrianBridgeCount": sum(1 for b in bridges if b["kind"] == "pedestrian"),
            "cyclewaySegmentCount": len(cycleway_segs),
            "planterSegmentCount": len(planter_segs),
            "treeCount": len(trees),
            "treeCountsBySpecies": {sp: sum(1 for t in trees if t["species"] == sp) for sp in ("willow", "laurel", "jacaranda")},
            "orthoCanopyDetected": len(ortho_trees),
            "treeRoadViolations": tree_road_v,
            "treeBuildingViolations": tree_bldg_v,
            "treeBridgeViolations": tree_bridge_v,
            "lampCount": len(lamps),
            "benchCount": len(benches),
            "bollardCount": len(bollards),
            "estimatedGrassTufts": est_tufts,
        },
    }

    out_path = ROOT / "public/data/universidad_slice.json"
    with open(out_path, "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))

    kb = out_path.stat().st_size / 1024
    print(f"Wrote {out_path} ({kb:.1f} KB)")
    print("Audit:", json.dumps(out["audit"], indent=2))
    print("Spots:", json.dumps(spots, indent=2))
    print("enamoradosAnchor:", enamorados_anchor)
    print("bqCulvert:", bq_culvert)
    assert kb < 450, f"JSON too big: {kb:.1f} KB"
    assert len(trench_q_overlaps) == 0, f"Trench overlaps queretaro: {trench_q_overlaps}"
    assert len(trench_ul_overlaps) == 0, f"Trench overlaps urbanlab: {trench_ul_overlaps}"
    assert len(denue_overlaps) == 0, f"Trench overlaps denue: {denue_overlaps}"
    assert tree_road_v == 0, f"Tree road violations: {tree_road_v}"
    assert tree_bldg_v == 0, f"Tree building violations: {tree_bldg_v}"
    assert tree_bridge_v == 0, f"Tree bridge violations: {tree_bridge_v}"
    print("ALL FULL-CORRIDOR ZERO-OVERLAP CHECKS PASSED!")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""
Generate public/data/universidad_slice.json for the Av. Universidad x Ezequiel Montes
Vertical Slice (2024-2026 configuration, Stylized Realism + Mid-Poly + PBR).

Sources (all local, no Google Maps/Places):
- refs/avenida_universidad/osm_corridor_jugable_game.json (ODbL river, bridges, footways, trees)
- public/data/queretaro.json (exact road geometry used by city.ts collisions & traffic)
- refs/avenida_universidad/ortho/universidad_esri_z18.jpg + .json (0.559 m/px canopy detection)
- refs/avenida_universidad/corridor_metrics.json (DEM slope check)
- public/data/urbanlab_*.json & public/data/denue_queretaro.json (zero-overlap audit, AGENTS.md #7)

Projection note:
queretaro.json projects latitude at ~110700 m/deg (WGS84 meridional scale at 20.593 deg),
whereas osm_corridor_jugable_game.json used 111320 m/deg. We convert OSM Z -> game Z with
Z_SCALE = 110700.0 / 111320.0 so every river, bridge, footway, and tree aligns sub-meter
with queretaro.json and UrbanLab footprints.
"""

from __future__ import annotations

import glob
import json
import math
from pathlib import Path
from typing import Iterable, List, Optional, Sequence, Tuple

import numpy as np
from PIL import Image
from shapely.geometry import LineString, MultiPoint, Point, Polygon
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
Z_SCALE = 110700.0 / 111320.0

SLICE_X_MIN = -1538.0
SLICE_X_MAX = -1310.0

# Single source of truth for cross-section dimensions (meters)
ROAD_HALF_W = 3.85         # ~7.7 m crisp PBR asphalt carriageway (matches queretaro w=9.0 * 0.42 = 3.78 + curb)
CURB_W = 0.30              # Outer sidewalk curb apron
PLANTER_W = 0.72           # Iconic yellow-painted concrete planter curb with fountain grass
PLANTER_H = 0.34
CYCLEWAY_W = 2.15          # Segregated green riverside ciclovia (cycleway:left=track)
ANDADOR_MIN_W = 1.95       # Minimum riverside concrete paver sidewalk on narrow north bank

WATER_HALF_W = 2.55        # ~5.1 m water surface (matches OSM width=5 m)
TRENCH_TOP_HALF_W = 5.05   # ~10.1 m top lip of stone-walled channel
TRENCH_FLOOR_Y = -3.15     # Relative to local sampleY
WATER_SURFACE_Y = -2.30    # Relative to local sampleY

Pt = Tuple[float, float]


def dist(a: Pt, b: Pt) -> float:
    return math.hypot(a[0] - b[0], a[1] - b[1])


def polyline_length(pts: Sequence[Pt]) -> float:
    return sum(dist(pts[i], pts[i + 1]) for i in range(len(pts) - 1))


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


def clip_by_x(pts: Sequence[Pt], x_min: float, x_max: float) -> List[Pt]:
    """Clip a generally west-to-east polyline strictly to [x_min, x_max]."""
    ls = LineString(pts)
    box_poly = Polygon([(x_min, -900.0), (x_max, -900.0), (x_max, -200.0), (x_min, -200.0)])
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
    """Return unit normal pointing SOUTH (+Z) for a west->east polyline."""
    if idx == 0:
        dx, dz = pts[1][0] - pts[0][0], pts[1][1] - pts[0][1]
    elif idx == len(pts) - 1:
        dx, dz = pts[-1][0] - pts[-2][0], pts[-1][1] - pts[-2][1]
    else:
        dx, dz = pts[idx + 1][0] - pts[idx - 1][0], pts[idx + 1][1] - pts[idx - 1][1]
    L = math.hypot(dx, dz) or 1.0
    # Tangent (dx/L, dz/L) pointing east (+X): south (+Z) normal is (-dz/L, +dx/L)
    return (-dz / L, dx / L)


def offset_polyline(pts: Sequence[Pt], offset_south: float) -> List[Pt]:
    out: List[Pt] = []
    for i, (x, z) in enumerate(pts):
        nx, nz = polyline_normal_at(pts, i)
        out.append((x + nx * offset_south, z + nz * offset_south))
    return out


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


def split_line_outside_union(pts: Sequence[Pt], mask_union, min_len: float = 2.0) -> List[List[Pt]]:
    if len(pts) < 2:
        return []
    diff = LineString(pts).difference(mask_union)
    if diff.is_empty:
        return []
    segs: List[List[Pt]] = []
    geoms = [diff] if diff.geom_type == "LineString" else list(getattr(diff, "geoms", []))
    for g in geoms:
        if g.geom_type == "LineString" and g.length >= min_len:
            coords = [(round(float(x), 2), round(float(z), 2)) for x, z in g.coords]
            if len(coords) >= 2:
                segs.append(coords)
    return segs


def r2(pts: Sequence[Pt]) -> List[List[float]]:
    return [[round(float(x), 2), round(float(z), 2)] for x, z in pts]


def get_osm_feature(osm: dict, osm_id: int) -> List[Pt]:
    for feat in osm["features"]:
        if feat.get("osm_id") == osm_id:
            return [(float(x), float(z) * Z_SCALE) for x, z in feat["game_xy"]]
    raise KeyError(f"OSM feature {osm_id} not found")


def merge_west_to_east(polylines: Sequence[Sequence[Pt]]) -> List[Pt]:
    pts: List[Pt] = []
    for pl in polylines:
        p = list(pl)
        if p and p[0][0] > p[-1][0]:
            p.reverse()
        pts.extend(p)
    pts.sort(key=lambda p: p[0])
    dedup: List[Pt] = []
    for p in pts:
        if not dedup or dist(p, dedup[-1]) > 0.25:
            dedup.append(p)
    return dedup


def detect_ortho_canopy_trees(
    ortho_path: Path,
    meta_path: Path,
    park_union,
    river_buf,
    road_buf,
    bridge_buf,
    building_buf,
) -> List[Tuple[float, float, float]]:
    """Detect real green tree canopy centers inside the linear park from Esri z18 (0.559 m/px)."""
    with open(meta_path) as f:
        meta = json.load(f)
    arr = np.array(Image.open(ortho_path).convert("RGB"), dtype=np.float32)
    x0, z0 = meta["game_at_crop00"]
    sx, sz = meta["scale_m_per_px"]

    h, w, _ = arr.shape
    px0 = max(0, int((SLICE_X_MIN - x0) / sx))
    px1 = min(w, int((SLICE_X_MAX - x0) / sx) + 1)
    py0 = max(0, int((-605.0 / Z_SCALE - z0) / sz))
    py1 = min(h, int((-390.0 / Z_SCALE - z0) / sz) + 1)

    sub = arr[py0:py1, px0:px1]
    r, g, b = sub[:, :, 0], sub[:, :, 1], sub[:, :, 2]
    # Excess-green vegetation score weighted toward lush dark-green tree crowns (avoid bright lawns)
    lum = 0.299 * r + 0.587 * g + 0.114 * b
    exg = 2.0 * g - r - b
    score = np.where((exg > 16.0) & (lum > 18.0) & (lum < 155.0), exg + np.clip(110.0 - lum, 0.0, 50.0) * 0.45, 0.0)

    # Smooth slightly (~2.8 m box kernel = 5x5 px) for canopy peaks
    k = 5
    pad = k // 2
    padded = np.pad(score, pad, mode="constant")
    smooth = np.zeros_like(score)
    for dy in range(k):
        for dx in range(k):
            smooth += padded[dy : dy + score.shape[0], dx : dx + score.shape[1]]
    smooth /= k * k

    # Find local maxima above threshold inside candidate linear park
    candidates: List[Tuple[float, float, float]] = []
    win = 4
    sh, sw = smooth.shape
    for py in range(win, sh - win, 2):
        for px in range(win, sw - win, 2):
            v = float(smooth[py, px])
            if v < 24.0:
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
        if any(math.hypot(gx - cx, gz - cz) < 6.8 for _, cx, cz in chosen):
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
    with open(ROOT / "refs/avenida_universidad/corridor_metrics.json") as f:
        metrics = json.load(f)

    # 1. Exact river centerline (239908754 + 245912024 + 245912030), smoothed slightly & resampled ~6 m
    river_raw = merge_west_to_east([
        get_osm_feature(osm, 239908754),
        get_osm_feature(osm, 245912024),
        get_osm_feature(osm, 245912030),
    ])
    river_clipped_ext = clip_by_x(river_raw, SLICE_X_MIN - 8.0, SLICE_X_MAX + 8.0)
    river_dense = resample_polyline(river_clipped_ext, 4.0)
    river_pts = resample_polyline(smooth_polyline(river_dense, passes=3, weight=0.25), 6.0)
    river_inner = clip_by_x(river_pts, SLICE_X_MIN, SLICE_X_MAX)
    river_inner = resample_polyline(river_inner, 6.0)
    river_line = LineString(river_inner)

    # 2. Exact north & south Universidad carriageways aligned to queretaro.json (extended west of -1505 via scaled OSM)
    q_north = list(reversed(q["roads"][161]["p"]))  # west -> east (-1505.3 .. -1241.4)
    osm_north_west = merge_west_to_east([get_osm_feature(osm, 307517685), get_osm_feature(osm, 307517691)])
    osm_north_ext = [p for p in osm_north_west if p[0] < q_north[0][0] - 0.5]
    north_raw = osm_north_ext + q_north
    north_pts = resample_polyline(clip_by_x(north_raw, SLICE_X_MIN - 4.0, SLICE_X_MAX + 4.0), 5.0)
    north_pts = smooth_polyline(north_pts, passes=1, weight=0.18)

    q_south = q["roads"][198]["p"] + q["roads"][268]["p"][1:] + q["roads"][261]["p"][1:]  # -1527.8 .. -1240.1
    osm_south_west = merge_west_to_east([get_osm_feature(osm, 322691825), get_osm_feature(osm, 1087278796)])
    osm_south_ext = [p for p in osm_south_west if p[0] < q_south[0][0] - 0.5]
    south_raw = osm_south_ext + q_south
    south_pts = resample_polyline(clip_by_x(south_raw, SLICE_X_MIN - 4.0, SLICE_X_MAX + 4.0), 5.0)
    south_pts = smooth_polyline(south_pts, passes=1, weight=0.18)

    north_line = LineString(north_pts)
    south_line = LineString(south_pts)

    # 3. Exact bridges across Río Querétaro within the slice
    # Straight centerline across the river from south intersection to north intersection
    ez_raw = get_osm_feature(osm, 205245552)  # (-1538.0, -454.5) -> (-1529.7, -427.8)
    ez_raw.sort(key=lambda p: p[1])
    ez_dx = ez_raw[-1][0] - ez_raw[0][0]
    ez_dz = ez_raw[-1][1] - ez_raw[0][1]
    ez_slope = ez_dx / ez_dz  # dx per dz
    # Extrapolate straight south/north so there is zero kink
    ez_s_z = interp_z_at_x(south_pts, ez_raw[-1][0])
    ez_s = (ez_raw[-1][0] + (ez_s_z - ez_raw[-1][1]) * ez_slope, ez_s_z)
    ez_n_z = interp_z_at_x(north_pts, ez_raw[0][0])
    ez_n = (ez_raw[0][0] + (ez_n_z - ez_raw[0][1]) * ez_slope, ez_n_z)
    # Use straight midpoint direction clipped neatly to x >= -1539.5
    ez_pts = [ez_n, ez_s]

    link_raw = q["roads"][185]["p"] + q["roads"][188]["p"][1:]  # secondary_link west of Melchor Ocampo
    # Trim strictly from south carriageway across river to north carriageway
    link_bridge_raw = list(reversed(q["roads"][185]["p"]))  # (-1418.3, -521.5) -> (-1412.1, -502.2)
    link_n_z = interp_z_at_x(north_pts, link_bridge_raw[0][0] - 3.0)
    link_dx = link_bridge_raw[-1][0] - link_bridge_raw[0][0]
    link_dz = link_bridge_raw[-1][1] - link_bridge_raw[0][1]
    link_slope = link_dx / link_dz
    link_n = (link_bridge_raw[0][0] + (link_n_z - link_bridge_raw[0][1]) * link_slope, link_n_z)
    link_s_z = interp_z_at_x(south_pts, link_bridge_raw[-1][0] + 2.0)
    link_s = (link_bridge_raw[-1][0] + (link_s_z - link_bridge_raw[-1][1]) * link_slope, link_s_z)
    link_pts = [link_n, link_bridge_raw[0], link_bridge_raw[-1], link_s]

    # Melchor Ocampo exact queretaro.json path across river
    mo_pts = list(reversed(q["roads"][215]["p"] + q["roads"][216]["p"][1:] + q["roads"][182]["p"][1:]))
    # North (-1413.1, -532.9) -> South (-1402.2, -494.9)

    bridges = [
        {
            "id": "ezequiel_montes",
            "name": "Calle Ezequiel Montes",
            "kind": "vehicular",
            "width": 9.2,
            "sidewalkW": 1.65,
            "pts": r2(ez_pts),
        },
        {
            "id": "enlace_melchor_ocampo",
            "name": "Retorno Melchor Ocampo",
            "kind": "vehicular",
            "width": 5.6,
            "sidewalkW": 1.0,
            "pts": r2(link_pts),
        },
        {
            "id": "melchor_ocampo",
            "name": "Calle Melchor Ocampo",
            "kind": "vehicular",
            "width": 8.0,
            "sidewalkW": 1.55,
            "pts": r2(mo_pts),
        },
    ]

    # Bridge footprint masks (for clipping railings, planters, cycleway crossings & trees!)
    bridge_deck_polys = []
    bridge_clear_polys = []
    for br in bridges:
        ls = LineString(br["pts"])
        hw = br["width"] * 0.5 + br["sidewalkW"]
        bridge_deck_polys.append(ls.buffer(hw, cap_style=2, join_style=2))
        bridge_clear_polys.append(ls.buffer(hw + 0.65, cap_style=2, join_style=2))
    bridge_union = unary_union(bridge_deck_polys)
    bridge_clear_union = unary_union(bridge_clear_polys)

    # 4. Trench polygon for city.ts watertight cutout (slightly inside bank lip so zero crack shows)
    trench_lip_n = offset_polyline(river_inner, -(TRENCH_TOP_HALF_W - 0.12))
    trench_lip_s = offset_polyline(river_inner, +(TRENCH_TOP_HALF_W - 0.12))
    trench_poly_raw = trench_lip_n + list(reversed(trench_lip_s))
    # Keep ends cleanly inset by 1.5 m from clip ends for neat stone headwall/ramp transition
    trench_clip_box = Polygon([(SLICE_X_MIN + 1.5, -620.0), (SLICE_X_MAX - 1.5, -620.0), (SLICE_X_MAX - 1.5, -390.0), (SLICE_X_MIN + 1.5, -390.0)])
    trench_geom = Polygon(trench_poly_raw).buffer(0).intersection(trench_clip_box)
    if trench_geom.geom_type != "Polygon":
        trench_geom = max(trench_geom.geoms, key=lambda g: g.area)
    trench_poly = [(round(float(x), 2), round(float(z), 2)) for x, z in list(trench_geom.exterior.coords)[:-1]]

    # Outer slice corridor polygon for suppressing legacy blocky trees in city.ts
    north_outer = offset_polyline(north_pts, -(ROAD_HALF_W + 6.5))
    south_outer = offset_polyline(south_pts, +(ROAD_HALF_W + 5.5))
    corridor_poly_raw = clip_by_x(north_outer, SLICE_X_MIN, SLICE_X_MAX) + list(reversed(clip_by_x(south_outer, SLICE_X_MIN, SLICE_X_MAX)))
    corridor_geom = Polygon(corridor_poly_raw).buffer(0)
    skip_tree_poly = [(round(float(x), 2), round(float(z), 2)) for x, z in list(corridor_geom.exterior.coords)[:-1]]

    # 5. Collect ALL existing buildings (queretaro.json + all 7 urbanlab_*.json) for zero-overlap audit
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
        name = Path(upath).name
        for j, ub in enumerate(ud["buildings"]):
            if len(ub["p"]) >= 3:
                p = Polygon(ub["p"]).buffer(0)
                if p.area > 0.5:
                    ul_buildings.append((name, j, p))

    nearby_buildings = [p for _, _, _, p in q_buildings if p.bounds[2] >= SLICE_X_MIN - 20 and p.bounds[0] <= SLICE_X_MAX + 20 and p.bounds[3] >= -640 and p.bounds[1] <= -380]
    nearby_buildings += [p for _, _, p in ul_buildings if p.bounds[2] >= SLICE_X_MIN - 20 and p.bounds[0] <= SLICE_X_MAX + 20 and p.bounds[3] >= -640 and p.bounds[1] <= -380]
    building_union = unary_union(nearby_buildings).buffer(1.2) if nearby_buildings else Polygon()

    # Check trench vs ALL buildings (AGENTS.md #7!)
    trench_q_overlaps = [(i, round(p.intersection(trench_geom).area, 2)) for i, _, _, p in q_buildings if p.intersects(trench_geom) and p.intersection(trench_geom).area > 0.5]
    trench_ul_overlaps = [(nm, j, round(p.intersection(trench_geom).area, 2)) for nm, j, p in ul_buildings if p.intersects(trench_geom) and p.intersection(trench_geom).area > 0.5]
    denue_overlaps = []
    for s in denue["stores"]:
        if SLICE_X_MIN <= s["x"] <= SLICE_X_MAX and -620 <= s["z"] <= -390:
            if trench_geom.contains(Point(s["x"], s["z"])):
                denue_overlaps.append(s["n"])

    # 6. Segregated riverside green ciclovia (cycleway:left=track) & yellow planter curb
    north_inner_clip = clip_by_x(north_pts, SLICE_X_MIN, SLICE_X_MAX)
    south_inner_clip = clip_by_x(south_pts, SLICE_X_MIN, SLICE_X_MAX)

    planter_offset = ROAD_HALF_W + CURB_W + PLANTER_W * 0.5
    cycle_offset = ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.5

    # North carriageway (westbound): river is on the LEFT = SOUTH (+Z) side
    n_planter_raw = offset_polyline(north_inner_clip, +planter_offset)
    n_cycle_raw = offset_polyline(north_inner_clip, +cycle_offset)

    # South carriageway (eastbound): river is on the LEFT = NORTH (-Z) side
    s_planter_raw = offset_polyline(south_inner_clip, -planter_offset)
    s_cycle_raw = offset_polyline(south_inner_clip, -cycle_offset)

    # Mask out bridge mouths AND the tiny median gap between Enlace and Melchor Ocampo
    mo_pair_mask = unary_union([
        LineString(bridges[1]["pts"]).buffer(bridges[1]["width"] * 0.5 + 0.5, cap_style=2, join_style=2),
        LineString(bridges[2]["pts"]).buffer(bridges[2]["width"] * 0.5 + 0.5, cap_style=2, join_style=2),
    ]).convex_hull
    cross_mask = unary_union([
        LineString(bridges[0]["pts"]).buffer(bridges[0]["width"] * 0.5 + 0.6, cap_style=2, join_style=2),
        mo_pair_mask,
    ])
    # Also ensure neither planter nor cycleway encroaches into the river trench!
    no_cycle_mask = unary_union([cross_mask, trench_geom.buffer(ANDADOR_MIN_W + 0.25)])
    no_planter_mask = unary_union([cross_mask, trench_geom.buffer(ANDADOR_MIN_W + CYCLEWAY_W + 0.15)])

    cycleway_segs = []
    for side, raw in (("north", n_cycle_raw), ("south", s_cycle_raw)):
        for seg in split_line_outside_union(raw, no_cycle_mask, min_len=9.0):
            cycleway_segs.append({"side": side, "width": CYCLEWAY_W, "pts": r2(seg)})

    planter_segs = []
    for side, raw in (("north", n_planter_raw), ("south", s_planter_raw)):
        for seg in split_line_outside_union(raw, no_planter_mask, min_len=9.0):
            planter_segs.append({"side": side, "width": PLANTER_W, "height": PLANTER_H, "pts": r2(seg)})

    # 7. Stone parapet walls (`pretil`) with ochre coping & wrought-iron railings along BOTH banks
    parapet_offset = TRENCH_TOP_HALF_W + 0.16
    parapet_n_raw = offset_polyline(river_inner, -parapet_offset)
    parapet_s_raw = offset_polyline(river_inner, +parapet_offset)
    parapet_segs = []
    for side, raw in (("north", parapet_n_raw), ("south", parapet_s_raw)):
        for seg in split_line_outside_union(raw, bridge_union, min_len=2.5):
            parapet_segs.append({"side": side, "pts": r2(seg)})

    # 8. Linear park polygons (north and south green/paved strips between river parapet and cycleway!)
    # North bank park strip
    n_park_river = offset_polyline(river_inner, -(TRENCH_TOP_HALF_W + 0.25))
    n_park_road = offset_polyline(north_inner_clip, +(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.05))
    # Clamp road side so north edge never goes south of river edge
    north_park_poly = Polygon(n_park_road + list(reversed(n_park_river))).buffer(0)
    south_park_river = offset_polyline(river_inner, +(TRENCH_TOP_HALF_W + 0.25))
    south_park_road = offset_polyline(south_inner_clip, -(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.05))
    south_park_poly = Polygon(south_park_river + list(reversed(south_park_road))).buffer(0)

    park_raw_union = unary_union([north_park_poly, south_park_poly]).difference(bridge_union).difference(trench_geom.buffer(0.15))
    park_raw_union = park_raw_union.difference(north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W))
    park_raw_union = park_raw_union.difference(south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W))

    def geom_to_polys(g) -> List[List[List[float]]]:
        out = []
        geoms = [g] if g.geom_type == "Polygon" else list(getattr(g, "geoms", []))
        for pg in geoms:
            if pg.geom_type == "Polygon" and pg.area >= 22.0:
                ext = list(pg.exterior.coords)[:-1]
                out.append(r2(ext))
        return out

    # Trim park slivers west of Ezequiel Montes bridge center so no awkward triangle sticks out west
    ez_cx = (bridges[0]["pts"][0][0] + bridges[0]["pts"][-1][0]) * 0.5
    ez_clip = Polygon([(ez_cx - 4.0, -640.0), (SLICE_X_MAX, -640.0), (SLICE_X_MAX, -380.0), (ez_cx - 4.0, -380.0)])
    # Also exclude the sliver west of Ezequiel Montes south road
    east_of_ez_half = Polygon([
        (bridges[0]["pts"][0][0] + 1.0, bridges[0]["pts"][0][1] - 20.0),
        (SLICE_X_MAX + 5.0, -640.0),
        (SLICE_X_MAX + 5.0, -380.0),
        (bridges[0]["pts"][-1][0] + 1.0, bridges[0]["pts"][-1][1] + 20.0),
    ])
    north_park_clean = (
        north_park_poly.intersection(east_of_ez_half)
        .difference(bridge_union)
        .difference(trench_geom.buffer(0.1))
        .difference(north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W - 0.1))
    )
    south_park_clean = (
        south_park_poly.intersection(east_of_ez_half)
        .difference(bridge_union)
        .difference(trench_geom.buffer(0.1))
        .difference(south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W - 0.1))
    )
    park_polys = [{"side": "north", "pts": pts} for pts in geom_to_polys(north_park_clean)] + [
        {"side": "south", "pts": pts} for pts in geom_to_polys(south_park_clean)
    ]

    # 9. Pedestrian *andador* paths from real OSM footway ways (340467705, 340467713, 1011824896, 340467717)
    footways = []
    # Also create guaranteed smooth riverside stone andador paths parallel to both parapets
    andador_n = offset_polyline(river_inner, -(TRENCH_TOP_HALF_W + 1.25))
    andador_s = offset_polyline(river_inner, +(TRENCH_TOP_HALF_W + 1.35))
    andador_mask = unary_union([bridge_union, north_line.buffer(ROAD_HALF_W + 0.4), south_line.buffer(ROAD_HALF_W + 0.4)])
    for side, raw, width in (("north", andador_n, 1.85), ("south", andador_s, 2.2)):
        for seg in split_line_outside_union(raw, andador_mask, min_len=4.0):
            footways.append({"source": "riverside_andador", "side": side, "width": width, "pts": r2(seg)})

    # Plus curving real OSM diagonal park walkways on the wide south park & north-west park
    for oid, w in ((340467705, 2.0), (340467713, 2.0), (1011824896, 1.8)):
        pts = get_osm_feature(osm, oid)
        pts = clip_by_x(pts, SLICE_X_MIN + 2.0, SLICE_X_MAX - 2.0)
        if len(pts) < 2:
            continue
        clip_park_mask = unary_union([
            bridge_union,
            trench_geom.buffer(0.8),
            north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.4),
            south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W * 0.4),
        ])
        for seg in split_line_outside_union(pts, clip_park_mask, min_len=6.0):
            footways.append({"source": f"osm_{oid}", "side": "park", "width": w, "pts": r2(seg)})

    # 10. Real canopy trees fused from Esri z18 orthophoto + OSM + canopy JSON + curated riverbank weeping willows
    road_clear_buf = unary_union([
        north_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.45),
        south_line.buffer(ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 0.45),
    ])
    river_tree_buf = river_line.buffer(TRENCH_TOP_HALF_W + 0.42)
    safe_park_for_trees = unary_union([north_park_clean, south_park_clean]).buffer(0)

    ortho_trees = detect_ortho_canopy_trees(
        ROOT / "refs/avenida_universidad/ortho/universidad_esri_z18.jpg",
        ROOT / "refs/avenida_universidad/ortho/universidad_esri_z18.json",
        park_union=safe_park_for_trees,
        river_buf=river_tree_buf,
        road_buf=road_clear_buf,
        bridge_buf=bridge_clear_union,
        building_buf=building_union,
    )

    trees: List[dict] = []

    def can_place_tree(x: float, z: float, min_gap: float = 6.2, require_park: bool = True) -> bool:
        if x < SLICE_X_MIN + 4.0 or x > SLICE_X_MAX - 3.0:
            return False
        pt = Point(x, z)
        if require_park and not safe_park_for_trees.contains(pt):
            return False
        if river_tree_buf.contains(pt) or road_clear_buf.contains(pt) or bridge_clear_union.contains(pt) or building_union.contains(pt):
            return False
        for t in trees:
            if math.hypot(x - t["x"], z - t["z"]) < min_gap:
                return False
        return True

    # Deterministic PRNG
    rng = np.random.default_rng(202612)

    # First: riverbank weeping willows (Sabinos / Sauces llorones) leaning gracefully inward over the sunken river!
    # Matches publimetro_rio_queretaro_arbolado.jpg where both banks carry weeping willows arching over the channel.
    n_riv_len = river_line.length
    for side_sign, side_name in ((-1.0, "north"), (+1.0, "south")):
        d = 10.0 if side_sign < 0 else 7.0
        while d < n_riv_len - 8.0:
            p = river_line.interpolate(d)
            p2 = river_line.interpolate(min(n_riv_len, d + 1.0))
            tx, tz = p2.x - p.x, p2.y - p.y
            tl = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / tl, tx / tl  # south (+Z) unit normal
            # Narrow north bank east of Melchor Ocampo places slender willows right in sidewalk planter pockets (1.15m behind parapet)
            bank_off = TRENCH_TOP_HALF_W + (1.05 if side_sign < 0 else 1.55)
            wx = p.x + nx * side_sign * bank_off
            wz = p.y + nz * side_sign * bank_off
            # Slightly smaller scale on the narrow north sidewalk strip so crowns gracefully overhang the river without burying the road
            is_narrow_north = (side_sign < 0 and wx > -1430.0)
            if can_place_tree(wx, wz, min_gap=10.5):
                # Yaw so Blender -Z lean faces straight over the river channel!
                inward_x = -nx * side_sign
                inward_z = -nz * side_sign
                yaw = math.atan2(-inward_x, -inward_z) + float(rng.uniform(-0.24, 0.24))
                trees.append({
                    "x": round(wx, 2),
                    "z": round(wz, 2),
                    "species": "willow",
                    "scale": round(float(rng.uniform(0.76, 0.94) if is_narrow_north else rng.uniform(0.92, 1.20)), 2),
                    "yaw": round(yaw, 3),
                    "source": "riverbank_curated",
                    "bank": side_name,
                })
            d += float(rng.uniform(15.0, 21.0))

    # Second: Esri z18 detected real canopy crowns (Laurel / Ficus + ~25% spring Jacarandas!)
    for idx, (gx, gz, score) in enumerate(ortho_trees):
        if not can_place_tree(gx, gz, min_gap=7.0):
            continue
        species = "jacaranda" if (idx % 4 == 1) else "laurel"
        if river_line.distance(Point(gx, gz)) < TRENCH_TOP_HALF_W + 2.6:
            species = "willow"
        yaw = float(rng.uniform(0.0, math.tau))
        trees.append({
            "x": round(gx, 2),
            "z": round(gz, 2),
            "species": species,
            "scale": round(float(rng.uniform(0.88, 1.18)), 2),
            "yaw": round(yaw, 3),
            "source": "esri_z18_canopy",
            "bank": "north" if gz < interp_z_at_x(river_inner, gx) else "south",
        })

    # Third: OSM natural=tree & existing canopy JSON points strictly INSIDE the linear park!
    osm_tree_pts = [
        (float(f["game_xy"][0][0]), float(f["game_xy"][0][1]) * Z_SCALE)
        for f in osm["features"]
        if f.get("tags", {}).get("natural") == "tree"
    ]
    canopy_list = canopy_raw.get("trees", canopy_raw) if isinstance(canopy_raw, dict) else canopy_raw
    for gx, gz in osm_tree_pts + [(float(p[0]), float(p[1])) for p in canopy_list]:
        if can_place_tree(gx, gz, min_gap=6.5, require_park=True):
            trees.append({
                "x": round(gx, 2),
                "z": round(gz, 2),
                "species": "laurel",
                "scale": round(float(rng.uniform(0.92, 1.15)), 2),
                "yaw": round(float(rng.uniform(0.0, math.tau)), 3),
                "source": "osm_or_canopy",
                "bank": "north" if gz < interp_z_at_x(river_inner, gx) else "south",
            })

    # Fourth: fill generous shade laurels/jacarandas inside the wide linear park west AND east of Melchor Ocampo
    for side_sign, side_name in ((+1.0, "south"), (-1.0, "north")):
        x_scan = SLICE_X_MIN + 12.0
        while x_scan < SLICE_X_MAX - 8.0:
            rz = interp_z_at_x(river_inner, x_scan)
            nz_r = interp_z_at_x(north_pts, x_scan)
            sz_r = interp_z_at_x(south_pts, x_scan)
            if side_sign > 0:
                z_lo = rz + TRENCH_TOP_HALF_W + 3.2
                z_hi = sz_r - (ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 1.4)
            else:
                z_lo = nz_r + (ROAD_HALF_W + CURB_W + PLANTER_W + CYCLEWAY_W + 1.4)
                z_hi = rz - TRENCH_TOP_HALF_W - 3.2
            if z_hi - z_lo > 1.2:
                tz = (z_lo + z_hi) * 0.5 + float(rng.uniform(-0.30, 0.30)) * (z_hi - z_lo)
                if can_place_tree(x_scan, tz, min_gap=8.5):
                    sp = "jacaranda" if rng.random() < 0.24 else "laurel"
                    trees.append({
                        "x": round(x_scan, 2),
                        "z": round(tz, 2),
                        "species": sp,
                        "scale": round(float(rng.uniform(0.88, 1.20)), 2),
                        "yaw": round(float(rng.uniform(0.0, math.tau)), 3),
                        "source": "linear_park_fill",
                        "bank": side_name,
                    })
            x_scan += float(rng.uniform(10.0, 14.5))

    # 11. Colonial twin-arm lampposts, park benches, stone bollards & planter grass tufts
    lamps: List[dict] = []
    for side_sign, side_name in ((-1.0, "north"), (+1.0, "south")):
        d = 10.0
        while d < n_riv_len - 8.0:
            p = river_line.interpolate(d)
            p2 = river_line.interpolate(min(n_riv_len, d + 1.0))
            tx, tz = p2.x - p.x, p2.y - p.y
            tl = math.hypot(tx, tz) or 1.0
            nx, nz = -tz / tl, tx / tl
            lx = p.x + nx * side_sign * (TRENCH_TOP_HALF_W + 0.72)
            lz = p.y + nz * side_sign * (TRENCH_TOP_HALF_W + 0.72)
            pt = Point(lx, lz)
            if (
                SLICE_X_MIN + 4.0 <= lx <= SLICE_X_MAX - 4.0
                and not bridge_clear_union.contains(pt)
                and not road_clear_buf.contains(pt)
                and not any(math.hypot(lx - t["x"], lz - t["z"]) < 2.2 for t in trees)
            ):
                # Align twin arms perpendicular to river axis (one over water, one over park!)
                yaw = math.atan2(-tx / tl, -tz / tl)
                lamps.append({"x": round(lx, 2), "z": round(lz, 2), "yaw": round(yaw, 3), "bank": side_name})
            d += 23.0

    benches: List[dict] = []
    for side_sign, side_name in ((+1.0, "south"), (-1.0, "north")):
        d = 17.0
        while d < n_riv_len - 12.0:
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
                SLICE_X_MIN + 6.0 <= bx <= SLICE_X_MAX - 6.0
                and safe_park_for_trees.contains(pt)
                and not bridge_clear_union.contains(pt)
                and not road_clear_buf.contains(pt)
                and not any(math.hypot(bx - t["x"], bz - t["z"]) < 2.4 for t in trees)
                and not any(math.hypot(bx - l["x"], bz - l["z"]) < 2.0 for l in lamps)
            ):
                # Face toward the river!
                face_x = -nx * side_sign
                face_z = -nz * side_sign
                yaw = math.atan2(-face_x, -face_z)
                benches.append({"x": round(bx, 2), "z": round(bz, 2), "yaw": round(yaw, 3), "bank": side_name})
            d += 28.0

    # Stone bollards framing bridge corners & linear park entrances (safely off asphalt!)
    bollards: List[dict] = []
    for br in bridges:
        bls = LineString(br["pts"])
        hw = br["width"] * 0.5 + br["sidewalkW"] + 0.55
        for end_pt in (br["pts"][0], br["pts"][-1]):
            ex, ez = end_pt
            # Offset laterally along bridge perpendicular
            dx = br["pts"][-1][0] - br["pts"][0][0]
            dz = br["pts"][-1][1] - br["pts"][0][1]
            L = math.hypot(dx, dz) or 1.0
            px, pz = -dz / L, dx / L
            for sgn in (-1.0, 1.0):
                # Pull slightly toward river along bridge axis
                t_in = 0.22 if end_pt == br["pts"][0] else 0.78
                mp = bls.interpolate(t_in * bls.length)
                bx = mp.x + px * sgn * (hw + 0.25)
                bz = mp.y + pz * sgn * (hw + 0.25)
                if not north_line.buffer(ROAD_HALF_W + 0.4).contains(Point(bx, bz)) and not south_line.buffer(ROAD_HALF_W + 0.4).contains(Point(bx, bz)):
                    bollards.append({"x": round(bx, 2), "z": round(bz, 2), "bridge": br["id"]})

    # Ornamental grass tufts along every yellow planter curb segment (~0.70 m spacing)
    grass_tufts: List[List[float]] = []
    for ps in planter_segs:
        pls = LineString(ps["pts"])
        d = 0.65
        while d < pls.length - 0.55:
            p = pls.interpolate(d)
            jitter = float(rng.uniform(-0.14, 0.14))
            grass_tufts.append([
                round(p.x + jitter, 2),
                round(p.y - jitter * 0.7, 2),
                round(float(rng.uniform(0.75, 1.25)), 2),
                round(float(rng.uniform(0.0, math.tau)), 2),
            ])
            d += float(rng.uniform(0.62, 0.82))

    # 12. Optional non-overlapping roadside sidewalk edge / plaza accents (strictly inside park)
    # Default spawn viewpoint on south carriageway facing east toward Melchor Ocampo bridge,
    # green ciclovia, yellow grass planter, weeping willows & sunken river!
    spawn_x = -1482.0
    spawn_z = interp_z_at_x(south_pts, spawn_x)
    look_x = -1410.0
    look_z = interp_z_at_x(south_pts, look_x)
    # Yaw convention in main.ts: 0 = facing -Z (north), -PI/2 = facing +X (east)
    spawn_yaw = round(-math.atan2(look_x - spawn_x, -(look_z - spawn_z)), 4)

    # Audit prop clearances
    tree_road_violations = sum(1 for t in trees if north_line.buffer(ROAD_HALF_W + 0.5).contains(Point(t["x"], t["z"])) or south_line.buffer(ROAD_HALF_W + 0.5).contains(Point(t["x"], t["z"])))
    tree_bldg_violations = sum(1 for t in trees if building_union.contains(Point(t["x"], t["z"])))
    tree_bridge_violations = sum(1 for t in trees if bridge_deck_polys and unary_union(bridge_deck_polys).contains(Point(t["x"], t["z"])))

    out = {
        "id": "universidad_ezequiel_montes_slice",
        "label": "Av. Universidad × Ezequiel Montes (2024–2026)",
        "bounds": {"xMin": SLICE_X_MIN, "xMax": SLICE_X_MAX},
        "zScaleFromOsm": round(Z_SCALE, 8),
        "defaultView": {
            "x": round(spawn_x, 2),
            "z": round(spawn_z, 2),
            "yaw": spawn_yaw,
        },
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
        "riverPts": r2(river_inner),
        "riverPtsExtended": r2(river_pts),
        "trenchPoly": r2(trench_poly),
        "skipTreePoly": r2(skip_tree_poly),
        "northRoad": r2(north_pts),
        "southRoad": r2(south_pts),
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
        "grassTufts": grass_tufts,
        "audit": {
            "riverLengthM": round(river_line.length, 1),
            "trenchAreaM2": round(trench_geom.area, 1),
            "trenchOverlapsQueretaro": trench_q_overlaps,
            "trenchOverlapsUrbanLab": trench_ul_overlaps,
            "trenchOverlapsDenue": denue_overlaps,
            "treeCount": len(trees),
            "treeCountsBySpecies": {
                sp: sum(1 for t in trees if t["species"] == sp)
                for sp in ("willow", "laurel", "jacaranda")
            },
            "orthoCanopyDetected": len(ortho_trees),
            "treeRoadViolations": tree_road_violations,
            "treeBuildingViolations": tree_bldg_violations,
            "treeBridgeViolations": tree_bridge_violations,
            "lampCount": len(lamps),
            "benchCount": len(benches),
            "bollardCount": len(bollards),
            "grassTuftCount": len(grass_tufts),
            "demRefProfile": [p for p in metrics["dem_profile"] if -1540 <= p[0] <= -1200],
        },
    }

    out_path = ROOT / "public/data/universidad_slice.json"
    with open(out_path, "w") as f:
        json.dump(out, f, ensure_ascii=False, separators=(",", ":"))

    print(f"Wrote {out_path} ({out_path.stat().st_size / 1024:.1f} KB)")
    print("Audit:", json.dumps(out["audit"], indent=2))
    print("defaultView:", out["defaultView"])
    assert len(trench_q_overlaps) == 0, f"Trench overlaps queretaro.json: {trench_q_overlaps}"
    assert len(trench_ul_overlaps) == 0, f"Trench overlaps urbanlab_*.json: {trench_ul_overlaps}"
    assert len(denue_overlaps) == 0, f"Trench overlaps DENUE: {denue_overlaps}"
    assert tree_road_violations == 0, f"Trees on roads: {tree_road_violations}"
    assert tree_bldg_violations == 0, f"Trees on buildings: {tree_bldg_violations}"
    assert tree_bridge_violations == 0, f"Trees on bridges: {tree_bridge_violations}"
    print("ALL ZERO-OVERLAP CHECKS PASSED!")


if __name__ == "__main__":
    main()

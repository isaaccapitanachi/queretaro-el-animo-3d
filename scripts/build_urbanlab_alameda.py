#!/usr/bin/env python3
"""
Build the UrbanLab Qro (Catastro 2016) dataset for the "Centro Sur" zone shown
by the user (Calz. de los Arcos / Av. Plateros N, Av. Monasterio-Costa Rica E,
Av. Constituyentes S, Av. Corregidora W; includes San Francisquito, Valle
Alameda and the south edge of the Alameda).

Selection polygon follows those boundary streets in OSM game coordinates. The
already-piloted areas (Jardín Zenea, Mirador, Centro Oriente and Centro
Poniente) are excluded to avoid duplicate footprints.

Never-overlap rule (AGENTS.md #7): every special/named OSM building and every
DENUE storefront host intersecting the zone is kept untouched (`keepOsmIndices`)
and the generated footprints are clipped around them. Generic OSM boxes
(`hist` + unnamed `''`) inside the generated area are suppressed completely.
Any pilot building is also clipped against the existing pilots' buildings.

Inputs:
  - refs/urbanlab/cache_centro_alameda.pkl (complete-zone DXF extraction, local)
  - refs/urbanlab/transform.json        (rigid fit against OSM roads)
  - public/data/queretaro.json
  - public/data/queretaro_heights.json
  - public/data/queretaro_aerial.jpg
  - public/data/urbanlab_zenea.json + urbanlab_mirador_v2.json + urbanlab_centro_oriente.json + urbanlab_centro_poniente.json (existing pilots, excluded)

Output:
  - public/data/urbanlab_centro_sur.json
"""

from __future__ import annotations

import json
import math
import pickle
from pathlib import Path

import numpy as np
from PIL import Image
from shapely.geometry import LineString, MultiPolygon, Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

from build_urbanlab_zenea import denue_host_indices, load_transform, sample_aerial_hex

ROOT = Path(__file__).resolve().parent.parent
_cache_alameda = ROOT / "refs" / "urbanlab" / "cache_centro_alameda.pkl"
CACHE_PKL = _cache_alameda if _cache_alameda.exists() else ROOT / "refs" / "urbanlab" / "cache_centro.pkl"
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
ZENEA_JSON = ROOT / "public" / "data" / "urbanlab_zenea.json"
CENTRO_JSON = ROOT / "public" / "data" / "urbanlab_centro_oriente.json"
SUR_JSON = ROOT / "public" / "data" / "urbanlab_centro_sur.json"
PONIENTE_JSON = ROOT / "public" / "data" / "urbanlab_centro_poniente.json"
MIRADOR_JSON = ROOT / "public" / "data" / "urbanlab_mirador_v2.json"
HEIGHTS_JSON = ROOT / "public" / "data" / "queretaro_heights.json"
AERIAL_JPG = ROOT / "public" / "data" / "queretaro_aerial.jpg"
OUT_JSON = ROOT / "public" / "data" / "urbanlab_alameda_sur.json"
PREVIEW_PNG = ROOT / "refs" / "urbanlab" / "alameda_sur_preview.png"

# Zone outline in game coordinates: Av. Ignacio Zaragoza (N) -> Av. Luis
# Pasteur Sur (E) -> Felipe Sevillas / southern local streets (S) -> Calle
# Ezequiel Montes (W). The Distrito Alameda GLB complex (Gómez Morín, Estadio,
# Péndulo, annex) sits inside the zone and is protected via obstacle polygons.
OUTLINE = [
    (-1201, 687), (-1128, 662), (-1050, 651), (-983, 611), (-884, 594),
    (-760, 532), (-642, 491), (-578, 468), (-508, 460),
    (-364, 390), (-282, 359), (-198, 327),
    (-181, 413), (-152, 448), (-133, 503), (-126, 522), (-104, 635),
    (-97, 654), (-85, 660),
    (-75, 670), (-42, 762), (-30, 796), (-23, 815), (8, 903),
    (157, 1019),
    (0, 1025), (-300, 1035), (-600, 1045), (-900, 1055), (-1108, 1062),
    (-1111, 1053), (-1123, 1004), (-1130, 977), (-1149, 900), (-1164, 839),
    (-1183, 766), (-1196, 715),
]
MIRADOR_PT = (503.0, -5.0)


def load_layer(cache, to_game, layer, min_area):
    out = []
    for pts_d, closed in cache[layer]:
        if not closed or len(pts_d) < 3:
            continue
        p = Polygon([to_game(x, y) for x, y in pts_d])
        if not p.is_valid:
            p = p.buffer(0)
        if p.geom_type == "Polygon" and p.area >= min_area:
            out.append(p)
    return out


def simplify_ring(coords) -> list[list[float]]:
    return [[round(float(x), 2), round(float(z), 2)] for x, z in list(coords)[:-1]]


def poly_with_holes(b: dict) -> Polygon:
    p = Polygon(b["p"], holes=b.get("holes") or None)
    if not p.is_valid:
        p = p.buffer(0)
    return p


def main() -> None:
    with CACHE_PKL.open("rb") as fh:
        cache = pickle.load(fh)
    city = json.loads(CITY_JSON.read_text(encoding="utf-8"))
    zenea = json.loads(ZENEA_JSON.read_text(encoding="utf-8"))
    centro = json.loads(CENTRO_JSON.read_text(encoding="utf-8"))
    poniente = json.loads(PONIENTE_JSON.read_text(encoding="utf-8"))
    mirador = json.loads(MIRADOR_JSON.read_text(encoding="utf-8"))
    sur = json.loads(SUR_JSON.read_text(encoding="utf-8"))
    heights_data = json.loads(HEIGHTS_JSON.read_text(encoding="utf-8"))
    aerial_arr = np.array(Image.open(AERIAL_JPG).convert("RGB"))
    to_game, tr_meta = load_transform()

    zone_poly = Polygon(OUTLINE)
    if not zone_poly.is_valid:
        zone_poly = zone_poly.buffer(0)
    zx0, zz0, zx1, zz1 = zone_poly.bounds
    x0, x1, z0, z1 = zx0 - 250, zx1 + 250, zz0 - 250, zz1 + 250

    # Existing pilots (Zenea ring + Centro Oriente): excluded from selection,
    # suppression rings and generated footprints to avoid duplicates/overlaps.
    existing_skip = []
    existing_buildings_union = Polygon()
    for pilot in (zenea, centro, poniente, mirador, sur):
        rings = pilot.get("skipHistManzanas") or pilot.get("skipGenericManzanas") or []
        for r in rings:
            rp = Polygon(r)
            if not rp.is_valid:
                rp = rp.buffer(0)
            if rp.geom_type == "Polygon":
                existing_skip.append(rp)
        pb = [poly_with_holes(b) for b in pilot.get("buildings") or []]
        if pb:
            bu = unary_union([p.buffer(0.35, join_style=2) for p in pb])
            existing_buildings_union = unary_union([existing_buildings_union, bu])
    existing_union = unary_union(existing_skip) if existing_skip else Polygon()
    existing_excl = existing_union.buffer(1.5, join_style=2)

    # Distrito Alameda GLB/procedural footprints (living.ts da-frame extents):
    # generated buildings are clipped around these, never over them.
    _cosC = math.cos(0.362)
    _sinC = math.sin(0.362)

    def _da(u, v):
        return (-200 + u * _cosC + v * _sinC, 750 - u * _sinC + v * _cosC)

    def _da_rect(u0, u1, v0, v1):
        return Polygon([_da(u0, v0), _da(u1, v0), _da(u1, v1), _da(u0, v1)])

    def _rect(cx, cz, w, d, theta):
        ct, st = math.cos(theta), math.sin(theta)
        return Polygon([
            (cx + lx * ct + lz * st, cz - lx * st + lz * ct)
            for lx, lz in [(-w / 2, -d / 2), (w / 2, -d / 2), (w / 2, d / 2), (-w / 2, d / 2)]
        ])

    _rotC = 0.362
    _obstacles = [
        _da_rect(18.6, 106.2, -13.0, 69.0),        # Gómez Morín GLB
        _da_rect(-27.5, 11.5, 64.0, 113.6),       # Péndulo dome GLB
        _da_rect(-158.1, -63.3, 34.1, 190.3),     # Estadio Olímpico GLB
        _da_rect(30, 114, 136, 160),              # Río Arronte annex (procedural)
        _rect(-245, 700, 27, 6, _rotC),           # Alameda facade GLB portal
        _rect(-476, 605, 22, 16, _rotC + math.pi / 2),   # Hotel Real Alameda
        _rect(-534, 480, 18, 16, _rotC + math.pi / 2),   # Hotel Impala
        _rect(-516, 522, 14, 10, _rotC + math.pi / 2),   # La Michoacana (on b[50] lot)
        _rect(-324, 790, 26, 10, _rotC),          # Eternum Funeraria
        _rect(-108, 690, 3.5, 2.5, _rotC),        # green lattice tower
        _rect(-52, 695, 32, 18, _rotC),           # Ánfora
        _rect(-56, 636, 26, 14, _rotC + math.pi), # Porcelanite
        _rect(-204, 707, 58, 16, _rotC),          # QroBus Alameda BRT station
    ]
    _glb_obs = _obstacles[:5]   # Gómez Morín, Péndulo, Estadio, anexo, fachada
    _tower_obs = _obstacles[5:]  # named/procedural towers + BRT station
    _obs_union = unary_union(
        [p.buffer(4.0, join_style=2) for p in _glb_obs]
        + [p.buffer(10.0, join_style=2) for p in _tower_obs]
    )
    # Hotel Mirabel: keep its whole lot clear (OSM footprint + procedural
    # rects with wide buffers) so no generated facade blocks its emblematic
    # NW front (red tower + sign) from any street-level angle.
    _mir_union = unary_union([
        _rect(-355, 806, 36, 18, _rotC).buffer(10.0, join_style=2),
        _rect(-361, 798, 5.6, 4.2, _rotC).buffer(10.0, join_style=2),
        Polygon(city["buildings"][47]["p"]).buffer(8.0, join_style=2),
    ])
    existing_buildings_union = unary_union([existing_buildings_union, _obs_union, _mir_union])

    # Exclusion unions: parks/plazas, aqueduct corridor, Mirador terrace
    park_polys = []
    for pk in city["parks"]:
        if len(pk["p"]) >= 3:
            pp = Polygon(pk["p"])
            if not pp.is_valid:
                pp = pp.buffer(0)
            if pp.geom_type == "Polygon":
                park_polys.append(pp.buffer(2.0, join_style=2))
    parks_union = unary_union(park_polys) if park_polys else Polygon()
    acq_union = Polygon(city["landmarks"]["acueducto_poly"]).buffer(7.0, join_style=2)
    terrace_union = Point(*MIRADOR_PT).buffer(14.0, join_style=2)
    extra_exclusions = unary_union([parks_union, acq_union, terrace_union])

    # Road & pedestrian andador clearance mask (same rule as Zenea/Mirador)
    major_road_buffers = []
    for r in city["roads"]:
        if r["k"] not in ("T", "P", "S", "R", "L", "D"):
            continue
        ls = LineString(r["p"])
        mult = 0.43 if r["k"] == "D" else 0.42
        major_road_buffers.append(ls.buffer(r["w"] * mult, cap_style=2, join_style=2))
    major_roads_union = unary_union(major_road_buffers) if major_road_buffers else Polygon()

    # Selection area = outlined zone minus the already-piloted areas
    selection_union = zone_poly.difference(existing_excl)
    sel_buffered = selection_union.buffer(5.0, join_style=2)
    zone_lookup = zone_poly.buffer(1.0, join_style=2)

    cons_all = load_layer(cache, to_game, "ConstruccionesCatastro2016", 4.0)
    preds_all = load_layer(cache, to_game, "PrediosCatastro2016", 12.0)

    def excluded(pred: Polygon) -> bool:
        ct = pred.centroid
        if extra_exclusions.contains(ct):
            return True
        inter = pred.intersection(extra_exclusions)
        return inter.area > 0.25 * pred.area

    cand_preds: list[Polygon] = []
    for p in preds_all:
        ct = p.centroid
        if not zone_lookup.contains(ct) or existing_excl.contains(ct):
            continue
        if not excluded(p):
            cand_preds.append(p)
    cand_union = unary_union(cand_preds)
    print(f"Candidate predios in outline (minus existing pilots): {len(cand_preds)}")

    # Constructions inside the selection area (centroids inside the zone minus
    # the existing-pilots exclusion); also generated directly when a lot has no closed predio.
    c_polys = [
        p
        for p in cons_all
        if sel_buffered.intersects(p.centroid) and not existing_excl.contains(p.centroid)
    ]
    c_tree = STRtree(c_polys)
    cons_union = unary_union(c_polys) if c_polys else Polygon()
    sel_union = unary_union([cand_union, cons_union])
    print(f"Constructions in selection area: {len(c_polys)}")

    # Keep dynamic (never-overlap rule): special/named OSM buildings and
    # DENUE storefront hosts intersecting generated lots stay untouched;
    # generated footprints are clipped around them below.
    denue_hosts = denue_host_indices(city)
    keep_indices: list[int] = []
    keep_polys = []
    FORCE_KEEP_INDICES = {47, 80}  # Hotel Mirabel + QroBus Alameda station (never suppress)
    for i, b in enumerate(city["buildings"]):
        is_special = b["t"] not in ("hist", "") or bool(b.get("n"))
        if i in FORCE_KEEP_INDICES:
            bp = Polygon(b["p"])
            if not bp.is_valid:
                bp = bp.buffer(0)
            if bp.geom_type in ("Polygon", "MultiPolygon") and bp.intersects(zone_poly.buffer(10.0, join_style=2)):
                keep_indices.append(i)
                keep_polys.append(bp.buffer(0.25, join_style=2))
            continue
        if not is_special and i not in denue_hosts:
            continue
        bp = Polygon(b["p"])
        if not bp.is_valid:
            bp = bp.buffer(0)
        if bp.geom_type == "Polygon" and bp.intersects(sel_union):
            keep_indices.append(i)
            keep_polys.append(bp.buffer(0.25, join_style=2))
    keep_union = unary_union(keep_polys) if keep_polys else Polygon()
    print(f"Kept special/named/DENUE-host OSM buildings: {len(keep_indices)}")

    # Suppression polygons (skip rings): generated lots/constructions buffered,
    # minus roads/parks/aqueduct/terrace/kept buildings/existing pilots, split into
    # block components.
    skip_union = (
        sel_union.buffer(3.0, join_style=2)
        .difference(major_roads_union)
        .difference(extra_exclusions)
        .difference(keep_union)
        .difference(existing_excl)
    )
    skip_geoms = []
    raw = list(skip_union.geoms) if skip_union.geom_type == "MultiPolygon" else [skip_union]
    for g in raw:
        if g.geom_type == "Polygon" and g.area > 50:
            skip_geoms.append(g.simplify(0.5, preserve_topology=True))
    print(f"Skip components: {len(skip_geoms)}")

    # Never-overlap safety: any generic OSM box intersecting the generated
    # area must be fully suppressed (its centroid inside a skip ring);
    # otherwise a slice of it would show through the new footprint.
    keep_set = set(keep_indices)

    def make_skip_checker(geoms):
        tree = STRtree(geoms)

        def inside(pt: Point) -> bool:
            for k in tree.query(pt, predicate="intersects"):
                if geoms[int(k)].contains(pt):
                    return True
            return False

        return inside

    skip_inside = make_skip_checker(skip_geoms)
    extra_added = 0
    for i, b in enumerate(city["buildings"]):
        if i in keep_set:
            continue
        is_generic = b["t"] == "hist" or (b["t"] == "" and not b.get("n"))
        if not is_generic:
            continue
        bp = Polygon(b["p"])
        if not bp.is_valid:
            bp = bp.buffer(0)
        if bp.geom_type != "Polygon" or not bp.intersects(sel_union):
            continue
        cx = sum(p[0] for p in b["p"]) / len(b["p"])
        cz = sum(p[1] for p in b["p"]) / len(b["p"])
        if skip_inside(Point(cx, cz)):
            continue
        # No road/extra subtraction here: a notch could exclude the building's
        # own centroid from the ring and leak a sliver overlap in the engine.
        extra = bp.buffer(1.5, join_style=2).difference(keep_union).difference(existing_excl)
        egeoms = list(extra.geoms) if extra.geom_type == "MultiPolygon" else [extra]
        for g in egeoms:
            if g.geom_type == "Polygon" and g.area > 20:
                skip_geoms.append(g.simplify(0.5, preserve_topology=True))
                extra_added += 1
    if extra_added:
        print(f"Extra skip geoms for intersecting generics: {extra_added}")
        skip_inside = make_skip_checker(skip_geoms)

    def component_of(pt: Point) -> int:
        for ci in skip_tree.query(pt, predicate="intersects"):
            if skip_geoms[int(ci)].contains(pt):
                return int(ci)
        return -1

    skip_tree = STRtree(skip_geoms)
    p_polys: list[tuple[int, Polygon]] = [(component_of(p.centroid), p) for p in cand_preds]

    # Heights: IDW over nearby OSM/WSF3D heights (same scheme as Zenea/Mirador)
    h_pts = []
    for i, b in enumerate(city["buildings"]):
        pts = b["p"]
        cx = sum(p[0] for p in pts) / len(pts)
        cz = sum(p[1] for p in pts) / len(pts)
        if x0 - 250 <= cx <= x1 + 250 and z0 - 250 <= cz <= z1 + 250:
            h_pts.append((cx, cz, float(heights_data["heights"][i])))
    h_xy = np.array([(x, z) for x, z, _ in h_pts], dtype=np.float64)
    h_vals = np.array([h for _, _, h in h_pts], dtype=np.float64)

    def interp_height(cx: float, cz: float, area: float) -> float:
        d2 = (h_xy[:, 0] - cx) ** 2 + (h_xy[:, 1] - cz) ** 2
        idx = np.argsort(d2)[:6]
        w = 1.0 / np.maximum(d2[idx], 25.0)
        base_h = float(np.sum(w * h_vals[idx]) / np.sum(w))
        s = math.sin(cx * 12.9898 + cz * 78.233) * 43758.5453
        rnd = s - math.floor(s)
        jitter = (rnd - 0.5) * 1.6
        area_bonus = 0.8 if area > 1800 else 0.0
        return round(max(5.8, min(13.2, base_h + jitter + area_bonus)), 2)

    # Sequential disjointness guard: Catastro predios may overlap each other by
    # a few m2; every emitted footprint is clipped against previously accepted
    # ones so the pilot never self-overlaps (audit threshold: 0 m2).
    accepted: list[Polygon] = []
    accept_grid: dict[tuple[int, int], list[int]] = {}
    GRID = 24.0

    def cells_of(gp: Polygon):
        gx0, gz0, gx1, gz1 = gp.bounds
        for ix in range(int(math.floor(gx0 / GRID)), int(math.floor(gx1 / GRID)) + 1):
            for iz in range(int(math.floor(gz0 / GRID)), int(math.floor(gz1 / GRID)) + 1):
                yield (ix, iz)

    _roads_clip = major_roads_union.buffer(2.0, join_style=2)

    def _clip_obstacle(gp: Polygon, obstacle, min_area: float) -> Polygon | None:
        if not gp.intersects(obstacle):
            return gp
        gp = gp.difference(obstacle)
        if gp.is_empty:
            return None
        if gp.geom_type == "MultiPolygon":
            gp = max(gp.geoms, key=lambda q: q.area)
        if not gp.is_valid:
            gp = gp.buffer(0)
            if gp.geom_type == "MultiPolygon":
                gp = max(gp.geoms, key=lambda q: q.area)
        if gp.geom_type != "Polygon" or gp.area < min_area:
            return None
        return gp

    def accept_footprint(gp: Polygon, min_area: float) -> Polygon | None:
        # Clip to the zone (+6 m tolerance for boundary-street frontage).
        if gp.intersects(zone_poly):
            clipped = gp.intersection(zone_poly.buffer(6.0, join_style=2))
            if clipped.is_empty:
                return None
            if clipped.geom_type == "MultiPolygon":
                clipped = max(clipped.geoms, key=lambda q: q.area)
            if not clipped.is_valid:
                clipped = clipped.buffer(0)
                if clipped.geom_type == "MultiPolygon":
                    clipped = max(clipped.geoms, key=lambda q: q.area)
            if clipped.geom_type != "Polygon" or clipped.area < min_area:
                return None
            gp = clipped
        # Re-clip AFTER simplify() against kept buildings, existing
        # pilots/GLB-procedural obstacles and road ribbons (+2 m sidewalk
        # margin): simplification can push vertices back over any of them.
        gp = _clip_obstacle(gp, keep_union, min_area)
        if gp is None:
            return None
        gp = _clip_obstacle(gp, existing_buildings_union, min_area)
        if gp is None:
            return None
        gp = _clip_obstacle(gp, _roads_clip, min_area)
        if gp is None:
            return None
        cells = list(cells_of(gp))
        nbrs = set()
        for c in cells:
            for k in accept_grid.get(c, ()):
                nbrs.add(k)
        if nbrs:
            prev = unary_union([accepted[k] for k in nbrs])
            if gp.intersects(prev):
                gp = gp.difference(prev.buffer(0.03, join_style=2))
                if gp.is_empty:
                    return None
                if gp.geom_type == "MultiPolygon":
                    gp = max(gp.geoms, key=lambda q: q.area)
                if not gp.is_valid:
                    gp = gp.buffer(0)
                    if gp.geom_type == "MultiPolygon":
                        gp = max(gp.geoms, key=lambda q: q.area)
                if gp.geom_type != "Polygon" or gp.area < min_area:
                    return None
        idx = len(accepted)
        accepted.append(gp)
        for c in cells:
            accept_grid.setdefault(c, []).append(idx)
        return gp

    # Per-predio generation (mirrors the Zenea/Mirador loop)
    buildings_out = []
    seen_c_mask = np.zeros(len(c_polys), dtype=bool)
    clipped_by_keep = 0
    predio_count = 0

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
        if merged.intersects(extra_exclusions):
            merged = merged.difference(extra_exclusions)
        if merged.intersects(existing_buildings_union):
            merged = merged.difference(existing_buildings_union)
        merged = merged.simplify(0.35, preserve_topology=True)
        geoms = list(merged.geoms) if isinstance(merged, MultiPolygon) else [merged]
        for gp in geoms:
            if not gp.is_valid:
                gp = gp.buffer(0)
                if gp.geom_type == "MultiPolygon":
                    gp = max(gp.geoms, key=lambda q: q.area)
            if gp.geom_type != "Polygon" or gp.area < 18.0:
                continue
            gp = accept_footprint(gp, 18.0)
            if gp is None:
                continue
            predio_count += 1
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            # Preserve real interior colonial courtyards (>= 30 m2) if present.
            # Keep-clipping holes (tiny kept OSM pieces punched out of the
            # footprint) are preserved at any size so the kept building is
            # never covered by the generated volume.
            holes = []
            for ring in gp.interiors:
                hp = Polygon(ring)
                if hp.area >= 30.0 or (hp.area >= 3.0 and hp.intersects(keep_union)):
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

    # Uncovered construction parts near candidates (same fallback as Mirador)
    uncovered = [c_polys[i] for i in range(len(c_polys)) if not seen_c_mask[i] and c_polys[i].area >= 12.0]
    uncovered_count = 0
    if uncovered:
        uu = (
            unary_union(uncovered)
            .difference(keep_union)
            .difference(major_roads_union)
            .difference(extra_exclusions)
            .difference(existing_buildings_union)
            .simplify(0.35, preserve_topology=True)
        )
        ugeoms = list(uu.geoms) if isinstance(uu, MultiPolygon) else [uu]
        for gp in ugeoms:
            if not gp.is_valid:
                gp = gp.buffer(0)
                if gp.geom_type == "MultiPolygon":
                    gp = max(gp.geoms, key=lambda q: q.area)
            if gp.geom_type != "Polygon" or gp.area < 12.0:
                continue
            gp = accept_footprint(gp, 12.0)
            if gp is None:
                continue
            uncovered_count += 1
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            holes = []
            for ring in gp.interiors:
                hp = Polygon(ring)
                if hp.area >= 30.0 or (hp.area >= 3.0 and hp.intersects(keep_union)):
                    hc = simplify_ring(ring.coords)
                    if len(hc) >= 3:
                        holes.append(hc)
            ct = gp.centroid
            buildings_out.append({
                "p": ext,
                **({"holes": holes} if holes else {}),
                "h": interp_height(ct.x, ct.y, gp.area),
                "r": sample_aerial_hex(aerial_arr, gp),
                "m": component_of(ct),
            })

    # Suppression counts: generic OSM boxes (hist + unnamed) inside skip rings
    replaced_hist = 0
    replaced_generic = 0
    for i, b in enumerate(city["buildings"]):
        if i in keep_set:
            continue
        is_generic = b["t"] == "hist" or (b["t"] == "" and not b.get("n"))
        if not is_generic:
            continue
        cx = sum(p[0] for p in b["p"]) / len(b["p"])
        cz = sum(p[1] for p in b["p"]) / len(b["p"])
        if skip_inside(Point(cx, cz)):
            replaced_generic += 1
            if b["t"] == "hist":
                replaced_hist += 1

    skip_rings = [simplify_ring(g.exterior.coords) for g in skip_geoms]
    payload = {
        "source": "UrbanLab Qro (Centro_Historico.dxf, Catastro 2016) + DLR WSF3D heights + Esri aerial roof colors",
        "zone": "alameda_sur_pilot",
        "note": "Zona Centro Poniente del usuario (Av. Universidad, Calle Ezequiel Montes, Av. Ignacio Zaragoza, Av. Corregidora; incluye Jardín Guerrero, Catedral y Santa Rosa de Viterbo). Excluye los pilotos ya existentes de Jardín Zenea y Centro Oriente, parques/plazas, acueducto y terraza del Mirador; conserva edificios OSM especiales/nombrados y anfitriones DENUE, recortando las huellas alrededor de ellos.",
        "transform": tr_meta,
        "keepOsmIndices": keep_indices,
        "replacedHistCount": replaced_hist,
        "replacedGenericCount": replaced_generic,
        # One shared ring list: engine treats skipGenericManzanas as skip-hist
        # rings too when skipHistManzanas is omitted (avoids duplicating data).
        "skipGenericManzanas": skip_rings,
        "buildings": buildings_out,
    }
    OUT_JSON.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

    total_verts = sum(len(b["p"]) + sum(len(h) for h in b.get("holes", [])) for b in buildings_out)
    total_holes = sum(len(b.get("holes", [])) for b in buildings_out)
    hs = [b["h"] for b in buildings_out]
    print(f"\nBuilt {len(buildings_out)} Catastro footprints ({predio_count} per-predio + {uncovered_count} uncovered; {total_holes} courtyard holes, {total_verts} verts)")
    print(f"Replaced {replaced_generic} generic OSM boxes ({replaced_hist} hist); clipped {clipped_by_keep} lots around kept OSM buildings")
    print(f"Heights: min={min(hs):.1f}m med={np.median(hs):.1f}m max={max(hs):.1f}m")
    print(f"Saved {OUT_JSON} ({OUT_JSON.stat().st_size / 1024:.1f} KB)")

    # Diagnostic preview image
    from PIL import ImageDraw

    X0, X1, Z0, Z1 = -1450, 250, 250, 1150
    S = 1300

    def pt(gx, gz):
        return ((gx - X0) / (X1 - X0) * S, (gz - Z0) / (Z1 - Z0) * S)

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
    for ring in existing_skip:
        draw.polygon([pt(x, z) for x, z in ring.exterior.coords], fill=(255, 220, 160, 90), outline=(200, 130, 40, 255))
    draw.polygon([pt(x, z) for x, z in OUTLINE], outline=(255, 0, 180, 255))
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

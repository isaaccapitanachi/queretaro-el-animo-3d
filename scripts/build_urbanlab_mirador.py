#!/usr/bin/env python3
"""
Build the UrbanLab Qro (Catastro 2016) pilot dataset for a few blocks around
the Mirador de los Arcos (Loma de Sangremal, Santiago de Querétaro).

Unlike the Zenea pilot (manzana-polygonize based), the frontage lines around
the Mirador polygonize into oversized merged blocks, so this zone selects
predios (lots) directly inside a rectangle and derives the suppression
polygons from the buffered predio union minus roads/parks/aqueduct.

Inputs:
  - refs/urbanlab/cache_centro.pkl  (extracted from Centro_Historico.dxf, local only)
  - refs/urbanlab/transform.json    (rigid fit against OSM roads: ~0.526 deg UTM 14N)
  - public/data/queretaro.json
  - public/data/queretaro_heights.json
  - public/data/queretaro_aerial.jpg

Output:
  - public/data/urbanlab_mirador_v2.json (same schema as urbanlab_zenea.json,
    plus skipGenericManzanas / replacedGenericCount)
"""

from __future__ import annotations

import json
import math
import pickle
from pathlib import Path

import numpy as np
from PIL import Image
from shapely.geometry import MultiPolygon, Point, Polygon
from shapely.ops import unary_union
from shapely.strtree import STRtree

from build_urbanlab_zenea import denue_host_indices, load_transform, sample_aerial_hex

ROOT = Path(__file__).resolve().parent.parent
# Prefer the complete-zone DXF extraction (cache_centro.pkl loses most
# construcciones in this colonia); fall back to the centro cache when absent.
_mirador_cache = ROOT / "refs" / "urbanlab" / "cache_mirador.pkl"
CACHE_PKL = _mirador_cache if _mirador_cache.exists() else ROOT / "refs" / "urbanlab" / "cache_centro.pkl"
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
HEIGHTS_JSON = ROOT / "public" / "data" / "queretaro_heights.json"
AERIAL_JPG = ROOT / "public" / "data" / "queretaro_aerial.jpg"
OUT_JSON = ROOT / "public" / "data" / "urbanlab_mirador_v2.json"
PREVIEW_PNG = ROOT / "refs" / "urbanlab" / "mirador_pilot_preview.png"

# Pilot outline (game coords): the neighborhood north of the Mirador terrace,
# bounded by Av. Universidad (N), Blvd. Bernardo Quintana (E), Calz. de los
# Arcos + Independencia (S) and Av. Circunvalación/Mariano Arista (W).
OUTLINE = [
    (415, -835), (600, -825), (750, -810), (880, -795), (950, -760),
    (1030, -660), (1120, -560), (1210, -470), (1300, -415), (1249, -360),
    (1196, -295), (1112, -250), (1037, -195), (928, -85), (830, -25),
    (760, 30), (711, 55), (640, 10), (600, -35), (505, -120),
    (460, -175), (445, -235), (430, -295), (415, -355), (405, -425),
    (400, -525), (400, -655), (405, -785),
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


def main() -> None:
    with CACHE_PKL.open("rb") as fh:
        cache = pickle.load(fh)
    city = json.loads(CITY_JSON.read_text(encoding="utf-8"))
    heights_data = json.loads(HEIGHTS_JSON.read_text(encoding="utf-8"))
    aerial_arr = np.array(Image.open(AERIAL_JPG).convert("RGB"))
    to_game, tr_meta = load_transform()

    zone_poly = Polygon(OUTLINE)
    zx0, zz0, zx1, zz1 = zone_poly.bounds[0], zone_poly.bounds[1], zone_poly.bounds[2], zone_poly.bounds[3]
    x0, x1, z0, z1 = zx0 - 250, zx1 + 250, zz0 - 250, zz1 + 250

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

    # Road & pedestrian andador clearance mask (same rule as Zenea pilot)
    from shapely.geometry import LineString

    major_road_buffers = []
    for r in city["roads"]:
        if r["k"] not in ("T", "P", "S", "R", "L", "D"):
            continue
        ls = LineString(r["p"])
        mult = 0.43 if r["k"] == "D" else 0.42
        major_road_buffers.append(ls.buffer(r["w"] * mult, cap_style=2, join_style=2))
    major_roads_union = unary_union(major_road_buffers) if major_road_buffers else Polygon()

    # Load every Catastro polygon in game coords, then select candidate predios
    cons_all = load_layer(cache, to_game, "ConstruccionesCatastro2016", 4.0)
    preds_all = load_layer(cache, to_game, "PrediosCatastro2016", 12.0)

    def excluded(pred: Polygon) -> bool:
        ct = pred.centroid
        if extra_exclusions.contains(ct):
            return True
        inter = pred.intersection(extra_exclusions)
        return inter.area > 0.25 * pred.area

    # Selection area = outlined polygon ∪ the first Mirador rectangle pilot
    rect_old = (300.0, 650.0, -140.0, 230.0)
    cand_preds: list[Polygon] = []
    for p in preds_all:
        ct = p.centroid
        in_old_rect = rect_old[0] <= ct.x <= rect_old[1] and rect_old[2] <= ct.y <= rect_old[3]
        if (zone_poly.contains(ct) or in_old_rect) and not excluded(p):
            cand_preds.append(p)
    cand_union = unary_union(cand_preds)
    print(f"Candidate predios in outline: {len(cand_preds)}")

    # Selection area = outline ∪ old rectangle; constructions inside it are
    # also generated directly (many lots here have no closed predio polygon,
    # but their construcciones sí están en el DXF).
    rect_poly = Polygon([
        (rect_old[0], rect_old[2]), (rect_old[1], rect_old[2]),
        (rect_old[1], rect_old[3]), (rect_old[0], rect_old[3]),
    ])
    selection_union = unary_union([zone_poly, rect_poly])
    sel_buffered = selection_union.buffer(5.0, join_style=2)
    c_polys = [p for p in cons_all if sel_buffered.intersects(p.centroid)]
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
    for i, b in enumerate(city["buildings"]):
        is_special = b["t"] not in ("hist", "") or bool(b.get("n"))
        if not is_special and i not in denue_hosts:
            continue
        bp = Polygon(b["p"])
        if not bp.is_valid:
            bp = bp.buffer(0)
        if bp.geom_type == "Polygon" and bp.intersects(sel_union):
            keep_indices.append(i)
            keep_polys.append(bp.buffer(0.25, join_style=2))
    keep_union = unary_union(keep_polys) if keep_polys else Polygon()
    print(f"Kept special OSM buildings: {keep_indices}")

    # Suppression polygons (skip rings): generated lots/constructions buffered,
    # minus roads/parks/aqueduct/terrace/kept heroes, split into block components.
    skip_union = (
        sel_union.buffer(3.0, join_style=2)
        .difference(major_roads_union)
        .difference(extra_exclusions)
        .difference(keep_union)
    )
    skip_geoms = []
    raw = list(skip_union.geoms) if skip_union.geom_type == "MultiPolygon" else [skip_union]
    for g in raw:
        if g.geom_type == "Polygon" and g.area > 50:
            skip_geoms.append(g.simplify(0.5, preserve_topology=True))
    print(f"Skip components: {len(skip_geoms)}")

    # Never-overlap safety: any generic OSM box intersecting the generated
    # area must be fully suppressed (its centroid inside a skip ring),
    # otherwise a slice of it would show through the new footprint.
    keep_set = set(keep_indices)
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
        if any(g.contains(Point(cx, cz)) for g in skip_geoms):
            continue
        # No road/extra subtraction here: a notch could exclude the building's
        # own centroid from the ring and leak a sliver overlap in the engine.
        extra = bp.buffer(1.5, join_style=2).difference(keep_union)
        egeoms = list(extra.geoms) if extra.geom_type == "MultiPolygon" else [extra]
        for g in egeoms:
            if g.geom_type == "Polygon" and g.area > 20:
                skip_geoms.append(g.simplify(0.5, preserve_topology=True))
                extra_added += 1
    if extra_added:
        print(f"Extra skip geoms for intersecting generics: {extra_added}")

    def component_of(pt: Point) -> int:
        for ci, g in enumerate(skip_geoms):
            if g.contains(pt):
                return ci
        return -1

    p_polys: list[tuple[int, Polygon]] = [(component_of(p.centroid), p) for p in cand_preds]

    # Heights: IDW over nearby OSM/WSF3D heights (same scheme as Zenea pilot)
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

    # Per-predio generation (mirrors the Zenea pilot loop)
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
        if merged.intersects(extra_exclusions):
            merged = merged.difference(extra_exclusions)
        merged = merged.simplify(0.35, preserve_topology=True)
        geoms = list(merged.geoms) if isinstance(merged, MultiPolygon) else [merged]
        for gp in geoms:
            if not gp.is_valid:
                gp = gp.buffer(0)
                if gp.geom_type == "MultiPolygon":
                    gp = max(gp.geoms, key=lambda q: q.area)
            if gp.geom_type != "Polygon" or gp.area < 18.0:
                continue
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            # Preserve real interior colonial courtyards (>= 30 m2) if present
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

    # Uncovered construction parts near candidates (same fallback as Zenea)
    uncovered = [c_polys[i] for i in range(len(c_polys)) if not seen_c_mask[i] and c_polys[i].area >= 12.0]
    if uncovered:
        uu = (
            unary_union(uncovered)
            .difference(keep_union)
            .difference(major_roads_union)
            .difference(extra_exclusions)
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
            ext = simplify_ring(gp.exterior.coords)
            if len(ext) < 3:
                continue
            ct = gp.centroid
            buildings_out.append({
                "p": ext,
                "h": interp_height(ct.x, ct.y, gp.area),
                "r": sample_aerial_hex(aerial_arr, gp),
                "m": component_of(ct),
            })

    # Suppression counts: generic OSM boxes (hist + unnamed) inside skip rings
    keep_set = set(keep_indices)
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
        pt = Point(cx, cz)
        if any(g.contains(pt) for g in skip_geoms):
            replaced_generic += 1
            if b["t"] == "hist":
                replaced_hist += 1

    skip_rings = [simplify_ring(g.exterior.coords) for g in skip_geoms]
    payload = {
        "source": "UrbanLab Qro (Centro_Historico.dxf, Catastro 2016) + DLR WSF3D heights + Esri aerial roof colors",
        "zone": "mirador_arcos_pilot",
        "note": "Piloto de geometría fina alrededor del Mirador de los Arcos: predios Catastro 2016 en el polígono norte delineado (Av. Universidad/BQ/Calz. de los Arcos/Circunvalación) ∪ rectángulo inicial del mirador, excluye parques/acueducto/terraza y conserva edificios OSM especiales/nombrados.",
        "transform": tr_meta,
        "keepOsmIndices": keep_indices,
        "replacedHistCount": replaced_hist,
        "replacedGenericCount": replaced_generic,
        "skipHistManzanas": skip_rings,
        "skipGenericManzanas": skip_rings,
        "buildings": buildings_out,
    }
    OUT_JSON.write_text(json.dumps(payload, separators=(",", ":")), encoding="utf-8")

    total_verts = sum(len(b["p"]) + sum(len(h) for h in b.get("holes", [])) for b in buildings_out)
    total_holes = sum(len(b.get("holes", [])) for b in buildings_out)
    hs = [b["h"] for b in buildings_out]
    print(f"\nBuilt {len(buildings_out)} Catastro footprints ({total_holes} courtyard holes, {total_verts} verts)")
    print(f"Replaced {replaced_generic} generic OSM boxes ({replaced_hist} hist); clipped {clipped_by_keep} lots around kept OSM heroes")
    print(f"Heights: min={min(hs):.1f}m med={np.median(hs):.1f}m max={max(hs):.1f}m")
    print(f"Saved {OUT_JSON} ({OUT_JSON.stat().st_size / 1024:.1f} KB)")

    # Diagnostic preview image
    from PIL import ImageDraw

    X0, X1, Z0, Z1 = 240, 1360, -880, 290
    S = 1000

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

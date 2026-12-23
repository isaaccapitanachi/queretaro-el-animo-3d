#!/usr/bin/env python3
"""
Extracts real Querétaro businesses from the official INEGI DENUE CSV (cve_ent = 22)
and snaps them to street-facing building facades in public/data/queretaro.json.

Source: INEGI DENUE (Directorio Estadístico Nacional de Unidades Económicas)
https://www.inegi.org.mx/contenidos/masiva/denue/denue_22_csv.zip

Usage:
    python3 scripts/build_denue.py /path/to/denue_inegi_22_.csv
"""

from __future__ import annotations

import csv
import json
import math
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
OUT_JSON = ROOT / "public" / "data" / "denue_queretaro.json"

# Calzada de los Arcos hand-crafted storefront corridor (already modeled in living.ts)
# We exclude only the immediate strip around the hand-crafted addStore rows so there is no overlap.
BQ_O = (1035.0, -172.0)
BQ_ROT = -0.663

BAD_NAME_PATTERNS = re.compile(
    r"(SIN NOMBRE|NO PROPORCIONADO|BOLEADO|BOLERO|SANITARIOS|BAÑOS PUBLICOS|"
    r"ESTACIONAMIENTO|PENSION DE AUTOS|SECRETARIA DE |JEFATURA |DIRECCION DE |"
    r"PROCURADURIA |COORDINACION |DEPARTAMENTO DE |SUBDIRECCION |OFICINA DE |"
    r"CONDOMINIO|ASOCIACION CIVIL|FUNDACION |IGLESIA |TEMPLO |PARROQUIA |"
    r"CAJERO AUTOMATICO|ATM |MODULO DE |CONSULTORIO SIN)",
    re.IGNORECASE,
)

SUFFIX_CLEAN = re.compile(
    r"\b(S\.?\s*A\.?\s*DE\s*C\.?\s*V\.?|S\.?\s*DE\s*R\.?\s*L\.?(\s*DE\s*C\.?\s*V\.?)?|"
    r"S\.?\s*C\.?|A\.?\s*C\.?|SUC\.?\s*[A-Z0-9-]+\s*(QRF|QRO)?|SUCURSAL\s+[A-Z0-9-]+|"
    r"DE\s+QUERETARO|QUERETARO\s+CENTRO|QRF|QRO)\b",
    re.IGNORECASE,
)


def classify_scian(code: str, name: str) -> tuple[str, int] | None:
    """Return (category, priority_weight) for storefront-worthy SCIAN codes."""
    if not code:
        return None
    u = name.upper()
    if "OXXO" in u:
        return ("tienda", 95)
    if "FARMACIA" in u or code in ("464111", "464112"):
        return ("farmacia", 92)
    if code in ("722514", "722513", "722511", "722512", "722516", "722517", "722518", "722519"):
        return ("comida", 94)
    if code in ("722515", "311812", "311520", "461190"):
        return ("cafe", 92)
    if code in ("722411", "722412"):
        return ("bar", 88)
    if code.startswith("4611") or code == "462112":
        return ("tienda", 90)
    if code in ("464121", "621211", "621111"):
        return ("farmacia", 76)
    if code in ("465915", "465912", "465312", "465311"):
        return ("ropa", 84)
    if code.startswith("4632") or code.startswith("4633") or code.startswith("4651"):
        return ("ropa", 78)
    if code.startswith("4671") or code.startswith("4682") or code.startswith("8111") or code.startswith("8122") or code.startswith("4662"):
        return ("taller", 80)
    if code.startswith("7211") or code.startswith("5221") or code == "812110":
        return ("hotel", 82)
    return None


def clean_name(raw: str) -> str:
    s = raw.strip()
    s = re.sub(r"^\d{3,5}\s+", "", s)  # strip leading store numbers like "3904 MILANO"
    s = re.sub(r"SUC\s+[A-Z0-9]{4,}\s*", "", s, flags=re.IGNORECASE)
    s = SUFFIX_CLEAN.sub("", s)
    s = re.sub(r"\s+", " ", s).strip(" -.,/")
    if "OXXO" in s.upper():
        return "OXXO"
    if "BBVA" in s.upper():
        return "BBVA"
    if "BANORTE" in s.upper():
        return "BANORTE"
    if "SANTANDER" in s.upper():
        return "SANTANDER"
    if "SCOTIABANK" in s.upper():
        return "SCOTIABANK"
    if "HSBC" in s.upper():
        return "HSBC"
    if "FARMACIAS SIMILARES" in s.upper() or "FARMACIA SIMILARES" in s.upper():
        return "FARMACIAS SIMILARES"
    if "FARMACIAS GUADALAJARA" in s.upper():
        return "FARMACIA GUADALAJARA"
    if "FARMACIAS DEL AHORRO" in s.upper():
        return "FARMACIA DEL AHORRO"
    if "FARMACIAS BENAVIDES" in s.upper():
        return "FARMACIAS BENAVIDES"
    if "TORTERIATORTAS" in s.upper():
        s = re.sub(r"TORTERIATORTAS", "TORTAS", s, flags=re.IGNORECASE)
    if "PREFUMERIA" in s.upper():
        s = re.sub(r"PREFUMERIA", "PERFUMERIA", s, flags=re.IGNORECASE)
    if "COFFE BAR" in s.upper():
        s = re.sub(r"COFFE BAR", "COFFEE BAR", s, flags=re.IGNORECASE)
    if len(s) > 22:
        # Trim nicely at word boundary
        parts = s.split()
        out = ""
        for p in parts:
            cand = f"{out} {p}".strip()
            if len(cand) <= 22:
                out = cand
            else:
                break
        s = out if len(out) >= 4 else s[:22].rstrip()
    # Remove dangling prepositions/articles after truncation
    words = s.split()
    while len(words) > 1 and words[-1].upper() in ("DE", "DEL", "LA", "LAS", "LOS", "EL", "Y", "E", "EN", "CON", "PARA", "POR", "AL"):
        words.pop()
    return " ".join(words).upper()


def per_ocu_score(per: str) -> int:
    if "251" in per or "101" in per:
        return 25
    if "51 a 100" in per or "31 a 50" in per:
        return 20
    if "11 a 30" in per:
        return 14
    if "6 a 10" in per:
        return 9
    return 4


def point_in_poly(px: float, pz: float, pts: list[list[float]]) -> bool:
    inside = False
    n = len(pts)
    j = n - 1
    for i in range(n):
        xi, zi = pts[i]
        xj, zj = pts[j]
        if ((zi > pz) != (zj > pz)) and (px < (xj - xi) * (pz - zi) / (zj - zi + 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def poly_signed_area(pts: list[list[float]]) -> float:
    a = 0.0
    n = len(pts)
    for i in range(n):
        x1, z1 = pts[i]
        x2, z2 = pts[(i + 1) % n]
        a += x1 * z2 - x2 * z1
    return 0.5 * a


def dist_point_to_seg(px: float, pz: float, x1: float, z1: float, x2: float, z2: float) -> tuple[float, float, float]:
    dx, dz = x2 - x1, z2 - z1
    l2 = dx * dx + dz * dz
    if l2 < 1e-9:
        return math.hypot(px - x1, pz - z1), x1, z1
    t = max(0.0, min(1.0, ((px - x1) * dx + (pz - z1) * dz) / l2))
    cx, cz = x1 + t * dx, z1 + t * dz
    return math.hypot(px - cx, pz - cz), cx, cz


def bq_loc(x: float, z: float) -> tuple[float, float]:
    dx = x - BQ_O[0]
    dz = z - BQ_O[1]
    c = math.cos(-BQ_ROT)
    s = math.sin(-BQ_ROT)
    return (dx * c + dz * s, -dx * s + dz * c)


def main() -> None:
    if len(sys.argv) < 2:
        print("Usage: python3 scripts/build_denue.py /path/to/denue_inegi_22_.csv", file=sys.stderr)
        sys.exit(1)

    csv_path = Path(sys.argv[1])
    with CITY_JSON.open("r", encoding="utf-8") as f:
        city = json.load(f)

    lat0 = city["origin"]["lat"]
    lon0 = city["origin"]["lon"]
    cos0 = math.cos(math.radians(lat0))

    def to_xz(lat: float, lon: float) -> tuple[float, float]:
        return (lon - lon0) * 111320.0 * cos0, -(lat - lat0) * 111320.0

    # Precompute Calzada de los Arcos corridor line to avoid hand-crafted living.ts storefront overlap
    aq = city["landmarks"]["acueducto_line"]
    aq_p1, aq_p2 = aq[1], aq[2]
    aq_dx, aq_dz = aq_p2[0] - aq_p1[0], aq_p2[1] - aq_p1[1]
    aq_len = math.hypot(aq_dx, aq_dz)
    aq_ux, aq_uz = aq_dx / aq_len, aq_dz / aq_len
    aq_nx, aq_nz = -aq_uz, aq_ux

    # Exact hand-crafted addStore centers from living.ts so we never double-sign those buildings
    handcrafted_arcos_along_perp = [
        (115, 18.2), (168, 18.2), (255, 18.0), (318, 18.4), (382, 18.4),
        (442, 18.5), (510, 18.4), (595, 18.6), (690, 18.6), (765, 18.5),
        (971, 18.5), (995, 18.5), (1040, 18.2), (1110, 18.5),
        (185, -18.5), (265, -18.5), (340, -18.6), (408, -18.4), (490, -18.6),
        (610, -18.8), (715, -18.8), (785, -18.5), (818, -18.2), (958, -18.4),
        (1020, -18.5), (1095, -18.6),
    ]
    handcrafted_pts = [
        (aq_p1[0] + aq_ux * al + aq_nx * pe, aq_p1[1] + aq_uz * al + aq_nz * pe)
        for al, pe in handcrafted_arcos_along_perp
    ]

    def in_handcrafted_arcos_strip(x: float, z: float) -> bool:
        for hx, hz in handcrafted_pts:
            if (x - hx) ** 2 + (z - hz) ** 2 < 14.0 ** 2:
                return True
        return False

    def in_bq_crossing(x: float, z: float) -> bool:
        p, q = bq_loc(x, z)
        return -42 <= p <= 42 and -125 <= q <= 135

    # Mirror city.ts building exclusion checks so 100% of DENUE signs attach ONLY to rendered buildings!
    major_road_segs: list[tuple[float, float, float, float, float]] = []
    for r in city["roads"]:
        if r["k"] not in ("T", "P", "S"):
            continue
        hw = r["w"] * 0.35
        pts = r["p"]
        for i in range(len(pts) - 1):
            major_road_segs.append((pts[i][0], pts[i][1], pts[i + 1][0], pts[i + 1][1], hw))

    def building_overlaps_major_road(pts: list[list[float]], minX: float, maxX: float, minZ: float, maxZ: float, cx: float, cz: float) -> bool:
        for x1, z1, x2, z2, hw in major_road_segs:
            if maxX < min(x1, x2) - hw or minX > max(x1, x2) + hw:
                continue
            if maxZ < min(z1, z2) - hw or minZ > max(z1, z2) + hw:
                continue
            d_c, _, _ = dist_point_to_seg(cx, cz, x1, z1, x2, z2)
            if d_c < hw:
                return True
            for px, pz in pts:
                d_v, _, _ = dist_point_to_seg(px, pz, x1, z1, x2, z2)
                if d_v < hw * 0.9:
                    return True
            dx, dz = x2 - x1, z2 - z1
            L = math.hypot(dx, dz)
            if L >= 0.2:
                steps = max(2, min(40, int(math.ceil(L / 2.5))))
                for k in range(steps + 1):
                    t = k / steps
                    if point_in_poly(x1 + dx * t, z1 + dz * t, pts):
                        return True
        return False

    el_tanque = city["landmarks"]["el_tanque"]
    alameda_c = city["landmarks"]["alameda"]

    # Spatial grid for buildings (cell size 40m)
    CELL = 40.0
    bldg_grid: dict[tuple[int, int], list[int]] = {}
    buildings = []
    for idx, b in enumerate(city["buildings"]):
        pts = b["p"]
        if len(pts) < 3 or b["h"] < 3.6:
            continue
        xs = [p[0] for p in pts]
        zs = [p[1] for p in pts]
        minX, maxX, minZ, maxZ = min(xs), max(xs), min(zs), max(zs)
        cx = sum(xs) / len(xs)
        cz = sum(zs) / len(zs)
        if in_bq_crossing(cx, cz):
            continue
        if math.hypot(cx - -204.1, cz - 706.6) < 30:
            continue
        if math.hypot(cx - el_tanque[0], cz - el_tanque[1]) < 36:
            continue
        if math.hypot(cx - -355.0, cz - 806.1) < 28:
            continue
        if math.hypot(cx - alameda_c[0], cz - alameda_c[1]) < 155:
            continue
        if building_overlaps_major_road(pts, minX, maxX, minZ, maxZ, cx, cz):
            continue
        area = poly_signed_area(pts)
        # Ensure consistent winding so outward normal is exact
        # In (x, z) right-handed Y-up: if signed area > 0 (CW in X-Z screen), outward normal of (dx, dz) is (dz, -dx)
        norm_sign = 1.0 if area > 0 else -1.0
        rec = {
            "idx": idx,
            "pts": pts,
            "h": b["h"],
            "cx": cx,
            "cz": cz,
            "minX": minX,
            "maxX": maxX,
            "minZ": minZ,
            "maxZ": maxZ,
            "norm_sign": norm_sign,
        }
        b_id = len(buildings)
        buildings.append(rec)
        for gx in range(int(math.floor(rec["minX"] / CELL)), int(math.floor(rec["maxX"] / CELL)) + 1):
            for gz in range(int(math.floor(rec["minZ"] / CELL)), int(math.floor(rec["maxZ"] / CELL)) + 1):
                bldg_grid.setdefault((gx, gz), []).append(b_id)

    # Spatial grid for road segments (to ensure sign wall faces an actual street!)
    ROAD_CELL = 50.0
    road_grid: dict[tuple[int, int], list[tuple[float, float, float, float, str]]] = {}
    for r in city["roads"]:
        pts = r["p"]
        k = r["k"]
        for i in range(len(pts) - 1):
            x1, z1 = pts[i]
            x2, z2 = pts[i + 1]
            seg = (x1, z1, x2, z2, k)
            for gx in range(int(math.floor(min(x1, x2) / ROAD_CELL)), int(math.floor(max(x1, x2) / ROAD_CELL)) + 1):
                for gz in range(int(math.floor(min(z1, z2) / ROAD_CELL)), int(math.floor(max(z1, z2) / ROAD_CELL)) + 1):
                    road_grid.setdefault((gx, gz), []).append(seg)

    def nearest_road_point(px: float, pz: float) -> tuple[float, float, float, str]:
        gx, gz = int(math.floor(px / ROAD_CELL)), int(math.floor(pz / ROAD_CELL))
        best_d = 1e9
        best_cx, best_cz, best_k = px, pz, "R"
        for ox in (-1, 0, 1):
            for oz in (-1, 0, 1):
                for x1, z1, x2, z2, k in road_grid.get((gx + ox, gz + oz), ()):
                    d, cx, cz = dist_point_to_seg(px, pz, x1, z1, x2, z2)
                    if d < best_d:
                        best_d, best_cx, best_cz, best_k = d, cx, cz, k
        return best_d, best_cx, best_cz, best_k

    # Parse DENUE CSV
    candidates = []
    with csv_path.open("r", encoding="latin-1") as f:
        reader = csv.DictReader(f)
        for row in reader:
            try:
                la = float(row["LATITUD"])
                lo = float(row["LONGITUD"])
            except (ValueError, KeyError):
                continue
            x, z = to_xz(la, lo)
            if not (-1320 <= x <= 1550 and -720 <= z <= 880):
                continue
            if in_bq_crossing(x, z) or in_handcrafted_arcos_strip(x, z):
                continue

            raw_name = row.get("NOM_ESTAB", "").strip()
            if not raw_name or BAD_NAME_PATTERNS.search(raw_name):
                continue
            code = row.get("CODIGO_ACT", "").strip()
            cls = classify_scian(code, raw_name)
            if not cls:
                continue
            cat, base_prio = cls
            name = clean_name(raw_name)
            if len(name) < 3 or len(name) > 24:
                continue

            # Boost key playable zones + showcase landmarks (Zenea, Plaza de Armas, Alameda, Arcos)
            zone_boost = 0
            if math.hypot(x + 765, z - 0) < 120:        # Jardín Zenea immediate perimeter
                zone_boost = 28
            elif math.hypot(x + 483, z - 0) < 120:      # Plaza de Armas immediate perimeter
                zone_boost = 26
            elif math.hypot(x + 292, z - 730) < 180:    # Alameda / Constituyentes
                zone_boost = 24
            elif -980 <= x <= -200 and -280 <= z <= 260:  # Centro Histórico
                zone_boost = 18
            elif 450 <= x <= 1450 and -450 <= z <= 150: # Calzada de los Arcos area
                zone_boost = 18

            score = base_prio + per_ocu_score(row.get("PER_OCU", "")) + zone_boost
            candidates.append((score, x, z, name, cat, code, row.get("NOM_VIAL", "").strip()))

    # Sort best & most iconic businesses first
    candidates.sort(key=lambda c: (-c[0], c[3]))

    selected = []
    used_edges: set[tuple[int, int]] = set()
    placed_pts: list[tuple[float, float]] = []
    cat_counts: dict[str, int] = {}
    CAT_CAPS = {
        "comida": 155,
        "cafe": 75,
        "tienda": 85,
        "farmacia": 50,
        "ropa": 65,
        "hotel": 48,
        "taller": 36,
        "bar": 28,
    }
    MAX_STORES = 512  # Fits cleanly into 8 PS1 512x512 atlases (64 signs per atlas)

    # Spatial check for min spacing
    def too_close(px: float, pz: float, min_dist: float) -> bool:
        m2 = min_dist * min_dist
        for ox, oz in placed_pts:
            if (px - ox) ** 2 + (pz - oz) ** 2 < m2:
                return True
        return False

    for score, bx, bz, name, cat, code, street in candidates:
        if len(selected) >= MAX_STORES:
            break
        if cat_counts.get(cat, 0) >= CAT_CAPS.get(cat, 60):
            continue

        gx, gz = int(math.floor(bx / CELL)), int(math.floor(bz / CELL))
        near_bldgs = set()
        for ox in (-1, 0, 1):
            for oz in (-1, 0, 1):
                for bid in bldg_grid.get((gx + ox, gz + oz), ()):
                    near_bldgs.add(bid)

        best_match = None
        best_cost = 1e9

        for bid in near_bldgs:
            b = buildings[bid]
            # Quick AABB reject
            max_search = 28.0 if (-980 <= bx <= -200 and -280 <= bz <= 260) else 22.0
            if bx < b["minX"] - max_search or bx > b["maxX"] + max_search or bz < b["minZ"] - max_search or bz > b["maxZ"] + max_search:
                continue
            inside = point_in_poly(bx, bz, b["pts"])
            pts = b["pts"]
            n = len(pts)
            for ei in range(n):
                if (bid, ei) in used_edges:
                    continue
                x1, z1 = pts[ei]
                x2, z2 = pts[(ei + 1) % n]
                elen = math.hypot(x2 - x1, z2 - z1)
                if elen < 4.2 or elen > 45.0:
                    continue
                mx, mz = (x1 + x2) * 0.5, (z1 + z2) * 0.5
                d_pt = math.hypot(bx - mx, bz - mz)
                if not inside and d_pt > max_search:
                    continue
                if inside and d_pt > 28.0:
                    continue

                # Outward normal of edge (verified away from polygon centroid)
                dx, dz = (x2 - x1) / elen, (z2 - z1) / elen
                nx, nz = dz * b["norm_sign"], -dx * b["norm_sign"]
                # Verify normal points outward (test point 0.4m out should be outside polygon)
                if point_in_poly(mx + nx * 0.4, mz + nz * 0.4, pts):
                    nx, nz = -nx, -nz

                # Skip if sign center falls inside a handcrafted Arcos storefront or BQ crossing
                if in_handcrafted_arcos_strip(mx, mz) or in_bq_crossing(mx, mz):
                    continue

                # Check nearest road in front of this facade!
                rd, rcx, rcz, rk = nearest_road_point(mx + nx * 1.0, mz + nz * 1.0)
                if rd > 28.0:
                    continue
                # Ensure road actually lies in front of the outward normal (dot > 0.35)
                vx, vz = rcx - mx, rcz - mz
                vlen = math.hypot(vx, vz) + 1e-6
                if (vx * nx + vz * nz) / vlen < 0.35:
                    continue
                # Ensure the sign itself isn't overlapping the road asphalt
                if rd < 1.2:
                    continue

                cost = d_pt + rd * 0.65 - (4.0 if rk in ("T", "P", "S", "D") else 0.0)
                if cost < best_cost:
                    best_cost = cost
                    best_match = (bid, ei, mx, mz, nx, nz, elen, b["h"])

        if not best_match:
            continue

        bid, ei, mx, mz, nx, nz, elen, bh = best_match
        # Slightly denser in Centro Histórico (10.5m), wider elsewhere (14m)
        min_sep = 10.5 if (-980 <= mx <= -200 and -280 <= mz <= 260) else 14.0
        if too_close(mx, mz, min_sep):
            continue

        used_edges.add((bid, ei))
        placed_pts.append((mx, mz))
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        yaw = math.atan2(nx, nz)  # Three.js +Z faces outward along (nx, nz)
        sign_w = round(min(7.2, max(3.6, elen * 0.68)), 2)
        sign_y = round(min(max(2.95, bh * 0.36), 3.65), 2)

        selected.append({
            "x": round(mx + nx * 0.14, 2),
            "z": round(mz + nz * 0.14, 2),
            "r": round(yaw, 3),
            "w": sign_w,
            "y": sign_y,
            "n": name,
            "c": cat,
        })

    # Category stats
    from collections import Counter
    cats = Counter(s["c"] for s in selected)
    payload = {
        "source": "INEGI DENUE Querétaro (22)",
        "count": len(selected),
        "stores": selected,
    }
    OUT_JSON.write_text(json.dumps(payload, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(selected)} real DENUE storefronts to {OUT_JSON} ({OUT_JSON.stat().st_size / 1024:.1f} KB)")
    print("Categories:", dict(cats))

    # Print nearby spots for verification
    spots = {
        "zenea": (-771.8, 4.9),
        "alameda": (-292.1, 729.6),
        "arcos": (974.5, -131.0),
        "plaza_armas": (-483.5, -2.4),
    }
    for sname, (sx, sz) in spots.items():
        near = sorted(selected, key=lambda s: math.hypot(s["x"] - sx, s["z"] - sz))[:6]
        print(f"\nNearest to {sname}:")
        for s in near:
            d = math.hypot(s["x"] - sx, s["z"] - sz)
            print(f"  d={d:5.1f}m [{s['c']:8s}] {s['n']} @ ({s['x']}, {s['z']}) w={s['w']}")


if __name__ == "__main__":
    main()

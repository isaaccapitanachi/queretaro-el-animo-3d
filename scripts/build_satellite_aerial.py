#!/usr/bin/env python3
"""
Legal open-source Esri World Imagery aerial data pipeline for Querétaro en 3D.
(Zero Google Maps/Places APIs!)

Source:
  Esri World Imagery (ArcGIS REST MapServer tiles, zoom 16):
  https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}

Outputs:
  - public/data/queretaro_aerial.jpg       (1024x616, JPEG q=76, < 300 KB, X:-1600..1920, Z:-1000..1120)
  - public/data/queretaro_roof_colors.json (6,712 satellite-sampled hex roof colors, < 65 KB)
  - public/data/queretaro_canopy_trees.json (~750 real green canopy [x, z] positions, < 20 KB)
"""

from __future__ import annotations

import concurrent.futures
import io
import json
import math
import sys
from pathlib import Path

import numpy as np
import requests
from PIL import Image, ImageEnhance

ROOT = Path(__file__).resolve().parent.parent
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
OUT_AERIAL = ROOT / "public" / "data" / "queretaro_aerial.jpg"
OUT_ROOFS = ROOT / "public" / "data" / "queretaro_roof_colors.json"
OUT_TREES = ROOT / "public" / "data" / "queretaro_canopy_trees.json"

# Exact DEM world bounds from public/data/queretaro_dem.json
X_MIN, X_MAX = -1600.0, 1920.0  # width  = 3520 m
Z_MIN, Z_MAX = -1000.0, 1120.0  # height = 2120 m
ZOOM = 16
OUT_W, OUT_H = 1024, 616  # matches 3520:2120 = 1.6604 aspect ratio closely (1024/616 = 1.6623)

# Exact BQ crossing local frame from src/arcosCrossing.ts
BQ_O = (1316.2241, -406.7503)
BQ_U = (0.66854, 0.74368)
BQ_V = (0.74368, -0.66854)

# Distrito Alameda superblock exclusion (Estadio pitch + Péndulo + Gómez Morín donut)
DA_OX, DA_OZ = -200.0, 750.0
DA_TH = math.radians(-20.74)
DA_CU, DA_SU = math.cos(DA_TH), math.sin(DA_TH)

ESRI_URL = "https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}"
UA = "Queretaro3D/1.0 (open-data-aerial-pipeline)"


def make_proj(origin: dict[str, float]):
    lat0, lon0 = origin["lat"], origin["lon"]
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat0))

    def xz_to_latlon(x: float, z: float) -> tuple[float, float]:
        return lat0 - z / m_lat, lon0 + x / m_lon

    return xz_to_latlon


def latlon_to_tile_xy(lat: float, lon: float, z: int) -> tuple[float, float]:
    n = 1 << z
    tx = (lon + 180.0) / 360.0 * n
    ty = (1.0 - math.log(math.tan(math.radians(lat)) + 1.0 / math.cos(math.radians(lat))) / math.pi) / 2.0 * n
    return tx, ty


def bq_loc(x: float, z: float) -> tuple[float, float]:
    dx, dz = x - BQ_O[0], z - BQ_O[1]
    return dx * BQ_V[0] + dz * BQ_V[1], dx * BQ_U[0] + dz * BQ_U[1]


def in_distrito_alameda_exclusion(x: float, z: float) -> bool:
    dx, dz = x - DA_OX, z - DA_OZ
    u = dx * DA_CU + dz * DA_SU
    v = -dx * DA_SU + dz * DA_CU
    return (-172.0 <= u <= 125.0) and (-25.0 <= v <= 198.0)


def point_in_poly(x: float, z: float, poly: list[list[float]]) -> bool:
    inside = False
    n = len(poly)
    j = n - 1
    for i in range(n):
        xi, zi = poly[i][0], poly[i][1]
        xj, zj = poly[j][0], poly[j][1]
        if ((zi > z) != (zj > z)) and (x < (xj - xi) * (z - zi) / ((zj - zi) or 1e-12) + xi):
            inside = not inside
        j = i
    return inside


def fetch_esri_mosaic(xz_to_latlon) -> tuple[Image.Image, np.ndarray]:
    corners = [xz_to_latlon(x, z) for x in (X_MIN, X_MAX) for z in (Z_MIN, Z_MAX)]
    txs = [latlon_to_tile_xy(la, lo, ZOOM)[0] for la, lo in corners]
    tys = [latlon_to_tile_xy(la, lo, ZOOM)[1] for la, lo in corners]
    tx0, tx1 = int(math.floor(min(txs))), int(math.floor(max(txs)))
    ty0, ty1 = int(math.floor(min(tys))), int(math.floor(max(tys)))
    nx, ny = tx1 - tx0 + 1, ty1 - ty0 + 1
    print(f"[AERIAL] Fetching {nx}x{ny} = {nx*ny} Esri World Imagery tiles (z={ZOOM})...")

    def fetch_one(coord: tuple[int, int]):
        tx, ty = coord
        url = ESRI_URL.format(z=ZOOM, y=ty, x=tx)
        r = requests.get(url, headers={"User-Agent": UA}, timeout=20)
        r.raise_for_status()
        return tx, ty, Image.open(io.BytesIO(r.content)).convert("RGB")

    mosaic = Image.new("RGB", (nx * 256, ny * 256))
    coords = [(tx, ty) for ty in range(ty0, ty1 + 1) for tx in range(tx0, tx1 + 1)]
    with concurrent.futures.ThreadPoolExecutor(max_workers=10) as ex:
        for tx, ty, tile in ex.map(fetch_one, coords):
            mosaic.paste(tile, ((tx - tx0) * 256, (ty - ty0) * 256))

    # Reproject/crop exact world bounds X:[-1600..1920], Z:[-1000..1120] linearly in local (X, Z)
    # Using exact WebMercator pixel bounds at NW (X_MIN, Z_MIN) and SE (X_MAX, Z_MAX)
    nw_tx, nw_ty = latlon_to_tile_xy(*xz_to_latlon(X_MIN, Z_MIN), ZOOM)
    se_tx, se_ty = latlon_to_tile_xy(*xz_to_latlon(X_MAX, Z_MAX), ZOOM)
    px0 = (nw_tx - tx0) * 256.0
    py0 = (nw_ty - ty0) * 256.0
    px1 = (se_tx - tx0) * 256.0
    py1 = (se_ty - ty0) * 256.0
    crop = mosaic.crop((px0, py0, px1, py1))
    print(f"[AERIAL] Exact local-world crop: {crop.size[0]}x{crop.size[1]} px")
    return crop, np.array(crop, dtype=np.uint8)


def tone_balance_ps1(img: Image.Image) -> Image.Image:
    """Gentle warm-balance & shadow lift so imagery blends harmoniously in Día/Atardecer/Noche."""
    arr = np.array(img, dtype=np.float32) / 255.0
    # Lift pitch-black satellite shadows gently (gamma-ish floor lift)
    arr = np.power(np.clip(arr, 0.0, 1.0), 0.90)
    arr = 0.06 + arr * 0.90
    # Subtle warm sandstone tint to match Querétaro PS1 palette
    arr[:, :, 0] *= 1.03
    arr[:, :, 1] *= 1.00
    arr[:, :, 2] *= 0.94
    out = Image.fromarray(np.clip(arr * 255.0, 0, 255).astype(np.uint8), mode="RGB")
    out = ImageEnhance.Color(out).enhance(0.92)
    out = ImageEnhance.Contrast(out).enhance(0.96)
    return out


def extract_roof_colors(city: dict, raw_rgb: np.ndarray) -> list[str]:
    h, w, _ = raw_rgb.shape
    colors: list[str] = []
    # Fallback palette if any polygon lands outside crop
    fallback = (188, 126, 98)

    for b in city["buildings"]:
        pts = b["p"]
        xs = [p[0] for p in pts]
        zs = [p[1] for p in pts]
        cx = sum(xs) / len(xs)
        cz = sum(zs) / len(zs)
        # Map local XZ -> pixel coords in raw_rgb
        px0 = max(0, int((min(xs) - X_MIN) / (X_MAX - X_MIN) * (w - 1)))
        px1 = min(w - 1, int((max(xs) - X_MIN) / (X_MAX - X_MIN) * (w - 1)))
        py0 = max(0, int((min(zs) - Z_MIN) / (Z_MAX - Z_MIN) * (h - 1)))
        py1 = min(h - 1, int((max(zs) - Z_MIN) / (Z_MAX - Z_MIN) * (h - 1)))
        if px1 <= px0 or py1 <= py0:
            pcx = max(0, min(w - 1, int((cx - X_MIN) / (X_MAX - X_MIN) * (w - 1))))
            pcy = max(0, min(h - 1, int((cz - Z_MIN) / (Z_MAX - Z_MIN) * (h - 1))))
            r, g, bl = [int(v) for v in raw_rgb[pcy, pcx]]
        else:
            # Sample inner 60% of bbox to avoid street shadow bleed at building edges
            mx = max(0, int((px1 - px0) * 0.2))
            my = max(0, int((py1 - py0) * 0.2))
            sub = raw_rgb[py0 + my : max(py0 + my + 1, py1 - my + 1), px0 + mx : max(px0 + mx + 1, px1 - mx + 1)]
            if sub.size == 0:
                r, g, bl = fallback
            else:
                med = np.median(sub.reshape(-1, 3), axis=0)
                r, g, bl = int(med[0]), int(med[1]), int(med[2])

        # Gently lift shadows / normalize brightness via gamma curve so roofs work
        # multiplied by getPs1RoofTexture() without artificially exaggerating (r-b)
        # into uniform terracotta — keeps terracotta, gray concrete, light azotea & slate distinct!
        luma = 0.299 * r + 0.587 * g + 0.114 * bl
        if luma < 1e-3:
            r, g, bl = fallback
            luma = 0.299 * r + 0.587 * g + 0.114 * bl
        target_luma = min(226.0, max(112.0, 92.0 + luma * 0.60))
        # Blend additive lift with modest multiplicative scale so neutral concrete stays neutral
        ratio = target_luma / luma
        rn = r * 0.45 * ratio + (r + (target_luma - luma)) * 0.55
        gn = g * 0.45 * ratio + (g + (target_luma - luma)) * 0.55
        bn = bl * 0.45 * ratio + (bl + (target_luma - luma)) * 0.55
        # Remove slight Esri dry-season yellow cast on low-saturation concrete roofs
        # while preserving vivid terracotta/tile roofs untouched
        sat = max(rn, gn, bn) - min(rn, gn, bn)
        if sat < 42.0 and rn > bn:
            cool = (42.0 - sat) / 42.0 * 0.42
            avg = (rn + gn + bn) / 3.0
            rn = rn + (avg - rn) * cool
            gn = gn + (avg - gn) * cool
            bn = bn + (avg - bn) * cool
        rn = int(max(68, min(240, round(rn))))
        gn = int(max(68, min(238, round(gn))))
        bn = int(max(68, min(236, round(bn))))
        colors.append(f"#{rn:02x}{gn:02x}{bn:02x}")

    return colors


def extract_canopy_trees(city: dict, raw_rgb: np.ndarray) -> list[list[float]]:
    h, w, _ = raw_rgb.shape
    rng = np.random.default_rng(4242)

    # Spatial hash for buildings & non-pedestrian roads so filtering is blazing fast
    CELL = 40.0
    b_grid: dict[tuple[int, int], list[tuple[float, float, float, float, list[list[float]]]]] = {}
    for b in city["buildings"]:
        pts = b["p"]
        xs = [p[0] for p in pts]
        zs = [p[1] for p in pts]
        b0x, b1x, b0z, b1z = min(xs) - 2.0, max(xs) + 2.0, min(zs) - 2.0, max(zs) + 2.0
        rec = (b0x, b1x, b0z, b1z, pts)
        for gx in range(int(math.floor(b0x / CELL)), int(math.floor(b1x / CELL)) + 1):
            for gz in range(int(math.floor(b0z / CELL)), int(math.floor(b1z / CELL)) + 1):
                b_grid.setdefault((gx, gz), []).append(rec)

    r_grid: dict[tuple[int, int], list[tuple[float, float, float, float, float]]] = {}
    for rd in city["roads"]:
        if rd["k"] == "D":
            continue
        clr = rd["w"] * 0.5 + 2.4
        pts = rd["p"]
        for i in range(len(pts) - 1):
            x1, z1 = pts[i]
            x2, z2 = pts[i + 1]
            r0x, r1x = min(x1, x2) - clr, max(x1, x2) + clr
            r0z, r1z = min(z1, z2) - clr, max(z1, z2) + clr
            seg = (x1, z1, x2, z2, clr)
            for gx in range(int(math.floor(r0x / CELL)), int(math.floor(r1x / CELL)) + 1):
                for gz in range(int(math.floor(r0z / CELL)), int(math.floor(r1z / CELL)) + 1):
                    r_grid.setdefault((gx, gz), []).append(seg)

    def blocked(x: float, z: float) -> bool:
        # BQ crossing box
        bp, bq = bq_loc(x, z)
        if abs(bp) <= 36.0 and -135.0 <= bq <= 215.0:
            return True
        # Distrito Alameda hero superblock (preserve Estadio turf & Gómez Morín patio!)
        if in_distrito_alameda_exclusion(x, z):
            return True
        key = (int(math.floor(x / CELL)), int(math.floor(z / CELL)))
        for b0x, b1x, b0z, b1z, pts in b_grid.get(key, ()):
            if b0x <= x <= b1x and b0z <= z <= b1z:
                if point_in_poly(x, z, pts):
                    return True
        for x1, z1, x2, z2, clr in r_grid.get(key, ()):
            dx, dz = x2 - x1, z2 - z1
            l2 = dx * dx + dz * dz
            t = max(0.0, min(1.0, ((x - x1) * dx + (z - z1) * dz) / l2)) if l2 > 1e-4 else 0.0
            if math.hypot(x - (x1 + t * dx), z - (z1 + t * dz)) < clr:
                return True
        return False

    # Existing tree points so we don't stack doubles right on top of OSM trees
    existing = city.get("trees", [])
    t_grid: dict[tuple[int, int], list[tuple[float, float]]] = {}
    for tx, tz in existing:
        t_grid.setdefault((int(math.floor(tx / 16.0)), int(math.floor(tz / 16.0))), []).append((tx, tz))

    def near_existing(x: float, z: float) -> bool:
        cx, cz = int(math.floor(x / 16.0)), int(math.floor(z / 16.0))
        for gx in (cx - 1, cx, cx + 1):
            for gz in (cz - 1, cz, cz + 1):
                for ex, ez in t_grid.get((gx, gz), ()):
                    if math.hypot(x - ex, z - ez) < 11.0:
                        return True
        return False

    candidates: list[tuple[float, float, float]] = []  # (greenness, x, z)
    step = 22.0
    x = X_MIN + 40.0
    while x <= X_MAX - 40.0:
        z = Z_MIN + 40.0
        while z <= Z_MAX - 40.0:
            jx = x + float(rng.uniform(-7.0, 7.0))
            jz = z + float(rng.uniform(-7.0, 7.0))
            px = max(0, min(w - 1, int((jx - X_MIN) / (X_MAX - X_MIN) * (w - 1))))
            py = max(0, min(h - 1, int((jz - Z_MIN) / (Z_MAX - Z_MIN) * (h - 1))))
            # Average small 3x3 patch to ignore single noisy pixels
            patch = raw_rgb[max(0, py - 1) : min(h, py + 2), max(0, px - 1) : min(w, px + 2)].astype(np.float32)
            mr, mg, mb = patch.mean(axis=(0, 1))
            if mg > mr * 1.12 and mg > mb * 1.15 and mg > 48.0:
                if not blocked(jx, jz) and not near_existing(jx, jz):
                    score = mg - max(mr, mb)
                    candidates.append((float(score), round(jx, 1), round(jz, 1)))
            z += step
        x += step

    # Sort by strongest lush canopy signal & cap cleanly at ~750 trees
    candidates.sort(key=lambda c: -c[0])
    chosen = [[cx, cz] for _, cx, cz in candidates[:750]]
    print(f"[TREES] Detected {len(candidates)} clean canopy candidates -> kept {len(chosen)}")
    return chosen


def main() -> int:
    city = json.loads(CITY_JSON.read_text(encoding="utf-8"))
    xz_to_latlon = make_proj(city["origin"])

    crop_img, raw_rgb = fetch_esri_mosaic(xz_to_latlon)

    # 1. Save tone-balanced PS1 aerial JPG (1024x616, q=76)
    aerial = tone_balance_ps1(crop_img).resize((OUT_W, OUT_H), Image.Resampling.LANCZOS)
    aerial.save(OUT_AERIAL, format="JPEG", quality=76, optimize=True)
    print(f"[WRITE] {OUT_AERIAL} ({OUT_AERIAL.stat().st_size:,} bytes, {OUT_W}x{OUT_H})")

    # 2. Sample per-building roof colors from un-altered Esri RGB mosaic
    roof_colors = extract_roof_colors(city, raw_rgb)
    roof_payload = {
        "source": "Esri World Imagery z16",
        "count": len(roof_colors),
        "colors": roof_colors,
    }
    OUT_ROOFS.write_text(json.dumps(roof_payload, separators=(",", ":")), encoding="utf-8")
    print(f"[WRITE] {OUT_ROOFS} ({OUT_ROOFS.stat().st_size:,} bytes, {len(roof_colors)} roofs)")

    # Print quick hue/brightness distribution check
    rgbs = np.array([[int(c[1:3], 16), int(c[3:5], 16), int(c[5:7], 16)] for c in roof_colors], dtype=np.float32)
    red_dom = int(((rgbs[:, 0] - rgbs[:, 2]) > 22).sum())
    light_az = int((rgbs.mean(axis=1) >= 180).sum())
    dark_slate = int((rgbs.mean(axis=1) < 128).sum())
    print(f"[ROOFS] Sample: {roof_colors[:8]}")
    print(f"[ROOFS] Mix: warm/terracotta={red_dom} light_azotea={light_az} dark_slate={dark_slate} avgRGB={tuple(round(float(v),1) for v in rgbs.mean(axis=0))}")

    # 3. Extract green canopy trees outside roads/buildings/BQ/Distrito Alameda
    trees = extract_canopy_trees(city, raw_rgb)
    trees_payload = {
        "source": "Esri World Imagery (ArcGIS MapServer z16) green canopy detection, filtered clear of roads/buildings/BQ/Estadio",
        "count": len(trees),
        "trees": trees,
    }
    OUT_TREES.write_text(json.dumps(trees_payload, separators=(",", ":")), encoding="utf-8")
    print(f"[WRITE] {OUT_TREES} ({OUT_TREES.stat().st_size:,} bytes, {len(trees)} trees)")
    return 0


if __name__ == "__main__":
    sys.exit(main())

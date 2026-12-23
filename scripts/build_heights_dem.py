#!/usr/bin/env python3
"""
Etapa 5 data pipeline: real terrain elevation (DEM) and real building heights
for Santiago de Querétaro, using ONLY open data sources (no Google APIs).

Outputs:
  - public/data/queretaro_dem.json     (~10 KB, regular grid anchored at BQ_O)
  - public/data/queretaro_heights.json (~40 KB, 6,712 per-building heights + provenance)

Open data sources:
  1. Terrain DEM:
     - AWS Open Data Terrain Tiles (Terrarium PNGs, zoom 14, ~9 m/px sampling of SRTM/GMTED)
       https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png
     - Cross-checked against Open-Meteo Elevation API (Copernicus DEM) at landmark points
  2. Building heights:
     - Tier 1 ('o'): OpenStreetMap Overpass API (ODbL) — exact `height`, `building:levels`,
       and `building:part` tags (including roof height where tagged).
     - Tier 2 ('w'): DLR World Settlement Footprint 3D V02 Building Height (CC-BY-4.0,
       TanDEM-X 2.8 arcsec / ~86.6 m global radar grid), fetched via HTTP Range request
       for the single 512x512 LZW tile covering Querétaro.
       https://download.geoservice.dlr.de/WSF3D/files/global/WSF3D_V02_BuildingHeight.tif
       (Esch et al., 2022, Remote Sensing of Environment 270, 112877.)
     - Tier 3 ('f'): Original public/data/queretaro.json fallback height if neither matched.

NOTE on BQ crossing frame:
  Exact local frame from src/arcosCrossing.ts:
    BQ_O = (1316.2241, -406.7503)
    BQ_U = (0.66854, 0.74368)   # +q (SSE along Blvd. Bernardo Quintana)
    BQ_V = (0.74368, -0.66854)  # +p (ENE along Calzada de los Arcos)
"""

from __future__ import annotations

import io
import json
import math
import re
import sys
from pathlib import Path
from typing import Any

import numpy as np
import requests
from PIL import Image
from scipy.ndimage import gaussian_filter

ROOT = Path(__file__).resolve().parent.parent
CITY_JSON = ROOT / "public" / "data" / "queretaro.json"
OUT_DEM = ROOT / "public" / "data" / "queretaro_dem.json"
OUT_HEIGHTS = ROOT / "public" / "data" / "queretaro_heights.json"

# Exact Blvd. Bernardo Quintana x Calzada de los Arcos frame from src/arcosCrossing.ts
BQ_O = (1316.2241, -406.7503)
BQ_U = (0.66854, 0.74368)
BQ_V = (0.74368, -0.66854)
BQ_ROT = math.atan2(BQ_U[0], BQ_V[0])

# Flat apron in BQ local coords (p, q) — covers trench, bridge, portals, and ramps
FLAT_BOX_PQ = (-55.0, 55.0, -145.0, 155.0)
BLEND_MARGIN_M = 90.0

# DEM regular grid covering the city + margin
DEM_X_MIN, DEM_X_MAX, DEM_NX = -1600.0, 1920.0, 45  # dx = 80.0 m
DEM_Z_MIN, DEM_Z_MAX, DEM_NZ = -1000.0, 1120.0, 29  # dz = 75.71 m
DEM_ZOOM = 14
DEM_SOFT_CAP_M = 22.0  # Soft knee only for steep far-east Loma Dorada ridge (> +22 m)
DEM_SOFT_KNEE_M = 18.0

# DLR WSF3D V02 global GeoTIFF URL & tile constants
WSF3D_URL = "https://download.geoservice.dlr.de/WSF3D/files/global/WSF3D_V02_BuildingHeight.tif"
OVERPASS_URL = "https://overpass-api.de/api/interpreter"
OPEN_METEO_URL = "https://api.open-meteo.com/v1/elevation"
USER_AGENT = "Queretaro3D/1.0 (open-data-pipeline)"


# ---------------------------------------------------------------------------
# Coordinate helpers
# ---------------------------------------------------------------------------

def make_proj(origin: dict[str, float]):
    lat0 = origin["lat"]
    lon0 = origin["lon"]
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat0))

    def xz_to_latlon(x: float, z: float) -> tuple[float, float]:
        return lat0 - z / m_lat, lon0 + x / m_lon

    def latlon_to_xz(lat: float, lon: float) -> tuple[float, float]:
        return (lon - lon0) * m_lon, (lat0 - lat) * m_lat

    return xz_to_latlon, latlon_to_xz


def bq_loc(x: float, z: float) -> tuple[float, float]:
    dx = x - BQ_O[0]
    dz = z - BQ_O[1]
    return dx * BQ_V[0] + dz * BQ_V[1], dx * BQ_U[0] + dz * BQ_U[1]


def latlon_to_tile_xy(lat: float, lon: float, z: int) -> tuple[float, float]:
    n = 1 << z
    tx = (lon + 180.0) / 360.0 * n
    ty = (1.0 - math.log(math.tan(math.radians(lat)) + 1.0 / math.cos(math.radians(lat))) / math.pi) / 2.0 * n
    return tx, ty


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


def poly_centroid(poly: list[list[float]]) -> tuple[float, float]:
    n = len(poly)
    if n == 0:
        return 0.0, 0.0
    return sum(p[0] for p in poly) / n, sum(p[1] for p in poly) / n


def bq_apron_weight(x: float, z: float) -> float:
    """Returns 1.0 inside flat BQ corridor, cosine-tapered to 0.0 at BLEND_MARGIN_M outside."""
    p, q = bq_loc(x, z)
    p0, p1, q0, q1 = FLAT_BOX_PQ
    dp = max(p0 - p, 0.0, p - p1)
    dq = max(q0 - q, 0.0, q - q1)
    dist = math.hypot(dp, dq)
    if dist <= 0.0:
        return 1.0
    if dist >= BLEND_MARGIN_M:
        return 0.0
    t = dist / BLEND_MARGIN_M
    return 0.5 * (1.0 + math.cos(math.pi * t))


def soft_cap_high(dy: float) -> float:
    """Preserve real meters up to DEM_SOFT_CAP_M; gently saturate far-east ridge beyond."""
    if dy <= DEM_SOFT_CAP_M:
        return dy
    return DEM_SOFT_CAP_M + DEM_SOFT_KNEE_M * math.tanh((dy - DEM_SOFT_CAP_M) / DEM_SOFT_KNEE_M)


def bilinear_grid(x: float, z: float, grid: np.ndarray) -> float:
    fx = (x - DEM_X_MIN) / (DEM_X_MAX - DEM_X_MIN) * (DEM_NX - 1)
    fz = (z - DEM_Z_MIN) / (DEM_Z_MAX - DEM_Z_MIN) * (DEM_NZ - 1)
    fx = min(max(fx, 0.0), DEM_NX - 1.0001)
    fz = min(max(fz, 0.0), DEM_NZ - 1.0001)
    ix, iz = int(fx), int(fz)
    tx, tz = fx - ix, fz - iz
    v00 = float(grid[iz, ix])
    v10 = float(grid[iz, ix + 1])
    v01 = float(grid[iz + 1, ix])
    v11 = float(grid[iz + 1, ix + 1])
    return (v00 * (1.0 - tx) + v10 * tx) * (1.0 - tz) + (v01 * (1.0 - tx) + v11 * tx) * tz


# ---------------------------------------------------------------------------
# Part 1: DEM from AWS Open Data Terrain Tiles (Terrarium z14)
# ---------------------------------------------------------------------------

def build_dem(city: dict[str, Any], xz_to_latlon) -> dict[str, Any]:
    print("[DEM] Fetching AWS Open Data Terrain Tiles (Terrarium z=14)...")
    corners = [xz_to_latlon(x, z) for x in (DEM_X_MIN, DEM_X_MAX) for z in (DEM_Z_MIN, DEM_Z_MAX)]
    txs = [latlon_to_tile_xy(la, lo, DEM_ZOOM)[0] for la, lo in corners]
    tys = [latlon_to_tile_xy(la, lo, DEM_ZOOM)[1] for la, lo in corners]

    tiles: dict[tuple[int, int], np.ndarray] = {}
    session = requests.Session()
    session.headers["User-Agent"] = USER_AGENT
    for ix in range(int(min(txs)), int(max(txs)) + 1):
        for iy in range(int(min(tys)), int(max(tys)) + 1):
            url = f"https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{DEM_ZOOM}/{ix}/{iy}.png"
            r = session.get(url, timeout=20)
            r.raise_for_status()
            rgb = np.array(Image.open(io.BytesIO(r.content)).convert("RGB"), dtype=np.float32)
            tiles[(ix, iy)] = rgb[:, :, 0] * 256.0 + rgb[:, :, 1] + rgb[:, :, 2] / 256.0 - 32768.0
    print(f"[DEM] Fetched {len(tiles)} Terrarium tiles.")

    def sample_raw(x: float, z: float) -> float:
        la, lo = xz_to_latlon(x, z)
        tx, ty = latlon_to_tile_xy(la, lo, DEM_ZOOM)
        ti, tj = int(tx), int(ty)
        arr = tiles[(ti, tj)]
        px = min(max((tx - ti) * 256.0, 0.0), 255.0)
        py = min(max((ty - tj) * 256.0, 0.0), 255.0)
        x0, y0 = int(math.floor(px)), int(math.floor(py))
        x1, y1 = min(x0 + 1, 255), min(y0 + 1, 255)
        fx, fy = px - x0, py - y0
        v00, v10 = float(arr[y0, x0]), float(arr[y0, x1])
        v01, v11 = float(arr[y1, x0]), float(arr[y1, x1])
        return (v00 * (1.0 - fx) + v10 * fx) * (1.0 - fy) + (v01 * (1.0 - fx) + v11 * fx) * fy

    dx = (DEM_X_MAX - DEM_X_MIN) / (DEM_NX - 1)
    dz = (DEM_Z_MAX - DEM_Z_MIN) / (DEM_NZ - 1)
    raw_grid = np.zeros((DEM_NZ, DEM_NX), dtype=np.float64)
    for iz in range(DEM_NZ):
        z = DEM_Z_MIN + iz * dz
        for ix in range(DEM_NX):
            x = DEM_X_MIN + ix * dx
            raw_grid[iz, ix] = sample_raw(x, z)

    raw_min = float(raw_grid.min())
    raw_max = float(raw_grid.max())
    anchor_raw_m = sample_raw(BQ_O[0], BQ_O[1])

    # Mild Gaussian smoothing to suppress DSM canopy/building jitter while preserving hills
    smooth_grid = gaussian_filter(raw_grid, sigma=0.85, mode="nearest")
    anchor_m = bilinear_grid(BQ_O[0], BQ_O[1], smooth_grid)

    out_grid = np.zeros_like(smooth_grid)
    for iz in range(DEM_NZ):
        z = DEM_Z_MIN + iz * dz
        for ix in range(DEM_NX):
            x = DEM_X_MIN + ix * dx
            dy = float(smooth_grid[iz, ix] - anchor_m)
            dy = soft_cap_high(dy)
            w = bq_apron_weight(x, z)
            out_grid[iz, ix] = dy * (1.0 - w)

    # Zero every grid node that belongs to a cell touching FLAT_BOX_PQ so bilinear
    # interpolation anywhere inside FLAT_BOX_PQ is strictly 0.0000 m.
    pad_p = abs(BQ_V[0]) * dx + abs(BQ_V[1]) * dz
    pad_q = abs(BQ_U[0]) * dx + abs(BQ_U[1]) * dz
    for iz in range(DEM_NZ):
        z = DEM_Z_MIN + iz * dz
        for ix in range(DEM_NX):
            x = DEM_X_MIN + ix * dx
            p, q = bq_loc(x, z)
            p0, p1, q0, q1 = FLAT_BOX_PQ
            dp = max(p0 - p, 0.0, p - p1)
            dq = max(q0 - q, 0.0, q - q1)
            if dp <= pad_p and dq <= pad_q:
                out_grid[iz, ix] = 0.0

    # Smooth rounding to 2 decimals
    heights_flat = [round(float(v), 2) for v in out_grid.ravel()]
    # Normalize -0.0 -> 0.0
    heights_flat = [0.0 if v == 0.0 else v for v in heights_flat]
    out_arr = np.array(heights_flat, dtype=np.float64).reshape((DEM_NZ, DEM_NX))

    # Cross-check key landmarks against Open-Meteo Elevation API
    lm = city["landmarks"]
    check_pts = {
        "zenea": tuple(lm["jardin_zenea"]),
        "plaza_armas": tuple(lm["plaza_armas"]),
        "alameda": tuple(lm["alameda"]),
        "catedral": tuple(lm["catedral"]),
        "cruz": tuple(lm["cruz"]),
        "fundadores": tuple(lm["fundadores"]),
        "mirador": tuple(lm["mirador"]),
        "arcos_view": (974.5, -131.0),
        "bq_O": BQ_O,
        "bq_landmark": tuple(lm["bernardo_quintana_arcos"]),
    }
    try:
        names = list(check_pts.keys())
        lls = [xz_to_latlon(*check_pts[k]) for k in names]
        om_r = session.get(
            OPEN_METEO_URL,
            params={
                "latitude": ",".join(f"{la:.5f}" for la, _ in lls),
                "longitude": ",".join(f"{lo:.5f}" for _, lo in lls),
            },
            timeout=15,
        )
        om_r.raise_for_status()
        om_vals = om_r.json().get("elevation", [])
    except Exception as exc:
        print(f"[DEM] Open-Meteo cross-check skipped: {exc}")
        om_vals = [None] * len(check_pts)

    print("[DEM] Elevation check (meters):")
    print(f"  {'Point':14s} {'TerrariumRaw':>12s} {'OpenMeteo':>10s} {'DEM_y(rel)':>11s}")
    om_map: dict[str, float | None] = {}
    for k, omv in zip(check_pts.keys(), om_vals):
        x, z = check_pts[k]
        raw_v = sample_raw(x, z)
        rel_v = bilinear_grid(x, z, out_arr)
        om_s = f"{omv:10.1f}" if omv is not None else f"{'n/a':>10s}"
        print(f"  {k:14s} {raw_v:12.2f} {om_s} {rel_v:+11.2f}")
        om_map[k] = omv

    # Verify flatness across BQ flat box
    max_bq_abs = 0.0
    p0, p1, q0, q1 = FLAT_BOX_PQ
    for p in np.linspace(p0, p1, 12):
        for q in np.linspace(q0, q1, 20):
            x = BQ_O[0] + p * BQ_V[0] + q * BQ_U[0]
            z = BQ_O[1] + p * BQ_V[1] + q * BQ_U[1]
            max_bq_abs = max(max_bq_abs, abs(bilinear_grid(x, z, out_arr)))
    print(f"[DEM] Max |y| inside BQ flat box {FLAT_BOX_PQ}: {max_bq_abs:.4f} m")
    print(f"[DEM] Raw range: {raw_min:.2f}..{raw_max:.2f} m (anchor BQ_O={anchor_raw_m:.2f} m raw / {anchor_m:.2f} m smooth)")
    print(f"[DEM] Output relative range: {out_arr.min():+.2f}..{out_arr.max():+.2f} m")

    return {
        "source": "AWS Open Data Terrain Tiles (Terrarium z14, SRTM/GMTED) cross-checked with Open-Meteo Elevation API (Copernicus DEM)",
        "license": "Open data (Mapzen/Tilezen Terrain Tiles on AWS Open Data; Open-Meteo CC-BY-4.0)",
        "origin": city["origin"],
        "anchor": {
            "name": "Blvd. Bernardo Quintana x Calzada de los Arcos (BQ_O from src/arcosCrossing.ts)",
            "x": round(BQ_O[0], 4),
            "z": round(BQ_O[1], 4),
            "bqRot": round(BQ_ROT, 6),
            "flatBoxPQ": list(FLAT_BOX_PQ),
            "blendMarginM": BLEND_MARGIN_M,
            "maxAbsErrorInFlatBoxM": round(max_bq_abs, 4),
        },
        "rawMinM": round(raw_min, 2),
        "rawMaxM": round(raw_max, 2),
        "anchorM": round(anchor_raw_m, 2),
        "softCapStartM": DEM_SOFT_CAP_M,
        "minM": round(float(out_arr.min()), 2),
        "maxM": round(float(out_arr.max()), 2),
        "xMin": int(DEM_X_MIN),
        "xMax": int(DEM_X_MAX),
        "zMin": int(DEM_Z_MIN),
        "zMax": int(DEM_Z_MAX),
        "nx": DEM_NX,
        "nz": DEM_NZ,
        "heights": heights_flat,
    }


# ---------------------------------------------------------------------------
# Part 2: Real building heights (OSM Overpass + DLR WSF3D V02 TanDEM-X)
# ---------------------------------------------------------------------------

def parse_osm_height_m(tags: dict[str, str]) -> float | None:
    """Parse exact height in meters from OSM `height`, `building:levels`, and `roof:height`."""
    h_raw = tags.get("height")
    if h_raw:
        m = re.match(r"^\s*([0-9]+(?:\.[0-9]+)?)\s*(m|ft)?\s*$", str(h_raw), re.IGNORECASE)
        if m:
            val = float(m.group(1))
            if (m.group(2) or "").lower() == "ft":
                val *= 0.3048
            if 2.2 <= val <= 80.0:
                return val

    lv_raw = tags.get("building:levels")
    if lv_raw:
        m = re.match(r"^\s*([0-9]+(?:\.[0-9]+)?)", str(lv_raw))
        if m:
            lv = float(m.group(1))
            if 0.5 <= lv <= 30.0:
                roof = 0.0
                r_raw = tags.get("roof:height")
                if r_raw:
                    mr = re.match(r"^\s*([0-9]+(?:\.[0-9]+)?)", str(r_raw))
                    if mr:
                        roof = min(float(mr.group(1)), 12.0)
                val = lv * 3.2 + roof
                if 2.5 <= val <= 80.0:
                    return val
    return None


def fetch_osm_height_features(bbox: tuple[float, float, float, float], latlon_to_xz) -> list[dict[str, Any]]:
    s, w, n, e = bbox
    print(f"[HEIGHTS] Querying OSM Overpass for building & building:part heights in ({s:.4f},{w:.4f},{n:.4f},{e:.4f})...")
    q = f"""[out:json][timeout:45];
(
  way["building"]["height"]({s},{w},{n},{e});
  way["building"]["building:levels"]({s},{w},{n},{e});
  relation["building"]["height"]({s},{w},{n},{e});
  relation["building"]["building:levels"]({s},{w},{n},{e});
  way["building:part"]["height"]({s},{w},{n},{e});
  way["building:part"]["building:levels"]({s},{w},{n},{e});
  relation["building:part"]["height"]({s},{w},{n},{e});
  relation["building:part"]["building:levels"]({s},{w},{n},{e});
);
out geom;"""
    r = requests.post(
        OVERPASS_URL,
        data={"data": q},
        headers={"User-Agent": USER_AGENT},
        timeout=60,
    )
    r.raise_for_status()
    els = r.json().get("elements", [])
    feats = []
    for el in els:
        tags = el.get("tags", {})
        h = parse_osm_height_m(tags)
        if h is None:
            continue
        poly: list[list[float]] = []
        if "geometry" in el and len(el["geometry"]) >= 3:
            poly = [list(latlon_to_xz(g["lat"], g["lon"])) for g in el["geometry"]]
            # Drop closing duplicate vertex when computing centroid
            pts = poly[:-1] if len(poly) > 3 and poly[0] == poly[-1] else poly
            cx, cz = poly_centroid(pts)
        elif "center" in el:
            cx, cz = latlon_to_xz(el["center"]["lat"], el["center"]["lon"])
        elif "bounds" in el:
            b = el["bounds"]
            cx, cz = latlon_to_xz(0.5 * (b["minlat"] + b["maxlat"]), 0.5 * (b["minlon"] + b["maxlon"]))
        else:
            continue
        feats.append({
            "id": el["id"],
            "name": tags.get("name", ""),
            "is_part": "building:part" in tags,
            "h": round(h, 2),
            "cx": cx,
            "cz": cz,
            "poly": poly,
        })
    print(f"[HEIGHTS] Fetched {len(feats)} OSM features with real height/levels.")
    return feats


def tiff_lzw_decode(data: bytes) -> bytes:
    """Pure-Python MSB-first TIFF LZW decoder (early-change, Predictor=1)."""
    bits = 9
    bitbuf = 0
    bitlen = 0
    pos = 0
    n = len(data)
    clear_code = 256
    eoi_code = 257

    def next_code() -> int:
        nonlocal bitbuf, bitlen, pos
        while bitlen < bits:
            if pos >= n:
                return eoi_code
            bitbuf = (bitbuf << 8) | data[pos]
            pos += 1
            bitlen += 8
        bitlen -= bits
        return (bitbuf >> bitlen) & ((1 << bits) - 1)

    table = [bytes([i]) for i in range(256)] + [b"", b""]
    out = bytearray()
    prev = b""
    while True:
        code = next_code()
        if code == eoi_code:
            break
        if code == clear_code:
            table = [bytes([i]) for i in range(256)] + [b"", b""]
            bits = 9
            code = next_code()
            if code == eoi_code:
                break
            entry = table[code]
            out.extend(entry)
            prev = entry
            continue
        if code < len(table):
            entry = table[code]
        elif code == len(table):
            entry = prev + prev[:1]
        else:
            raise ValueError(f"Corrupt TIFF LZW code {code} (table size {len(table)})")
        out.extend(entry)
        if prev:
            table.append(prev + entry[:1])
            if len(table) == 511:
                bits = 10
            elif len(table) == 1023:
                bits = 11
            elif len(table) == 2047:
                bits = 12
        prev = entry
    return bytes(out)


class _HttpRangeFile(io.RawIOBase):
    """Minimal seekable HTTP Range reader for GeoTIFF header/tile access."""

    def __init__(self, url: str):
        self.url = url
        self.session = requests.Session()
        self.session.headers["User-Agent"] = USER_AGENT
        head = self.session.head(url, timeout=20)
        head.raise_for_status()
        self.size = int(head.headers["Content-Length"])
        self.pos = 0
        self.cache: dict[int, bytes] = {}
        self.block = 256 * 1024
        self.bytes_read = 0

    def readable(self) -> bool:
        return True

    def seekable(self) -> bool:
        return True

    def tell(self) -> int:
        return self.pos

    def seek(self, offset: int, whence: int = 0) -> int:
        if whence == 0:
            self.pos = offset
        elif whence == 1:
            self.pos += offset
        elif whence == 2:
            self.pos = self.size + offset
        return self.pos

    def _get(self, start: int, end: int) -> bytes:
        r = self.session.get(self.url, headers={"Range": f"bytes={start}-{end}"}, timeout=30)
        r.raise_for_status()
        self.bytes_read += len(r.content)
        return r.content

    def read(self, n: int | None = -1) -> bytes:
        if n is None or n < 0:
            n = self.size - self.pos
        n = min(n, self.size - self.pos)
        if n <= 0:
            return b""
        if n <= 65536:
            out = bytearray()
            cur = self.pos
            rem = n
            while rem > 0:
                bi = cur // self.block
                if bi not in self.cache:
                    bs = bi * self.block
                    be = min(bs + self.block - 1, self.size - 1)
                    self.cache[bi] = self._get(bs, be)
                off = cur - bi * self.block
                take = min(rem, len(self.cache[bi]) - off)
                out.extend(self.cache[bi][off : off + take])
                cur += take
                rem -= take
            self.pos = cur
            return bytes(out)
        data = self._get(self.pos, self.pos + n - 1)
        self.pos += len(data)
        return data


def fetch_wsf3d_tile(bbox: tuple[float, float, float, float]) -> tuple[np.ndarray, dict[str, Any]]:
    """Fetch only the WSF3D V02 GeoTIFF tile(s) covering Querétaro via HTTP Range."""
    import tifffile

    s, w, n, e = bbox
    print("[HEIGHTS] Reading DLR WSF3D V02 TanDEM-X GeoTIFF metadata via HTTP Range...")
    rf = _HttpRangeFile(WSF3D_URL)
    with tifffile.TiffFile(rf) as tif:
        page = tif.pages[0]
        sx, sy, _ = page.tags["ModelPixelScaleTag"].value
        _, _, _, x0, y0, _ = page.tags["ModelTiepointTag"].value
        tw, tl = page.tilewidth, page.tilelength
        tiles_per_row = (page.imagewidth + tw - 1) // tw

        c_min = int((w - x0) / sx) - 2
        c_max = int((e - x0) / sx) + 2
        r_min = int((y0 - n) / sy) - 2
        r_max = int((y0 - s) / sy) + 2

        tr0, tr1 = r_min // tl, r_max // tl
        tc0, tc1 = c_min // tw, c_max // tw
        full_h = (tr1 - tr0 + 1) * tl
        full_w = (tc1 - tc0 + 1) * tw
        mosaic = np.full((full_h, full_w), np.nan, dtype=np.float32)

        for tr in range(tr0, tr1 + 1):
            for tc in range(tc0, tc1 + 1):
                idx = tr * tiles_per_row + tc
                off = page.dataoffsets[idx]
                cnt = page.databytecounts[idx]
                rf.seek(off)
                raw = rf.read(cnt)
                dec = tiff_lzw_decode(raw)
                tile = np.frombuffer(dec, dtype="<i2").reshape((tl, tw)).astype(np.float32)
                # Negative values (-32767) are NoData; scale factor is 0.1 m/unit per README_BuildingHeight.txt
                tile = np.where(tile > 0, tile * 0.1, np.nan)
                ry = (tr - tr0) * tl
                cx = (tc - tc0) * tw
                mosaic[ry : ry + tl, cx : cx + tw] = tile

    # Crop tightly around bbox + 2px margin
    sr0, sr1 = r_min - tr0 * tl, r_max - tr0 * tl + 1
    sc0, sc1 = c_min - tc0 * tw, c_max - tc0 * tw + 1
    sub = mosaic[sr0:sr1, sc0:sc1]
    meta = {
        "x0": x0 + (c_min) * sx,
        "y0": y0 - (r_min) * sy,
        "sx": sx,
        "sy": sy,
        "rawValidCells": int(np.isfinite(sub).sum()),
        "totalCells": int(sub.size),
        "rawMaxM": round(float(np.nanmax(sub)), 1) if np.isfinite(sub).any() else None,
        "rawMedianM": round(float(np.nanmedian(sub)), 1) if np.isfinite(sub).any() else None,
        "bytesDownloaded": rf.bytes_read,
    }
    print(
        f"[HEIGHTS] WSF3D crop {sub.shape}: {meta['rawValidCells']}/{meta['totalCells']} valid cells, "
        f"med={meta['rawMedianM']}m, max={meta['rawMaxM']}m ({meta['bytesDownloaded']/1024:.0f} KB read)"
    )
    return sub, meta


def sample_wsf3d_robust(lat: float, lon: float, grid: np.ndarray, meta: dict[str, Any]) -> float | None:
    """
    Sample DLR WSF3D building height using bilinear interpolation over radar-spike-capped
    cells (capped at 26 m so isolated radar double-bounce spikes don't distort whole 90 m blocks).
    """
    h, w = grid.shape
    fc = (lon - meta["x0"]) / meta["sx"] - 0.5
    fr = (meta["y0"] - lat) / meta["sy"] - 0.5
    if fc < -0.5 or fr < -0.5 or fc > w - 0.5 or fr > h - 0.5:
        return None
    fc = min(max(fc, 0.0), w - 1.0001)
    fr = min(max(fr, 0.0), h - 1.0001)
    c0, r0 = int(fc), int(fr)
    tc, tr = fc - c0, fr - r0
    pts = [
        (grid[r0, c0], (1 - tc) * (1 - tr)),
        (grid[r0, c0 + 1], tc * (1 - tr)),
        (grid[r0 + 1, c0], (1 - tc) * tr),
        (grid[r0 + 1, c0 + 1], tc * tr),
    ]
    num = 0.0
    den = 0.0
    for val, wt in pts:
        if np.isfinite(val) and val > 0:
            # Clamp isolated TanDEM-X double-bounce outliers (e.g. 43-94m) to 26 m for block averaging
            v = min(float(val), 26.0)
            num += v * wt
            den += wt
    if den < 1e-6:
        return None
    return num / den


def build_heights(city: dict[str, Any], xz_to_latlon, latlon_to_xz) -> dict[str, Any]:
    buildings = city["buildings"]
    total = len(buildings)

    # Exact bbox covering all buildings (+ small margin)
    xs = [p[0] for b in buildings for p in b["p"]]
    zs = [p[1] for b in buildings for p in b["p"]]
    lat_s, lon_w = xz_to_latlon(min(xs) - 100.0, max(zs) + 100.0)
    lat_n, lon_e = xz_to_latlon(max(xs) + 100.0, min(zs) - 100.0)
    bbox = (lat_s, lon_w, lat_n, lon_e)

    osm_feats = fetch_osm_height_features(bbox, latlon_to_xz)
    wsf_grid, wsf_meta = fetch_wsf3d_tile(bbox)

    # Precompute building centroids
    centroids = [poly_centroid(b["p"]) for b in buildings]

    # Spatial index for OSM features: match each OSM building/part to best building in queretaro.json
    osm_matched_h: dict[int, float] = {}
    osm_matched_names: dict[int, str] = {}
    for feat in osm_feats:
        fx, fz, fh = feat["cx"], feat["cz"], feat["h"]
        best_idx = None
        best_dist = 1e9
        for i, b in enumerate(buildings):
            cx, cz = centroids[i]
            if abs(cx - fx) > 45.0 or abs(cz - fz) > 45.0:
                continue
            # Prefer exact point-in-polygon match (either OSM centroid in b.p, or b centroid in OSM poly)
            inside = point_in_poly(fx, fz, b["p"]) or (feat["poly"] and point_in_poly(cx, cz, feat["poly"]))
            d = math.hypot(cx - fx, cz - fz)
            if inside:
                score = d * 0.25
            elif d <= 14.0 and not feat["is_part"]:
                score = d
            else:
                continue
            if score < best_dist:
                best_dist = score
                best_idx = i
        if best_idx is not None:
            prev = osm_matched_h.get(best_idx, 0.0)
            # For multi-part buildings, keep tallest measured part
            if fh > prev:
                osm_matched_h[best_idx] = fh
                if feat["name"]:
                    osm_matched_names[best_idx] = feat["name"]

    heights_out: list[float] = []
    src_chars: list[str] = []
    osm_cnt = 0
    wsf_cnt = 0
    fb_cnt = 0

    for i, b in enumerate(buildings):
        cx, cz = centroids[i]
        cur_h = float(b.get("h", 6.2))
        btype = b.get("t", "")

        if i in osm_matched_h:
            h_final = osm_matched_h[i]
            # Preserve church/cathedral spire heights if OSM matched only a low nave/level
            if btype in ("cath", "chur", "temp") and cur_h > h_final:
                h_final = cur_h
            heights_out.append(round(h_final, 1))
            src_chars.append("o")
            osm_cnt += 1
            continue

        la, lo = xz_to_latlon(cx, cz)
        wh = sample_wsf3d_robust(la, lo, wsf_grid, wsf_meta)
        if wh is not None:
            # Physical floor of 3.0 m (Mexican 1-story adobe/masonry parapet house)
            h_final = max(3.0, wh)
            # Preserve known tall churches/landmarks when WSF3D averages them with plazas
            if btype in ("cath", "chur", "temp") and cur_h > h_final:
                h_final = cur_h
            # Preserve explicitly curated tall heights already > 12 m in queretaro.json (e.g. Hotel Mirabel)
            elif cur_h >= 12.0 and cur_h > h_final:
                h_final = cur_h
            heights_out.append(round(h_final, 1))
            src_chars.append("w")
            wsf_cnt += 1
        else:
            heights_out.append(round(cur_h, 1))
            src_chars.append("f")
            fb_cnt += 1

    arr = np.array(heights_out, dtype=np.float64)

    def zone_stats(label: str, pred):
        vals = [heights_out[i] for i in range(total) if pred(*centroids[i])]
        if not vals:
            return {"count": 0}
        a = np.array(vals)
        return {
            "count": int(a.size),
            "avgM": round(float(a.mean()), 2),
            "medianM": round(float(np.median(a)), 2),
            "p95M": round(float(np.percentile(a, 95)), 2),
            "maxM": round(float(a.max()), 1),
        }

    by_zone = {
        "centro_historico": zone_stats("centro", lambda x, z: -1250 <= x <= -200 and -250 <= z <= 250),
        "barrio_la_cruz": zone_stats("cruz", lambda x, z: 0 <= x <= 350 and -150 <= z <= 250),
        "alameda_constituyentes": zone_stats("constituyentes", lambda x, z: -900 <= x <= 100 and 450 <= z <= 950),
        "bernardo_quintana": zone_stats("bq", lambda x, z: 1000 <= x <= 1800 and -700 <= z <= 400),
    }

    print(f"[HEIGHTS] Coverage across {total} buildings:")
    print(f"  OSM exact (height/levels/part): {osm_cnt:5d} ({100*osm_cnt/total:.2f}%)")
    print(f"  DLR WSF3D V02 TanDEM-X (90m):   {wsf_cnt:5d} ({100*wsf_cnt/total:.2f}%)")
    print(f"  queretaro.json fallback:        {fb_cnt:5d} ({100*fb_cnt/total:.2f}%)")
    print(
        f"[HEIGHTS] Distribution: min={arr.min():.1f}m med={np.median(arr):.1f}m "
        f"avg={arr.mean():.2f}m p95={np.percentile(arr,95):.1f}m max={arr.max():.1f}m "
        f"(>12m: {int((arr>12).sum())}, >18m: {int((arr>18).sum())})"
    )
    print("[HEIGHTS] Zone breakdown:")
    for zname, zs in by_zone.items():
        print(f"  {zname:24s}: {zs}")

    print("[HEIGHTS] Sample landmark checks:")
    for idx in sorted(
        set(list(osm_matched_h.keys())[:10] + [5, 47, 53, 55, 61, 821, 1]),
        key=lambda i: -heights_out[i],
    )[:15]:
        b = buildings[idx]
        lbl = b.get("n") or osm_matched_names.get(idx) or ""
        print(
            f"  idx={idx:4d} src={src_chars[idx]} old={b['h']:5.1f}m new={heights_out[idx]:5.1f}m "
            f"t={b.get('t',''):4s} {lbl}"
        )

    return {
        "source": (
            "OpenStreetMap Overpass API (ODbL: building height, building:levels, building:part) + "
            "DLR WSF3D V02 Building Height (CC-BY-4.0, TanDEM-X ~86.6 m radar grid, Esch et al. 2022). "
            "Google Maps/Places and Google Open Buildings are excluded."
        ),
        "srcLegend": {
            "o": "osm_height_or_levels",
            "w": "dlr_wsf3d_v02_tandemx_90m_capped_26m",
            "f": "queretaro_json_fallback",
        },
        "totalBuildings": total,
        "matchedCount": osm_cnt + wsf_cnt,
        "osmCount": osm_cnt,
        "wsf3dCount": wsf_cnt,
        "fallbackCount": fb_cnt,
        "wsf3dMeta": {
            "rawValidCells": wsf_meta["rawValidCells"],
            "totalCells": wsf_meta["totalCells"],
            "rawMedianM": wsf_meta["rawMedianM"],
            "rawMaxM": wsf_meta["rawMaxM"],
            "outlierCapM": 26.0,
            "floorM": 3.0,
        },
        "stats": {
            "minM": round(float(arr.min()), 1),
            "medianM": round(float(np.median(arr)), 1),
            "avgM": round(float(arr.mean()), 2),
            "p95M": round(float(np.percentile(arr, 95)), 1),
            "maxM": round(float(arr.max()), 1),
            "gt12m": int((arr > 12.0).sum()),
            "gt18m": int((arr > 18.0).sum()),
            "byZone": by_zone,
        },
        "srcCode": "".join(src_chars),
        "heights": heights_out,
    }


def main() -> int:
    city = json.loads(CITY_JSON.read_text(encoding="utf-8"))
    xz_to_latlon, latlon_to_xz = make_proj(city["origin"])

    dem = build_dem(city, xz_to_latlon)
    OUT_DEM.write_text(json.dumps(dem, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"[WRITE] {OUT_DEM} ({OUT_DEM.stat().st_size:,} bytes)")

    heights = build_heights(city, xz_to_latlon, latlon_to_xz)
    OUT_HEIGHTS.write_text(json.dumps(heights, separators=(",", ":"), ensure_ascii=False), encoding="utf-8")
    print(f"[WRITE] {OUT_HEIGHTS} ({OUT_HEIGHTS.stat().st_size:,} bytes)")

    return 0


if __name__ == "__main__":
    sys.exit(main())

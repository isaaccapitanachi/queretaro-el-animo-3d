#!/usr/bin/env python3
"""Build the Centro Histórico temples/monuments identification inventory.

Per the planning doc (datasets-objetivo-queretaro-3d.md §5): the INAH catalogue
of historic monuments (~1,400 in the protected zone) has denominations but its
open CSV carries NO coordinates, so identification in-game rests on OSM, which
does carry geometry+name for almost every temple. This script crosses a fresh
Overpass extraction (worship buildings + named monuments/memorials + the two
named exceptions from the doc, Casa de la Corregidora and Fuente de Neptuno)
with the game's own `public/data/queretaro.json` buildings, and emits
`public/data/monumentos_centro.json` with, per entry: official/OSM name, game
coordinates, OSM element, the game building index it joins to (if any), its
current render status in-game, and whether it is an INAH-doc hero candidate.

Known game-data gaps this exposes (by design, printed at build time):
  - queretaro.json kept only 11 building names total; several temple
    footprints exist but unnamed (join by polygon/centroid recovers them).
  - Santa Clara / San Agustín / Casa de la Corregidora had no identification
    at all in-game before this inventory.

Run:  python3 scripts/build_monumentos_centro.py
"""
from __future__ import annotations

import json
import math
import time
from pathlib import Path

import requests
from shapely.geometry import Point, Polygon

ROOT = Path(__file__).resolve().parents[1]
CITY = ROOT / "public" / "data" / "queretaro.json"
OUT = ROOT / "public" / "data" / "monumentos_centro.json"
USER_AGENT = {"User-Agent": "Queretaro3D-monumentos/1.0"}

# Centro bbox in game metres (covers the INAH protected zone core).
X0, X1, Z0, Z1 = -1650, 550, -750, 850

# OSM elements deliberately excluded:
DROP_IDS = {
    634482053,    # node "Parroquia de Santiago": duplicate pin of way 1290082213
    12190969940,  # node "Templo de la entropía...": joke/fake-tagged, not heritage
    1497716076,   # unnamed way: second part of the Templo de la Cruz complex
    4117604,      # unnamed multipolygon relation at the east edge (no denomination)
}

# Display-name overrides (OSM short names -> full temple denomination).
NAME_OVERRIDES = {
    2376121472: "Templo de San Agustín",
    2376121474: "Templo de las Capuchinas",
    4147402: "Templo de San Francisco",
}

# Search aliases per OSM id (short/colloquial forms people actually type).
ALIASES = {
    380472221: ["santa clara"],
    2376121472: ["san agustin", "agustinos"],
    2376121474: ["capuchinas", "las capuchinas"],
    4147403: ["san antonio de padua", "san antonio"],
    12938994: ["teresitas", "templo de las teresitas"],
    4435268089: ["carmelitas", "convento de carmelitas"],
    304920475: ["templo del carmen"],
    8274170755: ["casa de la corregidora", "corregidora", "palacio de gobierno"],
    2376121467: ["fuente de neptuno", "neptuno"],
    315814395: ["capilla del espiritu santo"],
}

# INAH catalogue examples named in the planning doc §5 (+ Catedral, the obvious
# hero candidate): these are the prioritized Blender-hero candidates.
HERO_IDS = {380472221, 315814400, 2376121472, 1497716071, 4147402, 8274170755, 315793296}
INAH_DOC_IDS = {380472221, 315814400, 2376121472, 1497716071, 4147402, 8274170755}

# Elements the game already renders procedurally in src/city.ts (addChurch /
# named monuments) instead of relying on the OSM box.
PROCEDURAL_IDS = {315814400, 315793296, 1497716071, 4147402, 2471717684}
# Game landmark points with no dedicated 3D model yet.
LANDMARK_POINT_IDS = {2376121467}


def bbox_latlon(lat0: float, lon0: float) -> str:
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat0))

    def ll(x: float, z: float) -> tuple[float, float]:
        return (lat0 - z / m_lat, lon0 + x / m_lon)

    s, w = ll(X0, Z1)
    n, e = ll(X1, Z0)
    return f"{s},{w},{n},{e}"


def overpass(query: str) -> list[dict]:
    last_err = None
    for attempt in range(3):
        try:
            r = requests.post(
                "https://overpass-api.de/api/interpreter",
                data={"data": query},
                headers=USER_AGENT,
                timeout=120,
            )
            if r.status_code == 200 and r.content:
                return r.json()["elements"]
            last_err = f"HTTP {r.status_code}: {r.text[:200]}"
        except Exception as exc:  # flaky upstream: retry with backoff
            last_err = str(exc)
        time.sleep(4 * (attempt + 1))
    raise RuntimeError(f"Overpass failed after retries: {last_err}")


def main() -> None:
    city = json.loads(CITY.read_text(encoding="utf-8"))
    lat0, lon0 = city["origin"]["lat"], city["origin"]["lon"]
    m_lat = 111320.0
    m_lon = 111320.0 * math.cos(math.radians(lat0))
    buildings = city["buildings"]
    polys, centroids = [], []
    for b in buildings:
        p = b["p"]
        try:
            polys.append(Polygon(p))
        except Exception:
            polys.append(None)
        centroids.append((sum(x for x, _ in p) / len(p), sum(z for _, z in p) / len(p)))

    def game_xy(lat: float, lon: float) -> tuple[float, float]:
        return ((lon - lon0) * m_lon, (lat0 - lat) * m_lat)

    def join_building(x: float, z: float) -> tuple[int | None, float | None]:
        pt = Point(x, z)
        for i, poly in enumerate(polys):
            if poly is not None and poly.is_valid and poly.contains(pt):
                return i, 0.0
        best_i, best_d = None, None
        for i, (cx, cz) in enumerate(centroids):
            d = math.hypot(cx - x, cz - z)
            if best_d is None or d < best_d:
                best_i, best_d = i, d
        # Centroid proximity alone is weak for big footprints; accept <= 40 m.
        return (best_i, round(best_d, 1)) if best_d is not None and best_d <= 40 else (None, None)

    bbox = bbox_latlon(lat0, lon0)
    query = f"""[out:json][timeout:90];
(
  nwr["amenity"="place_of_worship"]({bbox});
  way["building"~"church|chapel|cathedral"]({bbox});
  relation["building"~"church|chapel|cathedral"]({bbox});
  nwr["historic"~"monument|memorial"]({bbox});
  node["name"="Casa de la Corregidora"]({bbox});
  node["name"="Fuente de Neptuno"]({bbox});
);
out center tags;"""
    elements = overpass(query)
    print(f"[OVERPASS] {len(elements)} elements in centro bbox")

    entries = []
    for el in elements:
        tags = el.get("tags", {})
        osm_id = el["id"]
        name = (tags.get("name") or "").strip()
        if osm_id in DROP_IDS or not name:
            continue
        center = el.get("center") or el
        x, z = game_xy(center["lat"], center["lon"])

        if tags.get("amenity") == "place_of_worship" or tags.get("building") in (
            "church", "chapel", "cathedral",
        ):
            kind = "templo"
        elif tags.get("name") == "Casa de la Corregidora":
            kind = "inmueble"
        elif tags.get("amenity") == "fountain":
            kind = "fuente"
        else:
            kind = "monumento"

        b_idx, dist = join_building(x, z)
        if osm_id in PROCEDURAL_IDS:
            status = "procedural"
        elif osm_id in LANDMARK_POINT_IDS:
            status = "landmark-point"
        elif b_idx is not None:
            status = "osm-building"
        else:
            status = "osm-point"

        entries.append(
            {
                "name": NAME_OVERRIDES.get(osm_id, name),
                "kind": kind,
                "x": round(x, 1),
                "z": round(z, 1),
                "osmType": el["type"],
                "osmId": osm_id,
                "buildingIndex": b_idx,
                "gameName": buildings[b_idx]["n"] if b_idx is not None else "",
                "gameType": buildings[b_idx]["t"] if b_idx is not None else "",
                "joinDist": dist,
                "status": status,
                "heroCandidate": osm_id in HERO_IDS,
                "inahDocExample": osm_id in INAH_DOC_IDS,
                "aliases": ALIASES.get(osm_id, []),
                "street": tags.get("addr:street", ""),
                "houseNumber": tags.get("addr:housenumber", ""),
            }
        )

    # Dedupe by normalized name, keeping the entry with a joined building.
    def key(e: dict) -> str:
        return "".join(ch for ch in e["name"].lower() if ch.isalnum())

    deduped: dict[str, dict] = {}
    for e in entries:
        k = key(e)
        prev = deduped.get(k)
        if prev is None or (prev["buildingIndex"] is None and e["buildingIndex"] is not None):
            deduped[k] = e
    entries = list(deduped.values())

    kind_order = {"templo": 0, "inmueble": 1, "fuente": 2, "monumento": 3}
    entries.sort(key=lambda e: (kind_order.get(e["kind"], 9), e["name"].lower()))

    payload = {
        "source": "OpenStreetMap via Overpass (ODbL), cross-checked with queretaro.json; denominations per INAH catalogue cited in datasets-objetivo §5 (CSV without coordinates, joined to OSM geometry)",
        "zone": "centro_historico",
        "count": len(entries),
        "monuments": entries,
    }
    OUT.write_text(json.dumps(payload, ensure_ascii=False, indent=1), encoding="utf-8")

    n_templo = sum(1 for e in entries if e["kind"] == "templo")
    n_proc = sum(1 for e in entries if e["status"] == "procedural")
    n_named = sum(1 for e in entries if e["gameName"])
    n_joined = sum(1 for e in entries if e["buildingIndex"] is not None)
    print(f"[WRITE] {OUT} ({OUT.stat().st_size:,} bytes, {len(entries)} entries, {n_templo} templos)")
    print(f"[JOIN] con edificio del juego: {n_joined}; ya nombrado en queretaro.json: {n_named}; procedural: {n_proc}")
    for e in entries:
        if e["kind"] == "templo":
            print(
                f"  templo | {e['name']:<42} b={e['buildingIndex']} game={e['gameName']!r:<34} "
                f"status={e['status']:<10} hero={e['heroCandidate']}"
            )


if __name__ == "__main__":
    main()

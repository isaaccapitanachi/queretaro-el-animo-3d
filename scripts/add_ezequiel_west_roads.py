#!/usr/bin/env python3
"""
Add the missing vehicular streets of the Ezequiel Montes west zone to
public/data/queretaro.json.

The base OSM build dropped this whole pocket (west of the historic centre):
most importantly the Ezequiel Montes gap between its last mapped segment
(-1460, -183) and the Universidad bridge (-1526, -405), which made the
avenue impassable in-game (strict road containment had no segment to follow
and rendered nothing there). This script:

  1. Queries Overpass for vehicular highways in the zone bbox
     (game x [-1720, -1380], z [-850, -80]).
  2. Subtracts the buffer of the roads already in queretaro.json, so only
     genuinely missing fragments are kept (no duplicates).
  3. Clips to the zone bbox and appends them in the base file's format
     {p: [[x, z]...], k, w, n} with the same class mapping the base build
     uses (secondary S/9, tertiary R/7.5, residential+unclassified L/6,
     service V/4). Avenida Universidad ways west of the slice are skipped
     on purpose: the Rio Ayutla continuation is a separate, explicit stage.

Idempotent: fragments already present are subtracted by the buffer diff.
Run: python3 scripts/add_ezequiel_west_roads.py
"""
import json
import math
from pathlib import Path

import requests
from shapely.geometry import LineString, Polygon, MultiLineString
from shapely.ops import unary_union

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "public" / "data" / "queretaro.json"
BOX = (-1720.0, -1380.0, -850.0, -80.0)  # xMin, xMax, zMin, zMax (game metres)
CLASS_MAP = {
    "secondary": ("S", 9.0),
    "tertiary": ("R", 7.5),
    "residential": ("L", 6.0),
    "living_street": ("L", 6.0),
    "unclassified": ("L", 6.0),
    "service": ("V", 4.0),
}


def main() -> None:
    city = json.loads(DATA.read_text(encoding="utf-8"))
    lat0, lon0 = city["origin"]["lat"], city["origin"]["lon"]
    cos0 = math.cos(math.radians(lat0))

    def lon(x):
        return lon0 + x / (111320.0 * cos0)

    def lat(z):
        return lat0 - z / 111320.0

    bbox = f"{lat(BOX[3]):.6f},{lon(BOX[0]):.6f},{lat(BOX[2]):.6f},{lon(BOX[1]):.6f}"
    classes = "|".join(CLASS_MAP)
    query = f'[out:json][timeout:120]; way["highway"~"^({classes})$"]({bbox}); out geom;'
    r = requests.post(
        "https://overpass-api.de/api/interpreter",
        data={"data": query},
        headers={"User-Agent": "Queretaro3D-data-fix/1.0 (local dev)"},
        timeout=300,
    )
    r.raise_for_status()
    elements = r.json()["elements"]
    print(f"Overpass: {len(elements)} vehicular ways in zone bbox")

    def to_game(plat, plon):
        return [(plon - lon0) * 111320.0 * cos0, -(plat - lat0) * 111320.0]

    existing = unary_union([LineString(rd["p"]) for rd in city["roads"]]).buffer(4.5)
    clip_box = Polygon([(BOX[0], BOX[2]), (BOX[1], BOX[2]), (BOX[1], BOX[3]), (BOX[0], BOX[3])])

    added = []
    for e in elements:
        tags = e.get("tags", {})
        name = tags.get("name", "") or ""
        if "Universidad" in name:
            continue  # Rio Ayutla continuation west of the slice: separate stage
        pts = [to_game(p["lat"], p["lon"]) for p in e.get("geometry", [])]
        if len(pts) < 2:
            continue
        frag = LineString(pts).difference(existing).intersection(clip_box)
        if frag.is_empty:
            continue
        pieces = list(frag.geoms) if isinstance(frag, MultiLineString) else [frag]
        k, w = CLASS_MAP[tags["highway"]]
        for piece in pieces:
            if piece.length < 4.0:
                continue
            coords = [[round(x, 1), round(z, 1)] for x, z in piece.coords]
            dedup = [coords[0]] + [c for i, c in enumerate(coords) if i and c != coords[i - 1]]
            if len(dedup) < 2:
                continue
            added.append({"p": dedup, "k": k, "w": w, "n": name})
            existing = existing.union(LineString(dedup).buffer(4.5))

    print(f"Adding {len(added)} missing fragments")
    for a in added:
        xs = [p[0] for p in a["p"]]
        zs = [p[1] for p in a["p"]]
        print(f"  {a['n'] or '(sin nombre)':45s} {a['k']} w={a['w']} x[{min(xs):.0f},{max(xs):.0f}] z[{min(zs):.0f},{max(zs):.0f}] n={len(a['p'])}")

    if added:
        city["roads"].extend(added)
        DATA.write_text(json.dumps(city, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"Wrote {DATA} (roads now {len(city['roads'])})")


if __name__ == "__main__":
    main()

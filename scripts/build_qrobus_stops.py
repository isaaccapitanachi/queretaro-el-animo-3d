#!/usr/bin/env python3
"""Build public/data/qrobus_stops.json from the official AMEQ GTFS feed.

Source feed (downloaded, not committed): refs/gtfs-ameq/v25/ (gtfs_v25.zip from
https://qrobus.gob.mx/gtfs/latest -- the `www.` host does not resolve, use the apex).

Pipeline (same style as build_denue.py):
  1. Convert stop lat/lon to game metres with the queretaro.json origin.
  2. Keep stops near a street that exists in the game (<= 40 m from an OSM road
     segment) inside an expanded playable bounds box.
  3. Snap each stop to the road edge (projection + 2.6 m perpendicular offset
     toward the original stop side) and record the road yaw for sign orientation.
  4. Derive the top routes serving each stop from stop_times.txt + trips.txt.

NOTE: the feed's shapes.txt is empty and trips carry no shape_id, so real route
geometry is NOT in the feed. Deriving paths from stop_time sequences is a
pending stage (see CONTEXTO_PROYECTO.md); this script only places the stops.
"""
import csv
import json
import math
import os
from collections import Counter, defaultdict

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
FEED = os.path.join(ROOT, 'refs', 'gtfs-ameq', 'v25')
OUT = os.path.join(ROOT, 'public', 'data', 'qrobus_stops.json')

BOUNDS = (-1450, 1750, -950, 1150)  # x0, x1, z0, z1 (game metres, with margin)
MAX_ROAD_DIST = 40.0
EDGE_OFFSET = 2.6


def read_csv(name):
    with open(os.path.join(FEED, name), newline='', encoding='utf-8-sig') as fh:
        return list(csv.DictReader(fh))


def main():
    city = json.load(open(os.path.join(ROOT, 'public', 'data', 'queretaro.json')))
    lat0, lon0 = city['origin']['lat'], city['origin']['lon']
    cos0 = math.cos(math.radians(lat0))

    def to_game(lat, lon):
        return (lon - lon0) * 111320.0 * cos0, -(lat - lat0) * 111320.0

    # All OSM road segments already in game coordinates, with their rendered widths.
    # city.ts draws asphalt at halfW = 0.42*w (major) / 0.41*w (minor) from the centreline
    # and a curb apron out to 0.5*w, so the shelter centre must sit at asphalt edge + ~1.3 m
    # to stand on the sidewalk instead of the street.
    segments = []
    for road in city['roads']:
        pts = road['p']
        for a, b in zip(pts, pts[1:]):
            segments.append((a[0], a[1], b[0], b[1], road.get('w', 6.0), road.get('k', 'L')))

    # Building polygons for collision checks (bbox prefilter)
    buildings = []
    for b in city['buildings']:
        pts = b['p']
        xs = [q[0] for q in pts]
        zs = [q[1] for q in pts]
        buildings.append((min(xs), max(xs), min(zs), max(zs), pts))

    def point_in_building(x, z):
        for x0, x1, z0, z1, pts in buildings:
            if not (x0 - 1.0 <= x <= x1 + 1.0 and z0 - 1.0 <= z <= z1 + 1.0):
                continue
            inside = False
            n = len(pts)
            for i in range(n):
                x1p, z1p = pts[i]
                x2p, z2p = pts[(i + 1) % n]
                if (z1p > z) != (z2p > z) and x < (x2p - x1p) * (z - z1p) / (z2p - z1p) + x1p:
                    inside = not inside
            if inside:
                return True
        return False

    # Existing hand-modeled Estación Alameda BRT (living.ts at -204.1, 706.6, 54 m long):
    # GTFS stops there would duplicate it, so they are not placed.
    BRT_STATION = (-204.1, 706.6)
    # BQ trench/bridge/esplanade corridor (local frame of arcosCrossing.ts)
    BQ_O = (1316.2241, -406.7503)
    BQ_COS = 0.74368
    BQ_SIN = 0.66854

    def in_bq_corridor(x, z):
        dx, dz = x - BQ_O[0], z - BQ_O[1]
        p = dx * BQ_COS - dz * BQ_SIN
        q = dx * BQ_SIN + dz * BQ_COS
        return -28 <= p <= 28 and -64 <= q <= 74

    def nearest_on_road(x, z):
        best = None  # (dist, px, pz, dx, dz, w, k)
        for x1, z1, x2, z2, w, k in segments:
            ex, ez = x2 - x1, z2 - z1
            l2 = ex * ex + ez * ez
            if l2 < 1e-6:
                continue
            t = max(0.0, min(1.0, ((x - x1) * ex + (z - z1) * ez) / l2))
            px, pz = x1 + ex * t, z1 + ez * t
            d = math.hypot(x - px, z - pz)
            if best is None or d < best[0]:
                ln = math.sqrt(l2)
                best = (d, px, pz, ex / ln, ez / ln, w, k)
        return best

    SHELTER_HALF_LEN = 2.5
    SHELTER_HALF_DEPTH = 0.8

    def placement_ok(sx, sz, dx, dz, perp_x, perp_z):
        # Centre + footprint corners must not fall inside a building
        for ox, oz in [(0, 0), (SHELTER_HALF_LEN, SHELTER_HALF_DEPTH), (SHELTER_HALF_LEN, -SHELTER_HALF_DEPTH),
                       (-SHELTER_HALF_LEN, SHELTER_HALF_DEPTH), (-SHELTER_HALF_LEN, -SHELTER_HALF_DEPTH)]:
            if point_in_building(sx + dx * ox + perp_x * oz, sz + dz * ox + perp_z * oz):
                return False
        if math.hypot(sx - BRT_STATION[0], sz - BRT_STATION[1]) < 30:
            return False
        if in_bq_corridor(sx, sz):
            return False
        return True

    stops = read_csv('stops.txt')
    candidates = {}
    skipped = 0
    for s in stops:
        gx, gz = to_game(float(s['stop_lat']), float(s['stop_lon']))
        if not (BOUNDS[0] <= gx <= BOUNDS[1] and BOUNDS[2] <= gz <= BOUNDS[3]):
            continue
        near = nearest_on_road(gx, gz)
        if near is None or near[0] > MAX_ROAD_DIST:
            skipped += 1
            continue
        dist, px, pz, dx, dz, w, k = near
        asphalt_half = w * (0.42 if k in ('T', 'P', 'S') else 0.41)
        # Perpendicular toward the original GTFS stop side (its own sidewalk)
        perp_x, perp_z = -dz, dx
        if (gx - px) * perp_x + (gz - pz) * perp_z < 0:
            perp_x, perp_z = -perp_x, -perp_z
        placed = None
        for side in (1, -1):
            for extra in (1.35, 0.95):
                off = asphalt_half + extra
                sx = px + side * perp_x * off
                sz = pz + side * perp_z * off
                if placement_ok(sx, sz, dx, dz, side * perp_x, side * perp_z):
                    placed = (sx, sz, side * perp_x, side * perp_z)
                    break
            if placed:
                break
        if placed is None:
            skipped += 1
            continue
        sx, sz, side_perp_x, side_perp_z = placed
        # Local +X along the road after rotation.y = yaw (three.js: X -> (cos, 0, -sin))
        yaw = math.atan2(-dz, dx)
        # Shelter group yaw: local +Z must face the road (open side toward traffic);
        # three.js maps local +Z to (sin(face), 0, cos(face)), hence atan2(x, z) of the road-ward unit vector.
        face = math.atan2(-side_perp_x, -side_perp_z)
        candidates[s['stop_id']] = {
            'code': s['stop_code'].strip(),
            'name': s['stop_name'].strip(),
            'x': round(sx, 2),
            'z': round(sz, 2),
            'yaw': round(yaw, 3),
            'face': round(face, 3),
            '_routes': Counter(),
        }
    print(f'skipped (no valid sidewalk placement): {skipped}')

    print(f'candidate stops near game roads: {len(candidates)}')

    routes = {r['route_id']: r['route_short_name'].strip() for r in read_csv('routes.txt')}
    trip_route = {t['trip_id']: t['route_id'] for t in read_csv('trips.txt')}

    with open(os.path.join(FEED, 'stop_times.txt'), newline='', encoding='utf-8-sig') as fh:
        for row in csv.DictReader(fh):
            stop = candidates.get(row['stop_id'])
            if stop is None:
                continue
            short = routes.get(trip_route.get(row['trip_id'], ''), '')
            if short:
                stop['_routes'][short] += 1

    out_stops = []
    for stop in candidates.values():
        top = [name for name, _ in stop.pop('_routes').most_common(3)]
        stop['routes'] = top
        out_stops.append(stop)
    out_stops.sort(key=lambda s: (s['z'], s['x']))

    payload = {
        'source': 'GTFS AMEQ/QroBus v25 (qrobus.gob.mx/gtfs), stops snapped to game OSM roads',
        'count': len(out_stops),
        'stops': out_stops,
    }
    with open(OUT, 'w', encoding='utf-8') as fh:
        json.dump(payload, fh, ensure_ascii=False, separators=(',', ':'))
    print(f'wrote {OUT} ({len(out_stops)} stops)')


if __name__ == '__main__':
    main()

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

    # All OSM road segments already in game coordinates
    segments = []
    for road in city['roads']:
        pts = road['p']
        for a, b in zip(pts, pts[1:]):
            segments.append((a[0], a[1], b[0], b[1]))

    def nearest_on_road(x, z):
        best = None  # (dist, px, pz, dx, dz)
        for x1, z1, x2, z2 in segments:
            ex, ez = x2 - x1, z2 - z1
            l2 = ex * ex + ez * ez
            if l2 < 1e-6:
                continue
            t = max(0.0, min(1.0, ((x - x1) * ex + (z - z1) * ez) / l2))
            px, pz = x1 + ex * t, z1 + ez * t
            d = math.hypot(x - px, z - pz)
            if best is None or d < best[0]:
                ln = math.sqrt(l2)
                best = (d, px, pz, ex / ln, ez / ln)
        return best

    stops = read_csv('stops.txt')
    candidates = {}
    for s in stops:
        gx, gz = to_game(float(s['stop_lat']), float(s['stop_lon']))
        if not (BOUNDS[0] <= gx <= BOUNDS[1] and BOUNDS[2] <= gz <= BOUNDS[3]):
            continue
        near = nearest_on_road(gx, gz)
        if near is None or near[0] > MAX_ROAD_DIST:
            continue
        dist, px, pz, dx, dz = near
        # Perpendicular unit vector pointing toward the original stop side
        perp_x, perp_z = -dz, dx
        if (gx - px) * perp_x + (gz - pz) * perp_z < 0:
            perp_x, perp_z = -perp_x, -perp_z
        sx, sz = px + perp_x * EDGE_OFFSET, pz + perp_z * EDGE_OFFSET
        # Local +X along the road after rotation.y = yaw (three.js: X -> (cos, 0, -sin))
        yaw = math.atan2(-dz, dx)
        # Shelter group yaw: local +Z must face the road (open side toward traffic);
        # three.js maps local +Z to (sin(face), 0, cos(face)), hence atan2(x, z) of the road-ward unit vector.
        toward_road_x, toward_road_z = -perp_x, -perp_z
        face = math.atan2(toward_road_x, toward_road_z)
        candidates[s['stop_id']] = {
            'code': s['stop_code'].strip(),
            'name': s['stop_name'].strip(),
            'x': round(sx, 2),
            'z': round(sz, 2),
            'yaw': round(yaw, 3),
            'face': round(face, 3),
            '_routes': Counter(),
        }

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

import * as THREE from 'three'
import type { CityBuilding, CityPark, CityRoad, Vec2 } from './types'

/**
 * Exact local frame of the Blvd. Bernardo Quintana × Calzada de los Arcos crossing,
 * derived from the real OpenStreetMap carriageways, park polygon and satellite imagery.
 *
 *   p axis (+p = ENE, direction of Calzada de los Arcos / aqueduct)
 *   q axis (+q = SSE, direction of Blvd. Bernardo Quintana)
 *   origin O = midpoint of the two BQ main carriageways on the aqueduct axis
 */
export const BQ_O: Vec2 = [1316.2241, -406.7503]
export const BQ_U: Vec2 = [0.66854, 0.74368] // +q (towards SSE)
export const BQ_V: Vec2 = [0.74368, -0.66854] // +p (towards ENE)
export const BQ_ROT = Math.atan2(BQ_U[0], BQ_V[0])

// Retaining walls of the sunken corridor
export const WEST_WALL_P = -23.6
export const EAST_WALL_P_NORTH = 25.05
export const EAST_WALL_P_SOUTH = 21.35
export const EAST_WALL_SPLIT_Q = 9

// Sunken corridor (trench) footprint in the local frame. The northern ramp opens
// 36 m north of the bridge so the carriageways already have headroom at the portal.
export const BQ_HOLE = { pMin: -23.35, pMax: 24.8, qMin: -58, qMax: 68 }
export const BQ_FLOOR_START_Q = -20
export const BQ_ESPLANADE = { pMin: -9.35, pMax: 8.25, qMin: 14.2, qMax: 63.7 }
export const BQ_BRIDGE = { pMin: -24.6, pMax: 25.8, qMin: -22.0, qMax: 14.2 }
export const BQ_LANE_HALF_W = 5.46
export const BQ_FLOOR_Y = -3.95
const GRADE_Y = 0.11

/** Ground hole polygon (local p,q) — east edge steps out north of the bridge to fit the portal */
const HOLE_POLY: Vec2[] = [
  [BQ_HOLE.pMin, BQ_HOLE.qMin],
  [BQ_HOLE.pMax, BQ_HOLE.qMin],
  [BQ_HOLE.pMax, EAST_WALL_SPLIT_Q],
  [21.1, EAST_WALL_SPLIT_Q],
  [21.1, BQ_HOLE.qMax],
  [BQ_HOLE.pMin, BQ_HOLE.qMax]
]

export function bqLoc(x: number, z: number): Vec2 {
  const dx = x - BQ_O[0]
  const dz = z - BQ_O[1]
  return [dx * BQ_V[0] + dz * BQ_V[1], dx * BQ_U[0] + dz * BQ_U[1]]
}

export function bqUnloc(p: number, q: number): Vec2 {
  return [BQ_O[0] + p * BQ_V[0] + q * BQ_U[0], BQ_O[1] + p * BQ_V[1] + q * BQ_U[1]]
}

// Real OSM centreline control points [q, p] for both BQ main carriageways
const LANE_EAST: Vec2[] = [
  [-95.6, 20.0],
  [-51.7, 20.6],
  [21.7, 15.0],
  [77.2, 12.7],
  [208.5, 17.6]
]
const LANE_WEST: Vec2[] = [
  [-115.6, -10.2],
  [-45.2, -11.4],
  [35.7, -17.6],
  [79.1, -17.8],
  [199.0, -7.5]
]

function interpPolyline(q: number, pts: Vec2[]): number {
  if (q <= pts[0][0]) return pts[0][1]
  for (let i = 0; i < pts.length - 1; i++) {
    const [q0, p0] = pts[i]
    const [q1, p1] = pts[i + 1]
    if (q <= q1) {
      const t = (q - q0) / (q1 - q0)
      return p0 + (p1 - p0) * t
    }
  }
  return pts[pts.length - 1][1]
}

/** Centreline p of a BQ main carriageway. side = 1 -> east/NE (way 990), side = -1 -> west/SW (way 1099) */
export function bqLaneCenter(q: number, side: 1 | -1): number {
  return interpPolyline(q, side === 1 ? LANE_EAST : LANE_WEST)
}

/** Visual road surface height of the BQ carriageways: 0.11 at grade, -3.95 on the trench floor */
export function bqTrenchSurfaceY(q: number): number {
  if (q <= BQ_HOLE.qMin || q >= BQ_HOLE.qMax) return GRADE_Y
  if (q < BQ_FLOOR_START_Q) {
    const t = (q - BQ_HOLE.qMin) / (BQ_FLOOR_START_Q - BQ_HOLE.qMin)
    return GRADE_Y + (BQ_FLOOR_Y - GRADE_Y) * t
  }
  if (q > 50) {
    const t = (q - 50) / (BQ_HOLE.qMax - 50)
    return BQ_FLOOR_Y + (GRADE_Y - BQ_FLOOR_Y) * t
  }
  return BQ_FLOOR_Y
}

/** Elevation of BQ traffic meshes: 0 at grade, negative inside the trench */
export function bqTrafficElevation(x: number, z: number): number {
  const [p, q] = bqLoc(x, z)
  const inWestLane = p > -24.2 && p < -6.5
  const inEastLane = p > 7.0 && p < 25.4
  if (!(inWestLane || inEastLane)) return 0
  if (q <= BQ_HOLE.qMin || q >= BQ_HOLE.qMax) return 0
  return bqTrenchSurfaceY(q) - GRADE_Y
}

const inLaneCorridor = (p: number, q: number): boolean => {
  const halfW = 6.4
  if (Math.abs(p - bqLaneCenter(q, -1)) < halfW) return true
  if (Math.abs(p - bqLaneCenter(q, 1)) < halfW) return true
  return false
}

/**
 * Stateful elevation tracker for the player vehicle. The bridge (Calzada) and the
 * trench share the same 2D footprint, so we track whether the car entered the
 * depressed carriageways through the north or south portal mouths.
 * Returns the vertical offset to apply to the vehicle root (0 at grade, ≈ -4.06 in the trench).
 */
export function createBQElevationTracker(): {
  update: (x: number, z: number) => number
  reset: () => void
} {
  let inTrench = false
  let prevQ = 0
  const reset = () => {
    inTrench = false
  }
  const update = (x: number, z: number) => {
    const [p, q] = bqLoc(x, z)
    if (!inTrench) {
      if (inLaneCorridor(p, q)) {
        if (prevQ < BQ_HOLE.qMin && q >= BQ_HOLE.qMin) inTrench = true
        else if (prevQ > BQ_HOLE.qMax && q <= BQ_HOLE.qMax) inTrench = true
      }
    } else if (q < BQ_HOLE.qMin - 0.3 || q > BQ_HOLE.qMax + 0.3) {
      inTrench = false
    }
    prevQ = q
    if (!inTrench) return 0
    return bqTrenchSurfaceY(q) - GRADE_Y
  }
  return { update, reset }
}

/** World polygon corners of the hole cut in the ground plane for the depressed corridor */
export function getBQHoleWorldCorners(): Vec2[] {
  return HOLE_POLY.map(([p, q]) => bqUnloc(p, q))
}

/**
 * Full city ground mesh with the BQ trench cut out and optional real DEM relief.
 * - Inner DEM grid (`X: -1600..1920`, `Z: -1000..1120`, 45×29 matching `queretaro_dem.json`)
 *   displaced by `sampleY(x, z)`.
 * - Grid cells overlapping `HOLE_POLY` are replaced by an exact flat `ShapeGeometry` patch
 *   at `y = 0.0` (guaranteed watertight since the DEM flat apron zeros every boundary node).
 * - Outer apron extends cleanly from the DEM border edges out to `S = 3800`.
 */
export function createGroundGeometryWithBQHole(
  sampleY: (x: number, z: number) => number = () => 0
): THREE.BufferGeometry {
  const S = 3800
  const xMin = -1600
  const xMax = 1920
  const zMin = -1000
  const zMax = 1120
  const nx = 45
  const nz = 29
  const dx = (xMax - xMin) / (nx - 1) // 80.0 m
  const dz = (zMax - zMin) / (nz - 1) // 75.714 m

  const holeCorners = getBQHoleWorldCorners()
  let hMinX = Infinity, hMaxX = -Infinity, hMinZ = Infinity, hMaxZ = -Infinity
  for (const [hx, hz] of holeCorners) {
    hMinX = Math.min(hMinX, hx)
    hMaxX = Math.max(hMaxX, hx)
    hMinZ = Math.min(hMinZ, hz)
    hMaxZ = Math.max(hMaxZ, hz)
  }

  // Integer cell range completely enclosing the BQ hole polygon (with zeroed border nodes)
  const holeIx0 = Math.max(0, Math.floor((hMinX - xMin) / dx))
  const holeIx1 = Math.min(nx - 2, Math.floor((hMaxX - xMin) / dx))
  const holeIz0 = Math.max(0, Math.floor((hMinZ - zMin) / dz))
  const holeIz1 = Math.min(nz - 2, Math.floor((hMaxZ - zMin) / dz))

  const positions: number[] = []
  const uvs: number[] = []

  const pushTri = (
    ax: number, ay: number, az: number,
    bx: number, by: number, bz: number,
    cx: number, cy: number, cz: number
  ) => {
    positions.push(ax, ay, az, bx, by, bz, cx, cy, cz)
    uvs.push(
      (ax + S) / (2 * S), (az + S) / (2 * S),
      (bx + S) / (2 * S), (bz + S) / (2 * S),
      (cx + S) / (2 * S), (cz + S) / (2 * S)
    )
  }

  const pushQuad = (
    x0: number, z0: number, y00: number,
    x1: number, z1: number, y10: number,
    y01: number, y11: number
  ) => {
    // Winding gives +Y upward normal: (0,0,dz) x (dx,0,dz) = (0, +dx*dz, 0)
    pushTri(x0, y00, z0, x0, y01, z1, x1, y11, z1)
    pushTri(x0, y00, z0, x1, y11, z1, x1, y10, z0)
  }

  // Subdivide each DEM cell 3x3 (~26m triangles) and sink terrain smoothly by 0.22m outside
  // the flat BQ patch so convex hills/apron knees NEVER poke above road ribbons or sidewalks.
  const SUB = 3
  const subNx = (nx - 1) * SUB + 1
  const subNz = (nz - 1) * SUB + 1
  const sdx = (xMax - xMin) / (subNx - 1)
  const sdz = (zMax - zMin) / (subNz - 1)

  const sHoleIx0 = holeIx0 * SUB
  const sHoleIx1 = (holeIx1 + 1) * SUB - 1
  const sHoleIz0 = holeIz0 * SUB
  const sHoleIz1 = (holeIz1 + 1) * SUB - 1

  const px0 = xMin + holeIx0 * dx
  const px1 = xMin + (holeIx1 + 1) * dx
  const pz0 = zMin + holeIz0 * dz
  const pz1 = zMin + (holeIz1 + 1) * dz

  const groundSink = (x: number, z: number): number => {
    const ddx = Math.max(px0 - x, 0, x - px1)
    const ddz = Math.max(pz0 - z, 0, z - pz1)
    const d = Math.hypot(ddx, ddz)
    if (d <= 0) return 0
    if (d >= 35) return 0.22
    return 0.22 * (d / 35)
  }

  const gridY = new Float32Array(subNx * subNz)
  for (let iz = 0; iz < subNz; iz++) {
    const z = zMin + iz * sdz
    for (let ix = 0; ix < subNx; ix++) {
      const x = xMin + ix * sdx
      gridY[iz * subNx + ix] = sampleY(x, z) - groundSink(x, z)
    }
  }

  // 1. Interior DEM terrain cells (skipping only the rectangular patch replaced by BQ hole geometry)
  for (let iz = 0; iz < subNz - 1; iz++) {
    const z0 = zMin + iz * sdz
    const z1 = z0 + sdz
    for (let ix = 0; ix < subNx - 1; ix++) {
      if (ix >= sHoleIx0 && ix <= sHoleIx1 && iz >= sHoleIz0 && iz <= sHoleIz1) continue
      const x0 = xMin + ix * sdx
      const x1 = x0 + sdx
      pushQuad(
        x0, z0, gridY[iz * subNx + ix],
        x1, z1, gridY[iz * subNx + ix + 1],
        gridY[(iz + 1) * subNx + ix],
        gridY[(iz + 1) * subNx + ix + 1]
      )
    }
  }

  // 2. Watertight BQ hole patch covering the skipped cell rectangle at y = 0.0
  const patchShape = new THREE.Shape()
  // Shape XY before rotateX(-PI/2): shape Y maps to world -Z
  patchShape.moveTo(px0, -pz0)
  patchShape.lineTo(px1, -pz0)
  patchShape.lineTo(px1, -pz1)
  patchShape.lineTo(px0, -pz1)
  patchShape.closePath()

  const hole = new THREE.Path()
  holeCorners.forEach(([x, z], i) => {
    if (i === 0) hole.moveTo(x, -z)
    else hole.lineTo(x, -z)
  })
  hole.closePath()
  patchShape.holes.push(hole)

  const patchGeo = new THREE.ShapeGeometry(patchShape)
  patchGeo.rotateX(-Math.PI / 2)
  const patchPos = patchGeo.attributes.position
  const patchIdx = patchGeo.index
  if (patchIdx) {
    for (let i = 0; i < patchIdx.count; i += 3) {
      const a = patchIdx.getX(i)
      const b = patchIdx.getX(i + 1)
      const c = patchIdx.getX(i + 2)
      pushTri(
        patchPos.getX(a), 0, patchPos.getZ(a),
        patchPos.getX(b), 0, patchPos.getZ(b),
        patchPos.getX(c), 0, patchPos.getZ(c)
      )
    }
  } else {
    for (let i = 0; i < patchPos.count; i += 3) {
      pushTri(
        patchPos.getX(i), 0, patchPos.getZ(i),
        patchPos.getX(i + 1), 0, patchPos.getZ(i + 1),
        patchPos.getX(i + 2), 0, patchPos.getZ(i + 2)
      )
    }
  }
  patchGeo.dispose()

  // 3. Outer horizon skirts extending each DEM border edge cleanly out to [-S, S]
  for (let ix = 0; ix < subNx - 1; ix++) {
    const x0 = xMin + ix * sdx
    const x1 = x0 + sdx
    // North edge (zMin -> -S)
    const yn0 = gridY[ix]
    const yn1 = gridY[ix + 1]
    pushQuad(x0, -S, yn0, x1, zMin, yn1, yn0, yn1)
    // South edge (zMax -> S)
    const ys0 = gridY[(subNz - 1) * subNx + ix]
    const ys1 = gridY[(subNz - 1) * subNx + ix + 1]
    pushQuad(x0, zMax, ys0, x1, S, ys1, ys0, ys1)
  }
  for (let iz = 0; iz < subNz - 1; iz++) {
    const z0 = zMin + iz * sdz
    const z1 = z0 + sdz
    // West edge (-S -> xMin)
    const yw0 = gridY[iz * subNx]
    const yw1 = gridY[(iz + 1) * subNx]
    pushQuad(-S, z0, yw0, xMin, z1, yw0, yw1, yw1)
    // East edge (xMax -> S)
    const ye0 = gridY[iz * subNx + (subNx - 1)]
    const ye1 = gridY[(iz + 1) * subNx + (subNx - 1)]
    pushQuad(xMax, z0, ye0, S, z1, ye0, ye1, ye1)
  }
  // 4 outer corners
  pushQuad(-S, -S, gridY[0], xMin, zMin, gridY[0], gridY[0], gridY[0])
  pushQuad(xMax, -S, gridY[subNx - 1], S, zMin, gridY[subNx - 1], gridY[subNx - 1], gridY[subNx - 1])
  pushQuad(-S, zMax, gridY[(subNz - 1) * subNx], xMin, S, gridY[(subNz - 1) * subNx], gridY[(subNz - 1) * subNx], gridY[(subNz - 1) * subNx])
  pushQuad(xMax, zMax, gridY[subNz * subNx - 1], S, S, gridY[subNz * subNx - 1], gridY[subNz * subNx - 1], gridY[subNz * subNx - 1])

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  geo.computeVertexNormals()
  return geo
}

/** Main BQ carriageways are rebuilt with custom trench elevation in buildBQCrossing() (-118..+209) */
export function shouldSkipRoadForBQ(road: CityRoad): boolean {
  if (road.k === 'T' && /Bernardo Quintana/i.test(road.n)) {
    const locs = road.p.map(([x, z]) => bqLoc(x, z))
    // Skip ONLY segments fully covered by buildBQCrossing's laneQs (-118..209),
    // so north (q < -118) and south (q > 209) highway continuations stay unbroken!
    if (locs.every(([p, q]) => Math.abs(p) < 28 && q >= -125 && q <= 220)) return true
  }
  if (road.k === 'S' && road.w <= 5 && road.n.trim() === '') {
    const l = road.p.map(([x, z]) => bqLoc(x, z))
    // Minor unnamed link hugging the west corridor wall (replaced by the lateral sidewalk)
    if (l.every(([p, q]) => p > -30 && p < -20 && q > -106 && q < -28)) return true
    // Connector loops across the trench / median (removed to keep the portals clean)
    if (l.every(([p, q]) => p > -27 && p < 32 && q > -62 && q < -24)) return true
    if (l.every(([p, q]) => p > -27 && p < 33 && q > 60 && q < 86)) return true
  }
  return false
}

export function shouldSkipParkForBQ(park: CityPark): boolean {
  if (park.p.length < 3) return false
  let pMin = Infinity, pMax = -Infinity, qMin = Infinity, qMax = -Infinity
  for (const [x, z] of park.p) {
    const [p, q] = bqLoc(x, z)
    pMin = Math.min(pMin, p); pMax = Math.max(pMax, p)
    qMin = Math.min(qMin, q); qMax = Math.max(qMax, q)
  }
  return pMin > -32 && pMax < 32 && qMin > 2 && qMax < 74
}

export function shouldSkipBuildingForBQ(b: CityBuilding): boolean {
  let pMin = Infinity, pMax = -Infinity, qMin = Infinity, qMax = -Infinity
  for (const [x, z] of b.p) {
    const [p, q] = bqLoc(x, z)
    pMin = Math.min(pMin, p); pMax = Math.max(pMax, p)
    qMin = Math.min(qMin, q); qMax = Math.max(qMax, q)
  }
  return pMax > -27 && pMin < 26.5 && qMax > -62 && qMin < 70
}

/** True when a world point lies under the Calzada bridge deck (used for camera clamping in the cut). */
export function bqUnderBridge(x: number, z: number): boolean {
  const [p, q] = bqLoc(x, z)
  return p > BQ_BRIDGE.pMin && p < BQ_BRIDGE.pMax && q > BQ_BRIDGE.qMin && q < BQ_BRIDGE.qMax
}

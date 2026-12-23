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

/** Full city ground plane with the BQ trench cut out */
export function createGroundGeometryWithBQHole(): THREE.BufferGeometry {
  const S = 3800
  const shape = new THREE.Shape()
  shape.moveTo(-S, -S)
  shape.lineTo(S, -S)
  shape.lineTo(S, S)
  shape.lineTo(-S, S)
  shape.closePath()

  const hole = new THREE.Path()
  getBQHoleWorldCorners().forEach(([x, z], i) => {
    // Shape lives in XY before rotateX(-PI/2); shape Y maps to world -Z
    if (i === 0) hole.moveTo(x, -z)
    else hole.lineTo(x, -z)
  })
  hole.closePath()
  shape.holes.push(hole)

  const geo = new THREE.ShapeGeometry(shape)
  geo.rotateX(-Math.PI / 2)
  const pos = geo.attributes.position
  const uv = new Float32Array(pos.count * 2)
  for (let i = 0; i < pos.count; i++) {
    uv[i * 2] = (pos.getX(i) + S) / (2 * S)
    uv[i * 2 + 1] = (pos.getZ(i) + S) / (2 * S)
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

/** Main BQ carriageways are rebuilt with custom trench elevation in buildBQCrossing() */
export function shouldSkipRoadForBQ(road: CityRoad): boolean {
  if (road.k === 'T' && /Bernardo Quintana/i.test(road.n)) {
    let near = false
    for (const [x, z] of road.p) {
      const [p, q] = bqLoc(x, z)
      if (Math.abs(p) < 28 && q > -130 && q < 230) near = true
    }
    if (near) return true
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

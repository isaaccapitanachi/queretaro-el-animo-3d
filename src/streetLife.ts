import * as THREE from 'three'
import type { CityBuilding, CityData, CityRoad, TimeOfDay, Vec2 } from './types'
import { bqLoc } from './arcosCrossing'
import {
  applyPs1Filter,
  getPs1SidewalkTexture,
  getPs1StuccoTexture
} from './ps1Textures'

export interface StreetLifeWorld {
  group: THREE.Group
  update: (dt: number, timeSec: number, timeOfDay: TimeOfDay) => void
}

interface StreetPedestrian {
  kind: 'walker' | 'vendor' | 'seated' | 'kid'
  x0: number
  z0: number
  dx: number
  dz: number
  len: number
  dist: number
  dir: 1 | -1
  speed: number
  phase: number
  baseY: number
  scale: number
  fixedYaw?: number
  // For running kids looping playfully inside open plazas
  loopRx?: number
  loopRz?: number
  figure8?: boolean
}

interface BenchSpot {
  x: number
  z: number
  yaw: number
}

interface PlacedPole {
  x: number
  y: number
  z: number
  yaw: number
  dirX: number
  dirZ: number
  nx: number
  nz: number
  sideSign: 1 | -1
  hasTransformer: boolean
}

type StallKind = 'tacos' | 'elotes' | 'flores' | 'tamales' | 'prensa'

interface StallSpot {
  x: number
  z: number
  yaw: number
  kind: StallKind
  tarpIdx: number
  hasUmbrella: boolean
}

function makeRng(seedStart: number) {
  let s = seedStart >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

/** Distance from point (px, pz) to segment (ax, az)-(bx, bz) */
function distPointToSeg(
  px: number,
  pz: number,
  ax: number,
  az: number,
  bx: number,
  bz: number
): number {
  const vx = bx - ax
  const vz = bz - az
  const len2 = vx * vx + vz * vz
  if (len2 < 1e-8) return Math.hypot(px - ax, pz - az)
  const t = Math.max(0, Math.min(1, ((px - ax) * vx + (pz - az) * vz) / len2))
  return Math.hypot(px - (ax + t * vx), pz - (az + t * vz))
}

function pointInPoly(px: number, pz: number, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0], zi = poly[i][1]
    const xj = poly[j][0], zj = poly[j][1]
    const intersect = (zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function distToPolyEdge(px: number, pz: number, poly: Vec2[]): number {
  let minD = Infinity
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const d = distPointToSeg(px, pz, poly[j][0], poly[j][1], poly[i][0], poly[i][1])
    if (d < minD) minD = d
  }
  return minD
}

/** Returns true inside the sunken Bernardo Quintana × Los Arcos exclusion box */
function isInBQExclusion(x: number, z: number): boolean {
  const [p, q] = bqLoc(x, z)
  return p >= -45 && p <= 45 && q >= -130 && q <= 140
}

type PoleZone = 'centro' | 'cruz' | 'alameda' | 'arcos'

/** Returns the utility-pole zone for a world point, or null if outside target zones */
function getPoleZone(
  x: number,
  z: number,
  p1: Vec2,
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  aqLen: number
): PoleZone | null {
  // 1. Centro Histórico
  if (x > -1050 && x < -200 && z > -280 && z < 260) return 'centro'
  // 2. Barrio de la Cruz
  if (x > -150 && x < 300 && z > -150 && z < 250) return 'cruz'
  // 3. Alameda / Constituyentes perimeter
  if (x > -520 && x < 40 && z > 320 && z < 840) return 'alameda'
  // 4. Calzada de los Arcos flanks (side streets & sidewalks outside the carriageway)
  const dx = x - p1[0]
  const dz = z - p1[1]
  const along = dx * ux + dz * uz
  const perp = dx * nx + dz * nz
  if (along > 30 && along < aqLen - 30 && Math.abs(perp) < 75) return 'arcos'
  return null
}

interface RoadSegRef {
  ax: number
  az: number
  bx: number
  bz: number
  halfW: number
  k: CityRoad['k']
}

interface BldgRef {
  poly: Vec2[]
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

/** Fast spatial hash over OSM roads, buildings, and aqueduct footprint for placement validation */
class CitySpatialChecker {
  private readonly cellSize = 40
  private readonly roadBuckets = new Map<string, RoadSegRef[]>()
  private readonly bldgBuckets = new Map<string, BldgRef[]>()
  private readonly treeBuckets = new Map<string, Vec2[]>()
  private readonly aqPoly: Vec2[]
  private readonly aqMinX: number
  private readonly aqMaxX: number
  private readonly aqMinZ: number
  private readonly aqMaxZ: number
  private readonly landmarks: CityData['landmarks']

  constructor(data: CityData) {
    this.landmarks = data.landmarks
    this.aqPoly = data.landmarks.acueducto_poly
    let ax0 = Infinity, ax1 = -Infinity, az0 = Infinity, az1 = -Infinity
    for (const [x, z] of this.aqPoly) {
      if (x < ax0) ax0 = x
      if (x > ax1) ax1 = x
      if (z < az0) az0 = z
      if (z > az1) az1 = z
    }
    this.aqMinX = ax0; this.aqMaxX = ax1; this.aqMinZ = az0; this.aqMaxZ = az1

    for (const r of data.roads) {
      const halfW = r.k === 'T' || r.k === 'P' || r.k === 'S'
        ? r.w * 0.44
        : r.k === 'D'
          ? r.w * 0.43
          : r.w * 0.42
      for (let i = 0; i < r.p.length - 1; i++) {
        const a = r.p[i], b = r.p[i + 1]
        const seg: RoadSegRef = { ax: a[0], az: a[1], bx: b[0], bz: b[1], halfW, k: r.k }
        this.insertAabb(
          this.roadBuckets,
          Math.min(a[0], b[0]) - halfW - 6,
          Math.max(a[0], b[0]) + halfW + 6,
          Math.min(a[1], b[1]) - halfW - 6,
          Math.max(a[1], b[1]) + halfW + 6,
          seg
        )
      }
    }

    for (const b of data.buildings as CityBuilding[]) {
      if (b.p.length < 3) continue
      let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
      for (const [x, z] of b.p) {
        if (x < minX) minX = x
        if (x > maxX) maxX = x
        if (z < minZ) minZ = z
        if (z > maxZ) maxZ = z
      }
      const ref: BldgRef = { poly: b.p, minX, maxX, minZ, maxZ }
      this.insertAabb(this.bldgBuckets, minX - 4, maxX + 4, minZ - 4, maxZ + 4, ref)
    }

    for (const t of data.trees) {
      const key = this.cellKey(Math.floor(t[0] / this.cellSize), Math.floor(t[1] / this.cellSize))
      let arr = this.treeBuckets.get(key)
      if (!arr) { arr = []; this.treeBuckets.set(key, arr) }
      arr.push(t)
    }
  }

  private cellKey(cx: number, cz: number): string {
    return `${cx},${cz}`
  }

  private insertAabb<T>(
    map: Map<string, T[]>,
    minX: number,
    maxX: number,
    minZ: number,
    maxZ: number,
    item: T
  ) {
    const cx0 = Math.floor(minX / this.cellSize)
    const cx1 = Math.floor(maxX / this.cellSize)
    const cz0 = Math.floor(minZ / this.cellSize)
    const cz1 = Math.floor(maxZ / this.cellSize)
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const key = this.cellKey(cx, cz)
        let arr = map.get(key)
        if (!arr) { arr = []; map.set(key, arr) }
        arr.push(item)
      }
    }
  }

  clearOfRoads(x: number, z: number, margin: number, skipPedestrian = false): boolean {
    const list = this.roadBuckets.get(this.cellKey(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize)))
    if (!list) return true
    for (let i = 0; i < list.length; i++) {
      const s = list[i]
      if (skipPedestrian && s.k === 'D') continue
      const d = distPointToSeg(x, z, s.ax, s.az, s.bx, s.bz)
      if (d < s.halfW + margin) return false
    }
    return true
  }

  clearOfBuildings(x: number, z: number, margin: number): boolean {
    const list = this.bldgBuckets.get(this.cellKey(Math.floor(x / this.cellSize), Math.floor(z / this.cellSize)))
    if (!list) return true
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      if (x < b.minX - margin || x > b.maxX + margin || z < b.minZ - margin || z > b.maxZ + margin) continue
      if (pointInPoly(x, z, b.poly)) return false
      if (margin > 0 && distToPolyEdge(x, z, b.poly) < margin) return false
    }
    return true
  }

  clearOfAcueducto(x: number, z: number, margin: number): boolean {
    if (
      x < this.aqMinX - margin ||
      x > this.aqMaxX + margin ||
      z < this.aqMinZ - margin ||
      z > this.aqMaxZ + margin
    ) {
      return true
    }
    if (pointInPoly(x, z, this.aqPoly)) return false
    return distToPolyEdge(x, z, this.aqPoly) >= margin
  }

  clearOfTrees(x: number, z: number, margin: number): boolean {
    const cx0 = Math.floor((x - margin) / this.cellSize)
    const cx1 = Math.floor((x + margin) / this.cellSize)
    const cz0 = Math.floor((z - margin) / this.cellSize)
    const cz1 = Math.floor((z + margin) / this.cellSize)
    const m2 = margin * margin
    for (let cx = cx0; cx <= cx1; cx++) {
      for (let cz = cz0; cz <= cz1; cz++) {
        const list = this.treeBuckets.get(this.cellKey(cx, cz))
        if (!list) continue
        for (let i = 0; i < list.length; i++) {
          const dx = x - list[i][0]
          const dz = z - list[i][1]
          if (dx * dx + dz * dz < m2) return false
        }
      }
    }
    return true
  }

  clearOfFountains(x: number, z: number): boolean {
    const lm = this.landmarks
    if (Math.hypot(x - lm.plaza_armas[0], z - lm.plaza_armas[1]) < 9.5) return false
    if (Math.hypot(x - lm.fuente_neptuno[0], z - lm.fuente_neptuno[1]) < 8.0) return false
    if (Math.hypot(x - lm.jardin_zenea[0], z - lm.jardin_zenea[1]) < 9.0) return false
    if (Math.hypot(x - lm.alameda[0], z - lm.alameda[1]) < 16.0) return false
    if (Math.hypot(x - lm.el_tanque[0], z - lm.el_tanque[1]) < 18.0) return false
    return true
  }

  isSegmentClearOfMajorRoads(ax: number, az: number, bx: number, bz: number, margin: number): boolean {
    const len = Math.hypot(bx - ax, bz - az)
    const steps = Math.max(2, Math.ceil(len / 4))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      const x = ax + (bx - ax) * t
      const z = az + (bz - az) * t
      if (isInBQExclusion(x, z)) return false
      if (!this.clearOfRoads(x, z, margin, true)) return false
      if (!this.clearOfBuildings(x, z, 0.8)) return false
    }
    return true
  }
}

/** Lightweight geometry batch builder supporting position, normal, uv & optional vertex color */
class GeometryBatch {
  readonly pos: number[] = []
  readonly norm: number[] = []
  readonly uv: number[] = []
  readonly col: number[] = []
  readonly hasColor: boolean

  constructor(hasColor = false) {
    this.hasColor = hasColor
  }

  pushQuad(
    a: [number, number, number],
    b: [number, number, number],
    c: [number, number, number],
    d: [number, number, number],
    u0 = 0,
    v0 = 0,
    u1 = 1,
    v1 = 1,
    rgb?: [number, number, number]
  ) {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2]
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2]
    let nx = uy * vz - uz * vy
    let ny = uz * vx - ux * vz
    let nz = ux * vy - uy * vx
    const nl = Math.hypot(nx, ny, nz) || 1
    nx /= nl; ny /= nl; nz /= nl

    this.pos.push(...a, ...b, ...c, ...a, ...c, ...d)
    for (let i = 0; i < 6; i++) this.norm.push(nx, ny, nz)
    this.uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
    if (this.hasColor) {
      const cr = rgb ? rgb[0] : 1
      const cg = rgb ? rgb[1] : 1
      const cb = rgb ? rgb[2] : 1
      for (let i = 0; i < 6; i++) this.col.push(cr, cg, cb)
    }
  }

  pushBox(
    cx: number,
    cy: number,
    cz: number,
    sx: number,
    sy: number,
    sz: number,
    cosY: number,
    sinY: number,
    ox: number,
    oz: number,
    rgb?: [number, number, number]
  ) {
    const hx = sx * 0.5, hy = sy * 0.5, hz = sz * 0.5
    const xf = (lx: number, ly: number, lz: number): [number, number, number] => [
      ox + (cx + lx) * cosY + (cz + lz) * sinY,
      cy + ly,
      oz - (cx + lx) * sinY + (cz + lz) * cosY
    ]
    const v000 = xf(-hx, -hy, -hz)
    const v100 = xf(hx, -hy, -hz)
    const v110 = xf(hx, hy, -hz)
    const v010 = xf(-hx, hy, -hz)
    const v001 = xf(-hx, -hy, hz)
    const v101 = xf(hx, -hy, hz)
    const v111 = xf(hx, hy, hz)
    const v011 = xf(-hx, hy, hz)

    this.pushQuad(v001, v101, v111, v011, 0, 0, 1, 1, rgb) // +Z
    this.pushQuad(v100, v000, v010, v110, 0, 0, 1, 1, rgb) // -Z
    this.pushQuad(v101, v100, v110, v111, 0, 0, 1, 1, rgb) // +X
    this.pushQuad(v000, v001, v011, v010, 0, 0, 1, 1, rgb) // -X
    this.pushQuad(v011, v111, v110, v010, 0, 0, 1, 1, rgb) // +Y
    this.pushQuad(v000, v100, v101, v001, 0, 0, 1, 1, rgb) // -Y
  }

  /** Tapered prism cylinder (6 or 4 sides) aligned on +Y */
  pushPrism(
    ox: number,
    y0: number,
    y1: number,
    oz: number,
    r0: number,
    r1: number,
    sides: number,
    yaw = 0,
    rgb?: [number, number, number]
  ) {
    const step = (Math.PI * 2) / sides
    for (let i = 0; i < sides; i++) {
      const a0 = yaw + i * step
      const a1 = yaw + (i + 1) * step
      const p0: [number, number, number] = [ox + Math.cos(a0) * r0, y0, oz + Math.sin(a0) * r0]
      const p1: [number, number, number] = [ox + Math.cos(a1) * r0, y0, oz + Math.sin(a1) * r0]
      const p2: [number, number, number] = [ox + Math.cos(a1) * r1, y1, oz + Math.sin(a1) * r1]
      const p3: [number, number, number] = [ox + Math.cos(a0) * r1, y1, oz + Math.sin(a0) * r1]
      this.pushQuad(p1, p0, p3, p2, 0, 0, 1, 2, rgb)
    }
    // Top cap
    const topCenter: [number, number, number] = [ox, y1, oz]
    for (let i = 0; i < sides; i++) {
      const a0 = yaw + i * step
      const a1 = yaw + (i + 1) * step
      const p2: [number, number, number] = [ox + Math.cos(a1) * r1, y1, oz + Math.sin(a1) * r1]
      const p3: [number, number, number] = [ox + Math.cos(a0) * r1, y1, oz + Math.sin(a0) * r1]
      this.pos.push(...topCenter, ...p2, ...p3)
      for (let k = 0; k < 3; k++) this.norm.push(0, 1, 0)
      this.uv.push(0.5, 0.5, 1, 0.5, 0.5, 1)
      if (this.hasColor) {
        const cr = rgb ? rgb[0] : 1
        const cg = rgb ? rgb[1] : 1
        const cb = rgb ? rgb[2] : 1
        for (let k = 0; k < 3; k++) this.col.push(cr, cg, cb)
      }
    }
  }

  /** Double-sided thin sagging catenary ribbon between two 3D points */
  pushCatenary(
    a: [number, number, number],
    b: [number, number, number],
    sag: number,
    thickness: number,
    segments: number
  ) {
    const dx = b[0] - a[0]
    const dz = b[2] - a[2]
    const horizLen = Math.hypot(dx, dz) || 1
    // Side normal perpendicular to span for crossed visibility from street level
    const sx = (-dz / horizLen) * thickness * 0.5
    const sz = (dx / horizLen) * thickness * 0.5
    const sy = thickness * 0.5

    for (let i = 0; i < segments; i++) {
      const t0 = i / segments
      const t1 = (i + 1) / segments
      const s0 = 4 * t0 * (1 - t0) * sag
      const s1 = 4 * t1 * (1 - t1) * sag
      const x0 = a[0] + dx * t0
      const y0 = a[1] + (b[1] - a[1]) * t0 - s0
      const z0 = a[2] + dz * t0
      const x1 = a[0] + dx * t1
      const y1 = a[1] + (b[1] - a[1]) * t1 - s1
      const z1 = a[2] + dz * t1

      // Vertical ribbon + horizontal ribbon (reads cleanly from low and high angles)
      this.pushQuad([x0, y0 - sy, z0], [x1, y1 - sy, z1], [x1, y1 + sy, z1], [x0, y0 + sy, z0])
      this.pushQuad([x0 - sx, y0, z0 - sz], [x1 - sx, y1, z1 - sz], [x1 + sx, y1, z1 + sz], [x0 + sx, y0, z0 + sz])
    }
  }

  toGeometry(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3))
    geo.setAttribute('normal', new THREE.Float32BufferAttribute(this.norm, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2))
    if (this.hasColor) {
      geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3))
    }
    geo.computeBoundingSphere()
    return geo
  }
}

/** 64x64 weathered concrete pole texture (PS1 NearestFilter grain & rain-drip bands) */
function makePoleConcreteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  const rand = makeRng(1985)
  for (let y = 0; y < 64; y++) {
    const baseGrime = y > 50 ? ((y - 50) / 14) * 38 : 0
    for (let x = 0; x < 64; x++) {
      const n = (rand() - 0.5) * 24 - baseGrime
      const v = Math.max(85, Math.min(205, Math.round(166 + n)))
      ctx.fillStyle = `rgb(${v},${Math.max(82, v - 3)},${Math.max(78, v - 8)})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  // Subtle bolted iron strap marks / rust streaks
  ctx.fillStyle = 'rgba(72,48,34,0.38)'
  ctx.fillRect(0, 12, 64, 2)
  ctx.fillRect(0, 26, 64, 2)
  return applyPs1Filter(new THREE.CanvasTexture(c))
}

/** 128x128 striped Mexican tarp (lona) atlas: 4 rows (red, yellow/orange, blue, green) */
function makeTarpAtlasTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 128
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  const rand = makeRng(3311)

  const palettes: [string, string][] = [
    ['#c82e29', '#f3ead9'], // Rojo / blanco (tacos clásico)
    ['#e6a31d', '#d95b1e'], // Amarillo / naranja (elotes / tamales)
    ['#1e5fa8', '#f0f2f4'], // Azul / blanco (prensa / mercado)
    ['#287d4b', '#d9382e']  // Verde / rojo (flores / antojitos)
  ]
  const rowH = 32
  for (let p = 0; p < 4; p++) {
    const [c0, c1] = palettes[p]
    const y0 = p * rowH
    for (let x = 0; x < 128; x += 8) {
      ctx.fillStyle = (x / 8) % 2 === 0 ? c0 : c1
      ctx.fillRect(x, y0, 8, rowH)
    }
    // Weave noise + edge shadow
    for (let i = 0; i < 160; i++) {
      const gx = Math.floor(rand() * 128)
      const gy = y0 + Math.floor(rand() * rowH)
      ctx.fillStyle = i % 2 === 0 ? 'rgba(20,14,10,0.12)' : 'rgba(255,250,240,0.1)'
      ctx.fillRect(gx, gy, 2, 1)
    }
    ctx.fillStyle = 'rgba(22,16,12,0.28)'
    ctx.fillRect(0, y0 + rowH - 3, 128, 3)
  }
  return applyPs1Filter(new THREE.CanvasTexture(c), false)
}

/** 256x128 hand-painted stall banner atlas (TACOS, ELOTES, FLORES, TAMALES, PRENSA) */
function makeStallBannerAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 160
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  const entries: { text: string; sub: string; bg: string; fg: string; accent: string }[] = [
    { text: 'TACOS', sub: 'DE PASTOR · BISTEC', bg: '#b82520', fg: '#fff5dc', accent: '#f4c430' },
    { text: 'ELOTES', sub: 'Y ESQUITES', bg: '#e8a21e', fg: '#2b160c', accent: '#b83218' },
    { text: 'FLORES', sub: 'ROSAS · RAMOS', bg: '#1e6642', fg: '#fff6e4', accent: '#e85b8a' },
    { text: 'TAMALES', sub: 'Y ATOLE CALIENTE', bg: '#c94c1a', fg: '#fff6dc', accent: '#f4d35e' },
    { text: 'PRENSA', sub: 'REVISTAS · DULCES', bg: '#1a4d8f', fg: '#ffffff', accent: '#f7c600' }
  ]
  const rowH = 32
  entries.forEach((e, i) => {
    const y0 = i * rowH
    ctx.fillStyle = e.bg
    ctx.fillRect(0, y0, 256, rowH)
    ctx.fillStyle = e.accent
    ctx.fillRect(0, y0 + rowH - 5, 256, 5)
    ctx.strokeStyle = e.fg
    ctx.lineWidth = 2
    ctx.strokeRect(2, y0 + 2, 252, rowH - 8)
    ctx.fillStyle = e.fg
    ctx.font = '900 18px "Plus Jakarta Sans", Arial, sans-serif'
    ctx.textAlign = 'left'
    ctx.textBaseline = 'middle'
    ctx.fillText(e.text, 10, y0 + 13)
    ctx.font = '700 10px "Plus Jakarta Sans", Arial, sans-serif'
    ctx.textAlign = 'right'
    ctx.fillText(e.sub, 246, y0 + 14)
  })
  return applyPs1Filter(new THREE.CanvasTexture(c), false)
}

/** 32x32 perforated papel picado texture (NearestFilter alpha cutouts) */
function makePapelPicadoTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 32
  c.height = 32
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.clearRect(0, 0, 32, 32)
  ctx.fillStyle = '#ffffff'
  ctx.fillRect(0, 0, 32, 28)
  // Scalloped bottom teeth
  for (let x = 0; x < 32; x += 4) {
    ctx.fillRect(x, 28, 2, 4)
    ctx.fillRect(x + 1, 28, 1, 3)
  }
  // Cutout diamond & lace dots inside pennant
  ctx.clearRect(14, 6, 4, 4)
  ctx.clearRect(12, 8, 8, 4)
  ctx.clearRect(14, 12, 4, 4)
  ctx.clearRect(6, 10, 3, 3)
  ctx.clearRect(23, 10, 3, 3)
  ctx.clearRect(5, 20, 4, 3)
  ctx.clearRect(14, 21, 4, 3)
  ctx.clearRect(23, 20, 4, 3)
  return applyPs1Filter(new THREE.CanvasTexture(c), false)
}

/** Soft radial glow pool texture (64x64) for warm stall/string night lighting */
function makeWarmGlowTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')!
  const g = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
  g.addColorStop(0, 'rgba(255, 206, 122, 0.95)')
  g.addColorStop(0.42, 'rgba(255, 168, 72, 0.42)')
  g.addColorStop(1, 'rgba(255, 130, 32, 0.0)')
  ctx.fillStyle = g
  ctx.fillRect(0, 0, 64, 64)
  const tex = new THREE.CanvasTexture(c)
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

/** Builds CFE/Telmex concrete utility poles + sagging catenary cables across target zones */
function buildUtilityPolesAndCables(
  data: CityData,
  checker: CitySpatialChecker,
  sampleY: (x: number, z: number) => number
): THREE.Group {
  const group = new THREE.Group()
  group.name = 'streetlife-utility-poles'

  const aq = data.landmarks.acueducto_line
  const p1 = aq[1], p2 = aq[2]
  const aqLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
  const ux = (p2[0] - p1[0]) / aqLen
  const uz = (p2[1] - p1[1]) / aqLen
  const nx = -uz
  const nz = ux

  const placed: PlacedPole[] = []
  const cableBatch = new GeometryBatch(false)
  const poleBatch = new GeometryBatch(true) // concrete poles + crossarms
  const fixtureBatch = new GeometryBatch(true) // dark steel brackets, Telmex boxes, transformers, insulators

  const MAX_POLES = 235
  const zoneQuota: Record<PoleZone, number> = {
    centro: 95,
    cruz: 45,
    alameda: 50,
    arcos: 45
  }
  const zoneCount: Record<PoleZone, number> = {
    centro: 0,
    cruz: 0,
    alameda: 0,
    arcos: 0
  }
  const MIN_POLE_GAP = 19
  const isTooClose = (x: number, z: number): boolean => {
    for (let i = 0; i < placed.length; i++) {
      const dx = x - placed[i].x
      const dz = z - placed[i].z
      if (dx * dx + dz * dz < MIN_POLE_GAP * MIN_POLE_GAP) return true
    }
    return false
  }

  for (let ri = 0; ri < data.roads.length && placed.length < MAX_POLES; ri++) {
    const r = data.roads[ri]
    if (r.k !== 'L' && r.k !== 'R' && r.k !== 'S') continue

    // Keep consistent pole side per street segment for clean catenary runs
    const sideSign = ri % 2 === 0 ? 1 : -1
    let prevPole: PlacedPole | null = null

    for (let si = 0; si < r.p.length - 1 && placed.length < MAX_POLES; si++) {
      const a = r.p[si], b = r.p[si + 1]
      const sdx = b[0] - a[0], sdz = b[1] - a[1]
      const segLen = Math.hypot(sdx, sdz)
      if (segLen < 18) {
        prevPole = null
        continue
      }
      const dirX = sdx / segLen
      const dirZ = sdz / segLen
      const pnx = -dirZ * sideSign
      const pnz = dirX * sideSign
      const yaw = Math.atan2(dirX, dirZ)

      const spacing = 36
      const offset = r.w * 0.48 + 0.72
      const start = Math.min(8, segLen * 0.16)

      for (let d = start; d <= segLen - 4 && placed.length < MAX_POLES; d += spacing) {
        const px = a[0] + dirX * d + pnx * offset
        const pz = a[1] + dirZ * d + pnz * offset

        if (isInBQExclusion(px, pz)) {
          prevPole = null
          continue
        }
        const zone = getPoleZone(px, pz, p1, ux, uz, nx, nz, aqLen)
        if (!zone || zoneCount[zone] >= zoneQuota[zone]) {
          prevPole = null
          continue
        }
        if (
          !checker.clearOfRoads(px, pz, 0.55) ||
          !checker.clearOfBuildings(px, pz, 0.75) ||
          !checker.clearOfAcueducto(px, pz, 3.2) ||
          !checker.clearOfTrees(px, pz, 2.0) ||
          !checker.clearOfFountains(px, pz)
        ) {
          prevPole = null
          continue
        }
        if (isTooClose(px, pz)) {
          prevPole = null
          continue
        }

        const curPole: PlacedPole = {
          x: px,
          y: sampleY(px, pz),
          z: pz,
          yaw,
          dirX,
          dirZ,
          nx: pnx,
          nz: pnz,
          sideSign,
          hasTransformer: placed.length % 13 === 4
        }
        placed.push(curPole)
        zoneCount[zone]++

        // Add sagging catenary cables connecting consecutive poles along the same street
        if (prevPole) {
          const span = Math.hypot(curPole.x - prevPole.x, curPole.z - prevPole.z)
          if (span >= 14 && span <= 48) {
            const sagMain = Math.min(0.85, 0.28 + span * 0.012)
            const sagLow = Math.min(1.0, 0.36 + span * 0.015)

            // Ensure midpoint is outside BQ box too
            const mx = (prevPole.x + curPole.x) * 0.5
            const mz = (prevPole.z + curPole.z) * 0.5
            if (!isInBQExclusion(mx, mz)) {
              // 2 upper primary power wires on crossarm ends
              for (const armOff of [-0.72, 0.72]) {
                cableBatch.pushCatenary(
                  [prevPole.x + prevPole.nx * armOff, prevPole.y + 7.62, prevPole.z + prevPole.nz * armOff],
                  [curPole.x + curPole.nx * armOff, curPole.y + 7.62, curPole.z + curPole.nz * armOff],
                  sagMain,
                  0.045,
                  6
                )
              }
              // 1 thicker Telmex/fiber bundle lower on pole
              cableBatch.pushCatenary(
                [prevPole.x + prevPole.nx * 0.12, prevPole.y + 5.45, prevPole.z + prevPole.nz * 0.12],
                [curPole.x + curPole.nx * 0.12, curPole.y + 5.45, curPole.z + curPole.nz * 0.12],
                sagLow,
                0.068,
                6
              )
            }
          }
        }
        prevPole = curPole
      }
    }
  }

  // Emit batched geometry for every placed pole
  for (let i = 0; i < placed.length; i++) {
    const p = placed[i]
    const cosY = Math.cos(p.yaw)
    const sinY = Math.sin(p.yaw)
    const toneShift = ((i * 37) % 11) * 0.012 - 0.06
    const poleRgb: [number, number, number] = [0.76 + toneShift, 0.73 + toneShift, 0.69 + toneShift]

    // Tapered octagonal concrete CFE pole (8.1m tall) + base concrete plinth collar (embedded -0.4m into slope)
    poleBatch.pushPrism(p.x, p.y - 0.4, p.y + 0.35, p.z, 0.21, 0.19, 6, p.yaw, [0.58, 0.55, 0.52])
    poleBatch.pushPrism(p.x, p.y - 0.4, p.y + 8.15, p.z, 0.16, 0.105, 6, p.yaw, poleRgb)

    // Upper concrete/steel cruceta (crossarm perpendicular to road)
    poleBatch.pushBox(0, p.y + 7.55, 0, 1.85, 0.12, 0.11, cosY, sinY, p.x, p.z, [0.56, 0.54, 0.51])

    // Diagonal steel braces under crossarm
    fixtureBatch.pushBox(-0.32, p.y + 7.26, 0, 0.05, 0.55, 0.05, cosY, sinY, p.x, p.z, [0.22, 0.23, 0.25])
    fixtureBatch.pushBox(0.32, p.y + 7.26, 0, 0.05, 0.55, 0.05, cosY, sinY, p.x, p.z, [0.22, 0.23, 0.25])

    // 3 ceramic insulators atop crossarm
    for (const ix of [-0.72, 0, 0.72]) {
      fixtureBatch.pushBox(ix, p.y + 7.68, 0, 0.11, 0.18, 0.11, cosY, sinY, p.x, p.z, [0.68, 0.76, 0.80])
    }

    // Telmex dark junction collar / coiled slack box around y = 5.45m (aligned with p.nx/p.nz cable side)
    fixtureBatch.pushBox(-0.16 * p.sideSign, p.y + 5.42, 0, 0.22, 0.32, 0.16, cosY, sinY, p.x, p.z, [0.16, 0.17, 0.19])

    // Occasional cylindrical CFE distribution transformer near corners
    if (p.hasTransformer) {
      fixtureBatch.pushPrism(
        p.x + p.nx * 0.42,
        p.y + 5.85,
        p.y + 6.78,
        p.z + p.nz * 0.42,
        0.27,
        0.27,
        8,
        p.yaw,
        [0.36, 0.39, 0.41]
      )
      fixtureBatch.pushBox(-0.22 * p.sideSign, p.y + 6.3, 0, 0.32, 0.08, 0.1, cosY, sinY, p.x, p.z, [0.2, 0.21, 0.22])
    }
  }

  if (poleBatch.pos.length > 0) {
    const polesMesh = new THREE.Mesh(
      poleBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        map: makePoleConcreteTexture(),
        vertexColors: true,
        roughness: 0.92,
        metalness: 0.05
      })
    )
    polesMesh.castShadow = true
    polesMesh.receiveShadow = true
    group.add(polesMesh)
  }

  if (fixtureBatch.pos.length > 0) {
    const fixturesMesh = new THREE.Mesh(
      fixtureBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.62,
        metalness: 0.38
      })
    )
    group.add(fixturesMesh)
  }

  if (cableBatch.pos.length > 0) {
    const cablesMesh = new THREE.Mesh(
      cableBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0x18181a,
        roughness: 0.85,
        metalness: 0.15,
        side: THREE.DoubleSide
      })
    )
    cablesMesh.userData.noPs1Snap = true
    group.add(cablesMesh)
  }

  return group
}

/** Builds colorful Mexican street stalls (puestos callejeros) with bulbs & warm night light pools */
function buildStreetStalls(
  data: CityData,
  checker: CitySpatialChecker,
  sampleY: (x: number, z: number) => number
): {
  group: THREE.Group
  bulbMat: THREE.MeshStandardMaterial
  bannerMat: THREE.MeshStandardMaterial
  canopyMat: THREE.MeshStandardMaterial
  glowMat: THREE.MeshBasicMaterial
  glowMesh: THREE.Mesh | null
  accepted: StallSpot[]
} {
  const group = new THREE.Group()
  group.name = 'streetlife-puestos'

  const lm = data.landmarks
  const kindOrder: StallKind[] = ['tacos', 'elotes', 'flores', 'tamales', 'prensa']
  const kindRow: Record<StallKind, number> = {
    tacos: 0,
    elotes: 1,
    flores: 2,
    tamales: 3,
    prensa: 4
  }

  // Hand-curated candidate positions on wide plazas & sidewalk aprons, each verified below
  const candidates: StallSpot[] = [
    // Jardín Zenea perimeter apron (well clear of Benito Juárez road & fountain)
    { x: -746, z: -26, yaw: 0.0, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: -735, z: -26, yaw: 0.0, kind: 'elotes', tarpIdx: 1, hasUmbrella: true },
    { x: -730, z: 24, yaw: Math.PI, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: -744, z: 24, yaw: Math.PI, kind: 'tamales', tarpIdx: 1, hasUmbrella: false },
    { x: -714, z: 6, yaw: -Math.PI * 0.5, kind: 'prensa', tarpIdx: 2, hasUmbrella: false },

    // Plaza de Armas apron (north & south stone plaza edges, clear of fountain)
    { x: -492, z: -24, yaw: 0.28, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: -474, z: -26, yaw: -0.22, kind: 'elotes', tarpIdx: 1, hasUmbrella: false },
    { x: -468, z: 16, yaw: Math.PI - 0.35, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: -494, z: 20, yaw: Math.PI + 0.3, kind: 'tamales', tarpIdx: 1, hasUmbrella: true },

    // Jardín de la Corregidora edge
    { x: -702, z: -90, yaw: 0.2, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: -715, z: -116, yaw: 2.9, kind: 'elotes', tarpIdx: 1, hasUmbrella: false },

    // Mercado de la Cruz plaza apron
    { x: lm.mercado_cruz[0] - 12, z: lm.mercado_cruz[1] - 10, yaw: 0.1, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: lm.mercado_cruz[0] - 2, z: lm.mercado_cruz[1] - 12, yaw: 0.05, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: lm.mercado_cruz[0] + 10, z: lm.mercado_cruz[1] - 10, yaw: -0.1, kind: 'tamales', tarpIdx: 1, hasUmbrella: false },
    { x: lm.mercado_cruz[0] - 18, z: lm.mercado_cruz[1] + 12, yaw: Math.PI, kind: 'prensa', tarpIdx: 2, hasUmbrella: false },

    // Barrio de la Cruz / Templo de la Cruz / Fundadores apron
    { x: 42, z: 10, yaw: 0.35, kind: 'elotes', tarpIdx: 1, hasUmbrella: true },
    { x: 52, z: 18, yaw: 0.35, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: 108, z: 20, yaw: -0.4, kind: 'tamales', tarpIdx: 1, hasUmbrella: true },
    { x: 122, z: 36, yaw: -1.1, kind: 'flores', tarpIdx: 3, hasUmbrella: false },

    // Alameda Hidalgo wide pedestrian promenade apron (strictly inside/along apron, off Constituyentes & Zaragoza!)
    { x: -348, z: 734, yaw: 0.36, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: -332, z: 728, yaw: 0.36, kind: 'elotes', tarpIdx: 1, hasUmbrella: true },
    { x: -248, z: 696, yaw: 0.36, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: -222, z: 686, yaw: 0.36, kind: 'prensa', tarpIdx: 2, hasUmbrella: false },
    { x: -412, z: 426, yaw: Math.PI + 0.36, kind: 'tamales', tarpIdx: 1, hasUmbrella: false },
    { x: -378, z: 412, yaw: Math.PI + 0.36, kind: 'tacos', tarpIdx: 0, hasUmbrella: false },
    { x: -290, z: 378, yaw: Math.PI + 0.36, kind: 'elotes', tarpIdx: 1, hasUmbrella: true },

    // Jardín del Arte plaza edge
    { x: -564, z: 118, yaw: 0.4, kind: 'flores', tarpIdx: 3, hasUmbrella: true },
    { x: -556, z: 132, yaw: -2.7, kind: 'elotes', tarpIdx: 1, hasUmbrella: false }
  ]

  const accepted: StallSpot[] = []
  const isClearOfOthers = (x: number, z: number) =>
    accepted.every((s) => Math.hypot(x - s.x, z - s.z) >= 5.6)

  for (let i = 0; i < candidates.length; i++) {
    const c = candidates[i]
    let placed: StallSpot | null = null
    // Try candidate first, then small local offsets if touching a road/tree/building edge
    const offsets: Vec2[] = [[0, 0], [3.5, 0], [-3.5, 0], [0, 3.5], [0, -3.5], [5, 5], [-5, -5]]
    for (const [ox, oz] of offsets) {
      const tx = c.x + ox
      const tz = c.z + oz
      if (isInBQExclusion(tx, tz)) continue
      if (!checker.clearOfRoads(tx, tz, 2.3, true)) continue
      if (!checker.clearOfBuildings(tx, tz, 2.4)) continue
      if (!checker.clearOfAcueducto(tx, tz, 4.0)) continue
      if (!checker.clearOfFountains(tx, tz)) continue
      if (!isClearOfOthers(tx, tz)) continue
      placed = { ...c, x: tx, z: tz, kind: c.kind || kindOrder[i % kindOrder.length] }
      break
    }
    if (placed) accepted.push(placed)
  }

  const metalBatch = new GeometryBatch(true)   // poles, legs, crates, plastic stools
  const counterBatch = new GeometryBatch(true) // stall wooden counters & table tops
  const canopyBatch = new GeometryBatch(false) // striped UV-mapped tarps / umbrellas
  const bannerBatch = new GeometryBatch(false) // hand-painted front signs
  const bulbBatch = new GeometryBatch(false)   // hanging warm bulbs
  const glowBatch = new GeometryBatch(false)   // additive night glow pools

  const stoolPalette: [number, number, number][] = [
    [0.82, 0.16, 0.14], // classic red Coca-Cola plastic stool
    [0.14, 0.36, 0.72], // blue plastic stool
    [0.88, 0.68, 0.12]  // yellow crate/stool
  ]

  for (let i = 0; i < accepted.length; i++) {
    const s = accepted[i]
    const cosY = Math.cos(s.yaw)
    const sinY = Math.sin(s.yaw)
    const groundY = sampleY(s.x, s.z) + 0.085
    const baseCol: [number, number, number] = [0.22, 0.23, 0.25]

    // Stall frame (2.9m wide x 1.65m deep), legs embedded -0.35m for sloped plazas
    const hw = 1.42
    const hd = 0.8
    for (const lx of [-hw, hw]) {
      for (const lz of [-hd, hd]) {
        const legH = lz < 0 ? 2.48 : 2.26
        metalBatch.pushBox(lx, groundY + (legH - 0.35) * 0.5, lz, 0.06, legH + 0.35, 0.06, cosY, sinY, s.x, s.z, baseCol)
      }
    }

    // Wooden counter box + top ledge
    const apronColor: [number, number, number] =
      s.kind === 'tacos' ? [0.78, 0.22, 0.18]
        : s.kind === 'elotes' ? [0.85, 0.62, 0.18]
          : s.kind === 'flores' ? [0.22, 0.52, 0.34]
            : s.kind === 'tamales' ? [0.76, 0.34, 0.16]
              : [0.18, 0.36, 0.64]
    counterBatch.pushBox(0, groundY + 0.36, 0.05, 2.72, 1.16, 1.15, cosY, sinY, s.x, s.z, apronColor)
    counterBatch.pushBox(0, groundY + 0.97, 0.1, 2.86, 0.08, 1.32, cosY, sinY, s.x, s.z, [0.86, 0.82, 0.76])

    // Tiny props on counter (steamer pot / flower buckets / newspaper stack)
    if (s.kind === 'tamales' || s.kind === 'elotes') {
      metalBatch.pushPrism(
        s.x - 0.65 * cosY,
        groundY + 1.01,
        groundY + 1.46,
        s.z + 0.65 * sinY,
        0.26,
        0.27,
        8,
        s.yaw,
        [0.72, 0.74, 0.77]
      )
    } else if (s.kind === 'flores') {
      const fCols: [number, number, number][] = [[0.9, 0.25, 0.45], [0.95, 0.72, 0.18], [0.96, 0.94, 0.88]]
      for (let b = 0; b < 3; b++) {
        metalBatch.pushPrism(
          s.x + (-0.8 + b * 0.8) * cosY,
          groundY + 1.01,
          groundY + 1.38,
          s.z - (-0.8 + b * 0.8) * sinY,
          0.18,
          0.22,
          6,
          s.yaw,
          fCols[b]
        )
      }
    }

    // Plastic stools (bancos) & milk crate beside stall
    for (let k = 0; k < 2; k++) {
      const sx = -0.7 + k * 1.4
      const sz = 1.18
      metalBatch.pushBox(sx, groundY + 0.23, sz, 0.34, 0.46, 0.34, cosY, sinY, s.x, s.z, stoolPalette[(i + k) % stoolPalette.length])
    }
    metalBatch.pushBox(1.88, groundY + 0.2, 0.15, 0.48, 0.4, 0.38, cosY, sinY, s.x, s.z, [0.58, 0.38, 0.2])

    // Striped tarp roof (sloped front-to-back) — UV mapped into tarp atlas row
    const row = s.tarpIdx % 4
    // Canvas row 0 is at top -> UV v in [1 - (row+1)/4, 1 - row/4]
    const v1 = 1 - row * 0.25
    const v0 = v1 - 0.25
    const xf = (lx: number, ly: number, lz: number): [number, number, number] => [
      s.x + lx * cosY + lz * sinY,
      ly,
      s.z - lx * sinY + lz * cosY
    ]

    if (s.hasUmbrella) {
      // Big classic octagonal Mexican street umbrella canopy
      const apex = xf(0, groundY + 3.05, 0)
      const rU = 2.05
      const sides = 8
      for (let k = 0; k < sides; k++) {
        const a0 = (k / sides) * Math.PI * 2
        const a1 = ((k + 1) / sides) * Math.PI * 2
        const p0 = xf(Math.cos(a0) * rU, groundY + 2.34, Math.sin(a0) * rU)
        const p1 = xf(Math.cos(a1) * rU, groundY + 2.34, Math.sin(a1) * rU)
        canopyBatch.pos.push(...apex, ...p1, ...p0)
        for (let m = 0; m < 3; m++) canopyBatch.norm.push(0, 1, 0)
        canopyBatch.uv.push(0.5, v1, (k + 1) / sides, v0, k / sides, v0)
      }
    } else {
      // Sloped striped lona canopy + hanging front valance flap
      const a = xf(-1.75, groundY + 2.26, 1.12)
      const b = xf(1.75, groundY + 2.26, 1.12)
      const c = xf(1.75, groundY + 2.58, -1.05)
      const d = xf(-1.75, groundY + 2.58, -1.05)
      canopyBatch.pushQuad(a, b, c, d, 0, v0, 1, v1)
      // Front drop valance
      canopyBatch.pushQuad(
        xf(-1.75, groundY + 2.04, 1.12),
        xf(1.75, groundY + 2.04, 1.12),
        xf(1.75, groundY + 2.26, 1.12),
        xf(-1.75, groundY + 2.26, 1.12),
        0,
        v0,
        1,
        v0 + 0.08
      )
    }

    // Hand-painted front banner sign mounted cleanly on counter front
    const bRow = kindRow[s.kind]
    const bv1 = 1 - bRow * 0.2
    const bv0 = bv1 - 0.2
    bannerBatch.pushQuad(
      xf(-1.26, groundY + 0.28, 0.655),
      xf(1.26, groundY + 0.28, 0.655),
      xf(1.26, groundY + 0.84, 0.655),
      xf(-1.26, groundY + 0.84, 0.655),
      0,
      bv0,
      1,
      bv1
    )

    // Hanging warm tungsten light bulb (glows brightly at sunset/night)
    bulbBatch.pushBox(0, groundY + 1.98, 0.42, 0.16, 0.2, 0.16, cosY, sinY, s.x, s.z)

    // Soft additive warm ground light pool under stall (upward +Y normal; toggled off during day)
    const gs = 3.6
    const gyPool = groundY + 0.013
    glowBatch.pushQuad(
      xf(-gs, gyPool, -gs + 0.6),
      xf(-gs, gyPool, gs + 0.6),
      xf(gs, gyPool, gs + 0.6),
      xf(gs, gyPool, -gs + 0.6),
      0,
      0,
      1,
      1
    )
  }

  if (metalBatch.pos.length > 0) {
    const m = new THREE.Mesh(
      metalBatch.toGeometry(),
      new THREE.MeshStandardMaterial({ color: 0xffffff, vertexColors: true, roughness: 0.65, metalness: 0.22 })
    )
    m.castShadow = false
    group.add(m)
  }
  if (counterBatch.pos.length > 0) {
    const m = new THREE.Mesh(
      counterBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        map: getPs1StuccoTexture(),
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.84
      })
    )
    m.castShadow = true
    m.receiveShadow = true
    group.add(m)
  }
  const tarpTex = makeTarpAtlasTexture()
  const canopyMat = new THREE.MeshStandardMaterial({
    map: tarpTex,
    emissive: 0xffb866,
    emissiveMap: tarpTex,
    emissiveIntensity: 0.28,
    roughness: 0.82,
    side: THREE.DoubleSide
  })
  if (canopyBatch.pos.length > 0) {
    const m = new THREE.Mesh(canopyBatch.toGeometry(), canopyMat)
    m.castShadow = true
    group.add(m)
  }
  const bannerTex = makeStallBannerAtlas()
  const bannerMat = new THREE.MeshStandardMaterial({
    map: bannerTex,
    emissive: 0xffd28a,
    emissiveMap: bannerTex,
    emissiveIntensity: 0.36,
    roughness: 0.72,
    side: THREE.DoubleSide
  })
  if (bannerBatch.pos.length > 0) {
    const m = new THREE.Mesh(bannerBatch.toGeometry(), bannerMat)
    group.add(m)
  }

  const bulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff3c8,
    emissive: 0xffc663,
    emissiveIntensity: 1.65,
    roughness: 0.25
  })
  if (bulbBatch.pos.length > 0) {
    group.add(new THREE.Mesh(bulbBatch.toGeometry(), bulbMat))
  }

  const glowMat = new THREE.MeshBasicMaterial({
    map: makeWarmGlowTexture(),
    color: 0xffcf78,
    transparent: true,
    opacity: 0.24,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    polygonOffset: true,
    polygonOffsetFactor: -4
  })
  let glowMesh: THREE.Mesh | null = null
  if (glowBatch.pos.length > 0) {
    glowMesh = new THREE.Mesh(glowBatch.toGeometry(), glowMat)
    glowMesh.userData.noPs1Snap = true
    group.add(glowMesh)
  }

  return { group, bulbMat, bannerMat, canopyMat, glowMat, glowMesh, accepted }
}

/** Builds compact colonial wood-and-iron plaza benches around Centro & Alameda plazas */
function buildColonialBenches(
  data: CityData,
  checker: CitySpatialChecker,
  stalls: StallSpot[],
  sampleY: (x: number, z: number) => number
): { group: THREE.Group; benches: BenchSpot[] } {
  const group = new THREE.Group()
  group.name = 'streetlife-benches'

  const lm = data.landmarks
  const candidates: BenchSpot[] = [
    // Jardín Zenea perimeter
    { x: -758, z: -26, yaw: 0.0 },
    { x: -724, z: -26, yaw: 0.0 },
    { x: -756, z: 24, yaw: Math.PI },
    { x: -720, z: 18, yaw: Math.PI * 0.5 },
    { x: -762, z: -2, yaw: -Math.PI * 0.5 },
    // Plaza de Armas
    { x: -502, z: -14, yaw: 0.35 },
    { x: -468, z: -12, yaw: -0.35 },
    { x: -480, z: 24, yaw: Math.PI + 0.25 },
    // Jardín de la Corregidora
    { x: -714, z: -90, yaw: 0.15 },
    { x: -694, z: -112, yaw: Math.PI - 0.15 },
    // Plaza Fundadores / Barrio de la Cruz
    { x: lm.fundadores[0] + 10, z: lm.fundadores[1] - 8, yaw: 0.3 },
    { x: lm.fundadores[0] + 22, z: lm.fundadores[1] + 10, yaw: -1.4 },
    { x: 102, z: 32, yaw: 0.5 },
    // Alameda Hidalgo inner walkways (along cardinal/diagonal stone walks)
    { x: -348, z: 622, yaw: 0.36 },
    { x: -292, z: 602, yaw: 0.36 },
    { x: -236, z: 582, yaw: 0.36 },
    { x: -358, z: 486, yaw: Math.PI + 0.36 },
    { x: -272, z: 454, yaw: Math.PI + 0.36 },
    { x: -242, z: 540, yaw: -1.2 },
    { x: -352, z: 562, yaw: 1.94 }
  ]

  const benches: BenchSpot[] = []
  const offsets: Vec2[] = [[0, 0], [3, 0], [-3, 0], [0, 3], [0, -3]]
  for (const c of candidates) {
    for (const [ox, oz] of offsets) {
      const bx = c.x + ox
      const bz = c.z + oz
      if (isInBQExclusion(bx, bz)) continue
      if (!checker.clearOfRoads(bx, bz, 1.8, true)) continue
      if (!checker.clearOfBuildings(bx, bz, 1.8)) continue
      if (!checker.clearOfAcueducto(bx, bz, 3.8)) continue
      if (!checker.clearOfFountains(bx, bz)) continue
      if (!checker.clearOfTrees(bx, bz, 1.4)) continue
      if (stalls.some((s) => Math.hypot(bx - s.x, bz - s.z) < 3.4)) continue
      if (benches.some((b) => Math.hypot(bx - b.x, bz - b.z) < 4.4)) continue
      benches.push({ x: bx, z: bz, yaw: c.yaw })
      break
    }
  }

  const woodBatch = new GeometryBatch(true)
  const ironBatch = new GeometryBatch(true)
  for (const b of benches) {
    const gy = sampleY(b.x, b.z) + 0.08
    const cosY = Math.cos(b.yaw)
    const sinY = Math.sin(b.yaw)
    // Colonial wooden seat & backrest slats
    woodBatch.pushBox(0, gy + 0.44, 0.02, 1.82, 0.07, 0.48, cosY, sinY, b.x, b.z, [0.58, 0.36, 0.20])
    woodBatch.pushBox(0, gy + 0.72, -0.22, 1.82, 0.14, 0.06, cosY, sinY, b.x, b.z, [0.54, 0.33, 0.18])
    woodBatch.pushBox(0, gy + 0.90, -0.25, 1.82, 0.14, 0.06, cosY, sinY, b.x, b.z, [0.60, 0.38, 0.22])
    // Wrought-iron legs (embedded -0.25m for sloped plazas) & armrests
    for (const lx of [-0.78, 0.0, 0.78]) {
      ironBatch.pushBox(lx, gy + 0.10, 0.16, 0.08, 0.70, 0.08, cosY, sinY, b.x, b.z, [0.14, 0.16, 0.17])
      ironBatch.pushBox(lx, gy + 0.34, -0.20, 0.08, 1.18, 0.08, cosY, sinY, b.x, b.z, [0.14, 0.16, 0.17])
    }
    for (const lx of [-0.84, 0.84]) {
      ironBatch.pushBox(lx, gy + 0.62, -0.02, 0.06, 0.05, 0.46, cosY, sinY, b.x, b.z, [0.14, 0.16, 0.17])
    }
  }

  if (woodBatch.pos.length > 0) {
    const wm = new THREE.Mesh(
      woodBatch.toGeometry(),
      new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), vertexColors: true, roughness: 0.88 })
    )
    wm.castShadow = true
    wm.receiveShadow = true
    group.add(wm)
  }
  if (ironBatch.pos.length > 0) {
    const im = new THREE.Mesh(
      ironBatch.toGeometry(),
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.55, metalness: 0.58 })
    )
    im.castShadow = false
    group.add(im)
  }

  return { group, benches }
}

/** Builds overhead papel picado banners & festoon string lights above Centro pedestrian streets */
function buildPapelPicadoAndFestoons(
  data: CityData,
  checker: CitySpatialChecker,
  sampleY: (x: number, z: number) => number
): {
  group: THREE.Group
  festoonBulbMat: THREE.MeshStandardMaterial
  papelMesh: THREE.Mesh | null
} {
  const group = new THREE.Group()
  group.name = 'streetlife-papel-picado'

  const cordBatch = new GeometryBatch(false)
  const postBatch = new GeometryBatch(true)
  const papelBatch = new GeometryBatch(true)
  const bulbBatch = new GeometryBatch(false)

  const festiveColors: [number, number, number][] = [
    [0.92, 0.18, 0.52], // rosa mexicano
    [0.14, 0.72, 0.85], // turquesa
    [0.96, 0.58, 0.12], // naranja cempasúchil
    [0.95, 0.82, 0.18], // amarillo
    [0.24, 0.76, 0.36], // verde bandera
    [0.62, 0.26, 0.82]  // morado
  ]

  let lineCount = 0
  const MAX_LINES = 44

  for (let ri = 0; ri < data.roads.length && lineCount < MAX_LINES; ri++) {
    const r = data.roads[ri]
    if (r.k !== 'D') continue

    for (let si = 0; si < r.p.length - 1 && lineCount < MAX_LINES; si++) {
      const a = r.p[si], b = r.p[si + 1]
      const mx = (a[0] + b[0]) * 0.5
      const mz = (a[1] + b[1]) * 0.5
      // Restrict to charming pedestrian andadores around Jardín Zenea & Plaza de Armas
      if (mx < -860 || mx > -400 || mz < -165 || mz > 135) continue
      if (isInBQExclusion(mx, mz)) continue

      const sdx = b[0] - a[0], sdz = b[1] - a[1]
      const segLen = Math.hypot(sdx, sdz)
      if (segLen < 12) continue
      const dirX = sdx / segLen
      const dirZ = sdz / segLen
      const px = -dirZ
      const pz = dirX

      const spanHalf = Math.min(4.6, Math.max(3.4, r.w * 0.54 + 0.5))
      const step = 16
      for (let d = 7; d <= segLen - 6 && lineCount < MAX_LINES; d += step) {
        const cx = a[0] + dirX * d
        const cz = a[1] + dirZ * d
        if (isInBQExclusion(cx, cz)) continue

        // High anchor clearance (anchors at +6.15m above terrain, max sag 0.46m, flag height 0.44m => lowest tip 5.25m >= 5.2m)
        const anchorY = 6.15
        const sag = 0.46
        const lx = cx - px * spanHalf
        const lz = cz - pz * spanHalf
        const rx = cx + px * spanHalf
        const rz = cz + pz * spanHalf
        const yLG = sampleY(lx, lz)
        const yRG = sampleY(rx, rz)
        const pL: [number, number, number] = [lx, yLG + anchorY, lz]
        const pR: [number, number, number] = [rx, yRG + anchorY, rz]
        cordBatch.pushCatenary(pL, pR, sag, 0.036, 6)

        // Anchor slim dark wrought-iron support posts whenever an end sits out on open plaza (zero floating lines!)
        for (const [endPt, endG] of [[pL, yLG], [pR, yRG]] as const) {
          if (checker.clearOfBuildings(endPt[0], endPt[2], 1.6)) {
            postBatch.pushPrism(endPt[0], endG - 0.35, endPt[1] + 0.14, endPt[2], 0.095, 0.065, 6, 0, [0.16, 0.17, 0.19])
            postBatch.pushPrism(endPt[0], endG - 0.35, endG + 0.42, endPt[2], 0.15, 0.12, 6, 0, [0.22, 0.21, 0.20])
          }
        }

        const isPapel = lineCount % 2 === 0
        if (isPapel) {
          const flags = 8
          for (let f = 0; f < flags; f++) {
            const t0 = 0.06 + (f / flags) * 0.88
            const t1 = t0 + 0.088
            const y0 = pL[1] + (pR[1] - pL[1]) * t0 - 4 * t0 * (1 - t0) * sag
            const y1 = pL[1] + (pR[1] - pL[1]) * t1 - 4 * t1 * (1 - t1) * sag
            const x0 = pL[0] + (pR[0] - pL[0]) * t0
            const z0 = pL[2] + (pR[2] - pL[2]) * t0
            const x1 = pL[0] + (pR[0] - pL[0]) * t1
            const z1 = pL[2] + (pR[2] - pL[2]) * t1
            const fh = 0.44
            const col = festiveColors[(lineCount + f) % festiveColors.length]
            papelBatch.pushQuad(
              [x0, y0 - fh, z0],
              [x1, y1 - fh, z1],
              [x1, y1, z1],
              [x0, y0, z0],
              0,
              0,
              1,
              1,
              col
            )
          }
        } else {
          // Warm festoon bulb line hanging along the catenary
          const bulbs = 7
          const cosY = Math.cos(0)
          const sinY = Math.sin(0)
          for (let bi = 0; bi < bulbs; bi++) {
            const t = 0.1 + (bi / (bulbs - 1)) * 0.8
            const bx = pL[0] + (pR[0] - pL[0]) * t
            const bz = pL[2] + (pR[2] - pL[2]) * t
            const by = pL[1] + (pR[1] - pL[1]) * t - 4 * t * (1 - t) * sag - 0.11
            bulbBatch.pushBox(0, by, 0, 0.14, 0.18, 0.14, cosY, sinY, bx, bz)
          }
        }

        lineCount++
      }
    }
  }

  if (postBatch.pos.length > 0) {
    const postsMesh = new THREE.Mesh(
      postBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        color: 0xffffff,
        vertexColors: true,
        roughness: 0.65,
        metalness: 0.42
      })
    )
    postsMesh.castShadow = false
    group.add(postsMesh)
  }

  if (cordBatch.pos.length > 0) {
    const cordMesh = new THREE.Mesh(
      cordBatch.toGeometry(),
      new THREE.MeshBasicMaterial({ color: 0x1a1816, side: THREE.DoubleSide })
    )
    cordMesh.userData.noPs1Snap = true
    group.add(cordMesh)
  }

  let papelMesh: THREE.Mesh | null = null
  if (papelBatch.pos.length > 0) {
    papelMesh = new THREE.Mesh(
      papelBatch.toGeometry(),
      new THREE.MeshStandardMaterial({
        map: makePapelPicadoTexture(),
        vertexColors: true,
        alphaTest: 0.45,
        roughness: 0.88,
        side: THREE.DoubleSide
      })
    )
    papelMesh.userData.noPs1Snap = true
    group.add(papelMesh)
  }

  const festoonBulbMat = new THREE.MeshStandardMaterial({
    color: 0xfff1bf,
    emissive: 0xffc65c,
    emissiveIntensity: 1.85,
    roughness: 0.22
  })
  if (bulbBatch.pos.length > 0) {
    const bulbsMesh = new THREE.Mesh(bulbBatch.toGeometry(), festoonBulbMat)
    bulbsMesh.userData.noPs1Snap = true
    group.add(bulbsMesh)
  }

  return { group, festoonBulbMat, papelMesh }
}

/** Unified instanced crowd: walkers, stall vendors, seated bench locals & running plaza kids */
function buildInstancedPedestrians(
  data: CityData,
  checker: CitySpatialChecker,
  stalls: StallSpot[],
  benches: BenchSpot[],
  sampleY: (x: number, z: number) => number
): {
  group: THREE.Group
  update: (dt: number, timeSec: number) => void
} {
  const group = new THREE.Group()
  group.name = 'streetlife-pedestrians'

  const lm = data.landmarks
  const aq = data.landmarks.acueducto_line
  const p1 = aq[1], p2 = aq[2]
  const aqLen = Math.hypot(p2[0] - p1[0], p2[1] - p1[1])
  const aux = (p2[0] - p1[0]) / aqLen
  const auz = (p2[1] - p1[1]) / aqLen
  const anx = -auz
  const anz = aux

  const routes: { x0: number; z0: number; x1: number; z1: number; count: number; baseY?: number }[] = [
    // Jardín Zenea inner walkways
    { x0: -764, z0: -32, x1: -720, z1: -32, count: 5, baseY: 0.08 },
    { x0: -766, z0: 28, x1: -726, z1: 28, count: 4, baseY: 0.08 },
    { x0: -744, z0: -20, x1: -744, z1: 20, count: 4, baseY: 0.08 },
    { x0: -718, z0: -22, x1: -718, z1: 18, count: 3, baseY: 0.08 },
    // Plaza de Armas perimeter
    { x0: -502, z0: -22, x1: -468, z1: -22, count: 4, baseY: 0.08 },
    { x0: -498, z0: 20, x1: -462, z1: 12, count: 4, baseY: 0.08 },
    { x0: -462, z0: -14, x1: -462, z1: 12, count: 3, baseY: 0.08 },
    // Jardín de la Corregidora & Jardín del Arte
    { x0: -724, z0: -92, x1: -692, z1: -98, count: 4, baseY: 0.08 },
    { x0: -574, z0: 118, x1: -552, z1: 132, count: 3, baseY: 0.08 },
    // Plaza Fundadores / Barrio de la Cruz
    { x0: lm.fundadores[0] - 12, z0: lm.fundadores[1] - 8, x1: lm.fundadores[0] + 24, z1: lm.fundadores[1] + 8, count: 4, baseY: 0.08 },
    { x0: 98, z0: 24, x1: 128, z1: 38, count: 3, baseY: 0.08 },
    // Mercado de la Cruz plaza apron
    { x0: lm.mercado_cruz[0] - 20, z0: lm.mercado_cruz[1] - 12, x1: lm.mercado_cruz[0] + 18, z1: lm.mercado_cruz[1] - 12, count: 4, baseY: 0.08 },
    { x0: lm.mercado_cruz[0] - 18, z0: lm.mercado_cruz[1] + 14, x1: lm.mercado_cruz[0] + 14, z1: lm.mercado_cruz[1] + 14, count: 3, baseY: 0.08 },
    // Alameda Hidalgo inner walkways (north, central & south stone promenades)
    { x0: -395, z0: 660, x1: -195, z1: 582, count: 6, baseY: 0.08 },
    { x0: -412, z0: 472, x1: -215, z1: 398, count: 5, baseY: 0.08 },
    { x0: -362, z0: 545, x1: -232, z1: 590, count: 5, baseY: 0.08 },
    { x0: -318, z0: 452, x1: -268, z1: 608, count: 4, baseY: 0.08 },
    // Calzada de los Arcos wide stone sidewalks (well clear of carriageways & BQ exclusion)
    { x0: p1[0] + aux * 95 + anx * 16.5, z0: p1[1] + auz * 95 + anz * 16.5, x1: p1[0] + aux * 420 + anx * 16.5, z1: p1[1] + auz * 420 + anz * 16.5, count: 6, baseY: 0.08 },
    { x0: p1[0] + aux * 110 - anx * 17.5, z0: p1[1] + auz * 110 - anz * 17.5, x1: p1[0] + aux * 430 - anx * 17.5, z1: p1[1] + auz * 430 - anz * 17.5, count: 5, baseY: 0.08 }
  ]

  // Also add lively strollers directly along verified Centro pedestrian andadores (k === 'D')
  for (const r of data.roads) {
    if (r.k !== 'D' || r.p.length < 2) continue
    for (let i = 0; i < r.p.length - 1; i++) {
      const a = r.p[i], b = r.p[i + 1]
      const mx = (a[0] + b[0]) * 0.5
      const mz = (a[1] + b[1]) * 0.5
      if (mx < -860 || mx > -370 || mz < -175 || mz > 145) continue
      const len = Math.hypot(b[0] - a[0], b[1] - a[1])
      if (len < 18) continue
      routes.push({ x0: a[0], z0: a[1], x1: b[0], z1: b[1], count: 2, baseY: 0.092 })
      if (routes.length >= 36) break
    }
    if (routes.length >= 36) break
  }

  const peds: StreetPedestrian[] = []
  for (const rt of routes) {
    if (!checker.isSegmentClearOfMajorRoads(rt.x0, rt.z0, rt.x1, rt.z1, 1.4)) continue
    const dx = rt.x1 - rt.x0
    const dz = rt.z1 - rt.z0
    const len = Math.hypot(dx, dz)
    if (len < 8) continue
    const ndx = dx / len
    const ndz = dz / len
    for (let i = 0; i < rt.count; i++) {
      const idx = peds.length
      peds.push({
        kind: 'walker',
        x0: rt.x0,
        z0: rt.z0,
        dx: ndx,
        dz: ndz,
        len,
        dist: (((i + 0.35) / rt.count) * 0.85 + 0.07) * len,
        dir: idx % 2 === 0 ? 1 : -1,
        speed: 1.05 + (idx % 4) * 0.14,
        phase: idx * 1.37,
        baseY: rt.baseY ?? 0.08,
        scale: 0.96 + (idx % 3) * 0.04
      })
    }
  }

  // Vendors (comerciantes) standing directly behind every accepted puesto callejero
  for (let i = 0; i < stalls.length; i++) {
    const s = stalls[i]
    const cosY = Math.cos(s.yaw)
    const sinY = Math.sin(s.yaw)
    const lx = (i % 2 === 0 ? -0.35 : 0.35)
    const lz = -0.82
    const vx = s.x + lx * cosY + lz * sinY
    const vz = s.z - lx * sinY + lz * cosY
    peds.push({
      kind: 'vendor',
      x0: vx,
      z0: vz,
      dx: 0,
      dz: 0,
      len: 1,
      dist: 0,
      dir: 1,
      speed: 0,
      phase: i * 1.9,
      baseY: 0.085,
      scale: 1.0,
      fixedYaw: s.yaw
    })
  }

  // Seated locals resting on colonial plaza benches (1-2 per bench)
  for (let i = 0; i < benches.length; i++) {
    const b = benches[i]
    const cosY = Math.cos(b.yaw)
    const sinY = Math.sin(b.yaw)
    const seatOffsets = i % 3 === 0 ? [0.0] : [-0.46, 0.46]
    for (const sx of seatOffsets) {
      const px = b.x + sx * cosY + 0.08 * sinY
      const pz = b.z - sx * sinY + 0.08 * cosY
      peds.push({
        kind: 'seated',
        x0: px,
        z0: pz,
        dx: 0,
        dz: 0,
        len: 1,
        dist: 0,
        dir: 1,
        speed: 0,
        phase: (i * 3 + sx) * 1.4,
        baseY: 0.08,
        scale: 0.98,
        fixedYaw: b.yaw
      })
    }
  }

  // Running kids (niños corriendo) playing in open Jardín Zenea & Plaza de Armas clearings
  const kidLoops: { cx: number; cz: number; rx: number; rz: number; figure8: boolean; count: number }[] = [
    { cx: -738, cz: -8, rx: 5.2, rz: 4.0, figure8: false, count: 3 },
    { cx: -746, cz: 14, rx: 4.8, rz: 3.6, figure8: true, count: 3 },
    { cx: -482, cz: -14, rx: 5.0, rz: 3.4, figure8: false, count: 3 },
    { cx: -492, cz: 14, rx: 4.4, rz: 3.2, figure8: true, count: 3 }
  ]
  for (let li = 0; li < kidLoops.length; li++) {
    const kl = kidLoops[li]
    // Verify loop clearing stays strictly off drivable roads, fountains & BQ
    let clear = true
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2
      const tx = kl.cx + Math.cos(a) * kl.rx
      const tz = kl.cz + Math.sin(a) * kl.rz
      if (isInBQExclusion(tx, tz) || !checker.clearOfRoads(tx, tz, 1.8, true) || !checker.clearOfBuildings(tx, tz, 1.2) || !checker.clearOfFountains(tx, tz)) {
        clear = false
        break
      }
    }
    if (!clear) continue
    for (let k = 0; k < kl.count; k++) {
      peds.push({
        kind: 'kid',
        x0: kl.cx,
        z0: kl.cz,
        dx: 0,
        dz: 0,
        len: 1,
        dist: 0,
        dir: k % 2 === 0 ? 1 : -1,
        speed: 0.62 + k * 0.08,
        phase: li * 2.1 + k * 2.05,
        baseY: 0.08,
        scale: 0.66,
        loopRx: kl.rx,
        loopRz: kl.rz,
        figure8: kl.figure8
      })
    }
  }

  if (peds.length === 0) {
    return { group, update: () => {} }
  }

  const clothMat = new THREE.MeshStandardMaterial({
    map: getPs1SidewalkTexture(),
    roughness: 0.9
  })
  const skinMat = new THREE.MeshStandardMaterial({ roughness: 0.78 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x221b17, roughness: 0.92 })
  const apronMat = new THREE.MeshStandardMaterial({ color: 0xf4eee4, roughness: 0.92 })

  const torsoGeo = new THREE.BoxGeometry(0.32, 0.48, 0.2)
  const headGeo = new THREE.BoxGeometry(0.24, 0.24, 0.24)
  const hairGeo = new THREE.BoxGeometry(0.26, 0.1, 0.26)
  const apronGeo = new THREE.BoxGeometry(0.30, 0.56, 0.05)
  const legGeo = new THREE.BoxGeometry(0.12, 0.62, 0.13)
  legGeo.translate(0, -0.31, 0)
  const armGeo = new THREE.BoxGeometry(0.09, 0.42, 0.1)
  armGeo.translate(0, -0.21, 0)

  const shirtPalette = [0xd64e3e, 0x2a66a8, 0xeee9df, 0x3b8456, 0xe8ad2c, 0x7b47b8, 0x363b42, 0xd87b94]
  const kidPalette = [0xff5c5c, 0x24b6d4, 0xffd233, 0x52c44d, 0xf24da6, 0x4580ff]
  const pantsPalette = [0x243248, 0x2d2d30, 0x5c4a3c, 0x3e4c5e]
  const skinPalette = [0xd49c74, 0xc2865e, 0xdfb08c, 0xa86f4c]
  const tmpCol = new THREE.Color()

  // Split static (vendors + seated bench locals) from dynamic (walkers + kids)
  // so static pose matrices upload ONCE at startup instead of every frame.
  const staticPeds = peds.filter((p) => p.kind === 'vendor' || p.kind === 'seated')
  const dynamicPeds = peds.filter((p) => p.kind === 'walker' || p.kind === 'kid')

  const makePedBatch = (list: typeof peds) => {
    const n = list.length
    const hasApron = list.filter((p) => p.kind === 'vendor').length
    const torsoInst = new THREE.InstancedMesh(torsoGeo, clothMat, n)
    const headInst = new THREE.InstancedMesh(headGeo, skinMat, n)
    const hairInst = new THREE.InstancedMesh(hairGeo, hairMat, n)
    const leftLegInst = new THREE.InstancedMesh(legGeo, clothMat, n)
    const rightLegInst = new THREE.InstancedMesh(legGeo, clothMat, n)
    const leftArmInst = new THREE.InstancedMesh(armGeo, clothMat, n)
    const rightArmInst = new THREE.InstancedMesh(armGeo, clothMat, n)
    const apronInst = hasApron > 0 ? new THREE.InstancedMesh(apronGeo, apronMat, hasApron) : null

    for (let i = 0; i < n; i++) {
      const pal = list[i].kind === 'kid' ? kidPalette : shirtPalette
      tmpCol.setHex(pal[i % pal.length])
      torsoInst.setColorAt(i, tmpCol)
      leftArmInst.setColorAt(i, tmpCol)
      rightArmInst.setColorAt(i, tmpCol)

      tmpCol.setHex(pantsPalette[i % pantsPalette.length])
      leftLegInst.setColorAt(i, tmpCol)
      rightLegInst.setColorAt(i, tmpCol)

      tmpCol.setHex(skinPalette[i % skinPalette.length])
      headInst.setColorAt(i, tmpCol)
    }
    for (const inst of [torsoInst, headInst, leftLegInst, rightLegInst, leftArmInst, rightArmInst]) {
      if (inst.instanceColor) inst.instanceColor.needsUpdate = true
    }
    group.add(torsoInst, headInst, hairInst, leftLegInst, rightLegInst, leftArmInst, rightArmInst)
    if (apronInst) group.add(apronInst)
    return { list, torsoInst, headInst, hairInst, leftLegInst, rightLegInst, leftArmInst, rightArmInst, apronInst }
  }

  const staticBatch = staticPeds.length > 0 ? makePedBatch(staticPeds) : null
  const dynamicBatch = dynamicPeds.length > 0 ? makePedBatch(dynamicPeds) : null

  // Reusable math temporaries to avoid per-frame allocations
  const mat = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const headQuat = new THREE.Quaternion()
  const partQuat = new THREE.Quaternion()
  const scale = new THREE.Vector3(1, 1, 1)
  const yAxis = new THREE.Vector3(0, 1, 0)
  const xAxis = new THREE.Vector3(1, 0, 0)

  const writeBatch = (batch: NonNullable<typeof staticBatch>, dt: number, timeSec: number) => {
    const list = batch.list
    let apronIdx = 0
    for (let i = 0; i < list.length; i++) {
      const p = list[i]
      const s = p.scale
      scale.set(s, s, s)

      let px = p.x0
      let pz = p.z0
      let yaw = p.fixedYaw ?? 0
      let bob = 0
      let legSwing = 0
      let armSwing = 0
      let headYaw = 0
      let seatedDrop = 0

      if (p.kind === 'walker') {
        p.dist += p.dir * p.speed * dt
        if (p.dist > p.len) { p.dist = p.len; p.dir = -1 }
        else if (p.dist < 0) { p.dist = 0; p.dir = 1 }
        px = p.x0 + p.dx * p.dist
        pz = p.z0 + p.dz * p.dist
        yaw = Math.atan2(p.dx * p.dir, p.dz * p.dir)
        bob = Math.abs(Math.sin(timeSec * 6.2 + p.phase)) * 0.03 * s
        legSwing = Math.sin(timeSec * 6.2 + p.phase) * 0.42
        armSwing = -legSwing * 0.65
      } else if (p.kind === 'kid') {
        const rx = p.loopRx ?? 4.5
        const rz = p.loopRz ?? 3.5
        const ang = (timeSec * p.speed * p.dir) + p.phase
        if (p.figure8) {
          px = p.x0 + Math.sin(ang) * rx
          pz = p.z0 + Math.sin(ang * 2) * (rz * 0.58)
          const vx = Math.cos(ang) * rx * p.dir
          const vz = Math.cos(ang * 2) * 2 * (rz * 0.58) * p.dir
          yaw = Math.atan2(vx, vz)
        } else {
          px = p.x0 + Math.cos(ang) * rx
          pz = p.z0 + Math.sin(ang) * rz
          const vx = -Math.sin(ang) * rx * p.dir
          const vz = Math.cos(ang) * rz * p.dir
          yaw = Math.atan2(vx, vz)
        }
        bob = Math.abs(Math.sin(timeSec * 12.2 + p.phase)) * 0.08 * s
        legSwing = Math.sin(timeSec * 12.2 + p.phase) * 0.85
        armSwing = -legSwing * 0.9
      } else if (p.kind === 'vendor') {
        yaw = p.fixedYaw ?? 0
        headYaw = Math.sin(p.phase) * 0.12
        armSwing = -0.14
      } else {
        seatedDrop = -0.34
        headYaw = Math.sin(p.phase) * 0.10
        legSwing = -1.12
        armSwing = -0.32
      }

      const cosY = Math.cos(yaw)
      const sinY = Math.sin(yaw)
      const baseY = p.baseY + sampleY(px, pz) + bob + seatedDrop

      quat.setFromAxisAngle(yAxis, yaw)
      headQuat.setFromAxisAngle(yAxis, yaw + headYaw)

      pos.set(px, baseY + 1.06 * s, pz)
      mat.compose(pos, quat, scale)
      batch.torsoInst.setMatrixAt(i, mat)

      pos.set(px, baseY + 1.46 * s, pz)
      mat.compose(pos, headQuat, scale)
      batch.headInst.setMatrixAt(i, mat)
      pos.set(px, baseY + 1.56 * s, pz)
      mat.compose(pos, headQuat, scale)
      batch.hairInst.setMatrixAt(i, mat)

      if (p.kind === 'vendor' && batch.apronInst) {
        pos.set(px + 0.115 * sinY, baseY + 0.90 * s, pz + 0.115 * cosY)
        mat.compose(pos, quat, scale)
        batch.apronInst.setMatrixAt(apronIdx++, mat)
      }

      const leftLegAng = legSwing
      const rightLegAng = p.kind === 'seated' ? legSwing : -legSwing
      partQuat.setFromAxisAngle(xAxis, leftLegAng).premultiply(quat)
      pos.set(px - 0.085 * s * cosY, baseY + 0.82 * s, pz + 0.085 * s * sinY)
      mat.compose(pos, partQuat, scale)
      batch.leftLegInst.setMatrixAt(i, mat)

      partQuat.setFromAxisAngle(xAxis, rightLegAng).premultiply(quat)
      pos.set(px + 0.085 * s * cosY, baseY + 0.82 * s, pz - 0.085 * s * sinY)
      mat.compose(pos, partQuat, scale)
      batch.rightLegInst.setMatrixAt(i, mat)

      const leftArmAng = armSwing
      const rightArmAng = p.kind === 'seated' ? armSwing : -armSwing
      partQuat.setFromAxisAngle(xAxis, leftArmAng).premultiply(quat)
      pos.set(px - 0.21 * s * cosY, baseY + 1.24 * s, pz + 0.21 * s * sinY)
      mat.compose(pos, partQuat, scale)
      batch.leftArmInst.setMatrixAt(i, mat)

      partQuat.setFromAxisAngle(xAxis, rightArmAng).premultiply(quat)
      pos.set(px + 0.21 * s * cosY, baseY + 1.24 * s, pz - 0.21 * s * sinY)
      mat.compose(pos, partQuat, scale)
      batch.rightArmInst.setMatrixAt(i, mat)
    }

    batch.torsoInst.instanceMatrix.needsUpdate = true
    batch.headInst.instanceMatrix.needsUpdate = true
    batch.hairInst.instanceMatrix.needsUpdate = true
    batch.leftLegInst.instanceMatrix.needsUpdate = true
    batch.rightLegInst.instanceMatrix.needsUpdate = true
    batch.leftArmInst.instanceMatrix.needsUpdate = true
    batch.rightArmInst.instanceMatrix.needsUpdate = true
    if (batch.apronInst) batch.apronInst.instanceMatrix.needsUpdate = true
  }

  // Upload static vendors/seated once; animate only dynamic walkers/kids per frame
  if (staticBatch) writeBatch(staticBatch, 0, 0)
  if (dynamicBatch) writeBatch(dynamicBatch, 0, 0)

  const updateDynamic = (dt: number, timeSec: number) => {
    if (dynamicBatch) writeBatch(dynamicBatch, dt, timeSec)
  }

  return { group, update: updateDynamic }
}

/**
 * Builds "Calles con vida" for Querétaro en 3D matching the PS1 soft-nostalgia aesthetic:
 * - CFE/Telmex concrete utility poles + sagging catenary cables
 * - Street stalls (puestos callejeros) with striped tarps, hand-painted banners & night bulbs
 * - Overhead papel picado & festoon string lights over Centro pedestrian andadores (y >= 5.2m)
 * - Additional instanced pedestrians strolling on verified plazas & walkways
 */
export function buildStreetLife(
  data: CityData,
  sampleY: (x: number, z: number) => number = () => 0
): StreetLifeWorld {
  const group = new THREE.Group()
  group.name = 'street-life-world'

  const checker = new CitySpatialChecker(data)

  const polesGroup = buildUtilityPolesAndCables(data, checker, sampleY)
  group.add(polesGroup)

  const stalls = buildStreetStalls(data, checker, sampleY)
  group.add(stalls.group)

  const benchSet = buildColonialBenches(data, checker, stalls.accepted, sampleY)
  group.add(benchSet.group)

  const overhead = buildPapelPicadoAndFestoons(data, checker, sampleY)
  group.add(overhead.group)

  const walkers = buildInstancedPedestrians(data, checker, stalls.accepted, benchSet.benches, sampleY)
  group.add(walkers.group)

  let lastMode: TimeOfDay | null = null
  const update: StreetLifeWorld['update'] = (dt, timeSec, timeOfDay) => {
    walkers.update(dt, timeSec)

    const isDay = timeOfDay === 'day'
    const isGolden = timeOfDay === 'golden'
    const isSunset = timeOfDay === 'sunset'
    const pulse = 0.94 + Math.sin(timeSec * 2.4) * 0.06

    // Golden hour, sunset & night warm lighting reactivity
    if (isDay) {
      if (lastMode !== 'day') {
        stalls.bulbMat.emissiveIntensity = 0.14
        stalls.bannerMat.emissiveIntensity = 0.0
        stalls.canopyMat.emissiveIntensity = 0.0
        if (stalls.glowMesh) stalls.glowMesh.visible = false
        overhead.festoonBulbMat.emissiveIntensity = 0.16
      }
    } else if (isGolden) {
      stalls.bulbMat.emissiveIntensity = 0.95 * pulse
      stalls.bannerMat.emissiveIntensity = 0.18
      stalls.canopyMat.emissiveIntensity = 0.12
      if (stalls.glowMesh) stalls.glowMesh.visible = true
      stalls.glowMat.opacity = 0.14
      overhead.festoonBulbMat.emissiveIntensity = 1.05 * pulse
    } else if (isSunset) {
      stalls.bulbMat.emissiveIntensity = 1.65 * pulse
      stalls.bannerMat.emissiveIntensity = 0.34
      stalls.canopyMat.emissiveIntensity = 0.24
      if (stalls.glowMesh) stalls.glowMesh.visible = true
      stalls.glowMat.opacity = 0.24
      overhead.festoonBulbMat.emissiveIntensity = 1.9 * pulse
    } else {
      stalls.bulbMat.emissiveIntensity = 2.85 * pulse
      stalls.bannerMat.emissiveIntensity = 0.58
      stalls.canopyMat.emissiveIntensity = 0.42
      if (stalls.glowMesh) stalls.glowMesh.visible = true
      stalls.glowMat.opacity = 0.44
      overhead.festoonBulbMat.emissiveIntensity = 3.15 * pulse
    }
    lastMode = timeOfDay

    // Very subtle breeze sway on papel picado banners
    if (overhead.papelMesh) {
      overhead.papelMesh.position.y = Math.sin(timeSec * 1.15) * 0.025
    }
  }

  // Initialize default lighting state cleanly
  update(0, 0, 'sunset')

  return { group, update }
}

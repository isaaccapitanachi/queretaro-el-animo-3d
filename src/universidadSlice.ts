import * as THREE from 'three'
import type { TimeOfDay, Vec2 } from './types'
import {
  cloneDualTexture,
  registerDualTexture,
  type PbrMaterialLibrary
} from './pbrTextures'
import { loadPbrGlb } from './glbLoader'

export interface UniversidadBridge {
  id: string
  name: string
  kind: 'vehicular' | 'pedestrian'
  width: number
  sidewalkW: number
  pts: Vec2[]
}

export interface UniversidadTree {
  x: number
  z: number
  species: 'willow' | 'laurel' | 'jacaranda'
  scale: number
  yaw: number
  source: string
  bank: 'north' | 'south'
}

export interface UniversidadSliceData {
  id: string
  label: string
  bounds: { xMin: number; xMax: number }
  zScaleFromOsm: number
  defaultView: { x: number; z: number; yaw: number }
  crossSection: {
    roadHalfW: number
    curbW: number
    planterW: number
    planterH: number
    cyclewayW: number
    waterHalfW: number
    trenchTopHalfW: number
    trenchFloorY: number
    waterSurfaceY: number
  }
  riverPts: Vec2[]
  riverPtsExtended: Vec2[]
  trenchPoly: Vec2[]
  skipTreePoly: Vec2[]
  northRoad: Vec2[]
  southRoad: Vec2[]
  bridges: UniversidadBridge[]
  cycleways: { side: 'north' | 'south'; width: number; pts: Vec2[] }[]
  planterCurbs: { side: 'north' | 'south'; width: number; height: number; pts: Vec2[] }[]
  parapets: { side: 'north' | 'south'; pts: Vec2[] }[]
  parkPolys: { side: 'north' | 'south'; pts: Vec2[] }[]
  footways: { source: string; side: string; width: number; pts: Vec2[] }[]
  trees: UniversidadTree[]
  lamps: { x: number; z: number; yaw: number; bank: 'north' | 'south' }[]
  benches: { x: number; z: number; yaw: number; bank: 'north' | 'south' }[]
  bollards: { x: number; z: number; bridge: string }[]
  grassTufts: [number, number, number, number][] // [x, z, scale, yaw]
}

export interface UniversidadSliceHelpers {
  trenchPoly: Vec2[]
  skipTreePoly: Vec2[]
  shouldSkipLegacyTree: (x: number, z: number) => boolean
  isInsideTrench: (x: number, z: number) => boolean
  cutoutGroundGeometry: (
    geo: THREE.BufferGeometry,
    sampleY: (x: number, z: number) => number,
    groundSinkM?: number
  ) => void
}

export interface UniversidadSliceWorld {
  group: THREE.Group
  ready: Promise<void>
  update: (timeSec: number, timeOfDay: TimeOfDay) => void
}

function pointInPoly2D(px: number, pz: number, poly: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0]
    const zi = poly[i][1]
    const xj = poly[j][0]
    const zj = poly[j][1]
    const intersect = zi > pz !== zj > pz && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi
    if (intersect) inside = !inside
  }
  return inside
}

function polyBounds(poly: Vec2[]): { minX: number; maxX: number; minZ: number; maxZ: number } {
  let minX = Infinity
  let maxX = -Infinity
  let minZ = Infinity
  let maxZ = -Infinity
  for (const [x, z] of poly) {
    if (x < minX) minX = x
    if (x > maxX) maxX = x
    if (z < minZ) minZ = z
    if (z > maxZ) maxZ = z
  }
  return { minX, maxX, minZ, maxZ }
}

/** Ensures a 2D polyline runs with unit south-ish (+Z) normals computed consistently. */
function polylineNormals(pts: Vec2[]): Vec2[] {
  const norms: Vec2[] = []
  for (let i = 0; i < pts.length; i++) {
    const p0 = pts[Math.max(0, i - 1)]
    const p1 = pts[Math.min(pts.length - 1, i + 1)]
    const dx = p1[0] - p0[0]
    const dz = p1[1] - p0[1]
    const len = Math.hypot(dx, dz) || 1
    norms.push([-dz / len, dx / len])
  }
  return norms
}

function polylineCumLen(pts: Vec2[]): number[] {
  const cum = [0]
  for (let i = 1; i < pts.length; i++) {
    cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]))
  }
  return cum
}

function samplePolylineAt(pts: Vec2[], cum: number[], dist: number): { x: number; z: number; tx: number; tz: number } {
  const total = cum[cum.length - 1]
  const d = Math.max(0, Math.min(total, dist))
  let i = 0
  while (i < cum.length - 2 && cum[i + 1] < d) i++
  const seg = cum[i + 1] - cum[i]
  const t = seg > 1e-5 ? (d - cum[i]) / seg : 0
  const dx = pts[i + 1][0] - pts[i][0]
  const dz = pts[i + 1][1] - pts[i][1]
  const L = Math.hypot(dx, dz) || 1
  return {
    x: pts[i][0] + dx * t,
    z: pts[i][1] + dz * t,
    tx: dx / L,
    tz: dz / L
  }
}

/**
 * Watertight ground-mesh cutout helper used by src/city.ts.
 * Replaces only the triangles overlapping the river trench bbox with an exact earcut patch
 * whose outer ring matches the kept triangles vertex-for-vertex (zero cracks / T-junctions)
 * and whose inner hole follows `trenchPoly`.
 */
function cutoutPolygonFromGroundGeometry(
  geo: THREE.BufferGeometry,
  trenchPoly: Vec2[],
  sampleY: (x: number, z: number) => number,
  groundSinkM = 0.22
): void {
  const posAttr = geo.getAttribute('position') as THREE.BufferAttribute | undefined
  const uvAttr = geo.getAttribute('uv') as THREE.BufferAttribute | undefined
  if (!posAttr || !uvAttr || trenchPoly.length < 3) return

  const tb = polyBounds(trenchPoly)
  const pad = 1.5
  const bMinX = tb.minX - pad
  const bMaxX = tb.maxX + pad
  const bMinZ = tb.minZ - pad
  const bMaxZ = tb.maxZ + pad

  const keptPos: number[] = []
  const keptUv: number[] = []

  // Track directed edges (a -> b) of removed triangles to reconstruct the exact outer rim loop
  const quant = (x: number, z: number) => `${Math.round(x * 100)}_${Math.round(z * 100)}`
  const edgeMap = new Map<string, { ax: number; ay: number; az: number; bx: number; by: number; bz: number; count: number }>()
  const addEdge = (ax: number, ay: number, az: number, bx: number, by: number, bz: number) => {
    const ka = quant(ax, az)
    const kb = quant(bx, bz)
    const rev = `${kb}|${ka}`
    const existingRev = edgeMap.get(rev)
    if (existingRev) {
      edgeMap.delete(rev)
      return
    }
    const fwd = `${ka}|${kb}`
    edgeMap.set(fwd, { ax, ay, az, bx, by, bz, count: 1 })
  }

  let removedCount = 0
  const triCount = Math.floor(posAttr.count / 3)
  for (let t = 0; t < triCount; t++) {
    const i0 = t * 3
    const x0 = posAttr.getX(i0), y0 = posAttr.getY(i0), z0 = posAttr.getZ(i0)
    const x1 = posAttr.getX(i0 + 1), y1 = posAttr.getY(i0 + 1), z1 = posAttr.getZ(i0 + 1)
    const x2 = posAttr.getX(i0 + 2), y2 = posAttr.getY(i0 + 2), z2 = posAttr.getZ(i0 + 2)
    const tMinX = Math.min(x0, x1, x2)
    const tMaxX = Math.max(x0, x1, x2)
    const tMinZ = Math.min(z0, z1, z2)
    const tMaxZ = Math.max(z0, z1, z2)
    const hitsBox = !(tMaxX < bMinX || tMinX > bMaxX || tMaxZ < bMinZ || tMinZ > bMaxZ)
    // Only cut interior DEM grid triangles (avoid touching huge outer horizon skirts)
    const isInterior = tMaxX - tMinX < 60 && tMaxZ - tMinZ < 60
    if (hitsBox && isInterior) {
      removedCount++
      addEdge(x0, y0, z0, x1, y1, z1)
      addEdge(x1, y1, z1, x2, y2, z2)
      addEdge(x2, y2, z2, x0, y0, z0)
    } else {
      for (let k = 0; k < 3; k++) {
        keptPos.push(posAttr.getX(i0 + k), posAttr.getY(i0 + k), posAttr.getZ(i0 + k))
        keptUv.push(uvAttr.getX(i0 + k), uvAttr.getY(i0 + k))
      }
    }
  }

  if (removedCount === 0 || edgeMap.size < 3) return

  // Build adjacency for perimeter edges and walk into closed loop(s)
  const outByStart = new Map<string, { ax: number; ay: number; az: number; bx: number; by: number; bz: number }[]>()
  for (const e of edgeMap.values()) {
    const ka = quant(e.ax, e.az)
    let list = outByStart.get(ka)
    if (!list) {
      list = []
      outByStart.set(ka, list)
    }
    list.push(e)
  }

  const startKey = outByStart.keys().next().value as string | undefined
  if (!startKey) return
  const outerVerts: { x: number; y: number; z: number }[] = []
  const origYMap = new Map<string, number>()
  let curKey = startKey
  const used = new Set<object>()
  for (let step = 0; step < edgeMap.size + 4; step++) {
    const list = outByStart.get(curKey)
    if (!list) break
    const nextEdge = list.find((e) => !used.has(e))
    if (!nextEdge) break
    used.add(nextEdge)
    outerVerts.push({ x: nextEdge.ax, y: nextEdge.ay, z: nextEdge.az })
    origYMap.set(quant(nextEdge.ax, nextEdge.az), nextEdge.ay)
    curKey = quant(nextEdge.bx, nextEdge.bz)
    if (curKey === startKey) break
  }

  if (outerVerts.length < 3) return

  // ShapeGeometry works in XY where shape.Y = -worldZ
  const outerPts2D = outerVerts.map((v) => new THREE.Vector2(v.x, -v.z))
  if (THREE.ShapeUtils.isClockWise(outerPts2D)) outerPts2D.reverse()

  const holePts2D = trenchPoly.map(([x, z]) => new THREE.Vector2(x, -z))
  if (!THREE.ShapeUtils.isClockWise(holePts2D)) holePts2D.reverse()

  const shape = new THREE.Shape(outerPts2D)
  const hole = new THREE.Path(holePts2D)
  shape.holes.push(hole)

  const patchGeo = new THREE.ShapeGeometry(shape)
  patchGeo.rotateX(-Math.PI / 2)
  const pPos = patchGeo.getAttribute('position') as THREE.BufferAttribute
  const pIdx = patchGeo.index
  const S = 3800

  const emitTri = (a: number, b: number, c: number) => {
    const pts = [a, b, c].map((idx) => {
      const x = pPos.getX(idx)
      const z = pPos.getZ(idx)
      const key = quant(x, z)
      const y = origYMap.has(key) ? origYMap.get(key)! : sampleY(x, z) - groundSinkM
      return { x, y, z }
    })
    // Ensure +Y upward winding
    const e1x = pts[1].x - pts[0].x, e1z = pts[1].z - pts[0].z
    const e2x = pts[2].x - pts[0].x, e2z = pts[2].z - pts[0].z
    const ny = e1z * e2x - e1x * e2z
    if (ny < 0) {
      const tmp = pts[1]
      pts[1] = pts[2]
      pts[2] = tmp
    }
    for (const p of pts) {
      keptPos.push(p.x, p.y, p.z)
      keptUv.push((p.x + S) / (2 * S), (p.z + S) / (2 * S))
    }
  }

  if (pIdx) {
    for (let i = 0; i < pIdx.count; i += 3) {
      emitTri(pIdx.getX(i), pIdx.getX(i + 1), pIdx.getX(i + 2))
    }
  } else {
    for (let i = 0; i < pPos.count; i += 3) {
      emitTri(i, i + 1, i + 2)
    }
  }
  patchGeo.dispose()

  geo.setAttribute('position', new THREE.Float32BufferAttribute(keptPos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(keptUv, 2))
  geo.deleteAttribute('normal')
  geo.computeVertexNormals()
}

export function createUniversidadSliceHelpers(sliceData: UniversidadSliceData): UniversidadSliceHelpers {
  const trenchB = polyBounds(sliceData.trenchPoly)
  const skipB = polyBounds(sliceData.skipTreePoly)

  const isInsideTrench = (x: number, z: number) => {
    if (x < trenchB.minX || x > trenchB.maxX || z < trenchB.minZ || z > trenchB.maxZ) return false
    return pointInPoly2D(x, z, sliceData.trenchPoly)
  }

  const shouldSkipLegacyTree = (x: number, z: number) => {
    if (x < skipB.minX || x > skipB.maxX || z < skipB.minZ || z > skipB.maxZ) return false
    return pointInPoly2D(x, z, sliceData.skipTreePoly)
  }

  return {
    trenchPoly: sliceData.trenchPoly,
    skipTreePoly: sliceData.skipTreePoly,
    shouldSkipLegacyTree,
    isInsideTrench,
    cutoutGroundGeometry: (geo, sampleY, groundSinkM = 0.22) =>
      cutoutPolygonFromGroundGeometry(geo, sliceData.trenchPoly, sampleY, groundSinkM)
  }
}

// ---------------------------------------------------------------------------
// Procedural HD-first → PS1-derived CanvasTextures (registered with registerDualTexture)
// ---------------------------------------------------------------------------

function createCyclewayAlbedoTexture(): THREE.CanvasTexture {
  const w = 256
  const h = 512
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!

  // Weathered Mexican riverside green painted asphalt (richer emerald-sage reading cleanly at all distances)
  ctx.fillStyle = '#337a4f'
  ctx.fillRect(0, 0, w, h)

  let seed = 7731
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Subtle aggregate & weathered tire wear streaks
  for (let x = 0; x < w; x += 2) {
    const u = x / w
    const tire1 = Math.exp(-Math.pow((u - 0.30) / 0.14, 2))
    const tire2 = Math.exp(-Math.pow((u - 0.70) / 0.14, 2))
    const wear = (tire1 + tire2) * 14
    const r = Math.round(51 + wear * 0.8 + (rand() - 0.5) * 6)
    const g = Math.round(122 + wear * 0.4 + (rand() - 0.5) * 8)
    const b = Math.round(79 + wear * 0.6 + (rand() - 0.5) * 6)
    ctx.fillStyle = `rgb(${r},${g},${b})`
    ctx.fillRect(x, 0, 2, h)
  }
  for (let i = 0; i < 3600; i++) {
    const px = Math.floor(rand() * w)
    const py = Math.floor(rand() * h)
    const light = rand() > 0.5
    ctx.fillStyle = light ? 'rgba(130,175,135,0.16)' : 'rgba(26,56,38,0.18)'
    ctx.fillRect(px, py, 2, 2)
  }

  // Crisp white painted edge stripes
  ctx.fillStyle = 'rgba(244,242,235,0.92)'
  ctx.fillRect(10, 0, 10, h)
  ctx.fillRect(w - 20, 0, 10, h)

  // Center dashed white stripe
  ctx.fillStyle = 'rgba(242,240,232,0.86)'
  ctx.fillRect(w / 2 - 4, 24, 8, 92)
  ctx.fillRect(w / 2 - 4, 280, 8, 92)

  // Painted white bicycle pictogram (centered cleanly once per 12 m tile)
  const drawBike = (cx: number, cy: number, flip: boolean) => {
    ctx.save()
    ctx.translate(cx, cy)
    if (flip) ctx.scale(1, -1)
    ctx.strokeStyle = 'rgba(245,244,238,0.88)'
    ctx.fillStyle = 'rgba(245,244,238,0.88)'
    ctx.lineWidth = 5
    // Wheels (top-down elongated road stencil)
    ctx.beginPath()
    ctx.arc(0, -34, 15, 0, Math.PI * 2)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(0, 34, 15, 0, Math.PI * 2)
    ctx.stroke()
    // Frame spine + handlebar
    ctx.beginPath()
    ctx.moveTo(0, -34)
    ctx.lineTo(0, 34)
    ctx.stroke()
    ctx.beginPath()
    ctx.moveTo(-18, -14)
    ctx.lineTo(18, -14)
    ctx.stroke()
    // Arrow ahead
    ctx.beginPath()
    ctx.moveTo(0, -78)
    ctx.lineTo(-14, -56)
    ctx.lineTo(14, -56)
    ctx.closePath()
    ctx.fill()
    ctx.restore()
  }
  drawBike(w * 0.28, 195, false)
  drawBike(w * 0.72, 420, true)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.RepeatWrapping
  return registerDualTexture(tex)
}

function createRoadAlbedoTexture(): THREE.CanvasTexture {
  const w = 512
  const h = 512
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!

  ctx.fillStyle = '#3f4247'
  ctx.fillRect(0, 0, w, h)

  let seed = 91827
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  // Authentic two-lane tire wear polished dark tracks
  for (let x = 0; x < w; x += 2) {
    const u = x / w
    const laneWear =
      Math.exp(-Math.pow((u - 0.18) / 0.08, 2)) +
      Math.exp(-Math.pow((u - 0.34) / 0.08, 2)) +
      Math.exp(-Math.pow((u - 0.66) / 0.08, 2)) +
      Math.exp(-Math.pow((u - 0.82) / 0.08, 2))
    const v = Math.round(64 - laneWear * 11 + (rand() - 0.5) * 6)
    ctx.fillStyle = `rgb(${v},${v + 2},${v + 5})`
    ctx.fillRect(x, 0, 2, h)
  }
  for (let i = 0; i < 6500; i++) {
    const px = Math.floor(rand() * w)
    const py = Math.floor(rand() * h)
    ctx.fillStyle = rand() > 0.45 ? 'rgba(110,114,120,0.12)' : 'rgba(20,22,26,0.15)'
    ctx.fillRect(px, py, 2, 2)
  }
  // Subtle edge shoulder dust
  ctx.fillStyle = 'rgba(165,152,132,0.18)'
  ctx.fillRect(0, 0, 22, h)
  ctx.fillRect(w - 22, 0, 22, h)

  // Center lane divider (crisp worn white dashed line for 2 one-way lanes)
  ctx.fillStyle = 'rgba(238,234,224,0.88)'
  ctx.fillRect(w / 2 - 6, 30, 12, 165)
  ctx.fillRect(w / 2 - 6, 285, 12, 165)

  // Outer lane border lines (subtle worn white)
  ctx.fillStyle = 'rgba(235,230,218,0.68)'
  ctx.fillRect(18, 0, 8, h)
  ctx.fillRect(w - 26, 0, 8, h)

  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.RepeatWrapping
  return registerDualTexture(tex)
}

function createCrosswalkTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 128
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, 256, 128)
  ctx.fillStyle = 'rgba(242,238,228,0.88)'
  for (let x = 14; x < 244; x += 36) {
    ctx.fillRect(x, 12, 20, 104)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.ClampToEdgeWrapping
  tex.wrapT = THREE.ClampToEdgeWrapping
  return registerDualTexture(tex)
}

function createGrassLawnTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#536e3b'
  ctx.fillRect(0, 0, 256, 256)
  let seed = 4421
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let i = 0; i < 4200; i++) {
    const x = rand() * 256
    const y = rand() * 256
    const r = 1 + rand() * 4
    const pick = rand()
    ctx.fillStyle = pick < 0.35 ? 'rgba(64,88,42,0.28)' : pick < 0.72 ? 'rgba(104,126,64,0.26)' : 'rgba(128,116,74,0.20)'
    ctx.fillRect(x, y, r, r)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  return registerDualTexture(tex)
}

// ---------------------------------------------------------------------------
// Low-level extruded ribbon & wall geometry builders following DEM sampleY
// ---------------------------------------------------------------------------

/** Builds a flat or tilted surface ribbon along a polyline with U across width and V along length. */
function buildPolylineRibbonGeometry(
  pts: Vec2[],
  leftOff: number,
  rightOff: number,
  leftYOff: number,
  rightYOff: number,
  sampleY: (x: number, z: number) => number,
  vScale: number,
  u0 = 0,
  u1 = 1
): THREE.BufferGeometry {
  const norms = polylineNormals(pts)
  const cum = polylineCumLen(pts)
  const pos: number[] = []
  const uv: number[] = []

  const vAt = (i: number) => {
    const [x, z] = pts[i]
    const [nx, nz] = norms[i]
    const lx = x + nx * leftOff
    const lz = z + nz * leftOff
    const rx = x + nx * rightOff
    const rz = z + nz * rightOff
    const cy = sampleY(x, z)
    return {
      lx,
      ly: cy + leftYOff,
      lz,
      rx,
      ry: cy + rightYOff,
      rz,
      v: cum[i] / vScale
    }
  }

  for (let i = 0; i < pts.length - 1; i++) {
    const a = vAt(i)
    const b = vAt(i + 1)
    // Winding gives +Y upward normal when rightOff > leftOff (south normal):
    // (a.r - a.l) x (b.r - a.l) = (+n) x (+t + n) = +(n x t) = +Y
    pos.push(
      a.lx, a.ly, a.lz,
      a.rx, a.ry, a.rz,
      b.rx, b.ry, b.rz,
      a.lx, a.ly, a.lz,
      b.rx, b.ry, b.rz,
      b.lx, b.ly, b.lz
    )
    uv.push(
      u0, a.v,
      u1, a.v,
      u1, b.v,
      u0, a.v,
      u1, b.v,
      u0, b.v
    )
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

/** Builds a solid closed curb/wall box extruded along a polyline following local `sampleY`. */
function buildPolylineBoxGeometry(
  pts: Vec2[],
  halfW: number,
  yBot: number,
  yTop: number,
  sampleY: (x: number, z: number) => number,
  vScale: number,
  uScale = 1
): THREE.BufferGeometry {
  const norms = polylineNormals(pts)
  const cum = polylineCumLen(pts)
  const pos: number[] = []
  const uv: number[] = []

  const pushQuad = (
    ax: number, ay: number, az: number, au: number, av: number,
    bx: number, by: number, bz: number, bu: number, bv: number,
    cx: number, cy: number, cz: number, cu: number, cv: number,
    dx: number, dy: number, dz: number, du: number, dv: number
  ) => {
    pos.push(
      ax, ay, az, bx, by, bz, cx, cy, cz,
      ax, ay, az, cx, cy, cz, dx, dy, dz
    )
    uv.push(au, av, bu, bv, cu, cv, au, av, cu, cv, du, dv)
  }

  const ring = (i: number) => {
    const [x, z] = pts[i]
    const [nx, nz] = norms[i]
    const gy = sampleY(x, z)
    return {
      lx: x - nx * halfW,
      lz: z - nz * halfW,
      rx: x + nx * halfW,
      rz: z + nz * halfW,
      yb: gy + yBot,
      yt: gy + yTop,
      v: cum[i] / vScale
    }
  }

  const hNorm = Math.max(0.1, (yTop - yBot) / uScale)
  const wNorm = Math.max(0.1, (halfW * 2) / uScale)

  for (let i = 0; i < pts.length - 1; i++) {
    const a = ring(i)
    const b = ring(i + 1)
    // Top face (+Y outward)
    pushQuad(a.lx, a.yt, a.lz, 0, a.v, a.rx, a.yt, a.rz, wNorm, a.v, b.rx, b.yt, b.rz, wNorm, b.v, b.lx, b.yt, b.lz, 0, b.v)
    // Left side wall (-normal outward)
    pushQuad(b.lx, b.yb, b.lz, 0, b.v, a.lx, a.yb, a.lz, 0, a.v, a.lx, a.yt, a.lz, hNorm, a.v, b.lx, b.yt, b.lz, hNorm, b.v)
    // Right side wall (+normal outward)
    pushQuad(a.rx, a.yb, a.rz, 0, a.v, b.rx, b.yb, b.rz, 0, b.v, b.rx, b.yt, b.rz, hNorm, b.v, a.rx, a.yt, a.rz, hNorm, a.v)
  }
  // End caps (-tangent outward at start, +tangent outward at end)
  const s = ring(0)
  pushQuad(s.lx, s.yb, s.lz, 0, 0, s.rx, s.yb, s.rz, wNorm, 0, s.rx, s.yt, s.rz, wNorm, hNorm, s.lx, s.yt, s.lz, 0, hNorm)
  const e = ring(pts.length - 1)
  pushQuad(e.rx, e.yb, e.rz, 0, 0, e.lx, e.yb, e.lz, wNorm, 0, e.lx, e.yt, e.lz, wNorm, hNorm, e.rx, e.yt, e.rz, 0, hNorm)

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

/** Ensures polygon vertices sit cleanly at `sampleY + yOff` with upward (+Y) normals. */
function buildParkPolygonMesh(
  poly: Vec2[],
  yOff: number,
  sampleY: (x: number, z: number) => number,
  mat: THREE.Material,
  uvScale = 6.0
): THREE.Mesh | null {
  if (poly.length < 3) return null
  const pts2 = poly.map(([x, z]) => new THREE.Vector2(x, -z))
  if (THREE.ShapeUtils.isClockWise(pts2)) pts2.reverse()
  const shape = new THREE.Shape(pts2)
  const geo = new THREE.ShapeGeometry(shape)
  geo.rotateX(-Math.PI / 2)
  const pAttr = geo.getAttribute('position') as THREE.BufferAttribute
  const uvs = new Float32Array(pAttr.count * 2)
  for (let i = 0; i < pAttr.count; i++) {
    const x = pAttr.getX(i)
    const z = pAttr.getZ(i)
    pAttr.setY(i, sampleY(x, z) + yOff)
    uvs[i * 2] = x / uvScale
    uvs[i * 2 + 1] = z / uvScale
  }
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.computeVertexNormals()
  const m = new THREE.Mesh(geo, mat)
  m.receiveShadow = true
  m.userData.noPs1Snap = true
  return m
}

/** Multi-blade curved ornamental fountain grass clump (matches oem_ciclovia_separada.webp!) */
function createFountainGrassGeometry(): THREE.BufferGeometry {
  const pos: number[] = []
  const uv: number[] = []
  const blades = 7
  for (let b = 0; b < blades; b++) {
    const a = (b / blades) * Math.PI * 2 + ((b % 2) * 0.25)
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const px = -dz
    const pz = dx
    const h = 0.44 + ((b * 13) % 7) * 0.045
    const reach = 0.28 + ((b * 17) % 5) * 0.045
    const w0 = 0.042
    const w1 = 0.026
    // Two segments forming an arched blade
    const x0 = dx * 0.03, y0 = 0, z0 = dz * 0.03
    const x1 = dx * reach * 0.52, y1 = h * 0.72, z1 = dz * reach * 0.52
    const x2 = dx * reach, y2 = h * 0.92, z2 = dz * reach

    pos.push(
      x0 - px * w0, y0, z0 - pz * w0,
      x0 + px * w0, y0, z0 + pz * w0,
      x1 + px * w1, y1, z1 + pz * w1,
      x0 - px * w0, y0, z0 - pz * w0,
      x1 + px * w1, y1, z1 + pz * w1,
      x1 - px * w1, y1, z1 - pz * w1,
      x1 - px * w1, y1, z1 - pz * w1,
      x1 + px * w1, y1, z1 + pz * w1,
      x2, y2, z2
    )
    uv.push(0, 0, 1, 0, 1, 0.6, 0, 0, 1, 0.6, 0, 0.6, 0, 0.6, 1, 0.6, 0.5, 1)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geo.computeVertexNormals()
  return geo
}

// ---------------------------------------------------------------------------
// Main Vertical Slice Builder
// ---------------------------------------------------------------------------

export function buildUniversidadSlice(
  data: UniversidadSliceData,
  sampleY: (x: number, z: number) => number,
  pbrLib: PbrMaterialLibrary
): UniversidadSliceWorld {
  const group = new THREE.Group()
  group.name = 'UniversidadVerticalSlice'
  const cs = data.crossSection

  // ---------------- PBR Materials ----------------
  const stoneWallMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.stone.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.stone.normalMap, 1, 1),
    roughnessMap: cloneDualTexture(pbrLib.stone.roughnessMap, 1, 1),
    normalScale: new THREE.Vector2(1.25, 1.25),
    roughness: 0.92,
    metalness: 0.04,
    color: 0xd9cfc2,
    side: THREE.DoubleSide
  })

  const riverBedMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.stone.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.stone.normalMap, 1, 1),
    roughness: 0.96,
    metalness: 0.0,
    color: 0x313823
  })

  const riprapMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.stone.map, 0.6, 0.6),
    normalMap: cloneDualTexture(pbrLib.stone.normalMap, 0.6, 0.6),
    roughness: 0.88,
    metalness: 0.05,
    color: 0x625a4f
  })

  const waterNormalA = cloneDualTexture(pbrLib.waterNormal, 2.2, 16)
  const waterMat = new THREE.MeshPhysicalMaterial({
    color: 0x2f4727,
    roughness: 0.30,
    metalness: 0.08,
    clearcoat: 0.25,
    clearcoatRoughness: 0.34,
    envMapIntensity: 0.52,
    normalMap: waterNormalA,
    normalScale: new THREE.Vector2(0.55, 0.55),
    transparent: true,
    opacity: 0.94,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  })

  const ochreCapMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.plaster.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.plaster.normalMap, 1, 1),
    roughnessMap: cloneDualTexture(pbrLib.plaster.roughnessMap, 1, 1),
    normalScale: new THREE.Vector2(0.7, 0.7),
    color: 0xdba538,
    roughness: 0.76,
    metalness: 0.02
  })

  const yellowPlanterMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.plaster.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.plaster.normalMap, 1, 1),
    roughnessMap: cloneDualTexture(pbrLib.plaster.roughnessMap, 1, 1),
    normalScale: new THREE.Vector2(0.65, 0.65),
    color: 0xe3b334,
    roughness: 0.74,
    metalness: 0.02
  })

  const soilMat = new THREE.MeshStandardMaterial({
    color: 0x3a2e23,
    roughness: 0.98,
    metalness: 0.0
  })

  const ironMat = new THREE.MeshStandardMaterial({
    color: 0x1e2226,
    roughness: 0.42,
    metalness: 0.72
  })

  const whiteCurbMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.plaster.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.plaster.normalMap, 1, 1),
    color: 0xe4e0d6,
    roughness: 0.85,
    metalness: 0.0
  })

  const paverMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.pavers.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.pavers.normalMap, 1, 1),
    roughnessMap: cloneDualTexture(pbrLib.pavers.roughnessMap, 1, 1),
    normalScale: new THREE.Vector2(0.9, 0.9),
    color: 0xdad1c2,
    roughness: 0.86,
    metalness: 0.02,
    polygonOffset: true,
    polygonOffsetFactor: -3,
    polygonOffsetUnits: -3
  })

  const parkLawnTex = createGrassLawnTexture()
  const parkLawnMat = new THREE.MeshStandardMaterial({
    map: parkLawnTex,
    roughness: 0.94,
    metalness: 0.0,
    color: 0xdce2cc,
    polygonOffset: true,
    polygonOffsetFactor: -2,
    polygonOffsetUnits: -2
  })

  const cyclewayAlbedo = createCyclewayAlbedoTexture()
  const cyclewayMat = new THREE.MeshStandardMaterial({
    map: cyclewayAlbedo,
    normalMap: cloneDualTexture(pbrLib.asphalt.normalMap, 1, 4),
    roughnessMap: cloneDualTexture(pbrLib.asphalt.roughnessMap, 1, 4),
    normalScale: new THREE.Vector2(0.45, 0.45),
    roughness: 0.82,
    metalness: 0.03,
    color: 0xffffff,
    polygonOffset: true,
    polygonOffsetFactor: -6,
    polygonOffsetUnits: -6
  })

  const roadAlbedo = createRoadAlbedoTexture()
  const roadMat = new THREE.MeshStandardMaterial({
    map: roadAlbedo,
    normalMap: cloneDualTexture(pbrLib.asphalt.normalMap, 2, 4),
    roughnessMap: cloneDualTexture(pbrLib.asphalt.roughnessMap, 2, 4),
    normalScale: new THREE.Vector2(0.55, 0.55),
    roughness: 0.80,
    metalness: 0.05,
    color: 0xffffff,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5
  })

  const bridgeRoadMat = roadMat.clone()
  bridgeRoadMat.polygonOffsetFactor = -7
  bridgeRoadMat.polygonOffsetUnits = -7

  const crosswalkTex = createCrosswalkTexture()
  const crosswalkMat = new THREE.MeshStandardMaterial({
    map: crosswalkTex,
    transparent: true,
    depthWrite: false,
    roughness: 0.85,
    polygonOffset: true,
    polygonOffsetFactor: -8,
    polygonOffsetUnits: -8
  })

  const archStoneMat = new THREE.MeshStandardMaterial({
    map: cloneDualTexture(pbrLib.stone.map, 1, 1),
    normalMap: cloneDualTexture(pbrLib.stone.normalMap, 1, 1),
    roughnessMap: cloneDualTexture(pbrLib.stone.roughnessMap, 1, 1),
    normalScale: new THREE.Vector2(1.15, 1.15),
    color: 0xcdbfa9,
    roughness: 0.90,
    side: THREE.DoubleSide
  })

  const grassBladeMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.0,
    side: THREE.DoubleSide
  })

  // ---------------- 1. Sunken Stone-Walled Río Querétaro ----------------
  const riv = data.riverPts
  const wHalf = cs.waterHalfW
  const tHalf = cs.trenchTopHalfW
  const floorY = cs.trenchFloorY
  const waterY = cs.waterSurfaceY

  // Riverbed floor
  const bedMesh = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, -(wHalf + 0.4), wHalf + 0.4, floorY, floorY, sampleY, 4.0, 0, 1.4),
    riverBedMat
  )
  bedMesh.receiveShadow = true
  bedMesh.userData.noPs1Snap = true
  group.add(bedMesh)

  // Sloped trapezoidal masonry retaining walls (north & south) + vertical lip collar burying ground cutout edge
  const northSlopeWall = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, -tHalf, -wHalf, 0.08, floorY, sampleY, 4.5, 0, 1.6),
    stoneWallMat
  )
  northSlopeWall.receiveShadow = true
  northSlopeWall.castShadow = true
  northSlopeWall.userData.noPs1Snap = true

  const southSlopeWall = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, wHalf, tHalf, floorY, 0.08, sampleY, 4.5, 0, 1.6),
    stoneWallMat
  )
  southSlopeWall.receiveShadow = true
  southSlopeWall.castShadow = true
  southSlopeWall.userData.noPs1Snap = true
  group.add(northSlopeWall, southSlopeWall)

  // Outer bank collar lip tucking cleanly under ground cutout edge (+0.08m down to -0.35m)
  const northLip = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, -(tHalf + 0.35), -(tHalf - 0.12), 0.08, 0.08, sampleY, 4.0, 0, 0.4),
    stoneWallMat
  )
  const southLip = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, tHalf - 0.12, tHalf + 0.35, 0.08, 0.08, sampleY, 4.0, 0, 0.4),
    stoneWallMat
  )
  northLip.userData.noPs1Snap = true
  southLip.userData.noPs1Snap = true
  group.add(northLip, southLip)

  // Dark headwall culvert caps at west/east ends of the sunken channel (no void skybox leaks!)
  const headwallMat = new THREE.MeshStandardMaterial({ color: 0x1a1e18, roughness: 0.96, side: THREE.DoubleSide })
  for (const [endIdx, nextIdx] of [[0, 1], [riv.length - 1, riv.length - 2]] as [number, number][]) {
    const p0 = riv[endIdx]
    const p1 = riv[nextIdx]
    const dx = p1[0] - p0[0]
    const dz = p1[1] - p0[1]
    const L = Math.hypot(dx, dz) || 1
    // Slight inward pull so headwall sits right inside trench cutout
    const cx = p0[0] + (dx / L) * 1.4
    const cz = p0[1] + (dz / L) * 1.4
    const gy = sampleY(cx, cz)
    const cap = new THREE.Mesh(new THREE.PlaneGeometry(tHalf * 2.15, Math.abs(floorY) + 0.6), headwallMat)
    cap.position.set(cx, gy + floorY * 0.5, cz)
    cap.rotation.y = Math.atan2(dx, dz)
    group.add(cap)
  }

  // Animated olive-green Río Querétaro water surface
  const waterMesh = new THREE.Mesh(
    buildPolylineRibbonGeometry(riv, -(wHalf + 0.85), wHalf + 0.85, waterY, waterY, sampleY, 12.0, 0, 1.0),
    waterMat
  )
  waterMesh.receiveShadow = true
  waterMesh.userData.noPs1Snap = true
  group.add(waterMesh)

  // Irregular waterline volcanic riprap boulders (publimetro_rio_queretaro_arbolado.jpg!)
  const rockGeo = new THREE.DodecahedronGeometry(0.42, 0)
  rockGeo.scale(1.25, 0.62, 0.95)
  const rivCum = polylineCumLen(riv)
  const totalRivLen = rivCum[rivCum.length - 1]
  const rockTransforms: THREE.Matrix4[] = []
  const dummy = new THREE.Object3D()
  let rockSeed = 5150
  const rRand = () => {
    rockSeed = (rockSeed * 1664525 + 1013904223) >>> 0
    return rockSeed / 4294967296
  }
  for (const side of [-1, 1]) {
    let d = 2.0
    while (d < totalRivLen - 2.0) {
      const s = samplePolylineAt(riv, rivCum, d)
      const nx = -s.tz * side
      const nz = s.tx * side
      const off = wHalf + 0.55 + rRand() * 0.85
      const rx = s.x + nx * off
      const rz = s.z + nz * off
      const ry = sampleY(s.x, s.z) + waterY + 0.05 + rRand() * 0.25
      dummy.position.set(rx, ry, rz)
      dummy.rotation.set(rRand() * 0.4, rRand() * Math.PI * 2, rRand() * 0.4)
      const sc = 0.72 + rRand() * 0.95
      dummy.scale.set(sc, sc * (0.7 + rRand() * 0.4), sc)
      dummy.updateMatrix()
      rockTransforms.push(dummy.matrix.clone())
      d += 1.65 + rRand() * 1.4
    }
  }
  const riprapInst = new THREE.InstancedMesh(rockGeo, riprapMat, rockTransforms.length)
  rockTransforms.forEach((m, i) => riprapInst.setMatrixAt(i, m))
  riprapInst.receiveShadow = true
  group.add(riprapInst)

  // ---------------- 2. Linear Park Lawns & Concrete Paver Andadores ----------------
  for (const pk of data.parkPolys) {
    const lawn = buildParkPolygonMesh(pk.pts, 0.06, sampleY, parkLawnMat, 7.0)
    if (lawn) group.add(lawn)
  }

  for (const fw of data.footways) {
    const hw = fw.width * 0.5
    const mesh = new THREE.Mesh(
      buildPolylineRibbonGeometry(fw.pts, -hw, hw, 0.105, 0.105, sampleY, 3.6, 0, fw.width / 3.6),
      paverMat
    )
    mesh.receiveShadow = true
    mesh.userData.noPs1Snap = true
    group.add(mesh)
  }

  // ---------------- 3. Stone Parapet (`pretil`), Ochre Coping & Black Iron Railings ----------------
  const railPostGeo = new THREE.CylinderGeometry(0.028, 0.032, 0.68, 6)
  railPostGeo.translate(0, 0.34, 0)
  const balusterGeo = new THREE.CylinderGeometry(0.011, 0.011, 0.52, 5)
  balusterGeo.translate(0, 0.34, 0)
  const railPosts: THREE.Matrix4[] = []
  const balusters: THREE.Matrix4[] = []

  for (const pr of data.parapets) {
    if (pr.pts.length < 2) continue
    // Volcanic stone base wall
    const wall = new THREE.Mesh(
      buildPolylineBoxGeometry(pr.pts, 0.21, -0.35, 0.62, sampleY, 3.4, 1.8),
      stoneWallMat
    )
    wall.castShadow = true
    wall.receiveShadow = true
    wall.userData.noPs1Snap = true
    group.add(wall)

    // Iconic ochre-yellow rounded coping cap (oem_ciclovia_separada.webp!)
    const cap = new THREE.Mesh(
      buildPolylineBoxGeometry(pr.pts, 0.25, 0.62, 0.76, sampleY, 4.0, 1.0),
      ochreCapMat
    )
    cap.castShadow = true
    cap.receiveShadow = true
    cap.userData.noPs1Snap = true
    group.add(cap)

    // Top & bottom wrought-iron horizontal tubular rails
    const topRail = new THREE.Mesh(
      buildPolylineBoxGeometry(pr.pts, 0.025, 1.38, 1.43, sampleY, 4.0, 1.0),
      ironMat
    )
    const botRail = new THREE.Mesh(
      buildPolylineBoxGeometry(pr.pts, 0.022, 0.86, 0.90, sampleY, 4.0, 1.0),
      ironMat
    )
    topRail.castShadow = true
    group.add(topRail, botRail)

    // Posts every 2.4 m + vertical balusters every 0.32 m
    const pcum = polylineCumLen(pr.pts)
    const plen = pcum[pcum.length - 1]
    for (let d = 0.2; d <= plen - 0.1; d += 2.4) {
      const s = samplePolylineAt(pr.pts, pcum, d)
      dummy.position.set(s.x, sampleY(s.x, s.z) + 0.76, s.z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      railPosts.push(dummy.matrix.clone())
    }
    for (let d = 0.35; d < plen - 0.25; d += 0.34) {
      const s = samplePolylineAt(pr.pts, pcum, d)
      dummy.position.set(s.x, sampleY(s.x, s.z) + 0.76, s.z)
      dummy.rotation.set(0, 0, 0)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      balusters.push(dummy.matrix.clone())
    }
  }

  // ---------------- 4. Crisp HD PBR Asphalt Carriageways ----------------
  const rHalf = cs.roadHalfW
  for (const rPts of [data.northRoad, data.southRoad]) {
    const roadMesh = new THREE.Mesh(
      buildPolylineRibbonGeometry(rPts, -rHalf, rHalf, 0.142, 0.142, sampleY, 14.0, 0, 1),
      roadMat
    )
    roadMesh.receiveShadow = true
    roadMesh.userData.noPs1Snap = true
    group.add(roadMesh)
  }

  // ---------------- 5. 2024–2026 Green Segregated Ciclovía & Yellow Planter Curb ----------------
  for (const cy of data.cycleways) {
    const hw = cy.width * 0.5
    const mesh = new THREE.Mesh(
      buildPolylineRibbonGeometry(cy.pts, -hw, hw, 0.148, 0.148, sampleY, 12.0, 0, 1),
      cyclewayMat
    )
    mesh.receiveShadow = true
    mesh.userData.noPs1Snap = true
    group.add(mesh)

    // White curb edging on the river/park side of the ciclovía
    const norms = polylineNormals(cy.pts)
    const parkSide = cy.side === 'north' ? 1 : -1
    const edgePts: Vec2[] = cy.pts.map(([x, z], i) => [
      x + norms[i][0] * parkSide * (hw + 0.11),
      z + norms[i][1] * parkSide * (hw + 0.11)
    ])
    const edgeCurb = new THREE.Mesh(
      buildPolylineBoxGeometry(edgePts, 0.11, 0.0, 0.21, sampleY, 5.0, 1.0),
      whiteCurbMat
    )
    edgeCurb.receiveShadow = true
    edgeCurb.userData.noPs1Snap = true
    group.add(edgeCurb)
  }

  // Iconic yellow-painted concrete planter curb (`oem_ciclovia_separada.webp`!)
  for (const pl of data.planterCurbs) {
    const hw = pl.width * 0.5
    const planterBody = new THREE.Mesh(
      buildPolylineBoxGeometry(pl.pts, hw, 0.0, pl.height, sampleY, 4.5, 1.5),
      yellowPlanterMat
    )
    planterBody.castShadow = true
    planterBody.receiveShadow = true
    planterBody.userData.noPs1Snap = true
    group.add(planterBody)

    // Dark soil strip recessed slightly inside the top of the yellow curb
    const soil = new THREE.Mesh(
      buildPolylineRibbonGeometry(pl.pts, -(hw - 0.11), hw - 0.11, pl.height + 0.015, pl.height + 0.015, sampleY, 4.0, 0, 1),
      soilMat
    )
    soil.receiveShadow = true
    soil.userData.noPs1Snap = true
    group.add(soil)
  }

  // Instanced golden-olive ornamental fountain grass tufts swaying in the breeze!
  const tuftGeo = createFountainGrassGeometry()
  const tuftInst = new THREE.InstancedMesh(tuftGeo, grassBladeMat, data.grassTufts.length)
  const tuftColor = new THREE.Color()
  const grassPalette = ['#9aa454', '#b4ac5e', '#7e9146', '#c2b46b', '#87984b']
  const tuftBases: { x: number; y: number; z: number; s: number; yaw: number; phase: number }[] = []
  data.grassTufts.forEach(([x, z, sc, yaw], i) => {
    const y = sampleY(x, z) + cs.planterH
    tuftBases.push({ x, y, z, s: sc, yaw, phase: (x * 0.17 + z * 0.23) })
    dummy.position.set(x, y, z)
    dummy.rotation.set(0, yaw, 0)
    dummy.scale.set(sc, sc, sc)
    dummy.updateMatrix()
    tuftInst.setMatrixAt(i, dummy.matrix)
    tuftColor.set(grassPalette[i % grassPalette.length])
    tuftInst.setColorAt(i, tuftColor)
  })
  tuftInst.castShadow = false
  tuftInst.receiveShadow = true
  group.add(tuftInst)

  // ---------------- 6. Arched Masonry Bridges (Ezequiel Montes, Retorno, Melchor Ocampo) ----------------
  for (const br of data.bridges) {
    const hw = br.width * 0.5
    const sw = br.sidewalkW
    const deckY = 0.158
    const brPts = br.pts
    const bcum = polylineCumLen(brPts)
    const blen = bcum[bcum.length - 1]

    // Crisp asphalt roadway deck
    const deckRoad = new THREE.Mesh(
      buildPolylineRibbonGeometry(brPts, -hw, hw, deckY, deckY, sampleY, 12.0, 0, 1),
      bridgeRoadMat
    )
    deckRoad.receiveShadow = true
    deckRoad.userData.noPs1Snap = true
    group.add(deckRoad)

    // Raised stone bridge sidewalks on east & west edges
    const norms = polylineNormals(brPts)
    for (const sgn of [-1, 1]) {
      const swPts: Vec2[] = brPts.map(([x, z], i) => [
        x + norms[i][0] * sgn * (hw + sw * 0.5),
        z + norms[i][1] * sgn * (hw + sw * 0.5)
      ])
      const swMesh = new THREE.Mesh(
        buildPolylineBoxGeometry(swPts, sw * 0.5, -0.55, deckY + 0.14, sampleY, 3.6, 1.8),
        paverMat
      )
      swMesh.receiveShadow = true
      swMesh.castShadow = true
      swMesh.userData.noPs1Snap = true
      group.add(swMesh)

      // Outer stone fascia + bridge railing spanning cleanly over the river
      const mid = samplePolylineAt(brPts, bcum, blen * 0.5)
      const sideX = mid.x + (-mid.tz * sgn) * (hw + sw - 0.18)
      const sideZ = mid.z + (mid.tx * sgn) * (hw + sw - 0.18)
      const sidePts: Vec2[] = brPts.map(([x, z], i) => [
        x + norms[i][0] * sgn * (hw + sw - 0.16),
        z + norms[i][1] * sgn * (hw + sw - 0.16)
      ])
      const brParapet = new THREE.Mesh(
        buildPolylineBoxGeometry(sidePts, 0.18, -0.45, deckY + 0.52, sampleY, 3.5, 1.6),
        stoneWallMat
      )
      brParapet.castShadow = true
      brParapet.receiveShadow = true
      group.add(brParapet)

      const brCap = new THREE.Mesh(
        buildPolylineBoxGeometry(sidePts, 0.22, deckY + 0.52, deckY + 0.64, sampleY, 3.8, 1.0),
        ochreCapMat
      )
      brCap.castShadow = true
      group.add(brCap)

      const brRail = new THREE.Mesh(
        buildPolylineBoxGeometry(sidePts, 0.028, deckY + 1.18, deckY + 1.24, sampleY, 3.8, 1.0),
        ironMat
      )
      group.add(brRail)

      // Bridge wrought-iron posts
      for (let d = 0.6; d < blen - 0.5; d += 2.2) {
        const s = samplePolylineAt(sidePts, polylineCumLen(sidePts), d)
        dummy.position.set(s.x, sampleY(s.x, s.z) + deckY + 0.64, s.z)
        dummy.rotation.set(0, 0, 0)
        dummy.scale.set(1, 0.85, 1)
        dummy.updateMatrix()
        railPosts.push(dummy.matrix.clone())
      }

      // Arched masonry bridge spandrel/fascia hanging visibly over the river! (matches publimetro photo!)
      // Find crossing point with riverPts
      const archSpan = 9.2
      const archShape = new THREE.Shape()
      const halfS = archSpan * 0.5 + 1.4
      const topH = 0.25
      const botH = -2.85
      archShape.moveTo(-halfS, topH)
      archShape.lineTo(halfS, topH)
      archShape.lineTo(halfS, botH)
      archShape.lineTo(archSpan * 0.5, botH)
      archShape.absarc(0, botH + 0.2, archSpan * 0.5, 0, Math.PI, false)
      archShape.lineTo(-halfS, botH)
      archShape.closePath()

      const archGeo = new THREE.ExtrudeGeometry(archShape, { depth: 0.65, bevelEnabled: false, curveSegments: 14 })
      archGeo.translate(0, 0, -0.325)
      const archMesh = new THREE.Mesh(archGeo, archStoneMat)
      // Align arch facade along bridge tangent centered at river midpoint
      const rMidY = sampleY(mid.x, mid.z)
      archMesh.position.set(sideX, rMidY + 0.05, sideZ)
      // Shape X lies along bridge tangent (mid.tx, mid.tz), extrude Z along bridge normal
      archMesh.rotation.y = Math.atan2(-mid.tz, mid.tx)
      archMesh.castShadow = true
      archMesh.receiveShadow = true
      group.add(archMesh)
    }

    // Zebra crosswalks near both ends of vehicular bridges
    for (const endD of [3.2, blen - 3.2]) {
      const s = samplePolylineAt(brPts, bcum, endD)
      const cw = new THREE.Mesh(new THREE.PlaneGeometry(br.width - 0.5, 2.4), crosswalkMat)
      cw.rotation.x = -Math.PI / 2
      cw.rotation.z = -Math.atan2(s.tx, s.tz)
      cw.position.set(s.x, sampleY(s.x, s.z) + deckY + 0.018, s.z)
      cw.userData.noPs1Snap = true
      group.add(cw)
    }
  }

  // Add instanced wrought-iron posts & balusters across all parapets + bridges
  const postInst = new THREE.InstancedMesh(railPostGeo, ironMat, railPosts.length)
  railPosts.forEach((m, i) => postInst.setMatrixAt(i, m))
  postInst.castShadow = true
  group.add(postInst)

  const balInst = new THREE.InstancedMesh(balusterGeo, ironMat, balusters.length)
  balusters.forEach((m, i) => balInst.setMatrixAt(i, m))
  group.add(balInst)

  // ---------------- 7. Circular Stone Tree Planter Rings ----------------
  const ringGeo = new THREE.TorusGeometry(0.95, 0.14, 6, 12)
  ringGeo.rotateX(Math.PI / 2)
  const mulchGeo = new THREE.CircleGeometry(0.92, 12)
  mulchGeo.rotateX(-Math.PI / 2)
  const ringInst = new THREE.InstancedMesh(ringGeo, whiteCurbMat, data.trees.length)
  const mulchInst = new THREE.InstancedMesh(mulchGeo, soilMat, data.trees.length)
  data.trees.forEach((t, i) => {
    const gy = sampleY(t.x, t.z) + 0.11
    dummy.position.set(t.x, gy + 0.08, t.z)
    dummy.rotation.set(0, 0, 0)
    const rs = t.species === 'willow' ? 0.92 : 1.05
    dummy.scale.set(rs, 1, rs)
    dummy.updateMatrix()
    ringInst.setMatrixAt(i, dummy.matrix)
    dummy.position.set(t.x, gy + 0.02, t.z)
    dummy.updateMatrix()
    mulchInst.setMatrixAt(i, dummy.matrix)
  })
  ringInst.receiveShadow = true
  mulchInst.receiveShadow = true
  group.add(ringInst, mulchInst)

  // ---------------- 8. Blender Mid-Poly PBR Assets (async load via loadPbrGlb) ----------------
  const lampEmissiveMats: THREE.MeshStandardMaterial[] = []
  const lampLights: THREE.PointLight[] = []

  // Cheap warm amber sodium/LED glow point lights spaced along the corridor for dramatic sunset/night!
  for (let i = 0; i < data.lamps.length; i += 4) {
    const l = data.lamps[i]
    const ly = sampleY(l.x, l.z) + 5.15
    const pt = new THREE.PointLight(0xffbe66, 0, 28, 1.8)
    pt.position.set(l.x, ly, l.z)
    group.add(pt)
    lampLights.push(pt)
  }

  const placeClone = (
    proto: THREE.Object3D,
    x: number,
    z: number,
    yaw: number,
    scale: number,
    yOffset = 0.07
  ) => {
    const clone = proto.clone(true)
    clone.position.set(x, sampleY(x, z) + yOffset, z)
    clone.rotation.y = yaw
    clone.scale.setScalar(scale)
    group.add(clone)
    return clone
  }

  let lastMood: TimeOfDay | null = null
  const applyMood = (timeOfDay: TimeOfDay) => {
    if (timeOfDay === 'day') {
      waterMat.color.set('#2f4727')
      waterMat.envMapIntensity = 0.52
      for (const m of lampEmissiveMats) m.emissiveIntensity = 0.08
      for (const p of lampLights) p.intensity = 0
    } else if (timeOfDay === 'sunset') {
      waterMat.color.set('#303627')
      waterMat.envMapIntensity = 0.72
      for (const m of lampEmissiveMats) m.emissiveIntensity = 1.55
      for (const p of lampLights) p.intensity = 9.0
    } else {
      waterMat.color.set('#182419')
      waterMat.envMapIntensity = 0.85
      for (const m of lampEmissiveMats) m.emissiveIntensity = 2.85
      for (const p of lampLights) p.intensity = 16.0
    }
  }

  const ready = (async () => {
    const tryLoad = async (url: string) => {
      try {
        return await loadPbrGlb(url, { cloneMaterials: false, applySnap: true })
      } catch (err) {
        console.warn(`[universidadSlice] optional GLB failed (${url}):`, err)
        return null
      }
    }

    const [willowG, laurelG, jacG, lampG, benchG, bollardG] = await Promise.all([
      tryLoad('./models/univ_tree_willow.glb'),
      tryLoad('./models/univ_tree_laurel.glb'),
      tryLoad('./models/univ_tree_jacaranda.glb'),
      tryLoad('./models/univ_lamp.glb'),
      tryLoad('./models/univ_bench.glb'),
      tryLoad('./models/univ_bollard.glb')
    ])

    // Fallback lavender-tinted laurel if jacaranda GLB isn't present
    let jacRoot: THREE.Object3D | null = jacG?.scene ?? null
    if (!jacRoot && laurelG) {
      jacRoot = laurelG.scene.clone(true)
      jacRoot.traverse((obj) => {
        if ((obj as THREE.Mesh).isMesh) {
          const m = (obj as THREE.Mesh).material
          if (m instanceof THREE.MeshStandardMaterial && /(leaf|foliage|laurel)/i.test(m.name)) {
            const tinted = m.clone()
            tinted.color = new THREE.Color('#9a7ae6')
            ;(obj as THREE.Mesh).material = tinted
          }
        }
      })
    }

    for (const t of data.trees) {
      const proto =
        t.species === 'willow'
          ? willowG?.scene
          : t.species === 'jacaranda'
            ? jacRoot
            : laurelG?.scene
      if (proto) {
        placeClone(proto, t.x, t.z, t.yaw, t.scale, 0.08)
      }
    }

    if (lampG) {
      const found = lampG.findMaterials((name) => /emissive|glass|bulb|glow/i.test(name))
      for (const mat of found) {
        mat.emissive = new THREE.Color('#ffbe55')
        mat.emissiveIntensity = 0.25
        lampEmissiveMats.push(mat)
      }
      for (const l of data.lamps) {
        placeClone(lampG.scene, l.x, l.z, l.yaw, 1.0, 0.08)
      }
    }

    if (benchG) {
      for (const b of data.benches) {
        placeClone(benchG.scene, b.x, b.z, b.yaw, 1.0, 0.09)
      }
    }

    if (bollardG) {
      for (const bl of data.bollards) {
        placeClone(bollardG.scene, bl.x, bl.z, 0, 1.0, 0.08)
      }
    }

    // Re-apply current mood now that async lamp emissive materials are registered
    if (lastMood) applyMood(lastMood)
  })()

  // ---------------- 9. Animated update(timeSec, timeOfDay) ----------------
  const update = (timeSec: number, timeOfDay: TimeOfDay) => {
    // Gentle scrolling ripples on Río Querétaro water
    waterNormalA.offset.set(timeSec * 0.025, -timeSec * 0.055)

    // Subtle breeze sway on ornamental fountain grass tufts
    for (let i = 0; i < tuftBases.length; i++) {
      const tb = tuftBases[i]
      const sway = Math.sin(timeSec * 1.45 + tb.phase) * 0.045
      dummy.position.set(tb.x, tb.y, tb.z)
      dummy.rotation.set(sway, tb.yaw, sway * 0.6)
      dummy.scale.set(tb.s, tb.s, tb.s)
      dummy.updateMatrix()
      tuftInst.setMatrixAt(i, dummy.matrix)
    }
    tuftInst.instanceMatrix.needsUpdate = true

    if (timeOfDay !== lastMood) {
      lastMood = timeOfDay
      applyMood(timeOfDay)
    }
  }

  return { group, ready, update }
}

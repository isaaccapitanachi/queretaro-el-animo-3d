import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { Vec2 } from './types'
import type { ColliderShape } from './city'
import {
  applyPs1Filter,
  getPs1AsphaltTexture,
  getPs1FoliageTexture,
  getPs1GrassTexture,
  getPs1SidewalkTexture,
  getPs1StuccoTexture
} from './ps1Textures'
import {
  BQ_BRIDGE,
  BQ_ESPLANADE,
  BQ_FLOOR_START_Q,
  BQ_FLOOR_Y,
  BQ_HOLE,
  BQ_LANE_HALF_W,
  BQ_O,
  BQ_ROT,
  EAST_WALL_P_NORTH,
  EAST_WALL_P_SOUTH,
  EAST_WALL_SPLIT_Q,
  WEST_WALL_P,
  bqLaneCenter,
  bqTrenchSurfaceY,
  bqUnloc
} from './arcosCrossing'

// ---------------------------------------------------------------------------
// Procedural textures
// ---------------------------------------------------------------------------

function makeCanteraTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#c98f7e'
  ctx.fillRect(0, 0, 128, 128)
  const rows = 6
  const rh = 128 / rows
  const cw = 128 / 4
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * 0.5
    for (let k = -1; k <= 4; k++) {
      const x = (k + off) * cw
      const shade = 0.88 + ((Math.sin(r * 12.9 + k * 7.3) + 1) * 0.5) * 0.2
      ctx.fillStyle = `rgb(${Math.round(213 * shade)},${Math.round(157 * shade)},${Math.round(140 * shade)})`
      ctx.fillRect(Math.round(x + 1), Math.round(r * rh + 1), Math.round(cw - 2), Math.round(rh - 2))
      ctx.fillStyle = 'rgba(255,230,215,0.14)'
      ctx.fillRect(Math.round(x + 2), Math.round(r * rh + 2), Math.round(cw * 0.4), Math.round(rh * 0.22))
    }
  }
  ctx.fillStyle = 'rgba(130,82,70,0.58)'
  for (let r = 0; r <= rows; r++) {
    ctx.fillRect(0, Math.round(r * rh), 128, 1)
  }
  for (let i = 0; i < 240; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(65,36,28,0.22)' : 'rgba(255,238,225,0.16)'
    ctx.fillRect((i * 37) % 128, (i * 59) % 128, 1, 1)
  }
  return applyPs1Filter(new THREE.CanvasTexture(c))
}

function makeDiamondPavingTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  ctx.fillStyle = '#f2d7c7'
  ctx.fillRect(0, 0, 128, 128)
  const step = 32
  ctx.save()
  ctx.translate(64, 64)
  ctx.rotate(Math.PI / 4)
  ctx.translate(-95, -95)
  const tones = ['#ecc0ae', '#f3cdbc', '#f8ddcf', '#e6b5a2', '#efc5b3']
  for (let r = 0; r < 6; r++) {
    for (let k = 0; k < 6; k++) {
      const x = k * step
      const y = r * step
      ctx.fillStyle = tones[(r * 3 + k * 5) % tones.length]
      ctx.fillRect(x + 1, y + 1, step - 2, step - 2)
      ctx.strokeStyle = 'rgba(148,96,82,0.58)'
      ctx.lineWidth = 1
      ctx.strokeRect(x + 1, y + 1, step - 2, step - 2)
      if ((r + k) % 2 === 0) {
        ctx.fillStyle = 'rgba(246,229,216,0.75)'
        ctx.beginPath()
        ctx.moveTo(x + step / 2, y + 6)
        ctx.lineTo(x + step - 6, y + step / 2)
        ctx.lineTo(x + step / 2, y + step - 6)
        ctx.lineTo(x + 6, y + step / 2)
        ctx.closePath()
        ctx.fill()
      }
    }
  }
  ctx.restore()
  ctx.strokeStyle = '#c38d7d'
  ctx.lineWidth = 5
  ctx.strokeRect(3, 3, 122, 122)
  for (let i = 0; i < 200; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(72,46,38,0.18)' : 'rgba(255,244,234,0.15)'
    ctx.fillRect((i * 29) % 128, (i * 47) % 128, 1, 1)
  }
  return applyPs1Filter(new THREE.CanvasTexture(c))
}

function makeSignTexture(
  lines: { text: string; size?: number; color?: string }[],
  bg = '#0c6b3b',
  width = 640,
  height = 256
): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = width
  c.height = height
  const ctx = c.getContext('2d')!
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, width, height)
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 10
  ctx.strokeRect(10, 10, width - 20, height - 20)
  const n = lines.length
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  lines.forEach((l, i) => {
    ctx.fillStyle = l.color || '#ffffff'
    let size = l.size || Math.floor((height - 36) / n)
    const maxW = width * 0.86
    const font = (s: number) => `800 ${s}px "Plus Jakarta Sans", Arial, sans-serif`
    ctx.font = font(size)
    while (ctx.measureText(l.text).width > maxW && size > 10) {
      size -= 2
      ctx.font = font(size)
    }
    ctx.fillText(l.text, width / 2, 26 + ((i + 0.5) * (height - 52)) / n)
  })
  const tex = new THREE.CanvasTexture(c)
  return applyPs1Filter(tex, false)
}

function makeRoadTextTexture(text: string): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 768
  const ctx = c.getContext('2d')!
  ctx.clearRect(0, 0, c.width, c.height)
  ctx.save()
  ctx.translate(c.width / 2, c.height / 2)
  ctx.rotate(-Math.PI / 2)
  ctx.fillStyle = 'rgba(244,242,236,0.88)'
  ctx.font = '800 68px "Plus Jakarta Sans", Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(text, 0, 0)
  ctx.restore()
  const tex = new THREE.CanvasTexture(c)
  return applyPs1Filter(tex, false)
}

// ---------------------------------------------------------------------------
// Crossing builder
// ---------------------------------------------------------------------------

export function buildBQCrossing(colliders: ColliderShape[]): THREE.Group {
  const group = new THREE.Group()
  const frame = new THREE.Group()
  frame.position.set(BQ_O[0], 0, BQ_O[1])
  frame.rotation.y = BQ_ROT
  group.add(frame)

  // Materials (all mapped with 64-128px NearestFilter PS1 textures)
  const canteraTex = makeCanteraTexture()
  const stuccoTex = getPs1StuccoTexture()
  const sidewalkTex = getPs1SidewalkTexture()
  const asphaltTex = getPs1AsphaltTexture()
  const grassTex = getPs1GrassTexture()
  const foliageTex = getPs1FoliageTexture()

  const canteraMat = new THREE.MeshStandardMaterial({
    map: canteraTex, color: 0xffffff, roughness: 0.9, metalness: 0.02, side: THREE.DoubleSide
  })
  const pinkLightMat = new THREE.MeshStandardMaterial({
    map: stuccoTex, color: 0xeed0c0, roughness: 0.88, side: THREE.DoubleSide
  })
  const pinkDarkMat = new THREE.MeshStandardMaterial({
    map: stuccoTex, color: 0xc9907f, roughness: 0.92, side: THREE.DoubleSide
  })
  const concreteMat = new THREE.MeshStandardMaterial({
    map: sidewalkTex, color: 0xe6dfd5, roughness: 0.94, side: THREE.DoubleSide
  })
  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x202327, roughness: 0.5, metalness: 0.65 })
  const asphaltMat = new THREE.MeshStandardMaterial({
    map: asphaltTex, color: 0xe4e8ee, roughness: 0.94, metalness: 0.02, side: THREE.DoubleSide
  })
  const floorMat = new THREE.MeshStandardMaterial({
    map: asphaltTex, color: 0xd0d5de, roughness: 0.95, metalness: 0.02, side: THREE.DoubleSide
  })
  const grassMat = new THREE.MeshStandardMaterial({
    map: grassTex, color: 0xe6efe0, roughness: 0.96, side: THREE.DoubleSide
  })
  const hedgeMat = new THREE.MeshStandardMaterial({
    map: foliageTex, color: 0x447535, roughness: 0.92
  })
  const flowerMat = new THREE.MeshStandardMaterial({ color: 0xc95a7a, roughness: 0.85 })
  const trunkMat = new THREE.MeshStandardMaterial({ map: stuccoTex, color: 0x674f3d, roughness: 0.95 })
  const leafMat = new THREE.MeshStandardMaterial({
    map: foliageTex, color: 0x52823e, roughness: 0.92
  })
  const leafMat2 = new THREE.MeshStandardMaterial({
    map: foliageTex, color: 0x68974a, roughness: 0.92
  })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x5fb2c6, roughness: 0.15, metalness: 0.1, transparent: true, opacity: 0.88 })
  const jetMat = new THREE.MeshStandardMaterial({ color: 0xd9f4fa, roughness: 0.2, transparent: true, opacity: 0.72 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x4a4236, roughness: 0.5, metalness: 0.55 })
  const whiteLineMat = new THREE.MeshBasicMaterial({ color: 0xf3f1e9, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xf0be1c, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 })
  const lampGlowMat = new THREE.MeshStandardMaterial({ color: 0xfff2d2, emissive: 0xffbe5c, emissiveIntensity: 0.55, roughness: 0.3 })

  // ---- helpers ----
  const addBox = (
    w: number, h: number, d: number, p: number, y: number, q: number,
    mat: THREE.Material, opts?: { stone?: boolean; rotY?: number; cast?: boolean }
  ) => {
    const g = new THREE.BoxGeometry(w, h, d)
    if (opts?.stone) {
      const uv = g.attributes.uv
      const ul = Math.max(w, d) / 2.8
      const vl = Math.max(0.6, h) / 2.8
      for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * ul, uv.getY(i) * vl)
    }
    const m = new THREE.Mesh(g, mat)
    m.position.set(p, y, q)
    if (opts?.rotY) m.rotation.y = opts.rotY
    m.castShadow = opts?.cast !== false
    m.receiveShadow = true
    frame.add(m)
    return m
  }

  const addPolyColliderWorld = (pts: Vec2[]) => {
    const xs = pts.map((c) => c[0])
    const zs = pts.map((c) => c[1])
    colliders.push({
      kind: 'poly', pts,
      minX: Math.min(...xs), maxX: Math.max(...xs),
      minZ: Math.min(...zs), maxZ: Math.max(...zs)
    })
  }
  const addPolyCollider = (pMin: number, pMax: number, qMin: number, qMax: number) => {
    addPolyColliderWorld([
      bqUnloc(pMin, qMin), bqUnloc(pMax, qMin), bqUnloc(pMax, qMax), bqUnloc(pMin, qMax)
    ])
  }

  const sampleQs = (q0: number, q1: number, step = 1, extra: number[] = []) => {
    const arr: number[] = []
    for (let q = q0; q < q1 - 1e-4; q += step) arr.push(q)
    arr.push(q1)
    for (const v of [...extra, BQ_HOLE.qMin, BQ_HOLE.qMax, BQ_ESPLANADE.qMin, BQ_ESPLANADE.qMax, BQ_FLOOR_START_Q, 50, EAST_WALL_SPLIT_Q]) {
      if (v > q0 + 1e-3 && v < q1 - 1e-3) arr.push(v)
    }
    arr.sort((a, b) => a - b)
    return arr.filter((v, i) => i === 0 || Math.abs(v - arr[i - 1]) > 1e-4)
  }

  /** Horizontal ribbon at yAt(q) spanning p from leftAt(q) to rightAt(q) */
  const addStrip = (
    qs: number[],
    leftAt: (q: number) => number,
    rightAt: (q: number) => number,
    yAt: (q: number) => number,
    mat: THREE.Material
  ) => {
    const pos: number[] = []
    const uvs: number[] = []
    const uvScale = 1 / 4.5
    for (let i = 0; i < qs.length - 1; i++) {
      const qa = qs[i], qb = qs[i + 1]
      const ya = yAt(qa), yb = yAt(qb)
      const la = leftAt(qa), lb = leftAt(qb), ra = rightAt(qa), rb = rightAt(qb)
      const A = [la, ya, qa], B = [lb, yb, qb], C = [rb, yb, qb], D = [ra, ya, qa]
      pos.push(...A, ...C, ...D, ...A, ...B, ...C)
      uvs.push(
        la * uvScale, qa * uvScale,
        rb * uvScale, qb * uvScale,
        ra * uvScale, qa * uvScale,
        la * uvScale, qa * uvScale,
        lb * uvScale, qb * uvScale,
        rb * uvScale, qb * uvScale
      )
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, mat)
    mesh.receiveShadow = true
    frame.add(mesh)
    return mesh
  }
  /** Uniform-width ribbon following a centreline pAt(q) */
  const addFlatStrip = (
    qs: number[], pAt: (q: number) => number, halfW: number,
    yAt: (q: number) => number, mat: THREE.Material
  ) => addStrip(qs, (q) => pAt(q) - halfW, (q) => pAt(q) + halfW, yAt, mat)

  /** Vertical ribbon along p = pAt(q) between y0At(q) and y1At(q) */
  const addVStrip = (
    qs: number[], pAt: (q: number) => number,
    y0At: (q: number) => number, y1At: (q: number) => number,
    mat: THREE.Material
  ) => {
    const pos: number[] = []
    const uvs: number[] = []
    const uvScale = 1 / 3.2
    for (let i = 0; i < qs.length - 1; i++) {
      const qa = qs[i], qb = qs[i + 1]
      const pa = pAt(qa), pb = pAt(qb)
      const y0a = y0At(qa), y1a = y1At(qa)
      const y0b = y0At(qb), y1b = y1At(qb)
      const a0 = [pa, y0a, qa], a1 = [pa, y1a, qa]
      const b0 = [pb, y0b, qb], b1 = [pb, y1b, qb]
      pos.push(...a0, ...b0, ...b1, ...a0, ...b1, ...a1)
      uvs.push(
        qa * uvScale, y0a * uvScale,
        qb * uvScale, y0b * uvScale,
        qb * uvScale, y1b * uvScale,
        qa * uvScale, y0a * uvScale,
        qb * uvScale, y1b * uvScale,
        qa * uvScale, y1a * uvScale
      )
    }
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
    geo.computeVertexNormals()
    const mesh = new THREE.Mesh(geo, mat)
    mesh.receiveShadow = true
    frame.add(mesh)
    return mesh
  }

  // -------------------------------------------------------------------------
  // 1. Sunken corridor floor, concrete shoulders, depressed BQ carriageways
  // -------------------------------------------------------------------------
  const holeQs = sampleQs(BQ_HOLE.qMin, BQ_HOLE.qMax, 1.5)
  // Base floor slab of the trench (main rectangle + NE portal extension)
  addStrip(holeQs, () => -23.35, () => 21.15, (q) => bqTrenchSurfaceY(q) - 0.03, floorMat)
  addStrip(
    sampleQs(BQ_HOLE.qMin, EAST_WALL_SPLIT_Q, 1.5),
    () => 21.1, () => 24.85, (q) => bqTrenchSurfaceY(q) - 0.03, floorMat
  )

  // Lane boundaries (east carriageway is trimmed against the esplanade box south of the bridge)
  const laneWestL = (q: number) => bqLaneCenter(q, -1) - BQ_LANE_HALF_W
  const laneWestR = (q: number) => bqLaneCenter(q, -1) + BQ_LANE_HALF_W
  const laneEastL = (q: number) => {
    const raw = bqLaneCenter(q, 1) - BQ_LANE_HALF_W
    if (q > BQ_ESPLANADE.qMin && q < BQ_ESPLANADE.qMax) return Math.max(raw, 8.52)
    return raw
  }
  const laneEastR = (q: number) => bqLaneCenter(q, 1) + BQ_LANE_HALF_W
  // Central median edges following the inner lane boundaries
  const coreL = (q: number) => laneWestR(q) + 0.16
  const coreR = (q: number) => laneEastL(q) - 0.16

  // Concrete shoulders / gutters along the outer retaining walls
  addStrip(holeQs, () => -23.15, (q) => Math.max(-23.15, laneWestL(q)), (q) => bqTrenchSurfaceY(q) + 0.006, concreteMat)
  addStrip(
    holeQs,
    (q) => laneEastR(q),
    (q) => (q < EAST_WALL_SPLIT_Q ? 24.62 : 20.92),
    (q) => bqTrenchSurfaceY(q) + 0.006,
    concreteMat
  )

  // Asphalt carriageways (full length: at-grade approaches + sunken section under the bridge)
  const laneQs = sampleQs(-118, 209, 2)
  addStrip(laneQs, laneWestL, laneWestR, (q) => bqTrenchSurfaceY(q), asphaltMat)
  addStrip(laneQs, laneEastL, laneEastR, (q) => bqTrenchSurfaceY(q), asphaltMat)

  const lineY = (q: number) => bqTrenchSurfaceY(q) + 0.03
  // West carriageway (NW -> SE): solid white outer edge, yellow inner edge, 3 lanes with dashed dividers
  addFlatStrip(laneQs, (q) => laneWestL(q) + 0.28, 0.08, lineY, whiteLineMat)
  addFlatStrip(laneQs, (q) => laneWestR(q) - 0.28, 0.1, lineY, yellowLineMat)
  for (const off of [-1.82, 1.82]) {
    for (let q = -116; q < 207; q += 9) {
      addFlatStrip(sampleQs(q, Math.min(q + 3.6, 208), 1.2), (qq) => bqLaneCenter(qq, -1) + off, 0.07, lineY, whiteLineMat)
    }
  }
  // East carriageway (SE -> NW): yellow inner edge, white outer edge, dashed dividers
  addFlatStrip(laneQs, (q) => laneEastR(q) - 0.28, 0.08, lineY, whiteLineMat)
  addFlatStrip(laneQs, (q) => laneEastL(q) + 0.28, 0.1, lineY, yellowLineMat)
  for (const off of [-1.82, 1.82]) {
    for (let q = -116; q < 207; q += 9) {
      addFlatStrip(
        sampleQs(q, Math.min(q + 3.6, 208), 1.2),
        (qq) => Math.max(bqLaneCenter(qq, 1) + off, laneEastL(qq) + 0.75),
        0.07, lineY, whiteLineMat
      )
    }
  }
  // Darker wheel tracks / centre wear on both carriageways
  addFlatStrip(laneQs, (q) => bqLaneCenter(q, -1), 2.6, (q) => bqTrenchSurfaceY(q) + 0.008, floorMat)
  addFlatStrip(laneQs, (q) => bqLaneCenter(q, 1), 2.6, (q) => bqTrenchSurfaceY(q) + 0.008, floorMat)

  // Road name decals on the Calzada approaches
  const addRoadText = (text: string, p: number, q: number, y: number, yaw: number, w = 2.3, h = 8.2) => {
    const tex = makeRoadTextTexture(text)
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(w, h),
      new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5, polygonOffsetUnits: -5 })
    )
    m.rotation.x = -Math.PI / 2
    m.rotation.z = yaw
    m.position.set(p, y, q)
    frame.add(m)
  }
  addRoadText('Calzada de los Arcos', -40, 5.6, 0.148, Math.PI)
  addRoadText('Calzada de los Arcos', 40, -8.4, 0.148, Math.PI)
  addRoadText('B. Quintana', 11.9, 34, BQ_FLOOR_Y + 0.04, -Math.PI / 2, 2.1, 7.5)
  addRoadText('B. Quintana', -17.6, 34, BQ_FLOOR_Y + 0.04, Math.PI / 2, 2.1, 7.5)

  // -------------------------------------------------------------------------
  // 2. Pink cantera retaining walls, railings & bridge structure
  // -------------------------------------------------------------------------
  const wallTop = 0.58

  const addRailingAtP = (p: number, q0: number, q1: number, baseY: number, railH = 0.68) => {
    const len = q1 - q0
    const cq = (q0 + q1) / 2
    addBox(0.09, 0.07, len, p, baseY + railH, cq, darkSteel)
    addBox(0.06, 0.05, len, p, baseY + railH * 0.52, cq, darkSteel)
    const n = Math.max(2, Math.round(len / 2.0))
    for (let i = 0; i <= n; i++) {
      const q = q0 + (len * i) / n
      addBox(0.075, railH + 0.14, 0.075, p, baseY + (railH + 0.14) / 2, q, darkSteel, { cast: false })
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 5), darkSteel)
      knob.position.set(p, baseY + railH + 0.17, q)
      frame.add(knob)
    }
  }
  const addRailingAtQ = (q: number, p0: number, p1: number, baseY: number, railH = 0.68) => {
    const len = p1 - p0
    const cp = (p0 + p1) / 2
    addBox(len, 0.07, 0.09, cp, baseY + railH, q, darkSteel)
    addBox(len, 0.05, 0.06, cp, baseY + railH * 0.52, q, darkSteel)
    const n = Math.max(2, Math.round(len / 2.0))
    for (let i = 0; i <= n; i++) {
      const p = p0 + (len * i) / n
      addBox(0.075, railH + 0.14, 0.075, p, baseY + (railH + 0.14) / 2, q, darkSteel, { cast: false })
      const knob = new THREE.Mesh(new THREE.SphereGeometry(0.075, 6, 5), darkSteel)
      knob.position.set(p, baseY + railH + 0.17, q)
      frame.add(knob)
    }
  }

  const addRetainingWall = (pCenter: number, q0: number, q1: number) => {
    const bQ0 = BQ_BRIDGE.qMin
    const bQ1 = BQ_BRIDGE.qMax
    const drawExposedSegment = (sa: number, sb: number) => {
      if (sb <= sa + 0.05) return
      const len = sb - sa
      const h = wallTop + 3.98
      addBox(0.5, h, len, pCenter, BQ_FLOOR_Y + h / 2, (sa + sb) / 2, canteraMat, { stone: true })
      addBox(0.74, 0.12, len + 0.04, pCenter, wallTop + 0.06, (sa + sb) / 2, pinkLightMat)
      if (len > 1.8) addRailingAtP(pCenter, sa + 0.6, sb - 0.6, wallTop + 0.12, 0.66)
      addPolyCollider(pCenter - 0.4, pCenter + 0.4, sa, sb)
    }
    // Split around the Calzada de los Arcos bridge span [bQ0, bQ1] so ZERO wall,
    // coping, railing, or 2D collider blocks east-west traffic across the bridge deck!
    if (q0 < bQ0) drawExposedSegment(q0, Math.min(q1, bQ0))
    const u0 = Math.max(q0, bQ0)
    const u1 = Math.min(q1, bQ1)
    if (u1 > u0 + 0.05) {
      // Underground tunnel wall beneath the bridge deck (stops flush at deckBottomY, NO collider!)
      const deckBot = -0.16
      const uh = deckBot - BQ_FLOOR_Y
      addBox(0.5, uh, u1 - u0, pCenter, BQ_FLOOR_Y + uh / 2, (u0 + u1) / 2, canteraMat, { stone: true })
    }
    if (q1 > bQ1) drawExposedSegment(Math.max(q0, bQ1), q1)
  }
  // West wall: full trench tunnel wall underground, open across bridge deck
  addRetainingWall(WEST_WALL_P, BQ_HOLE.qMin, BQ_HOLE.qMax)
  // East wall: steps inward south of the north portal, open across bridge deck
  addRetainingWall(EAST_WALL_P_NORTH, BQ_HOLE.qMin, EAST_WALL_SPLIT_Q)
  addRetainingWall(EAST_WALL_P_SOUTH, EAST_WALL_SPLIT_Q, BQ_HOLE.qMax)
  // Return wall closing the east notch UNDER the bridge deck ONLY (zero protrusion or collider above deck!)
  {
    const rwP0 = EAST_WALL_P_SOUTH
    const rwP1 = EAST_WALL_P_NORTH
    const deckBot = -0.16
    const rwH = deckBot - BQ_FLOOR_Y
    addBox(rwP1 - rwP0 + 0.3, rwH, 0.5, (rwP0 + rwP1) / 2, BQ_FLOOR_Y + rwH / 2, EAST_WALL_SPLIT_Q + 0.05, canteraMat, { stone: true })
  }

  // Bridge over BQ (Calzada de los Arcos + aqueduct)
  const bCw = BQ_BRIDGE.pMax - BQ_BRIDGE.pMin
  const bCd = BQ_BRIDGE.qMax - BQ_BRIDGE.qMin
  const bCp = (BQ_BRIDGE.pMin + BQ_BRIDGE.pMax) / 2
  const bCq = (BQ_BRIDGE.qMin + BQ_BRIDGE.qMax) / 2
  // Deck slab (thin structural slab; top just below the Calzada asphalt ribbons so the
  // portal mouths keep full headroom over the depressed carriageways)
  addBox(bCw, 0.18, bCd, bCp, 0.02 - 0.09, bCq, pinkDarkMat, { cast: false })
  // Pink stone fascia/lintel beams framing the two portal mouths (north & south faces)
  const deckBottomY = 0.02 - 0.18
  const fasciaH = 0.42
  addBox(bCw + 0.2, fasciaH, 0.38, bCp, 0.02 - fasciaH / 2, BQ_BRIDGE.qMin - 0.02, pinkLightMat, { stone: true })
  addBox(bCw + 0.2, fasciaH, 0.38, bCp, 0.02 - fasciaH / 2, BQ_BRIDGE.qMax + 0.02, pinkLightMat, { stone: true })

  // Clean structural transverse soffit girders & warm sodium-vapor tunnel strip lights under the bridge!
  for (let gq = BQ_BRIDGE.qMin + 3.0; gq < BQ_BRIDGE.qMax - 1.5; gq += 6.8) {
    addBox(bCw - 0.6, 0.24, 0.48, bCp, deckBottomY - 0.12, gq, concreteMat, { cast: false })
  }
  const underpassLightMat = new THREE.MeshStandardMaterial({
    color: 0xffe8b5,
    emissive: 0xffb84d,
    emissiveIntensity: 1.5,
    roughness: 0.2
  })
  for (const laneSide of [-1, 1] as const) {
    for (let lq = BQ_BRIDGE.qMin + 3.2; lq < BQ_BRIDGE.qMax - 2.0; lq += 6.8) {
      const lp = bqLaneCenter(lq, laneSide)
      addBox(0.28, 0.08, 3.6, lp, deckBottomY - 0.05, lq, underpassLightMat, { cast: false })
    }
  }
  // Subtle concrete dado safety trim along tunnel walls for clear night depth perception
  addBox(0.14, 0.28, bCd - 0.6, WEST_WALL_P + 0.28, BQ_FLOOR_Y + 1.15, bCq, concreteMat, { cast: false })
  addBox(0.14, 0.28, bCd - 0.6, EAST_WALL_P_SOUTH - 0.28, BQ_FLOOR_Y + 1.15, bCq, concreteMat, { cast: false })

  // Subtle dashed lane arrows leading northbound & southbound cleanly beneath the bridge!
  const addArrow = (p: number, q: number, dirQ: 1 | -1) => {
    const y = bqTrenchSurfaceY(q) + 0.035
    const shaft = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 3.2), whiteLineMat)
    shaft.rotation.x = -Math.PI / 2
    shaft.position.set(p, y, q)
    frame.add(shaft)
    const head = new THREE.Mesh(new THREE.ConeGeometry(0.68, 1.35, 3), whiteLineMat)
    head.rotation.x = dirQ > 0 ? Math.PI / 2 : -Math.PI / 2
    head.scale.set(1.0, 1.0, 0.06)
    head.position.set(p, y, q + dirQ * 2.15)
    frame.add(head)
  }
  for (const q of [-42, -28]) {
    addArrow(bqLaneCenter(q, -1), q, 1)
    addArrow(bqLaneCenter(q, 1), q, -1)
  }
  for (const q of [22, 40]) {
    addArrow(bqLaneCenter(q, -1), q, 1)
    addArrow(bqLaneCenter(q, 1), q, -1)
  }

  // Clean asphalt resurfacing & dashed lane markings across the unobstructed bridge deck
  addBox(bCw + 1.0, 0.06, 26.0, bCp, 0.08, -2.0, asphaltMat, { cast: false })
  for (let mp = BQ_BRIDGE.pMin + 2.0; mp < BQ_BRIDGE.pMax - 2.0; mp += 7.5) {
    addBox(3.4, 0.02, 0.16, mp, 0.125, -2.0, yellowLineMat, { cast: false })
    addBox(3.0, 0.02, 0.12, mp, 0.125, -8.5, whiteLineMat, { cast: false })
    addBox(3.0, 0.02, 0.12, mp, 0.125, 4.5, whiteLineMat, { cast: false })
  }

  // Bridge parapets: pink cantera base + black iron railing strictly along outer N/S edges.
  // Keep 2D colliders strictly CLEAR of the sunken BQ carriageway mouths so cars pass freely under the bridge!
  const addParapetAtQ = (q: number, p0: number, p1: number, withCollider = true) => {
    const len = p1 - p0
    const cp = (p0 + p1) / 2
    addBox(len, 0.94, 0.42, cp, 0.05 + 0.47, q, canteraMat, { stone: true })
    addBox(len + 0.08, 0.13, 0.58, cp, 0.05 + 0.94 + 0.065, q, pinkLightMat)
    addRailingAtQ(q, p0 + 0.2, p1 - 0.2, 0.05 + 1.07, 0.68)
    if (withCollider) addPolyCollider(p0, p1, q - 0.36, q + 0.36)
  }
  // North edge: open over both carriageway mouths so BQ traffic can dive under the bridge
  const nQ = BQ_BRIDGE.qMin
  const northOpenWestL = laneWestL(nQ) - 0.5
  const northOpenWestR = coreL(nQ)
  const northOpenEastL = coreR(nQ)
  const northOpenEastR = laneEastR(nQ) + 0.5
  addParapetAtQ(nQ + 0.3, BQ_BRIDGE.pMin + 0.3, northOpenWestL)
  addParapetAtQ(nQ + 0.3, northOpenWestR, northOpenEastL)
  addParapetAtQ(nQ + 0.3, northOpenEastR, BQ_BRIDGE.pMax - 0.3)
  // South edge: continuous overhead parapet above sunken BQ tunnel (NO 2D collider blocking the lanes below!)
  addParapetAtQ(BQ_BRIDGE.qMax - 0.3, BQ_BRIDGE.pMin + 0.3, BQ_ESPLANADE.pMin - 0.1, false)
  addParapetAtQ(BQ_BRIDGE.qMax - 0.3, BQ_ESPLANADE.pMax + 0.1, BQ_BRIDGE.pMax - 0.3, false)

  // -------------------------------------------------------------------------
  // 3. Central median under the bridge + diamond-paved esplanade with fountain
  // -------------------------------------------------------------------------
  // Solid median core between the carriageways under the bridge (follows the lane edges)
  const coreQs = sampleQs(BQ_HOLE.qMin, BQ_BRIDGE.qMax, 1.5)
  addStrip(coreQs, coreL, coreR, () => 0.0, pinkLightMat)
  addVStrip(coreQs, coreL, (q) => bqTrenchSurfaceY(q) - 0.02, () => 0.0, canteraMat)
  addVStrip(coreQs, coreR, (q) => bqTrenchSurfaceY(q) - 0.02, () => 0.0, canteraMat)
  // North of the bridge the median core is a landscaped island between the ramps
  const northIslandQs = sampleQs(BQ_HOLE.qMin + 0.3, BQ_BRIDGE.qMin - 0.3, 2)
  addStrip(northIslandQs, (q) => coreL(q) + 0.35, (q) => coreR(q) - 0.35, () => 0.06, grassMat)

  // Esplanade solid island from trench floor up to street level
  const eQ0 = BQ_ESPLANADE.qMin
  const eQ1 = BQ_ESPLANADE.qMax
  const eLen = eQ1 - eQ0
  const eCq = (eQ0 + eQ1) / 2
  const espTop = 0.125
  const eBoxL = -10.0
  const eBoxR = 8.45
  const eBoxW = eBoxR - eBoxL
  const eBoxP = (eBoxL + eBoxR) / 2
  addBox(eBoxW, espTop - BQ_FLOOR_Y, eLen, eBoxP, (espTop + BQ_FLOOR_Y) / 2, eCq, canteraMat, { stone: true, cast: false })
  // South abutment joining the esplanade to the south portal wall between the carriageways
  const abL = -11.95
  const abR = 7.55
  const abQ0 = eQ1
  const abQ1 = BQ_HOLE.qMax
  addBox(abR - abL, espTop - BQ_FLOOR_Y, abQ1 - abQ0, (abL + abR) / 2, (espTop + BQ_FLOOR_Y) / 2, (abQ0 + abQ1) / 2, canteraMat, { stone: true, cast: false })
  addBox(abR - abL + 0.16, 0.08, abQ1 - abQ0 + 0.1, (abL + abR) / 2, espTop + 0.04, (abQ0 + abQ1) / 2, pinkLightMat, { cast: false })
  for (const q of [64.7, 66.1, 67.3]) {
    const bush = new THREE.Mesh(new THREE.BoxGeometry(16.5, 0.55, 0.8), hedgeMat)
    bush.position.set((abL + abR) / 2, espTop + 0.08 + 0.275, q)
    frame.add(bush)
  }

  // Split central island colliders strictly NORTH and SOUTH of the Calzada bridge deck
  // so ZERO invisible 2D collider blocks east-west traffic across q ∈ [BQ_BRIDGE.qMin, BQ_BRIDGE.qMax]!
  const northMedianPolyLocal: Vec2[] = [
    [coreL(BQ_HOLE.qMin), BQ_HOLE.qMin],
    [coreL(BQ_BRIDGE.qMin - 0.5), BQ_BRIDGE.qMin - 0.5],
    [coreR(BQ_BRIDGE.qMin - 0.5), BQ_BRIDGE.qMin - 0.5],
    [coreR(BQ_HOLE.qMin), BQ_HOLE.qMin]
  ]
  addPolyColliderWorld(northMedianPolyLocal.map(([p, q]) => bqUnloc(p, q)))

  const southEsplanadePolyLocal: Vec2[] = [
    [eBoxL, eQ0 + 0.2],
    [eBoxL, eQ1],
    [abL, abQ0],
    [abL, abQ1],
    [abR, abQ1],
    [abR, abQ0],
    [eBoxR, eQ1],
    [eBoxR, eQ0 + 0.2]
  ]
  addPolyColliderWorld(southEsplanadePolyLocal.map(([p, q]) => bqUnloc(p, q)))

  // Diamond paving top
  const paveW = BQ_ESPLANADE.pMax - BQ_ESPLANADE.pMin
  const paveP = (BQ_ESPLANADE.pMin + BQ_ESPLANADE.pMax) / 2
  const paveTex = makeDiamondPavingTexture()
  paveTex.repeat.set(2, 5.6)
  const paveMat = new THREE.MeshStandardMaterial({ map: paveTex, roughness: 0.82, metalness: 0.02 })
  const pave = new THREE.Mesh(new THREE.PlaneGeometry(paveW - 0.2, eLen - 0.4), paveMat)
  pave.rotation.x = -Math.PI / 2
  pave.position.set(paveP, espTop + 0.022, eCq)
  pave.receiveShadow = true
  frame.add(pave)

  // Pink stone ledges between the box edge and the paving
  addBox(BQ_ESPLANADE.pMin - eBoxL, 0.06, eLen, (eBoxL + BQ_ESPLANADE.pMin) / 2, espTop + 0.015, eCq, pinkLightMat, { cast: false })
  addBox(eBoxR - BQ_ESPLANADE.pMax, 0.06, eLen, (BQ_ESPLANADE.pMax + eBoxR) / 2, espTop + 0.015, eCq, pinkLightMat, { cast: false })

  // Fillers between the esplanade box and the carriageway edges (top ledge + retaining face)
  const westFillL = (q: number) => laneWestR(q) + 0.14
  const westFillQs = sampleQs(eQ0, eQ1, 1.5)
  addStrip(westFillQs, westFillL, () => eBoxL, () => 0.125, pinkLightMat)
  addVStrip(westFillQs, westFillL, (q) => bqTrenchSurfaceY(q) - 0.02, () => 0.125, canteraMat)
  // Low hedge boxes along the west ledge
  for (let q = eQ0 + 4.2; q < eQ1 - 3; q += 6.6) {
    const pMid = (westFillL(q) + eBoxL) / 2 - 0.15
    const hw = Math.max(0.5, (eBoxL - westFillL(q)) * 0.55)
    const hedge = new THREE.Mesh(new THREE.BoxGeometry(hw, 0.42, 3.6), hedgeMat)
    hedge.position.set(pMid, 0.125 + 0.21, q)
    hedge.castShadow = true
    frame.add(hedge)
  }
  const eastFillR = (q: number) => laneEastL(q) - 0.14
  const eastFillEnd = 45
  if (eastFillR(eQ0) > eBoxR + 0.05) {
    const eqs = sampleQs(eQ0, eastFillEnd, 1.5).filter((q) => eastFillR(q) > eBoxR + 0.04)
    if (eqs.length > 1) {
      addStrip(eqs, () => eBoxR, eastFillR, () => 0.125, pinkLightMat)
      addVStrip(eqs, eastFillR, (q) => bqTrenchSurfaceY(q) - 0.02, () => 0.125, canteraMat)
    }
  }

  // Perimeter parapets on the esplanade (pink cantera + black iron railings) — open at the north
  // entrance from the Calzada bridge sidewalk, closed at the south end.
  for (const pEdge of [BQ_ESPLANADE.pMin, BQ_ESPLANADE.pMax]) {
    const inward = pEdge < paveP ? 1 : -1
    addBox(0.42, 0.58, eLen, pEdge + inward * 0.21, espTop + 0.29, eCq, canteraMat, { stone: true })
    addBox(0.58, 0.11, eLen + 0.08, pEdge + inward * 0.21, espTop + 0.58 + 0.055, eCq, pinkLightMat)
    addRailingAtP(pEdge + inward * 0.21, eQ0 + 0.3, eQ1 - 0.3, espTop + 0.69, 0.68)
  }
  {
    const qEdge = eQ1
    addBox(paveW, 0.58, 0.42, paveP, espTop + 0.29, qEdge - 0.21, canteraMat, { stone: true })
    addBox(paveW + 0.08, 0.11, 0.58, paveP, espTop + 0.58 + 0.055, qEdge - 0.21, pinkLightMat)
    addRailingAtQ(qEdge - 0.21, BQ_ESPLANADE.pMin + 0.3, BQ_ESPLANADE.pMax - 0.3, espTop + 0.69, 0.68)
  }
  // Light stone border bands along the long edges of the paving
  addBox(0.5, 0.05, eLen - 1.2, BQ_ESPLANADE.pMin + 0.85, espTop + 0.03, eCq, pinkLightMat, { cast: false })
  addBox(0.5, 0.05, eLen - 1.2, BQ_ESPLANADE.pMax - 0.85, espTop + 0.03, eCq, pinkLightMat, { cast: false })

  // Central circular plaza + cantera fountain with bronze statue
  const fP = paveP
  const fQ = 43.2
  const plazaDisc = new THREE.Mesh(new THREE.CylinderGeometry(5.7, 5.7, 0.06, 36), pinkLightMat)
  plazaDisc.position.set(fP, espTop + 0.05, fQ)
  plazaDisc.receiveShadow = true
  frame.add(plazaDisc)
  const ringMat = new THREE.MeshStandardMaterial({ color: 0xc9907f, roughness: 0.86 })
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.25, 4.5, 0.95, 20), ringMat)
  basin.position.set(fP, espTop + 0.1 + 0.475, fQ)
  basin.castShadow = true
  basin.receiveShadow = true
  frame.add(basin)
  const basinRim = new THREE.Mesh(new THREE.TorusGeometry(4.22, 0.24, 8, 28), pinkLightMat)
  basinRim.rotation.x = Math.PI / 2
  basinRim.position.set(fP, espTop + 1.07, fQ)
  frame.add(basinRim)
  const water = new THREE.Mesh(new THREE.CylinderGeometry(3.95, 3.95, 0.06, 28), waterMat)
  water.position.set(fP, espTop + 1.06, fQ)
  frame.add(water)
  const pedestal = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, 1.05, 12), canteraMat)
  pedestal.position.set(fP, espTop + 1.6, fQ)
  pedestal.castShadow = true
  frame.add(pedestal)
  const bowl = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 0.65, 0.55, 14), pinkLightMat)
  bowl.position.set(fP, espTop + 2.4, fQ)
  bowl.castShadow = true
  frame.add(bowl)
  const column = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.5, 2.9, 10), canteraMat)
  column.position.set(fP, espTop + 4.05, fQ)
  column.castShadow = true
  frame.add(column)
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.46, 1.55, 8), bronzeMat)
  torso.position.set(fP, espTop + 6.2, fQ)
  torso.castShadow = true
  frame.add(torso)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.3, 10, 8), bronzeMat)
  head.position.set(fP, espTop + 7.23, fQ)
  frame.add(head)
  const arm = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.15, 0.18), bronzeMat)
  arm.position.set(fP + 0.78, espTop + 6.75, fQ)
  arm.rotation.z = -0.95
  frame.add(arm)
  for (let k = 0; k < 10; k++) {
    const a = (k / 10) * Math.PI * 2
    const jet = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.08, 1.5, 5), jetMat)
    jet.position.set(fP + Math.cos(a) * 2.4, espTop + 2.0, fQ + Math.sin(a) * 2.4)
    frame.add(jet)
  }
  const centreJet = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 2.2, 6), jetMat)
  centreJet.position.set(fP, espTop + 3.8, fQ)
  frame.add(centreJet)

  // Helpers for trees / benches / lamps / gantries
  const addTree = (p: number, q: number, scale = 1, baseY = 0.15, planterW = 0) => {
    if (planterW > 0) {
      const pl = new THREE.Mesh(new THREE.BoxGeometry(planterW, 0.34, planterW), canteraMat)
      pl.position.set(p, baseY + 0.17, q)
      pl.castShadow = true
      pl.receiveShadow = true
      frame.add(pl)
      const hedge = new THREE.Mesh(new THREE.BoxGeometry(planterW * 0.72, 0.36, planterW * 0.72), hedgeMat)
      hedge.position.set(p, baseY + 0.34 + 0.18, q)
      frame.add(hedge)
    }
    const y0 = baseY + (planterW > 0 ? 0.4 : 0)
    const trunk = new THREE.Mesh(new THREE.CylinderGeometry(0.16 * scale, 0.26 * scale, 3.2 * scale, 7), trunkMat)
    trunk.position.set(p, y0 + 1.6 * scale, q)
    trunk.castShadow = true
    frame.add(trunk)
    const blobs: [number, number, number, number, THREE.Material][] = [
      [0, 4.25 * scale, 0, 2.15 * scale, leafMat],
      [1.05 * scale, 3.85 * scale, 0.55 * scale, 1.55 * scale, leafMat2],
      [-0.95 * scale, 3.9 * scale, -0.5 * scale, 1.5 * scale, leafMat],
      [0.15 * scale, 5.1 * scale, -0.2 * scale, 1.35 * scale, leafMat2]
    ]
    for (const [ox, oy, oz, r, m] of blobs) {
      const c = new THREE.Mesh(new THREE.IcosahedronGeometry(r, 1), m)
      c.position.set(p + ox, y0 + oy, q + oz)
      c.scale.set(1.12, 0.82, 1.08)
      c.castShadow = true
      frame.add(c)
    }
  }

  const benchSeatMat = new THREE.MeshStandardMaterial({ color: 0xd9c3ad, roughness: 0.85 })
  const addBench = (p: number, q: number, face: number, baseY = espTop + 0.03) => {
    const g = new THREE.Group()
    g.position.set(p, baseY, q)
    g.rotation.y = face
    const seat = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.12, 0.55), benchSeatMat)
    seat.position.y = 0.46
    seat.castShadow = false
    g.add(seat)
    for (const sx of [-0.72, 0.72]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.42, 0.48), pinkDarkMat)
      leg.position.set(sx, 0.21, 0)
      g.add(leg)
    }
    frame.add(g)
  }

  const addLamp = (p: number, q: number, baseY = espTop + 0.02, armDir = 1) => {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.12, 5.4, 8), darkSteel)
    pole.position.set(p, baseY + 2.7, q)
    pole.castShadow = true
    frame.add(pole)
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 1.5), darkSteel)
    arm.position.set(p, baseY + 5.38, q + armDir * 0.68)
    arm.rotation.x = armDir * 0.22
    frame.add(arm)
    const lantern = new THREE.Mesh(new THREE.SphereGeometry(0.26, 10, 8), lampGlowMat)
    lantern.position.set(p, baseY + 5.14, q + armDir * 1.32)
    frame.add(lantern)
    const cap = new THREE.Mesh(new THREE.ConeGeometry(0.33, 0.28, 8), darkSteel)
    cap.position.set(p, baseY + 5.47, q + armDir * 1.32)
    frame.add(cap)
  }

  // Trees & gardens on the esplanade
  const espTrees: [number, number, number][] = [
    [-7.45, 19.8, 0.92], [-7.45, 27.6, 0.98], [-7.45, 34.8, 0.88], [-7.45, 51.8, 1.0], [-7.45, 59.2, 0.94],
    [6.35, 20.4, 0.95], [6.35, 29.2, 0.9], [6.35, 36.2, 0.86], [6.35, 52.6, 1.0], [6.35, 60.0, 0.9]
  ]
  for (const [p, q, s] of espTrees) addTree(p, q, s, espTop, 2.1)
  // Low flower parterres flanking the north plaza
  for (const p of [-7.3, 6.2]) {
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.3, 4.6), hedgeMat)
    bed.position.set(p, espTop + 0.24, 24.2)
    bed.castShadow = true
    frame.add(bed)
    const flowers = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.12, 4.2), flowerMat)
    flowers.position.set(p, espTop + 0.45, 24.2)
    frame.add(flowers)
  }
  // Benches facing the fountain
  addBench(fP - 5.9, fQ - 4.2, Math.PI / 2)
  addBench(fP - 5.9, fQ + 4.4, Math.PI / 2)
  addBench(fP + 4.8, fQ - 4.0, -Math.PI / 2)
  addBench(fP + 4.8, fQ + 4.5, -Math.PI / 2)
  addBench(fP - 2.2, fQ + 7.6, Math.PI)
  addBench(fP + 1.4, fQ + 7.6, Math.PI)
  // Gooseneck lamps along the esplanade
  for (const q of [18.6, 31.0, 55.0, 61.2]) {
    addLamp(BQ_ESPLANADE.pMin + 0.72, q, espTop + 0.02, 1)
    addLamp(BQ_ESPLANADE.pMax - 0.72, q, espTop + 0.02, 1)
  }
  // Bollards at the north entrance from the bridge
  for (const p of [-6.2, -3.3, -0.5, 2.3, 5.2]) {
    const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.13, 0.86, 8), darkSteel)
    bol.position.set(p, espTop + 0.03 + 0.43, eQ0 + 1.1)
    bol.castShadow = true
    frame.add(bol)
  }
  // Ornamental urns near the bridge entrance
  for (const p of [BQ_ESPLANADE.pMin + 1.1, BQ_ESPLANADE.pMax - 1.1]) {
    const urn = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.35, 0.85, 10), pinkLightMat)
    urn.position.set(p, espTop + 0.03 + 0.43, eQ0 + 1.2)
    frame.add(urn)
    const bush = new THREE.Mesh(new THREE.IcosahedronGeometry(0.62, 1), leafMat2)
    bush.position.set(p, espTop + 0.03 + 1.15, eQ0 + 1.2)
    frame.add(bush)
  }

  // -------------------------------------------------------------------------
  // 4. Sidewalks, street trees, medians
  // -------------------------------------------------------------------------
  // West sidewalk strictly NORTH and SOUTH of the Calzada bridge deck (zero curb/hedge/tree blocking Calzada!)
  const westWalkQ0 = BQ_HOLE.qMin
  const westWalkQ1 = BQ_HOLE.qMax
  const bridgePadN = BQ_BRIDGE.qMin - 0.8
  const bridgePadS = BQ_BRIDGE.qMax + 0.8
  addBox(2.1, 0.14, bridgePadN - westWalkQ0, -24.95, 0.07, (westWalkQ0 + bridgePadN) / 2, pinkLightMat, { cast: false })
  addBox(2.1, 0.14, westWalkQ1 - bridgePadS, -24.95, 0.07, (bridgePadS + westWalkQ1) / 2, pinkLightMat, { cast: false })
  // East sidewalk (south of the bridge deck where the lateral widens)
  addBox(3.2, 0.14, 58.4, 23.4, 0.07, 38.8, pinkLightMat, { cast: false })
  for (let q = -54; q <= 62; q += 13) {
    if (q < bridgePadN - 2 || q > bridgePadS + 2) addTree(-24.95, q, 0.82, 0.1, 0)
    if (q >= bridgePadS + 2) addTree(22.85, q, 0.82, 0.1, 0)
  }
  // Small clipped hedges strictly outside the Calzada bridge mouth!
  for (let q0 = -34.5; q0 <= 58; q0 += 13) {
    if (q0 > bridgePadN - 4 && q0 < bridgePadS + 4) continue
    const wh = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.46, 6.5), hedgeMat)
    wh.position.set(-25.75, 0.34, q0)
    frame.add(wh)
  }
  for (const q0 of [22, 44, 58]) {
    const eh = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.46, 6.0), hedgeMat)
    eh.position.set(24.65, 0.34, q0)
    frame.add(eh)
  }

  // Trees and clipped hedges on the median island between the northern ramps
  for (let q = BQ_BRIDGE.qMin - 7; q > BQ_HOLE.qMin + 5; q -= 8.5) {
    const pC = (coreL(q) + coreR(q)) / 2
    addTree(pC, q, 0.82, 0.05, 0)
  }
  for (let q = BQ_BRIDGE.qMin - 3.2; q > BQ_HOLE.qMin + 4; q -= 8.5) {
    const pC = (coreL(q) + coreR(q)) / 2
    const bush = new THREE.Mesh(new THREE.BoxGeometry(4.0, 0.62, 2.2), hedgeMat)
    bush.position.set(pC, 0.37, q)
    bush.castShadow = true
    frame.add(bush)
  }

  // Tree-lined median north of the crossing (between diverging carriageways)
  const northQ0 = -118
  const northQ1 = BQ_HOLE.qMin - 0.25
  const medWestEdge = (q: number) => bqLaneCenter(q, -1) + BQ_LANE_HALF_W + 0.2
  const medEastEdge = (q: number) => bqLaneCenter(q, 1) - BQ_LANE_HALF_W - 0.2
  addStrip(sampleQs(northQ0, northQ1, 4), medWestEdge, medEastEdge, () => 0.08, grassMat)
  for (let q = -112; q < northQ1 - 4; q += 9.2) {
    const pC = (medWestEdge(q) + medEastEdge(q)) / 2
    const bush = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.7, 2.4), hedgeMat)
    bush.position.set(pC, 0.42, q)
    bush.castShadow = true
    frame.add(bush)
    if (Math.round((q + 112) / 9.2) % 2 === 0) addTree(pC, q + 2.6, 0.86, 0.08, 0)
  }

  // Tree-lined median south of the trench
  const southQ0 = BQ_HOLE.qMax + 0.25
  const southQ1 = 172
  addStrip(sampleQs(southQ0, southQ1, 5), medWestEdge, medEastEdge, () => 0.08, grassMat)
  for (let q = southQ0 + 5; q < southQ1 - 4; q += 10.5) {
    const pC = (medWestEdge(q) + medEastEdge(q)) / 2
    addTree(pC, q, 0.86, 0.08, 0)
  }

  // -------------------------------------------------------------------------
  // 5. Overhead green highway gantries + lateral street sign
  // -------------------------------------------------------------------------
  const addGantry = (
    p: number, qPost: number, qBoard: number, facePlusP: boolean,
    tex: THREE.CanvasTexture, boardW: number, boardH: number
  ) => {
    const g = new THREE.Group()
    g.position.set(p, 0, 0)
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.2, 6.7, 8), darkSteel)
    post.position.set(0, 3.35, qPost)
    post.castShadow = true
    g.add(post)
    const armLen = Math.abs(qBoard - qPost) + 1.4
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.24, armLen), darkSteel)
    arm.position.set(0, 6.45, (qBoard + qPost) / 2)
    g.add(arm)
    const signMat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.42 })
    const mats = facePlusP
      ? [signMat, darkSteel, darkSteel, darkSteel, darkSteel, darkSteel]
      : [darkSteel, signMat, darkSteel, darkSteel, darkSteel, darkSteel]
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.16, boardH, boardW), mats)
    board.position.set(0, 6.0, qBoard)
    g.add(board)
    frame.add(g)
  }
  const signWestApproach = makeSignTexture(
    [
      { text: 'MÉXICO  ↑   AEROPUERTO  →', size: 54 },
      { text: 'JURIQUILLA  ·  CALZADA DE LOS ARCOS', size: 42 }
    ],
    '#0c6b3b', 720, 220
  )
  addGantry(-78, 15.8, 7.2, false, signWestApproach, 8.6, 2.5)
  const signEastApproach = makeSignTexture(
    [
      { text: 'QUERÉTARO Centro  ↑   JURIQUILLA  →', size: 50 },
      { text: 'BLVD. BERNARDO QUINTANA', size: 46, color: '#f7e7a1' }
    ],
    '#0c6b3b', 760, 220
  )
  addGantry(72, -16.4, -8.2, true, signEastApproach, 8.8, 2.5)

  // Small green lateral street sign on the east Prol. Bernardo Quintana
  const lateralSign = makeSignTexture(
    [{ text: 'PROL. BERNARDO QUINTANA', size: 46 }, { text: 'LOS ARCOS  ·  CENTRO', size: 38 }],
    '#124c36', 520, 170
  )
  const latMat = new THREE.MeshStandardMaterial({ map: lateralSign, roughness: 0.45 })
  const lSignMesh = new THREE.Mesh(
    new THREE.BoxGeometry(4.4, 1.15, 0.13),
    [darkSteel, darkSteel, darkSteel, darkSteel, latMat, latMat]
  )
  lSignMesh.position.set(24.4, 4.5, -24.5)
  frame.add(lSignMesh)
  for (const pp of [22.7, 26.1]) {
    const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.1, 4.6, 6), darkSteel)
    post.position.set(pp, 2.3, -24.5)
    frame.add(post)
  }

  // Batch repeated static single-material meshes under `frame` to cut ~350+ draw calls to ~25.
  // Preserves exact local transforms, colliders, multi-material highway signs, and castShadow buckets.
  frame.updateMatrixWorld(true)
  const frameInv = new THREE.Matrix4().copy(frame.matrixWorld).invert()
  const relMat = new THREE.Matrix4()
  const tmpBox = new THREE.Box3()
  const tmpSize = new THREE.Vector3()
  type Bucket = { mat: THREE.Material; castShadow: boolean; receiveShadow: boolean; geos: THREE.BufferGeometry[]; meshes: THREE.Mesh[] }
  const buckets = new Map<string, Bucket>()
  const toVisit: THREE.Mesh[] = []
  frame.traverse((obj) => {
    if (obj instanceof THREE.Mesh && !Array.isArray(obj.material)) {
      toVisit.push(obj)
    }
  })
  for (const m of toVisit) {
    // Disable shadows on low/thin props (<0.5m height or thin posts/bollards <0.35m wide)
    if (m.castShadow) {
      m.geometry.computeBoundingBox()
      if (m.geometry.boundingBox) {
        tmpBox.copy(m.geometry.boundingBox).applyMatrix4(m.matrixWorld)
        tmpBox.getSize(tmpSize)
        if (tmpSize.y < 0.5 || (tmpSize.x < 0.35 && tmpSize.z < 0.35)) {
          m.castShadow = false
        }
      }
    }
    const mat = m.material as THREE.Material
    const hasUv = Boolean(m.geometry.getAttribute('uv'))
    const hasCol = Boolean(m.geometry.getAttribute('color'))
    const key = `${mat.uuid}|${m.castShadow ? 1 : 0}|${m.receiveShadow ? 1 : 0}|${hasUv ? 1 : 0}|${hasCol ? 1 : 0}`
    let b = buckets.get(key)
    if (!b) {
      b = { mat, castShadow: m.castShadow, receiveShadow: m.receiveShadow, geos: [], meshes: [] }
      buckets.set(key, b)
    }
    relMat.multiplyMatrices(frameInv, m.matrixWorld)
    const g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone()
    g.applyMatrix4(relMat)
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    for (const attrName of Object.keys(g.attributes)) {
      if (attrName !== 'position' && attrName !== 'normal' && attrName !== 'uv' && attrName !== 'color') {
        g.deleteAttribute(attrName)
      }
    }
    b.geos.push(g)
    b.meshes.push(m)
  }
  for (const b of buckets.values()) {
    if (b.meshes.length < 2) {
      for (const g of b.geos) g.dispose()
      continue
    }
    const merged = mergeGeometries(b.geos, false)
    for (const g of b.geos) g.dispose()
    if (!merged) continue
    merged.computeBoundingSphere()
    const mergedMesh = new THREE.Mesh(merged, b.mat)
    mergedMesh.castShadow = b.castShadow
    mergedMesh.receiveShadow = b.receiveShadow
    frame.add(mergedMesh)
    for (const old of b.meshes) {
      old.parent?.remove(old)
      old.geometry.dispose()
    }
  }
  // Drop now-empty wrapper groups (benches, gantries)
  for (let i = frame.children.length - 1; i >= 0; i--) {
    const ch = frame.children[i]
    if (ch instanceof THREE.Group && ch.children.length === 0) frame.remove(ch)
  }

  return group
}

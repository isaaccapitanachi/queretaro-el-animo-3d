import * as THREE from 'three'
import type { CityData, Vec2 } from './types'

export interface ColliderBox {
  minX: number
  maxX: number
  minZ: number
  maxZ: number
}

export interface CityWorld {
  group: THREE.Group
  buildingMat: THREE.MeshStandardMaterial
  lampGlowMat: THREE.MeshStandardMaterial
  aqueductGlowMat: THREE.MeshStandardMaterial
  aqueductLights: THREE.PointLight[]
  resolveCollision: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean }
  getNearestDistrict: (x: number, z: number) => string
}

// Deterministic hash for building colors & procedural variation
function hash2(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return s - Math.floor(s)
}

function createFacadeTextures(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 256
  const h = 256

  const diffCanvas = document.createElement('canvas')
  diffCanvas.width = w
  diffCanvas.height = h
  const dctx = diffCanvas.getContext('2d')!

  const emCanvas = document.createElement('canvas')
  emCanvas.width = w
  emCanvas.height = h
  const ectx = emCanvas.getContext('2d')!

  // Subtle warm stucco base (multiplied by vertex color)
  dctx.fillStyle = '#f2ede6'
  dctx.fillRect(0, 0, w, h)

  ectx.fillStyle = '#000000'
  ectx.fillRect(0, 0, w, h)

  // Subtle plaster grain
  for (let i = 0; i < 600; i++) {
    const gx = (i * 53) % w
    const gy = (i * 97) % h
    dctx.fillStyle = i % 2 === 0 ? 'rgba(0,0,0,0.035)' : 'rgba(255,255,255,0.045)'
    dctx.fillRect(gx, gy, 4, 3)
  }

  // Horizontal cornice / floor bands (2 floors per tile = ~6.8m)
  dctx.fillStyle = 'rgba(70, 50, 38, 0.14)'
  dctx.fillRect(0, 0, w, 6)
  dctx.fillRect(0, 126, w, 6)
  dctx.fillStyle = 'rgba(255, 250, 240, 0.25)'
  dctx.fillRect(0, 6, w, 3)
  dctx.fillRect(0, 132, w, 3)

  // Colonial tall rectangular windows with wrought-iron balcony lintels
  const cols = 4
  const rows = 2
  const cw = w / cols
  const rh = h / rows

  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const wx = c * cw + 16
      const wy = r * rh + 24
      const ww = cw - 32
      const wh = rh - 44

      // Cantera stone window trim
      dctx.fillStyle = 'rgba(130, 95, 78, 0.28)'
      dctx.fillRect(wx - 4, wy - 5, ww + 8, wh + 10)

      // Dark shuttered glass interior
      dctx.fillStyle = '#3b3735'
      dctx.fillRect(wx, wy, ww, wh)

      // Window muntins
      dctx.fillStyle = 'rgba(230, 220, 208, 0.35)'
      dctx.fillRect(wx + ww / 2 - 1, wy, 2, wh)
      dctx.fillRect(wx, wy + wh * 0.45, ww, 2)

      // Small iron balcony rail at bottom
      dctx.fillStyle = '#24201e'
      dctx.fillRect(wx - 3, wy + wh - 12, ww + 6, 3)

      // Warm lit window pattern for night (roughly 45% of windows lit)
      const litSeed = (r * 7 + c * 13) % 5
      if (litSeed === 0 || litSeed === 2) {
        ectx.fillStyle = litSeed === 0 ? '#ffcc75' : '#ffdf9e'
        ectx.fillRect(wx + 2, wy + 2, ww - 4, wh - 4)
      }
    }
  }

  const map = new THREE.CanvasTexture(diffCanvas)
  map.wrapS = THREE.RepeatWrapping
  map.wrapT = THREE.RepeatWrapping
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4

  const emissiveMap = new THREE.CanvasTexture(emCanvas)
  emissiveMap.wrapS = THREE.RepeatWrapping
  emissiveMap.wrapT = THREE.RepeatWrapping
  emissiveMap.colorSpace = THREE.SRGBColorSpace

  return { map, emissiveMap }
}

function createCanteraTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#c87f69'
  ctx.fillRect(0, 0, 256, 256)

  // Stone block ashlar courses (cantera rosa de Querétaro)
  const rowH = 32
  for (let row = 0; row < 8; row++) {
    const y = row * rowH
    const offset = (row % 2) * 32
    for (let col = -1; col < 5; col++) {
      const x = col * 64 + offset
      const shade = ((row * 17 + col * 31) & 15) - 8
      ctx.fillStyle = `rgb(${202 + shade}, ${126 + shade}, ${102 + Math.round(shade * 0.8)})`
      ctx.fillRect(x + 1, y + 1, 62, rowH - 2)
    }
    ctx.fillStyle = 'rgba(92, 46, 34, 0.25)'
    ctx.fillRect(0, y, 256, 2)
  }

  // Subtle mineral speckles
  for (let i = 0; i < 450; i++) {
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,230,215,0.12)' : 'rgba(80,38,28,0.12)'
    ctx.fillRect((i * 47) % 256, (i * 89) % 256, 3, 3)
  }

  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function createGroundTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 256
  c.height = 256
  const ctx = c.getContext('2d')!
  ctx.fillStyle = '#ddd2c2'
  ctx.fillRect(0, 0, 256, 256)
  for (let i = 0; i < 900; i++) {
    const x = (i * 37) % 256
    const y = (i * 73) % 256
    ctx.fillStyle = i % 2 === 0 ? 'rgba(130,115,98,0.07)' : 'rgba(255,250,240,0.08)'
    ctx.fillRect(x, y, 4, 4)
  }
  const tex = new THREE.CanvasTexture(c)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.repeat.set(95, 95)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

// Querétaro colonial facade palette
const QUERETARO_PALETTE = [
  new THREE.Color('#e6d7c3'), // blanco cal cálido
  new THREE.Color('#de9f84'), // cantera rosa suave
  new THREE.Color('#d47f63'), // terracota queretana
  new THREE.Color('#e6bd72'), // amarillo colonial
  new THREE.Color('#d9a46c'), // ocre barroco
  new THREE.Color('#ede4d5'), // crema antiguo
  new THREE.Color('#cf8e7a'), // rosa viejo
  new THREE.Color('#c9b39b'), // piedra arena
  new THREE.Color('#d8b08e'), // durazno colonial
  new THREE.Color('#b6c2c7')  // acento azul grisáceo moderno
]

function buildBuildingsMeshes(
  data: CityData,
  colliders: ColliderBox[],
  facadeTex: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture }
): { wallsMesh: THREE.Mesh; roofsMesh: THREE.Mesh; buildingMat: THREE.MeshStandardMaterial } {
  const wallPos: number[] = []
  const wallNorm: number[] = []
  const wallUv: number[] = []
  const wallCol: number[] = []

  const roofPos: number[] = []
  const roofNorm: number[] = []
  const roofCol: number[] = []

  const roofBase = new THREE.Color('#b86852')
  const tmpCol = new THREE.Color()

  for (const b of data.buildings) {
    const pts = b.p
    if (pts.length < 3) continue
    const h = b.h

    // Centroid for color hashing + bounding box for collision
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
    let cx = 0, cz = 0
    for (const [x, z] of pts) {
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
      cx += x
      cz += z
    }
    cx /= pts.length
    cz /= pts.length

    // Add to collision list (skip tiny sheds/kiosks < 3m)
    if (maxX - minX > 2.5 && maxZ - minZ > 2.5 && maxX - minX < 160 && maxZ - minZ < 160) {
      colliders.push({ minX: minX + 0.3, maxX: maxX - 0.3, minZ: minZ + 0.3, maxZ: maxZ - 0.3 })
    }

    // Choose authentic Querétaro color
    const rnd = hash2(cx * 0.13, cz * 0.17)
    if (b.t === 'chur' || b.t === 'cath') {
      tmpCol.set('#d5927c')
    } else if (b.t === 'civi' || b.t === 'publ' || b.t === 'gove') {
      tmpCol.set('#d8a888')
    } else {
      const idx = Math.floor(rnd * (QUERETARO_PALETTE.length - 0.01))
      tmpCol.copy(QUERETARO_PALETTE[idx])
      tmpCol.offsetHSL(0, (rnd - 0.5) * 0.05, (hash2(cz, cx) - 0.5) * 0.06)
    }

    // Check winding order (signed area in XZ)
    let signedArea = 0
    for (let i = 0; i < pts.length; i++) {
      const [x1, z1] = pts[i]
      const [x2, z2] = pts[(i + 1) % pts.length]
      signedArea += x1 * z2 - x2 * z1
    }
    // We want outward normals when walking edges
    const flip = signedArea > 0

    let uCursor = 0
    for (let i = 0; i < pts.length; i++) {
      const a = pts[i]
      const cPt = pts[(i + 1) % pts.length]
      const p0 = flip ? cPt : a
      const p1 = flip ? a : cPt

      const dx = p1[0] - p0[0]
      const dz = p1[1] - p0[1]
      const len = Math.hypot(dx, dz)
      if (len < 0.05) continue

      // Outward normal for (p0 -> p1) with Y up
      const nx = dz / len
      const nz = -dx / len

      const u0 = uCursor / 10.5
      const u1 = (uCursor + len) / 10.5
      uCursor += len
      const v1 = h / 6.8

      // Two triangles: (p0,0)-(p1,0)-(p1,h) and (p0,0)-(p1,h)-(p0,h)
      wallPos.push(
        p0[0], 0, p0[1],
        p1[0], 0, p1[1],
        p1[0], h, p1[1],
        p0[0], 0, p0[1],
        p1[0], h, p1[1],
        p0[0], h, p0[1]
      )
      for (let k = 0; k < 6; k++) {
        wallNorm.push(nx, 0, nz)
        wallCol.push(tmpCol.r, tmpCol.g, tmpCol.b)
      }
      wallUv.push(
        u0, 0,
        u1, 0,
        u1, v1,
        u0, 0,
        u1, v1,
        u0, v1
      )
    }

    // Triangulate roof polygon
    const contour = pts.map(([x, z]) => new THREE.Vector2(x, -z))
    const tris = THREE.ShapeUtils.triangulateShape(contour, [])
    const rShade = 0.88 + rnd * 0.22
    const rr = Math.min(1, roofBase.r * rShade)
    const rg = Math.min(1, roofBase.g * rShade)
    const rb = Math.min(1, roofBase.b * rShade)

    for (const [ia, ib, ic] of tris) {
      const va = pts[ia]
      const vb = pts[ib]
      const vc = pts[ic]
      // Ensure upward normal (+Y)
      const crossY = (vb[0] - va[0]) * (vc[1] - va[1]) - (vb[1] - va[1]) * (vc[0] - va[0])
      if (crossY < 0) {
        roofPos.push(va[0], h + 0.03, va[1], vb[0], h + 0.03, vb[1], vc[0], h + 0.03, vc[1])
      } else {
        roofPos.push(va[0], h + 0.03, va[1], vc[0], h + 0.03, vc[1], vb[0], h + 0.03, vb[1])
      }
      for (let k = 0; k < 3; k++) {
        roofNorm.push(0, 1, 0)
        roofCol.push(rr, rg, rb)
      }
    }
  }

  const wallGeo = new THREE.BufferGeometry()
  wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(wallPos, 3))
  wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(wallNorm, 3))
  wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(wallUv, 2))
  wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(wallCol, 3))

  const buildingMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facadeTex.map,
    emissive: new THREE.Color('#ffbd59'),
    emissiveMap: facadeTex.emissiveMap,
    emissiveIntensity: 0,
    roughness: 0.84,
    metalness: 0.04
  })

  const wallsMesh = new THREE.Mesh(wallGeo, buildingMat)
  wallsMesh.castShadow = true
  wallsMesh.receiveShadow = true

  const roofGeo = new THREE.BufferGeometry()
  roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(roofPos, 3))
  roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(roofNorm, 3))
  roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(roofCol, 3))

  const roofMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.9,
    metalness: 0.02
  })
  const roofsMesh = new THREE.Mesh(roofGeo, roofMat)
  roofsMesh.receiveShadow = true

  return { wallsMesh, roofsMesh, buildingMat }
}

function buildRoadsMeshes(data: CityData): THREE.Group {
  const group = new THREE.Group()

  const majorPos: number[] = []
  const minorPos: number[] = []
  const pedPos: number[] = []
  const dashPos: number[] = []

  const addRibbon = (target: number[], pts: Vec2[], halfW: number, y: number, addDashes: boolean) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i]
      const [x2, z2] = pts[i + 1]
      const dx = x2 - x1
      const dz = z2 - z1
      const len = Math.hypot(dx, dz)
      if (len < 0.2) continue
      const nx = (-dz / len) * halfW
      const nz = (dx / len) * halfW

      // Slight overlap at ends for clean corners
      const ox = (dx / len) * (halfW * 0.42)
      const oz = (dz / len) * (halfW * 0.42)

      const ax = x1 - ox, az = z1 - oz
      const bx = x2 + ox, bz = z2 + oz

      target.push(
        ax - nx, y, az - nz,
        bx - nx, y, bz - nz,
        bx + nx, y, bz + nz,
        ax - nx, y, az - nz,
        bx + nx, y, bz + nz,
        ax + nx, y, az + nz
      )

      if (addDashes && len > 8) {
        const ux = dx / len
        const uz = dz / len
        const dnx = -uz * 0.12
        const dnz = ux * 0.12
        for (let d = 2; d < len - 3; d += 9) {
          const sx = x1 + ux * d
          const sz = z1 + uz * d
          const ex = x1 + ux * Math.min(d + 3.8, len - 1)
          const ez = z1 + uz * Math.min(d + 3.8, len - 1)
          dashPos.push(
            sx - dnx, y + 0.025, sz - dnz,
            ex - dnx, y + 0.025, ez - dnz,
            ex + dnx, y + 0.025, ez + dnz,
            sx - dnx, y + 0.025, sz - dnz,
            ex + dnx, y + 0.025, ez + dnz,
            sx + dnx, y + 0.025, sz + dnz
          )
        }
      }
    }
  }

  for (const r of data.roads) {
    if (r.k === 'T' || r.k === 'P' || r.k === 'S') {
      addRibbon(majorPos, r.p, r.w * 0.52, 0.12, true)
    } else if (r.k === 'D') {
      addRibbon(pedPos, r.p, r.w * 0.48, 0.095, false)
    } else {
      addRibbon(minorPos, r.p, r.w * 0.48, 0.08, false)
    }
  }

  const makeMesh = (pos: number[], color: number, roughness: number, polyOffset: number) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.computeVertexNormals()
    const mat = new THREE.MeshStandardMaterial({
      color,
      roughness,
      metalness: 0.04,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: polyOffset,
      polygonOffsetUnits: polyOffset
    })
    const m = new THREE.Mesh(geo, mat)
    m.receiveShadow = true
    return m
  }

  group.add(makeMesh(majorPos, 0x3d4047, 0.88, -3)) // Asphalt avenues (Los Arcos, BQ, Constituyentes)
  group.add(makeMesh(minorPos, 0x766e65, 0.92, -2)) // Historic stone streets
  group.add(makeMesh(pedPos, 0xb29e89, 0.9, -2))    // Centro Histórico cantera pedestrian walkways

  const dashGeo = new THREE.BufferGeometry()
  dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashPos, 3))
  dashGeo.computeVertexNormals()
  const dashMat = new THREE.MeshBasicMaterial({
    color: 0xefe0b0,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  })
  group.add(new THREE.Mesh(dashGeo, dashMat))

  return group
}

function buildParksMesh(data: CityData): THREE.Group {
  const group = new THREE.Group()
  const grassPos: number[] = []
  const plazaPos: number[] = []

  for (const pk of data.parks) {
    if (pk.p.length < 3) continue
    const contour = pk.p.map(([x, z]) => new THREE.Vector2(x, -z))
    const tris = THREE.ShapeUtils.triangulateShape(contour, [])
    const target = pk.k === 'S' ? plazaPos : grassPos
    const y = pk.k === 'S' ? 0.075 : 0.045
    for (const [ia, ib, ic] of tris) {
      const va = pk.p[ia]
      const vb = pk.p[ib]
      const vc = pk.p[ic]
      const crossY = (vb[0] - va[0]) * (vc[1] - va[1]) - (vb[1] - va[1]) * (vc[0] - va[0])
      if (crossY < 0) {
        target.push(va[0], y, va[1], vb[0], y, vb[1], vc[0], y, vc[1])
      } else {
        target.push(va[0], y, va[1], vc[0], y, vc[1], vb[0], y, vb[1])
      }
    }
  }

  const makeFlat = (pos: number[], color: number, roughness: number) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    geo.computeVertexNormals()
    const m = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color, roughness, metalness: 0.02 }))
    m.receiveShadow = true
    return m
  }

  if (grassPos.length) group.add(makeFlat(grassPos, 0x6c8e58, 0.95))
  if (plazaPos.length) group.add(makeFlat(plazaPos, 0xcab69c, 0.88))

  return group
}

/**
 * Monumental 3D Acueducto de Querétaro (74 iconic cantera rosa arches along real OSM path)
 */
function buildAcueducto(
  data: CityData,
  canteraTex: THREE.CanvasTexture,
  colliders: ColliderBox[]
): { group: THREE.Group; glowMat: THREE.MeshStandardMaterial; lights: THREE.PointLight[] } {
  const group = new THREE.Group()
  const line = data.landmarks.acueducto_line
  if (line.length < 2) {
    return {
      group,
      glowMat: new THREE.MeshStandardMaterial({ color: 0xffd27a }),
      lights: []
    }
  }

  // Build dense cumulative length samples along the aqueduct polyline
  const segLens: number[] = []
  let totalLen = 0
  for (let i = 0; i < line.length - 1; i++) {
    const l = Math.hypot(line[i + 1][0] - line[i][0], line[i + 1][1] - line[i][1])
    segLens.push(l)
    totalLen += l
  }

  const sampleAt = (dist: number): { x: number; z: number; angle: number } => {
    let rem = Math.max(0, Math.min(totalLen, dist))
    for (let i = 0; i < segLens.length; i++) {
      if (rem <= segLens[i] || i === segLens.length - 1) {
        const t = segLens[i] > 0 ? rem / segLens[i] : 0
        const [x1, z1] = line[i]
        const [x2, z2] = line[i + 1]
        return {
          x: x1 + (x2 - x1) * t,
          z: z1 + (z2 - z1) * t,
          angle: Math.atan2(z2 - z1, x2 - x1)
        }
      }
      rem -= segLens[i]
    }
    return { x: line[0][0], z: line[0][1], angle: 0 }
  }

  const canteraMat = new THREE.MeshStandardMaterial({
    map: canteraTex,
    color: 0xf2c8b6,
    roughness: 0.8,
    metalness: 0.04
  })
  const corniceMat = new THREE.MeshStandardMaterial({
    color: 0xf0cbb8,
    roughness: 0.76
  })
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xffe09a,
    emissive: new THREE.Color('#ffae3d'),
    emissiveIntensity: 0,
    roughness: 0.25
  })

  const numArches = 74
  const bayLen = totalLen / numArches // ~18.7 m per bay
  const pierThick = 2.65
  const pierLen = 3.1
  const clearSpan = bayLen - pierLen // ~15.6 m clear opening (plenty of room for Bernardo Quintana!)
  const archRadius = clearSpan * 0.5

  // Helper to create one arch spandrel geometry for a given total bay height
  // We quantize heights to 1m steps so we only create ~18 unique ExtrudeGeometries!
  const spandrelCache = new Map<number, THREE.ExtrudeGeometry>()
  const getSpandrelGeo = (archCrownY: number) => {
    const key = Math.round(archCrownY)
    const cached = spandrelCache.get(key)
    if (cached) return cached

    // Spandrel extends from springline (crown - r) to top (crown + 2.6m)
    const r = Math.min(archRadius, Math.max(2.6, key * 0.42))
    const halfSpan = clearSpan * 0.5
    const topH = r + 2.5

    const shape = new THREE.Shape()
    shape.moveTo(-halfSpan - 0.3, 0)
    shape.lineTo(-halfSpan - 0.3, topH)
    shape.lineTo(halfSpan + 0.3, topH)
    shape.lineTo(halfSpan + 0.3, 0)
    // Semi-circular arch cutout along bottom
    const segs = 14
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI
      const ax = Math.cos(a) * halfSpan
      const ay = Math.sin(a) * r
      shape.lineTo(ax, ay)
    }
    shape.closePath()

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: pierThick - 0.25,
      bevelEnabled: false,
      curveSegments: 10
    })
    geo.translate(0, 0, -(pierThick - 0.25) * 0.5)
    // Normalize UVs for stone texture
    const uv = geo.attributes.uv
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * 0.14, uv.getY(i) * 0.14)
    }
    spandrelCache.set(key, geo)
    return geo
  }

  const lights: THREE.PointLight[] = []
  const bqPos = data.landmarks.bernardo_quintana_arcos

  for (let i = 0; i <= numArches; i++) {
    const dist = i * bayLen
    const pt = sampleAt(dist)
    const t = i / numArches

    // Realistic height profile of Acueducto de Querétaro:
    // ~8.5m near La Cruz/Mirador (t=0), soaring to 23m across valley & Bernardo Quintana (t=0.55..0.82), ~11m near east end
    const heightM = 7.5 + 15.8 * Math.sin(Math.pow(t, 0.85) * Math.PI * 0.92)

    // Pier pillar
    const pier = new THREE.Group()
    pier.position.set(pt.x, 0, pt.z)
    pier.rotation.y = -pt.angle

    // Stepped stone pedestal base
    const base = new THREE.Mesh(new THREE.BoxGeometry(pierLen + 0.8, 2.2, pierThick + 1.0), canteraMat)
    base.position.y = 1.1
    base.castShadow = true
    base.receiveShadow = true
    pier.add(base)

    // Main pier shaft
    const shaftH = heightM - 2.2
    const shaft = new THREE.Mesh(new THREE.BoxGeometry(pierLen, shaftH, pierThick), canteraMat)
    shaft.position.y = 2.2 + shaftH * 0.5
    shaft.castShadow = true
    shaft.receiveShadow = true
    pier.add(shaft)

    // Classic Querétaro tapered stone buttresses on both sides of tall piers
    if (heightM > 12) {
      for (const sz of [-1, 1]) {
        const buttress = new THREE.Mesh(new THREE.BoxGeometry(1.3, heightM * 0.56, 0.72), canteraMat)
        buttress.position.set(0, heightM * 0.28, sz * (pierThick * 0.5 + 0.32))
        pier.add(buttress)
      }
    }

    // Pier capital band
    const cap = new THREE.Mesh(new THREE.BoxGeometry(pierLen + 0.45, 0.55, pierThick + 0.45), corniceMat)
    cap.position.y = heightM - 0.1
    pier.add(cap)

    group.add(pier)

    // Add pier-only collider (NOT the open arch bay!) so player can drive right under Los Arcos!
    const distToBQ = Math.hypot(pt.x - bqPos[0], pt.z - bqPos[1])
    if (distToBQ > 14) {
      colliders.push({
        minX: pt.x - 1.7,
        maxX: pt.x + 1.7,
        minZ: pt.z - 1.7,
        maxZ: pt.z + 1.7
      })
    }

    // Arch bay spanning from pier i to pier i+1
    if (i < numArches) {
      const midDist = (i + 0.5) * bayLen
      const mid = sampleAt(midDist)
      const mt = (i + 0.5) / numArches
      const bayH = 7.5 + 15.8 * Math.sin(Math.pow(mt, 0.85) * Math.PI * 0.92)
      const archR = Math.min(archRadius, Math.max(2.6, Math.round(bayH) * 0.42))
      const springY = Math.max(2.4, bayH - archR - 2.3)

      const bay = new THREE.Group()
      bay.position.set(mid.x, 0, mid.z)
      bay.rotation.y = -mid.angle

      const spandrel = new THREE.Mesh(getSpandrelGeo(bayH), canteraMat)
      spandrel.position.y = springY
      spandrel.castShadow = true
      spandrel.receiveShadow = true
      bay.add(spandrel)

      // Top cornice & water channel parapet
      const topY = springY + archR + 2.5
      const cornice = new THREE.Mesh(new THREE.BoxGeometry(bayLen + 0.15, 0.55, pierThick + 0.5), corniceMat)
      cornice.position.y = topY + 0.25
      bay.add(cornice)

      const channel = new THREE.Mesh(new THREE.BoxGeometry(bayLen + 0.1, 0.9, pierThick - 0.5), canteraMat)
      channel.position.y = topY + 0.92
      bay.add(channel)

      // Architectural warm night uplight strip on inner arch soffit
      const glowBar = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.22, pierThick - 0.4), glowMat)
      glowBar.position.set(0, springY + archR - 0.18, 0)
      bay.add(glowBar)

      // Add real dynamic golden PointLights every 7th arch + right at Bernardo Quintana for dramatic night illumination
      const nearBQ = Math.hypot(mid.x - bqPos[0], mid.z - bqPos[1]) < 26
      if ((i % 7 === 3 || nearBQ) && lights.length < 11) {
        const pl = new THREE.PointLight(0xffb54c, 0, 72, 1.35)
        pl.position.set(mid.x, Math.max(6, springY + archR * 0.45), mid.z)
        group.add(pl)
        lights.push(pl)
      }

      group.add(bay)
    }
  }

  return { group, glowMat, lights }
}

/**
 * Iconic Querétaro Centro Histórico Landmarks
 */
function buildHistoricLandmarks(data: CityData, canteraTex: THREE.CanvasTexture): THREE.Group {
  const group = new THREE.Group()
  const lm = data.landmarks

  const canteraMat = new THREE.MeshStandardMaterial({ map: canteraTex, color: 0xd99982, roughness: 0.8 })
  const paleStone = new THREE.MeshStandardMaterial({ color: 0xe7d8c5, roughness: 0.82 })
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x47776c, roughness: 0.45, metalness: 0.35 })
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd6a63b, roughness: 0.32, metalness: 0.72 })
  const tileDomeMat = new THREE.MeshStandardMaterial({ color: 0xc97b42, roughness: 0.45, metalness: 0.12 })
  const blueTileMat = new THREE.MeshStandardMaterial({ color: 0x3b638f, roughness: 0.4, metalness: 0.15 })
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x26292b, roughness: 0.5, metalness: 0.65 })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x4ea3b8, roughness: 0.14, metalness: 0.15 })

  const addChurch = (
    x: number,
    z: number,
    opts: { naveW: number; naveL: number; towerH: number; domeColor: THREE.Material; rot?: number; buttresses?: boolean }
  ) => {
    const ch = new THREE.Group()
    ch.position.set(x, 0, z)
    ch.rotation.y = opts.rot ?? 0

    // Main nave
    const nave = new THREE.Mesh(new THREE.BoxGeometry(opts.naveW, 13, opts.naveL), canteraMat)
    nave.position.y = 6.5
    nave.castShadow = true
    nave.receiveShadow = true
    ch.add(nave)

    // Baroque front facade pediment
    const pediment = new THREE.Mesh(new THREE.CylinderGeometry(0, opts.naveW * 0.42, 4.5, 4), paleStone)
    pediment.rotation.y = Math.PI / 4
    pediment.position.set(0, 14.8, -opts.naveL * 0.45)
    ch.add(pediment)

    // Bell tower (campanario)
    const tower = new THREE.Mesh(new THREE.BoxGeometry(5.2, opts.towerH, 5.2), canteraMat)
    tower.position.set(opts.naveW * 0.45, opts.towerH * 0.5, -opts.naveL * 0.35)
    tower.castShadow = true
    ch.add(tower)

    const belfry = new THREE.Mesh(new THREE.BoxGeometry(4.0, 4.5, 4.0), paleStone)
    belfry.position.set(opts.naveW * 0.45, opts.towerH + 2.2, -opts.naveL * 0.35)
    ch.add(belfry)

    const spire = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5.2, 8), opts.domeColor)
    spire.position.set(opts.naveW * 0.45, opts.towerH + 7.0, -opts.naveL * 0.35)
    ch.add(spire)

    // Cupola / tiled dome
    const drum = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.8, 3.2, 12), paleStone)
    drum.position.set(0, 14.5, opts.naveL * 0.12)
    ch.add(drum)

    const dome = new THREE.Mesh(new THREE.SphereGeometry(4.5, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), opts.domeColor)
    dome.position.set(0, 16.0, opts.naveL * 0.12)
    dome.castShadow = true
    ch.add(dome)

    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 2.5, 8), goldMat)
    lantern.position.set(0, 21.4, opts.naveL * 0.12)
    ch.add(lantern)

    // Iconic Santa Rosa de Viterbo baroque flying buttresses (arbotantes)
    if (opts.buttresses) {
      for (const bz of [-8, 0, 8]) {
        const arc = new THREE.Mesh(new THREE.TorusGeometry(4.2, 0.72, 6, 12, Math.PI * 0.65), canteraMat)
        arc.position.set(-opts.naveW * 0.55, 7.5, bz)
        arc.rotation.z = -0.35
        ch.add(arc)
      }
    }

    group.add(ch)
  }

  // 1. Templo y Convento de la Santa Cruz (end of the Aqueduct!)
  addChurch(lm.cruz[0] + 18, lm.cruz[1] - 4, { naveW: 15, naveL: 30, towerH: 22, domeColor: tileDomeMat, rot: 0.25 })

  // 2. Templo de San Francisco (next to Jardín Zenea)
  addChurch(lm.jardin_zenea[0] + 38, lm.jardin_zenea[1] + 22, { naveW: 15, naveL: 28, towerH: 26, domeColor: blueTileMat, rot: -0.15 })

  // 3. Templo de Santa Rosa de Viterbo (with iconic flying buttresses!)
  addChurch(lm.santa_rosa[0], lm.santa_rosa[1], { naveW: 14, naveL: 30, towerH: 27, domeColor: blueTileMat, rot: 0.1, buttresses: true })

  // 4. Catedral de Querétaro (San Felipe Neri)
  addChurch(lm.catedral[0], lm.catedral[1], { naveW: 15, naveL: 28, towerH: 24, domeColor: tileDomeMat, rot: 0.05 })

  // 5. Jardín Zenea — iconic Victorian octagonal Kiosco
  const kiosco = new THREE.Group()
  kiosco.position.set(lm.jardin_zenea[0], 0.08, lm.jardin_zenea[1])
  const kBase = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.2, 1.5, 8), paleStone)
  kBase.position.y = 0.75
  kiosco.add(kBase)
  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2
    const col = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 4.2, 6), ironMat)
    col.position.set(Math.cos(a) * 4.8, 3.6, Math.sin(a) * 4.8)
    kiosco.add(col)
  }
  const kRoof = new THREE.Mesh(new THREE.ConeGeometry(6.2, 3.4, 8), copperMat)
  kRoof.position.y = 7.2
  kRoof.castShadow = true
  kiosco.add(kRoof)
  const kFinial = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 1.5, 6), goldMat)
  kFinial.position.y = 9.4
  kiosco.add(kFinial)
  group.add(kiosco)

  // 6. Plaza de Armas — Fuente del Marqués de la Villa del Villar del Águila
  const fountain = new THREE.Group()
  fountain.position.set(lm.plaza_armas[0], 0.08, lm.plaza_armas[1])
  const basin = new THREE.Mesh(new THREE.CylinderGeometry(4.4, 4.8, 0.85, 12), paleStone)
  basin.position.y = 0.42
  fountain.add(basin)
  const water = new THREE.Mesh(new THREE.CylinderGeometry(3.9, 3.9, 0.15, 12), waterMat)
  water.position.y = 0.78
  fountain.add(water)
  const ped = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.2, 3.6, 8), canteraMat)
  ped.position.y = 2.2
  fountain.add(ped)
  const statue = new THREE.Mesh(new THREE.CylinderGeometry(0.38, 0.55, 2.2, 8), ironMat)
  statue.position.y = 5.0
  fountain.add(statue)
  group.add(fountain)

  // 7. Monumento a la Corregidora (Jardín de la Corregidora)
  const corregidora = new THREE.Group()
  corregidora.position.set(lm.jardin_corregidora[0], 0.08, lm.jardin_corregidora[1])
  const cBase = new THREE.Mesh(new THREE.BoxGeometry(5.4, 2.4, 5.4), paleStone)
  cBase.position.y = 1.2
  corregidora.add(cBase)
  const cShaft = new THREE.Mesh(new THREE.CylinderGeometry(0.95, 1.25, 11.5, 10), paleStone)
  cShaft.position.y = 8.1
  cShaft.castShadow = true
  corregidora.add(cShaft)
  const cCap = new THREE.Mesh(new THREE.BoxGeometry(2.6, 0.9, 2.6), canteraMat)
  cCap.position.y = 14.2
  corregidora.add(cCap)
  const cFig = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.65, 3.2, 8), goldMat)
  cFig.position.y = 16.2
  corregidora.add(cFig)
  group.add(corregidora)

  // 8. Alameda Hidalgo — central sculptural pavilion & stone entrance arch
  const alamedaCenter = new THREE.Group()
  alamedaCenter.position.set(lm.alameda[0], 0.08, lm.alameda[1])
  const aRing = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 10.2, 0.6, 20), paleStone)
  aRing.position.y = 0.3
  alamedaCenter.add(aRing)
  const aWater = new THREE.Mesh(new THREE.CylinderGeometry(8.2, 8.2, 0.16, 20), waterMat)
  aWater.position.y = 0.56
  alamedaCenter.add(aWater)
  const aCol = new THREE.Mesh(new THREE.CylinderGeometry(1.0, 1.4, 7.5, 10), canteraMat)
  aCol.position.y = 4.2
  alamedaCenter.add(aCol)
  const aTop = new THREE.Mesh(new THREE.SphereGeometry(1.3, 12, 10), goldMat)
  aTop.position.y = 8.6
  alamedaCenter.add(aTop)
  group.add(alamedaCenter)

  // 9. Mirador de los Arcos stone balcony terrace
  const mirador = new THREE.Group()
  mirador.position.set(lm.mirador[0], 0, lm.mirador[1])
  const mDeck = new THREE.Mesh(new THREE.CylinderGeometry(9, 10, 1.1, 16), paleStone)
  mDeck.position.y = 0.55
  mirador.add(mDeck)
  const mPillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.6, 0.9), canteraMat)
  mPillar.position.set(6.5, 1.8, 0)
  mirador.add(mPillar)
  group.add(mirador)

  return group
}

function buildTreesAndLamps(data: CityData): { group: THREE.Group; lampGlowMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group()

  // Collect tree positions: OSM tree nodes + rich foliage inside parks + Calzada de los Arcos boulevards
  const treePoints: { x: number; z: number; scale: number; jacaranda: boolean }[] = []

  for (const [x, z] of data.trees) {
    treePoints.push({ x, z, scale: 0.85 + hash2(x, z) * 0.45, jacaranda: hash2(z, x) > 0.72 })
  }

  // Populate parks with lush trees (especially Alameda Hidalgo, Jardín Zenea, Plaza de Armas, Guerrero, Carretas)
  const addParkCluster = (cx: number, cz: number, rx: number, rz: number, count: number, jacRatio = 0.25) => {
    for (let i = 0; i < count; i++) {
      const a = hash2(cx + i * 3.1, cz - i * 1.7) * Math.PI * 2
      const r = Math.sqrt(hash2(cz + i * 2.3, cx + i * 5.9))
      const x = cx + Math.cos(a) * rx * r
      const z = cz + Math.sin(a) * rz * r
      // Leave central fountain/kiosco clear
      if (Math.hypot(x - cx, z - cz) < 12) continue
      treePoints.push({
        x,
        z,
        scale: 0.9 + hash2(x, z) * 0.65,
        jacaranda: hash2(x * 1.7, z * 1.3) < jacRatio
      })
    }
  }

  const lm = data.landmarks
  // Keep streets and key spawn viewpoints unobstructed by trees
  const blockedSpots: [number, number, number][] = [
    [984.7, -139.0, 18],
    [lm.bernardo_quintana_arcos[0], lm.bernardo_quintana_arcos[1], 42],
    [499.3, -1.1, 18],
    [92.1, 26.8, 16],
    [-461.1, -13.1, 18],
    [-771.8, 4.9, 20],
    [-304.9, 734.6, 18],
    [-61.1, -632.3, 18]
  ]
  const isClearOfRoads = (tx: number, tz: number) => {
    for (const [bx, bz, br] of blockedSpots) {
      if (Math.hypot(tx - bx, tz - bz) < br) return false
    }
    for (const r of data.roads) {
      const minClear = r.w * 0.5 + 3.2
      const pts = r.p
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, z1] = pts[i]
        const [x2, z2] = pts[i + 1]
        // Fast AABB reject
        if (tx < Math.min(x1, x2) - minClear || tx > Math.max(x1, x2) + minClear) continue
        if (tz < Math.min(z1, z2) - minClear || tz > Math.max(z1, z2) + minClear) continue
        const dx = x2 - x1
        const dz = z2 - z1
        const l2 = dx * dx + dz * dz
        const t = l2 > 1e-4 ? Math.max(0, Math.min(1, ((tx - x1) * dx + (tz - z1) * dz) / l2)) : 0
        if (Math.hypot(tx - (x1 + t * dx), tz - (z1 + t * dz)) < minClear) return false
      }
    }
    return true
  }

  addParkCluster(lm.alameda[0], lm.alameda[1], 148, 138, 155, 0.28)
  addParkCluster(lm.jardin_zenea[0], lm.jardin_zenea[1], 28, 30, 18, 0.38)
  addParkCluster(lm.plaza_armas[0], lm.plaza_armas[1], 28, 28, 16, 0.32)
  addParkCluster(lm.jardin_guerrero[0], lm.jardin_guerrero[1], 32, 32, 20, 0.35)
  addParkCluster(lm.jardin_corregidora[0], lm.jardin_corregidora[1], 22, 22, 14, 0.4)

  // Trees lining Calzada de los Arcos median / sidewalks
  const aq = lm.acueducto_line
  if (aq.length >= 3) {
    const [x1, z1] = aq[1]
    const [x2, z2] = aq[2]
    const dx = x2 - x1
    const dz = z2 - z1
    const len = Math.hypot(dx, dz)
    const nx = -dz / len
    const nz = dx / len
    for (let d = 30; d < len - 30; d += 36) {
      const bx = x1 + (dx / len) * d
      const bz = z1 + (dz / len) * d
      if (Math.hypot(bx - lm.bernardo_quintana_arcos[0], bz - lm.bernardo_quintana_arcos[1]) < 48) continue
      for (const side of [-20, 19]) {
        treePoints.push({
          x: bx + nx * side,
          z: bz + nz * side,
          scale: 0.8 + hash2(bx, side) * 0.4,
          jacaranda: hash2(d, side) < 0.36
        })
      }
    }
  }

  const safeTrees = treePoints.filter((t) => isClearOfRoads(t.x, t.z))

  // Instanced trunks + lush green foliage + purple Jacaranda blooms!
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.28, 3.4, 6)
  trunkGeo.translate(0, 1.7, 0)
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6b4e38, roughness: 0.92 })

  const crownGeo = new THREE.DodecahedronGeometry(2.35, 1)
  crownGeo.translate(0, 4.9, 0)

  const greenTrees = safeTrees.filter((t) => !t.jacaranda)
  const jacTrees = safeTrees.filter((t) => t.jacaranda)

  const dummy = new THREE.Object3D()

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, safeTrees.length)
  trunkInst.castShadow = true
  safeTrees.forEach((t, i) => {
    dummy.position.set(t.x, 0, t.z)
    dummy.rotation.set(0, hash2(t.x, t.z) * Math.PI * 2, 0)
    dummy.scale.set(t.scale, t.scale, t.scale)
    dummy.updateMatrix()
    trunkInst.setMatrixAt(i, dummy.matrix)
  })
  group.add(trunkInst)

  const greenMat = new THREE.MeshStandardMaterial({ color: 0x5c8f4b, roughness: 0.86 })
  const greenInst = new THREE.InstancedMesh(crownGeo, greenMat, greenTrees.length)
  greenInst.castShadow = true
  greenInst.receiveShadow = true
  const gCol = new THREE.Color()
  greenTrees.forEach((t, i) => {
    dummy.position.set(t.x, 0, t.z)
    dummy.rotation.set(0, hash2(t.z, t.x) * Math.PI, 0)
    dummy.scale.set(t.scale * 1.05, t.scale * 0.92, t.scale * 1.05)
    dummy.updateMatrix()
    greenInst.setMatrixAt(i, dummy.matrix)
    gCol.set('#5c8f4b').offsetHSL((hash2(t.x, t.z) - 0.5) * 0.04, 0, (hash2(t.z, t.x) - 0.5) * 0.08)
    greenInst.setColorAt(i, gCol)
  })
  group.add(greenInst)

  // Signature Querétaro spring Jacarandas!
  const jacMat = new THREE.MeshStandardMaterial({ color: 0xa97be0, roughness: 0.82 })
  const jacInst = new THREE.InstancedMesh(crownGeo, jacMat, jacTrees.length)
  jacInst.castShadow = true
  jacInst.receiveShadow = true
  jacTrees.forEach((t, i) => {
    dummy.position.set(t.x, 0, t.z)
    dummy.rotation.set(0, hash2(t.x, t.z) * Math.PI, 0)
    dummy.scale.set(t.scale * 1.08, t.scale * 0.88, t.scale * 1.08)
    dummy.updateMatrix()
    jacInst.setMatrixAt(i, dummy.matrix)
  })
  group.add(jacInst)

  // Colonial streetlamps along main routes & plazas
  const lampPoints: Vec2[] = []
  if (aq.length >= 3) {
    const [x1, z1] = aq[1]
    const [x2, z2] = aq[2]
    const dx = x2 - x1
    const dz = z2 - z1
    const len = Math.hypot(dx, dz)
    const nx = -dz / len
    const nz = dx / len
    for (let d = 18; d < len - 18; d += 38) {
      const bx = x1 + (dx / len) * d
      const bz = z1 + (dz / len) * d
      lampPoints.push([bx + nx * 14, bz + nz * 14])
      lampPoints.push([bx - nx * 15, bz - nz * 15])
    }
  }
  // Ring of colonial lamps around Plaza de Armas & Jardín Zenea
  for (const [cx, cz, rad] of [
    [lm.plaza_armas[0], lm.plaza_armas[1], 24],
    [lm.jardin_zenea[0], lm.jardin_zenea[1], 28],
    [lm.cruz[0], lm.cruz[1], 22]
  ] as [number, number, number][]) {
    for (let i = 0; i < 8; i++) {
      const a = (i / 8) * Math.PI * 2
      lampPoints.push([cx + Math.cos(a) * rad, cz + Math.sin(a) * rad])
    }
  }

  const poleGeo = new THREE.CylinderGeometry(0.08, 0.14, 5.4, 6)
  poleGeo.translate(0, 2.7, 0)
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x242628, roughness: 0.6, metalness: 0.6 })
  const poleInst = new THREE.InstancedMesh(poleGeo, poleMat, lampPoints.length)

  const bulbGeo = new THREE.SphereGeometry(0.34, 8, 6)
  bulbGeo.translate(0, 5.55, 0)
  const lampGlowMat = new THREE.MeshStandardMaterial({
    color: 0xfff2cc,
    emissive: new THREE.Color('#ffbd54'),
    emissiveIntensity: 0.15,
    roughness: 0.2
  })
  const bulbInst = new THREE.InstancedMesh(bulbGeo, lampGlowMat, lampPoints.length)

  lampPoints.forEach(([x, z], i) => {
    dummy.position.set(x, 0, z)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    poleInst.setMatrixAt(i, dummy.matrix)
    bulbInst.setMatrixAt(i, dummy.matrix)
  })
  group.add(poleInst, bulbInst)

  return { group, lampGlowMat }
}

/**
 * Distant surrounding hills (Cerro del Cimatario to the south, Loma de la Cañada to the east)
 */
function buildDistantHorizon(): THREE.Group {
  const group = new THREE.Group()
  const hillMat = new THREE.MeshStandardMaterial({
    color: 0xb99e82,
    roughness: 0.96,
    metalness: 0
  })

  const hills: [number, number, number, number][] = [
    [250, 2550, 900, 195],   // Cerro del Cimatario (South!)
    [-1100, 2350, 720, 125],
    [2650, -900, 680, 145],  // Lomas de La Cañada / Hércules (East)
    [2350, 1100, 650, 110],
    [-2550, -1450, 700, 115],
    [150, -2350, 820, 120]
  ]

  for (const [x, z, r, h] of hills) {
    const geo = new THREE.ConeGeometry(r, h, 14)
    geo.scale(1.4, 1, 0.85)
    const mesh = new THREE.Mesh(geo, hillMat)
    mesh.position.set(x, h * 0.42 - 12, z)
    group.add(mesh)
  }
  return group
}

export function buildCity(data: CityData): CityWorld {
  const group = new THREE.Group()
  const colliders: ColliderBox[] = []

  // Base terrain plane
  const groundTex = createGroundTexture()
  const ground = new THREE.Mesh(
    new THREE.PlaneGeometry(7600, 7600),
    new THREE.MeshStandardMaterial({ map: groundTex, color: 0xe6dac9, roughness: 0.96, metalness: 0 })
  )
  ground.rotation.x = -Math.PI / 2
  ground.receiveShadow = true
  group.add(ground)

  const facadeTex = createFacadeTextures()
  const canteraTex = createCanteraTexture()

  const { wallsMesh, roofsMesh, buildingMat } = buildBuildingsMeshes(data, colliders, facadeTex)
  group.add(wallsMesh, roofsMesh)

  group.add(buildParksMesh(data))
  group.add(buildRoadsMeshes(data))

  const acueducto = buildAcueducto(data, canteraTex, colliders)
  group.add(acueducto.group)

  group.add(buildHistoricLandmarks(data, canteraTex))

  const foliage = buildTreesAndLamps(data)
  group.add(foliage.group)
  group.add(buildDistantHorizon())

  // Build fast 2D spatial hash for smooth 60fps building collisions
  const CELL = 40
  const grid = new Map<string, ColliderBox[]>()
  for (const box of colliders) {
    const x0 = Math.floor(box.minX / CELL)
    const x1 = Math.floor(box.maxX / CELL)
    const z0 = Math.floor(box.minZ / CELL)
    const z1 = Math.floor(box.maxZ / CELL)
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`
        let arr = grid.get(key)
        if (!arr) {
          arr = []
          grid.set(key, arr)
        }
        arr.push(box)
      }
    }
  }

  const resolveCollision = (x: number, z: number, radius: number) => {
    let rx = x
    let rz = z
    let hit = false

    const gx0 = Math.floor((rx - radius) / CELL)
    const gx1 = Math.floor((rx + radius) / CELL)
    const gz0 = Math.floor((rz - radius) / CELL)
    const gz1 = Math.floor((rz + radius) / CELL)

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const list = grid.get(`${gx},${gz}`)
        if (!list) continue
        for (const box of list) {
          const closestX = Math.max(box.minX, Math.min(rx, box.maxX))
          const closestZ = Math.max(box.minZ, Math.min(rz, box.maxZ))
          const dx = rx - closestX
          const dz = rz - closestZ
          const d2 = dx * dx + dz * dz
          if (d2 < radius * radius) {
            hit = true
            if (d2 > 1e-6) {
              const d = Math.sqrt(d2)
              const push = radius - d
              rx += (dx / d) * push
              rz += (dz / d) * push
            } else {
              // Inside box fallback: push out along nearest edge
              const dl = Math.abs(rx - box.minX)
              const dr = Math.abs(box.maxX - rx)
              const dt = Math.abs(rz - box.minZ)
              const db = Math.abs(box.maxZ - rz)
              const m = Math.min(dl, dr, dt, db)
              if (m === dl) rx = box.minX - radius
              else if (m === dr) rx = box.maxX + radius
              else if (m === dt) rz = box.minZ - radius
              else rz = box.maxZ + radius
            }
          }
        }
      }
    }

    // Soft perimeter boundary
    rx = Math.max(-1480, Math.min(1820, rx))
    rz = Math.max(-860, Math.min(920, rz))

    return { x: rx, z: rz, hit }
  }

  const lm = data.landmarks
  const namedZones: { name: string; x: number; z: number }[] = [
    { name: 'Blvd. Bernardo Quintana · Los Arcos', x: lm.bernardo_quintana_arcos[0], z: lm.bernardo_quintana_arcos[1] },
    { name: 'Calzada de los Arcos · Acueducto', x: 1020, z: -175 },
    { name: 'Mirador de los Arcos · Loma de Sangremal', x: lm.mirador[0], z: lm.mirador[1] },
    { name: 'Templo de la Cruz · Plaza Fundadores', x: lm.cruz[0], z: lm.cruz[1] },
    { name: 'Plaza de Armas · Centro Histórico', x: lm.plaza_armas[0], z: lm.plaza_armas[1] },
    { name: 'Jardín Zenea · Templo de San Francisco', x: lm.jardin_zenea[0], z: lm.jardin_zenea[1] },
    { name: 'Jardín de la Corregidora', x: lm.jardin_corregidora[0], z: lm.jardin_corregidora[1] },
    { name: 'Teatro de la República · Centro', x: lm.teatro_republica[0], z: lm.teatro_republica[1] },
    { name: 'Alameda Hidalgo · Av. Constituyentes', x: lm.alameda[0], z: lm.alameda[1] },
    { name: 'Mercado de la Cruz · Barrio de la Cruz', x: lm.mercado_cruz[0], z: lm.mercado_cruz[1] },
    { name: 'Templo de Santa Rosa de Viterbo', x: lm.santa_rosa[0], z: lm.santa_rosa[1] },
    { name: 'Jardín Guerrero · Centro Histórico', x: lm.jardin_guerrero[0], z: lm.jardin_guerrero[1] },
    { name: 'Catedral de Querétaro', x: lm.catedral[0], z: lm.catedral[1] },
    { name: 'Av. Constituyentes · Carretas', x: 960, z: 540 }
  ]

  const getNearestDistrict = (x: number, z: number) => {
    let best = namedZones[0].name
    let bestD = Infinity
    for (const zItem of namedZones) {
      const d = Math.hypot(x - zItem.x, z - zItem.z)
      if (d < bestD) {
        bestD = d
        best = zItem.name
      }
    }
    return best
  }

  return {
    group,
    buildingMat,
    lampGlowMat: foliage.lampGlowMat,
    aqueductGlowMat: acueducto.glowMat,
    aqueductLights: acueducto.lights,
    resolveCollision,
    getNearestDistrict
  }
}

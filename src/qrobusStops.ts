import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { QrobusStop, QrobusStopsData } from './types'
import { applyPs1Filter } from './ps1Textures'

/**
 * Real QroBus stops from the official AMEQ GTFS feed (see scripts/build_qrobus_stops.py).
 * Batched into 3 textures (2 dynamic atlases + 1 shared bus pictogram) and ~6 draw calls
 * total across all 74 stops, with 1 instanced roof shadow draw.
 */
export interface QrobusStopsWorld {
  group: THREE.Group
}

const SHELTER_LEN = 5.0 // along the road (local X)
const SHELTER_DEPTH = 1.6 // local Z; open front faces +Z (the road)
const SHELTER_H = 2.6

function makeBusSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#2456b8'
  ctx.fillRect(0, 0, 128, 128)
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 5
  ctx.strokeRect(4, 4, 120, 120)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(28, 22, 72, 66, 10)
  ctx.fill()
  ctx.fillStyle = '#2456b8'
  ctx.beginPath()
  ctx.roundRect(38, 32, 52, 24, 5)
  ctx.fill()
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(44, 76, 7, 0, Math.PI * 2)
  ctx.arc(84, 76, 7, 0, Math.PI * 2)
  ctx.fill()
  ctx.fillRect(34, 96, 60, 6)

  const tex = new THREE.CanvasTexture(canvas)
  applyPs1Filter(tex)
  return tex
}

interface AtlasResult {
  texture: THREE.CanvasTexture
  cols: number
  rows: number
  atlasW: number
  atlasH: number
  cellW: number
  cellH: number
}

function makeRoutePanelAtlas(stops: QrobusStop[]): AtlasResult {
  const cols = 3
  const rows = Math.max(1, Math.ceil(stops.length / cols))
  const cellW = 340
  const cellH = 40
  // Power-of-two canvas keeps mipmaps/PS1 NearestFilter crisp without resize artifacts
  const atlasW = 1024
  const atlasH = Math.pow(2, Math.ceil(Math.log2(Math.max(1, rows * cellH))))
  const canvas = document.createElement('canvas')
  canvas.width = atlasW
  canvas.height = atlasH
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f4f6f4'
  ctx.fillRect(0, 0, atlasW, atlasH)

  stops.forEach((stop, i) => {
    const col = i % cols
    const row = Math.floor(i / cols)
    const ox = col * cellW
    const oy = row * cellH
    ctx.save()
    ctx.beginPath()
    ctx.rect(ox, oy, cellW, cellH)
    ctx.clip()

    ctx.fillStyle = '#f4f6f4'
    ctx.fillRect(ox, oy, cellW, cellH)
    // Blue block with mini bus glyph at the left end
    ctx.fillStyle = '#2456b8'
    ctx.fillRect(ox, oy, 44, cellH)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.roundRect(ox + 11, oy + 8, 22, 18, 3)
    ctx.fill()
    ctx.fillStyle = '#2456b8'
    ctx.fillRect(ox + 15, oy + 12, 14, 6)
    ctx.fillStyle = '#ffffff'
    ctx.beginPath()
    ctx.arc(ox + 16, oy + 23, 2, 0, Math.PI * 2)
    ctx.arc(ox + 28, oy + 23, 2, 0, Math.PI * 2)
    ctx.fill()

    const routesText = stop.routes.join('   ')
    ctx.fillStyle = '#1c2733'
    ctx.textBaseline = 'middle'
    let size = 21
    ctx.font = `800 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
    while (ctx.measureText(routesText).width > cellW - 60 && size > 9) {
      size -= 1
      ctx.font = `800 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
    }
    ctx.fillText(routesText, ox + 52, oy + cellH * 0.52)
    ctx.restore()
  })

  const texture = new THREE.CanvasTexture(canvas)
  applyPs1Filter(texture)
  return { texture, cols, rows, atlasW, atlasH, cellW, cellH }
}

function makeCodePlateAtlas(stops: QrobusStop[]): AtlasResult {
  const cols = 8
  const rows = Math.max(1, Math.ceil(stops.length / cols))
  const cellW = 128
  const cellH = 48
  const atlasW = 1024
  const atlasH = Math.pow(2, Math.ceil(Math.log2(Math.max(1, rows * cellH))))
  const canvas = document.createElement('canvas')
  canvas.width = atlasW
  canvas.height = atlasH
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#eef1ee'
  ctx.fillRect(0, 0, atlasW, atlasH)

  stops.forEach((stop, i) => {
    const col = i % cols
    const row = Math.floor(i / cols)
    const ox = col * cellW
    const oy = row * cellH
    ctx.fillStyle = '#eef1ee'
    ctx.fillRect(ox, oy, cellW, cellH)
    ctx.strokeStyle = '#5a665e'
    ctx.lineWidth = 3
    ctx.strokeRect(ox + 2, oy + 2, cellW - 4, cellH - 4)
    ctx.fillStyle = '#17301f'
    ctx.font = '800 24px "Plus Jakarta Sans", Arial, sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(stop.code, ox + cellW * 0.5, oy + 25)
  })

  const texture = new THREE.CanvasTexture(canvas)
  applyPs1Filter(texture)
  return { texture, cols, rows, atlasW, atlasH, cellW, cellH }
}

/** Create a front+back quad pair positioned at local center (0,0,0), thickness d, mapped to UV rect. */
function makeDoubleFaceGeometry(
  w: number,
  h: number,
  halfD: number,
  u0: number,
  v0: number,
  u1: number,
  v1: number
): THREE.BufferGeometry {
  const hw = w * 0.5
  const hh = h * 0.5
  // Front (+Z) and back (-Z, facing away so text reads left-to-right on both sides)
  const positions = new Float32Array([
    // Front (+Z)
    -hw, -hh, halfD,  hw, -hh, halfD,  hw, hh, halfD,
    -hw, -hh, halfD,  hw, hh, halfD,  -hw, hh, halfD,
    // Back (-Z)
    hw, -hh, -halfD, -hw, -hh, -halfD, -hw, hh, -halfD,
    hw, -hh, -halfD, -hw, hh, -halfD,  hw, hh, -halfD
  ])
  const normals = new Float32Array([
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, 1,  0, 0, 1,  0, 0, 1,
    0, 0, -1, 0, 0, -1, 0, 0, -1,
    0, 0, -1, 0, 0, -1, 0, 0, -1
  ])
  const uvs = new Float32Array([
    u0, v0,  u1, v0,  u1, v1,
    u0, v0,  u1, v1,  u0, v1,
    u0, v0,  u1, v0,  u1, v1,
    u0, v0,  u1, v1,  u0, v1
  ])
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  return geo
}

function normalizedClone(src: THREE.BufferGeometry, m: THREE.Matrix4): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone()
  g.applyMatrix4(m)
  if (!g.getAttribute('normal')) g.computeVertexNormals()
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') g.deleteAttribute(key)
  }
  return g
}

export function buildQrobusStops(
  data: QrobusStopsData,
  sampleY: (x: number, z: number) => number
): QrobusStopsWorld {
  const group = new THREE.Group()
  group.name = 'qrobus-stops'

  const stops = data.stops
  if (stops.length === 0) return { group }

  const blackMat = new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 0.6, metalness: 0.45 })
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b7370, roughness: 0.5, metalness: 0.6 })

  const busTex = makeBusSignTexture()
  const busFaceMat = new THREE.MeshStandardMaterial({
    map: busTex,
    emissive: 0xffffff,
    emissiveMap: busTex,
    emissiveIntensity: 0.3,
    roughness: 0.6
  })

  const routeAtlas = makeRoutePanelAtlas(stops)
  const routeFaceMat = new THREE.MeshStandardMaterial({
    map: routeAtlas.texture,
    emissive: 0xffffff,
    emissiveMap: routeAtlas.texture,
    emissiveIntensity: 0.25,
    roughness: 0.7
  })

  const codeAtlas = makeCodePlateAtlas(stops)
  const codeFaceMat = new THREE.MeshStandardMaterial({
    map: codeAtlas.texture,
    emissive: 0xffffff,
    emissiveMap: codeAtlas.texture,
    emissiveIntensity: 0.3,
    roughness: 0.7
  })

  // Prototype geometries (disposed cleanly after merging)
  const postGeo = new THREE.BoxGeometry(0.12, SHELTER_H, 0.12)
  const roofGeo = new THREE.BoxGeometry(SHELTER_LEN + 0.4, 0.14, SHELTER_DEPTH + 0.45)
  const fasciaGeo = new THREE.BoxGeometry(SHELTER_LEN + 0.4, 0.24, 0.07)
  const benchBlockGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.5, 0.46, 0.52)
  const benchTopGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.4, 0.09, 0.62)
  const panelGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.3, 0.48, 0.05)
  const signPoleGeo = new THREE.CylinderGeometry(0.045, 0.055, 3.1, 8)
  const busSignGeo = new THREE.BoxGeometry(0.62, 0.62, 0.04)
  const codePlateGeo = new THREE.BoxGeometry(0.5, 0.2, 0.03)

  const roofsInst = new THREE.InstancedMesh(roofGeo, blackMat, stops.length)
  roofsInst.castShadow = true
  roofsInst.receiveShadow = true

  const blackGeos: THREE.BufferGeometry[] = []
  const poleGeos: THREE.BufferGeometry[] = []
  const busFaceGeos: THREE.BufferGeometry[] = []
  const routeFaceGeos: THREE.BufferGeometry[] = []
  const codeFaceGeos: THREE.BufferGeometry[] = []

  const stopMat = new THREE.Matrix4()
  const localMat = new THREE.Matrix4()
  const combinedMat = new THREE.Matrix4()
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const yAxis = new THREE.Vector3(0, 1, 0)
  const unitScale = new THREE.Vector3(1, 1, 1)

  const pushLocal = (arr: THREE.BufferGeometry[], geo: THREE.BufferGeometry, lx: number, ly: number, lz: number) => {
    localMat.makeTranslation(lx, ly, lz)
    combinedMat.multiplyMatrices(stopMat, localMat)
    arr.push(normalizedClone(geo, combinedMat))
  }

  for (let i = 0; i < stops.length; i++) {
    const stop = stops[i]
    const sy = sampleY(stop.x, stop.z)
    pos.set(stop.x, sy, stop.z)
    quat.setFromAxisAngle(yAxis, stop.face ?? stop.yaw)
    stopMat.compose(pos, quat, unitScale)

    // Roof instance (single shadow draw for all 74 canopies)
    localMat.makeTranslation(0, SHELTER_H + 0.1, 0)
    combinedMat.multiplyMatrices(stopMat, localMat)
    roofsInst.setMatrixAt(i, combinedMat)

    // Four shelter posts
    for (const px of [-SHELTER_LEN / 2 + 0.18, SHELTER_LEN / 2 - 0.18]) {
      for (const pz of [-SHELTER_DEPTH / 2 + 0.12, SHELTER_DEPTH / 2 - 0.12]) {
        pushLocal(blackGeos, postGeo, px, SHELTER_H / 2, pz)
      }
    }
    // Fascia band, panel backing, bench block & bench top
    pushLocal(blackGeos, fasciaGeo, 0, SHELTER_H + 0.02, SHELTER_DEPTH / 2 + 0.2)
    pushLocal(blackGeos, panelGeo, 0, SHELTER_H - 0.32, SHELTER_DEPTH / 2 - 0.05)
    pushLocal(blackGeos, benchBlockGeo, 0, 0.23, -SHELTER_DEPTH / 2 + 0.32)
    pushLocal(blackGeos, benchTopGeo, 0, 0.5, -SHELTER_DEPTH / 2 + 0.34)

    // Separate sign pole, bus pictogram backing & code plate backing
    const sx = SHELTER_LEN / 2 + 0.65
    const sz = SHELTER_DEPTH / 2 + 0.25
    pushLocal(poleGeos, signPoleGeo, sx, 3.1 / 2, sz)
    pushLocal(poleGeos, busSignGeo, sx, 2.82, sz)
    pushLocal(poleGeos, codePlateGeo, sx, 2.38, sz)

    // Route panel front+back UV-remapped quad
    {
      const col = i % routeAtlas.cols
      const row = Math.floor(i / routeAtlas.cols)
      const padU = 0.5 / routeAtlas.atlasW
      const padV = 0.5 / routeAtlas.atlasH
      const u0 = (col * routeAtlas.cellW) / routeAtlas.atlasW + padU
      const u1 = ((col + 1) * routeAtlas.cellW) / routeAtlas.atlasW - padU
      const v1 = 1 - (row * routeAtlas.cellH) / routeAtlas.atlasH - padV
      const v0 = 1 - ((row + 1) * routeAtlas.cellH) / routeAtlas.atlasH + padV
      const face = makeDoubleFaceGeometry(SHELTER_LEN - 0.3, 0.48, 0.028, u0, v0, u1, v1)
      localMat.makeTranslation(0, SHELTER_H - 0.32, SHELTER_DEPTH / 2 - 0.05)
      combinedMat.multiplyMatrices(stopMat, localMat)
      face.applyMatrix4(combinedMat)
      routeFaceGeos.push(face)
    }

    // Bus sign front+back quad
    {
      const face = makeDoubleFaceGeometry(0.62, 0.62, 0.023, 0, 0, 1, 1)
      localMat.makeTranslation(sx, 2.82, sz)
      combinedMat.multiplyMatrices(stopMat, localMat)
      face.applyMatrix4(combinedMat)
      busFaceGeos.push(face)
    }

    // Code plate front+back UV-remapped quad
    {
      const col = i % codeAtlas.cols
      const row = Math.floor(i / codeAtlas.cols)
      const padU = 0.5 / codeAtlas.atlasW
      const padV = 0.5 / codeAtlas.atlasH
      const u0 = (col * codeAtlas.cellW) / codeAtlas.atlasW + padU
      const u1 = ((col + 1) * codeAtlas.cellW) / codeAtlas.atlasW - padU
      const v1 = 1 - (row * codeAtlas.cellH) / codeAtlas.atlasH - padV
      const v0 = 1 - ((row + 1) * codeAtlas.cellH) / codeAtlas.atlasH + padV
      const face = makeDoubleFaceGeometry(0.5, 0.2, 0.018, u0, v0, u1, v1)
      localMat.makeTranslation(sx, 2.38, sz)
      combinedMat.multiplyMatrices(stopMat, localMat)
      face.applyMatrix4(combinedMat)
      codeFaceGeos.push(face)
    }
  }

  roofsInst.instanceMatrix.needsUpdate = true
  roofsInst.computeBoundingSphere()
  group.add(roofsInst)

  const addMerged = (geos: THREE.BufferGeometry[], mat: THREE.Material, receiveShadow = false) => {
    const merged = mergeGeometries(geos, false)
    for (const g of geos) g.dispose()
    if (!merged) return
    merged.computeBoundingSphere()
    const m = new THREE.Mesh(merged, mat)
    m.castShadow = false
    m.receiveShadow = receiveShadow
    group.add(m)
  }

  addMerged(blackGeos, blackMat, true)
  addMerged(poleGeos, poleMat, false)
  addMerged(busFaceGeos, busFaceMat, false)
  addMerged(routeFaceGeos, routeFaceMat, false)
  addMerged(codeFaceGeos, codeFaceMat, false)

  for (const g of [postGeo, fasciaGeo, benchBlockGeo, benchTopGeo, panelGeo, signPoleGeo, busSignGeo, codePlateGeo]) {
    g.dispose()
  }

  return { group }
}

import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { CityData, SurfaceMode, UrbanLabPilotData, Vec2 } from './types'
import {
  bqLoc,
  createGroundGeometryWithBQHole,
  shouldSkipBuildingForBQ,
  shouldSkipParkForBQ,
  shouldSkipRoadForBQ
} from './arcosCrossing'
import { buildBQCrossing } from './arcosCrossingBuild'
import {
  applyPs1Filter,
  getPs1AdoquinTexture,
  getPs1AsphaltTexture,
  getPs1FoliageTexture,
  getPs1GrassTexture,
  getPs1RoofTexture,
  getPs1SidewalkTexture,
  getPs1StuccoTexture
} from './ps1Textures'
import { loadPs1Glb } from './glbLoader'
import { createUniversidadSliceHelpers, type UniversidadSliceData } from './universidadSlice'

export type ColliderShape =
  | {
      kind: 'poly'
      pts: Vec2[]
      minX: number
      maxX: number
      minZ: number
      maxZ: number
    }
  | {
      kind: 'circle'
      x: number
      z: number
      r: number
      minX: number
      maxX: number
      minZ: number
      maxZ: number
    }

export interface AerialCityOptions {
  groundTex?: THREE.Texture
  roofColors?: string[]
  canopyTrees?: Vec2[]
  urbanlabZenea?: UrbanLabPilotData
  urbanlabPilots?: UrbanLabPilotData[]
  universidadSlice?: UniversidadSliceData
}

export interface CityWorld {
  group: THREE.Group
  buildingMat: THREE.MeshStandardMaterial
  lampGlowMat: THREE.MeshStandardMaterial
  aqueductGlowMat: THREE.MeshStandardMaterial
  aqueductLights: THREE.PointLight[]
  setSurfaceMode: (mode: SurfaceMode) => void
  setWetness: (w: number) => void
  updateLights: (focusX: number, focusZ: number) => void
  resolveCollision: (x: number, z: number, radius: number) => { x: number; z: number; hit: boolean; hitBoundary: boolean }
  getNearestDistrict: (x: number, z: number) => string
  getStreetAt: (x: number, z: number) => string
}

// True rotated Alameda Hidalgo frame aligned with Zaragoza, Pasteur, Constituyentes & Corregidora
const ALAMEDA_FRAME = {
  cx: -298.0,
  cz: 560.0,
  angle: -0.362, // -20.74 deg (exact Zaragoza / Constituyentes tilt)
  halfW: 146.0,  // East-West along Zaragoza / Constituyentes
  halfD: 150.0   // North-South along Corregidora / Pasteur
}

function alamedaLocalToWorld(lx: number, lz: number): Vec2 {
  const c = Math.cos(ALAMEDA_FRAME.angle)
  const s = Math.sin(ALAMEDA_FRAME.angle)
  return [ALAMEDA_FRAME.cx + lx * c - lz * s, ALAMEDA_FRAME.cz + lx * s + lz * c]
}

function worldToAlamedaLocal(wx: number, wz: number): Vec2 {
  const dx = wx - ALAMEDA_FRAME.cx
  const dz = wz - ALAMEDA_FRAME.cz
  const c = Math.cos(-ALAMEDA_FRAME.angle)
  const s = Math.sin(-ALAMEDA_FRAME.angle)
  return [dx * c - dz * s, dx * s + dz * c]
}

// Deterministic hash for building colors & procedural variation
function hash2(x: number, z: number): number {
  const s = Math.sin(x * 12.9898 + z * 78.233) * 43758.5453
  return s - Math.floor(s)
}

/**
 * PS1-style 128x128 Querétaro colonial facade texture (NearestFilter, no mipmaps):
 * - Weathered lime plaster grain, cornice drip shadows & dark sidewalk-base patina (zócalo grime)
 * - Upper floor: colonial balcony windows, pale cantera surrounds & iron railings
 * - Ground floor: carved wood portón, barred windows & Mexican corrugated metal shop shutter (cortina metálica)
 */
function createFacadeTextures(): { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture } {
  const w = 128
  const h = 128

  const diffCanvas = document.createElement('canvas')
  diffCanvas.width = w
  diffCanvas.height = h
  const dctx = diffCanvas.getContext('2d')!
  dctx.imageSmoothingEnabled = false

  const emCanvas = document.createElement('canvas')
  emCanvas.width = w
  emCanvas.height = h
  const ectx = emCanvas.getContext('2d')!
  ectx.imageSmoothingEnabled = false

  // Hand-troweled weathered colonial lime plaster base (multiplied by vertex colors)
  let seed = 20261
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let y = 0; y < h; y++) {
    // Subtle weathering under roof cornice & heavier damp grime near street base
    const topWear = y < 10 ? (10 - y) * 1.4 : 0
    const botGrime = y > 110 ? ((y - 110) / 18) * 32 : 0
    for (let x = 0; x < w; x++) {
      const n = (rand() - 0.5) * 18 - topWear - botGrime
      const r = Math.max(150, Math.min(250, Math.round(244 + n)))
      const g = Math.max(142, Math.min(245, Math.round(237 + n)))
      const b = Math.max(132, Math.min(238, Math.round(228 + n)))
      dctx.fillStyle = `rgb(${r},${g},${b})`
      dctx.fillRect(x, y, 1, 1)
    }
  }

  ectx.fillStyle = '#000000'
  ectx.fillRect(0, 0, w, h)

  // Top frieze / cornice shadow strip
  dctx.fillStyle = '#e0d3c2'
  dctx.fillRect(0, 0, w, 4)
  dctx.fillStyle = 'rgba(65, 44, 30, 0.28)'
  dctx.fillRect(0, 4, w, 2)

  // Mid-floor horizontal molding / stringcourse
  dctx.fillStyle = '#e6d8c7'
  dctx.fillRect(0, 62, w, 3)
  dctx.fillStyle = 'rgba(65, 44, 30, 0.24)'
  dctx.fillRect(0, 65, w, 1)
  dctx.fillStyle = 'rgba(255, 250, 240, 0.35)'
  dctx.fillRect(0, 61, w, 1)

  // Ground-floor weathered cantera zócalo with stone block joints & curb grime
  for (let y = 116; y < h; y++) {
    const gDark = ((y - 116) / 12) * 28
    for (let x = 0; x < w; x++) {
      const j = (rand() - 0.5) * 16 - gDark
      const r = Math.max(115, Math.min(220, Math.round(196 + j)))
      const g = Math.max(106, Math.min(208, Math.round(182 + j)))
      const b = Math.max(96, Math.min(196, Math.round(166 + j)))
      dctx.fillStyle = `rgb(${r},${g},${b})`
      dctx.fillRect(x, y, 1, 1)
    }
  }
  dctx.fillStyle = 'rgba(72, 54, 40, 0.36)'
  dctx.fillRect(0, 115, w, 1)
  for (let bx = 0; bx < w; bx += 16) {
    dctx.fillRect(bx, 116, 1, 12)
  }

  // 4 colonial bays across 128px (1 bay = 32px ≈ 4.2m)
  const cols = 4
  const cw = w / cols

  for (let c = 0; c < cols; c++) {
    const cx = c * cw + cw * 0.5

    // --- UPPER FLOOR: Tall colonial balcony window ---
    const uW = 12
    const uH = 36
    const ux = Math.round(cx - uW / 2)
    const uy = 13

    // Carved pale cantera surround + pediment cap
    dctx.fillStyle = '#e3d5c2'
    dctx.fillRect(ux - 2, uy - 3, uW + 4, uH + 4)
    dctx.fillStyle = '#cbb8a1'
    dctx.fillRect(ux - 4, uy - 4, uW + 8, 2)
    dctx.fillStyle = 'rgba(70, 48, 34, 0.30)'
    dctx.fillRect(ux - 2, uy - 2, uW + 4, 1)

    // Recessed window glass & warm wood mullions
    dctx.fillStyle = '#2d2827'
    dctx.fillRect(ux, uy, uW, uH)
    dctx.fillStyle = '#735039'
    dctx.fillRect(ux, uy, uW, 1)
    dctx.fillRect(ux, uy + uH - 1, uW, 1)
    dctx.fillRect(ux, uy, 1, uH)
    dctx.fillRect(ux + uW - 1, uy, 1, uH)
    dctx.fillRect(ux + Math.floor(uW / 2), uy, 1, uH)
    dctx.fillRect(ux, uy + 13, uW, 1)
    dctx.fillRect(ux, uy + 24, uW, 1)

    // Stone balcony slab + corbels
    dctx.fillStyle = '#c9b7a1'
    dctx.fillRect(ux - 4, uy + uH, uW + 8, 2)
    dctx.fillStyle = '#a8947e'
    dctx.fillRect(ux - 3, uy + uH + 2, 3, 3)
    dctx.fillRect(ux + uW, uy + uH + 2, 3, 3)

    // Wrought-iron balcony railing
    dctx.fillStyle = '#1b1918'
    dctx.fillRect(ux - 3, uy + uH - 11, uW + 6, 1)
    dctx.fillRect(ux - 3, uy + uH - 1, uW + 6, 1)
    for (let bx = ux - 3; bx <= ux + uW + 2; bx += 3) {
      dctx.fillRect(bx, uy + uH - 11, 1, 10)
    }

    // Warm nostalgic glowing interior panes at dusk/night
    const litUpper = (c * 7 + 3) % 5
    if (litUpper === 0 || litUpper === 2) {
      ectx.fillStyle = litUpper === 0 ? '#ffc966' : '#ffe099'
      ectx.fillRect(ux + 1, uy + 1, uW - 2, uH - 2)
      ectx.fillStyle = 'rgba(40,22,12,0.45)'
      ectx.fillRect(ux + Math.floor(uW / 2), uy + 1, 1, uH - 2)
      ectx.fillRect(ux + 1, uy + 13, uW - 2, 1)
      ectx.fillRect(ux + 1, uy + 24, uW - 2, 1)
    }

    // --- GROUND FLOOR: Wood portón (1), barred windows (0, 2) & Mexican cortina metálica (3) ---
    if (c === 1) {
      const dW = 14
      const dH = 46
      const dx = Math.round(cx - dW / 2)
      const dy = h - dH

      dctx.fillStyle = '#e0d1bc'
      dctx.fillRect(dx - 3, dy - 3, dW + 6, dH + 3)
      dctx.fillStyle = '#c8b49b'
      dctx.fillRect(dx - 4, dy - 5, dW + 8, 2)

      dctx.fillStyle = '#573623'
      dctx.fillRect(dx, dy, dW, dH)
      dctx.fillStyle = '#3c2315'
      dctx.fillRect(dx + Math.floor(dW / 2), dy, 1, dH)
      dctx.fillStyle = '#734b32'
      dctx.fillRect(dx + 2, dy + 4, 4, 15)
      dctx.fillRect(dx + 8, dy + 4, 4, 15)
      dctx.fillRect(dx + 2, dy + 23, 4, 19)
      dctx.fillRect(dx + 8, dy + 23, 4, 19)

      ectx.fillStyle = '#ffc668'
      ectx.fillRect(dx + 2, dy + 2, dW - 4, 5)
    } else if (c === 3) {
      // Authentic Mexican corrugated shop shutter (cortina metálica enrollable) + painted lintel
      const sW = 18
      const sH = 42
      const sx = Math.round(cx - sW / 2)
      const sy = h - sH

      // Small painted shop fascia band above shutter
      dctx.fillStyle = '#d4c3ad'
      dctx.fillRect(sx - 2, sy - 7, sW + 4, 6)
      dctx.fillStyle = '#8b3e33'
      dctx.fillRect(sx - 1, sy - 6, sW + 2, 4)
      dctx.fillStyle = '#f2e6cf'
      dctx.fillRect(sx + 2, sy - 5, sW - 4, 2)

      // Shutter roller box
      dctx.fillStyle = '#5c6166'
      dctx.fillRect(sx - 1, sy - 1, sW + 2, 4)

      // Horizontal corrugated steel slats with subtle weathering & bottom grime
      for (let ry = sy + 3; ry < h; ry++) {
        const isRidge = (ry - sy) % 2 === 0
        const grime = ry > 114 ? ((ry - 114) / 14) * 28 : 0
        const base = (isRidge ? 148 : 118) - grime
        dctx.fillStyle = `rgb(${Math.round(base)},${Math.round(base + 3)},${Math.round(base + 7)})`
        dctx.fillRect(sx, ry, sW, 1)
      }
      // Subtle padlock & center seam
      dctx.fillStyle = 'rgba(32,34,38,0.55)'
      dctx.fillRect(sx, sy + 3, 1, sH - 3)
      dctx.fillRect(sx + sW - 1, sy + 3, 1, sH - 3)
      dctx.fillRect(sx + Math.floor(sW / 2) - 1, h - 4, 3, 3)
    } else {
      const gW = 12
      const gH = 33
      const gx = Math.round(cx - gW / 2)
      const gy = 76

      dctx.fillStyle = '#e3d5c2'
      dctx.fillRect(gx - 2, gy - 3, gW + 4, gH + 5)
      dctx.fillStyle = '#cab79f'
      dctx.fillRect(gx - 3, gy - 4, gW + 6, 2)
      dctx.fillRect(gx - 3, gy + gH + 1, gW + 6, 2)

      dctx.fillStyle = '#2c2827'
      dctx.fillRect(gx, gy, gW, gH)

      // Iron security bars (reja)
      dctx.fillStyle = '#191817'
      for (let bx = gx + 2; bx < gx + gW; bx += 3) {
        dctx.fillRect(bx, gy, 1, gH)
      }
      dctx.fillRect(gx, gy + 11, gW, 1)
      dctx.fillRect(gx, gy + 22, gW, 1)

      if (c === 0) {
        ectx.fillStyle = '#ffcb6e'
        ectx.fillRect(gx + 1, gy + 1, gW - 2, gH - 2)
        ectx.fillStyle = 'rgba(30,20,14,0.5)'
        for (let bx = gx + 2; bx < gx + gW; bx += 3) {
          ectx.fillRect(bx, gy + 1, 1, gH - 2)
        }
      }
    }
  }

  const map = applyPs1Filter(new THREE.CanvasTexture(diffCanvas))
  const emissiveMap = applyPs1Filter(new THREE.CanvasTexture(emCanvas))
  return { map, emissiveMap }
}

/**
 * PS1 128x128 Querétaro Cantera Rosa masonry texture (NearestFilter, grainy volcanic quarry blocks)
 */
function createCanteraTexture(): THREE.CanvasTexture {
  const w = 128
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  ctx.fillStyle = '#c8b29d'
  ctx.fillRect(0, 0, w, h)

  const stoneTones: [number, number, number][] = [
    [220, 170, 138],
    [210, 156, 126],
    [228, 184, 152],
    [196, 142, 114],
    [222, 174, 142],
    [206, 158, 130]
  ]

  const rows = 8
  const rowH = h / rows
  for (let row = 0; row < rows; row++) {
    const y = row * rowH
    const offset = (row % 2) * 14 + ((row * 7) % 9)
    let x = -offset
    let col = 0
    while (x < w) {
      const bw = 22 + (((row * 13 + col * 11) % 4) * 5)
      const tone = stoneTones[(row * 7 + col * 13) % stoneTones.length]
      const jitter = (((row * 29 + col * 43) % 19) - 9)
      const r = Math.min(248, Math.max(162, tone[0] + jitter))
      const g = Math.min(224, Math.max(122, tone[1] + Math.round(jitter * 0.85)))
      const b = Math.min(198, Math.max(98, tone[2] + Math.round(jitter * 0.75)))

      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x + 1, y + 1, bw - 2, rowH - 2)
      ctx.fillStyle = 'rgba(255,244,230,0.22)'
      ctx.fillRect(x + 1, y + 1, bw - 2, 1)
      ctx.fillStyle = 'rgba(92,52,36,0.28)'
      ctx.fillRect(x + 1, y + rowH - 2, bw - 2, 1)

      x += bw
      col++
    }
  }

  for (let i = 0; i < 420; i++) {
    const sx = (i * 47) % w
    const sy = (i * 89) % h
    ctx.fillStyle = i % 3 === 0 ? 'rgba(255,242,226,0.20)' : 'rgba(96,56,38,0.22)'
    ctx.fillRect(sx, sy, 1, 1)
  }

  return applyPs1Filter(new THREE.CanvasTexture(c))
}

/**
 * PS1 128x128 Acueducto de Querétaro irregular volcanic rubble masonry (NearestFilter)
 */
function createRubbleMasonryTexture(): THREE.CanvasTexture {
  const w = 128
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  ctx.fillStyle = '#b9a48b'
  ctx.fillRect(0, 0, w, h)

  const rubblePalette: [number, number, number][] = [
    [74, 67, 62],
    [98, 84, 73],
    [58, 52, 48],
    [132, 108, 90],
    [114, 88, 72],
    [88, 80, 74],
    [148, 122, 100],
    [138, 86, 66]
  ]

  let seed = 1337
  const nextRand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }

  for (let row = 0; row < 12; row++) {
    const baseY = (row / 12) * h
    let x = -6 + (row % 2) * 5
    while (x < w + 6) {
      const rw = 7 + nextRand() * 8
      const rh = 6 + nextRand() * 5
      const y = baseY + (nextRand() - 0.5) * 2
      const col = rubblePalette[Math.floor(nextRand() * rubblePalette.length)]
      const j = Math.round((nextRand() - 0.5) * 24)
      const r = Math.min(215, Math.max(34, col[0] + j))
      const g = Math.min(196, Math.max(30, col[1] + j))
      const b = Math.min(180, Math.max(28, col[2] + j))

      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(rw), Math.round(rh))
      ctx.fillStyle = 'rgba(218,200,176,0.45)'
      ctx.fillRect(Math.round(x), Math.round(y), Math.round(rw), 1)
      ctx.fillStyle = 'rgba(28,22,18,0.35)'
      ctx.fillRect(Math.round(x), Math.round(y + rh - 1), Math.round(rw), 1)

      x += rw + 1.4
    }
  }

  return applyPs1Filter(new THREE.CanvasTexture(c))
}

/**
 * PS1 64x128 red-pink cut quarry stone (sillares de cantera) for Los Arcos quoins & arch rings
 */
function createArcosQuoinTexture(): THREE.CanvasTexture {
  const w = 64
  const h = 128
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false

  ctx.fillStyle = '#bfa690'
  ctx.fillRect(0, 0, w, h)

  const tones: [number, number, number][] = [
    [184, 98, 72],
    [198, 114, 86],
    [164, 84, 62],
    [204, 126, 98],
    [174, 94, 70]
  ]
  const rows = 10
  const rh = h / rows
  for (let r = 0; r < rows; r++) {
    const t = tones[(r * 3 + 1) % tones.length]
    const y0 = Math.round(r * rh)
    const bh = Math.round(rh) - 2
    ctx.fillStyle = `rgb(${t[0]},${t[1]},${t[2]})`
    ctx.fillRect(1, y0 + 1, w - 2, bh)
    ctx.fillStyle = 'rgba(255,232,216,0.22)'
    ctx.fillRect(1, y0 + 1, w - 2, 1)
    ctx.fillStyle = 'rgba(72,34,24,0.28)'
    ctx.fillRect(1, y0 + bh, w - 2, 1)
  }
  for (let i = 0; i < 180; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(65,30,20,0.22)' : 'rgba(255,236,220,0.16)'
    ctx.fillRect((i * 29) % w, (i * 53) % h, 1, 1)
  }

  return applyPs1Filter(new THREE.CanvasTexture(c))
}

function createGroundTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  let seed = 14821
  const rand = () => {
    seed = (seed * 1664525 + 1013904223) >>> 0
    return seed / 4294967296
  }
  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n = (rand() - 0.5) * 20
      const r = Math.max(155, Math.min(235, Math.round(212 + n)))
      const g = Math.max(145, Math.min(225, Math.round(198 + n)))
      const b = Math.max(130, Math.min(212, Math.round(180 + n)))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  for (let i = 0; i < 90; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(110,92,76,0.16)' : 'rgba(255,248,236,0.14)'
    ctx.fillRect(Math.floor(rand() * 64), Math.floor(rand() * 64), 2, 1)
  }
  const tex = applyPs1Filter(new THREE.CanvasTexture(c))
  tex.repeat.set(340, 340)
  return tex
}

// Vibrant authentic Querétaro colonial facade palette (Centro Histórico & Calzada de los Arcos)
const QUERETARO_PALETTE = [
  new THREE.Color('#f4eadc'), // blanco cal luminoso
  new THREE.Color('#f2bc52'), // amarillo ocre queretano
  new THREE.Color('#eb9b52'), // naranja albero
  new THREE.Color('#df7c5b'), // terracota colonial cálida
  new THREE.Color('#e8a38c'), // cantera rosa luminosa
  new THREE.Color('#f5efe6'), // crema antiguo
  new THREE.Color('#d86c58'), // rojo óxido / teja suave
  new THREE.Color('#eed38c'), // mostaza suave
  new THREE.Color('#e5c19c'), // durazno colonial
  new THREE.Color('#d7b590')  // piedra arena cálida
]

function normalizeForMerge(src: THREE.BufferGeometry): THREE.BufferGeometry {
  const g = src.index ? src.toNonIndexed() : src.clone()
  if (!g.getAttribute('normal')) g.computeVertexNormals()
  if (!g.getAttribute('uv')) {
    const count = g.getAttribute('position').count
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(count * 2), 2))
  }
  for (const key of Object.keys(g.attributes)) {
    if (key !== 'position' && key !== 'normal' && key !== 'uv') {
      g.deleteAttribute(key)
    }
  }
  return g
}

function makeSoftAmberHaloTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 64
  c.height = 64
  const ctx = c.getContext('2d')!
  const grad = ctx.createRadialGradient(32, 32, 2, 32, 32, 30)
  grad.addColorStop(0.0, 'rgba(255,214,126,0.92)')
  grad.addColorStop(0.35, 'rgba(255,172,62,0.44)')
  grad.addColorStop(0.72, 'rgba(255,136,36,0.10)')
  grad.addColorStop(1.0, 'rgba(255,112,20,0.0)')
  ctx.fillStyle = grad
  ctx.fillRect(0, 0, 64, 64)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  return tex
}

function buildBuildingsMeshes(
  data: CityData,
  colliders: ColliderShape[],
  facadeTex: { map: THREE.CanvasTexture; emissiveMap: THREE.CanvasTexture },
  sampleY: (x: number, z: number) => number,
  roofColors?: string[],
  urbanlabZenea?: UrbanLabPilotData,
  urbanlabPilots?: UrbanLabPilotData[]
): {
  group: THREE.Group
  buildingMat: THREE.MeshStandardMaterial
} {
  const CHUNK_SIZE = 400
  interface ChunkArrays {
    wallPos: number[]; wallNorm: number[]; wallUv: number[]; wallCol: number[]
    roofPos: number[]; roofNorm: number[]; roofCol: number[]
    cornPos: number[]; cornNorm: number[]; cornCol: number[]
  }
  const chunks = new Map<string, ChunkArrays>()
  const getChunk = (x: number, z: number): ChunkArrays => {
    const key = `${Math.floor(x / CHUNK_SIZE)},${Math.floor(z / CHUNK_SIZE)}`
    let c = chunks.get(key)
    if (!c) {
      c = {
        wallPos: [], wallNorm: [], wallUv: [], wallCol: [],
        roofPos: [], roofNorm: [], roofCol: [],
        cornPos: [], cornNorm: [], cornCol: []
      }
      chunks.set(key, c)
    }
    return c
  }

  const roofBase = new THREE.Color('#c2684b')
  const tmpRoofCol = new THREE.Color()
  const corniceTone = new THREE.Color('#efe4d4')
  const tmpCol = new THREE.Color()

  // Precompute road segments to skip the handful of stray polygons sitting directly on top of a road centerline
  const majorRoadSegs: [number, number, number, number, number][] = []
  for (const r of data.roads) {
    if (r.k !== 'T' && r.k !== 'P' && r.k !== 'S') continue
    const hw = r.w * 0.35
    for (let i = 0; i < r.p.length - 1; i++) {
      majorRoadSegs.push([r.p[i][0], r.p[i][1], r.p[i + 1][0], r.p[i + 1][1], hw])
    }
  }
  // Spatial hash of major road segments so polygon-vs-road checks stay fast
  const ROAD_CELL = 80
  const majorRoadGrid = new Map<string, number[]>()
  for (let i = 0; i < majorRoadSegs.length; i++) {
    const s = majorRoadSegs[i]
    const gx0 = Math.floor((Math.min(s[0], s[2]) - s[4]) / ROAD_CELL)
    const gx1 = Math.floor((Math.max(s[0], s[2]) + s[4]) / ROAD_CELL)
    const gz0 = Math.floor((Math.min(s[1], s[3]) - s[4]) / ROAD_CELL)
    const gz1 = Math.floor((Math.max(s[1], s[3]) + s[4]) / ROAD_CELL)
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const key = `${gx},${gz}`
        let arr = majorRoadGrid.get(key)
        if (!arr) {
          arr = []
          majorRoadGrid.set(key, arr)
        }
        arr.push(i)
      }
    }
  }
  const segDist = (px: number, pz: number, s: [number, number, number, number, number]): number => {
    const dx = s[2] - s[0]
    const dz = s[3] - s[1]
    const l2 = dx * dx + dz * dz
    const t = l2 > 1e-4 ? Math.max(0, Math.min(1, ((px - s[0]) * dx + (pz - s[1]) * dz) / l2)) : 0
    return Math.hypot(px - (s[0] + t * dx), pz - (s[1] + t * dz))
  }
  const centroidOnMajorRoad = (cx: number, cz: number): boolean => {
    const gx = Math.floor(cx / ROAD_CELL)
    const gz = Math.floor(cz / ROAD_CELL)
    const list = majorRoadGrid.get(`${gx},${gz}`)
    if (!list) return false
    for (const idx of list) {
      const s = majorRoadSegs[idx]
      if (segDist(cx, cz, s) < s[4]) return true
    }
    return false
  }
  const polygonOnMajorRoad = (pts: Vec2[], minX: number, maxX: number, minZ: number, maxZ: number): boolean => {
    const cand = new Set<number>()
    const gx0 = Math.floor((minX - 6) / ROAD_CELL)
    const gx1 = Math.floor((maxX + 6) / ROAD_CELL)
    const gz0 = Math.floor((minZ - 6) / ROAD_CELL)
    const gz1 = Math.floor((maxZ + 6) / ROAD_CELL)
    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const list = majorRoadGrid.get(`${gx},${gz}`)
        if (list) for (const idx of list) cand.add(idx)
      }
    }
    for (const idx of cand) {
      const s = majorRoadSegs[idx]
      if (maxX < Math.min(s[0], s[2]) - s[4] || minX > Math.max(s[0], s[2]) + s[4]) continue
      if (maxZ < Math.min(s[1], s[3]) - s[4] || minZ > Math.max(s[1], s[3]) + s[4]) continue
      // Any vertex inside the carriageway buffer?
      for (const [px, pz] of pts) {
        if (segDist(px, pz, s) < s[4] * 0.9) return true
      }
      // Road centreline passing through the building footprint?
      const dx = s[2] - s[0]
      const dz = s[3] - s[1]
      const L = Math.hypot(dx, dz)
      if (L < 0.2) continue
      const steps = Math.max(2, Math.min(40, Math.ceil(L / 2.5)))
      for (let k = 0; k <= steps; k++) {
        const t = k / steps
        if (pointInPolygon(s[0] + dx * t, s[1] + dz * t, pts)) return true
      }
    }
    return false
  }

  const urbanlabAllPilots: UrbanLabPilotData[] = [
    ...(urbanlabZenea ? [urbanlabZenea] : []),
    ...(urbanlabPilots ?? [])
  ]
  // A pilot's skip rings suppress 'hist' boxes; when a pilot only declares
  // skipGenericManzanas (shared rings for both hist + generic suppression)
  // those rings also apply to hist boxes.
  const skipHistPolys = urbanlabAllPilots.flatMap((p) => p.skipHistManzanas ?? p.skipGenericManzanas ?? [])
  // Never-overlap rule: buildings listed in a pilot's keepOsmIndices (heroes,
  // specials, DENUE storefront hosts) are never suppressed by any pilot.
  const pilotKeepIndices = new Set(urbanlabAllPilots.flatMap((p) => p.keepOsmIndices ?? []))
  const insidePilotBlock = (x: number, z: number): boolean => {
    for (let i = 0; i < skipHistPolys.length; i++) {
      if (pointInPolygon(x, z, skipHistPolys[i])) return true
    }
    return false
  }
  // Pilots may additionally suppress generic unnamed OSM boxes (hist + t=='')
  // inside their blocks, except index-kept specials (churches, named, etc.).
  const genericSkips = urbanlabAllPilots
    .filter((p) => (p.skipGenericManzanas?.length ?? 0) > 0)
    .map((p) => ({ polys: p.skipGenericManzanas!, keep: new Set(p.keepOsmIndices ?? []) }))
  const insideGenericPilot = (x: number, z: number, bIdx: number): boolean => {
    for (const g of genericSkips) {
      if (g.keep.has(bIdx)) continue
      for (const poly of g.polys) {
        if (pointInPolygon(x, z, poly)) return true
      }
    }
    return false
  }

  interface BuildEntry {
    pts: Vec2[]
    holes?: Vec2[][]
    h: number
    t: string
    satHex: string | null
    skipRoadCheck: boolean
    /** Index into data.buildings for OSM entries (exact hero-host suppression). */
    srcIdx?: number
  }

  const entries: BuildEntry[] = []
  for (let bIdx = 0; bIdx < data.buildings.length; bIdx++) {
    const b = data.buildings[bIdx]
    const pts = b.p
    if (pts.length < 3) continue
    const isGenericBox = b.t === 'hist' || (b.t === '' && !b.n)
    if ((b.t === 'hist' && skipHistPolys.length > 0) || (isGenericBox && genericSkips.length > 0)) {
      let cx = 0
      let cz = 0
      for (const [x, z] of pts) {
        cx += x
        cz += z
      }
      cx /= pts.length
      cz /= pts.length
      if (b.t === 'hist' && !pilotKeepIndices.has(bIdx) && insidePilotBlock(cx, cz)) continue
      if (isGenericBox && insideGenericPilot(cx, cz, bIdx)) continue
    }
    entries.push({
      pts,
      h: b.h,
      t: b.t,
      satHex: roofColors && bIdx < roofColors.length ? roofColors[bIdx] : null,
      skipRoadCheck: false,
      srcIdx: bIdx
    })
  }

  for (const urbanlabPilot of urbanlabAllPilots) {
    for (const ub of urbanlabPilot.buildings) {
      if (ub.p.length < 3) continue
      entries.push({
        pts: ub.p,
        holes: ub.holes,
        h: ub.h,
        t: '',
        satHex: ub.r || null,
        skipRoadCheck: true
      })
    }
  }

  for (let eIdx = 0; eIdx < entries.length; eIdx++) {
    const entry = entries[eIdx]
    const pts = entry.pts
    if (pts.length < 3) continue
    const h = entry.h

    let minX = Infinity
    let maxX = -Infinity
    let minZ = Infinity
    let maxZ = -Infinity
    let cx = 0
    let cz = 0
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

    // Skip polygons intersecting major avenues (not just the centroid!), the BQ crossing corridor,
    // Alameda interior, raw Qrobús Alameda box, El Tanque cistern, or Hotel Mirabel (iconic models replace them)
    if (!entry.skipRoadCheck) {
      if (centroidOnMajorRoad(cx, cz)) continue
      if (polygonOnMajorRoad(pts, minX, maxX, minZ, maxZ)) continue
      if (shouldSkipBuildingForBQ({ p: pts, h, t: entry.t, n: '' })) continue
      if (Math.hypot(cx - -204.1, cz - 706.6) < 28) continue
      if (Math.hypot(cx - data.landmarks.el_tanque[0], cz - data.landmarks.el_tanque[1]) < 34) continue
      if (Math.hypot(cx - -355.0, cz - 806.1) < 26) continue
      // Procedural named towers in living.ts replace their OSM host boxes
      // (same double-render pattern as Hotel Mirabel above):
      if (Math.hypot(cx - -534.0, cz - 480.0) < 26) continue // HI Impala -> b[53]
      if (Math.hypot(cx - -476.0, cz - 605.0) < 26) continue // Real Alameda -> b[55]
      if (Math.hypot(cx - -56.0, cz - 636.0) < 26) continue // Porcelanite -> b[79]
      if (Math.hypot(cx - -516.0, cz - 522.0) < 18) continue // La Michoacana -> b[50]
      // Templo de la Cruz Blender hero (buildLandmarks) replaces its OSM boxes
      if (entry.srcIdx === 821 || entry.srcIdx === 822) continue
      // Exclude raw duplicate OSM boxes inside Distrito Alameda superblock (replaced by real Blender GLBs + annex)
      {
        const daCos = Math.cos(0.362)
        const daSin = Math.sin(0.362)
        const daDx = cx + 200
        const daDz = cz - 750
        const daU = daDx * daCos - daDz * daSin
        const daV = daDx * daSin + daDz * daCos
        const inDistritoAlameda = daU >= -172 && daU <= 125 && daV >= -25 && daV <= 198
        const isMirabel = daU < -134 && daV < 34
        if (inDistritoAlameda && !isMirabel) continue
      }
      const [alx, alz] = worldToAlamedaLocal(cx, cz)
      if (Math.abs(alx) < ALAMEDA_FRAME.halfW - 4 && Math.abs(alz) < ALAMEDA_FRAME.halfD - 4) continue
    }

    // Exact 2D polygon collider (NO inflated AABB invisible walls!)
    if (maxX - minX > 2.4 && maxZ - minZ > 2.4 && maxX - minX < 180 && maxZ - minZ < 180) {
      colliders.push({
        kind: 'poly',
        pts,
        minX,
        maxX,
        minZ,
        maxZ
      })
    }

    // Choose authentic sunlit Querétaro color
    const rnd = hash2(cx * 0.13, cz * 0.17)
    if (entry.t === 'chur' || entry.t === 'cath') {
      tmpCol.set('#e5ad95')
    } else if (entry.t === 'civi' || entry.t === 'publ' || entry.t === 'gove') {
      tmpCol.set('#e8ba92')
    } else {
      const idx = Math.floor(rnd * (QUERETARO_PALETTE.length - 0.01))
      tmpCol.copy(QUERETARO_PALETTE[idx])
      tmpCol.offsetHSL(0, (rnd - 0.5) * 0.04, (hash2(cz, cx) - 0.5) * 0.045)
    }

    // Quantize vertical UV to EXACT integer floor counts so windows are NEVER cut in half at the roof!
    const floors = Math.max(1, Math.min(7, Math.round(h / 3.4)))
    const vTop = floors * 0.5

    // Check winding order (signed area in XZ)
    let signedArea = 0
    for (let i = 0; i < pts.length; i++) {
      const [x1, z1] = pts[i]
      const [x2, z2] = pts[(i + 1) % pts.length]
      signedArea += x1 * z2 - x2 * z1
    }
    const flip = signedArea > 0

    // Real DEM terrain anchor: embed downhill foundation skirt (-1.8m) and keep level roof/cornice above highest corner
    let minCornerY = Infinity
    let maxCornerY = -Infinity
    for (const [x, z] of pts) {
      const gy = sampleY(x, z)
      if (gy < minCornerY) minCornerY = gy
      if (gy > maxCornerY) maxCornerY = gy
    }
    const baseY = minCornerY - 1.8
    const groundY = maxCornerY + 0.08
    const topRoofY = groundY + h

    // Parapet / cornice band dimensions for a complete colonial roofline
    const pretilH = 0.48
    const overhang = 0.16
    const cShade = 0.94 + rnd * 0.1
    const cr = Math.min(1, corniceTone.r * cShade)
    const cg = Math.min(1, corniceTone.g * cShade)
    const cb = Math.min(1, corniceTone.b * cShade)

    const ch = getChunk(cx, cz)
    const { wallPos, wallNorm, wallUv, wallCol, roofPos, roofNorm, roofCol, cornPos, cornNorm, cornCol } = ch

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

      // Quantize horizontal UVs to integer bays (each bay = 0.25 UV ≈ 4.0m) so windows never clip at corners
      const bays = Math.max(1, Math.round(len / 4.0))
      const u1 = bays * 0.25

      // Main facade wall (groundY .. topRoofY) so ground-floor doors & shutters sit at street level
      wallPos.push(
        p0[0], groundY, p0[1],
        p1[0], groundY, p1[1],
        p1[0], topRoofY, p1[1],
        p0[0], groundY, p0[1],
        p1[0], topRoofY, p1[1],
        p0[0], topRoofY, p0[1]
      )
      for (let k = 0; k < 6; k++) {
        wallNorm.push(nx, 0, nz)
        wallCol.push(tmpCol.r, tmpCol.g, tmpCol.b)
      }
      wallUv.push(
        0, 0,
        u1, 0,
        u1, vTop,
        0, 0,
        u1, vTop,
        0, vTop
      )

      // Buried stone zócalo foundation skirt (baseY .. groundY) using pure stone plinth band (v = 0.01..0.07)
      wallPos.push(
        p0[0], baseY, p0[1],
        p1[0], baseY, p1[1],
        p1[0], groundY, p1[1],
        p0[0], baseY, p0[1],
        p1[0], groundY, p1[1],
        p0[0], groundY, p0[1]
      )
      for (let k = 0; k < 6; k++) {
        wallNorm.push(nx, 0, nz)
        wallCol.push(tmpCol.r, tmpCol.g, tmpCol.b)
      }
      wallUv.push(
        0, 0.01,
        u1, 0.01,
        u1, 0.07,
        0, 0.01,
        u1, 0.07,
        0, 0.07
      )

      // Projecting colonial stone cornice & parapet rim (topRoofY .. topRoofY + pretilH)
      const ox = nx * overhang
      const oz = nz * overhang
      const ax = p0[0] + ox
      const az = p0[1] + oz
      const bx = p1[0] + ox
      const bz = p1[1] + oz
      const topY = topRoofY + pretilH

      // Outer parapet face
      cornPos.push(
        ax, topRoofY - 0.05, az,
        bx, topRoofY - 0.05, bz,
        bx, topY, bz,
        ax, topRoofY - 0.05, az,
        bx, topY, bz,
        ax, topY, az
      )
      for (let k = 0; k < 6; k++) {
        cornNorm.push(nx, 0, nz)
        cornCol.push(cr, cg, cb)
      }

      // Top parapet cap (returns inward toward roof)
      const inX = -nx * 0.28
      const inZ = -nz * 0.28
      cornPos.push(
        ax, topY, az,
        bx, topY, bz,
        bx + inX, topY, bz + inZ,
        ax, topY, az,
        bx + inX, topY, bz + inZ,
        ax + inX, topY, az + inZ
      )
      for (let k = 0; k < 6; k++) {
        cornNorm.push(0, 1, 0)
        cornCol.push(cr, cg, cb)
      }
    }

    // Triangulate sunken azotea roof inside parapet using satellite Esri roof color when available
    const contour = pts.map(([x, z]) => new THREE.Vector2(x, -z))
    const holeContours = entry.holes?.map((ring) => ring.map(([x, z]) => new THREE.Vector2(x, -z))) ?? []
    const allRoofPts = entry.holes ? [...pts, ...entry.holes.flat()] : pts
    const tris = THREE.ShapeUtils.triangulateShape(contour, holeContours)
    const satHex = entry.satHex
    const roofColSrc = satHex ? tmpRoofCol.set(satHex) : roofBase
    const rShade = satHex ? 0.85 + rnd * 0.25 : 0.88 + rnd * 0.22
    const rr = Math.min(1, roofColSrc.r * rShade)
    const rg = Math.min(1, roofColSrc.g * rShade)
    const rb = Math.min(1, roofColSrc.b * rShade)

    const roofY = topRoofY + 0.1
    for (const [ia, ib, ic] of tris) {
      const va = allRoofPts[ia]
      const vb = allRoofPts[ib]
      const vc = allRoofPts[ic]
      const crossY = (vb[0] - va[0]) * (vc[1] - va[1]) - (vb[1] - va[1]) * (vc[0] - va[0])
      if (crossY < 0) {
        roofPos.push(va[0], roofY, va[1], vb[0], roofY, vb[1], vc[0], roofY, vc[1])
      } else {
        roofPos.push(va[0], roofY, va[1], vc[0], roofY, vc[1], vb[0], roofY, vb[1])
      }
      for (let k = 0; k < 3; k++) {
        roofNorm.push(0, 1, 0)
        roofCol.push(rr, rg, rb)
      }
    }
  }

  const buildingMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: facadeTex.map,
    emissive: new THREE.Color('#ffbd59'),
    emissiveMap: facadeTex.emissiveMap,
    emissiveIntensity: 0,
    roughness: 0.82,
    metalness: 0.03
  })

  const roofMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: getPs1RoofTexture(),
    roughness: 0.9,
    metalness: 0.02
  })

  const corniceMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.84,
    metalness: 0.02
  })

  const group = new THREE.Group()
  group.name = 'buildings-chunked'

  for (const ch of chunks.values()) {
    if (ch.wallPos.length > 0) {
      const wallGeo = new THREE.BufferGeometry()
      wallGeo.setAttribute('position', new THREE.Float32BufferAttribute(ch.wallPos, 3))
      wallGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ch.wallNorm, 3))
      wallGeo.setAttribute('uv', new THREE.Float32BufferAttribute(ch.wallUv, 2))
      wallGeo.setAttribute('color', new THREE.Float32BufferAttribute(ch.wallCol, 3))
      wallGeo.computeBoundingBox()
      wallGeo.computeBoundingSphere()
      const wallsMesh = new THREE.Mesh(wallGeo, buildingMat)
      wallsMesh.castShadow = true
      wallsMesh.receiveShadow = true
      group.add(wallsMesh)
    }

    if (ch.roofPos.length > 0) {
      const roofGeo = new THREE.BufferGeometry()
      roofGeo.setAttribute('position', new THREE.Float32BufferAttribute(ch.roofPos, 3))
      roofGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ch.roofNorm, 3))
      roofGeo.setAttribute('color', new THREE.Float32BufferAttribute(ch.roofCol, 3))
      const roofUv = new Float32Array((ch.roofPos.length / 3) * 2)
      for (let i = 0, j = 0; i < ch.roofPos.length; i += 3, j += 2) {
        roofUv[j] = ch.roofPos[i] / 7.5
        roofUv[j + 1] = ch.roofPos[i + 2] / 7.5
      }
      roofGeo.setAttribute('uv', new THREE.BufferAttribute(roofUv, 2))
      roofGeo.computeBoundingBox()
      roofGeo.computeBoundingSphere()
      const roofsMesh = new THREE.Mesh(roofGeo, roofMat)
      roofsMesh.receiveShadow = true
      roofsMesh.castShadow = false
      group.add(roofsMesh)
    }

    if (ch.cornPos.length > 0) {
      const cornGeo = new THREE.BufferGeometry()
      cornGeo.setAttribute('position', new THREE.Float32BufferAttribute(ch.cornPos, 3))
      cornGeo.setAttribute('normal', new THREE.Float32BufferAttribute(ch.cornNorm, 3))
      cornGeo.setAttribute('color', new THREE.Float32BufferAttribute(ch.cornCol, 3))
      cornGeo.computeBoundingBox()
      cornGeo.computeBoundingSphere()
      const corniceMesh = new THREE.Mesh(cornGeo, corniceMat)
      corniceMesh.castShadow = false
      corniceMesh.receiveShadow = true
      group.add(corniceMesh)
    }
  }

  return { group, buildingMat }
}

function buildRoadsMeshes(
  data: CityData,
  sampleY: (x: number, z: number) => number
): { group: THREE.Group; setSurfaceMode: (mode: SurfaceMode) => void; setWetness: (w: number) => void } {
  const group = new THREE.Group()

  const majorPos: number[] = []
  const minorPos: number[] = []
  const pedPos: number[] = []
  const curbPos: number[] = []
  const dashPos: number[] = []

  const addRibbon = (target: number[], pts: Vec2[], halfW: number, y: number, addDashes: boolean) => {
    for (let i = 0; i < pts.length - 1; i++) {
      const [x1, z1] = pts[i]
      const [x2, z2] = pts[i + 1]
      const dx = x2 - x1
      const dz = z2 - z1
      const len = Math.hypot(dx, dz)
      if (len < 0.2) continue
      const ux = dx / len
      const uz = dz / len
      const nx = -uz * halfW
      const nz = ux * halfW

      const ox = ux * (halfW * 0.36)
      const oz = uz * (halfW * 0.36)
      const ax0 = x1 - ox
      const az0 = z1 - oz
      const bx0 = x2 + ox
      const bz0 = z2 + oz
      const totalLen = len + halfW * 0.72
      const steps = Math.max(1, Math.ceil(totalLen / 25))

      for (let s = 0; s < steps; s++) {
        const t0 = s / steps
        const t1 = (s + 1) / steps
        const sx = ax0 + (bx0 - ax0) * t0
        const sz = az0 + (bz0 - az0) * t0
        const ex = ax0 + (bx0 - ax0) * t1
        const ez = az0 + (bz0 - az0) * t1
        const lx0 = sx - nx, lz0 = sz - nz
        const rx0 = sx + nx, rz0 = sz + nz
        const lx1 = ex - nx, lz1 = ez - nz
        const rx1 = ex + nx, rz1 = ez + nz
        const ly0 = sampleY(lx0, lz0) + y
        const ry0 = sampleY(rx0, rz0) + y
        const ly1 = sampleY(lx1, lz1) + y
        const ry1 = sampleY(rx1, rz1) + y

        target.push(
          lx0, ly0, lz0,
          lx1, ly1, lz1,
          rx1, ry1, rz1,
          lx0, ly0, lz0,
          rx1, ry1, rz1,
          rx0, ry0, rz0
        )
      }

      if (addDashes && len > 8) {
        const dnx = -uz * 0.11
        const dnz = ux * 0.11
        const dyOff = y + 0.024
        for (let d = 2; d < len - 3; d += 9.5) {
          const sx = x1 + ux * d
          const sz = z1 + uz * d
          const ex = x1 + ux * Math.min(d + 3.8, len - 1)
          const ez = z1 + uz * Math.min(d + 3.8, len - 1)
          const lx0 = sx - dnx, lz0 = sz - dnz
          const rx0 = sx + dnx, rz0 = sz + dnz
          const lx1 = ex - dnx, lz1 = ez - dnz
          const rx1 = ex + dnx, rz1 = ez + dnz
          dashPos.push(
            lx0, sampleY(lx0, lz0) + dyOff, lz0,
            lx1, sampleY(lx1, lz1) + dyOff, lz1,
            rx1, sampleY(rx1, rz1) + dyOff, rz1,
            lx0, sampleY(lx0, lz0) + dyOff, lz0,
            rx1, sampleY(rx1, rz1) + dyOff, rz1,
            rx0, sampleY(rx0, rz0) + dyOff, rz0
          )
        }
      }
    }
  }

  for (const r of data.roads) {
    if (shouldSkipRoadForBQ(r)) continue
    if (r.k === 'T' || r.k === 'P' || r.k === 'S') {
      // Slightly tighter carriageway (0.42 * w) + warm stone sidewalk curb apron beneath so asphalt stays off buildings
      addRibbon(curbPos, r.p, r.w * 0.5, 0.065, false)
      addRibbon(majorPos, r.p, r.w * 0.42, 0.11, true)
    } else if (r.k === 'D') {
      addRibbon(pedPos, r.p, r.w * 0.43, 0.092, false)
    } else {
      addRibbon(minorPos, r.p, r.w * 0.41, 0.08, false)
    }
  }

  const makeMesh = (
    pos: number[],
    color: number,
    roughness: number,
    polyOffset: number,
    map: THREE.CanvasTexture,
    uvScale: number
  ) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    const uvs = new Float32Array((pos.length / 3) * 2)
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
      uvs[j] = pos[i] / uvScale
      uvs[j + 1] = pos[i + 2] / uvScale
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geo.computeVertexNormals()
    const mat = new THREE.MeshStandardMaterial({
      color,
      map,
      roughness,
      metalness: 0.03,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: polyOffset,
      polygonOffsetUnits: polyOffset
    })
    const m = new THREE.Mesh(geo, mat)
    m.receiveShadow = true
    return m
  }

  const curbMesh = makeMesh(curbPos, 0xede3d5, 0.94, -1, getPs1SidewalkTexture(), 4.2) // Weathered stone sidewalk curbs
  const majorMesh = makeMesh(majorPos, 0xe4e8ee, 0.90, -3, getPs1AsphaltTexture(), 6.5) // Grainy asphalt avenues
  const minorMesh = makeMesh(minorPos, 0xe8dfd3, 0.92, -2, getPs1AdoquinTexture(), 4.4) // Historic adoquín streets
  const pedMesh = makeMesh(pedPos, 0xeee0cc, 0.90, -2, getPs1SidewalkTexture(), 3.8) // Centro cantera walkways
  group.add(curbMesh, majorMesh, minorMesh, pedMesh)

  const curbMat = curbMesh.material as THREE.MeshStandardMaterial
  const majorMat = majorMesh.material as THREE.MeshStandardMaterial
  const minorMat = minorMesh.material as THREE.MeshStandardMaterial
  const pedMat = pedMesh.material as THREE.MeshStandardMaterial

  const curbDryCol = new THREE.Color('#ede3d5')
  const curbWetCol = new THREE.Color('#9e978d')
  const majorDryCol = new THREE.Color('#e4e8ee')
  const majorWetCol = new THREE.Color('#5f6875')
  const minorDryCol = new THREE.Color('#e8dfd3')
  const minorWetCol = new THREE.Color('#847f78')
  const pedDryCol = new THREE.Color('#eee0cc')
  const pedWetCol = new THREE.Color('#948a7a')

  const setWetness = (rawW: number) => {
    const w = Math.max(0, Math.min(1, rawW))
    majorMat.color.copy(majorDryCol).lerp(majorWetCol, w)
    majorMat.roughness = 0.90 + (0.64 - 0.90) * w
    majorMat.metalness = 0.03 + (0.03 - 0.03) * w
    majorMat.envMapIntensity = 0.55 + (0.82 - 0.55) * w

    minorMat.color.copy(minorDryCol).lerp(minorWetCol, w)
    minorMat.roughness = 0.92 + (0.66 - 0.92) * w
    minorMat.metalness = 0.03 + (0.03 - 0.03) * w
    minorMat.envMapIntensity = 0.50 + (0.78 - 0.50) * w

    curbMat.color.copy(curbDryCol).lerp(curbWetCol, w)
    curbMat.roughness = 0.94 + (0.72 - 0.94) * w
    curbMat.envMapIntensity = 0.45 + (0.72 - 0.45) * w

    pedMat.color.copy(pedDryCol).lerp(pedWetCol, w)
    pedMat.roughness = 0.90 + (0.66 - 0.90) * w
    pedMat.envMapIntensity = 0.48 + (0.78 - 0.48) * w
  }
  const setSurfaceMode = (mode: SurfaceMode) => {
    setWetness(mode === 'damp' ? 0.55 : 0.0)
  }
  setWetness(0)

  const dashGeo = new THREE.BufferGeometry()
  dashGeo.setAttribute('position', new THREE.Float32BufferAttribute(dashPos, 3))
  dashGeo.computeVertexNormals()
  const dashMat = new THREE.MeshBasicMaterial({
    color: 0xf4e7bd,
    side: THREE.DoubleSide,
    polygonOffset: true,
    polygonOffsetFactor: -4,
    polygonOffsetUnits: -4
  })
  group.add(new THREE.Mesh(dashGeo, dashMat))

  return { group, setSurfaceMode, setWetness }
}

function buildParksMesh(data: CityData, sampleY: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group()
  const grassPos: number[] = []
  const plazaPos: number[] = []

  const pushTriSubdiv = (
    target: number[],
    ax: number, az: number,
    bx: number, bz: number,
    cx: number, cz: number,
    yOff: number,
    depth: number
  ) => {
    const ab = Math.hypot(bx - ax, bz - az)
    const bc = Math.hypot(cx - bx, cz - bz)
    const ca = Math.hypot(ax - cx, az - cz)
    if (depth < 2 && Math.max(ab, bc, ca) > 35) {
      const mx1 = 0.5 * (ax + bx), mz1 = 0.5 * (az + bz)
      const mx2 = 0.5 * (bx + cx), mz2 = 0.5 * (bz + cz)
      const mx3 = 0.5 * (cx + ax), mz3 = 0.5 * (cz + az)
      pushTriSubdiv(target, ax, az, mx1, mz1, mx3, mz3, yOff, depth + 1)
      pushTriSubdiv(target, mx1, mz1, bx, bz, mx2, mz2, yOff, depth + 1)
      pushTriSubdiv(target, mx3, mz3, mx2, mz2, cx, cz, yOff, depth + 1)
      pushTriSubdiv(target, mx1, mz1, mx2, mz2, mx3, mz3, yOff, depth + 1)
      return
    }
    target.push(
      ax, sampleY(ax, az) + yOff, az,
      bx, sampleY(bx, bz) + yOff, bz,
      cx, sampleY(cx, cz) + yOff, cz
    )
  }

  for (const pk of data.parks) {
    if (pk.p.length < 3) continue
    // Alameda Hidalgo is built with its true rotated architectural geometry in buildAlamedaHidalgo()
    if (pk.n === 'Alameda Hidalgo') continue
    // BQ crossing park polygon is rebuilt as the depressed trench + esplanade in buildBQCrossing()
    if (shouldSkipParkForBQ(pk)) continue

    const contour = pk.p.map(([x, z]) => new THREE.Vector2(x, -z))
    const tris = THREE.ShapeUtils.triangulateShape(contour, [])
    const target = pk.k === 'S' ? plazaPos : grassPos
    const y = pk.k === 'S' ? 0.078 : 0.048
    for (const [ia, ib, ic] of tris) {
      const va = pk.p[ia]
      const vb = pk.p[ib]
      const vc = pk.p[ic]
      const crossY = (vb[0] - va[0]) * (vc[1] - va[1]) - (vb[1] - va[1]) * (vc[0] - va[0])
      if (crossY < 0) {
        pushTriSubdiv(target, va[0], va[1], vb[0], vb[1], vc[0], vc[1], y, 0)
      } else {
        pushTriSubdiv(target, va[0], va[1], vc[0], vc[1], vb[0], vb[1], y, 0)
      }
    }
  }

  const makeFlat = (pos: number[], color: number, roughness: number, map: THREE.CanvasTexture, uvScale: number) => {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
    const uvs = new Float32Array((pos.length / 3) * 2)
    for (let i = 0, j = 0; i < pos.length; i += 3, j += 2) {
      uvs[j] = pos[i] / uvScale
      uvs[j + 1] = pos[i + 2] / uvScale
    }
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
    geo.computeVertexNormals()
    const m = new THREE.Mesh(
      geo,
      new THREE.MeshStandardMaterial({
        color,
        map,
        roughness,
        metalness: 0.02,
        polygonOffset: true,
        polygonOffsetFactor: -1,
        polygonOffsetUnits: -1
      })
    )
    m.receiveShadow = true
    return m
  }

  const grassDryCol = new THREE.Color('#d8e8cc')
  const grassWetCol = new THREE.Color('#a4ba94')
  const plazaDryCol = new THREE.Color('#f0e4d4')
  const plazaWetCol = new THREE.Color('#c2b5a2')
  let grassMat: THREE.MeshStandardMaterial | null = null
  let plazaMat: THREE.MeshStandardMaterial | null = null
  if (grassPos.length) {
    const m = makeFlat(grassPos, 0xd8e8cc, 0.96, getPs1GrassTexture(), 6.5)
    grassMat = m.material as THREE.MeshStandardMaterial
    group.add(m)
  }
  if (plazaPos.length) {
    const m = makeFlat(plazaPos, 0xf0e4d4, 0.88, getPs1SidewalkTexture(), 4.5)
    plazaMat = m.material as THREE.MeshStandardMaterial
    group.add(m)
  }
  group.userData.setParkWetness = (w: number) => {
    const c = Math.max(0, Math.min(1, w))
    if (grassMat) {
      grassMat.color.copy(grassDryCol).lerp(grassWetCol, c)
      grassMat.roughness = 0.96 + (0.70 - 0.96) * c
    }
    if (plazaMat) {
      plazaMat.color.copy(plazaDryCol).lerp(plazaWetCol, c)
      plazaMat.roughness = 0.88 + (0.52 - 0.88) * c
      plazaMat.envMapIntensity = 0.45 + (1.05 - 0.45) * c
    }
  }

  return group
}

/**
 * Monumental 3D Acueducto de Querétaro ("Los Arcos") — faithful to real Street View footage:
 * - Two-tone stonework: dark volcanic rubble masonry (mampostería) framed by red-pink cantera corner quoins (sillares)
 * - Clean slightly-tapered piers sitting on sloped cobblestone aprons (empedrado)
 * - Crisp red-terracotta stone arch voussoir rings (roscas / dovelas)
 * - Landscaped Calzada de los Arcos central median (camellón) with trimmed square green & yellow boxwood hedges
 * - REAL physical median colliders preventing cross-cutting except at the 12 actual OSM intersections / retornos!
 */
function buildAcueducto(
  data: CityData,
  rubbleTex: THREE.CanvasTexture,
  quoinTex: THREE.CanvasTexture,
  colliders: ColliderShape[],
  sampleY: (x: number, z: number) => number
): {
  group: THREE.Group
  glowMat: THREE.MeshStandardMaterial
  lights: THREE.PointLight[]
  updateLights: (focusX: number, focusZ: number) => void
} {
  const group = new THREE.Group()
  const line = data.landmarks.acueducto_line
  if (line.length < 2) {
    return {
      group,
      glowMat: new THREE.MeshStandardMaterial({ color: 0xffd27a }),
      lights: [],
      updateLights: () => {}
    }
  }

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

  // Authentic two-tone Acueducto materials directly matching real Street View photos
  const rubbleMat = new THREE.MeshStandardMaterial({
    map: rubbleTex,
    color: 0xffffff,
    roughness: 0.88,
    metalness: 0.02
  })
  const quoinCanteraMat = new THREE.MeshStandardMaterial({
    map: quoinTex,
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.03
  })
  const cobbleApronMat = new THREE.MeshStandardMaterial({
    map: rubbleTex,
    color: 0xdcc3ae, // Pink-beige cobblestone apron around every pier base
    roughness: 0.92
  })
  const medianGrassMat = new THREE.MeshStandardMaterial({
    map: getPs1GrassTexture(),
    color: 0xd0e8b8, // Grainy lawn on Calzada de los Arcos median
    roughness: 0.95
  })
  const hedgeDarkMat = new THREE.MeshStandardMaterial({
    map: getPs1FoliageTexture(),
    color: 0x3b6e2e, // Trimmed dark-green boxwood hedge
    roughness: 0.92
  })
  const hedgeGoldMat = new THREE.MeshStandardMaterial({
    map: getPs1FoliageTexture(),
    color: 0xb6cc3c, // Trimmed lime-gold duranta hedge (iconic in Querétaro medians!)
    roughness: 0.9
  })
  const medianCurbMat = new THREE.MeshStandardMaterial({
    map: getPs1SidewalkTexture(),
    color: 0x948b80, // Weathered basalt stone curb
    roughness: 0.9
  })
  const glowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4a0,
    emissive: new THREE.Color('#ffae3d'),
    emissiveIntensity: 0,
    roughness: 0.25
  })

  // Exact real OpenStreetMap cross-street bays along the 74 arches (Zaragoza, Independencia, Rodríguez Familiar, BQ, retornos)
  const OPEN_CROSSING_BAYS = new Set([3, 11, 25, 38, 44, 50, 51, 52, 53, 60, 66])

  const numArches = 74
  const bayLen = totalLen / numArches // ~18.7 m per bay
  const pierThick = 2.7
  const pierLen = 3.15
  const clearSpan = bayLen - pierLen // ~15.55 m clear opening
  const archRadius = clearSpan * 0.5

  // Quantized arch spandrel (volcanic rubble) + proud terracotta-red cantera arch voussoir ring (rosca)
  const spandrelCache = new Map<number, { spandrel: THREE.ExtrudeGeometry; ring: THREE.ExtrudeGeometry }>()
  const getBayGeos = (archCrownY: number) => {
    const key = Math.round(archCrownY)
    const cached = spandrelCache.get(key)
    if (cached) return cached

    const r = Math.min(archRadius, Math.max(2.9, key * 0.44))
    const halfSpan = clearSpan * 0.5
    const topH = r + 2.35
    const segs = 18

    // Main volcanic rubble spandrel wall
    const shape = new THREE.Shape()
    shape.moveTo(-halfSpan - 0.3, 0)
    shape.lineTo(-halfSpan - 0.3, topH)
    shape.lineTo(halfSpan + 0.3, topH)
    shape.lineTo(halfSpan + 0.3, 0)
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI
      shape.lineTo(Math.cos(a) * halfSpan, Math.sin(a) * r)
    }
    shape.closePath()

    const spandrel = new THREE.ExtrudeGeometry(shape, {
      depth: pierThick - 0.25,
      bevelEnabled: false,
      curveSegments: 12
    })
    spandrel.translate(0, 0, -(pierThick - 0.25) * 0.5)
    const suv = spandrel.attributes.uv
    for (let i = 0; i < suv.count; i++) {
      suv.setXY(i, suv.getX(i) * 0.17, suv.getY(i) * 0.17)
    }

    // Crisp terracotta-pink stone arch voussoir ring (rosca / dovelas)
    const ringThick = 0.62
    const ringShape = new THREE.Shape()
    for (let s = 0; s <= segs; s++) {
      const a = (s / segs) * Math.PI
      const x = Math.cos(a) * (halfSpan + ringThick)
      const y = Math.sin(a) * (r + ringThick)
      if (s === 0) ringShape.moveTo(x, y)
      else ringShape.lineTo(x, y)
    }
    for (let s = segs; s >= 0; s--) {
      const a = (s / segs) * Math.PI
      ringShape.lineTo(Math.cos(a) * halfSpan, Math.sin(a) * r)
    }
    ringShape.closePath()

    const ring = new THREE.ExtrudeGeometry(ringShape, {
      depth: pierThick + 0.08,
      bevelEnabled: false,
      curveSegments: 12
    })
    ring.translate(0, 0, -(pierThick + 0.08) * 0.5)
    const ruv = ring.attributes.uv
    for (let i = 0; i < ruv.count; i++) {
      ruv.setXY(i, ruv.getX(i) * 0.2, ruv.getY(i) * 0.2)
    }

    const res = { spandrel, ring }
    spandrelCache.set(key, res)
    return res
  }

  const lightAnchors: { x: number; y: number; z: number }[] = []
  const bqPos = data.landmarks.bernardo_quintana_arcos

  // Chunked Geometry Batcher: merges ~1,000 individual Acueducto meshes into ~28–32 culled meshes!
  interface AqBucket {
    mat: THREE.Material
    castShadow: boolean
    receiveShadow: boolean
    geos: THREE.BufferGeometry[]
  }
  const aqBuckets = new Map<string, AqBucket>()
  const pushAqGeo = (
    chunkIdx: number,
    matKey: string,
    mat: THREE.Material,
    castShadow: boolean,
    receiveShadow: boolean,
    srcGeo: THREE.BufferGeometry,
    parentMat: THREE.Matrix4,
    lx: number,
    ly: number,
    lz: number,
    rotY = 0
  ) => {
    const key = `${chunkIdx}|${matKey}`
    let b = aqBuckets.get(key)
    if (!b) {
      b = { mat, castShadow, receiveShadow, geos: [] }
      aqBuckets.set(key, b)
    }
    const g = normalizeForMerge(srcGeo)
    const lm = new THREE.Matrix4()
    if (rotY !== 0) lm.makeRotationY(rotY)
    lm.setPosition(lx, ly, lz)
    const wm = new THREE.Matrix4().multiplyMatrices(parentMat, lm)
    g.applyMatrix4(wm)
    b.geos.push(g)
  }

  // Reusable shared geometries for piers & bays
  const footingGeo = new THREE.BoxGeometry(pierLen + 0.5, 2.2, pierThick + 0.5)
  const apronGeo = new THREE.CylinderGeometry(2.55, 3.65, 0.58, 4)
  const baseCourseGeo = new THREE.BoxGeometry(pierLen + 0.16, 1.45, pierThick + 0.16)
  const impostGeo = new THREE.BoxGeometry(pierLen + 0.32, 0.36, pierThick + 0.28)
  const corniceGeo = new THREE.BoxGeometry(bayLen + 0.16, 0.42, pierThick + 0.34)
  const channelGeo = new THREE.BoxGeometry(bayLen + 0.1, 0.92, pierThick - 0.35)
  const medLenShared = clearSpan - 0.6
  const medWShared = 5.4
  const medCurbGeo = new THREE.BoxGeometry(medLenShared, 1.3, medWShared)
  const medGrassGeo = new THREE.BoxGeometry(medLenShared - 0.55, 0.34, medWShared - 0.65)
  const outerHedgeGeo = new THREE.BoxGeometry(4.4, 0.68, 2.8)
  const innerHedgeGeo = new THREE.BoxGeometry(3.2, 0.95, 1.8)
  const uplightBoxGeo = new THREE.BoxGeometry(0.42, 0.28, 0.42)
  const glowBarGeo = new THREE.BoxGeometry(3.0, 0.22, pierThick - 0.35)
  const pierQuat = new THREE.Quaternion()
  const pierMat4 = new THREE.Matrix4()
  const bayQuat = new THREE.Quaternion()
  const bayMat4 = new THREE.Matrix4()
  const yAxis = new THREE.Vector3(0, 1, 0)
  const unitScale = new THREE.Vector3(1, 1, 1)
  const tmpPos = new THREE.Vector3()

  for (let i = 0; i <= numArches; i++) {
    const chunkIdx = Math.floor(i / 19)
    const dist = i * bayLen
    const pt = sampleAt(dist)
    const t = i / numArches

    // Authentic height profile (~8.5m near Mirador/La Cruz, soaring to ~24.5m across valley & BQ)
    const heightM = 8.0 + 16.5 * Math.sin(Math.pow(t, 0.85) * Math.PI * 0.92)
    const archRHere = Math.min(archRadius, Math.max(2.9, Math.round(heightM) * 0.44))
    const springYHere = Math.max(2.6, heightM - archRHere - 2.1)

    const pierBaseY = sampleY(pt.x, pt.z)
    pierQuat.setFromAxisAngle(yAxis, -pt.angle)
    tmpPos.set(pt.x, pierBaseY, pt.z)
    pierMat4.compose(tmpPos, pierQuat, unitScale)

    // Deep buried rubble footing skirt & sloped cobblestone apron (no shadow cast needed for ground aprons)
    pushAqGeo(chunkIdx, 'cobble', cobbleApronMat, false, true, footingGeo, pierMat4, 0, -1.05, 0)
    pushAqGeo(chunkIdx, 'cobble', cobbleApronMat, false, true, apronGeo, pierMat4, 0, 0.29, 0, Math.PI / 4)

    // Red-cantera cut stone base course (zoclo de cantera)
    pushAqGeo(chunkIdx, 'quoin', quoinCanteraMat, true, true, baseCourseGeo, pierMat4, 0, 0.95, 0)

    // Main volcanic rubble masonry pier shaft with aspect-correct UVs
    const shaftH = heightM - 1.45
    const shaftGeo = new THREE.BoxGeometry(pierLen, shaftH, pierThick)
    const suvShaft = shaftGeo.attributes.uv
    const vRepeat = Math.max(1, shaftH / 3.4)
    for (let u = 0; u < suvShaft.count; u++) {
      suvShaft.setXY(u, suvShaft.getX(u) * 0.85, suvShaft.getY(u) * vRepeat)
    }
    pushAqGeo(chunkIdx, 'rubble', rubbleMat, true, true, shaftGeo, pierMat4, 0, 1.45 + shaftH * 0.5, 0)
    shaftGeo.dispose()

    // Iconic red-pink cut cantera corner quoins (sillares esquineros)
    const quoinW = 0.62
    const qGeo = new THREE.BoxGeometry(quoinW, shaftH, quoinW)
    const quv = qGeo.attributes.uv
    const qRepeat = Math.max(1, shaftH / 4.2)
    for (let u = 0; u < quv.count; u++) {
      quv.setXY(u, quv.getX(u), quv.getY(u) * qRepeat)
    }
    for (const sx of [-1, 1]) {
      for (const sz of [-1, 1]) {
        pushAqGeo(
          chunkIdx,
          'quoin',
          quoinCanteraMat,
          true,
          true,
          qGeo,
          pierMat4,
          sx * (pierLen * 0.5 - quoinW * 0.42),
          1.45 + shaftH * 0.5,
          sz * (pierThick * 0.5 - quoinW * 0.42)
        )
      }
    }
    qGeo.dispose()

    // Stone impost ledge at arch springline
    pushAqGeo(chunkIdx, 'quoin', quoinCanteraMat, true, true, impostGeo, pierMat4, 0, springYHere, 0)

    // Circular pier collider (clear around Bernardo Quintana)
    const distToBQ = Math.hypot(pt.x - bqPos[0], pt.z - bqPos[1])
    if (distToBQ > 28) {
      const pr = 2.2
      colliders.push({
        kind: 'circle',
        x: pt.x,
        z: pt.z,
        r: pr,
        minX: pt.x - pr,
        maxX: pt.x + pr,
        minZ: pt.z - pr,
        maxZ: pt.z + pr
      })
    }

    // Arch bay spanning from pier i to pier i+1
    if (i < numArches) {
      const midDist = (i + 0.5) * bayLen
      const mid = sampleAt(midDist)
      const mt = (i + 0.5) / numArches
      const bayH = 8.0 + 16.5 * Math.sin(Math.pow(mt, 0.85) * Math.PI * 0.92)
      const archR = Math.min(archRadius, Math.max(2.9, Math.round(bayH) * 0.44))
      const springY = Math.max(2.6, bayH - archR - 2.1)

      const midY = sampleY(mid.x, mid.z)
      bayQuat.setFromAxisAngle(yAxis, -mid.angle)
      tmpPos.set(mid.x, midY, mid.z)
      bayMat4.compose(tmpPos, bayQuat, unitScale)

      const geos = getBayGeos(bayH)
      pushAqGeo(chunkIdx, 'rubble', rubbleMat, true, true, geos.spandrel, bayMat4, 0, springY, 0)
      pushAqGeo(chunkIdx, 'quoin', quoinCanteraMat, true, true, geos.ring, bayMat4, 0, springY, 0)

      // Top stone cornice & continuous water channel (specus / caño)
      const topY = springY + archR + 2.35
      pushAqGeo(chunkIdx, 'quoin', quoinCanteraMat, true, true, corniceGeo, bayMat4, 0, topY + 0.2, 0)
      pushAqGeo(chunkIdx, 'rubble', rubbleMat, true, true, channelGeo, bayMat4, 0, topY + 0.86, 0)

      // REAL Calzada de los Arcos central median (camellón) + PHYSICAL COLLIDER
      const isOpenCrossing = OPEN_CROSSING_BAYS.has(i) || Math.hypot(mid.x - bqPos[0], mid.z - bqPos[1]) < 38
      if (!isOpenCrossing && i >= 2 && i < numArches - 1) {
        const medLen = medLenShared
        const medW = medWShared

        pushAqGeo(chunkIdx, 'medCurb', medianCurbMat, false, true, medCurbGeo, bayMat4, 0, -0.35, 0)
        pushAqGeo(chunkIdx, 'medGrass', medianGrassMat, false, true, medGrassGeo, bayMat4, 0, 0.17, 0)
        // Low boxwood hedges & uplight boxes do NOT cast shadows (big shadow-map savings!)
        pushAqGeo(chunkIdx, 'hedgeGold', hedgeGoldMat, false, true, outerHedgeGeo, bayMat4, 0, 0.55, 0)
        pushAqGeo(chunkIdx, 'hedgeDark', hedgeDarkMat, false, true, innerHedgeGeo, bayMat4, 0, 0.72, 0)
        for (const uxPos of [-clearSpan * 0.42, clearSpan * 0.42]) {
          pushAqGeo(chunkIdx, 'medCurb', medianCurbMat, false, true, uplightBoxGeo, bayMat4, uxPos, 0.36, 1.45)
        }

        const hl = medLen * 0.5
        const hw = medW * 0.5
        const ca = Math.cos(mid.angle)
        const sa = Math.sin(mid.angle)
        const corners: Vec2[] = [
          [mid.x + (-hl) * ca - (-hw) * sa, mid.z + (-hl) * sa + (-hw) * ca],
          [mid.x + hl * ca - (-hw) * sa, mid.z + hl * sa + (-hw) * ca],
          [mid.x + hl * ca - hw * sa, mid.z + hl * sa + hw * ca],
          [mid.x + (-hl) * ca - hw * sa, mid.z + (-hl) * sa + hw * ca]
        ]
        const xs = corners.map((c) => c[0])
        const zs = corners.map((c) => c[1])
        colliders.push({
          kind: 'poly',
          pts: corners,
          minX: Math.min(...xs),
          maxX: Math.max(...xs),
          minZ: Math.min(...zs),
          maxZ: Math.max(...zs)
        })
      }

      // Architectural warm night uplight strip on inner arch soffit
      pushAqGeo(chunkIdx, 'glow', glowMat, false, false, glowBarGeo, bayMat4, 0, springY + archR - 0.18, 0)

      // Anchor positions for pooled PointLights + additive amber glow halos
      const nearBQ = Math.hypot(mid.x - bqPos[0], mid.z - bqPos[1]) < 28
      if ((i % 7 === 3 || nearBQ) && lightAnchors.length < 11) {
        lightAnchors.push({ x: mid.x, y: midY + Math.max(6.5, springY + archR * 0.45), z: mid.z })
      }
    }
  }

  // Dispose temporary reusable source geometries
  footingGeo.dispose(); apronGeo.dispose(); baseCourseGeo.dispose(); impostGeo.dispose()
  corniceGeo.dispose(); channelGeo.dispose(); medCurbGeo.dispose(); medGrassGeo.dispose()
  outerHedgeGeo.dispose(); innerHedgeGeo.dispose(); uplightBoxGeo.dispose(); glowBarGeo.dispose()

  for (const b of aqBuckets.values()) {
    if (b.geos.length === 0) continue
    const merged = mergeGeometries(b.geos, false)
    for (const g of b.geos) g.dispose()
    if (!merged) continue
    merged.computeBoundingBox()
    merged.computeBoundingSphere()
    const m = new THREE.Mesh(merged, b.mat)
    m.castShadow = b.castShadow
    m.receiveShadow = b.receiveShadow
    group.add(m)
  }

  // Fixed pool of 3 golden PointLights relocated dynamically to the 3 nearest lit arches!
  const lights: THREE.PointLight[] = []
  const poolSize = Math.min(3, lightAnchors.length)
  for (let p = 0; p < poolSize; p++) {
    const pl = new THREE.PointLight(0xffb54c, 0, 76, 1.35)
    pl.position.set(lightAnchors[p].x, lightAnchors[p].y, lightAnchors[p].z)
    group.add(pl)
    lights.push(pl)
  }

  // 1-draw-call additive amber glow halos across all 11 lit arch soffits
  const haloMat = new THREE.MeshBasicMaterial({
    map: makeSoftAmberHaloTexture(),
    color: 0xffc86a,
    transparent: true,
    opacity: 0.0,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    side: THREE.DoubleSide
  })
  const haloGeo = new THREE.PlaneGeometry(8.2, 8.2)
  const haloInst = new THREE.InstancedMesh(haloGeo, haloMat, lightAnchors.length * 2)
  const hDummy = new THREE.Object3D()
  lightAnchors.forEach((a, idx) => {
    hDummy.position.set(a.x, a.y, a.z)
    hDummy.rotation.set(0, 0, 0)
    hDummy.updateMatrix()
    haloInst.setMatrixAt(idx * 2, hDummy.matrix)
    hDummy.rotation.set(0, Math.PI * 0.5, 0)
    hDummy.updateMatrix()
    haloInst.setMatrixAt(idx * 2 + 1, hDummy.matrix)
  })
  haloInst.instanceMatrix.needsUpdate = true
  haloInst.userData.noPs1Snap = true
  group.add(haloInst)

  let lastFocusX = Infinity
  let lastFocusZ = Infinity
  const updateLights = (focusX: number, focusZ: number) => {
    const haloOp = Math.max(0, Math.min(0.68, (glowMat.emissiveIntensity - 0.1) * 0.42))
    haloMat.opacity = haloOp
    haloInst.visible = haloOp > 0.01

    if (lightAnchors.length <= lights.length) return
    if (Math.hypot(focusX - lastFocusX, focusZ - lastFocusZ) < 12) return
    lastFocusX = focusX
    lastFocusZ = focusZ

    // Zero-allocation top-3 nearest anchor selection
    let i0 = -1, i1 = -1, i2 = -1
    let d0 = Infinity, d1 = Infinity, d2 = Infinity
    for (let i = 0; i < lightAnchors.length; i++) {
      const a = lightAnchors[i]
      const d = (a.x - focusX) * (a.x - focusX) + (a.z - focusZ) * (a.z - focusZ)
      if (d < d0) {
        d2 = d1; i2 = i1
        d1 = d0; i1 = i0
        d0 = d; i0 = i
      } else if (d < d1) {
        d2 = d1; i2 = i1
        d1 = d; i1 = i
      } else if (d < d2) {
        d2 = d; i2 = i
      }
    }
    const chosen = [i0, i1, i2]
    for (let p = 0; p < lights.length; p++) {
      const idx = chosen[p]
      if (idx >= 0) {
        const a = lightAnchors[idx]
        lights[p].position.set(a.x, a.y, a.z)
      }
    }
  }

  return { group, glowMat, lights, updateLights }
}

/**
 * Authentic Alameda Hidalgo de Querétaro:
 * - True rotated rectangular layout nestled inside Zaragoza, Pasteur, Constituyentes & Corregidora
 * - Geometric cross + diagonal stone walkways (calzadas) & 8 manicured lawn beds
 * - Perimeter cantera murete + wrought-iron rejas + spaced stone pillars
 * - 4 Classical Cantera Entrance Portals (pórticos con arco triunfal)
 * - Central circular plaza with Monumento a Don Miguel Hidalgo (pedestal + bronze statue)
 * - 4 historic symmetrical stone fountains on the main axes
 */
function buildAlamedaHidalgo(
  canteraTex: THREE.CanvasTexture,
  colliders: ColliderShape[],
  sampleY: (x: number, z: number) => number
): { group: THREE.Group; bindLampMat: (lampGlowMat: THREE.MeshStandardMaterial) => void } {
  const group = new THREE.Group()
  const baseGroundY = sampleY(ALAMEDA_FRAME.cx, ALAMEDA_FRAME.cz)
  group.position.set(ALAMEDA_FRAME.cx, baseGroundY, ALAMEDA_FRAME.cz)
  group.rotation.y = -ALAMEDA_FRAME.angle

  const hw = ALAMEDA_FRAME.halfW
  const hd = ALAMEDA_FRAME.halfD

  const alamedaWalkTex = getPs1SidewalkTexture().clone()
  alamedaWalkTex.repeat.set(32, 24)
  alamedaWalkTex.needsUpdate = true
  const alamedaGrassTex = getPs1GrassTexture().clone()
  alamedaGrassTex.repeat.set(16, 12)
  alamedaGrassTex.needsUpdate = true

  const stoneWalkMat = new THREE.MeshStandardMaterial({ map: alamedaWalkTex, color: 0xeee4d4, roughness: 0.9 })
  const plazaStoneMat = new THREE.MeshStandardMaterial({ map: getPs1SidewalkTexture(), color: 0xf4eadc, roughness: 0.86 })
  const grassMat = new THREE.MeshStandardMaterial({ map: alamedaGrassTex, color: 0xcce0b8, roughness: 0.96 })
  const canteraMat = new THREE.MeshStandardMaterial({ map: canteraTex, color: 0xf7e4d4, roughness: 0.82 })
  const paleCantera = new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), color: 0xeadbcc, roughness: 0.82 })
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x1d2022, roughness: 0.45, metalness: 0.72 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x4c402c, roughness: 0.36, metalness: 0.78 })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x4ca7be, roughness: 0.14, metalness: 0.15 })

  // 1. Stone walkway base across the entire Alameda footprint with -3.0m cantera retaining skirt
  const basePlate = new THREE.Mesh(new THREE.BoxGeometry(hw * 2, 3.14, hd * 2), stoneWalkMat)
  basePlate.position.y = -1.43
  basePlate.receiveShadow = true
  group.add(basePlate)

  // 2. Eight triangular manicured green lawn quadrants (jardineras) separated by cross + diagonal calzadas!
  const walkW = 10.5 // Wide cardinal walkways
  const diagW = 7.5  // Diagonal walkways
  const inset = 9.0  // Perimeter promenade inside the iron fence
  const centerR = 26.0

  // Build 4 green quadrants with diagonal & central cutouts via extruded/flat shapes
  const addJardinera = (pts: [number, number][]) => {
    const shape = new THREE.Shape()
    pts.forEach(([x, z], i) => {
      if (i === 0) shape.moveTo(x, -z)
      else shape.lineTo(x, -z)
    })
    shape.closePath()
    const geo = new THREE.ShapeGeometry(shape)
    geo.rotateX(-Math.PI / 2)
    const mesh = new THREE.Mesh(geo, grassMat)
    mesh.position.y = 0.165
    mesh.receiveShadow = true
    group.add(mesh)
  }

  const maxX = hw - inset
  const maxZ = hd - inset
  const cOff = walkW * 0.55
  const dOff = diagW * 0.78
  const rCut = centerR + 2.5

  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      // Triangle A (adjacent to East/West axis)
      addJardinera([
        [sx * rCut, sz * cOff],
        [sx * maxX, sz * cOff],
        [sx * maxX, sz * (maxZ - dOff)],
        [sx * (rCut * 0.78 + dOff), sz * (rCut * 0.72)]
      ])
      // Triangle B (adjacent to North/South axis)
      addJardinera([
        [sx * cOff, sz * rCut],
        [sx * (rCut * 0.72), sz * (rCut * 0.78 + dOff)],
        [sx * (maxX - dOff), sz * maxZ],
        [sx * cOff, sz * maxZ]
      ])
    }
  }

  // 3. Central Circular Esplanade & Monumento a Don Miguel Hidalgo
  const esplanade = new THREE.Mesh(new THREE.CylinderGeometry(centerR, centerR + 0.6, 0.24, 32), plazaStoneMat)
  esplanade.position.y = 0.12
  esplanade.receiveShadow = true
  group.add(esplanade)

  const hidalgoMon = new THREE.Group()
  // Tiered octagonal stone plinth
  const step1 = new THREE.Mesh(new THREE.CylinderGeometry(7.2, 7.8, 0.55, 8), paleCantera)
  step1.position.y = 0.42
  step1.receiveShadow = true
  hidalgoMon.add(step1)

  const step2 = new THREE.Mesh(new THREE.CylinderGeometry(5.5, 6.0, 0.6, 8), paleCantera)
  step2.position.y = 0.98
  hidalgoMon.add(step2)

  // Carved square pedestal + classical column
  const pedBase = new THREE.Mesh(new THREE.BoxGeometry(4.2, 3.2, 4.2), canteraMat)
  pedBase.position.y = 2.85
  pedBase.castShadow = true
  hidalgoMon.add(pedBase)

  const pedCap = new THREE.Mesh(new THREE.BoxGeometry(4.8, 0.55, 4.8), paleCantera)
  pedCap.position.y = 4.65
  hidalgoMon.add(pedCap)

  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.45, 5.2, 12), canteraMat)
  shaft.position.y = 7.4
  shaft.castShadow = true
  hidalgoMon.add(shaft)

  const colCap = new THREE.Mesh(new THREE.CylinderGeometry(1.65, 1.25, 0.7, 12), paleCantera)
  colCap.position.y = 10.25
  hidalgoMon.add(colCap)

  // Bronze statue of Don Miguel Hidalgo y Costilla (robe, torso, head, raised right arm)
  const hRobe = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.72, 2.2, 10), bronzeMat)
  hRobe.position.y = 11.7
  hRobe.castShadow = true
  hidalgoMon.add(hRobe)

  const hHead = new THREE.Mesh(new THREE.SphereGeometry(0.32, 10, 8), bronzeMat)
  hHead.position.y = 13.08
  hidalgoMon.add(hHead)

  const hArm = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.12, 1.15, 6), bronzeMat)
  hArm.position.set(0.45, 12.6, 0.15)
  hArm.rotation.z = -0.55
  hidalgoMon.add(hArm)

  group.add(hidalgoMon)

  // Collider for central Monumento a Hidalgo
  colliders.push({
    kind: 'circle',
    x: ALAMEDA_FRAME.cx,
    z: ALAMEDA_FRAME.cz,
    r: 7.5,
    minX: ALAMEDA_FRAME.cx - 7.5,
    maxX: ALAMEDA_FRAME.cx + 7.5,
    minZ: ALAMEDA_FRAME.cz - 7.5,
    maxZ: ALAMEDA_FRAME.cz + 7.5
  })

  // 4. Four symmetrical historic cantera fountains along the cardinal axes
  const fountainOffsets: [number, number][] = [
    [0, -78],
    [0, 78],
    [-76, 0],
    [76, 0]
  ]
  for (const [fx, fz] of fountainOffsets) {
    const f = new THREE.Group()
    f.position.set(fx, 0.14, fz)

    const fPlaza = new THREE.Mesh(new THREE.CylinderGeometry(9.2, 9.5, 0.12, 20), plazaStoneMat)
    fPlaza.position.y = 0.06
    fPlaza.receiveShadow = true
    f.add(fPlaza)

    const fBasin = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 5.0, 0.85, 8), canteraMat)
    fBasin.position.y = 0.45
    fBasin.castShadow = true
    f.add(fBasin)

    const fWater = new THREE.Mesh(new THREE.CylinderGeometry(4.1, 4.1, 0.14, 8), waterMat)
    fWater.position.y = 0.82
    f.add(fWater)

    const fTier = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.9, 2.2, 8), paleCantera)
    fTier.position.y = 1.65
    f.add(fTier)

    const fBowl = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 0.7, 0.42, 10), paleCantera)
    fBowl.position.y = 2.7
    f.add(fBowl)

    group.add(f)

    const [fwx, fwz] = alamedaLocalToWorld(fx, fz)
    colliders.push({
      kind: 'circle',
      x: fwx,
      z: fwz,
      r: 5.0,
      minX: fwx - 5.0,
      maxX: fwx + 5.0,
      minZ: fwz - 5.0,
      maxZ: fwz + 5.0
    })
  }

  // 5. Iconic Perimeter Cantera Low Wall (murete), Pillars & Black Wrought-Iron Fence (rejas perimetrales)
  const gateHalfGap = 9.5
  const pillarPositions: [number, number][] = []

  const addFenceRun = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1)
    if (len < 2) return
    const mx = (x1 + x2) * 0.5
    const mz = (z1 + z2) * 0.5
    const rot = -Math.atan2(z2 - z1, x2 - x1)

    // Low stone wall (murete de cantera)
    const wall = new THREE.Mesh(new THREE.BoxGeometry(len, 0.82, 0.52), canteraMat)
    wall.position.set(mx, 0.41, mz)
    wall.rotation.y = rot
    wall.castShadow = true
    wall.receiveShadow = true
    group.add(wall)

    // Top & bottom iron rails of reja perimetral
    for (const ry of [1.15, 2.45]) {
      const rail = new THREE.Mesh(new THREE.BoxGeometry(len, 0.08, 0.08), ironMat)
      rail.position.set(mx, ry, mz)
      rail.rotation.y = rot
      group.add(rail)
    }

    // Spaced cantera pillars every ~9.5m
    const steps = Math.max(2, Math.round(len / 9.5))
    for (let i = 0; i <= steps; i++) {
      const t = i / steps
      pillarPositions.push([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t])
    }
  }

  // North (Zaragoza) & South (Constituyentes) sides with centered portal openings.
  // South opening is widened to 13.05 m to fit the hero Blender alameda_facade.glb seamlessly (outer pilasters at ±13.05 m).
  const southGateHalfGap = 13.05
  addFenceRun(-hw, -hd, -gateHalfGap, -hd)
  addFenceRun(gateHalfGap, -hd, hw, -hd)
  addFenceRun(-hw, hd, -southGateHalfGap, hd)
  addFenceRun(southGateHalfGap, hd, hw, hd)
  // West (Corregidora) & East (Pasteur) sides with centered portal openings
  for (const sx of [-hw, hw]) {
    addFenceRun(sx, -hd, sx, -gateHalfGap)
    addFenceRun(sx, gateHalfGap, sx, hd)
  }

  // Instanced cantera fence pillars + iron vertical picket bars
  const pillarGeo = new THREE.BoxGeometry(0.74, 2.85, 0.74)
  pillarGeo.translate(0, 1.425, 0)
  const pillarInst = new THREE.InstancedMesh(pillarGeo, paleCantera, pillarPositions.length)
  pillarInst.castShadow = true
  const dummy = new THREE.Object3D()
  pillarPositions.forEach(([px, pz], idx) => {
    dummy.position.set(px, 0, pz)
    dummy.rotation.set(0, 0, 0)
    dummy.scale.set(1, 1, 1)
    dummy.updateMatrix()
    pillarInst.setMatrixAt(idx, dummy.matrix)
  })
  group.add(pillarInst)

  // Instanced vertical iron fence bars along all 4 sides
  const barCoords: [number, number][] = []
  const sampleBars = (x1: number, z1: number, x2: number, z2: number) => {
    const len = Math.hypot(x2 - x1, z2 - z1)
    const count = Math.floor(len / 1.15)
    for (let i = 1; i < count; i++) {
      const t = i / count
      barCoords.push([x1 + (x2 - x1) * t, z1 + (z2 - z1) * t])
    }
  }
  sampleBars(-hw, -hd, -gateHalfGap, -hd)
  sampleBars(gateHalfGap, -hd, hw, -hd)
  sampleBars(-hw, hd, -southGateHalfGap, hd)
  sampleBars(southGateHalfGap, hd, hw, hd)
  for (const sx of [-hw, hw]) {
    sampleBars(sx, -hd, sx, -gateHalfGap)
    sampleBars(sx, gateHalfGap, sx, hd)
  }
  const barGeo = new THREE.BoxGeometry(0.055, 1.78, 0.055)
  barGeo.translate(0, 1.72, 0)
  const barInst = new THREE.InstancedMesh(barGeo, ironMat, barCoords.length)
  barCoords.forEach(([bx, bz], idx) => {
    dummy.position.set(bx, 0, bz)
    dummy.updateMatrix()
    barInst.setMatrixAt(idx, dummy.matrix)
  })
  group.add(barInst)

  // 6. Four Monumental Classical Cantera Entrance Portals (Portadas Históricas de la Alameda)
  const addPortal = (lx: number, lz: number, rotY: number): THREE.Group => {
    const portal = new THREE.Group()
    portal.position.set(lx, 0, lz)
    portal.rotation.y = rotY

    // Paired central triumphal piers
    for (const sx of [-3.9, 3.9]) {
      const mainPier = new THREE.Mesh(new THREE.BoxGeometry(1.5, 6.2, 1.6), canteraMat)
      mainPier.position.set(sx, 3.1, 0)
      mainPier.castShadow = true
      portal.add(mainPier)

      const cap = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.45, 1.95), paleCantera)
      cap.position.set(sx, 6.25, 0)
      portal.add(cap)
    }

    // Outer flanking pedestrian gate piers
    for (const sx of [-8.4, 8.4]) {
      const sidePier = new THREE.Mesh(new THREE.BoxGeometry(1.2, 4.4, 1.3), canteraMat)
      sidePier.position.set(sx, 2.2, 0)
      sidePier.castShadow = true
      portal.add(sidePier)

      // Finial urn (copón de cantera)
      const urn = new THREE.Mesh(new THREE.SphereGeometry(0.42, 8, 6), paleCantera)
      urn.position.set(sx, 4.85, 0)
      portal.add(urn)
    }

    // Classical entablature & triangular pediment spanning the central arch
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(9.8, 1.25, 1.8), canteraMat)
    lintel.position.set(0, 6.9, 0)
    lintel.castShadow = true
    portal.add(lintel)

    const cornice = new THREE.Mesh(new THREE.BoxGeometry(10.6, 0.42, 2.15), paleCantera)
    cornice.position.set(0, 7.68, 0)
    portal.add(cornice)

    // Semicircular ornamental crest above center
    const crest = new THREE.Mesh(new THREE.CylinderGeometry(2.0, 2.2, 0.65, 12, 1, false, 0, Math.PI), paleCantera)
    crest.rotation.z = Math.PI / 2
    crest.rotation.y = Math.PI / 2
    crest.position.set(0, 8.2, 0)
    portal.add(crest)

    // Side pedestrian arch lintels
    for (const sx of [-6.15, 6.15]) {
      const sLintel = new THREE.Mesh(new THREE.BoxGeometry(3.5, 0.72, 1.25), paleCantera)
      sLintel.position.set(sx, 4.4, 0)
      portal.add(sLintel)
    }

    group.add(portal)
    return portal
  }

  // North Zaragoza Baroque Terracotta Portal with white volutes + pedestrian stone explanada + circular fountain (exact from sheet_10!)
  const zaragozaPortal = new THREE.Group()
  zaragozaPortal.position.set(0, 0, -hd)
  const terraMat = new THREE.MeshStandardMaterial({ color: 0xc45638, roughness: 0.78 })
  const whiteTrim = new THREE.MeshStandardMaterial({ color: 0xf4eee6, roughness: 0.74 })

  // Wide stone pedestrian explanada outside Zaragoza entrance (cars do NOT pass here!)
  const zExplanada = new THREE.Mesh(new THREE.BoxGeometry(118, 0.16, 22), plazaStoneMat)
  zExplanada.position.set(0, 0.08, -11)
  zExplanada.receiveShadow = true
  zaragozaPortal.add(zExplanada)

  // Circular stone fountain right in front of the Zaragoza baroque arch (sheet_10 top-right!)
  const zFountainRim = new THREE.Mesh(new THREE.CylinderGeometry(5.2, 5.5, 0.85, 24), paleCantera)
  zFountainRim.position.set(0, 0.45, -10.5)
  zFountainRim.castShadow = true
  zaragozaPortal.add(zFountainRim)
  const zFountainWater = new THREE.Mesh(new THREE.CylinderGeometry(4.6, 4.6, 0.16, 24), waterMat)
  zFountainWater.position.set(0, 0.82, -10.5)
  zaragozaPortal.add(zFountainWater)

  // Iconic terracotta baroque archway with white curved scroll volutes (volutas blancas!)
  for (const sx of [-3.6, 3.6]) {
    const p = new THREE.Mesh(new THREE.BoxGeometry(1.75, 6.8, 1.8), terraMat)
    p.position.set(sx, 3.4, 0)
    p.castShadow = true
    zaragozaPortal.add(p)
    const volute = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.34, 8, 14, Math.PI), whiteTrim)
    volute.position.set(sx * 1.48, 5.1, 0)
    volute.rotation.z = sx > 0 ? -Math.PI / 2 : Math.PI / 2
    zaragozaPortal.add(volute)
    const flankWall = new THREE.Mesh(new THREE.BoxGeometry(3.2, 4.4, 1.3), terraMat)
    flankWall.position.set(sx * 2.15, 2.2, 0)
    zaragozaPortal.add(flankWall)
  }
  const zTop = new THREE.Mesh(new THREE.BoxGeometry(9.2, 2.2, 1.9), terraMat)
  zTop.position.set(0, 7.6, 0)
  zTop.castShadow = true
  zaragozaPortal.add(zTop)
  const zCrest = new THREE.Mesh(new THREE.CylinderGeometry(2.4, 2.6, 1.2, 12, 1, false, 0, Math.PI), terraMat)
  zCrest.rotation.z = Math.PI / 2
  zCrest.rotation.y = Math.PI / 2
  zCrest.position.set(0, 9.1, 0)
  zaragozaPortal.add(zCrest)
  const zCornice = new THREE.Mesh(new THREE.BoxGeometry(9.8, 0.42, 2.2), whiteTrim)
  zCornice.position.set(0, 6.6, 0)
  zaragozaPortal.add(zCornice)
  group.add(zaragozaPortal)

  const southFallbackPortal = addPortal(0, hd, Math.PI) // Fallback while alameda_facade.glb loads
  addPortal(-hw, 0, Math.PI / 2)  // West entrance (Av. Corregidora)
  addPortal(hw, 0, -Math.PI / 2)  // East entrance (Av. Luis Pasteur)

  // Hero Blender 4.5 facade for the main Av. Constituyentes entrance (front = glTF -Z -> rotY = PI faces +Z toward avenue)
  let sharedLampGlowMat: THREE.MeshStandardMaterial | null = null
  const heroLampMats: THREE.MeshStandardMaterial[] = []
  const bindLampMat = (lampGlowMat: THREE.MeshStandardMaterial) => {
    sharedLampGlowMat = lampGlowMat
    for (const m of heroLampMats) {
      m.emissive.copy(lampGlowMat.emissive)
      m.emissiveIntensity = lampGlowMat.emissiveIntensity
    }
  }

  void loadPs1Glb('./models/alameda_facade.glb', { cloneMaterials: true })
    .then((glb) => {
      glb.scene.position.set(0, 0.0, hd)
      glb.scene.rotation.y = Math.PI
      const lampMats = glb.findMaterials((name) => name.includes('AlamedaLamp'))
      heroLampMats.push(...lampMats)
      // Sync glowing lantern globes automatically whenever main.ts updates city.lampGlowMat for day/sunset/night
      if (lampMats.length > 0) {
        if (sharedLampGlowMat) {
          for (const m of lampMats) {
            m.emissive.copy(sharedLampGlowMat.emissive)
            m.emissiveIntensity = sharedLampGlowMat.emissiveIntensity
          }
        }
        glb.scene.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            const mesh = obj as THREE.Mesh
            const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
            if (mats.some((m) => lampMats.includes(m as THREE.MeshStandardMaterial))) {
              mesh.onBeforeRender = () => {
                if (!sharedLampGlowMat) return
                for (const m of lampMats) {
                  m.emissive.copy(sharedLampGlowMat.emissive)
                  m.emissiveIntensity = sharedLampGlowMat.emissiveIntensity
                }
              }
            }
          }
        })
      }
      southFallbackPortal.visible = false
      group.add(glb.scene)
    })
    .catch(() => {
      // Keep procedural fallback portal visible if model fetch fails
    })

  // 7. Outdoor Photo Exhibition Banners mounted along the Alameda iron fence facing Av. Constituyentes (exact from Street View!)
  const exhibitColors = [0xd6c3a5, 0x3b6e8c, 0xa84638, 0x4b7f52, 0xc79238, 0x625478]
  for (let bx = -hw + 18; bx <= hw - 18; bx += 16) {
    if (Math.abs(bx) < gateHalfGap + 6) continue
    const frame = new THREE.Mesh(
      new THREE.BoxGeometry(2.8, 1.35, 0.08),
      new THREE.MeshStandardMaterial({ color: exhibitColors[Math.abs(Math.round(bx)) % exhibitColors.length], roughness: 0.65 })
    )
    frame.position.set(bx, 1.82, hd + 0.12)
    group.add(frame)
  }

  return { group, bindLampMat }
}

/**
 * Iconic Querétaro Centro Histórico Landmarks
 */
function buildHistoricLandmarks(
  data: CityData,
  canteraTex: THREE.CanvasTexture,
  colliders: ColliderShape[],
  sampleY: (x: number, z: number) => number
): THREE.Group {
  const group = new THREE.Group()
  const lm = data.landmarks

  const canteraMat = new THREE.MeshStandardMaterial({ map: canteraTex, color: 0xf7e3d3, roughness: 0.78 })
  const paleStone = new THREE.MeshStandardMaterial({ color: 0xeee1cf, roughness: 0.8 })
  const copperMat = new THREE.MeshStandardMaterial({ color: 0x47776c, roughness: 0.45, metalness: 0.35 })
  const goldMat = new THREE.MeshStandardMaterial({ color: 0xd6a63b, roughness: 0.32, metalness: 0.72 })
  const tileDomeMat = new THREE.MeshStandardMaterial({ color: 0xd17e43, roughness: 0.42, metalness: 0.12 })
  const blueTileMat = new THREE.MeshStandardMaterial({ color: 0x3b6796, roughness: 0.38, metalness: 0.15 })
  const ironMat = new THREE.MeshStandardMaterial({ color: 0x26292b, roughness: 0.5, metalness: 0.65 })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x4ea3b8, roughness: 0.14, metalness: 0.15 })

  const addCircleCollider = (x: number, z: number, r: number) => {
    colliders.push({
      kind: 'circle',
      x,
      z,
      r,
      minX: x - r,
      maxX: x + r,
      minZ: z - r,
      maxZ: z + r
    })
  }

  const addChurch = (
    x: number,
    z: number,
    opts: { naveW: number; naveL: number; towerH: number; domeColor: THREE.Material; rot?: number; buttresses?: boolean }
  ) => {
    const ch = new THREE.Group()
    ch.position.set(x, sampleY(x, z), z)
    ch.rotation.y = opts.rot ?? 0

    // Downward stone plinth skirt so wide church footprints never float on slopes
    const plinth = new THREE.Mesh(new THREE.BoxGeometry(opts.naveW + 0.6, 2.2, opts.naveL + 0.6), canteraMat)
    plinth.position.y = -1.0
    ch.add(plinth)

    const nave = new THREE.Mesh(new THREE.BoxGeometry(opts.naveW, 13.5, opts.naveL), canteraMat)
    nave.position.y = 6.75
    nave.castShadow = true
    nave.receiveShadow = true
    ch.add(nave)

    // Baroque front facade pediment
    const pediment = new THREE.Mesh(new THREE.CylinderGeometry(0, opts.naveW * 0.42, 4.5, 4), paleStone)
    pediment.rotation.y = Math.PI / 4
    pediment.position.set(0, 15.2, -opts.naveL * 0.45)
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
    drum.position.set(0, 15.0, opts.naveL * 0.12)
    ch.add(drum)

    const dome = new THREE.Mesh(new THREE.SphereGeometry(4.5, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.5), opts.domeColor)
    dome.position.set(0, 16.5, opts.naveL * 0.12)
    dome.castShadow = true
    ch.add(dome)

    const lantern = new THREE.Mesh(new THREE.CylinderGeometry(0.9, 1.1, 2.5, 8), goldMat)
    lantern.position.set(0, 21.9, opts.naveL * 0.12)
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

  // 1. Templo y Convento de la Santa Cruz — Blender hero on its real OSM
  // footprint (b[821] temple + b[822] convent wing, suppressed above by index;
  // scripts/blender/build_templo_cruz.py). Explicitly commissioned hero,
  // rule #7 exception. Procedural church kept only as load fallback.
  const cruzHero = new THREE.Group()
  cruzHero.position.set(158.5, sampleY(158.5, -28.5), -28.5)
  cruzHero.rotation.y = 0.16
  void loadPs1Glb('./models/templo_cruz.glb', { cloneMaterials: false })
    .then((loaded) => {
      cruzHero.add(loaded.scene)
    })
    .catch(() => {
      addChurch(lm.cruz[0] + 18, lm.cruz[1] - 4, { naveW: 15, naveL: 30, towerH: 22, domeColor: tileDomeMat, rot: 0.25 })
    })
  group.add(cruzHero)
  addCircleCollider(142, -22, 15)
  addCircleCollider(163, -25, 16)
  addCircleCollider(182, -27, 12)
  addCircleCollider(155, -39, 14)

  // 2. Templo de San Francisco (next to Jardín Zenea)
  addChurch(lm.jardin_zenea[0] + 38, lm.jardin_zenea[1] + 22, { naveW: 15, naveL: 28, towerH: 26, domeColor: blueTileMat, rot: -0.15 })

  // 3. Templo de Santa Rosa de Viterbo (with iconic flying buttresses)
  addChurch(lm.santa_rosa[0], lm.santa_rosa[1], { naveW: 14, naveL: 30, towerH: 27, domeColor: blueTileMat, rot: 0.1, buttresses: true })

  // 4. Catedral de Querétaro (San Felipe Neri)
  addChurch(lm.catedral[0], lm.catedral[1], { naveW: 15, naveL: 28, towerH: 24, domeColor: tileDomeMat, rot: 0.05 })

  // 5. Jardín Zenea — Victorian octagonal Kiosco
  const kiosco = new THREE.Group()
  kiosco.position.set(lm.jardin_zenea[0], sampleY(lm.jardin_zenea[0], lm.jardin_zenea[1]) + 0.08, lm.jardin_zenea[1])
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
  addCircleCollider(lm.jardin_zenea[0], lm.jardin_zenea[1], 6.2)

  // 6. Plaza de Armas — Fuente del Marqués de la Villa del Villar del Águila
  const fountain = new THREE.Group()
  fountain.position.set(lm.plaza_armas[0], sampleY(lm.plaza_armas[0], lm.plaza_armas[1]) + 0.08, lm.plaza_armas[1])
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
  addCircleCollider(lm.plaza_armas[0], lm.plaza_armas[1], 4.8)

  // 7. Monumento a la Corregidora (Jardín de la Corregidora)
  const corregidora = new THREE.Group()
  corregidora.position.set(lm.jardin_corregidora[0], sampleY(lm.jardin_corregidora[0], lm.jardin_corregidora[1]) + 0.08, lm.jardin_corregidora[1])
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
  addCircleCollider(lm.jardin_corregidora[0], lm.jardin_corregidora[1], 3.8)

  // 8. Mirador de los Arcos stone balcony terrace — tilted flush to Loma de Sangremal slope,
  // seated cleanly at +0.02m so adjacent cobblestone roads (+0.08m) render crisply on top without oval clipping
  const mirador = new THREE.Group()
  const mx = lm.mirador[0]
  const mz = lm.mirador[1]
  const my = sampleY(mx, mz)
  mirador.position.set(mx, my + 0.02, mz)
  const mEps = 4.0
  const mdx = (sampleY(mx + mEps, mz) - sampleY(mx - mEps, mz)) / (2 * mEps)
  const mdz = (sampleY(mx, mz + mEps) - sampleY(mx, mz - mEps)) / (2 * mEps)
  const mNormal = new THREE.Vector3(-mdx, 1, -mdz).normalize()
  mirador.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), mNormal)
  const mDeck = new THREE.Mesh(new THREE.CylinderGeometry(9.0, 9.8, 2.2, 20), paleStone)
  mDeck.position.y = -1.1
  mDeck.receiveShadow = true
  mirador.add(mDeck)
  const mPillar = new THREE.Mesh(new THREE.BoxGeometry(0.9, 2.6, 0.9), canteraMat)
  mPillar.position.set(6.5, 1.3, 0)
  mPillar.castShadow = true
  mirador.add(mPillar)
  group.add(mirador)

  // 9. Glorieta de EL TANQUE (historic circular colonial stone cistern & mustard-ochre corner fountains from sheet_13!)
  const tanque = new THREE.Group()
  tanque.position.set(lm.el_tanque[0], sampleY(lm.el_tanque[0], lm.el_tanque[1]), lm.el_tanque[1])
  const tSkirt = new THREE.Mesh(new THREE.CylinderGeometry(24.8, 25.6, 2.0, 32), canteraMat)
  tSkirt.position.y = -0.95
  tanque.add(tSkirt)
  const stoneGrey = new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), color: 0xb2a89a, roughness: 0.92 })
  const darkBrick = new THREE.MeshStandardMaterial({ map: canteraTex, color: 0x9c5744, roughness: 0.88 })
  const mustardMat = new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), color: 0xe4a73d, roughness: 0.84 })
  const hedgeMat = new THREE.MeshStandardMaterial({ map: getPs1FoliageTexture(), color: 0x52883c, roughness: 0.94 })

  // Circular battered grey masonry cistern drum
  const tBase = new THREE.Mesh(new THREE.CylinderGeometry(18.5, 21.5, 5.2, 28), stoneGrey)
  tBase.position.y = 2.6
  tBase.castShadow = true
  tBase.receiveShadow = true
  tanque.add(tBase)

  // Dark terracotta-red brick upper ring & stone cornice
  const tUpper = new THREE.Mesh(new THREE.CylinderGeometry(18.3, 18.6, 2.3, 28), darkBrick)
  tUpper.position.y = 6.3
  tUpper.castShadow = true
  tanque.add(tUpper)

  const tCornice = new THREE.Mesh(new THREE.CylinderGeometry(19.1, 18.8, 0.55, 28), paleStone)
  tCornice.position.y = 7.6
  tanque.add(tCornice)

  // Surrounding circular garden lawn skirt
  const tLawn = new THREE.Mesh(new THREE.CylinderGeometry(24.5, 25.0, 0.35, 32), hedgeMat)
  tLawn.position.y = 0.175
  tLawn.receiveShadow = true
  tanque.add(tLawn)

  // Four bold golden-mustard ochre corner buttress towers with arched stone wall fountains (sheet_13!)
  for (let k = 0; k < 4; k++) {
    const a = (k / 4) * Math.PI * 2 + 0.4
    const pGroup = new THREE.Group()
    pGroup.position.set(Math.cos(a) * 19.5, 0, Math.sin(a) * 19.5)
    pGroup.rotation.y = -a + Math.PI / 2
    const tower = new THREE.Mesh(new THREE.BoxGeometry(6.8, 8.2, 3.8), mustardMat)
    tower.position.y = 4.1
    tower.castShadow = true
    pGroup.add(tower)
    const cap = new THREE.Mesh(new THREE.BoxGeometry(7.5, 0.65, 4.4), paleStone)
    cap.position.y = 8.4
    pGroup.add(cap)
    const basin = new THREE.Mesh(new THREE.CylinderGeometry(2.2, 2.4, 0.9, 10), paleStone)
    basin.position.set(0, 0.55, 2.2)
    pGroup.add(basin)
    const waterDisc = new THREE.Mesh(new THREE.CylinderGeometry(1.85, 1.85, 0.16, 10), waterMat)
    waterDisc.position.set(0, 0.95, 2.2)
    pGroup.add(waterDisc)
    tanque.add(pGroup)
  }
  group.add(tanque)
  addCircleCollider(lm.el_tanque[0], lm.el_tanque[1], 22.8)

  return group
}

function buildTreesAndLamps(
  data: CityData,
  sampleY: (x: number, z: number) => number,
  canopyTrees?: Vec2[],
  skipLegacyTree?: (x: number, z: number) => boolean
): { group: THREE.Group; lampGlowMat: THREE.MeshStandardMaterial } {
  const group = new THREE.Group()
  const alamedaBaseY = sampleY(ALAMEDA_FRAME.cx, ALAMEDA_FRAME.cz)
  const groundYForPoint = (x: number, z: number): number => {
    const [alx, alz] = worldToAlamedaLocal(x, z)
    if (Math.abs(alx) < ALAMEDA_FRAME.halfW && Math.abs(alz) < ALAMEDA_FRAME.halfD) {
      return alamedaBaseY
    }
    return sampleY(x, z)
  }

  const treePoints: { x: number; z: number; scale: number; jacaranda: boolean }[] = []

  for (const [x, z] of data.trees) {
    treePoints.push({ x, z, scale: 0.85 + hash2(x, z) * 0.45, jacaranda: hash2(z, x) > 0.72 })
  }

  const addParkCluster = (cx: number, cz: number, rx: number, rz: number, count: number, jacRatio = 0.25) => {
    for (let i = 0; i < count; i++) {
      const a = hash2(cx + i * 3.1, cz - i * 1.7) * Math.PI * 2
      const r = Math.sqrt(hash2(cz + i * 2.3, cx + i * 5.9))
      const x = cx + Math.cos(a) * rx * r
      const z = cz + Math.sin(a) * rz * r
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
  const blockedSpots: [number, number, number][] = [
    [974.5, -131.0, 20],
    [lm.bernardo_quintana_arcos[0], lm.bernardo_quintana_arcos[1], 44],
    [499.3, -1.1, 18],
    [92.1, 26.8, 16],
    [-461.1, -13.1, 18],
    [-771.8, 4.9, 20],
    [-292.0, 740.0, 18],
    [-61.1, -632.3, 18]
  ]
  const isClearOfRoads = (tx: number, tz: number) => {
    for (const [bx, bz, br] of blockedSpots) {
      if (Math.hypot(tx - bx, tz - bz) < br) return false
    }
    for (const r of data.roads) {
      const minClear = r.w * 0.46 + 2.8
      const pts = r.p
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, z1] = pts[i]
        const [x2, z2] = pts[i + 1]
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

  // Dense lush multi-layered trees inside Alameda Hidalgo's 8 lawn quadrants + towering perimeter laureles along Constituyentes!
  const maxX = ALAMEDA_FRAME.halfW - 12
  const maxZ = ALAMEDA_FRAME.halfD - 12
  for (let i = 0; i < 340; i++) {
    const lx = (hash2(i * 1.37, 42.1) * 2 - 1) * maxX
    const lz = (hash2(19.7, i * 2.13) * 2 - 1) * maxZ
    if (Math.hypot(lx, lz) < 30) continue
    if (Math.abs(lx) < 10.0 || Math.abs(lz) < 10.0) continue
    if (Math.abs(Math.abs(lx) - Math.abs(lz)) < 9.0) continue
    const [wx, wz] = alamedaLocalToWorld(lx, lz)
    treePoints.push({
      x: wx,
      z: wz,
      scale: 1.15 + hash2(wx, wz) * 0.78,
      jacaranda: hash2(wx * 1.4, wz * 1.9) < 0.18
    })
  }
  // Towering old shade laureles lining Alameda's outer Constituyentes sidewalk (just like mov3_02 & mov3_03!)
  for (let lx = -ALAMEDA_FRAME.halfW + 14; lx <= ALAMEDA_FRAME.halfW - 14; lx += 24) {
    if (Math.abs(lx) < 14) continue
    const [wx, wz] = alamedaLocalToWorld(lx, ALAMEDA_FRAME.halfD + 4.5)
    treePoints.push({ x: wx, z: wz, scale: 1.35 + hash2(lx, 7) * 0.35, jacaranda: false })
  }

  addParkCluster(lm.jardin_zenea[0], lm.jardin_zenea[1], 28, 30, 24, 0.35)
  addParkCluster(lm.plaza_armas[0], lm.plaza_armas[1], 28, 28, 22, 0.28)
  addParkCluster(lm.jardin_guerrero[0], lm.jardin_guerrero[1], 32, 32, 26, 0.3)
  addParkCluster(lm.jardin_corregidora[0], lm.jardin_corregidora[1], 22, 22, 18, 0.35)

  // Lush dense trees lining BOTH sidewalks & parks of Calzada de los Arcos (matching Street View canopy!)
  const aq = lm.acueducto_line
  if (aq.length >= 3) {
    const [x1, z1] = aq[1]
    const [x2, z2] = aq[2]
    const dx = x2 - x1
    const dz = z2 - z1
    const len = Math.hypot(dx, dz)
    const nx = -dz / len
    const nz = dx / len
    for (let d = 22; d < len - 22; d += 21) {
      const bx = x1 + (dx / len) * d
      const bz = z1 + (dz / len) * d
      if (Math.hypot(bx - lm.bernardo_quintana_arcos[0], bz - lm.bernardo_quintana_arcos[1]) < 42) continue
      for (const side of [-16.2, 15.8, -22.5, 22.0]) {
        if (Math.abs(side) > 18 && hash2(d, side) > 0.55) continue
        treePoints.push({
          x: bx + nx * side + (hash2(side, d) - 0.5) * 1.5,
          z: bz + nz * side + (hash2(d, side) - 0.5) * 1.5,
          scale: 0.92 + hash2(bx, side) * 0.58,
          jacaranda: hash2(d, side) < 0.14
        })
      }
    }
  }

  // Extra real green canopy trees detected from Esri World Imagery (strictly outside roads/BQ/Distrito Alameda hero boxes)
  if (canopyTrees && canopyTrees.length > 0) {
    const daCos = Math.cos(0.362)
    const daSin = Math.sin(0.362)
    for (let i = 0; i < canopyTrees.length; i++) {
      const [cx, cz] = canopyTrees[i]
      const [bp, bq] = bqLoc(cx, cz)
      if (Math.abs(bp) < 38 && bq > -72 && bq < 82) continue
      const daDx = cx + 200
      const daDz = cz - 750
      const daU = daDx * daCos - daDz * daSin
      const daV = daDx * daSin + daDz * daCos
      if (daU >= -172 && daU <= 125 && daV >= -25 && daV <= 198 && !(daU < -134 && daV < 34)) continue
      treePoints.push({
        x: cx,
        z: cz,
        scale: 0.92 + hash2(cx * 0.7, cz * 0.9) * 0.56,
        jacaranda: hash2(cz * 1.1, cx * 0.8) > 0.84
      })
    }
  }

  const safeTrees = treePoints.filter((t) => isClearOfRoads(t.x, t.z) && !(skipLegacyTree?.(t.x, t.z)))

  // Authentic organic Querétaro tree silhouettes (broad irregular spreading Laureles/Ficus — NO lollipop spheres!)
  const trunkGeo = new THREE.CylinderGeometry(0.16, 0.32, 3.6, 7)
  trunkGeo.translate(0, 1.8, 0)
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.94 })

  // 4-lobe irregular flattened broad spreading crown geometry (looks like real Laureles & Pirules!)
  const crownMain = new THREE.IcosahedronGeometry(2.3, 1)
  crownMain.scale(1.22, 0.72, 1.15)
  crownMain.translate(0, 4.9, 0)

  const crownL1 = new THREE.IcosahedronGeometry(1.75, 1)
  crownL1.scale(1.15, 0.68, 1.05)
  crownL1.translate(1.55, 4.2, 0.7)

  const crownL2 = new THREE.IcosahedronGeometry(1.65, 1)
  crownL2.scale(1.08, 0.65, 1.15)
  crownL2.translate(-1.45, 4.35, -0.65)

  const crownL3 = new THREE.IcosahedronGeometry(1.45, 1)
  crownL3.scale(1.05, 0.72, 1.05)
  crownL3.translate(0.4, 5.45, -1.05)

  const greenTrees = safeTrees.filter((t) => !t.jacaranda)
  const jacTrees = safeTrees.filter((t) => t.jacaranda)

  const dummy = new THREE.Object3D()

  const trunkInst = new THREE.InstancedMesh(trunkGeo, trunkMat, safeTrees.length)
  trunkInst.castShadow = true
  safeTrees.forEach((t, i) => {
    dummy.position.set(t.x, groundYForPoint(t.x, t.z), t.z)
    dummy.rotation.set(0, hash2(t.x, t.z) * Math.PI * 2, 0)
    dummy.scale.set(t.scale, t.scale, t.scale)
    dummy.updateMatrix()
    trunkInst.setMatrixAt(i, dummy.matrix)
  })
  group.add(trunkInst)

  // Realistic varied natural greens (olive, laurel, deep ficus, sunlit canopy)
  const leafPalette = ['#4b7a38', '#3f6c30', '#5a8c40', '#58783e', '#659446']
  const greenMat = new THREE.MeshStandardMaterial({ map: getPs1FoliageTexture(), color: 0xffffff, roughness: 0.92 })
  const greenInst1 = new THREE.InstancedMesh(crownMain, greenMat, greenTrees.length)
  const greenInst2 = new THREE.InstancedMesh(crownL1, greenMat, greenTrees.length)
  const greenInst3 = new THREE.InstancedMesh(crownL2, greenMat, greenTrees.length)
  const greenInst4 = new THREE.InstancedMesh(crownL3, greenMat, greenTrees.length)
  greenInst1.castShadow = true
  greenInst1.receiveShadow = true
  const gCol = new THREE.Color()
  const gColDark = new THREE.Color()
  greenTrees.forEach((t, i) => {
    const rotY = hash2(t.z, t.x) * Math.PI * 2
    dummy.position.set(t.x, groundYForPoint(t.x, t.z), t.z)
    dummy.rotation.set(0, rotY, 0)
    dummy.scale.set(t.scale * 1.15, t.scale * 0.96, t.scale * 1.15)
    dummy.updateMatrix()
    greenInst1.setMatrixAt(i, dummy.matrix)
    greenInst2.setMatrixAt(i, dummy.matrix)
    greenInst3.setMatrixAt(i, dummy.matrix)
    greenInst4.setMatrixAt(i, dummy.matrix)
    const hex = leafPalette[Math.floor(hash2(t.x * 1.1, t.z * 0.9) * leafPalette.length)]
    gCol.set(hex)
    gColDark.copy(gCol).multiplyScalar(0.84)
    greenInst1.setColorAt(i, gCol)
    greenInst2.setColorAt(i, gColDark)
    greenInst3.setColorAt(i, gCol)
    greenInst4.setColorAt(i, gCol)
  })
  group.add(greenInst1, greenInst2, greenInst3, greenInst4)

  // Signature Querétaro spring Jacarandas (softer lavender-purple multi-lobe crowns)
  const jacMat = new THREE.MeshStandardMaterial({ map: getPs1FoliageTexture(), color: 0xa67ee0, roughness: 0.9 })
  const jacInst1 = new THREE.InstancedMesh(crownMain, jacMat, jacTrees.length)
  const jacInst2 = new THREE.InstancedMesh(crownL1, jacMat, jacTrees.length)
  const jacInst3 = new THREE.InstancedMesh(crownL2, jacMat, jacTrees.length)
  jacInst1.castShadow = true
  jacInst1.receiveShadow = true
  jacTrees.forEach((t, i) => {
    dummy.position.set(t.x, groundYForPoint(t.x, t.z), t.z)
    dummy.rotation.set(0, hash2(t.x, t.z) * Math.PI * 2, 0)
    dummy.scale.set(t.scale * 1.05, t.scale * 0.88, t.scale * 1.05)
    dummy.updateMatrix()
    jacInst1.setMatrixAt(i, dummy.matrix)
    jacInst2.setMatrixAt(i, dummy.matrix)
    jacInst3.setMatrixAt(i, dummy.matrix)
  })
  group.add(jacInst1, jacInst2, jacInst3)

  // Iconic tall Querétaro Washingtonia Palm Trees — instanced trunks + merged fronds (143 -> 2 draw calls!)
  const palmPlacements: { x: number; z: number; h: number }[] = []
  if (aq.length >= 3) {
    const [x1, z1] = aq[1]
    const [x2, z2] = aq[2]
    const dx = x2 - x1
    const dz = z2 - z1
    const len = Math.hypot(dx, dz)
    const nx = -dz / len
    const nz = dx / len
    for (const d of [45, 95, 160, 290, 660, 740, 1080]) {
      const side = d % 2 === 0 ? 15.8 : -16.5
      palmPlacements.push({
        x: x1 + (dx / len) * d + nx * side,
        z: z1 + (dz / len) * d + nz * side,
        h: 10.0 + hash2(d, side) * 3.5
      })
    }
  }
  for (const [px, pz] of [[-338, 766], [-322, 759], [-302, 752], [-274, 741]]) {
    palmPlacements.push({ x: px, z: pz, h: 9.2 + hash2(px, pz) * 2.2 })
  }
  if (palmPlacements.length > 0) {
    const pTrunkMat = new THREE.MeshStandardMaterial({ color: 0x876f5a, roughness: 0.94 })
    const pFrondMat = new THREE.MeshStandardMaterial({ color: 0x457d38, roughness: 0.82, side: THREE.DoubleSide })
    const pTrunkGeo = new THREE.CylinderGeometry(0.17, 0.34, 1.0, 8)
    pTrunkGeo.translate(0, 0.5, 0)
    const frondParts: THREE.BufferGeometry[] = []
    for (let f = 0; f < 12; f++) {
      const fa = (f / 12) * Math.PI * 2
      const droop = f % 2 === 0 ? 0.55 : 0.92
      const curve = new THREE.QuadraticBezierCurve3(
        new THREE.Vector3(0, 0, 0),
        new THREE.Vector3(Math.sin(fa) * 1.75, 0.95, Math.cos(fa) * 1.75),
        new THREE.Vector3(Math.sin(fa) * 3.1, -droop, Math.cos(fa) * 3.1)
      )
      const fGeo = new THREE.TubeGeometry(curve, 8, 0.14, 4, false)
      fGeo.scale(1, 0.42, 1)
      frondParts.push(normalizeForMerge(fGeo))
      fGeo.dispose()
    }
    const pCrownGeo = mergeGeometries(frondParts, false)!
    for (const fp of frondParts) fp.dispose()
    const pTrunkInst = new THREE.InstancedMesh(pTrunkGeo, pTrunkMat, palmPlacements.length)
    const pCrownInst = new THREE.InstancedMesh(pCrownGeo, pFrondMat, palmPlacements.length)
    pTrunkInst.castShadow = true
    pCrownInst.castShadow = true
    palmPlacements.forEach((pl, i) => {
      const gy = groundYForPoint(pl.x, pl.z)
      dummy.position.set(pl.x, gy, pl.z)
      dummy.rotation.set(0, hash2(pl.x, pl.z) * Math.PI * 2, 0)
      dummy.scale.set(1, pl.h, 1)
      dummy.updateMatrix()
      pTrunkInst.setMatrixAt(i, dummy.matrix)
      dummy.position.set(pl.x, gy + pl.h, pl.z)
      dummy.scale.set(1, 1, 1)
      dummy.updateMatrix()
      pCrownInst.setMatrixAt(i, dummy.matrix)
    })
    pTrunkInst.instanceMatrix.needsUpdate = true
    pCrownInst.instanceMatrix.needsUpdate = true
    group.add(pTrunkInst, pCrownInst)
  }

  // Colonial streetlamps along Los Arcos, historic plazas, and Alameda Hidalgo esplanade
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
  for (const [cx, cz, rad] of [
    [lm.plaza_armas[0], lm.plaza_armas[1], 24],
    [lm.jardin_zenea[0], lm.jardin_zenea[1], 28],
    [lm.cruz[0], lm.cruz[1], 22],
    [ALAMEDA_FRAME.cx, ALAMEDA_FRAME.cz, 24]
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
    emissiveIntensity: 0.12,
    roughness: 0.2
  })
  const bulbInst = new THREE.InstancedMesh(bulbGeo, lampGlowMat, lampPoints.length)

  lampPoints.forEach(([x, z], i) => {
    dummy.position.set(x, groundYForPoint(x, z), z)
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
 * Clean distant Querétaro mountain horizon (Cerro del Cimatario, Lomas de Milenio III, Campanario):
 * Placed strictly FAR outside the drivable city (>2,850 m away) so mountains NEVER intersect any street,
 * and ZERO floating cubes in the sky!
 */
function buildDistantHorizon(sampleY: (x: number, z: number) => number): THREE.Group {
  const group = new THREE.Group()

  const ridgeNearMat = new THREE.MeshStandardMaterial({ color: 0x8d9b84, roughness: 0.96, metalness: 0 })
  const ridgeFarMat = new THREE.MeshStandardMaterial({ color: 0x83969a, roughness: 0.96, metalness: 0 })

  // Distant mountain ridges around the Querétaro valley (same real silhouettes: Cimatario, La Cañada, Juriquilla, Campanario)
  const ridges: [number, number, number, number, number, number, boolean][] = [
    [220, 3250, 950, 215, 1.8, 0.72, false],    // Cerro del Cimatario (far South)
    [-1650, 3050, 820, 155, 1.5, 0.75, true],   // South-West hills
    [3350, -820, 850, 175, 1.25, 0.95, false],  // Lomas de Milenio III / La Cañada (far East)
    [3280, 920, 820, 150, 1.25, 0.9, false],    // Loma Dorada (far South-East)
    [-3250, -1450, 850, 145, 1.35, 0.85, true], // Far West-North hills
    [250, -3150, 950, 170, 1.7, 0.72, true],    // North ridge (Juriquilla / Álamos)
    [2250, -2750, 850, 160, 1.4, 0.8, true],    // North-East ridge (Campanario)
    // Secondary overlapping ridges for a more natural, layered horizon line
    [-650, 3420, 780, 120, 1.6, 0.7, true],
    [1500, 3280, 760, 110, 1.5, 0.75, true],
    [3550, 120, 760, 135, 1.1, 1.0, true],
    [-3100, 650, 760, 125, 1.15, 0.95, true],
    [-950, -3300, 800, 145, 1.5, 0.8, true]
  ]

  for (const [x, z, r, h, sx, sz, far] of ridges) {
    const geo = new THREE.SphereGeometry(r, 22, 10, 0, Math.PI * 2, 0, Math.PI * 0.5)
    geo.scale(sx, h / r, sz)
    const mesh = new THREE.Mesh(geo, far ? ridgeFarMat : ridgeNearMat)
    mesh.position.set(x, -14, z)
    group.add(mesh)
  }

  // Dense 360° PS1 outer-horizon Querétaro urban skyline (multi-tier instanced city blocks
  // wrapping outside the playable bounds so ZERO flat barren terrain shows from any angle!)
  const bodyMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.92 })
  const roofMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.90 })
  const bodyGeo = new THREE.BoxGeometry(1, 1, 1)
  bodyGeo.translate(0, 0.5, 0)
  const roofGeo = new THREE.BoxGeometry(1, 1, 1)
  roofGeo.translate(0, 0.5, 0)

  const wallPalette = ['#e7d8c3', '#d8b498', '#c9a68b', '#dcd6cc', '#cfb8a0', '#b8b0a4', '#e0c7a8', '#c48f74']
  const roofPalette = ['#b7684d', '#8e7e72', '#a89f94', '#9c5a44', '#7b7874', '#c2a78c', '#6e7278']
  const blockPlacements: { x: number; z: number; y: number; w: number; d: number; h: number; yaw: number; wc: THREE.Color; rc: THREE.Color }[] = []

  const TARGET_BLOCKS = 920
  let seed = 0
  while (blockPlacements.length < TARGET_BLOCKS && seed < 4000) {
    const i = seed++
    const r1 = hash2(i * 1.31 + 0.7, 17.7)
    const r2 = hash2(i * 2.17 + 5.1, 3.3)
    const r3 = hash2(i * 0.73 + 9.4, 41.2)
    const r4 = hash2(i * 3.19 + 2.2, 63.7)
    const ang = (i / TARGET_BLOCKS) * Math.PI * 2 + (r1 - 0.5) * 0.14
    const rad = 1480 + Math.pow(r2, 0.85) * 1450
    const x = Math.cos(ang) * rad
    const z = Math.sin(ang) * rad
    // Stay strictly outside the playable built city box (perimeter
    // x [-1600, 1860], z [-1020, 1160] + ~80 m, incl. Av. Universidad slice)
    if (x > -1855 && x < 1940 && z > -1100 && z < 1240) continue
    const w = 18 + r3 * 36
    const d = 14 + r4 * 30
    const tier = r2 < 0.72 ? 1 + Math.floor(r3 * 2) : 2 + Math.floor(r4 * 3)
    const h = 4.5 + tier * 3.4 + (r1 > 0.94 ? 10 + r3 * 12 : 0)
    const wc = new THREE.Color(wallPalette[i % wallPalette.length])
    wc.offsetHSL(0, (r4 - 0.5) * 0.04, (r3 - 0.5) * 0.08)
    const rc = new THREE.Color(roofPalette[(i * 3) % roofPalette.length])
    rc.offsetHSL(0, (r1 - 0.5) * 0.03, (r2 - 0.5) * 0.08)
    blockPlacements.push({ x, z, y: sampleY(x, z) - 2.0, w, d, h, yaw: r1 * Math.PI, wc, rc })
  }

  const bodyInst = new THREE.InstancedMesh(bodyGeo, bodyMat, blockPlacements.length)
  const roofInst = new THREE.InstancedMesh(roofGeo, roofMat, blockPlacements.length)
  const dummy = new THREE.Object3D()
  for (let i = 0; i < blockPlacements.length; i++) {
    const bp = blockPlacements[i]
    dummy.position.set(bp.x, bp.y, bp.z)
    dummy.rotation.set(0, bp.yaw, 0)
    dummy.scale.set(bp.w, bp.h, bp.d)
    dummy.updateMatrix()
    bodyInst.setMatrixAt(i, dummy.matrix)
    bodyInst.setColorAt(i, bp.wc)

    dummy.position.y = bp.y + bp.h
    dummy.scale.set(bp.w * 1.04, 1.1, bp.d * 1.04)
    dummy.updateMatrix()
    roofInst.setMatrixAt(i, dummy.matrix)
    roofInst.setColorAt(i, bp.rc)
  }
  bodyInst.instanceMatrix.needsUpdate = true
  roofInst.instanceMatrix.needsUpdate = true
  if (bodyInst.instanceColor) bodyInst.instanceColor.needsUpdate = true
  if (roofInst.instanceColor) roofInst.instanceColor.needsUpdate = true
  bodyInst.receiveShadow = false
  group.add(bodyInst, roofInst)

  // Subtle mid-rise skyline clusters around Juriquilla, Bernardo Quintana, Centro Sur & West corridor
  const towerWhiteMat = new THREE.MeshStandardMaterial({ color: 0xd9dfe5, roughness: 0.72, metalness: 0.08 })
  const towerGlassMat = new THREE.MeshStandardMaterial({ color: 0x7c93a6, roughness: 0.52, metalness: 0.22 })
  const towerWarmMat = new THREE.MeshStandardMaterial({ color: 0xd2b89c, roughness: 0.8, metalness: 0.05 })
  const clusterDefs: [number, number, number, number][] = [
    [-520, -2280, 6, -0.55],
    [2240, -1260, 5, -0.35],
    [1860, 1960, 5, 0.45],
    [-2180, 1280, 5, 0.25]
  ]
  for (const [cx, cz, count, baseYaw] of clusterDefs) {
    for (let k = 0; k < count; k++) {
      const h1 = hash2(cx + k * 11.3, cz)
      const h2 = hash2(cz - k * 7.1, cx)
      const w = 16 + h1 * 8
      const d = 14 + h2 * 8
      const h = 28 + h1 * 30 + (k === 0 ? 16 : 0)
      const tx = cx + (k - count / 2) * 32 + (h2 - 0.5) * 14
      const tz = cz + (h1 - 0.5) * 26
      const mat = k % 3 === 0 ? towerWhiteMat : k % 3 === 1 ? towerGlassMat : towerWarmMat
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
      m.position.set(tx, sampleY(tx, tz) + h / 2 - 2.0, tz)
      m.rotation.y = baseYaw + h2 * 0.5
      group.add(m)
    }
  }

  return group
}

/**
 * Exact 2D raycast point-in-polygon check
 */
function pointInPolygon(px: number, pz: number, pts: Vec2[]): boolean {
  let inside = false
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const xi = pts[i][0]
    const zi = pts[i][1]
    const xj = pts[j][0]
    const zj = pts[j][1]
    if ((zi > pz) !== (zj > pz) && px < ((xj - xi) * (pz - zi)) / (zj - zi + 1e-12) + xi) {
      inside = !inside
    }
  }
  return inside
}

export function buildCity(
  data: CityData,
  sampleY: (x: number, z: number) => number = () => 0,
  aerialOpts?: AerialCityOptions
): CityWorld {
  const group = new THREE.Group()
  const colliders: ColliderShape[] = []

  // Base terrain mesh with the sunken BQ crossing corridor cut out & real DEM relief.
  // When Esri World Imagery is provided, map exact world-space UVs onto the DEM interior
  // (X: -1600..1920, Z: -1000..1120) and keep the outer skirt in matching warm earth tone.
  const sliceHelpers = aerialOpts?.universidadSlice
    ? createUniversidadSliceHelpers(aerialOpts.universidadSlice)
    : null
  const fullGroundGeo = createGroundGeometryWithBQHole(sampleY)
  sliceHelpers?.cutoutGroundGeometry(fullGroundGeo, sampleY, 0.22)
  const fallbackGroundTex = createGroundTexture()
  if (aerialOpts?.groundTex) {
    const aerialTex = aerialOpts.groundTex
    aerialTex.magFilter = THREE.NearestFilter
    aerialTex.minFilter = THREE.NearestFilter
    aerialTex.generateMipmaps = false
    aerialTex.anisotropy = 1
    aerialTex.flipY = true
    aerialTex.colorSpace = THREE.SRGBColorSpace
    aerialTex.wrapS = THREE.ClampToEdgeWrapping
    aerialTex.wrapT = THREE.ClampToEdgeWrapping
    aerialTex.needsUpdate = true

    const posAttr = fullGroundGeo.getAttribute('position') as THREE.BufferAttribute
    const uvAttr = fullGroundGeo.getAttribute('uv') as THREE.BufferAttribute
    const inPos: number[] = []
    const inUv: number[] = []
    const outPos: number[] = []
    const outUv: number[] = []
    const xMin = -1600, xMax = 1920, zMin = -1000, zMax = 1120
    const spanX = xMax - xMin, spanZ = zMax - zMin

    for (let i = 0; i < posAttr.count; i += 3) {
      const cx = (posAttr.getX(i) + posAttr.getX(i + 1) + posAttr.getX(i + 2)) / 3
      const cz = (posAttr.getZ(i) + posAttr.getZ(i + 1) + posAttr.getZ(i + 2)) / 3
      const inside = cx >= xMin - 1 && cx <= xMax + 1 && cz >= zMin - 1 && cz <= zMax + 1
      if (inside) {
        for (let k = 0; k < 3; k++) {
          const x = posAttr.getX(i + k)
          const y = posAttr.getY(i + k)
          const z = posAttr.getZ(i + k)
          inPos.push(x, y, z)
          // flipY = true => v=1 is top/NORTH (z=-1000), v=0 is bottom/SOUTH (z=+1120)
          inUv.push(
            Math.max(0, Math.min(1, (x - xMin) / spanX)),
            Math.max(0, Math.min(1, 1 - (z - zMin) / spanZ))
          )
        }
      } else {
        for (let k = 0; k < 3; k++) {
          outPos.push(posAttr.getX(i + k), posAttr.getY(i + k), posAttr.getZ(i + k))
          outUv.push(uvAttr.getX(i + k), uvAttr.getY(i + k))
        }
      }
    }
    fullGroundGeo.dispose()

    const inGeo = new THREE.BufferGeometry()
    inGeo.setAttribute('position', new THREE.Float32BufferAttribute(inPos, 3))
    inGeo.setAttribute('uv', new THREE.Float32BufferAttribute(inUv, 2))
    inGeo.computeVertexNormals()
    const inMesh = new THREE.Mesh(
      inGeo,
      new THREE.MeshStandardMaterial({ map: aerialTex, color: 0xebe3d8, roughness: 0.96, metalness: 0 })
    )
    inMesh.receiveShadow = true
    inMesh.userData.noPs1Snap = true
    group.add(inMesh)

    const outGeo = new THREE.BufferGeometry()
    outGeo.setAttribute('position', new THREE.Float32BufferAttribute(outPos, 3))
    outGeo.setAttribute('uv', new THREE.Float32BufferAttribute(outUv, 2))
    outGeo.computeVertexNormals()
    const outMesh = new THREE.Mesh(
      outGeo,
      new THREE.MeshStandardMaterial({ map: fallbackGroundTex, color: 0xa29381, roughness: 0.97, metalness: 0 })
    )
    outMesh.receiveShadow = true
    outMesh.userData.noPs1Snap = true
    group.add(outMesh)
  } else {
    const ground = new THREE.Mesh(
      fullGroundGeo,
      new THREE.MeshStandardMaterial({ map: fallbackGroundTex, color: 0xebe0cf, roughness: 0.95, metalness: 0 })
    )
    ground.receiveShadow = true
    ground.userData.noPs1Snap = true
    group.add(ground)
  }

  const facadeTex = createFacadeTextures()
  const canteraTex = createCanteraTexture()
  const rubbleTex = createRubbleMasonryTexture()
  const quoinTex = createArcosQuoinTexture()

  const { group: buildingsGroup, buildingMat } = buildBuildingsMeshes(
    data,
    colliders,
    facadeTex,
    sampleY,
    aerialOpts?.roofColors,
    aerialOpts?.urbanlabZenea,
    aerialOpts?.urbanlabPilots
  )
  group.add(buildingsGroup)

  const parksGroup = buildParksMesh(data, sampleY)
  parksGroup.userData.noPs1Snap = true
  group.add(parksGroup)
  const alameda = buildAlamedaHidalgo(canteraTex, colliders, sampleY)
  group.add(alameda.group)
  const roads = buildRoadsMeshes(data, sampleY)
  roads.group.userData.noPs1Snap = true
  group.add(roads.group)

  const acueducto = buildAcueducto(data, rubbleTex, quoinTex, colliders, sampleY)
  group.add(acueducto.group)

  // Detailed reconstructed Blvd. Bernardo Quintana × Calzada de los Arcos crossing
  group.add(buildBQCrossing(colliders))

  group.add(buildHistoricLandmarks(data, canteraTex, colliders, sampleY))

  const foliage = buildTreesAndLamps(
    data,
    sampleY,
    aerialOpts?.canopyTrees,
    sliceHelpers?.shouldSkipLegacyTree
  )
  group.add(foliage.group)
  alameda.bindLampMat(foliage.lampGlowMat)
  group.add(buildDistantHorizon(sampleY))

  // Fast 2D spatial hash broadphase + exact polygon/circle narrowphase (eliminates ALL invisible walls!)
  const CELL = 40
  const grid = new Map<string, ColliderShape[]>()
  for (const shape of colliders) {
    const x0 = Math.floor(shape.minX / CELL)
    const x1 = Math.floor(shape.maxX / CELL)
    const z0 = Math.floor(shape.minZ / CELL)
    const z1 = Math.floor(shape.maxZ / CELL)
    for (let gx = x0; gx <= x1; gx++) {
      for (let gz = z0; gz <= z1; gz++) {
        const key = `${gx},${gz}`
        let arr = grid.get(key)
        if (!arr) {
          arr = []
          grid.set(key, arr)
        }
        arr.push(shape)
      }
    }
  }

  const visited = new Set<ColliderShape>()

  // Fast 2D spatial hash of drivable (non-pedestrian, k !== 'D') road segments for strict road containment
  interface DrivableSeg {
    x1: number
    z1: number
    x2: number
    z2: number
    hw: number
  }
  const DCELL = 36
  const drivableGrid = new Map<string, DrivableSeg[]>()
  for (const r of data.roads) {
    if (r.k === 'D') continue
    const hw = r.w * 0.44 + 1.2
    for (let i = 0; i < r.p.length - 1; i++) {
      const [x1, z1] = r.p[i]
      const [x2, z2] = r.p[i + 1]
      const seg: DrivableSeg = { x1, z1, x2, z2, hw }
      const x0 = Math.floor((Math.min(x1, x2) - hw) / DCELL)
      const x1c = Math.floor((Math.max(x1, x2) + hw) / DCELL)
      const z0 = Math.floor((Math.min(z1, z2) - hw) / DCELL)
      const z1c = Math.floor((Math.max(z1, z2) + hw) / DCELL)
      for (let gx = x0; gx <= x1c; gx++) {
        for (let gz = z0; gz <= z1c; gz++) {
          const key = `${gx},${gz}`
          let arr = drivableGrid.get(key)
          if (!arr) {
            arr = []
            drivableGrid.set(key, arr)
          }
          arr.push(seg)
        }
      }
    }
  }
  // Universidad slice carriageways + vehicular bridge decks are rendered from
  // slice data, not OSM: register them as drivable too, or strict containment
  // snaps the car back to the shorter OSM axes (invisible wall at the west end
  // of Av. Universidad, where OSM lines stop ~12-140 m short of the slice).
  if (aerialOpts?.universidadSlice) {
    const slice = aerialOpts.universidadSlice
    const addDrivablePolyline = (pts: [number, number][], hw: number) => {
      for (let i = 0; i < pts.length - 1; i++) {
        const [x1, z1] = pts[i]
        const [x2, z2] = pts[i + 1]
        const seg: DrivableSeg = { x1, z1, x2, z2, hw }
        const x0 = Math.floor((Math.min(x1, x2) - hw) / DCELL)
        const x1c = Math.floor((Math.max(x1, x2) + hw) / DCELL)
        const z0 = Math.floor((Math.min(z1, z2) - hw) / DCELL)
        const z1c = Math.floor((Math.max(z1, z2) + hw) / DCELL)
        for (let gx = x0; gx <= x1c; gx++) {
          for (let gz = z0; gz <= z1c; gz++) {
            const key = `${gx},${gz}`
            let arr = drivableGrid.get(key)
            if (!arr) {
              arr = []
              drivableGrid.set(key, arr)
            }
            arr.push(seg)
          }
        }
      }
    }
    const sliceRoadHw = slice.crossSection.roadHalfW + 1.3
    addDrivablePolyline(slice.northRoad, sliceRoadHw)
    addDrivablePolyline(slice.southRoad, sliceRoadHw)
    for (const bridge of slice.bridges) {
      if (bridge.kind !== 'vehicular') continue
      addDrivablePolyline(bridge.pts, bridge.width * 0.44 + 1.2)
    }
  }
  // Safe landmark/spawn aprons so all 10 teleport spots remain smoothly drivable onto nearby streets
  const safeAprons: [number, number, number][] = [
    [503.0, -5.0, 24],      // Mirador de los Arcos
    [265.7, 183.1, 32],     // Glorieta de El Tanque
    [92.1, 26.8, 36],       // Templo de la Cruz / Plaza Fundadores (connects to Calle Manuel Acuña)
    [-61.1, -620.0, 18]     // Mercado de la Cruz (connects to Calle Garibaldi)
  ]
  const inSafeApron = (x: number, z: number): boolean => {
    const [bp, bq] = bqLoc(x, z)
    if (Math.abs(bp) <= 32 && bq >= -130 && bq <= 220) return true
    for (let i = 0; i < safeAprons.length; i++) {
      const [ax, az, ar] = safeAprons[i]
      const dx = x - ax
      const dz = z - az
      if (dx * dx + dz * dz <= ar * ar) return true
    }
    return false
  }

  const resolveCollision = (x: number, z: number, radius: number) => {
    let rx = x
    let rz = z
    let hit = false
    visited.clear()

    const gx0 = Math.floor((rx - radius) / CELL)
    const gx1 = Math.floor((rx + radius) / CELL)
    const gz0 = Math.floor((rz - radius) / CELL)
    const gz1 = Math.floor((rz + radius) / CELL)

    for (let gx = gx0; gx <= gx1; gx++) {
      for (let gz = gz0; gz <= gz1; gz++) {
        const list = grid.get(`${gx},${gz}`)
        if (!list) continue
        for (let idx = 0; idx < list.length; idx++) {
          const shape = list[idx]
          if (visited.has(shape)) continue
          visited.add(shape)

          // Quick AABB reject
          if (rx + radius < shape.minX || rx - radius > shape.maxX) continue
          if (rz + radius < shape.minZ || rz - radius > shape.maxZ) continue

          if (shape.kind === 'circle') {
            const dx = rx - shape.x
            const dz = rz - shape.z
            const minD = radius + shape.r
            const d2 = dx * dx + dz * dz
            if (d2 < minD * minD) {
              hit = true
              const d = Math.sqrt(d2)
              if (d > 1e-5) {
                const push = minD - d
                rx += (dx / d) * push
                rz += (dz / d) * push
              } else {
                rx += minD
              }
            }
          } else {
            // Exact circle-vs-2D-polygon collision
            const pts = shape.pts
            let bestD2 = Infinity
            let bestCx = rx
            let bestCz = rz
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
              const x1 = pts[j][0]
              const z1 = pts[j][1]
              const x2 = pts[i][0]
              const z2 = pts[i][1]
              const ex = x2 - x1
              const ez = z2 - z1
              const l2 = ex * ex + ez * ez
              const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((rx - x1) * ex + (rz - z1) * ez) / l2)) : 0
              const cx = x1 + t * ex
              const cz = z1 + t * ez
              const dx = rx - cx
              const dz = rz - cz
              const d2 = dx * dx + dz * dz
              if (d2 < bestD2) {
                bestD2 = d2
                bestCx = cx
                bestCz = cz
              }
            }

            const inside = pointInPolygon(rx, rz, pts)
            if (inside) {
              hit = true
              const d = Math.sqrt(bestD2)
              if (d > 1e-5) {
                const push = d + radius
                rx += ((bestCx - rx) / d) * push
                rz += ((bestCz - rz) / d) * push
              } else {
                rx += radius
              }
            } else if (bestD2 < radius * radius) {
              hit = true
              const d = Math.sqrt(bestD2)
              if (d > 1e-5) {
                const push = radius - d
                rx += ((rx - bestCx) / d) * push
                rz += ((rz - bestCz) / d) * push
              } else {
                rx += radius
              }
            }
          }
        }
      }
    }

    // Strict drivable-road containment: softly slide cars back onto nearest k !== 'D' road curb
    if (!inSafeApron(rx, rz)) {
      const dgX = Math.floor(rx / DCELL)
      const dgZ = Math.floor(rz / DCELL)
      let onRoad = false
      let bestOvershoot = Infinity
      let bestCx = rx
      let bestCz = rz
      let bestD = 0
      let bestHW = 0
      for (let ox = -1; ox <= 1 && !onRoad; ox++) {
        for (let oz = -1; oz <= 1 && !onRoad; oz++) {
          const list = drivableGrid.get(`${dgX + ox},${dgZ + oz}`)
          if (!list) continue
          for (let i = 0; i < list.length; i++) {
            const s = list[i]
            const ex = s.x2 - s.x1
            const ez = s.z2 - s.z1
            const l2 = ex * ex + ez * ez
            const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((rx - s.x1) * ex + (rz - s.z1) * ez) / l2)) : 0
            const cx = s.x1 + t * ex
            const cz = s.z1 + t * ez
            const d = Math.hypot(rx - cx, rz - cz)
            if (d <= s.hw) {
              onRoad = true
              break
            }
            const over = d - s.hw
            if (over < bestOvershoot) {
              bestOvershoot = over
              bestCx = cx
              bestCz = cz
              bestD = d
              bestHW = s.hw
            }
          }
        }
      }
      if (!onRoad && bestOvershoot < Infinity && bestD > 1e-5) {
        rx = bestCx + ((rx - bestCx) / bestD) * bestHW
        rz = bestCz + ((rz - bestCz) / bestD) * bestHW
        hit = true
      }
    }

    // Constructed playable perimeter, audited against every developed zone
    // (UrbanLab pilots union x [-1717, 1730] z [-965, 1105] incl. Ezequiel
    // Poniente; OSM buildings to x 1803) plus ~55-60 m so surrounding
    // streets stay drivable. The previous wall (x [-1540, 1780], z [-1010,
    // 1150]) touched the slice's west end — Ezequiel Montes bridge starts at
    // x -1541.3, OUTSIDE it — and left only 23 m to the farthest east OSM
    // building. Walls before that ([-1240, 1500] z [-650, 845] with SE cut,
    // then [-1540, 1600] z [-920, 1150]) also blocked driving inside built areas.
    const preX = rx
    const preZ = rz
    rx = Math.max(-1775, Math.min(1860, rx))
    rz = Math.max(-1020, Math.min(1160, rz))
    const hitBoundary = rx !== preX || rz !== preZ

    return { x: rx, z: rz, hit, hitBoundary }
  }

  // Fast spatial hash of ALL 1,012 named OpenStreetMap road segments (333 unique real streets of Querétaro!)
  interface NamedRoadSeg {
    name: string
    x1: number
    z1: number
    x2: number
    z2: number
  }
  const RCELL = 60
  const roadGrid = new Map<string, NamedRoadSeg[]>()
  for (const r of data.roads) {
    const name = r.n.trim()
    if (!name) continue
    for (let i = 0; i < r.p.length - 1; i++) {
      const [x1, z1] = r.p[i]
      const [x2, z2] = r.p[i + 1]
      const seg: NamedRoadSeg = { name, x1, z1, x2, z2 }
      const x0 = Math.floor(Math.min(x1, x2) / RCELL)
      const x1c = Math.floor(Math.max(x1, x2) / RCELL)
      const z0 = Math.floor(Math.min(z1, z2) / RCELL)
      const z1c = Math.floor(Math.max(z1, z2) / RCELL)
      for (let gx = x0; gx <= x1c; gx++) {
        for (let gz = z0; gz <= z1c; gz++) {
          const key = `${gx},${gz}`
          let arr = roadGrid.get(key)
          if (!arr) {
            arr = []
            roadGrid.set(key, arr)
          }
          arr.push(seg)
        }
      }
    }
  }

  const lm = data.landmarks
  const namedZones: { name: string; x: number; z: number }[] = [
    { name: 'Blvd. Bernardo Quintana · Los Arcos', x: lm.bernardo_quintana_arcos[0], z: lm.bernardo_quintana_arcos[1] },
    { name: 'Acueducto de Querétaro', x: 1020, z: -175 },
    { name: 'Mirador de los Arcos', x: lm.mirador[0], z: lm.mirador[1] },
    { name: 'Glorieta de El Tanque', x: lm.el_tanque[0], z: lm.el_tanque[1] },
    { name: 'Templo de la Cruz', x: lm.cruz[0], z: lm.cruz[1] },
    { name: 'Plaza de Armas · Centro', x: lm.plaza_armas[0], z: lm.plaza_armas[1] },
    { name: 'Jardín Zenea · Centro', x: lm.jardin_zenea[0], z: lm.jardin_zenea[1] },
    { name: 'Jardín de la Corregidora', x: lm.jardin_corregidora[0], z: lm.jardin_corregidora[1] },
    { name: 'Teatro de la República', x: lm.teatro_republica[0], z: lm.teatro_republica[1] },
    { name: 'Alameda · Gómez Morín', x: ALAMEDA_FRAME.cx, z: ALAMEDA_FRAME.cz },
    { name: 'Mercado de la Cruz', x: lm.mercado_cruz[0], z: lm.mercado_cruz[1] },
    { name: 'Santa Rosa de Viterbo', x: lm.santa_rosa[0], z: lm.santa_rosa[1] },
    { name: 'Jardín Guerrero · Centro', x: lm.jardin_guerrero[0], z: lm.jardin_guerrero[1] },
    { name: 'Catedral · Centro', x: lm.catedral[0], z: lm.catedral[1] }
  ]

  const getNearestZone = (x: number, z: number): string => {
    let bestZone = namedZones[0].name
    let bestZD = Infinity
    for (const zItem of namedZones) {
      const d = Math.hypot(x - zItem.x, z - zItem.z)
      if (d < bestZD) {
        bestZD = d
        bestZone = zItem.name
      }
    }
    return bestZone
  }

  /** Closest real OpenStreetMap street name (works in EVERY Centro Histórico street!) */
  const findNearestStreet = (x: number, z: number): string => {
    const gx = Math.floor(x / RCELL)
    const gz = Math.floor(z / RCELL)
    let bestStreet = ''
    let bestSD = 32
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        const list = roadGrid.get(`${gx + dx},${gz + dz}`)
        if (!list) continue
        for (let i = 0; i < list.length; i++) {
          const s = list[i]
          const ex = s.x2 - s.x1
          const ez = s.z2 - s.z1
          const l2 = ex * ex + ez * ez
          const t = l2 > 1e-4 ? Math.max(0, Math.min(1, ((x - s.x1) * ex + (z - s.z1) * ez) / l2)) : 0
          const d = Math.hypot(x - (s.x1 + t * ex), z - (s.z1 + t * ez))
          if (d < bestSD) {
            bestSD = d
            bestStreet = s.name
          }
        }
      }
    }
    return bestStreet
  }

  const getNearestDistrict = (x: number, z: number) => {
    const bestZone = getNearestZone(x, z)
    const bestStreet = findNearestStreet(x, z)
    if (bestStreet) {
      if (bestZone.toLowerCase().includes(bestStreet.toLowerCase())) return bestZone
      return `${bestStreet} · ${bestZone}`
    }
    return bestZone
  }

  /** Only the street the vehicle is on (header subtitle); falls back to the nearest place name off-road. */
  const getStreetAt = (x: number, z: number): string => {
    const street = findNearestStreet(x, z)
    if (street) return street
    return getNearestZone(x, z).split('·')[0].trim()
  }

  const setWetness = (w: number) => {
    roads.setWetness(w)
    const parkFn = parksGroup.userData.setParkWetness as ((v: number) => void) | undefined
    if (parkFn) parkFn(w)
  }

  return {
    group,
    buildingMat,
    lampGlowMat: foliage.lampGlowMat,
    aqueductGlowMat: acueducto.glowMat,
    aqueductLights: acueducto.lights,
    setSurfaceMode: (mode: SurfaceMode) => setWetness(mode === 'damp' ? 0.55 : 0),
    setWetness,
    updateLights: acueducto.updateLights,
    resolveCollision,
    getNearestDistrict,
    getStreetAt
  }
}

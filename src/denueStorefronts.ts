import * as THREE from 'three'
import type { DenueCategory, DenueData, DenueStore, TimeOfDay } from './types'
import { applyPs1Filter, getPs1StuccoTexture } from './ps1Textures'

export interface DenueWorld {
  group: THREE.Group
  setTimeOfDay: (mode: TimeOfDay) => void
}

interface SignPalette {
  bg: string
  border: string
  accent: string
  text: string
  sub: string
  awningHex: number
  litAtNight: boolean
}

const CATEGORY_PALETTES: Record<DenueCategory, SignPalette[]> = {
  comida: [
    { bg: '#9b221c', border: '#f4d37e', accent: '#6d1310', text: '#fff7e0', sub: 'COCINA · ANTOJITOS', awningHex: 0xa42820, litAtNight: true },
    { bg: '#f1e2c4', border: '#9e231c', accent: '#c63b22', text: '#2a1610', sub: 'RESTAURANTE', awningHex: 0x8f2c22, litAtNight: true },
    { bg: '#2c1e18', border: '#e8a238', accent: '#b83c1c', text: '#ffe8b5', sub: 'TACOS Y ANTOJOS', awningHex: 0xb84c1e, litAtNight: true }
  ],
  cafe: [
    { bg: '#382218', border: '#e6c281', accent: '#6e4028', text: '#f8ebd0', sub: 'CAFÉ · PANADERÍA', awningHex: 0x5c3624, litAtNight: true },
    { bg: '#1e5245', border: '#f5d78c', accent: '#2c7563', text: '#fff5dc', sub: 'NEVERÍA · CAFÉ', awningHex: 0x266353, litAtNight: true }
  ],
  bar: [
    { bg: '#1e1329', border: '#ffad33', accent: '#6a1b4d', text: '#ffe6ad', sub: 'BAR · CANTINA', awningHex: 0x3b1b36, litAtNight: true }
  ],
  tienda: [
    { bg: '#c42126', border: '#f5e6c8', accent: '#f0b61a', text: '#ffffff', sub: 'ABARROTES · MISCELÁNEA', awningHex: 0xc22b28, litAtNight: true },
    { bg: '#1d4d32', border: '#f2c94c', accent: '#a82320', text: '#fff7e0', sub: 'TIENDITA · CREMERÍA', awningHex: 0x225c3c, litAtNight: true },
    { bg: '#d48d18', border: '#381e12', accent: '#a6261d', text: '#1d120c', sub: 'MINISÚPER', awningHex: 0xb57618, litAtNight: true }
  ],
  farmacia: [
    { bg: '#f2f5f7', border: '#d11f26', accent: '#d11f26', text: '#183654', sub: 'FARMACIA · SALUD', awningHex: 0x1c6b4d, litAtNight: true },
    { bg: '#126e48', border: '#e9f5ee', accent: '#d92626', text: '#ffffff', sub: 'FARMACIA · ÓPTICA', awningHex: 0x16784f, litAtNight: true }
  ],
  ropa: [
    { bg: '#213659', border: '#e5c17c', accent: '#8c3123', text: '#f9eed7', sub: 'ARTESANÍAS · MODA', awningHex: 0x29446e, litAtNight: false },
    { bg: '#7d3426', border: '#f0d8a8', accent: '#3d1c16', text: '#fff3dc', sub: 'COMERCIO LOCAL', awningHex: 0x873b2c, litAtNight: false }
  ],
  taller: [
    { bg: '#1a4980', border: '#f2c335', accent: '#123359', text: '#ffffff', sub: 'SERVICIO · TALLER', awningHex: 0x22518a, litAtNight: false },
    { bg: '#b84916', border: '#f4e6cc', accent: '#2b2420', text: '#fff8ea', sub: 'FERRETERÍA · REFACCIONES', awningHex: 0x993e14, litAtNight: false }
  ],
  hotel: [
    { bg: '#451722', border: '#e5bc65', accent: '#290d14', text: '#faecc8', sub: 'HOSPEDAJE · CENTRO', awningHex: 0x521c29, litAtNight: true },
    { bg: '#1f2630', border: '#d9b56c', accent: '#344254', text: '#f6ebd4', sub: 'QUERÉTARO', awningHex: 0x2a3340, litAtNight: true }
  ]
}

function resolvePalette(store: DenueStore, idx: number): SignPalette {
  const u = store.n.toUpperCase()
  if (u === 'OXXO' || u.startsWith('OXXO ')) {
    return { bg: '#d41f26', border: '#f7c600', accent: '#f7c600', text: '#ffffff', sub: 'SIEMPRE LISTOS · 24 HRS', awningHex: 0xd42228, litAtNight: true }
  }
  if (u.includes('BBVA')) {
    return { bg: '#072146', border: '#2dcccd', accent: '#004481', text: '#ffffff', sub: 'BANCO', awningHex: 0x0b3668, litAtNight: true }
  }
  if (u.includes('BANAMEX') || u.includes('SANTANDER') || u.includes('BANORTE')) {
    return { bg: '#b81d24', border: '#f4ece1', accent: '#781016', text: '#ffffff', sub: 'BANCO · CENTRO', awningHex: 0x9e1b22, litAtNight: true }
  }
  if (u.includes('STARBUCKS')) {
    return { bg: '#0b593c', border: '#e8efe9', accent: '#063d29', text: '#ffffff', sub: 'COFFEE', awningHex: 0x0c593c, litAtNight: true }
  }
  if (u.includes('FARMACIA') && u.includes('SIMILARES')) {
    return { bg: '#1459a8', border: '#f7d126', accent: '#d92626', text: '#ffffff', sub: 'LO MISMO PERO MÁS BARATO', awningHex: 0x165ca8, litAtNight: true }
  }
  const list = CATEGORY_PALETTES[store.c] || CATEGORY_PALETTES.tienda
  return list[idx % list.length]
}

function drawSignCell(
  dctx: CanvasRenderingContext2D,
  ectx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  cw: number,
  ch: number,
  store: DenueStore,
  pal: SignPalette,
  seed: number
) {
  // Base background
  dctx.fillStyle = pal.bg
  dctx.fillRect(sx, sy, cw, ch)

  // Bottom accent stripe (classic Mexican fascia / OXXO yellow stripe / farmacia trim)
  dctx.fillStyle = pal.accent
  dctx.fillRect(sx + 2, sy + ch - 13, cw - 4, 11)

  // Outer weathered hand-painted frame border
  dctx.strokeStyle = pal.border
  dctx.lineWidth = 3
  dctx.strokeRect(sx + 3, sy + 3, cw - 6, ch - 6)

  // Small medical cross icon for farmacias
  let textCenterX = sx + cw * 0.5
  let maxTextW = cw - 20
  if (store.c === 'farmacia') {
    dctx.fillStyle = '#d41f26'
    dctx.fillRect(sx + 16, sy + 12, 6, 22)
    dctx.fillRect(sx + 8, sy + 20, 22, 6)
    textCenterX = sx + cw * 0.56
    maxTextW = cw - 44
  }

  // Main business name (crisp retro lettering, auto-fitted)
  let fontSize = 24
  const fontOf = (s: number) => `900 ${s}px "Plus Jakarta Sans", Arial, sans-serif`
  dctx.font = fontOf(fontSize)
  while (dctx.measureText(store.n).width > maxTextW && fontSize > 11) {
    fontSize -= 1
    dctx.font = fontOf(fontSize)
  }
  dctx.textAlign = 'center'
  dctx.textBaseline = 'middle'

  // Drop shadow for legibility at 640x360
  dctx.fillStyle = 'rgba(12,8,6,0.55)'
  dctx.fillText(store.n, Math.round(textCenterX + 1), Math.round(sy + 26))
  dctx.fillStyle = pal.text
  dctx.fillText(store.n, Math.round(textCenterX), Math.round(sy + 25))

  // Subtitle category strip
  dctx.font = '700 9px "Plus Jakarta Sans", Arial, sans-serif'
  dctx.fillStyle = pal.bg === '#d41f26' ? '#1c140e' : '#f6ecd6'
  dctx.fillText(pal.sub, Math.round(sx + cw * 0.5), Math.round(sy + ch - 7))

  // Subtle PS1 grime & paint weathering speckles
  let s = (seed * 1664525 + 1013904223) >>> 0
  for (let i = 0; i < 65; i++) {
    s = (s * 1664525 + 1013904223) >>> 0
    const gx = sx + (s % cw)
    s = (s * 1664525 + 1013904223) >>> 0
    const gy = sy + (s % ch)
    dctx.fillStyle = i % 3 === 0 ? 'rgba(255,248,232,0.09)' : 'rgba(20,14,10,0.13)'
    dctx.fillRect(gx, gy, 2, 2)
  }
  // Subtle top rain-drip shadow
  dctx.fillStyle = 'rgba(18,12,8,0.18)'
  dctx.fillRect(sx, sy, cw, 3)

  // Emissive map: real backlit Mexican lightbox behavior (dark letters stay crisp dark, light areas glow!)
  const isLightBg = pal.bg.startsWith('#f') || pal.bg.startsWith('#e') || pal.bg.startsWith('#d48')
  const glowStrength = pal.litAtNight ? 1.0 : 0.42
  if (isLightBg) {
    // Backlit cream/white acrylic box: bright warm panel + dark silhouetted lettering
    ectx.fillStyle = pal.litAtNight ? '#cfa878' : '#7a6448'
    ectx.fillRect(sx + 4, sy + 4, cw - 8, ch - 8)
    ectx.strokeStyle = '#301a10'
    ectx.lineWidth = 3
    ectx.strokeRect(sx + 3, sy + 3, cw - 6, ch - 6)
    ectx.font = fontOf(fontSize)
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillStyle = '#180d08'
    ectx.fillText(store.n, Math.round(textCenterX), Math.round(sy + 25))
  } else {
    // Dark signboard with warm lit lettering & subtle glowing border/panel
    ectx.fillStyle = glowStrength > 0.7 ? '#3d281e' : '#241c1a'
    ectx.fillRect(sx + 4, sy + 4, cw - 8, ch - 8)
    ectx.strokeStyle = glowStrength > 0.7 ? '#b88b4a' : '#5e4c36'
    ectx.lineWidth = 2
    ectx.strokeRect(sx + 4, sy + 4, cw - 8, ch - 8)
    ectx.font = fontOf(fontSize)
    ectx.textAlign = 'center'
    ectx.textBaseline = 'middle'
    ectx.fillStyle = glowStrength > 0.7 ? '#fff0c8' : '#d8c49e'
    ectx.fillText(store.n, Math.round(textCenterX), Math.round(sy + 25))
  }
}

/** 32x32 PS1 shopfront doorway / escaparate texture (glass panes, frame mullions & interior warm glow) */
function makeShopWindowTex(): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = 32
  c.height = 32
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  // Dark iron/wood door frame
  ctx.fillStyle = '#261c16'
  ctx.fillRect(0, 0, 32, 32)
  // Warm interior glow gradient (brighter upper ceiling fluorescent/tungsten, darker floor)
  for (let y = 3; y < 29; y++) {
    const t = (y - 3) / 26
    const r = Math.round(252 - t * 65)
    const g = Math.round(212 - t * 72)
    const b = Math.round(138 - t * 68)
    ctx.fillStyle = `rgb(${r},${g},${b})`
    ctx.fillRect(3, y, 26, 1)
  }
  // Subtle interior counter/shelves silhouette
  ctx.fillStyle = 'rgba(42,26,18,0.45)'
  ctx.fillRect(4, 18, 24, 3)
  ctx.fillRect(4, 24, 24, 5)
  // Vertical door/window mullions & top transom bar
  ctx.fillStyle = '#2b201a'
  ctx.fillRect(15, 2, 2, 28)
  ctx.fillRect(3, 9, 26, 2)
  // Subtle glass reflection streaks
  ctx.fillStyle = 'rgba(255,250,235,0.28)'
  ctx.fillRect(5, 11, 2, 6)
  ctx.fillRect(19, 11, 2, 6)
  return applyPs1Filter(new THREE.CanvasTexture(c), false)
}

/** Transform local (lx, ly, lz) relative to storefront wall anchor (sx, sz, yaw) into world space */
function toWorld(
  sx: number,
  sz: number,
  cosR: number,
  sinR: number,
  lx: number,
  ly: number,
  lz: number
): [number, number, number] {
  return [sx + lx * cosR + lz * sinR, ly, sz - lx * sinR + lz * cosR]
}

function pushQuad(
  pos: number[],
  norm: number[],
  uv: number[] | null,
  col: number[] | null,
  a: [number, number, number],
  b: [number, number, number],
  c: [number, number, number],
  d: [number, number, number],
  n: [number, number, number],
  u0 = 0,
  v0 = 0,
  u1 = 1,
  v1 = 1,
  rgb?: [number, number, number]
) {
  pos.push(...a, ...b, ...c, ...a, ...c, ...d)
  for (let i = 0; i < 6; i++) norm.push(n[0], n[1], n[2])
  if (uv) {
    uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1)
  }
  if (col && rgb) {
    for (let i = 0; i < 6; i++) col.push(rgb[0], rgb[1], rgb[2])
  }
}

function pushBox(
  pos: number[],
  norm: number[],
  uv: number[] | null,
  col: number[] | null,
  sx: number,
  sz: number,
  cosR: number,
  sinR: number,
  cx: number,
  cy: number,
  cz: number,
  w: number,
  h: number,
  d: number,
  rgb: [number, number, number]
) {
  const hw = w * 0.5
  const hh = h * 0.5
  const hd = d * 0.5
  const p = (lx: number, ly: number, lz: number) => toWorld(sx, sz, cosR, sinR, cx + lx, cy + ly, cz + lz)
  const nF: [number, number, number] = [sinR, 0, cosR]
  const nB: [number, number, number] = [-sinR, 0, -cosR]
  const nR: [number, number, number] = [cosR, 0, -sinR]
  const nL: [number, number, number] = [-cosR, 0, sinR]
  const nU: [number, number, number] = [0, 1, 0]

  // Front (+Z), Back (-Z), Right (+X), Left (-X), Top (+Y)
  pushQuad(pos, norm, uv, col, p(-hw, -hh, hd), p(hw, -hh, hd), p(hw, hh, hd), p(-hw, hh, hd), nF, 0, 0, 1, 1, rgb)
  pushQuad(pos, norm, uv, col, p(hw, -hh, -hd), p(-hw, -hh, -hd), p(-hw, hh, -hd), p(hw, hh, -hd), nB, 0, 0, 1, 1, rgb)
  pushQuad(pos, norm, uv, col, p(hw, -hh, hd), p(hw, -hh, -hd), p(hw, hh, -hd), p(hw, hh, hd), nR, 0, 0, 1, 1, rgb)
  pushQuad(pos, norm, uv, col, p(-hw, -hh, -hd), p(-hw, -hh, hd), p(-hw, hh, hd), p(-hw, hh, -hd), nL, 0, 0, 1, 1, rgb)
  pushQuad(pos, norm, uv, col, p(-hw, hh, hd), p(hw, hh, hd), p(hw, hh, -hd), p(-hw, hh, -hd), nU, 0, 0, 1, 1, rgb)
}

export function buildDenueStorefronts(
  data: DenueData,
  sampleY: (x: number, z: number) => number = () => 0
): DenueWorld {
  const group = new THREE.Group()
  const signMaterials: THREE.MeshStandardMaterial[] = []

  // Pack 64 real DENUE signs per 1024x1024 PS1 atlas (4 cols x 16 rows, each 256x64 px)
  const COLS = 4
  const ROWS = 16
  const CELL_W = 256
  const CELL_H = 64
  const PER_ATLAS = COLS * ROWS

  // Shared batched arrays for signboard backing frames, awnings, warm glowing doorways & corner-store chairs
  const framePos: number[] = []
  const frameNorm: number[] = []
  const frameCol: number[] = []

  const awnPos: number[] = []
  const awnNorm: number[] = []
  const awnUv: number[] = []
  const awnCol: number[] = []

  const glowPos: number[] = []
  const glowNorm: number[] = []
  const glowUv: number[] = []
  const glowCol: number[] = []

  const propPos: number[] = []
  const propNorm: number[] = []
  const propCol: number[] = []

  const tmpColor = new THREE.Color()

  const totalAtlases = Math.ceil(data.stores.length / PER_ATLAS)
  for (let a = 0; a < totalAtlases; a++) {
    const start = a * PER_ATLAS
    const slice = data.stores.slice(start, start + PER_ATLAS)

    const diffCanvas = document.createElement('canvas')
    diffCanvas.width = COLS * CELL_W
    diffCanvas.height = ROWS * CELL_H
    const dctx = diffCanvas.getContext('2d')!
    dctx.imageSmoothingEnabled = false
    dctx.fillStyle = '#1b1816'
    dctx.fillRect(0, 0, diffCanvas.width, diffCanvas.height)

    const emCanvas = document.createElement('canvas')
    emCanvas.width = diffCanvas.width
    emCanvas.height = diffCanvas.height
    const ectx = emCanvas.getContext('2d')!
    ectx.imageSmoothingEnabled = false
    ectx.fillStyle = '#000000'
    ectx.fillRect(0, 0, emCanvas.width, emCanvas.height)

    const signPos: number[] = []
    const signNorm: number[] = []
    const signUv: number[] = []

    slice.forEach((store, localIdx) => {
      const globalIdx = start + localIdx
      const colIdx = localIdx % COLS
      const rowIdx = Math.floor(localIdx / COLS)
      const px = colIdx * CELL_W
      const py = rowIdx * CELL_H

      const pal = resolvePalette(store, globalIdx)
      drawSignCell(dctx, ectx, px, py, CELL_W, CELL_H, store, pal, globalIdx * 37 + 19)

      const cosR = Math.cos(store.r)
      const sinR = Math.sin(store.r)
      const signW = Math.min(6.4, Math.max(3.4, store.w))
      const signH = Math.min(1.52, Math.max(1.04, signW * 0.24))
      const hw = signW * 0.5
      const hh = signH * 0.5
      const gy = sampleY(store.x, store.z)
      const sy = store.y + gy

      // UV coordinates (CanvasTexture flipY = true, so top of canvas = v = 1)
      const u0 = (px + 1.5) / diffCanvas.width
      const u1 = (px + CELL_W - 1.5) / diffCanvas.width
      const v1 = 1 - (py + 1.5) / diffCanvas.height
      const v0 = 1 - (py + CELL_H - 1.5) / diffCanvas.height

      // Front illuminated sign face at lz = +0.24
      const nOut: [number, number, number] = [sinR, 0, cosR]
      const bl = toWorld(store.x, store.z, cosR, sinR, -hw, sy - hh, 0.24)
      const br = toWorld(store.x, store.z, cosR, sinR, hw, sy - hh, 0.24)
      const tr = toWorld(store.x, store.z, cosR, sinR, hw, sy + hh, 0.24)
      const tl = toWorld(store.x, store.z, cosR, sinR, -hw, sy + hh, 0.24)
      pushQuad(signPos, signNorm, signUv, null, bl, br, tr, tl, nOut, u0, v0, u1, v1)

      // Dark metal backing signboard frame protruding slightly from wall (lz = 0.02..0.22)
      pushBox(framePos, frameNorm, null, frameCol, store.x, store.z, cosR, sinR, 0, sy, 0.12, signW + 0.14, signH + 0.12, 0.20, [0.13, 0.12, 0.12])

      // Striped / weathered canvas awning (toldo) on ~78% of storefronts
      const hasAwning =
        store.c === 'comida' ||
        store.c === 'cafe' ||
        store.c === 'tienda' ||
        store.c === 'bar' ||
        (store.c === 'ropa' && globalIdx % 2 === 0) ||
        (store.c === 'hotel' && globalIdx % 3 === 0)

      if (hasAwning) {
        const awW = signW * 0.94
        const ahw = awW * 0.5
        const ayTop = sy - hh - 0.08
        const ayFront = ayTop - 0.44
        const awDepth = 1.02

        tmpColor.setHex(pal.awningHex)
        const awRgb: [number, number, number] = [tmpColor.r, tmpColor.g, tmpColor.b]
        const awDark: [number, number, number] = [tmpColor.r * 0.72, tmpColor.g * 0.72, tmpColor.b * 0.72]

        // Sloped top canvas
        const aBL = toWorld(store.x, store.z, cosR, sinR, -ahw, ayFront, awDepth)
        const aBR = toWorld(store.x, store.z, cosR, sinR, ahw, ayFront, awDepth)
        const aTR = toWorld(store.x, store.z, cosR, sinR, ahw, ayTop, 0.04)
        const aTL = toWorld(store.x, store.z, cosR, sinR, -ahw, ayTop, 0.04)
        const slopeN: [number, number, number] = [sinR * 0.42, 0.91, cosR * 0.42]
        pushQuad(awnPos, awnNorm, awnUv, awnCol, aBL, aBR, aTR, aTL, slopeN, 0, 0, awW * 0.5, 1, awRgb)

        // Front hanging valance flap
        const vBL = toWorld(store.x, store.z, cosR, sinR, -ahw, ayFront - 0.22, awDepth)
        const vBR = toWorld(store.x, store.z, cosR, sinR, ahw, ayFront - 0.22, awDepth)
        pushQuad(awnPos, awnNorm, awnUv, awnCol, vBL, vBR, aBR, aBL, nOut, 0, 0, awW * 0.5, 0.35, awDark)
      }

      // Warm cozy shopfront doorway / window light spill for open evening & night stores
      // Extended -0.5m downward below gy so doorways never float above sidewalk slopes
      if (pal.litAtNight && store.y > 2.7) {
        const winW = Math.min(2.6, signW * 0.56)
        const whw = winW * 0.5
        const gBottom = gy - 0.5
        const gTop = gy + Math.min(2.25, store.y - hh - 0.55)
        const gBL = toWorld(store.x, store.z, cosR, sinR, -whw, gBottom, 0.09)
        const gBR = toWorld(store.x, store.z, cosR, sinR, whw, gBottom, 0.09)
        const gTR = toWorld(store.x, store.z, cosR, sinR, whw, gTop, 0.09)
        const gTL = toWorld(store.x, store.z, cosR, sinR, -whw, gTop, 0.09)
        const warmTint: [number, number, number] =
          store.c === 'farmacia' ? [0.85, 0.94, 0.98] : store.c === 'bar' ? [1.0, 0.68, 0.36] : [1.0, 0.82, 0.52]
        pushQuad(glowPos, glowNorm, glowUv, glowCol, gBL, gBR, gTR, gTL, nOut, 0, 0, 1, 1, warmTint)
      }

      // Iconic Mexican PS1 sidewalk detail: white plastic Coca-Cola chair + red soda crate on ~65 tiendita/comida corners
      if ((store.c === 'tienda' || store.c === 'comida') && globalIdx % 4 === 0) {
        const chairX = Math.min(signW * 0.36, 1.8)
        const chairZ = 0.62
        const whitePlastic: [number, number, number] = [0.92, 0.90, 0.87]
        const cocaRed: [number, number, number] = [0.78, 0.14, 0.16]
        // Chair seat + backrest + red logo stripe + 4 thin legs
        pushBox(propPos, propNorm, null, propCol, store.x, store.z, cosR, sinR, chairX, gy + 0.44, chairZ, 0.48, 0.06, 0.46, whitePlastic)
        pushBox(propPos, propNorm, null, propCol, store.x, store.z, cosR, sinR, chairX, gy + 0.72, chairZ - 0.20, 0.46, 0.50, 0.06, whitePlastic)
        pushBox(propPos, propNorm, null, propCol, store.x, store.z, cosR, sinR, chairX, gy + 0.78, chairZ - 0.16, 0.36, 0.14, 0.03, cocaRed)
        for (const lx of [-0.19, 0.19]) {
          for (const lz of [-0.18, 0.18]) {
            pushBox(propPos, propNorm, null, propCol, store.x, store.z, cosR, sinR, chairX + lx, gy + 0.22, chairZ + lz, 0.05, 0.44, 0.05, whitePlastic)
          }
        }
        // Red plastic soda crate tucked beside the chair
        pushBox(propPos, propNorm, null, propCol, store.x, store.z, cosR, sinR, chairX - 0.56, gy + 0.17, chairZ - 0.08, 0.42, 0.34, 0.34, cocaRed)
      }
    })

    const diffTex = applyPs1Filter(new THREE.CanvasTexture(diffCanvas), false)
    const emTex = applyPs1Filter(new THREE.CanvasTexture(emCanvas), false)

    const signGeo = new THREE.BufferGeometry()
    signGeo.setAttribute('position', new THREE.Float32BufferAttribute(signPos, 3))
    signGeo.setAttribute('normal', new THREE.Float32BufferAttribute(signNorm, 3))
    signGeo.setAttribute('uv', new THREE.Float32BufferAttribute(signUv, 2))

    const signMat = new THREE.MeshStandardMaterial({
      map: diffTex,
      emissive: new THREE.Color('#ffdfb0'),
      emissiveMap: emTex,
      emissiveIntensity: 0.42,
      roughness: 0.72,
      metalness: 0.04
    })
    signMaterials.push(signMat)

    const signMesh = new THREE.Mesh(signGeo, signMat)
    signMesh.receiveShadow = true
    group.add(signMesh)
  }

  // Backing frames
  if (framePos.length > 0) {
    const fGeo = new THREE.BufferGeometry()
    fGeo.setAttribute('position', new THREE.Float32BufferAttribute(framePos, 3))
    fGeo.setAttribute('normal', new THREE.Float32BufferAttribute(frameNorm, 3))
    fGeo.setAttribute('color', new THREE.Float32BufferAttribute(frameCol, 3))
    const fMesh = new THREE.Mesh(
      fGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.78, metalness: 0.25 })
    )
    fMesh.castShadow = true
    fMesh.receiveShadow = true
    group.add(fMesh)
  }

  // Batched canvas awnings
  if (awnPos.length > 0) {
    const aGeo = new THREE.BufferGeometry()
    aGeo.setAttribute('position', new THREE.Float32BufferAttribute(awnPos, 3))
    aGeo.setAttribute('normal', new THREE.Float32BufferAttribute(awnNorm, 3))
    aGeo.setAttribute('uv', new THREE.Float32BufferAttribute(awnUv, 2))
    aGeo.setAttribute('color', new THREE.Float32BufferAttribute(awnCol, 3))
    const aMesh = new THREE.Mesh(
      aGeo,
      new THREE.MeshStandardMaterial({
        vertexColors: true,
        map: getPs1StuccoTexture(),
        roughness: 0.92,
        side: THREE.DoubleSide
      })
    )
    aMesh.castShadow = true
    aMesh.receiveShadow = true
    group.add(aMesh)
  }

  // Warm shopfront doorway / escaparate glow mesh (with 32x32 mullioned PS1 window texture)
  const shopWinTex = makeShopWindowTex()
  const glowMat = new THREE.MeshStandardMaterial({
    vertexColors: true,
    map: shopWinTex,
    emissive: new THREE.Color('#ffcf86'),
    emissiveMap: shopWinTex,
    emissiveIntensity: 0.65,
    roughness: 0.45
  })
  if (glowPos.length > 0) {
    const gGeo = new THREE.BufferGeometry()
    gGeo.setAttribute('position', new THREE.Float32BufferAttribute(glowPos, 3))
    gGeo.setAttribute('normal', new THREE.Float32BufferAttribute(glowNorm, 3))
    gGeo.setAttribute('uv', new THREE.Float32BufferAttribute(glowUv, 2))
    gGeo.setAttribute('color', new THREE.Float32BufferAttribute(glowCol, 3))
    const gMesh = new THREE.Mesh(gGeo, glowMat)
    group.add(gMesh)
  }

  // Batched sidewalk corner-store chairs & crates
  if (propPos.length > 0) {
    const pGeo = new THREE.BufferGeometry()
    pGeo.setAttribute('position', new THREE.Float32BufferAttribute(propPos, 3))
    pGeo.setAttribute('normal', new THREE.Float32BufferAttribute(propNorm, 3))
    pGeo.setAttribute('color', new THREE.Float32BufferAttribute(propCol, 3))
    const pMesh = new THREE.Mesh(
      pGeo,
      new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.62, metalness: 0.05 })
    )
    pMesh.castShadow = true
    pMesh.receiveShadow = true
    group.add(pMesh)
  }

  const setTimeOfDay = (mode: TimeOfDay) => {
    const signEm = mode === 'day' ? 0.05 : mode === 'golden' ? 0.24 : mode === 'sunset' ? 0.46 : 0.95
    for (const m of signMaterials) m.emissiveIntensity = signEm
    glowMat.emissiveIntensity = mode === 'day' ? 0.04 : mode === 'golden' ? 0.36 : mode === 'sunset' ? 0.72 : 1.38
    glowMat.visible = mode !== 'day'
  }

  return { group, setTimeOfDay }
}

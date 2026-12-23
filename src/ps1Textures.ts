import * as THREE from 'three'

/**
 * Shared PS1-style low-resolution (64x64 / 128x128) procedural textures
 * strictly following ESTETICA.md Etapa 3:
 * - NearestFilter (mag & min), generateMipmaps = false, anisotropy = 1
 * - Grainy weathering, mortar joints, surface speckles & curb grime
 * - Zero flat plastic surfaces
 */

function makeRng(seedStart: number) {
  let s = seedStart >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

export function applyPs1Filter(tex: THREE.CanvasTexture, repeat = true): THREE.CanvasTexture {
  if (repeat) {
    tex.wrapS = THREE.RepeatWrapping
    tex.wrapT = THREE.RepeatWrapping
  }
  tex.magFilter = THREE.NearestFilter
  tex.minFilter = THREE.NearestFilter
  tex.generateMipmaps = false
  tex.anisotropy = 1
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function makeCanvas(w: number, h: number): [HTMLCanvasElement, CanvasRenderingContext2D] {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  ctx.imageSmoothingEnabled = false
  return [c, ctx]
}

let cachedAsphalt: THREE.CanvasTexture | null = null
let cachedAdoquin: THREE.CanvasTexture | null = null
let cachedSidewalk: THREE.CanvasTexture | null = null
let cachedGrass: THREE.CanvasTexture | null = null
let cachedRoof: THREE.CanvasTexture | null = null
let cachedStucco: THREE.CanvasTexture | null = null
let cachedFoliage: THREE.CanvasTexture | null = null

/** 64x64 grainy weathered Mexican asphalt (mineral speckles, tar cracks & worn streaks) */
export function getPs1AsphaltTexture(): THREE.CanvasTexture {
  if (cachedAsphalt) return cachedAsphalt
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(4201)

  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      // Subtle longitudinal tire wear bands + weathered aggregate grain (calibrated for ACES dusk/night)
      const tireBand = Math.sin((x / 64) * Math.PI * 2) * 7
      const n = (rand() - 0.5) * 30 + tireBand
      const base = 114 + n
      const r = Math.max(64, Math.min(168, Math.round(base * 0.99)))
      const g = Math.max(66, Math.min(170, Math.round(base * 1.0)))
      const b = Math.max(70, Math.min(176, Math.round(base * 1.04)))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  // Occasional bright mineral pebbles & dark tar cracks
  for (let i = 0; i < 110; i++) {
    const x = Math.floor(rand() * 64)
    const y = Math.floor(rand() * 64)
    ctx.fillStyle = i % 3 === 0 ? 'rgba(225,220,214,0.28)' : 'rgba(36,36,42,0.42)'
    ctx.fillRect(x, y, 1, 1)
  }
  ctx.fillStyle = 'rgba(34,34,40,0.48)'
  let cx = 18
  for (let y = 0; y < 64; y += 2) {
    cx = (cx + Math.round((rand() - 0.48) * 2) + 64) % 64
    ctx.fillRect(cx, y, 1, 2)
  }

  cachedAsphalt = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedAsphalt
}

/** 64x64 Centro Histórico adoquín / porphyry cobblestone pavers */
export function getPs1AdoquinTexture(): THREE.CanvasTexture {
  if (cachedAdoquin) return cachedAdoquin
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(7319)

  // Warm dusty mortar base
  ctx.fillStyle = '#6c6156'
  ctx.fillRect(0, 0, 64, 64)

  const tones: [number, number, number][] = [
    [160, 145, 132],
    [176, 158, 142],
    [144, 132, 120],
    [186, 165, 148],
    [152, 139, 130]
  ]
  const rows = 8
  const rh = 64 / rows
  for (let r = 0; r < rows; r++) {
    const off = (r % 2) * 5
    for (let x = -off; x < 64; x += 10) {
      const t = tones[Math.floor(rand() * tones.length)]
      const j = Math.round((rand() - 0.5) * 20)
      ctx.fillStyle = `rgb(${t[0] + j},${t[1] + j},${t[2] + j})`
      ctx.fillRect(x + 1, r * rh + 1, 8, rh - 2)
      // Tiny highlight & grime pixel
      ctx.fillStyle = 'rgba(255,244,230,0.16)'
      ctx.fillRect(x + 1, r * rh + 1, 8, 1)
      ctx.fillStyle = 'rgba(35,28,22,0.22)'
      ctx.fillRect(x + 1, (r + 1) * rh - 2, 8, 1)
    }
  }
  for (let i = 0; i < 160; i++) {
    ctx.fillStyle = i % 2 === 0 ? 'rgba(30,24,20,0.2)' : 'rgba(245,236,224,0.12)'
    ctx.fillRect(Math.floor(rand() * 64), Math.floor(rand() * 64), 1, 1)
  }

  cachedAdoquin = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedAdoquin
}

/** 64x64 weathered concrete / cantera sidewalk tiles with grout & grime specks */
export function getPs1SidewalkTexture(): THREE.CanvasTexture {
  if (cachedSidewalk) return cachedSidewalk
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(8842)

  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const n = (rand() - 0.5) * 20
      const r = Math.max(150, Math.min(235, Math.round(212 + n)))
      const g = Math.max(140, Math.min(225, Math.round(198 + n)))
      const b = Math.max(126, Math.min(212, Math.round(180 + n)))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  // Flagstone / concrete expansion joints (4x4 slabs across 64px)
  ctx.fillStyle = 'rgba(72,60,48,0.42)'
  for (let p = 0; p < 64; p += 16) {
    ctx.fillRect(p, 0, 1, 64)
    ctx.fillRect(0, p, 64, 1)
  }
  // Subtle sunlit bevel + worn grime corners
  ctx.fillStyle = 'rgba(255,250,240,0.22)'
  for (let p = 0; p < 64; p += 16) {
    ctx.fillRect(p + 1, 0, 1, 64)
    ctx.fillRect(0, p + 1, 64, 1)
  }
  for (let i = 0; i < 60; i++) {
    ctx.fillStyle = 'rgba(62,50,38,0.2)'
    ctx.fillRect(Math.floor(rand() * 64), Math.floor(rand() * 64), 2, 1)
  }

  cachedSidewalk = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedSidewalk
}

/** 64x64 organic PS1 lawn / earth grass grain (eliminates flat plastic green) */
export function getPs1GrassTexture(): THREE.CanvasTexture {
  if (cachedGrass) return cachedGrass
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(9123)

  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const patch = Math.sin(x * 0.25) * Math.cos(y * 0.25) * 14
      const n = (rand() - 0.5) * 32 + patch
      const dry = rand() > 0.86 ? 18 : 0
      const r = Math.max(42, Math.min(165, Math.round(96 + n * 0.8 + dry)))
      const g = Math.max(66, Math.min(185, Math.round(138 + n + dry * 0.4)))
      const b = Math.max(30, Math.min(115, Math.round(64 + n * 0.6)))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x, y, 1, 1)
    }
  }

  cachedGrass = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedGrass
}

/** 64x64 weathered rooftop / azotea & teja grit */
export function getPs1RoofTexture(): THREE.CanvasTexture {
  if (cachedRoof) return cachedRoof
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(5527)

  for (let y = 0; y < 64; y++) {
    for (let x = 0; x < 64; x++) {
      const rib = (x % 8 === 0) ? -14 : (x % 8 === 1 ? 8 : 0)
      const n = (rand() - 0.5) * 22 + rib
      const r = Math.max(120, Math.min(235, Math.round(205 + n)))
      const g = Math.max(106, Math.min(220, Math.round(188 + n)))
      const b = Math.max(92, Math.min(205, Math.round(170 + n)))
      ctx.fillStyle = `rgb(${r},${g},${b})`
      ctx.fillRect(x, y, 1, 1)
    }
  }
  ctx.fillStyle = 'rgba(70,54,42,0.22)'
  for (let y = 0; y < 64; y += 16) ctx.fillRect(0, y, 64, 1)

  cachedRoof = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedRoof
}

/** 64x64 hand-troweled weathered stucco with subtle bottom moisture patina */
export function getPs1StuccoTexture(): THREE.CanvasTexture {
  if (cachedStucco) return cachedStucco
  const [c, ctx] = makeCanvas(64, 64)
  const rand = makeRng(6190)

  for (let y = 0; y < 64; y++) {
    // Subtle darkening along bottom 10 pixels (sidewalk splash / grime)
    const grime = y > 52 ? ((y - 52) / 12) * 34 : 0
    for (let x = 0; x < 64; x++) {
      const n = (rand() - 0.5) * 22 - grime
      const v = Math.max(150, Math.min(248, Math.round(234 + n)))
      ctx.fillStyle = `rgb(${v},${Math.max(142, v - 4)},${Math.max(132, v - 10)})`
      ctx.fillRect(x, y, 1, 1)
    }
  }

  cachedStucco = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedStucco
}

/** 32x32 dappled pixel foliage grain for trees & hedges */
export function getPs1FoliageTexture(): THREE.CanvasTexture {
  if (cachedFoliage) return cachedFoliage
  const [c, ctx] = makeCanvas(32, 32)
  const rand = makeRng(3091)

  for (let y = 0; y < 32; y++) {
    for (let x = 0; x < 32; x++) {
      const n = (rand() - 0.5) * 44
      const v = Math.max(155, Math.min(255, Math.round(220 + n)))
      ctx.fillStyle = `rgb(${Math.max(145, v - 8)},${v},${Math.max(140, v - 12)})`
      ctx.fillRect(x, y, 1, 1)
    }
  }

  cachedFoliage = applyPs1Filter(new THREE.CanvasTexture(c))
  return cachedFoliage
}

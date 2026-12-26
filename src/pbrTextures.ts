import * as THREE from 'three'

export type DualTextureStyle = 'hd' | 'ps1'

export interface PbrTextureSet {
  map: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
}

export interface PbrAsphaltTextureSet {
  map?: THREE.Texture
  normalMap: THREE.Texture
  roughnessMap: THREE.Texture
}

export interface PbrMaterialLibrary {
  asphalt: PbrAsphaltTextureSet
  pavers: PbrTextureSet
  stone: PbrTextureSet
  plaster: PbrTextureSet
  bark?: PbrTextureSet
  waterNormal: THREE.Texture
  leafLaurel?: THREE.Texture
  leafWillow?: THREE.Texture
  maxAnisotropy: number
}

const dualTextures = new Set<THREE.Texture>()
let currentStyle: DualTextureStyle = 'hd'
let maxAniso = 4
let cachedLibPromise: Promise<PbrMaterialLibrary> | null = null

export function setDualTextureMaxAnisotropy(value: number): void {
  maxAniso = Math.max(1, Math.min(8, Math.floor(value || 1)))
  if (currentStyle === 'hd') {
    for (const tex of dualTextures) {
      tex.anisotropy = Math.min(4, maxAniso)
      tex.needsUpdate = true
    }
  }
}

export function getDualTextureStyle(): DualTextureStyle {
  return currentStyle
}

function applyStyleToTexture(tex: THREE.Texture, style: DualTextureStyle): void {
  if (style === 'hd') {
    tex.magFilter = THREE.LinearFilter
    // Keep generateMipmaps stable once registered so WebGL never reallocates immutable storage.
    tex.minFilter = tex.generateMipmaps ? THREE.LinearMipmapLinearFilter : THREE.LinearFilter
    tex.anisotropy = Math.min(4, maxAniso)
  } else {
    tex.magFilter = THREE.NearestFilter
    tex.minFilter = THREE.NearestFilter
    tex.anisotropy = 1
  }
  tex.needsUpdate = true
}

/**
 * Registers a texture so `P` (HD <-> PS1) cleanly switches its filtering at runtime
 * without WebGL mipmap warnings or GPU texture reallocation.
 * Call before the texture's first render upload when possible.
 */
export function registerDualTexture<T extends THREE.Texture>(tex: T): T {
  if (!tex || !tex.isTexture) return tex
  if (dualTextures.has(tex)) return tex
  const special = tex as {
    isDepthTexture?: boolean
    isCompressedTexture?: boolean
    isVideoTexture?: boolean
    isFramebufferTexture?: boolean
  }
  const isSpecial =
    special.isDepthTexture ||
    special.isCompressedTexture ||
    special.isVideoTexture ||
    special.isFramebufferTexture
  // Never flip generateMipmaps after registration so HD <-> PS1 only swaps filter modes.
  if (!isSpecial && tex.version === 0) {
    tex.generateMipmaps = true
  }
  dualTextures.add(tex)
  applyStyleToTexture(tex, currentStyle)
  return tex
}

/**
 * Switches all registered HD-first PBR / GLB / slice textures between smooth
 * mipmapped filtering (HD) and crisp pixelated sampling (PS1).
 */
export function setDualTexturesStyle(style: DualTextureStyle): void {
  currentStyle = style
  for (const tex of dualTextures) {
    applyStyleToTexture(tex, style)
  }
}

/**
 * Clones a registered dual texture with custom UV repeat while sharing the underlying image source.
 */
export function cloneDualTexture(
  tex: THREE.Texture,
  repeatX = 1,
  repeatY = 1
): THREE.Texture {
  const c = tex.clone()
  c.repeat.set(repeatX, repeatY)
  c.wrapS = THREE.RepeatWrapping
  c.wrapT = THREE.RepeatWrapping
  c.colorSpace = tex.colorSpace
  c.flipY = tex.flipY
  c.generateMipmaps = tex.generateMipmaps
  c.needsUpdate = true
  return registerDualTexture(c)
}

function configureTexture(
  tex: THREE.Texture,
  isColor: boolean,
  repeat: boolean
): THREE.Texture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace
  const wrap = repeat ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping
  tex.wrapS = wrap
  tex.wrapT = wrap
  tex.generateMipmaps = true
  return registerDualTexture(tex)
}

async function loadTexture(
  loader: THREE.TextureLoader,
  url: string,
  isColor: boolean,
  repeat: boolean
): Promise<THREE.Texture> {
  const tex = await loader.loadAsync(url)
  return configureTexture(tex, isColor, repeat)
}

async function loadSet(
  loader: THREE.TextureLoader,
  base: string,
  prefix: string
): Promise<PbrTextureSet> {
  const [map, normalMap, roughnessMap] = await Promise.all([
    loadTexture(loader, `${base}/${prefix}_diff.jpg`, true, true),
    loadTexture(loader, `${base}/${prefix}_nor.jpg`, false, true),
    loadTexture(loader, `${base}/${prefix}_rough.jpg`, false, true)
  ])
  return { map, normalMap, roughnessMap }
}

/**
 * Loads and caches the 512x512 CC0 PBR texture kit in `public/textures/pbr/`.
 * All maps are registered for live HD <-> PS1 switching.
 */
export function loadPbrMaterialLibrary(opts?: {
  baseUrl?: string
  maxAnisotropy?: number
}): Promise<PbrMaterialLibrary> {
  if (opts?.maxAnisotropy !== undefined) {
    setDualTextureMaxAnisotropy(opts.maxAnisotropy)
  }
  if (cachedLibPromise) return cachedLibPromise

  const base = opts?.baseUrl ?? './textures/pbr'
  const loader = new THREE.TextureLoader()

  cachedLibPromise = (async () => {
    // Load ONLY the 12 PBR maps actually consumed at runtime (skips unused bark_*,
    // leaf_laurel, leaf_willow, asphalt_diff -> saves ~472 KB download + ~8.0 MB VRAM).
    // Source files remain untouched on disk in public/textures/pbr/ for Blender scripts.
    const [asphaltNor, asphaltRough, pavers, stone, plaster, waterNormal] =
      await Promise.all([
        loadTexture(loader, `${base}/asphalt_nor.jpg`, false, true),
        loadTexture(loader, `${base}/asphalt_rough.jpg`, false, true),
        loadSet(loader, base, 'pavers'),
        loadSet(loader, base, 'stone'),
        loadSet(loader, base, 'plaster'),
        loadTexture(loader, `${base}/water_normal.png`, false, true)
      ])

    return {
      asphalt: { normalMap: asphaltNor, roughnessMap: asphaltRough },
      pavers,
      stone,
      plaster,
      waterNormal,
      maxAnisotropy: maxAniso
    }
  })()

  return cachedLibPromise
}

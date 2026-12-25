import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { applyPs1VertexSnap } from './ps1Polish'
import { registerDualTexture } from './pbrTextures'

export interface LoadedGlb {
  scene: THREE.Group
  wheels: THREE.Object3D[]
  frontWheels: THREE.Object3D[]
  rearWheels: THREE.Object3D[]
  findMaterials: (predicate: (name: string) => boolean) => THREE.MeshStandardMaterial[]
}

const loader = new GLTFLoader()
const gltfCache = new Map<string, Promise<GLTF>>()

function fetchGltf(url: string): Promise<GLTF> {
  let promise = gltfCache.get(url)
  if (!promise) {
    promise = new Promise<GLTF>((resolve, reject) => {
      loader.load(url, resolve, undefined, reject)
    })
    gltfCache.set(url, promise)
  }
  return promise
}

function forcePs1Nearest(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial
  const texProps: (keyof THREE.MeshStandardMaterial)[] = [
    'map',
    'emissiveMap',
    'normalMap',
    'roughnessMap',
    'metalnessMap'
  ]
  for (const key of texProps) {
    const tex = std[key] as THREE.Texture | null | undefined
    if (tex && tex.isTexture) {
      tex.magFilter = THREE.NearestFilter
      tex.minFilter = THREE.NearestFilter
      tex.generateMipmaps = false
      tex.anisotropy = 1
      tex.needsUpdate = true
    }
  }
}

/**
 * Loads a Blender-exported PS1 `.glb` once per URL (cached Promise), clones the scene
 * tree, forces crisp `NearestFilter` (no mipmaps, anisotropy 1) on every texture map,
 * enables shadows, applies optional PS1 vertex snapping, and locates wheel nodes.
 */
export async function loadPs1Glb(
  url: string,
  opts?: { cloneMaterials?: boolean }
): Promise<LoadedGlb> {
  const gltf = await fetchGltf(url)
  const cloneMats = Boolean(opts?.cloneMaterials)
  const scene = gltf.scene.clone(true)
  const matCache = new Map<THREE.Material, THREE.Material>()
  const uniqueMats = new Set<THREE.MeshStandardMaterial>()

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = true
    mesh.receiveShadow = true

    const handleMat = (m: THREE.Material): THREE.Material => {
      let target = m
      if (cloneMats) {
        let cloned = matCache.get(m)
        if (!cloned) {
          cloned = m.clone()
          matCache.set(m, cloned)
        }
        target = cloned
      }
      forcePs1Nearest(target)
      if ((target as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        uniqueMats.add(target as THREE.MeshStandardMaterial)
      }
      return target
    }

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(handleMat)
    } else if (mesh.material) {
      mesh.material = handleMat(mesh.material)
    }
  })

  applyPs1VertexSnap(scene)

  const wheelFL = scene.getObjectByName('Wheel_FL')
  const wheelFR = scene.getObjectByName('Wheel_FR')
  const wheelRL = scene.getObjectByName('Wheel_RL')
  const wheelRR = scene.getObjectByName('Wheel_RR')

  const frontWheels: THREE.Object3D[] = []
  const rearWheels: THREE.Object3D[] = []
  if (wheelFL) frontWheels.push(wheelFL)
  if (wheelFR) frontWheels.push(wheelFR)
  if (wheelRL) rearWheels.push(wheelRL)
  if (wheelRR) rearWheels.push(wheelRR)
  const wheels = [...frontWheels, ...rearWheels]

  const findMaterials = (predicate: (name: string) => boolean): THREE.MeshStandardMaterial[] => {
    const out: THREE.MeshStandardMaterial[] = []
    for (const m of uniqueMats) {
      if (predicate(m.name)) out.push(m)
    }
    return out
  }

  return { scene, wheels, frontWheels, rearWheels, findMaterials }
}

const FOLIAGE_MAT_RE = /(leaf|willow|foliage|frond|blossom)/i
const configuredPbrTextures = new WeakSet<THREE.Texture>()

function registerPbrMaterial(mat: THREE.Material): void {
  const std = mat as THREE.MeshStandardMaterial
  const texProps: (keyof THREE.MeshStandardMaterial)[] = [
    'map',
    'emissiveMap',
    'normalMap',
    'roughnessMap',
    'metalnessMap',
    'alphaMap',
    'aoMap'
  ]
  const isFoliage = FOLIAGE_MAT_RE.test(mat.name || '')

  for (const key of texProps) {
    const tex = std[key] as THREE.Texture | null | undefined
    if (tex && tex.isTexture && !configuredPbrTextures.has(tex)) {
      configuredPbrTextures.add(tex)
      if (isFoliage && (key === 'map' || key === 'alphaMap')) {
        tex.wrapS = THREE.ClampToEdgeWrapping
        tex.wrapT = THREE.ClampToEdgeWrapping
      }
      // GLB textures loaded by GLTFLoader have not been rendered yet on first load.
      // Ensuring generateMipmaps=true once here gives crisp HD mipmaps and warning-free PS1 toggling.
      if (!tex.generateMipmaps) tex.generateMipmaps = true
      registerDualTexture(tex)
    }
  }

  if (isFoliage && std.isMeshStandardMaterial) {
    std.alphaTest = std.alphaTest > 0 ? Math.min(std.alphaTest, 0.42) : 0.42
    std.transparent = false
    std.depthWrite = true
    std.side = THREE.DoubleSide
    std.needsUpdate = true
  }
}

/**
 * Loads a stylized mid-poly PBR `.glb` once per URL (cached Promise), clones the scene
 * tree, registers all texture maps for live HD <-> PS1 switching (`registerDualTexture`),
 * configures cutout alphaTest / DoubleSide for foliage card materials (`Leaf`, `Willow`,
 * `Foliage`, `Frond`, `Blossom`), enables shadows, and applies optional PS1 vertex snapping.
 */
export async function loadPbrGlb(
  url: string,
  opts?: { cloneMaterials?: boolean; applySnap?: boolean }
): Promise<LoadedGlb> {
  const gltf = await fetchGltf(url)
  const cloneMats = Boolean(opts?.cloneMaterials)
  const scene = gltf.scene.clone(true)
  const matCache = new Map<THREE.Material, THREE.Material>()
  const uniqueMats = new Set<THREE.MeshStandardMaterial>()

  scene.traverse((obj) => {
    const mesh = obj as THREE.Mesh
    if (!mesh.isMesh) return
    mesh.castShadow = true
    mesh.receiveShadow = true

    const handleMat = (m: THREE.Material): THREE.Material => {
      let target = m
      if (cloneMats) {
        let cloned = matCache.get(m)
        if (!cloned) {
          cloned = m.clone()
          matCache.set(m, cloned)
        }
        target = cloned
      }
      registerPbrMaterial(target)
      if ((target as THREE.MeshStandardMaterial).isMeshStandardMaterial) {
        uniqueMats.add(target as THREE.MeshStandardMaterial)
      }
      return target
    }

    if (Array.isArray(mesh.material)) {
      mesh.material = mesh.material.map(handleMat)
    } else if (mesh.material) {
      mesh.material = handleMat(mesh.material)
    }
  })

  if (opts?.applySnap !== false) {
    applyPs1VertexSnap(scene)
  }

  const wheelFL = scene.getObjectByName('Wheel_FL')
  const wheelFR = scene.getObjectByName('Wheel_FR')
  const wheelRL = scene.getObjectByName('Wheel_RL')
  const wheelRR = scene.getObjectByName('Wheel_RR')

  const frontWheels: THREE.Object3D[] = []
  const rearWheels: THREE.Object3D[] = []
  if (wheelFL) frontWheels.push(wheelFL)
  if (wheelFR) frontWheels.push(wheelFR)
  if (wheelRL) rearWheels.push(wheelRL)
  if (wheelRR) rearWheels.push(wheelRR)
  const wheels = [...frontWheels, ...rearWheels]

  const findMaterials = (predicate: (name: string) => boolean): THREE.MeshStandardMaterial[] => {
    const out: THREE.MeshStandardMaterial[] = []
    for (const m of uniqueMats) {
      if (predicate(m.name)) out.push(m)
    }
    return out
  }

  return { scene, wheels, frontWheels, rearWheels, findMaterials }
}

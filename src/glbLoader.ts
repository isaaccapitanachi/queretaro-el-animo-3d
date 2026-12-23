import * as THREE from 'three'
import { GLTFLoader, type GLTF } from 'three/examples/jsm/loaders/GLTFLoader.js'
import { applyPs1VertexSnap } from './ps1Polish'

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

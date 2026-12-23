import * as THREE from 'three'

/**
 * Etapa 6 — Pulido PS1 (ESTETICA.md):
 * - Ordered 4x4 Bayer dithering calibrated for sky gradients & fog
 * - Optional 15-bit color quantization (RGB555: 32 levels per channel)
 * - Gentle optional clip-space vertex snapping (onBeforeCompile) with near-camera fade
 */

export const ps1SnapUniforms = {
  uPs1SnapEnabled: { value: 1.0 },
  // Slightly coarser than the 640x360 output buffer so corner shimmer reads as authentic PS1
  // without causing motion sickness while driving.
  uPs1SnapRes: { value: new THREE.Vector2(384, 216) }
}

const patchedMaterials = new WeakSet<THREE.Material>()

function isSnappableMaterial(mat: THREE.Material): boolean {
  return (
    mat instanceof THREE.MeshStandardMaterial ||
    mat instanceof THREE.MeshPhysicalMaterial ||
    mat instanceof THREE.MeshLambertMaterial ||
    mat instanceof THREE.MeshPhongMaterial ||
    mat instanceof THREE.MeshBasicMaterial
  )
}

/**
 * Hooks gentle clip-space vertex snapping into a material via onBeforeCompile.
 * Safe for InstancedMesh, preserves shadow depth passes (separate MeshDepthMaterial),
 * and skips already-patched materials.
 */
export function patchMaterialForPs1Snap(mat: THREE.Material): void {
  if (!isSnappableMaterial(mat) || patchedMaterials.has(mat)) return
  patchedMaterials.add(mat)

  const prevOnBeforeCompile = mat.onBeforeCompile
  const prevCacheKey = mat.customProgramCacheKey?.bind(mat)

  mat.onBeforeCompile = (shader, renderer) => {
    prevOnBeforeCompile.call(mat, shader, renderer)
    shader.uniforms.uPs1SnapEnabled = ps1SnapUniforms.uPs1SnapEnabled
    shader.uniforms.uPs1SnapRes = ps1SnapUniforms.uPs1SnapRes

    if (!shader.vertexShader.includes('uPs1SnapEnabled')) {
      shader.vertexShader =
        `uniform float uPs1SnapEnabled;\nuniform vec2 uPs1SnapRes;\n` + shader.vertexShader
      shader.vertexShader = shader.vertexShader.replace(
        '#include <project_vertex>',
        `#include <project_vertex>
        if (uPs1SnapEnabled > 0.5 && gl_Position.w > 0.5) {
          // Smooth fade prevents hood/bumper jitter right in front of the camera
          float snapFade = smoothstep(0.5, 6.0, gl_Position.w);
          vec2 snapGrid = uPs1SnapRes * 0.5;
          vec2 ndc = gl_Position.xy / gl_Position.w;
          vec2 snapped = floor(ndc * snapGrid + 0.5) / snapGrid;
          gl_Position.xy = mix(ndc, snapped, snapFade) * gl_Position.w;
        }`
      )
    }
  }

  mat.customProgramCacheKey = () => `${prevCacheKey ? prevCacheKey() : ''}|ps1-snap-v1`
  mat.needsUpdate = true
}

/**
 * Traverses an Object3D subtree and applies PS1 vertex snapping to all compatible
 * meshes, respecting `userData.noPs1Snap === true` to protect giant ground planes,
 * sky domes, and polygonOffset road overlays from cracking or z-fighting.
 */
export function applyPs1VertexSnap(root: THREE.Object3D): void {
  const visit = (obj: THREE.Object3D) => {
    if (obj.userData?.noPs1Snap) return
    if ((obj as THREE.Mesh).isMesh) {
      const mat = (obj as THREE.Mesh).material
      if (Array.isArray(mat)) {
        for (const m of mat) patchMaterialForPs1Snap(m)
      } else if (mat) {
        patchMaterialForPs1Snap(mat)
      }
    }
    for (const child of obj.children) visit(child)
  }
  visit(root)
}

export const PS1_POST_VERTEX_SHADER = /* glsl */ `
  varying vec2 vUv;
  void main() {
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`

export const PS1_POST_FRAGMENT_SHADER = /* glsl */ `
  uniform sampler2D tDiffuse;
  uniform vec2 uPs1Res;
  uniform float uDitherEnabled;
  uniform float uQuantizeEnabled;
  varying vec2 vUv;

  // WebGL1/WebGL2-safe 4x4 ordered Bayer matrix (returns 0..15/16)
  float bayer4(vec2 p) {
    int x = int(mod(p.x, 4.0));
    int y = int(mod(p.y, 4.0));
    int idx = x + y * 4;
    if (idx == 0)  return  0.0 / 16.0;
    if (idx == 1)  return  8.0 / 16.0;
    if (idx == 2)  return  2.0 / 16.0;
    if (idx == 3)  return 10.0 / 16.0;
    if (idx == 4)  return 12.0 / 16.0;
    if (idx == 5)  return  4.0 / 16.0;
    if (idx == 6)  return 14.0 / 16.0;
    if (idx == 7)  return  6.0 / 16.0;
    if (idx == 8)  return  3.0 / 16.0;
    if (idx == 9)  return 11.0 / 16.0;
    if (idx == 10) return  1.0 / 16.0;
    if (idx == 11) return  9.0 / 16.0;
    if (idx == 12) return 15.0 / 16.0;
    if (idx == 13) return  7.0 / 16.0;
    if (idx == 14) return 13.0 / 16.0;
    return 5.0 / 16.0;
  }

  void main() {
    gl_FragColor = texture2D(tDiffuse, vUv);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>

    vec3 col = clamp(gl_FragColor.rgb, 0.0, 1.0);
    if (uDitherEnabled > 0.5) {
      vec2 px = floor(vUv * uPs1Res);
      float b = bayer4(px) - 0.5;
      // Spread slightly wider than 1 quantization step to weave dusk sky & fog gradients naturally
      float spread = uQuantizeEnabled > 0.5 ? (1.12 / 31.0) : (1.0 / 48.0);
      col = clamp(col + b * spread, 0.0, 1.0);
    }
    if (uQuantizeEnabled > 0.5) {
      // Classic PS1 ~15-bit color depth (RGB555: 32 levels per channel)
      col = floor(col * 31.0 + 0.5) / 31.0;
    }
    gl_FragColor.rgb = col;
  }
`

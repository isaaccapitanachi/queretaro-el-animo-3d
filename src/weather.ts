import * as THREE from 'three'
import type { TimeOfDay } from './types'

export type WeatherMode = 'clear' | 'sunshower'

export interface WeatherSystem {
  group: THREE.Group
  update: (
    dt: number,
    timeSec: number,
    camPos: THREE.Vector3,
    groundY: number,
    weather: WeatherMode,
    timeOfDay: TimeOfDay,
    sunDir: THREE.Vector3
  ) => void
  setRenderStyle: (style: 'hd' | 'ps1') => void
  dispose: () => void
}

const RAIN_COUNT = 820
const SPLASH_COUNT = 160
const BOX_XZ = 46.0
const BOX_Y = 26.0
const SPLASH_BOX_XZ = 30.0

function createRainGeometry(): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry()
  // Thin unit ribbon quad centered in X [-0.5..0.5], along Y [0..1]
  const positions = new Float32Array([
    -0.5, 0.0, 0.0,
     0.5, 0.0, 0.0,
     0.5, 1.0, 0.0,
    -0.5, 1.0, 0.0
  ])
  const uvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    1.0, 1.0,
    0.0, 1.0
  ])
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex([0, 1, 2, 0, 2, 3])

  const seeds = new Float32Array(RAIN_COUNT * 4)
  const params = new Float32Array(RAIN_COUNT * 2)
  let s = 48271
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let i = 0; i < RAIN_COUNT; i++) {
    seeds[i * 4 + 0] = rand()
    seeds[i * 4 + 1] = rand()
    seeds[i * 4 + 2] = rand()
    seeds[i * 4 + 3] = rand()
    params[i * 2 + 0] = 22.0 + rand() * 7.0 // speed m/s
    params[i * 2 + 1] = 0.72 + rand() * 0.72 // length m
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 4))
  geo.setAttribute('aParams', new THREE.InstancedBufferAttribute(params, 2))
  geo.instanceCount = RAIN_COUNT
  return geo
}

function createSplashGeometry(): THREE.InstancedBufferGeometry {
  const geo = new THREE.InstancedBufferGeometry()
  const positions = new Float32Array([
    -0.5, 0.0, -0.5,
     0.5, 0.0, -0.5,
     0.5, 0.0,  0.5,
    -0.5, 0.0,  0.5
  ])
  const uvs = new Float32Array([
    0.0, 0.0,
    1.0, 0.0,
    1.0, 1.0,
    0.0, 1.0
  ])
  geo.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geo.setIndex([0, 2, 1, 0, 3, 2]) // +Y upward winding

  const seeds = new Float32Array(SPLASH_COUNT * 3)
  const sizes = new Float32Array(SPLASH_COUNT)
  let s = 91831
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
  for (let i = 0; i < SPLASH_COUNT; i++) {
    seeds[i * 3 + 0] = rand()
    seeds[i * 3 + 1] = rand()
    seeds[i * 3 + 2] = rand()
    sizes[i] = 0.24 + rand() * 0.28
  }
  geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(seeds, 3))
  geo.setAttribute('aSize', new THREE.InstancedBufferAttribute(sizes, 1))
  geo.instanceCount = SPLASH_COUNT
  return geo
}

const RAIN_VERTEX = /* glsl */ `
  attribute vec4 aSeed;
  attribute vec2 aParams;

  uniform float uTime;
  uniform vec3 uCamPos;
  uniform float uGroundY;
  uniform float uDropWidth;
  uniform vec3 uDropAxis;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vViewDir;

  void main() {
    vUv = uv;
    float speed = aParams.x;
    float len = aParams.y;

    vec3 box = vec3(${BOX_XZ.toFixed(1)}, ${BOX_Y.toFixed(1)}, ${BOX_XZ.toFixed(1)});
    vec3 halfBox = box * 0.5;

    // GPU-wrapped falling motion around camera position (zero CPU array updates)
    vec3 drift = uDropAxis * (uTime * speed + aSeed.w * 40.0);
    vec3 rawPos = aSeed.xyz * box + drift;
    vec3 rel = mod(rawPos - uCamPos + halfBox, box) - halfBox;
    vec3 worldCenter = uCamPos + rel;

    vec3 toCam = worldCenter - uCamPos;
    float distXZ = length(toCam.xz);
    float distCam = length(toCam);

    // Billboard across tilted drop axis so rain stays crisp from every view angle
    vec3 viewDir = normalize(toCam + vec3(0.0001));
    vec3 side = cross(uDropAxis, viewDir);
    float sideLen = length(side);
    side = sideLen > 0.001 ? side / sideLen : vec3(1.0, 0.0, 0.0);

    vec3 worldPos = worldCenter
      + side * (position.x * uDropWidth)
      + uDropAxis * ((position.y - 0.5) * len);

    // Soft radial box edge fade, near-lens fade, vertical fade & floor cutoff
    float edgeFade = smoothstep(halfBox.x * 0.96, halfBox.x * 0.55, distXZ);
    float vertFade = smoothstep(halfBox.y * 0.95, halfBox.y * 0.45, abs(rel.y));
    float nearFade = smoothstep(1.3, 3.8, distCam);
    float floorFade = smoothstep(uGroundY - 0.4, uGroundY + 1.1, worldPos.y);

    vAlpha = edgeFade * vertFade * nearFade * floorFade;
    vViewDir = viewDir;

    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`

const RAIN_FRAGMENT = /* glsl */ `
  uniform float uIntensity;
  uniform vec3 uBaseColor;
  uniform vec3 uSunColor;
  uniform vec3 uSunDir;
  uniform float uPs1Mode;

  varying vec2 vUv;
  varying float vAlpha;
  varying vec3 vViewDir;

  void main() {
    if (vAlpha <= 0.004 || uIntensity <= 0.004) discard;

    // Cross-section falloff (crisper rectangular pixel drop in PS1 mode)
    float across = abs(vUv.x - 0.5) * 2.0;
    float softX = uPs1Mode > 0.5
      ? step(across, 0.85)
      : smoothstep(1.0, 0.12, across);

    // Elongated teardrop profile (brighter lower falling head at uv.y~0.75, tapering upper tail at uv.y=0)
    float along = smoothstep(0.0, 0.72, vUv.y) * smoothstep(1.0, 0.80, vUv.y);
    float streak = softX * (0.18 + 0.82 * along);

    // Authentic backlit sunshower golden sparkle when looking toward sunDir
    float sunAlign = max(dot(normalize(vViewDir), normalize(uSunDir)), 0.0);
    float glint = pow(sunAlign, 3.0);
    vec3 col = mix(uBaseColor, uSunColor, clamp(glint * 1.15, 0.0, 0.92));

    float alpha = vAlpha * streak * uIntensity * (0.38 + glint * 0.40);
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(col, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

const SPLASH_VERTEX = /* glsl */ `
  attribute vec3 aSeed;
  attribute float aSize;

  uniform float uTime;
  uniform vec3 uCamPos;
  uniform float uGroundY;

  varying vec2 vUv;
  varying float vPhase;
  varying float vEdgeFade;

  void main() {
    vUv = uv;
    float box = ${SPLASH_BOX_XZ.toFixed(1)};
    float halfBox = box * 0.5;

    float cycle = uTime * 1.45 + aSeed.z * 7.0;
    vPhase = fract(cycle);

    // Snap world tile slightly by cycle index so ripples land in fresh spots
    vec2 jitter = fract(vec2(floor(cycle) * 0.37, floor(cycle) * 0.61) + aSeed.xy);
    vec2 baseXZ = jitter * box;
    vec2 rel = mod(baseXZ - uCamPos.xz + halfBox, box) - halfBox;
    vec2 worldXZ = uCamPos.xz + rel;

    float distXZ = length(rel);
    vEdgeFade = smoothstep(halfBox * 0.95, halfBox * 0.52, distXZ) * smoothstep(1.5, 3.2, distXZ);

    float scale = aSize * (0.35 + vPhase * 0.95);
    vec3 worldPos = vec3(
      worldXZ.x + position.x * scale,
      uGroundY + 0.095,
      worldXZ.y + position.z * scale
    );
    gl_Position = projectionMatrix * viewMatrix * vec4(worldPos, 1.0);
  }
`

const SPLASH_FRAGMENT = /* glsl */ `
  uniform float uIntensity;
  uniform vec3 uColor;
  uniform float uPs1Mode;

  varying vec2 vUv;
  varying float vPhase;
  varying float vEdgeFade;

  void main() {
    if (vEdgeFade <= 0.005 || uIntensity <= 0.005) discard;

    float d = length(vUv - 0.5) * 2.0;
    float radius = mix(0.16, 0.92, vPhase);
    float thick = uPs1Mode > 0.5 ? 0.14 : 0.11;
    float ring = uPs1Mode > 0.5
      ? step(abs(d - radius), thick * 0.72)
      : smoothstep(thick, 0.0, abs(d - radius));

    // Tiny impact dot right as drop hits
    float dotHit = (1.0 - smoothstep(0.0, 0.22, vPhase)) * smoothstep(0.24, 0.0, d);
    float fade = (1.0 - vPhase) * (1.0 - vPhase);

    float alpha = (ring * fade + dotHit * 0.7) * vEdgeFade * uIntensity * 0.55;
    if (alpha < 0.01) discard;
    gl_FragColor = vec4(uColor, alpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`

/**
 * Ultra-lightweight GPU rain + ground splash ripple system (2 draw calls in sunshower,
 * 0 draw calls in clear mode, 0 per-frame CPU particle updates).
 */
export function createWeatherSystem(): WeatherSystem {
  const group = new THREE.Group()
  group.name = 'WeatherSunshowerSystem'
  group.userData.noPs1Snap = true

  const dropAxis = new THREE.Vector3(0.19, -0.974, 0.12).normalize() // ~12.5 deg wind tilt
  const rainGeo = createRainGeometry()
  const rainMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uGroundY: { value: 0 },
      uDropWidth: { value: 0.032 },
      uDropAxis: { value: dropAxis },
      uIntensity: { value: 0 },
      uBaseColor: { value: new THREE.Color('#bfd0e6') },
      uSunColor: { value: new THREE.Color('#ffda94') },
      uSunDir: { value: new THREE.Vector3(0.5, 0.3, -0.8) },
      uPs1Mode: { value: 0 }
    },
    vertexShader: RAIN_VERTEX,
    fragmentShader: RAIN_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  })

  const rainMesh = new THREE.Mesh(rainGeo, rainMat)
  rainMesh.frustumCulled = false
  rainMesh.renderOrder = 10
  rainMesh.visible = false
  rainMesh.userData.noPs1Snap = true
  group.add(rainMesh)

  const splashGeo = createSplashGeometry()
  const splashMat = new THREE.ShaderMaterial({
    uniforms: {
      uTime: { value: 0 },
      uCamPos: { value: new THREE.Vector3() },
      uGroundY: { value: 0 },
      uIntensity: { value: 0 },
      uColor: { value: new THREE.Color('#dce8f4') },
      uPs1Mode: { value: 0 }
    },
    vertexShader: SPLASH_VERTEX,
    fragmentShader: SPLASH_FRAGMENT,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide
  })

  const splashMesh = new THREE.Mesh(splashGeo, splashMat)
  splashMesh.frustumCulled = false
  splashMesh.renderOrder = 9
  splashMesh.visible = false
  splashMesh.userData.noPs1Snap = true
  group.add(splashMesh)

  let intensity = 0
  let lastMood: TimeOfDay | null = null

  const applyMoodColors = (mood: TimeOfDay) => {
    if (mood === 'golden') {
      rainMat.uniforms.uBaseColor.value.set('#b8c6d8')
      rainMat.uniforms.uSunColor.value.set('#ffd07a')
      splashMat.uniforms.uColor.value.set('#f5dfc0')
    } else if (mood === 'sunset') {
      rainMat.uniforms.uBaseColor.value.set('#a8b0c8')
      rainMat.uniforms.uSunColor.value.set('#ffb170')
      splashMat.uniforms.uColor.value.set('#ebd0be')
    } else if (mood === 'night') {
      rainMat.uniforms.uBaseColor.value.set('#5e6f8c')
      rainMat.uniforms.uSunColor.value.set('#8aa4cc')
      splashMat.uniforms.uColor.value.set('#8aa0bf')
    } else {
      rainMat.uniforms.uBaseColor.value.set('#c4d6e8')
      rainMat.uniforms.uSunColor.value.set('#fff1cc')
      splashMat.uniforms.uColor.value.set('#e2edf7')
    }
  }

  const update = (
    dt: number,
    timeSec: number,
    camPos: THREE.Vector3,
    groundY: number,
    weather: WeatherMode,
    timeOfDay: TimeOfDay,
    sunDir: THREE.Vector3
  ) => {
    const target = weather === 'sunshower' ? 1.0 : 0.0
    const clampedDt = Math.max(0.0, Math.min(0.15, dt))
    const step = 3.2 * clampedDt
    if (intensity < target) intensity = Math.min(target, intensity + step)
    else if (intensity > target) intensity = Math.max(target, intensity - step)

    if (timeOfDay !== lastMood) {
      lastMood = timeOfDay
      applyMoodColors(timeOfDay)
    }

    const active = intensity > 0.005
    rainMesh.visible = active
    // Suppress ground ripples when camera is high aerial (> 45 m) so splashes never float in mid-air
    const aerialFade = Math.max(0, Math.min(1, 1 - (camPos.y - groundY - 30) / 15))
    splashMesh.visible = active && camPos.y - groundY <= 45.0

    if (!active) return

    rainMat.uniforms.uTime.value = timeSec
    rainMat.uniforms.uCamPos.value.copy(camPos)
    rainMat.uniforms.uGroundY.value = groundY
    rainMat.uniforms.uIntensity.value = intensity
    rainMat.uniforms.uSunDir.value.copy(sunDir)

    splashMat.uniforms.uTime.value = timeSec
    splashMat.uniforms.uCamPos.value.copy(camPos)
    splashMat.uniforms.uGroundY.value = groundY
    splashMat.uniforms.uIntensity.value = intensity * aerialFade
  }

  const setRenderStyle = (style: 'hd' | 'ps1') => {
    const isPs1 = style === 'ps1'
    rainMat.uniforms.uPs1Mode.value = isPs1 ? 1.0 : 0.0
    rainMat.uniforms.uDropWidth.value = isPs1 ? 0.056 : 0.032
    splashMat.uniforms.uPs1Mode.value = isPs1 ? 1.0 : 0.0
  }

  const dispose = () => {
    rainGeo.dispose()
    rainMat.dispose()
    splashGeo.dispose()
    splashMat.dispose()
  }

  return { group, update, setRenderStyle, dispose }
}

import * as THREE from 'three'
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js'
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js'
import { UnrealBloomPass } from 'three/examples/jsm/postprocessing/UnrealBloomPass.js'
import { ShaderPass } from 'three/examples/jsm/postprocessing/ShaderPass.js'
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js'
import type { TimeOfDay, WeatherMode } from './types'

/**
 * Optical finishing pass for HD mode:
 * 1. Linear HDR RenderPass (tone mapping deferred to OutputPass -> zero double tone mapping)
 * 2. Restrained half-res UnrealBloomPass limited to bright highlights
 * 3. Custom localized warm photochemical Halation + subtle Golden Hour sunbeams / halo / lens flare
 * 4. OutputPass (applies renderer.toneMapping + exposure + sRGB output once)
 */
const HALATION_FLARE_SHADER = {
  uniforms: {
    tDiffuse: { value: null as THREE.Texture | null },
    uResolution: { value: new THREE.Vector2(1280, 720) },
    uThreshold: { value: 1.02 },
    uStrength: { value: 0.17 },
    uTint: { value: new THREE.Color('#ff7834') },
    uSunScreen: { value: new THREE.Vector2(0.5, 0.72) },
    uSunVis: { value: 0.0 },
    uFlareColor: { value: new THREE.Color('#ffcf86') },
    uSunshowerBoost: { value: 0.0 },
    uTime: { value: 0.0 }
  },
  vertexShader: /* glsl */ `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
    }
  `,
  fragmentShader: /* glsl */ `
    uniform sampler2D tDiffuse;
    uniform vec2 uResolution;
    uniform float uThreshold;
    uniform float uStrength;
    uniform vec3 uTint;
    uniform vec2 uSunScreen;
    uniform float uSunVis;
    uniform vec3 uFlareColor;
    uniform float uSunshowerBoost;
    uniform float uTime;
    varying vec2 vUv;

    float brightMask(vec3 c) {
      float lum = dot(c, vec3(0.2126, 0.7152, 0.0722));
      return smoothstep(uThreshold, uThreshold + 0.45, lum);
    }

    vec3 ghostRing(vec2 uv, vec2 pos, float r, float w, float aspect) {
      vec2 d = uv - pos;
      d.x *= aspect;
      float len = length(d);
      float disc = smoothstep(r, r * 0.18, len);
      float rim = exp(-pow((len - r * 0.78) / max(w, 0.001), 2.0));
      return vec3(disc * 0.35 + rim * 0.65);
    }

    void main() {
      vec4 base = texture2D(tDiffuse, vUv);
      vec3 col = base.rgb;

      // 1. Subtle localized photochemical Halation around bright highlights (8 staggered taps)
      if (uStrength > 0.001) {
        vec2 texel = 1.0 / max(uResolution, vec2(1.0));
        vec3 halo = vec3(0.0);
        float wSum = 0.0;
        for (int i = 0; i < 8; i++) {
          float ang = float(i) * 0.78539816339;
          vec2 dir = vec2(cos(ang), sin(ang));
          float r = (mod(float(i), 2.0) < 0.5) ? 2.8 : 6.2;
          float w = (mod(float(i), 2.0) < 0.5) ? 1.0 : 0.65;
          vec3 s = texture2D(tDiffuse, vUv + dir * texel * r).rgb;
          halo += s * brightMask(s) * w;
          wSum += w;
        }
        halo /= max(wSum, 0.001);
        col += min(halo, vec3(2.4)) * uTint * uStrength;
      }

      // 2. Golden Hour solar corona, crepuscular light rays & subtle cinematic lens flare
      if (uSunVis > 0.005) {
        float aspect = uResolution.x / max(uResolution.y, 1.0);
        vec2 ds = vUv - uSunScreen;
        vec2 dsa = vec2(ds.x * aspect, ds.y);
        float dist = length(dsa);
        float ang = atan(dsa.y, dsa.x);

        // Tighter solar veil & corona so brooding storm clouds stay rich & textured behind golden rays
        float veil = exp(-dist * 3.4) * (0.07 + 0.03 * uSunshowerBoost);
        float corona = exp(-dist * 12.0) * (0.24 + 0.04 * uSunshowerBoost);

        // Soft drifting sunbeams / crepuscular rays fanning outward from the sun
        float rayA = pow(max(sin(ang * 7.0 + uTime * 0.06), 0.0), 4.0);
        float rayB = pow(max(sin(ang * 13.0 - 0.8 - uTime * 0.04), 0.0), 6.0);
        float rayC = pow(max(cos(ang * 5.0 + 1.1), 0.0), 3.0);
        float rays = (rayA * 0.45 + rayB * 0.35 + rayC * 0.40) * exp(-dist * 2.15) * (0.14 + 0.14 * uSunshowerBoost);

        // Subtle horizontal anamorphic warm streak right across the sun
        float streak = exp(-abs(ds.y) * 58.0) * exp(-abs(ds.x) * 2.8) * 0.16;

        // Subtle radial lens ghosts along the optical axis (sun -> center -> opposite)
        vec2 axis = vec2(0.5) - uSunScreen;
        vec3 g1 = ghostRing(vUv, uSunScreen + axis * 0.48, 0.055, 0.012, aspect) * vec3(1.0, 0.78, 0.48) * 0.08;
        vec3 g2 = ghostRing(vUv, uSunScreen + axis * 0.92, 0.090, 0.018, aspect) * vec3(0.68, 0.88, 0.96) * 0.05;
        vec3 g3 = ghostRing(vUv, uSunScreen + axis * 1.42, 0.042, 0.009, aspect) * vec3(1.0, 0.62, 0.38) * 0.075;
        vec3 g4 = ghostRing(vUv, uSunScreen + axis * 1.78, 0.125, 0.024, aspect) * vec3(1.0, 0.82, 0.56) * 0.04;

        // Delicate radial sun shafts sampled ONLY from true bright sky openings (never wet asphalt)
        vec3 shafts = vec3(0.0);
        vec2 stepUv = (uSunScreen - vUv) * (0.42 / 10.0);
        vec2 suv = vUv;
        float decay = 1.0;
        for (int s = 0; s < 10; s++) {
          suv += stepUv;
          vec3 samp = texture2D(tDiffuse, clamp(suv, 0.0, 1.0)).rgb;
          float lum = dot(samp, vec3(0.2126, 0.7152, 0.0722));
          float mask = smoothstep(1.08, 1.85, lum);
          shafts += samp * mask * decay;
          decay *= 0.88;
        }
        shafts *= ((0.020 + 0.022 * uSunshowerBoost) * exp(-dist * 1.55));

        vec3 coolHalo = vec3(0.32, 0.48, 0.74) * exp(-dist * 1.8) * (1.0 - exp(-dist * 5.0)) * 0.04 * uSunshowerBoost;
        vec3 flare = uFlareColor * (veil + corona + rays + streak) + coolHalo + g1 + g2 + g3 + g4 + shafts * vec3(1.08, 0.94, 0.76);
        col += flare * uSunVis;
      }

      gl_FragColor = vec4(col, base.a);
    }
  `
}

export interface CinematicPostFX {
  render: () => void
  setSize: (width: number, height: number, pixelRatio: number) => void
  setMood: (mode: TimeOfDay) => void
  setWeather: (mode: WeatherMode) => void
  setSun: (screenX: number, screenY: number, visibility: number, timeSec: number) => void
  setEnabled: (enabled: boolean) => void
  isEnabled: () => boolean
  willUseComposer: () => boolean
  dispose: () => void
}

export function createCinematicPostFX(
  renderer: THREE.WebGLRenderer,
  scene: THREE.Scene,
  camera: THREE.Camera
): CinematicPostFX {
  const size = new THREE.Vector2()
  renderer.getSize(size)
  const dpr = renderer.getPixelRatio()
  const rw = Math.max(2, Math.floor(size.x * dpr))
  const rh = Math.max(2, Math.floor(size.y * dpr))

  const rt = new THREE.WebGLRenderTarget(rw, rh, {
    type: renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType,
    minFilter: THREE.LinearFilter,
    magFilter: THREE.LinearFilter,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0
  })

  const composer = new EffectComposer(renderer, rt)
  composer.setPixelRatio(dpr)
  composer.setSize(size.x, size.y)

  const renderPass = new RenderPass(scene, camera)
  const bloomPass = new UnrealBloomPass(
    new THREE.Vector2(Math.max(2, Math.floor(size.x * 0.33)), Math.max(2, Math.floor(size.y * 0.33))),
    0.15,
    0.42,
    1.05
  )
  const halationPass = new ShaderPass(HALATION_FLARE_SHADER)
  halationPass.uniforms.uResolution.value.set(rw, rh)
  const outputPass = new OutputPass()

  composer.addPass(renderPass)
  composer.addPass(bloomPass)
  composer.addPass(halationPass)
  composer.addPass(outputPass)

  let enabled = true
  let moodFlareScale = 0.0
  let currentMood: TimeOfDay = 'day'
  let currentWeather: WeatherMode = 'clear'

  const applyBloomBalance = () => {
    const ss = currentWeather === 'sunshower'
    halationPass.uniforms.uSunshowerBoost.value = ss ? 1.0 : 0.0
    if (currentMood === 'day') {
      // Bypass EffectComposer completely in clear daytime (zero bloom/halation/shafts needed)
      bloomPass.strength = ss ? 0.10 : 0.0
      bloomPass.radius = ss ? 0.36 : 0.30
      bloomPass.threshold = ss ? 1.18 : 1.28
      halationPass.uniforms.uStrength.value = ss ? 0.09 : 0.0
      halationPass.uniforms.uThreshold.value = ss ? 1.14 : 1.22
      halationPass.uniforms.uTint.value.set(ss ? '#ffcf8f' : '#ffaa66')
      halationPass.uniforms.uFlareColor.value.set('#fff1cc')
      moodFlareScale = ss ? 0.62 : 0.0
    } else if (currentMood === 'golden') {
      // High threshold ensures bloom & halation touch sun disc / lamps, NEVER wet asphalt glare
      bloomPass.strength = ss ? 0.10 : 0.11
      bloomPass.radius = ss ? 0.34 : 0.36
      bloomPass.threshold = ss ? 1.46 : 1.40
      halationPass.uniforms.uStrength.value = ss ? 0.11 : 0.12
      halationPass.uniforms.uThreshold.value = ss ? 1.40 : 1.34
      halationPass.uniforms.uTint.value.set('#ff6e28')
      halationPass.uniforms.uFlareColor.value.set(ss ? '#ffc970' : '#ffbf63')
      moodFlareScale = ss ? 0.92 : 0.85
    } else if (currentMood === 'sunset') {
      bloomPass.strength = ss ? 0.15 : 0.13
      bloomPass.radius = 0.38
      bloomPass.threshold = 1.05
      halationPass.uniforms.uStrength.value = 0.14
      halationPass.uniforms.uThreshold.value = 1.00
      halationPass.uniforms.uTint.value.set('#ff6336')
      halationPass.uniforms.uFlareColor.value.set('#ff9b59')
      moodFlareScale = 0.0
    } else {
      bloomPass.strength = ss ? 0.22 : 0.20
      bloomPass.radius = 0.44
      bloomPass.threshold = 0.88
      halationPass.uniforms.uStrength.value = 0.16
      halationPass.uniforms.uThreshold.value = 0.82
      halationPass.uniforms.uTint.value.set('#ff7e3d')
      moodFlareScale = 0.0
    }
  }

  const setMood = (mode: TimeOfDay) => {
    currentMood = mode
    applyBloomBalance()
  }

  const setWeather = (mode: WeatherMode) => {
    currentWeather = mode
    applyBloomBalance()
  }

  const setSun = (screenX: number, screenY: number, visibility: number, timeSec: number) => {
    halationPass.uniforms.uSunScreen.value.set(screenX, screenY)
    halationPass.uniforms.uSunVis.value = Math.max(0, Math.min(1, visibility)) * moodFlareScale
    halationPass.uniforms.uTime.value = timeSec
  }

  const setSize = (width: number, height: number, pixelRatio: number) => {
    composer.setPixelRatio(pixelRatio)
    composer.setSize(width, height)
    bloomPass.resolution.set(Math.max(2, Math.floor(width * 0.33)), Math.max(2, Math.floor(height * 0.33)))
    halationPass.uniforms.uResolution.value.set(
      Math.max(2, Math.floor(width * pixelRatio)),
      Math.max(2, Math.floor(height * pixelRatio))
    )
  }

  const willUseComposer = (): boolean => {
    if (!enabled) return false
    const hasBloom = bloomPass.strength > 0.001
    const hasHalation = halationPass.uniforms.uStrength.value > 0.001
    const hasSun = halationPass.uniforms.uSunVis.value > 0.005
    return hasBloom || hasHalation || hasSun
  }

  return {
    render: () => {
      if (willUseComposer()) composer.render()
      else {
        renderer.setRenderTarget(null)
        renderer.render(scene, camera)
      }
    },
    setSize,
    setMood,
    setWeather,
    setSun,
    setEnabled: (v: boolean) => { enabled = v },
    isEnabled: () => enabled,
    willUseComposer,
    dispose: () => {
      rt.dispose()
      bloomPass.dispose()
      composer.dispose()
    }
  }
}

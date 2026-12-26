import * as THREE from 'three'
import './style.css'
import type { CameraMode, CentroMonumentosData, CityData, DenueData, PlayerVehicle, QrobusStopsData, SurfaceMode, TeleportSpot, TimeOfDay, UrbanLabPilotData, VehicleId, WeatherMode } from './types'
import { createAnimoTruck } from './truck'
import { createNissanMarch } from './march'
import { createPlayableQroBus } from './qrobus'
import { buildCity, type AerialCityOptions } from './city'
import { createLivingWorld } from './living'
import { buildDenueStorefronts, type DenueWorld } from './denueStorefronts'
import { buildQrobusStops, type QrobusStopsWorld } from './qrobusStops'
import { buildStreetLife } from './streetLife'
import {
  buildUniversidadSlice,
  type UniversidadSliceData,
  type UniversidadSliceWorld
} from './universidadSlice'
import { createTerrainSampler, type BuildingHeightsData, type DemData } from './terrain'
import { AnimoAudio } from './audio'
import { CityMinimap } from './minimap'
import { createBQElevationTracker, bqUnderBridge, bqUnloc } from './arcosCrossing'
import { createAddressSearchEngine, normalizeQuery, type AddressResult, type AddressResultKind } from './addressSearch'
import { createCinematicPostFX } from './cinematicPost'
import { createWeatherSystem, type WeatherSystem } from './weather'
import {
  applyPs1VertexSnap,
  PS1_POST_FRAGMENT_SHADER,
  PS1_POST_VERTEX_SHADER,
  ps1SnapUniforms
} from './ps1Polish'
import {
  loadPbrMaterialLibrary,
  setDualTextureMaxAnisotropy,
  setDualTexturesStyle
} from './pbrTextures'

const SHOUT_PHRASES = [
  '¡ÁNIMO!',
  '¡ECUÁNIMO!',
  '¡ÁNIMO, QUERÉTARO!',
  '¡PURA BUENA VIBRA!',
  '¡CON TODO EL ÁNIMO!',
  '¡ÁNIMO, MI GENTE!'
]

function headingToCompass(yaw: number): string {
  // Forward is (-sin(yaw), -cos(yaw)): 0 = N, -PI/2 = E, PI = S, PI/2 = W
  const deg = (((-yaw * 180) / Math.PI) % 360 + 360) % 360
  const dirs = ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO']
  return dirs[Math.round(deg / 45) % 8]
}

async function init() {
  const loaderEl = document.getElementById('loader')!
  const loaderFill = document.getElementById('loader-fill')!
  const loaderStatus = document.getElementById('loader-status')!
  const canvas = document.getElementById('scene') as HTMLCanvasElement
  const shoutLayer = document.getElementById('shout-layer')!
  const locationLabel = document.getElementById('location-label')!
  const speedReadout = document.getElementById('speed-readout')!
  const headingReadout = document.getElementById('heading-readout')!
  const minimapCanvas = document.getElementById('minimap') as HTMLCanvasElement
  const boundaryToast = document.getElementById('boundary-toast')!
  const menuBtn = document.getElementById('btn-menu')!
  const hudMenu = document.getElementById('hud-menu')!
  const hudBackdrop = document.getElementById('hud-backdrop')!
  const hudSubmenu = document.getElementById('hud-submenu')!
  const hudBigmap = document.getElementById('hud-bigmap')!
  const bigmapCanvas = document.getElementById('bigmap-canvas') as HTMLCanvasElement
  const bigmapCloseBtn = document.getElementById('bigmap-close')!
  const bigMapZoomInBtn = document.getElementById('bigmap-zoom-in') as HTMLButtonElement
  const bigMapZoomOutBtn = document.getElementById('bigmap-zoom-out') as HTMLButtonElement
  const bigMapZoomLabel = document.getElementById('bigmap-zoom-label')!
  const bigMapCarBtn = document.getElementById('bigmap-car') as HTMLButtonElement
  const bigMapWorldBtn = document.getElementById('bigmap-world') as HTMLButtonElement
  const menuValueVehicle = document.getElementById('menu-value-vehicle')!
  const menuValueTime = document.getElementById('menu-value-time')!
  const menuValueCamera = document.getElementById('menu-value-camera')!
  const menuValueRender = document.getElementById('menu-value-render')!
  const menuValueSpots = document.getElementById('menu-value-spots')!
  const menuValueAudio = document.getElementById('menu-value-audio')!
  const controlsCloseBtn = document.getElementById('btn-close-controls')!
  const onscreenControlsToggle = document.getElementById('toggle-onscreen-controls') as HTMLInputElement
  const ps1DitherToggle = document.getElementById('toggle-ps1-dither') as HTMLInputElement
  const ps1QuantizeToggle = document.getElementById('toggle-ps1-quantize') as HTMLInputElement
  const ps1SnapToggle = document.getElementById('toggle-ps1-snap') as HTMLInputElement
  const postFxToggle = document.getElementById('toggle-postfx') as HTMLInputElement
  const orbitZoom = document.getElementById('orbit-zoom')!
  const zoomInBtn = document.getElementById('btn-zoom-in') as HTMLButtonElement
  const zoomOutBtn = document.getElementById('btn-zoom-out') as HTMLButtonElement

  loaderFill.style.width = '30%'
  loaderStatus.textContent = 'Descargando trazo real de Querétaro...'

  const [resp, denueResp, qrobusStopsResp, monumentosResp, demResp, heightsResp, roofsResp, canopyResp, urbanlabZeneaResp, urbanlabMiradorResp, urbanlabCentroResp, urbanlabPonienteResp, urbanlabSurResp, urbanlabAlamedaResp, urbanlabNororienteResp, urbanlabEzequielResp, universidadSliceResp, groundTex, pbrLib] = await Promise.all([
    fetch('./data/queretaro.json'),
    fetch('./data/denue_queretaro.json').catch(() => null),
    fetch('./data/qrobus_stops.json').catch(() => null),
    fetch('./data/monumentos_centro.json').catch(() => null),
    fetch('./data/queretaro_dem.json').catch(() => null),
    fetch('./data/queretaro_heights.json').catch(() => null),
    fetch('./data/queretaro_roof_colors.json').catch(() => null),
    fetch('./data/queretaro_canopy_trees.json').catch(() => null),
    fetch('./data/urbanlab_zenea.json').catch(() => null),
    fetch('./data/urbanlab_mirador_v2.json').catch(() => null),
    fetch('./data/urbanlab_centro_oriente.json').catch(() => null),
    fetch('./data/urbanlab_centro_poniente.json').catch(() => null),
    fetch('./data/urbanlab_centro_sur.json').catch(() => null),
    fetch('./data/urbanlab_alameda_sur.json').catch(() => null),
    fetch('./data/urbanlab_nororiente.json').catch(() => null),
    fetch('./data/urbanlab_ezequiel_poniente.json').catch(() => null),
    fetch('./data/universidad_slice.json').catch(() => null),
    new THREE.TextureLoader().loadAsync('./data/queretaro_aerial.jpg').catch(() => undefined),
    loadPbrMaterialLibrary().catch(() => null)
  ])
  if (!resp.ok) {
    loaderStatus.textContent = 'Error cargando datos de Querétaro.'
    return
  }
  const cityData = (await resp.json()) as CityData
  const denueData = denueResp && denueResp.ok ? ((await denueResp.json()) as DenueData) : null
  const qrobusStopsData =
    qrobusStopsResp && qrobusStopsResp.ok ? ((await qrobusStopsResp.json()) as QrobusStopsData) : null
  const monumentosData =
    monumentosResp && monumentosResp.ok ? ((await monumentosResp.json()) as CentroMonumentosData) : null
  const demData = demResp && demResp.ok ? ((await demResp.json()) as DemData) : null
  const heightsData = heightsResp && heightsResp.ok ? ((await heightsResp.json()) as BuildingHeightsData) : null
  const roofsData = roofsResp && roofsResp.ok ? ((await roofsResp.json()) as { colors?: string[] }) : null
  const canopyData = canopyResp && canopyResp.ok ? ((await canopyResp.json()) as { trees?: [number, number][] }) : null
  const urbanlabZeneaData =
    urbanlabZeneaResp && urbanlabZeneaResp.ok ? ((await urbanlabZeneaResp.json()) as UrbanLabPilotData) : null
  const urbanlabMiradorData =
    urbanlabMiradorResp && urbanlabMiradorResp.ok ? ((await urbanlabMiradorResp.json()) as UrbanLabPilotData) : null
  const urbanlabCentroData =
    urbanlabCentroResp && urbanlabCentroResp.ok ? ((await urbanlabCentroResp.json()) as UrbanLabPilotData) : null
  const urbanlabPonienteData =
    urbanlabPonienteResp && urbanlabPonienteResp.ok ? ((await urbanlabPonienteResp.json()) as UrbanLabPilotData) : null
  const urbanlabSurData =
    urbanlabSurResp && urbanlabSurResp.ok ? ((await urbanlabSurResp.json()) as UrbanLabPilotData) : null
  const urbanlabAlamedaData =
    urbanlabAlamedaResp && urbanlabAlamedaResp.ok ? ((await urbanlabAlamedaResp.json()) as UrbanLabPilotData) : null
  const urbanlabNororienteData =
    urbanlabNororienteResp && urbanlabNororienteResp.ok ? ((await urbanlabNororienteResp.json()) as UrbanLabPilotData) : null
  const urbanlabEzequielData =
    urbanlabEzequielResp && urbanlabEzequielResp.ok ? ((await urbanlabEzequielResp.json()) as UrbanLabPilotData) : null
  const universidadSliceData =
    universidadSliceResp && universidadSliceResp.ok ? ((await universidadSliceResp.json()) as UniversidadSliceData) : null
  const urbanlabPilotsList = [urbanlabMiradorData, urbanlabCentroData, urbanlabPonienteData, urbanlabSurData, urbanlabAlamedaData, urbanlabNororienteData, urbanlabEzequielData].filter((p): p is UrbanLabPilotData => p !== null)
  const aerialOpts: AerialCityOptions = {
    groundTex,
    roofColors: roofsData?.colors,
    canopyTrees: canopyData?.trees,
    urbanlabZenea: urbanlabZeneaData ?? undefined,
    urbanlabPilots: urbanlabPilotsList,
    universidadSlice: universidadSliceData ?? undefined
  }

  const terrain = createTerrainSampler(demData)
  terrain.applyToCityData(cityData, heightsData)

  loaderFill.style.width = '68%'
  loaderStatus.textContent = 'Levantando 6,712 edificios y 74 arcos de cantera rosa...'

  // --- THREE.JS RENDERER & SCENE ---
  type RenderStyle = 'ps1' | 'hd'
  const PS1_TARGET_HEIGHT = 360 // Crisp retro 640x360 at 16:9

  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    powerPreference: 'high-performance'
  })
  type HdResMode = 'auto' | 'high' | 'retina'
  let hdResMode: HdResMode = 'auto'
  let forcedPixelRatio: number | null = null
  const computeTargetPixelRatio = (): number => {
    if (forcedPixelRatio !== null) return THREE.MathUtils.clamp(forcedPixelRatio, 0.5, 2.5)
    const cap = hdResMode === 'auto' ? 1.0 : hdResMode === 'retina' ? 2.0 : 1.5
    return Math.min(window.devicePixelRatio || 1, cap)
  }
  renderer.setPixelRatio(computeTargetPixelRatio())
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.shadowMap.autoUpdate = false
  renderer.shadowMap.needsUpdate = true
  renderer.info.autoReset = false
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08
  setDualTextureMaxAnisotropy(renderer.capabilities.getMaxAnisotropy())
  if (pbrLib) pbrLib.maxAnisotropy = renderer.capabilities.getMaxAnisotropy()

  // Low-res PS1 offscreen render target (no antialiasing, NearestFilter upscale)
  // while keeping the HTML/CSS HUD completely sharp on top.
  const computePs1Size = () => {
    const aspect = Math.max(0.4, window.innerWidth / Math.max(1, window.innerHeight))
    return {
      width: Math.max(160, Math.round(PS1_TARGET_HEIGHT * aspect)),
      height: PS1_TARGET_HEIGHT
    }
  }
  const initialPs1Size = computePs1Size()
  const ps1Target = new THREE.WebGLRenderTarget(initialPs1Size.width, initialPs1Size.height, {
    minFilter: THREE.NearestFilter,
    magFilter: THREE.NearestFilter,
    generateMipmaps: false,
    depthBuffer: true,
    stencilBuffer: false,
    samples: 0,
    type: renderer.capabilities.isWebGL2 ? THREE.HalfFloatType : THREE.UnsignedByteType
  })
  const ps1PostCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1)
  const ps1PostScene = new THREE.Scene()
  const ps1PostMat = new THREE.ShaderMaterial({
    uniforms: {
      tDiffuse: { value: ps1Target.texture },
      uPs1Res: { value: new THREE.Vector2(initialPs1Size.width, initialPs1Size.height) },
      uDitherEnabled: { value: 1.0 },
      uQuantizeEnabled: { value: 1.0 }
    },
    vertexShader: PS1_POST_VERTEX_SHADER,
    fragmentShader: PS1_POST_FRAGMENT_SHADER,
    depthTest: false,
    depthWrite: false
  })
  ps1PostScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), ps1PostMat))

  let renderStyle: RenderStyle = 'hd'
  let ps1SnapWanted = true
  let weatherSystem: WeatherSystem | null = null
  let shadowDirty = true
  let shadowFrameCounter = 0
  let lastShadowX = NaN
  let lastShadowZ = NaN
  let lastShadowUpdated = false
  const lastFrameStats = { calls: 0, triangles: 0, postFxActive: false }
  const markShadowDirty = () => {
    shadowDirty = true
  }
  const syncPs1Snap = () => {
    ps1SnapUniforms.uPs1SnapEnabled.value = renderStyle === 'ps1' && ps1SnapWanted ? 1.0 : 0.0
  }
  const applyRenderStyle = (style: RenderStyle) => {
    renderStyle = style
    canvas.classList.toggle('ps1-mode', style === 'ps1')
    menuValueRender.textContent = style.toUpperCase()
    document.querySelectorAll<HTMLButtonElement>('[data-render]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.render === style)
    })
    setDualTexturesStyle(style)
    weatherSystem?.setRenderStyle(style)
    syncPs1Snap()
    markShadowDirty()
  }
  applyRenderStyle('hd')

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#b6d6ec')
  scene.fog = new THREE.FogExp2('#d8d2c7', 0.00072)

  // Lightweight dynamic IBL baked via PMREMGenerator from a mini sky-hemisphere dome
  // (zero HDRI download; re-baked only when lighting mode switches day/sunset/night).
  const pmremGenerator = new THREE.PMREMGenerator(renderer)
  const iblScene = new THREE.Scene()
  const iblSkyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#1c5eb8') },
      midColor: { value: new THREE.Color('#6aa6df') },
      horizonColor: { value: new THREE.Color('#dce9f5') },
      groundColor: { value: new THREE.Color('#5a4e42') },
      sunDir: { value: new THREE.Vector3(0.55, 0.65, 0.52).normalize() },
      sunColor: { value: new THREE.Color('#fff2d6') },
      sunIntensity: { value: 2.0 }
    },
    vertexShader: `
      varying vec3 vDir;
      void main() {
        vDir = normalize(position);
        gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 horizonColor;
      uniform vec3 groundColor;
      uniform vec3 sunDir;
      uniform vec3 sunColor;
      uniform float sunIntensity;
      varying vec3 vDir;
      void main() {
        vec3 d = normalize(vDir);
        vec3 col;
        if (d.y >= 0.0) {
          vec3 low = mix(horizonColor, midColor, smoothstep(0.0, 0.35, d.y));
          col = mix(low, topColor, smoothstep(0.28, 0.9, d.y));
        } else {
          col = mix(horizonColor * 0.55, groundColor, smoothstep(0.0, -0.45, d.y));
        }
        float sd = max(dot(d, normalize(sunDir)), 0.0);
        col += sunColor * pow(sd, 64.0) * sunIntensity;
        col += sunColor * pow(sd, 8.0) * sunIntensity * 0.14;
        gl_FragColor = vec4(col, 1.0);
      }
    `
  })
  iblScene.add(new THREE.Mesh(new THREE.SphereGeometry(20, 24, 16), iblSkyMat))
  let envRT: THREE.WebGLRenderTarget | null = null
  const bakeEnvironmentIBL = (mode: TimeOfDay, weather: WeatherMode = 'clear') => {
    const storm = weather === 'sunshower'
    if (mode === 'day') {
      iblSkyMat.uniforms.topColor.value.set(storm ? '#244b85' : '#2b6cb8')
      iblSkyMat.uniforms.midColor.value.set(storm ? '#617a96' : '#73ade0')
      iblSkyMat.uniforms.horizonColor.value.set(storm ? '#b2becb' : '#d9e6f0')
      iblSkyMat.uniforms.groundColor.value.set(storm ? '#4a4640' : '#4f4438')
      iblSkyMat.uniforms.sunDir.value.set(110, 128, 125).normalize()
      iblSkyMat.uniforms.sunColor.value.set(storm ? '#ffe4b8' : '#fff1d4')
      iblSkyMat.uniforms.sunIntensity.value = storm ? 1.85 : 1.9
      scene.environmentIntensity = storm ? 0.68 : 0.55
    } else if (mode === 'golden') {
      // Radiant warm Golden Hour (higher ~23° ENE sun, clearer sky + richer honey-gold horizon)
      iblSkyMat.uniforms.topColor.value.set(storm ? '#294982' : '#3560a3')
      iblSkyMat.uniforms.midColor.value.set(storm ? '#6e8199' : '#a4b2c8')
      iblSkyMat.uniforms.horizonColor.value.set(storm ? '#e6ad6f' : '#ffae52')
      iblSkyMat.uniforms.groundColor.value.set(storm ? '#685645' : '#96714d')
      iblSkyMat.uniforms.sunDir.value.set(162, 82, -74).normalize()
      iblSkyMat.uniforms.sunColor.value.set('#ffc161')
      iblSkyMat.uniforms.sunIntensity.value = storm ? 2.10 : 1.90
      scene.environmentIntensity = storm ? 0.92 : 0.88
    } else if (mode === 'sunset') {
      iblSkyMat.uniforms.topColor.value.set(storm ? '#1d1c42' : '#261f52')
      iblSkyMat.uniforms.midColor.value.set(storm ? '#5d426a' : '#8c4976')
      iblSkyMat.uniforms.horizonColor.value.set(storm ? '#d9895f' : '#ff9957')
      iblSkyMat.uniforms.groundColor.value.set('#382422')
      iblSkyMat.uniforms.sunDir.value.set(-185, 28, 72).normalize()
      iblSkyMat.uniforms.sunColor.value.set('#ff9d52')
      iblSkyMat.uniforms.sunIntensity.value = 1.85
      scene.environmentIntensity = storm ? 0.54 : 0.45
    } else {
      iblSkyMat.uniforms.topColor.value.set(storm ? '#0a0d22' : '#0e0f26')
      iblSkyMat.uniforms.midColor.value.set(storm ? '#222346' : '#28204c')
      iblSkyMat.uniforms.horizonColor.value.set(storm ? '#423859' : '#593b5e')
      iblSkyMat.uniforms.groundColor.value.set('#201724')
      iblSkyMat.uniforms.sunDir.value.set(0.52, 0.38, -0.76).normalize()
      iblSkyMat.uniforms.sunColor.value.set(storm ? '#b6c5f5' : '#c9d1ff')
      iblSkyMat.uniforms.sunIntensity.value = storm ? 0.65 : 0.75
      scene.environmentIntensity = storm ? 0.46 : 0.38
    }
    const nextEnv = pmremGenerator.fromScene(iblScene, 0.04)
    scene.environment = nextEnv.texture
    if (envRT) envRT.dispose()
    envRT = nextEnv
  }

  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.35, 5600)
  const postFx = createCinematicPostFX(renderer, scene, camera)
  const applyResolution = () => {
    const pr = computeTargetPixelRatio()
    renderer.setPixelRatio(pr)
    renderer.setSize(window.innerWidth, window.innerHeight)
    const nextPs1 = computePs1Size()
    ps1Target.setSize(nextPs1.width, nextPs1.height)
    ps1PostMat.uniforms.uPs1Res.value.set(nextPs1.width, nextPs1.height)
    postFx.setSize(window.innerWidth, window.innerHeight, pr)
    markShadowDirty()
  }
  const applyHdResMode = (mode: HdResMode) => {
    hdResMode = mode
    forcedPixelRatio = null
    document.querySelectorAll<HTMLButtonElement>('[data-hdres]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.hdres === mode)
    })
    applyResolution()
  }

  // Lighting rig
  const hemiLight = new THREE.HemisphereLight('#e8f2ff', '#9c7c63', 0.95)
  scene.add(hemiLight)

  const sunLight = new THREE.DirectionalLight('#fff2d9', 2.2)
  sunLight.castShadow = true
  sunLight.shadow.mapSize.set(2048, 2048)
  sunLight.shadow.camera.near = 10
  sunLight.shadow.camera.far = 420
  const sBounds = 115
  sunLight.shadow.camera.left = -sBounds
  sunLight.shadow.camera.right = sBounds
  sunLight.shadow.camera.top = sBounds
  sunLight.shadow.camera.bottom = -sBounds
  sunLight.shadow.bias = -0.0005
  sunLight.shadow.radius = 2.4
  scene.add(sunLight)
  scene.add(sunLight.target)

  // Rich Querétaro sky dome: 3-band dusk/night gradient, drifting clouds, moon & stars
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#27204f') },
      midColor: { value: new THREE.Color('#8e487a') },
      bottomColor: { value: new THREE.Color('#ff934f') },
      cloudColor: { value: new THREE.Color('#ffc495') },
      cloudShade: { value: new THREE.Color('#5c3560') },
      cloudOpacity: { value: 0.62 },
      starOpacity: { value: 0.32 },
      moonDir: { value: new THREE.Vector3(0.56, 0.31, -0.77).normalize() },
      moonOpacity: { value: 0.85 },
      moonColor: { value: new THREE.Color('#fff2d4') },
      sunDir: { value: new THREE.Vector3(-0.88, 0.28, 0.38).normalize() },
      sunOpacity: { value: 0.0 },
      sunColor: { value: new THREE.Color('#ffe2ad') },
      uStorminess: { value: 0.0 },
      uStormBaseColor: { value: new THREE.Color('#3e4c62') },
      uStormRimColor: { value: new THREE.Color('#ffd185') },
      uTime: { value: 0.0 }
    },
    vertexShader: `
      varying vec3 vLocalDir;
      void main() {
        vLocalDir = normalize(position);
        vec4 wp = modelMatrix * vec4(position, 1.0);
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 midColor;
      uniform vec3 bottomColor;
      uniform vec3 cloudColor;
      uniform vec3 cloudShade;
      uniform float cloudOpacity;
      uniform float starOpacity;
      uniform vec3 moonDir;
      uniform float moonOpacity;
      uniform vec3 moonColor;
      uniform vec3 sunDir;
      uniform float sunOpacity;
      uniform vec3 sunColor;
      uniform float uStorminess;
      uniform vec3 uStormBaseColor;
      uniform vec3 uStormRimColor;
      uniform float uTime;
      varying vec3 vLocalDir;

      float hash(vec2 p) {
        return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
      }
      float noise(vec2 p) {
        vec2 i = floor(p);
        vec2 f = fract(p);
        vec2 u = f * f * (3.0 - 2.0 * f);
        return mix(
          mix(hash(i + vec2(0.0, 0.0)), hash(i + vec2(1.0, 0.0)), u.x),
          mix(hash(i + vec2(0.0, 1.0)), hash(i + vec2(1.0, 1.0)), u.x),
          u.y
        );
      }
      float fbm(vec2 p) {
        float v = 0.0;
        float a = 0.5;
        for (int i = 0; i < 4; i++) {
          v += a * noise(p);
          p = p * 2.04 + vec2(17.1, 31.7);
          a *= 0.5;
        }
        return v;
      }

      void main() {
        vec3 d = normalize(vLocalDir);
        float h = clamp(d.y, 0.0, 1.0);
        // 3-stop atmospheric sky gradient (horizon -> mauve/lilac midband -> zenith)
        vec3 lowToMid = mix(bottomColor, midColor, smoothstep(0.0, 0.30, h));
        vec3 sky = mix(lowToMid, topColor, smoothstep(0.22, 0.82, h));

        // Warm low horizon haze band (Shenmue / Boku no Natsuyasumi feel)
        float horizonGlow = pow(1.0 - clamp(d.y * 1.15, 0.0, 1.0), 4.2) * 0.22;
        sky += bottomColor * horizonGlow;

        // Soft stars twinkling faintly at dusk and bright at night
        if (starOpacity > 0.01 && d.y > 0.14) {
          vec2 suv = floor(d.xz / (d.y + 0.22) * 110.0);
          float st = hash(suv);
          if (st > 0.9945) {
            float twinkle = 0.72 + 0.28 * sin(uTime * 1.8 + st * 900.0);
            sky += vec3(0.96, 0.94, 1.0) * starOpacity * twinkle * smoothstep(0.14, 0.48, d.y);
          }
        }

        // Moon disc + gentle atmospheric halo
        if (moonOpacity > 0.01 && d.y > 0.05) {
          float md = dot(d, normalize(moonDir));
          float halo = pow(clamp(md, 0.0, 1.0), 42.0) * 0.28 * moonOpacity;
          float disc = smoothstep(0.9978, 0.9986, md) * moonOpacity;
          sky += moonColor * halo;
          sky = mix(sky, moonColor * 1.15, disc * 0.92);
        }

        // Elevated golden-hour sun disc + warm Mie scatter + sky crepuscular rays
        if (sunOpacity > 0.01 && d.y > -0.05) {
          vec3 sDir = normalize(sunDir);
          float sd = max(dot(d, sDir), 0.0);
          float broadGlow = pow(sd, 4.0) * 0.36 * sunOpacity;
          float innerGlow = pow(sd, 28.0) * 0.62 * sunOpacity;
          float sunDisc = smoothstep(0.9978, 0.9991, sd) * sunOpacity;
          // Soft sunbeams fanning outward from the sun in sky space
          vec3 upRef = vec3(0.0, 1.0, 0.0);
          vec3 sRight = normalize(cross(upRef, sDir));
          vec3 sUp = cross(sDir, sRight);
          float sAng = atan(dot(d, sUp), dot(d, sRight));
          float rayFan = pow(max(sin(sAng * 6.0 + uTime * 0.05), 0.0), 3.0) * 0.55
                       + pow(max(sin(sAng * 11.0 - 0.6), 0.0), 5.0) * 0.45;
          float rays = rayFan * pow(sd, 7.0) * 0.38 * sunOpacity;
          sky += sunColor * (broadGlow + innerGlow + rays);
          sky = mix(sky, vec3(1.85, 1.52, 1.02), sunDisc * 0.96);
        }

        // Volumetric-feel drifting cumulus clouds fading smoothly into the horizon mist
        if (d.y > 0.015) {
          vec2 uv = d.xz / (d.y + 0.16) * 1.45;
          uv += vec2(uTime * 0.0085, uTime * 0.0035);
          float n1 = fbm(uv);
          float n2 = fbm(uv * 2.15 - vec2(uTime * 0.004, 0.0));
          float cloudMask = smoothstep(0.46, 0.74, n1 * 0.70 + n2 * 0.36);
          float elevFade = smoothstep(0.02, 0.18, d.y);
          float shadeMix = smoothstep(0.40, 0.78, n2);
          vec3 cCol = mix(cloudShade, cloudColor, shadeMix);
          sky = mix(sky, cCol, cloudMask * elevFade * cloudOpacity * (1.0 - uStorminess * 0.72));
        }

        // Sunshower broken storm clouds (Chubasco con claros): domain-warped billowy cumulonimbus
        // banks framing a glowing opening near the sun, deep slate-blue undersides, warm golden rims,
        // distant rain curtain & sharp cloud-gap shafts — ZERO washed-out cream blanket.
        if (uStorminess > 0.01 && d.y > 0.005) {
          vec3 sDir = normalize(sunDir);
          float toSun = max(dot(d, sDir), 0.0);
          float elevFade = smoothstep(0.01, 0.085, d.y);

          // Distant soft vertical rain-curtain wisps beneath storm banks away from the sun opening
          float rainAz = atan(d.z, d.x);
          float rainCurtain = fbm(vec2(rainAz * 7.5 + uTime * 0.012, d.y * 1.4)) * 0.65
                            + fbm(vec2(rainAz * 19.0 - uTime * 0.008, d.y * 0.8)) * 0.35;
          float hBand = smoothstep(0.26, 0.04, d.y) * smoothstep(0.005, 0.04, d.y);
          float awaySun = 1.0 - smoothstep(0.55, 0.94, toSun);
          vec3 curtainCol = mix(uStormBaseColor * 0.88, uStormRimColor * 0.62, 0.18 + 0.35 * pow(toSun, 2.0));
          sky = mix(sky, curtainCol, smoothstep(0.32, 0.72, rainCurtain) * hBand * awaySun * 0.42 * uStorminess);

          // Project onto curved sky canopy so dramatic storm banks sit visibly across driving eye level
          vec2 baseUv = d.xz / (d.y + 0.19) * 0.95 + vec2(uTime * 0.012, uTime * 0.005);
          // Domain warp produces authentic churning cauliflower cumulonimbus silhouettes
          vec2 warp = vec2(
            fbm(baseUv * 1.15 + vec2(2.3, 7.1)),
            fbm(baseUv * 1.15 + vec2(8.4, 1.9))
          ) - 0.5;
          vec2 wUv = baseUv + warp * 0.62;

          float cCoarse = fbm(wUv);
          float cBillow = fbm(wUv * 2.55 - vec2(uTime * 0.006, 0.0) + warp * 0.35);
          float cFine = fbm(wUv * 5.2 + vec2(4.1, -2.7));
          float density = cCoarse * 0.58 + cBillow * 0.30 + cFine * 0.18;

          // Keep dramatic broken openings right around the sun while dark banks tower left & right
          float sunBreak = pow(toSun, 8.0) * 0.28 + pow(toSun, 2.5) * 0.08;
          // Lower-to-upper canopy bias ensures rich storm clouds fill the upper 60% of the driving view
          float canopyBoost = smoothstep(0.02, 0.22, d.y) * 0.11;
          float cloudVal = density + canopyBoost - sunBreak;
          float deckMask = smoothstep(0.45, 0.66, cloudVal);

          // Directional relief sampling toward the sun for sculpted dark-belly vs sunlit-crest contrast
          vec2 sunStep = normalize(sDir.xz + vec2(0.0001)) * 0.12;
          float dTowardSun = fbm(wUv + sunStep) * 0.62 + fbm((wUv + sunStep) * 2.55) * 0.38;
          float sunCatch = clamp((cloudVal - (dTowardSun + canopyBoost - sunBreak)) * 4.8 + 0.34, 0.0, 1.0);
          float heightLight = smoothstep(0.06, 0.34, d.y);

          // Deep dramatic blue-charcoal storm underside vs luminous warm sunlit tops
          vec3 bellyDark = uStormBaseColor * 0.50;
          vec3 bellyMid = uStormBaseColor * 0.96;
          vec3 sunlitCrest = mix(uStormRimColor * 0.92, vec3(1.0, 0.95, 0.86), 0.28);
          vec3 deckCol = mix(bellyDark, bellyMid, smoothstep(0.15, 0.65, sunCatch) * 0.72 + heightLight * 0.22);
          deckCol = mix(deckCol, sunlitCrest, smoothstep(0.56, 0.94, sunCatch) * (0.28 + 0.65 * pow(toSun, 1.8)));

          // Sharp warm silver/golden lining around broken cloud edges facing the sun
          float thinRim = smoothstep(0.02, 0.26, deckMask) * (1.0 - smoothstep(0.32, 0.78, deckMask));
          float backlit = pow(toSun, 2.2) * 1.15 + 0.22;
          deckCol += uStormRimColor * min(thinRim * backlit * 0.88, 1.05);

          // Dramatic crepuscular rays ONLY when the sun is active (never out of the moon at night!)
          if (sunOpacity > 0.01) {
            vec3 upRef = vec3(0.0, 1.0, 0.0);
            vec3 sr = normalize(cross(upRef, sDir));
            vec3 su = cross(sDir, sr);
            float sAng = atan(dot(d, su), dot(d, sr));
            float gapBeam = pow(max(sin(sAng * 9.0 + uTime * 0.04), 0.0), 4.0) * 0.55
                          + pow(max(cos(sAng * 15.0 - 1.2), 0.0), 6.0) * 0.45;
            float beamMask = (1.0 - deckMask * 0.82) * pow(toSun, 5.0) * smoothstep(0.45, 0.04, d.y);
            sky += uStormRimColor * gapBeam * beamMask * 0.42 * uStorminess * sunOpacity;
          }

          sky = mix(sky, deckCol, deckMask * elevFade * 0.94 * uStorminess);

          // Crisp dark secondary foreground scud wisps crossing bright openings for depth & parallax
          vec2 sUv2 = d.xz / (d.y + 0.14) * 1.85 + vec2(uTime * 0.020, uTime * 0.008) + vec2(9.2, 3.8);
          float sc2 = fbm(sUv2 + warp * 0.25);
          float wispMask = smoothstep(0.54, 0.79, sc2) * smoothstep(0.03, 0.16, d.y) * (1.0 - smoothstep(0.48, 0.82, d.y));
          vec3 wispCol = mix(uStormBaseColor * 0.58, uStormRimColor * 0.90, smoothstep(0.30, 0.85, pow(toSun, 2.0)));
          sky = mix(sky, wispCol, wispMask * 0.48 * uStorminess);
        }

        gl_FragColor = vec4(sky, 1.0);
        #include <tonemapping_fragment>
        #include <colorspace_fragment>
      }
    `
  })
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(2600, 28, 20), skyMat)
  scene.add(skyDome)

  // Build Querétaro 3D City + Living Urban World (Traffic, Pedestrians, Birds, Calzada de los Arcos Identity)
  const city = buildCity(cityData, terrain.sampleY, aerialOpts)
  scene.add(city.group)

  const living = createLivingWorld(cityData, terrain.sampleY)
  scene.add(living.group)

  // Real Querétaro businesses from INEGI DENUE (Etapa 4: PS1 signage, awnings & corner-store details)
  const denueWorld: DenueWorld | null = denueData ? buildDenueStorefronts(denueData, terrain.sampleY) : null
  if (denueWorld) scene.add(denueWorld.group)

  // Real QroBus stops from the official AMEQ GTFS feed (procedural sign stage 1)
  const qrobusStopsWorld: QrobusStopsWorld | null = qrobusStopsData
    ? buildQrobusStops(qrobusStopsData, terrain.sampleY)
    : null
  if (qrobusStopsWorld) scene.add(qrobusStopsWorld.group)

  // Calles con vida: CFE/Telmex utility poles & catenary cables, puestos callejeros, papel picado & strollers
  const streetLife = buildStreetLife(cityData, terrain.sampleY)
  scene.add(streetLife.group)

  // Etapa 8 Vertical Slice: Av. Universidad × Ezequiel Montes (HD-first PBR -> PS1 derived)
  const universidadWorld: UniversidadSliceWorld | null =
    universidadSliceData && pbrLib
      ? buildUniversidadSlice(universidadSliceData, terrain.sampleY, pbrLib)
      : null
  if (universidadWorld) scene.add(universidadWorld.group)

  // GPU Sunshower weather (rain streaks + ground splash ripples; 0 draw calls when clear)
  weatherSystem = createWeatherSystem()
  weatherSystem.setRenderStyle(renderStyle)
  scene.add(weatherSystem.group)

  // Selectable Player Vehicles: El Ánimo's Yellow Pickup + 2013 Nissan March (Gris Claro) + QroBus!
  const vehicles: Record<VehicleId, PlayerVehicle> = {
    animo: createAnimoTruck(),
    march: createNissanMarch(),
    qrobus: createPlayableQroBus()
  }
  vehicles.animo.root.rotation.order = 'YXZ'
  vehicles.march.root.rotation.order = 'YXZ'
  vehicles.qrobus.root.rotation.order = 'YXZ'
  scene.add(vehicles.animo.root)
  scene.add(vehicles.march.root)
  scene.add(vehicles.qrobus.root)
  vehicles.march.root.visible = false
  vehicles.qrobus.root.visible = false

  // Etapa 6: Gentle optional PS1 clip-space vertex snapping across city, DENUE signs, props & vehicles
  applyPs1VertexSnap(city.group)
  applyPs1VertexSnap(living.group)
  if (denueWorld) applyPs1VertexSnap(denueWorld.group)
  if (qrobusStopsWorld) applyPs1VertexSnap(qrobusStopsWorld.group)
  applyPs1VertexSnap(streetLife.group)
  if (universidadWorld) applyPs1VertexSnap(universidadWorld.group)
  applyPs1VertexSnap(vehicles.animo.root)
  applyPs1VertexSnap(vehicles.march.root)
  applyPs1VertexSnap(vehicles.qrobus.root)
  syncPs1Snap()

  let activeVehicleId: VehicleId = 'march'
  let activeVehicle: PlayerVehicle = vehicles.march

  const minimap = new CityMinimap(
    minimapCanvas,
    cityData,
    urbanlabZeneaData ? [urbanlabZeneaData, ...urbanlabPilotsList] : urbanlabPilotsList,
    universidadSliceData?.riverPtsExtended ?? [],
    universidadSliceData
      ? [
          universidadSliceData.northRoad,
          universidadSliceData.southRoad,
          ...universidadSliceData.bridges.filter((b) => b.kind === 'vehicular').map((b) => b.pts)
        ]
      : []
  )
  const audio = new AnimoAudio()

  // --- VERIFIED STREET TELEPORT SPOTS ---
  // Forward direction (dx, dz) maps to yaw = Math.atan2(-dx, -dz)
  const lm = cityData.landmarks
  const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz)
  const bqSpotPos = bqUnloc(-36, 6.6)
  const bqSpotLook = bqUnloc(8, 6.0)
  const bqSurPos = bqUnloc(14.2, 90)
  const bqSurLook = bqUnloc(0, 34)
  const SPOTS: Record<string, TeleportSpot> = {
    arcos: {
      id: 'arcos',
      label: 'Calzada de los Arcos · Acueducto',
      x: 974.5,
      z: -131.0,
      yaw: yawTo(66.0, -51.2) // Centered on Calzada de los Arcos beside sunlit 23m arches toward Bernardo Quintana
    },
    bq: {
      id: 'bq',
      label: 'Calzada de los Arcos · Puente sobre Blvd. Bernardo Quintana',
      x: bqSpotPos[0],
      z: bqSpotPos[1],
      yaw: yawTo(bqSpotLook[0] - bqSpotPos[0], bqSpotLook[1] - bqSpotPos[1]) // Driving east across the bridge toward Los Arcos
    },
    bqsur: {
      id: 'bqsur',
      label: 'Blvd. Bernardo Quintana · Deprimido y Explanada de los Arcos',
      x: bqSurPos[0],
      z: bqSurPos[1],
      yaw: yawTo(bqSurLook[0] - bqSurPos[0], bqSurLook[1] - bqSurPos[1]) // Northbound along the sunken lanes toward the fountain & bridge
    },
    tanque: {
      id: 'tanque',
      label: 'Glorieta de El Tanque · Av. Zaragoza',
      x: 235.3,
      z: 192.3,
      yaw: yawTo(30.4, -9.2)
    },
    mirador: {
      id: 'mirador',
      label: 'Mirador de los Arcos · Loma de Sangremal',
      x: 499.3,
      z: -1.1,
      yaw: yawTo(120, -45)
    },
    cruz: {
      id: 'cruz',
      label: 'Templo de la Cruz · Plaza Fundadores',
      x: 92.1,
      z: 26.8,
      yaw: yawTo(-64.7, 16.7)
    },
    armas: {
      id: 'armas',
      label: 'Plaza de Armas · Centro Histórico',
      x: -461.1,
      z: -13.1,
      yaw: yawTo(-25, 10)
    },
    zenea: {
      id: 'zenea',
      label: 'Jardín Zenea · Templo de San Francisco',
      x: -771.8,
      z: 4.9,
      yaw: yawTo(20.8, 48.7)
    },
    alameda: {
      id: 'alameda',
      label: 'Alameda Hidalgo · Av. Constituyentes',
      x: -292.1,
      z: 729.6,
      yaw: yawTo(95.7, -38.0) // Centered on Av. Constituyentes asphalt lane right beside Alameda's grand stone portal & rejas
    },
    mercado: {
      id: 'mercado',
      label: 'Mercado de la Cruz · Barrio de la Cruz',
      x: -61.1,
      z: -620.0,
      yaw: yawTo(-71.0, 7.2)
    },
    universidad: {
      id: 'universidad',
      label: 'Av. Universidad · Río Querétaro',
      x: -1482.0,
      z: -445.22,
      yaw: -1.0111 // South carriageway looking ENE across green cycleway, yellow planter, willows, river & Melchor Ocampo bridge
    },
    'univ-corregidora': {
      id: 'univ-corregidora',
      label: 'Av. Universidad · Glorieta Corregidora',
      x: -962.0,
      z: -577.25,
      yaw: -1.0552 // Oval roundabout bridge, dual green cycleways & sunken river
    },
    'univ-enamorados': {
      id: 'univ-enamorados',
      label: 'Av. Universidad · Pte. de los Enamorados',
      x: -505.0,
      z: -598.65,
      yaw: -1.4088 // Facing Puente de los Enamorados pedestrian footbridge across Río Querétaro
    },
    'univ-bq': {
      id: 'univ-bq',
      label: 'Av. Universidad · Puente BQ / Río',
      x: 842.0,
      z: -791.62,
      yaw: -1.4878 // Looking east toward Blvd. Bernardo Quintana arched culvert portal
    }
  }

  // --- VEHICLE STATE ---
  // Rotating start spots (one per restart, traffic-direction aligned):
  //  1) Los Arcos from where the aqueduct/Calzada begins, eastbound carriageway
  //     heading up toward Blvd. Bernardo Quintana / Milenio (not by El Tanque).
  //  2) Ezequiel Montes × Av. Universidad junction, eastbound on the south
  //     carriageway (Av. Universidad Oriente, oneway east).
  //  3) Alameda on the Gómez Morín side: Av. Constituyentes eastbound
  //     carriageway in front of the complex (oneway east).
  const START_SPOTS = [
    { id: 'arcos-inicio', x: 645, z: 124, yaw: yawTo(78, -58) },
    { id: 'ezequiel-universidad', x: -1482.0, z: -445.22, yaw: -1.0111 },
    { id: 'alameda-gomez-morin', x: -123, z: 687, yaw: yawTo(40, -15) }
  ]
  let startSpotIdx = 0
  try {
    startSpotIdx = Math.floor(Number(localStorage.getItem('q3d-start-index')) || 0) % START_SPOTS.length
    localStorage.setItem('q3d-start-index', String((startSpotIdx + 1) % START_SPOTS.length))
  } catch {
    startSpotIdx = 0
  }
  const startSpot = START_SPOTS[startSpotIdx]
  const vehicle = {
    x: startSpot.x,
    z: startSpot.z,
    yaw: startSpot.yaw,
    speed: 0,
    steer: 0,
    honkTimer: 0
  }

  let cameraMode: CameraMode = 'chase'
  let vehicleBqOffset = 0
  let vehiclePitch = 0
  let vehicleElev = terrain.sampleY(vehicle.x, vehicle.z)
  const bqElevation = createBQElevationTracker()
  const computeSlopePitch = (x: number, z: number, yaw: number): number => {
    const fwdX = -Math.sin(yaw)
    const fwdZ = -Math.cos(yaw)
    const yAhead = terrain.sampleY(x + fwdX * 1.8, z + fwdZ * 1.8)
    const yBehind = terrain.sampleY(x - fwdX * 1.8, z - fwdZ * 1.8)
    return THREE.MathUtils.clamp(Math.atan2(yAhead - yBehind, 3.6), -0.25, 0.25)
  }
  let timeOfDay: TimeOfDay = 'golden'
  let weatherMode: WeatherMode = 'sunshower'
  let baseSunIntensity = 2.38
  let phraseIdx = 0

  // Orbit / free-roam aerial camera state
  let orbitYaw = vehicle.yaw + 0.42
  let orbitPitch = 0.48
  let orbitDist = 64
  const ORBIT_MIN_DIST = 10
  const ORBIT_MAX_DIST = 900
  const clampOrbitDist = (d: number) => THREE.MathUtils.clamp(d, ORBIT_MIN_DIST, ORBIT_MAX_DIST)
  const freeCamTarget = new THREE.Vector3(vehicle.x, vehicleElev + 3.0, vehicle.z)
  let chaseLookOffset = 0
  let dragging = false
  let panDragging = false
  let lastPointerX = 0
  let lastPointerY = 0
  // TEMP-DEBUG
  let debugFly: { x: number; y: number; z: number; tx: number; ty: number; tz: number } | null = null
  ;(window as any).__q3d = {
    view: (x: number, z: number, yaw: number, oy: number, op: number, od: number) => {
      vehicle.x = x; vehicle.z = z; vehicle.yaw = yaw; vehicle.speed = 0
      cameraMode = 'orbit'
      orbitYaw = oy; orbitPitch = op; orbitDist = od
      bqElevation.reset()
      vehicleBqOffset = 0
      vehicleElev = terrain.sampleY(x, z)
      vehiclePitch = computeSlopePitch(x, z, yaw)
      freeCamTarget.set(x, vehicleElev + 3.0, z)
      activeVehicle.root.position.set(x, vehicleElev, z)
      activeVehicle.root.rotation.set(vehiclePitch, yaw, 0)
    },
    fly: (x: number, y: number, z: number, tx: number, ty: number, tz: number) => {
      debugFly = { x, y, z, tx, ty, tz }
    },
    nofly: () => { debugFly = null },
    get: () => ({ x: vehicle.x, z: vehicle.z, elev: vehicleElev, yaw: vehicle.yaw }),
    orbit: (oy: number, op: number, od: number) => { orbitYaw = oy; orbitPitch = op; orbitDist = od },
    setTime: (m: TimeOfDay) => applyTimeOfDay(m),
    setWeather: (w: WeatherMode) => applyWeatherMode(w),
    setSurface: (s: SurfaceMode) => applySurfaceMode(s),
    setPostFx: (on: boolean) => { postFxToggle.checked = on; postFx.setEnabled(on) },
    setRender: (r: RenderStyle) => applyRenderStyle(r),
    setCamMode: (c: CameraMode) => setCameraMode(c),
    setPixelRatio: (r: number | null) => {
      forcedPixelRatio = r === null ? null : r
      applyResolution()
    },
    stats: () => ({
      calls: lastFrameStats.calls,
      triangles: lastFrameStats.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures
    }),
    sceneStats: () => ({
      calls: lastFrameStats.calls,
      triangles: lastFrameStats.triangles,
      geometries: renderer.info.memory.geometries,
      textures: renderer.info.memory.textures,
      pixelRatio: renderer.getPixelRatio(),
      devicePixelRatio: window.devicePixelRatio || 1,
      hdResMode,
      postFxActive: lastFrameStats.postFxActive,
      shadowUpdated: lastShadowUpdated
    }),
    projectLocal: (p: number, q: number, y = 0.3) => {
      const w = bqUnloc(p, q)
      const v = new THREE.Vector3(w[0], y, w[1]).project(camera)
      return [(v.x * 0.5 + 0.5) * window.innerWidth, (-v.y * 0.5 + 0.5) * window.innerHeight]
    }
  }

  // Input state
  const keys = new Set<string>()

  let lastShoutMs = 0
  const triggerAnimoShout = () => {
    const nowMs = performance.now()
    if (nowMs - lastShoutMs < 140) return
    lastShoutMs = nowMs

    vehicle.honkTimer = 1.85

    // Spawn floating comic speech bubble directly above the vehicle
    const bubble = document.createElement('div')
    bubble.className = 'shout-bubble'
    bubble.textContent =
      activeVehicleId === 'qrobus'
        ? '¡PRÓXIMA PARADA: LOS ARCOS!'
        : activeVehicleId === 'march'
          ? '¡PII-PII! · QUERÉTARO'
          : SHOUT_PHRASES[phraseIdx % SHOUT_PHRASES.length]
    phraseIdx++

    let sx = window.innerWidth * 0.5
    let sy = window.innerHeight * 0.44
    if (cameraMode === 'orbit') {
      const worldTop = new THREE.Vector3(vehicle.x, vehicleElev + 3.2, vehicle.z)
      worldTop.project(camera)
      if (worldTop.z < 1) {
        sx = THREE.MathUtils.clamp((worldTop.x * 0.5 + 0.5) * window.innerWidth, 120, window.innerWidth - 120)
        sy = THREE.MathUtils.clamp((-worldTop.y * 0.5 + 0.5) * window.innerHeight, 110, window.innerHeight - 150)
      }
    }
    bubble.style.left = `${sx}px`
    bubble.style.top = `${sy}px`
    shoutLayer.appendChild(bubble)
    window.setTimeout(() => bubble.remove(), 2450)

    try {
      audio.playHorn(activeVehicleId)
    } catch {
      // Ignore autoplay restrictions in headless browsers
    }
  }

  let surfaceMode: SurfaceMode = 'damp'
  const syncEffectiveSurface = () => {
    const wetness = weatherMode === 'sunshower' ? 0.95 : surfaceMode === 'damp' ? 0.55 : 0.0
    city.setWetness(wetness)
    if (universidadWorld) universidadWorld.setWetness(wetness)
  }
  const applySurfaceMode = (mode: SurfaceMode) => {
    surfaceMode = mode
    syncEffectiveSurface()
    document.querySelectorAll<HTMLButtonElement>('[data-surface]').forEach((b) => {
      b.classList.toggle('active', b.dataset.surface === mode)
    })
  }

  const updateTimeMenuValue = () => {
    const base =
      timeOfDay === 'day'
        ? 'Día'
        : timeOfDay === 'golden'
          ? 'Hora dorada'
          : timeOfDay === 'night'
            ? 'Noche'
            : 'Atardecer clásico'
    menuValueTime.textContent = weatherMode === 'sunshower' ? `${base} · Chubasco` : base
  }

  const applyWeatherMode = (weather: WeatherMode) => {
    weatherMode = weather
    document.body.classList.toggle('weather-sunshower', weather === 'sunshower')
    document.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((b) => {
      b.classList.toggle('active', b.dataset.weather === weather)
    })
    audio.setWeather(weather)
    postFx.setWeather(weather)
    syncEffectiveSurface()
    applyTimeOfDay(timeOfDay)
  }

  const applyTimeOfDay = (mode: TimeOfDay) => {
    const storm = weatherMode === 'sunshower'
    timeOfDay = mode
    document.body.classList.toggle('theme-day', mode === 'day')
    document.body.classList.toggle('theme-golden', mode === 'golden')
    document.body.classList.toggle('theme-sunset', mode === 'sunset')
    document.body.classList.toggle('theme-night', mode === 'night')
    document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((b) => {
      b.classList.toggle('active', b.dataset.time === mode)
    })
    updateTimeMenuValue()

    skyMat.uniforms.uStorminess.value = storm ? 1.0 : 0.0

    if (mode === 'day') {
      skyMat.uniforms.topColor.value.set(storm ? '#194c94' : '#1c5eb8')
      skyMat.uniforms.midColor.value.set(storm ? '#4b7dad' : '#5c9cd9')
      skyMat.uniforms.bottomColor.value.set(storm ? '#b4c6d6' : '#d4e4f2')
      skyMat.uniforms.cloudColor.value.set(storm ? '#dfe7ef' : '#fffaf0')
      skyMat.uniforms.cloudShade.value.set(storm ? '#56687f' : '#9fb8d1')
      skyMat.uniforms.cloudOpacity.value = storm ? 0.56 : 0.78
      skyMat.uniforms.starOpacity.value = 0.0
      skyMat.uniforms.moonOpacity.value = 0.0
      skyMat.uniforms.sunDir.value.set(110, 128, 125).normalize()
      skyMat.uniforms.sunOpacity.value = storm ? 0.72 : 0.0
      skyMat.uniforms.sunColor.value.set(storm ? '#ffebb8' : '#ffe2ad')
      skyMat.uniforms.uStormBaseColor.value.set('#3f5066')
      skyMat.uniforms.uStormRimColor.value.set('#fff4dc')
      scene.fog = new THREE.FogExp2(storm ? '#a8b2bf' : '#cfdae4', storm ? 0.00058 : 0.00052)
      hemiLight.color.set(storm ? '#9eb5cc' : '#f2f0ea')
      hemiLight.groundColor.set(storm ? '#6e665a' : '#b89373')
      hemiLight.intensity = storm ? 1.02 : 1.12
      sunLight.color.set(storm ? '#ffdfad' : '#fff0cf')
      baseSunIntensity = storm ? 2.25 : 2.38
      sunLight.intensity = baseSunIntensity
      sunLight.shadow.radius = storm ? 2.6 : 2.2
      renderer.toneMappingExposure = storm ? 1.10 : 1.08
      city.buildingMat.emissiveIntensity = storm ? 0.08 : 0
      city.lampGlowMat.emissive.set('#ffbd54')
      city.lampGlowMat.emissiveIntensity = storm ? 0.25 : 0.06
      city.aqueductGlowMat.emissiveIntensity = 0
      for (const l of city.aqueductLights) l.intensity = 0
    } else if (mode === 'golden') {
      // Radiant Golden Hour (Atardecer v2): clearer azure zenith -> creamy warm sky -> honey-amber horizon,
      // higher ~23° ENE sun casting forward sunbeams, flare & long warm shadows with bright legible fill.
      // In Sunshower mode: cobalt-slate storm clouds part around the golden sun for crisp warm-vs-cool contrast.
      skyMat.uniforms.topColor.value.set(storm ? '#1b3568' : '#3560a3')
      skyMat.uniforms.midColor.value.set(storm ? '#4d6585' : '#a4b2c8')
      skyMat.uniforms.bottomColor.value.set(storm ? '#e89e54' : '#ffae52')
      skyMat.uniforms.cloudColor.value.set(storm ? '#ffd8a0' : '#ffe4b5')
      skyMat.uniforms.cloudShade.value.set(storm ? '#374258' : '#be9491')
      skyMat.uniforms.cloudOpacity.value = storm ? 0.24 : 0.46
      skyMat.uniforms.starOpacity.value = 0.0
      skyMat.uniforms.moonOpacity.value = 0.0
      skyMat.uniforms.sunDir.value.set(162, 82, -74).normalize()
      skyMat.uniforms.sunOpacity.value = storm ? 0.78 : 0.96
      skyMat.uniforms.sunColor.value.set('#ffbd59')
      skyMat.uniforms.uStormBaseColor.value.set('#222d40')
      skyMat.uniforms.uStormRimColor.value.set('#ffcf74')
      scene.fog = new THREE.FogExp2(storm ? '#a8b0bc' : '#ecc592', storm ? 0.00050 : 0.00038)
      hemiLight.color.set(storm ? '#94b2d6' : '#d0d6e6')
      hemiLight.groundColor.set(storm ? '#75604c' : '#c28a56')
      hemiLight.intensity = storm ? 1.32 : 1.52
      sunLight.color.set(storm ? '#ffba58' : '#ffbf62')
      baseSunIntensity = storm ? 2.35 : 2.95
      sunLight.intensity = baseSunIntensity
      sunLight.shadow.radius = storm ? 2.8 : 2.6
      renderer.toneMappingExposure = storm ? 1.08 : 1.12
      city.buildingMat.emissiveIntensity = storm ? 0.34 : 0.20
      city.lampGlowMat.emissive.set('#ffbe5e')
      city.lampGlowMat.emissiveIntensity = storm ? 1.45 : 0.95
      city.aqueductGlowMat.emissiveIntensity = storm ? 1.15 : 0.75
      for (const l of city.aqueductLights) l.intensity = storm ? 60 : 40
    } else if (mode === 'sunset') {
      // Star mood (Etapa 2): Shenmue / Boku no Natsuyasumi dusk — indigo -> mauve -> warm peach
      skyMat.uniforms.topColor.value.set(storm ? '#1c1a42' : '#221b4a')
      skyMat.uniforms.midColor.value.set(storm ? '#6a3d6b' : '#874272')
      skyMat.uniforms.bottomColor.value.set(storm ? '#db8254' : '#ff8f47')
      skyMat.uniforms.cloudColor.value.set(storm ? '#ebac84' : '#ffbe8a')
      skyMat.uniforms.cloudShade.value.set(storm ? '#382a48' : '#593059')
      skyMat.uniforms.cloudOpacity.value = storm ? 0.45 : 0.62
      skyMat.uniforms.starOpacity.value = storm ? 0.14 : 0.34
      skyMat.uniforms.moonDir.value.set(0.56, 0.28, -0.78).normalize()
      skyMat.uniforms.moonOpacity.value = storm ? 0.48 : 0.85
      skyMat.uniforms.moonColor.value.set('#ffefd1')
      skyMat.uniforms.sunDir.value.set(-185, 28, 72).normalize()
      skyMat.uniforms.sunOpacity.value = 0.0
      skyMat.uniforms.uStormBaseColor.value.set('#32314a')
      skyMat.uniforms.uStormRimColor.value.set('#ffb473')
      scene.fog = new THREE.FogExp2(storm ? '#7c6375' : '#a06374', storm ? 0.00095 : 0.00118)
      hemiLight.color.set(storm ? '#888cb8' : '#c489b0')
      hemiLight.groundColor.set(storm ? '#442c2d' : '#50312c')
      hemiLight.intensity = storm ? 0.85 : 0.88
      sunLight.color.set(storm ? '#ff9a4f' : '#ff9242')
      baseSunIntensity = storm ? 2.45 : 2.65
      sunLight.intensity = baseSunIntensity
      sunLight.shadow.radius = 2.4
      renderer.toneMappingExposure = 1.05
      city.buildingMat.emissiveIntensity = storm ? 0.95 : 0.85
      city.lampGlowMat.emissive.set('#ff9a38')
      city.lampGlowMat.emissiveIntensity = storm ? 2.6 : 2.4
      city.aqueductGlowMat.emissiveIntensity = 2.2
      for (const l of city.aqueductLights) l.intensity = 95
    } else {
      // Night (Etapa 2): deep violet-navy sky, crisp moon, dense purple mist & sodium-vapor amber lamps
      skyMat.uniforms.topColor.value.set(storm ? '#060714' : '#080818')
      skyMat.uniforms.midColor.value.set(storm ? '#161630' : '#1c1638')
      skyMat.uniforms.bottomColor.value.set(storm ? '#302446' : '#432a52')
      skyMat.uniforms.cloudColor.value.set(storm ? '#3c3a5e' : '#4c3a63')
      skyMat.uniforms.cloudShade.value.set('#19132e')
      skyMat.uniforms.cloudOpacity.value = storm ? 0.36 : 0.44
      skyMat.uniforms.starOpacity.value = storm ? 0.35 : 0.92
      skyMat.uniforms.moonDir.value.set(0.52, 0.38, -0.76).normalize()
      skyMat.uniforms.moonOpacity.value = storm ? 0.55 : 0.96
      skyMat.uniforms.moonColor.value.set('#eef0ff')
      skyMat.uniforms.sunDir.value.set(0.52, 0.38, -0.76).normalize()
      skyMat.uniforms.sunOpacity.value = 0.0
      skyMat.uniforms.uStormBaseColor.value.set('#1d2238')
      skyMat.uniforms.uStormRimColor.value.set('#7e8ab0')
      scene.fog = new THREE.FogExp2(storm ? '#1e1c30' : '#241a38', storm ? 0.00125 : 0.00135)
      hemiLight.color.set(storm ? '#5a6494' : '#6e68ab')
      hemiLight.groundColor.set(storm ? '#241b2c' : '#2c1d2e')
      hemiLight.intensity = storm ? 0.78 : 0.84
      sunLight.color.set(storm ? '#8ea0d6' : '#8f9be0')
      baseSunIntensity = storm ? 0.68 : 0.72
      sunLight.intensity = baseSunIntensity
      sunLight.shadow.radius = 2.0
      renderer.toneMappingExposure = 1.18
      city.buildingMat.emissiveIntensity = 1.48
      city.lampGlowMat.emissive.set('#ff972c')
      city.lampGlowMat.emissiveIntensity = 3.6
      city.aqueductGlowMat.emissiveIntensity = 3.2
      for (const l of city.aqueductLights) l.intensity = 195
    }
    if (denueWorld) denueWorld.setTimeOfDay(mode)
    streetLife.update(0, 0, mode)
    if (universidadWorld) universidadWorld.update(0, mode, vehicle.x, vehicle.z)
    bakeEnvironmentIBL(mode, weatherMode)
    postFx.setMood(mode)
    postFx.setWeather(weatherMode)
    markShadowDirty()
  }

  // Camera tracking vectors (initialized early so teleportTo can snap cleanly)
  const camPos = new THREE.Vector3(
    vehicle.x + Math.sin(vehicle.yaw) * 10,
    4.6,
    vehicle.z + Math.cos(vehicle.yaw) * 10
  )
  const camTarget = new THREE.Vector3(vehicle.x, 1.8, vehicle.z)

  // Keep the chase camera below the Calzada bridge deck while driving through the underpass
  const clampTrenchCamY = (x: number, y: number, z: number) =>
    vehicleBqOffset < -1 && bqUnderBridge(x, z) ? Math.min(y, vehicleElev + 3.35) : y

  const snapCameraToVehicle = () => {
    const fwdX = -Math.sin(vehicle.yaw)
    const fwdZ = -Math.cos(vehicle.yaw)
    if (cameraMode === 'chase') {
      const cx = vehicle.x + Math.sin(vehicle.yaw) * activeVehicle.chaseDistBase
      const cz = vehicle.z + Math.cos(vehicle.yaw) * activeVehicle.chaseDistBase
      camPos.set(
        cx,
        clampTrenchCamY(cx, activeVehicle.chaseHeightBase + vehicleElev, cz),
        cz
      )
      camTarget.set(vehicle.x + fwdX * 6.5, 1.85 + vehicleElev, vehicle.z + fwdZ * 6.5)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'front') {
      const frontDist = activeVehicle.chaseDistBase * 0.88
      const frontH = activeVehicle.chaseHeightBase * 0.72
      const cx = vehicle.x + fwdX * frontDist
      const cz = vehicle.z + fwdZ * frontDist
      camPos.set(cx, clampTrenchCamY(cx, frontH + vehicleElev, cz), cz)
      camTarget.set(vehicle.x, (activeVehicleId === 'qrobus' ? 1.75 : 1.15) + vehicleElev, vehicle.z)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'hood') {
      camPos.set(
        vehicle.x + fwdX * activeVehicle.hoodCamForward - Math.cos(vehicle.yaw) * 0.25,
        activeVehicle.hoodCamHeight + vehicleElev,
        vehicle.z + fwdZ * activeVehicle.hoodCamForward + Math.sin(vehicle.yaw) * 0.25
      )
      camTarget.set(vehicle.x + fwdX * 26, activeVehicle.hoodCamHeight - 0.35 + vehicleElev, vehicle.z + fwdZ * 26)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'orbit') {
      const cx = freeCamTarget.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      const cz = freeCamTarget.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      const minY = terrain.sampleY(cx, cz) + 4.5
      camPos.set(cx, Math.max(minY, freeCamTarget.y + Math.sin(orbitPitch) * orbitDist), cz)
      camTarget.copy(freeCamTarget)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    }
  }

  const updateHudBackdrop = () => {
    hudBackdrop.hidden = hudMenu.hidden && hudSubmenu.hidden && hudBigmap.hidden
  }

  const spotSearchInput = document.getElementById('spot-search-input') as HTMLInputElement
  const spotSearchClear = document.getElementById('spot-search-clear') as HTMLButtonElement
  const spotSearchSpinner = document.getElementById('spot-search-spinner') as HTMLSpanElement
  const spotSearchResults = document.getElementById('spot-search-results') as HTMLDivElement
  const spotRecentsEl = document.getElementById('spot-recents') as HTMLDivElement
  const spotCuratedList = document.getElementById('spot-curated-list') as HTMLDivElement

  const spotShortLabels: Record<string, string> = {}
  document.querySelectorAll<HTMLButtonElement>('.spot-option').forEach((btn) => {
    if (btn.dataset.spot && btn.dataset.short) {
      spotShortLabels[btn.dataset.spot] = btn.dataset.short
    }
  })

  const addressSearch = createAddressSearchEngine({
    cityData,
    spots: SPOTS,
    spotShortLabels,
    denueData,
    qrobusStopsData,
    monumentosData,
    getStreetAt: city.getStreetAt
  })

  let hudToastTimer: number | undefined
  const showHudToast = (message: string, durationMs = 2100) => {
    boundaryToast.textContent = message
    boundaryToast.classList.add('visible')
    window.clearTimeout(hudToastTimer)
    hudToastTimer = window.setTimeout(() => {
      boundaryToast.classList.remove('visible')
      boundaryToast.textContent = 'Límite de la zona construida · Explora el perímetro de Querétaro'
    }, durationMs)
  }

  let searchItems: AddressResult[] = []
  let searchFocusIdx = -1
  let searchDebounceTimer: number | undefined
  let searchAbort: AbortController | null = null

  const iconSvgForKind = (kind: AddressResultKind): string => {
    if (kind === 'recent') {
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/></svg>'
    }
    if (kind === 'street' || kind === 'intersection') {
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M6 20 9 4M18 20l-3-16M12 7v2M12 13v2M12 19v1"/></svg>'
    }
    if (kind === 'business') {
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 9 5 4h14l2 5"/><path d="M4 9v10h16V9"/><path d="M9 19v-5h6v5"/></svg>'
    }
    if (kind === 'stop') {
      return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="4" y="4" width="16" height="13" rx="2"/><path d="M4 11h16M7 20l1-3M17 20l-1-3M8 14h.01M16 14h.01"/></svg>'
    }
    return '<svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 21s-6-5.3-6-10a6 6 0 1 1 12 0c0 4.7-6 10-6 10Z"/><circle cx="12" cy="11" r="2.2"/></svg>'
  }

  const appendHighlightedText = (container: HTMLElement, text: string, rawQuery: string) => {
    const q = normalizeQuery(rawQuery)
    if (!q) {
      container.textContent = text
      return
    }
    const folded = text
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
    // Find first matching token or whole phrase for crisp Google/OSM-style bolding
    let matchIdx = folded.indexOf(q)
    let matchLen = q.length
    if (matchIdx < 0) {
      const firstTok = q.split(' ').find((t) => t.length >= 2 && folded.includes(t))
      if (firstTok) {
        matchIdx = folded.indexOf(firstTok)
        matchLen = firstTok.length
      }
    }
    if (matchIdx < 0) {
      container.textContent = text
      return
    }
    if (matchIdx > 0) container.appendChild(document.createTextNode(text.slice(0, matchIdx)))
    const mark = document.createElement('mark')
    mark.textContent = text.slice(matchIdx, matchIdx + matchLen)
    container.appendChild(mark)
    if (matchIdx + matchLen < text.length) {
      container.appendChild(document.createTextNode(text.slice(matchIdx + matchLen)))
    }
  }

  const buildSuggestionButton = (item: AddressResult, queryForHighlight: string, idx: number, focused: boolean) => {
    const btn = document.createElement('button')
    btn.type = 'button'
    btn.className = focused ? 'search-suggestion focused' : 'search-suggestion'
    btn.setAttribute('role', 'option')
    btn.setAttribute('aria-selected', String(focused))
    btn.dataset.resultIndex = String(idx)

    const icon = document.createElement('span')
    icon.className = `search-suggestion-icon kind-${item.kind}`
    icon.setAttribute('aria-hidden', 'true')
    icon.innerHTML = iconSvgForKind(item.kind)

    const body = document.createElement('span')
    body.className = 'search-suggestion-body'

    const titleEl = document.createElement('span')
    titleEl.className = 'search-suggestion-title'
    appendHighlightedText(titleEl, item.title, queryForHighlight)

    const subEl = document.createElement('span')
    subEl.className = 'search-suggestion-sub'
    subEl.textContent = item.subtitle

    body.append(titleEl, subEl)
    btn.append(icon, body)
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      audio.unlock()
      selectAddressResult(item)
      btn.blur()
    })
    return btn
  }

  const renderRecents = () => {
    const recents = addressSearch.getRecents()
    spotRecentsEl.innerHTML = ''
    if (!recents.length || spotSearchInput.value.trim().length > 0) {
      spotRecentsEl.hidden = true
      return
    }
    const heading = document.createElement('div')
    heading.className = 'spot-section-heading'
    heading.textContent = 'Recientes'
    spotRecentsEl.appendChild(heading)
    recents.forEach((item, idx) => {
      spotRecentsEl.appendChild(buildSuggestionButton(item, '', idx, false))
    })
    spotRecentsEl.hidden = false
  }

  const renderSearchResults = (items: AddressResult[], query: string, usedPhoton: boolean, isLoading: boolean) => {
    searchItems = items
    searchFocusIdx = items.length > 0 ? 0 : -1
    spotSearchResults.innerHTML = ''

    const trimmed = query.trim()
    if (!trimmed) {
      spotSearchResults.hidden = true
      spotCuratedList.hidden = false
      renderRecents()
      return
    }

    spotCuratedList.hidden = true
    spotRecentsEl.hidden = true
    spotSearchResults.hidden = false

    if (!items.length) {
      const empty = document.createElement('div')
      empty.className = 'search-empty'
      empty.textContent = isLoading
        ? 'Buscando dirección en Querétaro...'
        : 'Sin coincidencias dentro del perímetro 3D (Centro, Alameda, Los Arcos y B. Quintana). Prueba otra calle o número.'
      spotSearchResults.appendChild(empty)
      return
    }

    items.forEach((item, idx) => {
      spotSearchResults.appendChild(buildSuggestionButton(item, trimmed, idx, idx === searchFocusIdx))
    })

    if (usedPhoton || items.some((r) => r.fromPhoton)) {
      const attr = document.createElement('div')
      attr.className = 'search-attribution'
      attr.textContent = 'Sugerencias: OpenStreetMap · Photon · INEGI DENUE'
      spotSearchResults.appendChild(attr)
    }
  }

  const updateSearchFocusVisual = () => {
    const btns = spotSearchResults.querySelectorAll<HTMLButtonElement>('.search-suggestion')
    btns.forEach((b, idx) => {
      const active = idx === searchFocusIdx
      b.classList.toggle('focused', active)
      b.setAttribute('aria-selected', String(active))
      if (active) b.scrollIntoView({ block: 'nearest' })
    })
  }

  const resetAddressSearch = () => {
    window.clearTimeout(searchDebounceTimer)
    if (searchAbort) {
      searchAbort.abort()
      searchAbort = null
    }
    spotSearchInput.value = ''
    spotSearchClear.hidden = true
    spotSearchSpinner.hidden = true
    searchItems = []
    searchFocusIdx = -1
    spotSearchResults.innerHTML = ''
    spotSearchResults.hidden = true
    spotCuratedList.hidden = false
    renderRecents()
  }

  const closeSubmenu = () => {
    if (searchAbort) {
      searchAbort.abort()
      searchAbort = null
    }
    spotSearchInput.blur()
    hudSubmenu.hidden = true
    document.querySelectorAll<HTMLElement>('.submenu-card').forEach((c) => {
      c.hidden = true
    })
    updateHudBackdrop()
  }

  const showSubmenu = (key: string) => {
    document.querySelectorAll<HTMLElement>('.submenu-card').forEach((c) => {
      c.hidden = c.dataset.card !== key
    })
    hudSubmenu.hidden = false
    updateHudBackdrop()
    if (key === 'spots') {
      resetAddressSearch()
      if (window.matchMedia('(pointer: fine)').matches) {
        window.requestAnimationFrame(() => spotSearchInput.focus())
      }
    }
  }

  const setHudMenuOpen = (open: boolean) => {
    hudMenu.hidden = !open
    menuBtn.classList.toggle('active', open)
    menuBtn.setAttribute('aria-expanded', String(open))
    if (!open) closeSubmenu()
    else closeBigMap()
    updateHudBackdrop()
  }

  // --- Full map popup (tap the corner minimap, Drive Slovenia style) ---
  let bigMapOpen = false
  let bigMapZoom = 1
  let bigMapFollowCar = false
  let bigMapLastDrawMs = 0
  const bigMapCenter = { x: 0, z: 0 }
  const bigMapWorldCenter = () => {
    const b = minimap.worldBounds()
    return { x: (b.minX + b.maxX) / 2, z: (b.minZ + b.maxZ) / 2 }
  }
  const syncBigMapButtons = () => {
    bigMapZoomLabel.textContent = `${bigMapZoom < 2 ? bigMapZoom.toFixed(1).replace(/\.0$/, '') : Math.round(bigMapZoom)}×`
    bigMapCarBtn.classList.toggle('active', bigMapFollowCar)
    bigMapWorldBtn.classList.toggle('active', !bigMapFollowCar)
  }
  const setBigMapZoom = (z: number) => {
    bigMapZoom = THREE.MathUtils.clamp(z, 1, 10)
    if (bigMapZoom <= 1.001) {
      bigMapZoom = 1
      bigMapFollowCar = false
      const c = bigMapWorldCenter()
      bigMapCenter.x = c.x
      bigMapCenter.z = c.z
    }
    syncBigMapButtons()
  }
  const drawBigMap = (force = false) => {
    if (!bigMapOpen) return
    const now = performance.now()
    if (!force && now - bigMapLastDrawMs < 90) return
    bigMapLastDrawMs = now
    if (bigMapFollowCar) {
      bigMapCenter.x = vehicle.x
      bigMapCenter.z = vehicle.z
    }
    minimap.drawFullMap(bigmapCanvas, vehicle.x, vehicle.z, vehicle.yaw, bigMapCenter.x, bigMapCenter.z, bigMapZoom)
  }
  const openBigMap = () => {
    setHudMenuOpen(false) // closeSubmenu() also hides every .submenu-card…
    const card = hudBigmap.querySelector<HTMLElement>('.bigmap-card')
    if (card) card.hidden = false // …so explicitly re-show the map card
    bigMapOpen = true
    hudBigmap.hidden = false
    bigMapFollowCar = false
    const c = bigMapWorldCenter()
    bigMapCenter.x = c.x
    bigMapCenter.z = c.z
    setBigMapZoom(1)
    updateHudBackdrop()
    drawBigMap(true)
  }
  const closeBigMap = () => {
    if (!bigMapOpen) return
    bigMapOpen = false
    hudBigmap.hidden = true
    updateHudBackdrop()
  }
  minimapCanvas.addEventListener('click', (e) => {
    e.stopPropagation()
    openBigMap()
  })
  bigmapCloseBtn.addEventListener('click', () => closeBigMap())
  bigMapZoomInBtn.addEventListener('click', () => {
    setBigMapZoom(bigMapZoom * 1.6)
    drawBigMap(true)
  })
  bigMapZoomOutBtn.addEventListener('click', () => {
    setBigMapZoom(bigMapZoom / 1.6)
    drawBigMap(true)
  })
  bigMapCarBtn.addEventListener('click', () => {
    bigMapFollowCar = true
    bigMapCenter.x = vehicle.x
    bigMapCenter.z = vehicle.z
    if (bigMapZoom < 4) bigMapZoom = 4
    syncBigMapButtons()
    drawBigMap(true)
  })
  bigMapWorldBtn.addEventListener('click', () => {
    setBigMapZoom(1)
    drawBigMap(true)
  })
  bigmapCanvas.addEventListener(
    'wheel',
    (e) => {
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 33 : e.deltaMode === 2 ? 400 : 1
      const clamped = THREE.MathUtils.clamp(e.deltaY * unit, -320, 320)
      setBigMapZoom(bigMapZoom * Math.exp(-clamped * 0.0016))
      drawBigMap(true)
    },
    { passive: false }
  )
  const bigMapPointers = new Map<number, { x: number; y: number }>()
  let bigMapDragLast: { x: number; y: number } | null = null
  let bigMapPinchLast = 0
  bigmapCanvas.addEventListener('pointerdown', (e) => {
    bigmapCanvas.setPointerCapture(e.pointerId)
    bigMapPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (bigMapPointers.size === 1) bigMapDragLast = { x: e.clientX, y: e.clientY }
    bigMapPinchLast = 0
  })
  bigmapCanvas.addEventListener('pointermove', (e) => {
    if (!bigMapPointers.has(e.pointerId)) return
    bigMapPointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (bigMapPointers.size === 2) {
      const [p1, p2] = [...bigMapPointers.values()]
      const d = Math.hypot(p1.x - p2.x, p1.y - p2.y)
      if (bigMapPinchLast > 0 && d > 0) setBigMapZoom(bigMapZoom * (d / bigMapPinchLast))
      bigMapPinchLast = d
      drawBigMap(true)
    } else if (bigMapPointers.size === 1 && bigMapDragLast) {
      const scaleToCanvas = bigmapCanvas.width / Math.max(1, bigmapCanvas.clientWidth)
      const mpp = minimap.fullMapMetersPerPixel(bigmapCanvas, bigMapZoom)
      bigMapCenter.x = THREE.MathUtils.clamp(
        bigMapCenter.x - (e.clientX - bigMapDragLast.x) * scaleToCanvas * mpp.x,
        minimap.worldBounds().minX - 200,
        minimap.worldBounds().maxX + 200
      )
      bigMapCenter.z = THREE.MathUtils.clamp(
        bigMapCenter.z - (e.clientY - bigMapDragLast.y) * scaleToCanvas * mpp.z,
        minimap.worldBounds().minZ - 200,
        minimap.worldBounds().maxZ + 200
      )
      bigMapDragLast = { x: e.clientX, y: e.clientY }
      if (bigMapFollowCar) {
        bigMapFollowCar = false
        syncBigMapButtons()
      }
      drawBigMap(true)
    }
  })
  const endBigMapPointer = (e: PointerEvent) => {
    bigMapPointers.delete(e.pointerId)
    if (bigMapPointers.size < 2) bigMapPinchLast = 0
    if (bigMapPointers.size === 0) bigMapDragLast = null
  }
  bigmapCanvas.addEventListener('pointerup', endBigMapPointer)
  bigmapCanvas.addEventListener('pointercancel', endBigMapPointer)

  const teleportToCoords = (
    x: number,
    z: number,
    yaw: number,
    shortLabel: string,
    opts?: { spotId?: string; targetX?: number; targetZ?: number; validateCollision?: boolean; toast?: string }
  ) => {
    let rx = x
    let rz = z
    if (opts?.validateCollision) {
      const safe = city.resolveCollision(rx, rz, activeVehicle.colliderRadius)
      rx = safe.x
      rz = safe.z
    }
    vehicle.x = rx
    vehicle.z = rz
    vehicle.yaw = yaw
    vehicle.speed = 0
    vehicle.steer = 0
    chaseLookOffset = 0
    orbitYaw = yaw + 0.45
    bqElevation.reset()
    vehicleBqOffset = 0
    vehicleElev = terrain.sampleY(vehicle.x, vehicle.z)
    vehiclePitch = computeSlopePitch(vehicle.x, vehicle.z, vehicle.yaw)

    const focusX = opts?.targetX ?? vehicle.x
    const focusZ = opts?.targetZ ?? vehicle.z
    const focusElev = terrain.sampleY(focusX, focusZ)
    freeCamTarget.set(focusX, focusElev + 3.0, focusZ)

    activeVehicle.root.position.set(vehicle.x, vehicleElev, vehicle.z)
    activeVehicle.root.rotation.set(vehiclePitch, vehicle.yaw, 0)
    snapCameraToVehicle()
    minimap.invalidate()
    markShadowDirty()
    locationLabel.textContent = city.getStreetAt(vehicle.x, vehicle.z)

    document.querySelectorAll<HTMLButtonElement>('.spot-option').forEach((btn) => {
      const isSelected = Boolean(opts?.spotId && btn.dataset.spot === opts.spotId)
      btn.classList.toggle('active', isSelected)
      btn.setAttribute('aria-selected', String(isSelected))
    })
    menuValueSpots.textContent = shortLabel
    setHudMenuOpen(false)
    if (opts?.toast) showHudToast(opts.toast, 2400)
  }

  const teleportTo = (spotId: string) => {
    const s = SPOTS[spotId]
    if (!s) return
    teleportToCoords(s.x, s.z, s.yaw, spotShortLabels[spotId] || s.label.split('·')[0].trim(), { spotId })
  }

  const selectAddressResult = (item: AddressResult) => {
    addressSearch.recordRecent(item)
    if (item.spotId && SPOTS[item.spotId]) {
      teleportTo(item.spotId)
      return
    }
    const toast = item.snappedToRoad
      ? `Cerca de ${item.title} (calle vehicular más cercana)`
      : `Ubicado en ${item.title}`
    teleportToCoords(item.x, item.z, item.yaw, item.title, {
      targetX: item.targetX,
      targetZ: item.targetZ,
      validateCollision: true,
      toast
    })
  }

  const runAddressQuery = () => {
    const q = spotSearchInput.value
    const trimmed = q.trim()
    spotSearchClear.hidden = trimmed.length === 0

    window.clearTimeout(searchDebounceTimer)
    if (searchAbort) {
      searchAbort.abort()
      searchAbort = null
    }

    if (!trimmed) {
      spotSearchSpinner.hidden = true
      renderSearchResults([], '', false, false)
      return
    }

    // 1. Instant local results (0 ms)
    const localHits = addressSearch.searchLocal(trimmed)
    const willQueryPhoton = normalizeQuery(trimmed).length >= 3
    renderSearchResults(localHits, trimmed, false, willQueryPhoton)

    if (!willQueryPhoton) {
      spotSearchSpinner.hidden = true
      return
    }

    // 2. Debounced live Photon lookup for exact street + house numbers
    spotSearchSpinner.hidden = false
    const controller = new AbortController()
    searchAbort = controller
    searchDebounceTimer = window.setTimeout(async () => {
      try {
        const out = await addressSearch.searchLive(trimmed, controller.signal)
        if (controller.signal.aborted || spotSearchInput.value.trim() !== trimmed) return
        spotSearchSpinner.hidden = true
        renderSearchResults(out.results, trimmed, out.usedPhoton, false)
      } catch {
        if (!controller.signal.aborted) spotSearchSpinner.hidden = true
      }
    }, 230)
  }

  spotSearchInput.addEventListener('input', runAddressQuery)
  spotSearchClear.addEventListener('click', (e) => {
    e.stopPropagation()
    resetAddressSearch()
    spotSearchInput.focus()
  })
  spotSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault()
      if (searchItems.length > 0) {
        searchFocusIdx = (searchFocusIdx + 1) % searchItems.length
        updateSearchFocusVisual()
      }
    } else if (e.key === 'ArrowUp') {
      e.preventDefault()
      if (searchItems.length > 0) {
        searchFocusIdx = (searchFocusIdx - 1 + searchItems.length) % searchItems.length
        updateSearchFocusVisual()
      }
    } else if (e.key === 'Enter') {
      e.preventDefault()
      const chosen = searchItems[searchFocusIdx >= 0 ? searchFocusIdx : 0]
      if (chosen) {
        audio.unlock()
        selectAddressResult(chosen)
      }
    } else if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      if (spotSearchInput.value.trim().length > 0) {
        resetAddressSearch()
      } else {
        closeSubmenu()
      }
    }
  })

  const setVehicle = (id: VehicleId) => {
    activeVehicleId = id
    activeVehicle = vehicles[id]
    vehicles.animo.root.visible = id === 'animo'
    vehicles.march.root.visible = id === 'march'
    vehicles.qrobus.root.visible = id === 'qrobus'
    activeVehicle.root.position.set(vehicle.x, vehicleElev, vehicle.z)
    activeVehicle.root.rotation.set(vehiclePitch, vehicle.yaw, 0)
    document.querySelectorAll<HTMLButtonElement>('[data-vehicle]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.vehicle === id)
    })
    menuValueVehicle.textContent = id === 'animo' ? 'El Ánimo' : id === 'qrobus' ? 'QroBus' : "March '13"
    markShadowDirty()
  }

  const setCameraMode = (mode: CameraMode) => {
    cameraMode = mode
    chaseLookOffset = 0
    if (mode === 'orbit') {
      freeCamTarget.set(vehicle.x, vehicleElev + 3.0, vehicle.z)
      orbitYaw = vehicle.yaw + 0.45
      orbitPitch = 0.45
      orbitDist = 55
    }
    orbitZoom.hidden = mode !== 'orbit'
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cam === mode)
    })
    menuValueCamera.textContent =
      mode === 'chase' ? 'Auto' : mode === 'front' ? 'Frente' : mode === 'hood' ? 'Cabina' : 'Aérea'
    markShadowDirty()
  }

  // --- UI EVENT BINDINGS ---
  document.querySelectorAll<HTMLButtonElement>('[data-vehicle]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock()
      setVehicle((btn.dataset.vehicle as VehicleId) || 'animo')
      closeSubmenu()
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.time as TimeOfDay
      applyTimeOfDay(t)
      document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((b) => {
        b.classList.toggle('active', b === btn)
      })
      closeSubmenu()
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCameraMode(btn.dataset.cam as CameraMode)
      closeSubmenu()
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-render]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyRenderStyle((btn.dataset.render as RenderStyle) || 'ps1')
      closeSubmenu()
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-surface]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applySurfaceMode((btn.dataset.surface as SurfaceMode) || 'dry')
      markShadowDirty()
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-hdres]').forEach((btn) => {
    btn.addEventListener('click', () => {
      applyHdResMode((btn.dataset.hdres as HdResMode) || 'high')
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-weather]').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock()
      applyWeatherMode((btn.dataset.weather as WeatherMode) || 'clear')
      btn.blur()
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-submenu]').forEach((btn) => {
  btn.addEventListener('click', (e) => {
    e.stopPropagation()
    showSubmenu(btn.dataset.submenu || '')
    btn.blur()
  })
})

document.querySelectorAll<HTMLButtonElement>('[data-close-submenu]').forEach((btn) => {
  btn.addEventListener('click', () => {
    closeSubmenu()
    btn.blur()
  })
})

document.getElementById('btn-resume')!.addEventListener('click', () => {
  setHudMenuOpen(false)
})

hudBackdrop.addEventListener('click', () => {
  if (bigMapOpen) closeBigMap()
  else if (!hudSubmenu.hidden) closeSubmenu()
  else setHudMenuOpen(false)
})

  document.querySelectorAll<HTMLButtonElement>('.spot-option').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation()
      audio.unlock()
      teleportTo(btn.dataset.spot || 'arcos')
      btn.blur()
    })
  })

  menuBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    setHudMenuOpen(hudMenu.hidden)
    menuBtn.blur()
  })

  controlsCloseBtn.addEventListener('click', () => {
    setHudMenuOpen(false)
  })

  onscreenControlsToggle.addEventListener('change', () => {
    document.body.classList.toggle('force-touch', onscreenControlsToggle.checked)
    onscreenControlsToggle.blur()
  })

  window.addEventListener('click', (e) => {
    const target = e.target as Node
    if (!hudMenu.contains(target) && !hudSubmenu.contains(target) && !hudBigmap.contains(target) && !menuBtn.contains(target)) {
      setHudMenuOpen(false)
    }
  })

  // Share: copy the production game URL to the clipboard right on click (toast confirmation)
  const shareBtn = document.getElementById('btn-share')!
  let shareToastTimer: number | undefined
  shareBtn.addEventListener('click', () => {
    const url = 'https://queretaro-en-3d.vercel.app/'
    const showResult = (copied: boolean) => {
      shareBtn.classList.toggle('active', copied)
      boundaryToast.textContent = copied ? 'Enlace copiado · queretaro-en-3d.vercel.app' : 'queretaro-en-3d.vercel.app'
      boundaryToast.classList.add('visible')
      window.clearTimeout(shareToastTimer)
      shareToastTimer = window.setTimeout(() => {
        boundaryToast.classList.remove('visible')
        shareBtn.classList.remove('active')
        boundaryToast.textContent = 'Límite de la zona construida · Explora el perímetro de Querétaro'
      }, 1900)
      shareBtn.blur()
    }

    // Synchronous copy first: it must run inside the click gesture on mobile browsers
    const ta = document.createElement('textarea')
    ta.value = url
    ta.setAttribute('readonly', '')
    ta.style.cssText = 'position:fixed;top:0;left:0;opacity:0.01;font-size:16px;pointer-events:none;'
    document.body.appendChild(ta)
    ta.focus()
    ta.select()
    ta.setSelectionRange(0, url.length)
    let copied = false
    try {
      copied = document.execCommand('copy')
    } catch {
      copied = false
    }
    ta.remove()
    if (copied) {
      showResult(true)
      return
    }
    // Second attempt through the async Clipboard API
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(url)
        .then(() => showResult(true))
        .catch(() => showResult(false))
    } else {
      showResult(false)
    }
  })

  const audioBtn = document.getElementById('btn-audio')!
  const audioWaves = document.getElementById('audio-waves')!
  audioBtn.addEventListener('click', () => {
    audio.unlock()
    const nextMuted = !audio.isMuted()
    audio.setMuted(nextMuted)
    audioBtn.classList.toggle('muted', nextMuted)
    menuValueAudio.textContent = nextMuted ? 'Silenciado' : 'Activado'
    audioWaves.style.opacity = nextMuted ? '0.2' : '1'
    audioBtn.blur()
  })

  // Keyboard listeners (WASD + Arrow keys for driving, Space for ¡ÁNIMO! horn, Shift for handbrake)
  window.addEventListener('keydown', (e) => {
    const targetEl = e.target as HTMLElement | null
    if (
      targetEl &&
      (targetEl.tagName === 'INPUT' || targetEl.tagName === 'TEXTAREA' || targetEl.isContentEditable)
    ) {
      return
    }
    const code = e.code
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault()
    }
    audio.unlock()
    keys.add(code)

    if (code === 'Escape') {
      if (bigMapOpen) closeBigMap()
      else if (!hudSubmenu.hidden) closeSubmenu()
      else setHudMenuOpen(false)
    } else if ((code === 'Space' || code === 'KeyH') && !e.repeat) {
      triggerAnimoShout()
    } else if (code === 'KeyV' && !e.repeat) {
      const order: VehicleId[] = ['animo', 'march', 'qrobus']
      setVehicle(order[(order.indexOf(activeVehicleId) + 1) % order.length])
    } else if (code === 'KeyC' && !e.repeat) {
      const order: CameraMode[] = ['chase', 'front', 'hood', 'orbit']
      setCameraMode(order[(order.indexOf(cameraMode) + 1) % order.length])
    } else if (code === 'KeyP' && !e.repeat) {
      applyRenderStyle(renderStyle === 'ps1' ? 'hd' : 'ps1')
    } else if (code === 'KeyR' && !e.repeat) {
      teleportTo('arcos')
    }
  })

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code)
  })

  window.addEventListener('blur', () => {
    keys.clear()
    activePointers.clear()
    dragging = false
    panDragging = false
    pinchLastDist = 0
  })

  // Touch driving buttons
  document.querySelectorAll<HTMLButtonElement>('.touch-btn').forEach((btn) => {
    const k = btn.dataset.key!
    const down = (ev: Event) => {
      ev.preventDefault()
      audio.unlock()
      keys.add(k)
      btn.classList.add('pressed')
    }
    const up = (ev: Event) => {
      ev.preventDefault()
      keys.delete(k)
      btn.classList.remove('pressed')
    }
    btn.addEventListener('pointerdown', down)
    btn.addEventListener('pointerup', up)
    btn.addEventListener('pointercancel', up)
    btn.addEventListener('pointerleave', up)
  })

  // Pointer drag for camera look / aerial orbit (right-drag pans freeCamTarget
  // horizontally; two-finger pinch zooms in Aérea mode)
  const activePointers = new Map<number, { x: number; y: number }>()
  let pinchLastDist = 0
  const pinchDistance = () => {
    const p = Array.from(activePointers.values())
    return p.length >= 2 ? Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y) : 0
  }
  canvas.addEventListener('contextmenu', (e) => e.preventDefault())
  canvas.addEventListener('pointerdown', (e) => {
    activePointers.set(e.pointerId, { x: e.clientX, y: e.clientY })
    if (cameraMode === 'orbit' && activePointers.size === 2) {
      pinchLastDist = pinchDistance()
      dragging = false
      panDragging = false
      return
    }
    if (activePointers.size > 1) return
    dragging = true
    panDragging = e.button === 2
    lastPointerX = e.clientX
    lastPointerY = e.clientY
  })
  window.addEventListener('pointermove', (e) => {
    const tracked = activePointers.get(e.pointerId)
    if (tracked) {
      tracked.x = e.clientX
      tracked.y = e.clientY
    }
    if (cameraMode === 'orbit' && activePointers.size >= 2) {
      const d = pinchDistance()
      if (pinchLastDist > 0 && d > 0) {
        orbitDist = clampOrbitDist(orbitDist * (pinchLastDist / d))
      }
      pinchLastDist = d
      return
    }
    if (!dragging) return
    const dx = e.clientX - lastPointerX
    const dy = e.clientY - lastPointerY
    lastPointerX = e.clientX
    lastPointerY = e.clientY
    if (cameraMode === 'orbit') {
      if (panDragging) {
        const panScale = Math.max(0.08, orbitDist * 0.0022)
        const camFwdX = -Math.sin(orbitYaw)
        const camFwdZ = -Math.cos(orbitYaw)
        const camRightX = Math.cos(orbitYaw)
        const camRightZ = -Math.sin(orbitYaw)
        freeCamTarget.x = THREE.MathUtils.clamp(freeCamTarget.x - (camRightX * dx - camFwdX * dy) * panScale, -1855, 1940)
        freeCamTarget.z = THREE.MathUtils.clamp(freeCamTarget.z - (camRightZ * dx - camFwdZ * dy) * panScale, -1100, 1240)
      } else {
        orbitYaw -= dx * 0.0065
        orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * 0.005, 0.14, 1.42)
      }
    } else if (cameraMode === 'chase' || cameraMode === 'front') {
      chaseLookOffset = THREE.MathUtils.clamp(chaseLookOffset - dx * 0.006, -1.6, 1.6)
    }
  })
  const endPointer = (e: PointerEvent) => {
    activePointers.delete(e.pointerId)
    if (activePointers.size < 2) pinchLastDist = 0
    if (activePointers.size === 1) {
      const rest = Array.from(activePointers.values())[0]
      lastPointerX = rest.x
      lastPointerY = rest.y
      dragging = true
      panDragging = false
    } else if (activePointers.size === 0) {
      dragging = false
      panDragging = false
    }
  }
  window.addEventListener('pointerup', endPointer)
  window.addEventListener('pointercancel', endPointer)

  // Aerial-camera zoom: mouse wheel / trackpad scroll / trackpad pinch.
  // Multiplicative so every notch feels responsive at any distance; works
  // anywhere over the scene while Aérea is active and the menu is closed.
  window.addEventListener(
    'wheel',
    (e) => {
      if (cameraMode !== 'orbit') return
      if (!hudMenu.hidden || !hudSubmenu.hidden) return
      const target = e.target as Element | null
      if (target && typeof target.closest === 'function' && target.closest('#hud-menu, #hud-submenu, #hud-backdrop')) return
      e.preventDefault()
      const unit = e.deltaMode === 1 ? 32 : e.deltaMode === 2 ? 360 : 1
      const raw = THREE.MathUtils.clamp(e.deltaY * unit, -320, 320)
      const factor = e.ctrlKey ? 0.0075 : 0.0022
      orbitDist = clampOrbitDist(orbitDist * Math.exp(raw * factor))
    },
    { passive: false }
  )

  // On-screen zoom buttons for Aérea mode (tap or press-and-hold)
  const zoomStep = (zoomIn: boolean) => {
    orbitDist = clampOrbitDist(orbitDist * (zoomIn ? 0.78 : 1.28))
  }
  const bindZoomButton = (btn: HTMLButtonElement, zoomIn: boolean) => {
    let startTimer: number | undefined
    let repeatTimer: number | undefined
    const stop = () => {
      if (startTimer !== undefined) window.clearTimeout(startTimer)
      if (repeatTimer !== undefined) window.clearInterval(repeatTimer)
      startTimer = undefined
      repeatTimer = undefined
      btn.classList.remove('active')
    }
    btn.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return
      e.preventDefault()
      audio.unlock()
      btn.classList.add('active')
      zoomStep(zoomIn)
      startTimer = window.setTimeout(() => {
        repeatTimer = window.setInterval(() => zoomStep(zoomIn), 55)
      }, 240)
    })
    btn.addEventListener('pointerup', stop)
    btn.addEventListener('pointerleave', stop)
    btn.addEventListener('pointercancel', stop)
    btn.addEventListener('click', (e) => {
      if (e.detail === 0) zoomStep(zoomIn) // keyboard activation (Enter/Space)
      btn.blur()
    })
  }
  bindZoomButton(zoomInBtn, true)
  bindZoomButton(zoomOutBtn, false)

  ps1DitherToggle.checked = true
  ps1QuantizeToggle.checked = true
  ps1SnapToggle.checked = true
  ps1DitherToggle.addEventListener('change', () => {
    ps1PostMat.uniforms.uDitherEnabled.value = ps1DitherToggle.checked ? 1.0 : 0.0
  })
  ps1QuantizeToggle.addEventListener('change', () => {
    ps1PostMat.uniforms.uQuantizeEnabled.value = ps1QuantizeToggle.checked ? 1.0 : 0.0
  })
  ps1SnapToggle.addEventListener('change', () => {
    ps1SnapWanted = ps1SnapToggle.checked
    syncPs1Snap()
  })
  postFxToggle.checked = true
  postFxToggle.addEventListener('change', () => {
    postFx.setEnabled(postFxToggle.checked)
  })

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    applyResolution()
  })

  // Initial mood & vehicle — reference configuration: Hora dorada + Chubasco
  // (Sunshower) + HD 1× + superficie húmeda + Bloom/Halation, March '13, and a
  // rotating start spot (see START_SPOTS above).
  postFx.setEnabled(postFxToggle.checked)
  applyWeatherMode('sunshower')
  applyTimeOfDay('golden')
  applySurfaceMode(surfaceMode)
  applyHdResMode('auto')
  vehicleElev = terrain.sampleY(vehicle.x, vehicle.z)
  vehiclePitch = computeSlopePitch(vehicle.x, vehicle.z, vehicle.yaw)
  activeVehicle.root.position.set(vehicle.x, vehicleElev, vehicle.z)
  activeVehicle.root.rotation.set(vehiclePitch, vehicle.yaw, 0)
  setVehicle('march')
  locationLabel.textContent = city.getStreetAt(vehicle.x, vehicle.z)
  snapCameraToVehicle()

  if (universidadWorld) {
    loaderStatus.textContent = 'Cargando río, ciclovía y árboles de Av. Universidad...'
    await universidadWorld.ready.catch(() => {})
    applyPs1VertexSnap(universidadWorld.group)
    universidadWorld.update(0, timeOfDay, vehicle.x, vehicle.z)
  }

  // Hide loader smoothly
  loaderFill.style.width = '100%'
  loaderStatus.textContent = '¡Listo! Usa WASD o flechas para recorrer Querétaro · Espacio para ¡ÁNIMO!'
  window.setTimeout(() => {
    loaderEl.classList.add('hidden')
    // Friendly welcoming "¡ÁNIMO!" bubble right after load
    window.setTimeout(() => {
      const bubble = document.createElement('div')
      bubble.className = 'shout-bubble'
      bubble.textContent = '¡ÁNIMO, QUERÉTARO!'
      bubble.style.left = `${window.innerWidth * 0.5}px`
      bubble.style.top = `${window.innerHeight * 0.44}px`
      shoutLayer.appendChild(bubble)
      window.setTimeout(() => bubble.remove(), 1700)
    }, 350)
  }, 260)

  // --- MAIN ANIMATION LOOP ---
  let prevTime = performance.now()
  let districtTimer = 0
  let lastBoundaryToastMs = -10000
  let boundaryHideTimer = 0
  const sunOffset = new THREE.Vector3()
  const desiredCam = new THREE.Vector3()
  const desiredTarget = new THREE.Vector3()
  const tmpCamFwd = new THREE.Vector3()
  const tmpSunUnit = new THREE.Vector3()
  const tmpSunWorld = new THREE.Vector3()

  function animate(now: number) {
    requestAnimationFrame(animate)
    const dt = Math.min(0.05, (now - prevTime) / 1000)
    prevTime = now
    const timeSec = now * 0.001

    // Read controls: in 'orbit' mode WASD/Arrows fly the free aerial camera while the vehicle stays parked
    const inFreeAerial = cameraMode === 'orbit'
    const panFwdInput = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)
    const panSideInput = (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0) - (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0)
    const boostInput = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const zoomInInput = keys.has('KeyE') || keys.has('Equal') || keys.has('NumpadAdd')
    const zoomOutInput = keys.has('KeyQ') || keys.has('Minus') || keys.has('NumpadSubtract')

    if (inFreeAerial) {
      if (zoomInInput || zoomOutInput) {
        const zoomDir = (zoomOutInput ? 1 : 0) - (zoomInInput ? 1 : 0)
        orbitDist = clampOrbitDist(orbitDist * Math.exp(zoomDir * 1.7 * dt))
      }
      if (panFwdInput !== 0 || panSideInput !== 0) {
        const panSpeed = Math.max(38, orbitDist * 1.25) * (boostInput ? 2.4 : 1.0)
        const camFwdX = -Math.sin(orbitYaw)
        const camFwdZ = -Math.cos(orbitYaw)
        const camRightX = Math.cos(orbitYaw)
        const camRightZ = -Math.sin(orbitYaw)
        let mvX = camFwdX * panFwdInput + camRightX * panSideInput
        let mvZ = camFwdZ * panFwdInput + camRightZ * panSideInput
        const mvLen = Math.hypot(mvX, mvZ) || 1
        mvX /= mvLen
        mvZ /= mvLen
        freeCamTarget.x = THREE.MathUtils.clamp(freeCamTarget.x + mvX * panSpeed * dt, -1855, 1940)
        freeCamTarget.z = THREE.MathUtils.clamp(freeCamTarget.z + mvZ * panSpeed * dt, -1100, 1240)
      }
      const targetGroundY = terrain.sampleY(freeCamTarget.x, freeCamTarget.z) + 3.0
      freeCamTarget.y = THREE.MathUtils.lerp(freeCamTarget.y, targetGroundY, Math.min(1, dt * 8.0))
    }

    const accelInput = inFreeAerial ? 0 : panFwdInput
    const steerInput = inFreeAerial ? 0 : -panSideInput
    const handbrake = !inFreeAerial && boostInput

    // Smooth steering
    const targetSteer = steerInput
    vehicle.steer = THREE.MathUtils.lerp(vehicle.steer, targetSteer, Math.min(1, dt * 11))

    // Punchy cruiser physics adapted per vehicle (QroBus heavier/wider, March & El Ánimo brisk!)
    const maxFwd = activeVehicle.maxSpeed
    const maxRev = activeVehicleId === 'qrobus' ? -10.0 : -14.0
    const accelRate = activeVehicleId === 'qrobus' ? 19.0 : 28.0
    let braking = false

    if (handbrake) {
      braking = true
      const decel = 52 * dt
      if (Math.abs(vehicle.speed) <= decel) vehicle.speed = 0
      else vehicle.speed -= Math.sign(vehicle.speed) * decel
    } else if (accelInput > 0) {
      if (vehicle.speed < 0) {
        braking = true
        vehicle.speed += 44 * dt
      } else {
        vehicle.speed = Math.min(maxFwd, vehicle.speed + accelRate * dt)
      }
    } else if (accelInput < 0) {
      if (vehicle.speed > 0.8) {
        braking = true
        vehicle.speed -= 46 * dt
      } else {
        vehicle.speed = Math.max(maxRev, vehicle.speed - 19.0 * dt)
      }
    } else {
      const drag = 7.5 * dt
      if (Math.abs(vehicle.speed) <= drag) vehicle.speed = 0
      else vehicle.speed -= Math.sign(vehicle.speed) * drag
    }

    // Turn rate scales cleanly with speed (slightly wider turning circle for QroBus)
    if (Math.abs(vehicle.speed) > 0.08) {
      const speedFactor = Math.min(1, Math.abs(vehicle.speed) / 6.0) * Math.max(0.34, 1 - Math.abs(vehicle.speed) / 72)
      const dirSign = vehicle.speed >= 0 ? 1 : -1
      const steerMult = activeVehicleId === 'qrobus' ? 1.65 : 2.25
      vehicle.yaw += vehicle.steer * steerMult * speedFactor * dirSign * dt
    }

    // Move along forward vector (-sin(yaw), -cos(yaw)) with sub-stepping + SOLID building, median & LIVE TRAFFIC collisions!
    const subSteps = Math.abs(vehicle.speed * dt) > 1.0 ? 2 : 1
    let hitBuilding = false
    let hitTraffic = false
    let hitBoundary = false
    const pRadius = activeVehicle.colliderRadius
    for (let s = 0; s < subSteps; s++) {
      const stepDt = dt / subSteps
      const nextX = vehicle.x - Math.sin(vehicle.yaw) * vehicle.speed * stepDt
      const nextZ = vehicle.z - Math.cos(vehicle.yaw) * vehicle.speed * stepDt
      const col = city.resolveCollision(nextX, nextZ, pRadius)
      const tCol = living.resolveTrafficCollision(col.x, col.z, pRadius)
      vehicle.x = tCol.x
      vehicle.z = tCol.z
      if (col.hit) hitBuilding = true
      if (col.hitBoundary) hitBoundary = true
      if (tCol.hit) hitTraffic = true
    }
    if (hitBoundary && now - lastBoundaryToastMs > 2200) {
      lastBoundaryToastMs = now
      boundaryToast.classList.add('visible')
      window.clearTimeout(boundaryHideTimer)
      boundaryHideTimer = window.setTimeout(() => {
        boundaryToast.classList.remove('visible')
      }, 2100)
    }
    if (hitTraffic) {
      if (Math.abs(vehicle.speed) > 3.5) {
        audio.playBump(Math.abs(vehicle.speed) / 25)
      }
      vehicle.speed *= 0.25
    } else if (hitBuilding) {
      vehicle.speed *= 0.72
    }

    if (vehicle.honkTimer > 0) {
      vehicle.honkTimer = Math.max(0, vehicle.honkTimer - dt)
    }

    // Real DEM elevation + sunken BQ trench offset (ramps/portals under the Calzada bridge)
    const terrainY = terrain.sampleY(vehicle.x, vehicle.z)
    vehicleBqOffset = bqElevation.update(vehicle.x, vehicle.z)
    vehicleElev = terrainY + vehicleBqOffset
    const targetPitch = vehicleBqOffset === 0 ? computeSlopePitch(vehicle.x, vehicle.z, vehicle.yaw) : 0
    vehiclePitch = THREE.MathUtils.lerp(vehiclePitch, targetPitch, Math.min(1, dt * 8))

    // Update active player vehicle mesh & animations
    activeVehicle.root.position.set(vehicle.x, vehicleElev, vehicle.z)
    activeVehicle.root.rotation.set(vehiclePitch, vehicle.yaw, 0)
    activeVehicle.update({
      dt,
      speed: vehicle.speed,
      steer: vehicle.steer,
      braking,
      honkTimer: vehicle.honkTimer,
      isNight: timeOfDay === 'night',
      isSunset: timeOfDay === 'sunset' || timeOfDay === 'golden',
      time: timeSec
    })

    // Keep shadow frustum & dynamic light pools centered on active camera focus (aerial target or player vehicle)
    const camFocusX = inFreeAerial ? freeCamTarget.x : vehicle.x
    const camFocusY = inFreeAerial ? freeCamTarget.y : vehicleElev
    const camFocusZ = inFreeAerial ? freeCamTarget.z : vehicle.z

    // Update living city (AI traffic, walking pedestrians, soaring birds), street life & drifting sky clouds
    living.update(dt, timeSec, vehicle.x, vehicle.z, timeOfDay)
    streetLife.update(dt, timeSec, timeOfDay)
    if (universidadWorld) universidadWorld.update(timeSec, timeOfDay, camFocusX, camFocusZ)
    skyMat.uniforms.uTime.value = timeSec

    audio.updateEngine(Math.abs(vehicle.speed), accelInput !== 0, activeVehicleId, timeOfDay, dt)

    if (timeOfDay === 'day') sunOffset.set(110, 128, 125) // Warm SE sun directly illuminating Los Arcos & Centro facades!
    else if (timeOfDay === 'golden') sunOffset.set(162, 82, -74) // Radiant ~23° ENE Golden Hour sun (visible disc, rays & flare!)
    else if (timeOfDay === 'sunset') sunOffset.set(-185, 28, 72) // Low warm sun for long dramatic dusk shadows
    else sunOffset.set(-60, 110, -75)

    // Move shadow light / pool nearest aqueduct lights only when focus shifts meaningfully
    const focusMoved =
      !Number.isFinite(lastShadowX) || Math.hypot(camFocusX - lastShadowX, camFocusZ - lastShadowZ) > 1.5
    if (focusMoved || shadowDirty) {
      sunLight.position.set(camFocusX + sunOffset.x, camFocusY + sunOffset.y, camFocusZ + sunOffset.z)
      sunLight.target.position.set(camFocusX, camFocusY, camFocusZ)
      sunLight.target.updateMatrixWorld()
      lastShadowX = camFocusX
      lastShadowZ = camFocusZ
      shadowDirty = true
    }
    ;(city as { updateLights?: (x: number, z: number) => void }).updateLights?.(camFocusX, camFocusZ)

    shadowFrameCounter++
    const periodicTrafficShadow = (!inFreeAerial || Math.abs(vehicle.speed) > 0.25) && shadowFrameCounter % 4 === 0
    if (shadowDirty || periodicTrafficShadow) {
      renderer.shadowMap.needsUpdate = true
      shadowDirty = false
      lastShadowUpdated = true
    } else {
      lastShadowUpdated = false
    }

    // Subtle drifting cloud-break sun modulation during Chubasco con claros (Sunshower)
    if (weatherMode === 'sunshower' && timeOfDay !== 'night') {
      const cloudPulse = THREE.MathUtils.clamp(
        0.96 + 0.08 * Math.sin(timeSec * 0.27) + 0.04 * Math.sin(timeSec * 0.61 + 1.4),
        0.84,
        1.08
      )
      sunLight.intensity = baseSunIntensity * cloudPulse
    } else {
      sunLight.intensity = baseSunIntensity
    }

    // Gently re-center manual chase drag when driving
    if (!dragging && Math.abs(vehicle.speed) > 1.5) {
      chaseLookOffset = THREE.MathUtils.lerp(chaseLookOffset, 0, Math.min(1, dt * 2.5))
    }

    // Camera modes
    const fwdX = -Math.sin(vehicle.yaw)
    const fwdZ = -Math.cos(vehicle.yaw)

    // Subtle dynamic FOV boost at high speed for brisk city cruising feel
    const targetFov = cameraMode === 'orbit' ? 54 : 56 + Math.min(10, Math.abs(vehicle.speed) * 0.22)
    if (Math.abs(camera.fov - targetFov) > 0.05) {
      camera.fov = THREE.MathUtils.lerp(camera.fov, targetFov, Math.min(1, dt * 6))
      camera.updateProjectionMatrix()
    }

    if (cameraMode === 'chase') {
      const lookYaw = vehicle.yaw + chaseLookOffset
      const dist = activeVehicle.chaseDistBase + Math.min(3.8, Math.abs(vehicle.speed) * 0.09)
      const height = activeVehicle.chaseHeightBase + Math.min(0.95, Math.abs(vehicle.speed) * 0.022)
      const cx = vehicle.x + Math.sin(lookYaw) * dist
      const cz = vehicle.z + Math.cos(lookYaw) * dist
      desiredCam.set(
        cx,
        clampTrenchCamY(cx, height + vehicleElev, cz),
        cz
      )
      desiredTarget.set(vehicle.x + fwdX * 6.5, 1.85 + vehicleElev, vehicle.z + fwdZ * 6.5)
      camPos.lerp(desiredCam, Math.min(1, dt * 6.5))
      camTarget.lerp(desiredTarget, Math.min(1, dt * 9.0))
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'front') {
      const lookYaw = vehicle.yaw + chaseLookOffset
      const frontDist = activeVehicle.chaseDistBase * 0.88 + Math.min(2.4, Math.abs(vehicle.speed) * 0.06)
      const frontH = activeVehicle.chaseHeightBase * 0.72
      const cx = vehicle.x - Math.sin(lookYaw) * frontDist
      const cz = vehicle.z - Math.cos(lookYaw) * frontDist
      desiredCam.set(cx, clampTrenchCamY(cx, frontH + vehicleElev, cz), cz)
      desiredTarget.set(vehicle.x, (activeVehicleId === 'qrobus' ? 1.75 : 1.15) + vehicleElev, vehicle.z)
      camPos.lerp(desiredCam, Math.min(1, dt * 7.5))
      camTarget.lerp(desiredTarget, Math.min(1, dt * 10.0))
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'hood') {
      camera.position.set(
        vehicle.x + fwdX * activeVehicle.hoodCamForward - Math.cos(vehicle.yaw) * 0.25,
        activeVehicle.hoodCamHeight + vehicleElev,
        vehicle.z + fwdZ * activeVehicle.hoodCamForward + Math.sin(vehicle.yaw) * 0.25
      )
      camera.lookAt(vehicle.x + fwdX * 26, activeVehicle.hoodCamHeight - 0.35 + vehicleElev, vehicle.z + fwdZ * 26)
      camPos.copy(camera.position)
    } else {
      // Free-roam city-wide aerial orbit camera centered on freeCamTarget
      const cx = freeCamTarget.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      const cz = freeCamTarget.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      const minY = terrain.sampleY(cx, cz) + 4.5
      desiredCam.set(cx, Math.max(minY, freeCamTarget.y + Math.sin(orbitPitch) * orbitDist), cz)
      desiredTarget.copy(freeCamTarget)
      camPos.lerp(desiredCam, Math.min(1, dt * 8))
      camTarget.lerp(desiredTarget, Math.min(1, dt * 10))
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    }

    if (debugFly) {
      camera.position.set(debugFly.x, debugFly.y, debugFly.z)
      camera.lookAt(debugFly.tx, debugFly.ty, debugFly.tz)
    }

    // Keep skyDome strictly centered on the active camera so distant horizon views never clip it
    skyDome.position.copy(camera.position)

    // GPU rain streaks + ground splashes (0 CPU particle loops, 0 draw calls when clear)
    if (weatherSystem) {
      const splashGroundY = inFreeAerial
        ? terrain.sampleY(camera.position.x, camera.position.z)
        : vehicleElev
      weatherSystem.update(
        dt,
        timeSec,
        camera.position,
        splashGroundY,
        weatherMode,
        timeOfDay,
        skyMat.uniforms.sunDir.value
      )
    }

    // Update HUD readouts & live minimap
    const kmh = Math.round(Math.abs(vehicle.speed) * 3.6)
    speedReadout.textContent = `${kmh} km/h`
    headingReadout.textContent = headingToCompass(vehicle.yaw)
    minimap.update(vehicle.x, vehicle.z, vehicle.yaw)
    drawBigMap()

    districtTimer += dt
    if (districtTimer > 0.25) {
      districtTimer = 0
      locationLabel.textContent = city.getStreetAt(camFocusX, camFocusZ)
    }

    renderer.info.reset()
    if (renderStyle === 'ps1') {
      renderer.setRenderTarget(ps1Target)
      renderer.clear()
      renderer.render(scene, camera)
      renderer.setRenderTarget(null)
      renderer.render(ps1PostScene, ps1PostCamera)
      lastFrameStats.postFxActive = false
    } else {
      // Project active sun position into UV screen space for solar corona, crepuscular rays & lens flare
      camera.getWorldDirection(tmpCamFwd)
      tmpSunUnit.copy(skyMat.uniforms.sunDir.value).normalize()
      const facingSun = tmpCamFwd.dot(tmpSunUnit)
      if (facingSun > 0.12 && (timeOfDay === 'golden' || timeOfDay === 'day')) {
        tmpSunWorld.copy(camera.position).addScaledVector(tmpSunUnit, 1200)
        const sunProj = tmpSunWorld.project(camera)
        const sx = sunProj.x * 0.5 + 0.5
        const sy = sunProj.y * 0.5 + 0.5
        const edgeX = THREE.MathUtils.clamp(1.0 - Math.max(0, Math.abs(sunProj.x) - 0.85) / 0.55, 0, 1)
        const edgeY = THREE.MathUtils.clamp(1.0 - Math.max(0, Math.abs(sunProj.y) - 0.85) / 0.55, 0, 1)
        const vis = THREE.MathUtils.smoothstep(facingSun, 0.15, 0.65) * edgeX * edgeY
        postFx.setSun(sx, sy, vis, timeSec)
      } else {
        postFx.setSun(0.5, 0.5, 0.0, timeSec)
      }
      lastFrameStats.postFxActive = postFx.willUseComposer()
      postFx.render()
    }
    lastFrameStats.calls = renderer.info.render.calls
    lastFrameStats.triangles = renderer.info.render.triangles
  }

  requestAnimationFrame(animate)
}

void init()

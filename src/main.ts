import * as THREE from 'three'
import './style.css'
import type { CameraMode, CityData, TeleportSpot, TimeOfDay } from './types'
import { createAnimoTruck } from './truck'
import { buildCity } from './city'
import { AnimoAudio } from './audio'
import { CityMinimap } from './minimap'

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

  loaderFill.style.width = '30%'
  loaderStatus.textContent = 'Descargando trazo real de Querétaro...'

  const resp = await fetch('./data/queretaro.json')
  if (!resp.ok) {
    loaderStatus.textContent = 'Error cargando datos de Querétaro.'
    return
  }
  const cityData = (await resp.json()) as CityData

  loaderFill.style.width = '68%'
  loaderStatus.textContent = 'Levantando 4,203 edificios y 74 arcos de cantera rosa...'

  // --- THREE.JS RENDERER & SCENE ---
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: true,
    powerPreference: 'high-performance'
  })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2))
  renderer.setSize(window.innerWidth, window.innerHeight)
  renderer.shadowMap.enabled = true
  renderer.shadowMap.type = THREE.PCFSoftShadowMap
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.08

  const scene = new THREE.Scene()
  scene.background = new THREE.Color('#b6d6ec')
  scene.fog = new THREE.FogExp2('#d8d2c7', 0.00072)

  const camera = new THREE.PerspectiveCamera(56, window.innerWidth / window.innerHeight, 0.35, 3200)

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
  scene.add(sunLight)
  scene.add(sunLight.target)

  // Subtle sky dome gradient
  const skyMat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    uniforms: {
      topColor: { value: new THREE.Color('#5a98cf') },
      bottomColor: { value: new THREE.Color('#efe4d4') }
    },
    vertexShader: `
      varying vec3 vWorldPos;
      void main() {
        vec4 wp = modelMatrix * vec4(position, 1.0);
        vWorldPos = wp.xyz;
        gl_Position = projectionMatrix * viewMatrix * wp;
      }
    `,
    fragmentShader: `
      uniform vec3 topColor;
      uniform vec3 bottomColor;
      varying vec3 vWorldPos;
      void main() {
        float h = clamp(normalize(vWorldPos).y * 1.45, 0.0, 1.0);
        gl_FragColor = vec4(mix(bottomColor, topColor, pow(h, 0.65)), 1.0);
      }
    `
  })
  const skyDome = new THREE.Mesh(new THREE.SphereGeometry(2600, 24, 16), skyMat)
  scene.add(skyDome)

  // Build Querétaro 3D City + El Ánimo's Yellow Tow-Truck Pickup
  const city = buildCity(cityData)
  scene.add(city.group)

  const truck = createAnimoTruck()
  scene.add(truck.root)

  const minimap = new CityMinimap(minimapCanvas, cityData)
  const audio = new AnimoAudio()

  // --- VERIFIED STREET TELEPORT SPOTS ---
  // Forward direction (dx, dz) maps to yaw = Math.atan2(-dx, -dz)
  const lm = cityData.landmarks
  const yawTo = (dx: number, dz: number) => Math.atan2(-dx, -dz)
  const SPOTS: Record<string, TeleportSpot> = {
    arcos: {
      id: 'arcos',
      label: 'Calzada de los Arcos · Acueducto',
      x: 984.7,
      z: -139.0,
      yaw: yawTo(66.0, -51.2) // Cruising NE alongside the soaring 23m arches toward Bernardo Quintana!
    },
    bq: {
      id: 'bq',
      label: 'Blvd. Bernardo Quintana · Bajo Los Arcos',
      x: lm.bernardo_quintana_arcos[0] + 18,
      z: lm.bernardo_quintana_arcos[1] + 22,
      yaw: yawTo(-8.9, -11.5) // Driving right underneath Los Arcos!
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
      x: -304.9,
      z: 734.6,
      yaw: yawTo(-95.7, 38.0)
    },
    mercado: {
      id: 'mercado',
      label: 'Mercado de la Cruz · Barrio de la Cruz',
      x: -61.1,
      z: -632.3,
      yaw: yawTo(-71.0, 7.2)
    }
  }

  // --- VEHICLE STATE ---
  const vehicle = {
    x: SPOTS.arcos.x,
    z: SPOTS.arcos.z,
    yaw: SPOTS.arcos.yaw,
    speed: 0,
    steer: 0,
    honkTimer: 0
  }

  let cameraMode: CameraMode = 'chase'
  let timeOfDay: TimeOfDay = 'day'
  let phraseIdx = 0

  // Orbit / drag camera state
  let orbitYaw = vehicle.yaw + 0.42
  let orbitPitch = 0.48
  let orbitDist = 64
  let chaseLookOffset = 0
  let dragging = false
  let lastPointerX = 0
  let lastPointerY = 0

  // Input state
  const keys = new Set<string>()

  let lastShoutMs = 0
  const triggerAnimoShout = () => {
    const nowMs = performance.now()
    if (nowMs - lastShoutMs < 140) return
    lastShoutMs = nowMs

    vehicle.honkTimer = 1.85

    // Spawn floating comic ¡ÁNIMO! speech bubble directly above the truck
    const bubble = document.createElement('div')
    bubble.className = 'shout-bubble'
    bubble.textContent = SHOUT_PHRASES[phraseIdx % SHOUT_PHRASES.length]
    phraseIdx++

    let sx = window.innerWidth * 0.5
    let sy = window.innerHeight * 0.44
    if (cameraMode === 'orbit') {
      const worldTop = new THREE.Vector3(vehicle.x, 3.2, vehicle.z)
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
      audio.playHorn()
    } catch {
      // Ignore autoplay restrictions in headless browsers
    }
  }

  const applyTimeOfDay = (mode: TimeOfDay) => {
    timeOfDay = mode
    document.body.classList.toggle('theme-night', mode === 'night')

    if (mode === 'day') {
      skyMat.uniforms.topColor.value.set('#4e8ec9')
      skyMat.uniforms.bottomColor.value.set('#efe3d2')
      scene.fog = new THREE.FogExp2('#dcd3c7', 0.00058)
      hemiLight.color.set('#e8f2ff')
      hemiLight.groundColor.set('#9c7c63')
      hemiLight.intensity = 1.02
      sunLight.color.set('#fff3db')
      sunLight.intensity = 2.25
      renderer.toneMappingExposure = 1.08
      city.buildingMat.emissiveIntensity = 0
      city.lampGlowMat.emissiveIntensity = 0.1
      city.aqueductGlowMat.emissiveIntensity = 0
      for (const l of city.aqueductLights) l.intensity = 0
    } else if (mode === 'sunset') {
      skyMat.uniforms.topColor.value.set('#383e6e')
      skyMat.uniforms.bottomColor.value.set('#f09562')
      scene.fog = new THREE.FogExp2('#d68b6c', 0.00072)
      hemiLight.color.set('#ffbc8c')
      hemiLight.groundColor.set('#6b483d')
      hemiLight.intensity = 0.92
      sunLight.color.set('#ff9954')
      sunLight.intensity = 2.2
      renderer.toneMappingExposure = 1.04
      city.buildingMat.emissiveIntensity = 0.52
      city.lampGlowMat.emissiveIntensity = 1.6
      city.aqueductGlowMat.emissiveIntensity = 1.6
      for (const l of city.aqueductLights) l.intensity = 55
    } else {
      // Night — illuminated Los Arcos & warm Centro Histórico windows!
      skyMat.uniforms.topColor.value.set('#0e1630')
      skyMat.uniforms.bottomColor.value.set('#252f52')
      scene.fog = new THREE.FogExp2('#19213c', 0.00074)
      hemiLight.color.set('#6a85c4')
      hemiLight.groundColor.set('#2a2634')
      hemiLight.intensity = 0.92
      sunLight.color.set('#9fc0f5')
      sunLight.intensity = 0.95
      renderer.toneMappingExposure = 1.18
      city.buildingMat.emissiveIntensity = 1.15
      city.lampGlowMat.emissiveIntensity = 2.8
      city.aqueductGlowMat.emissiveIntensity = 2.8
      for (const l of city.aqueductLights) l.intensity = 155
    }
  }

  // Camera tracking vectors (initialized early so teleportTo can snap cleanly)
  const camPos = new THREE.Vector3(
    vehicle.x + Math.sin(vehicle.yaw) * 10,
    4.6,
    vehicle.z + Math.cos(vehicle.yaw) * 10
  )
  const camTarget = new THREE.Vector3(vehicle.x, 1.8, vehicle.z)

  const snapCameraToVehicle = () => {
    const fwdX = -Math.sin(vehicle.yaw)
    const fwdZ = -Math.cos(vehicle.yaw)
    if (cameraMode === 'chase') {
      camPos.set(vehicle.x + Math.sin(vehicle.yaw) * 9.6, 4.2, vehicle.z + Math.cos(vehicle.yaw) * 9.6)
      camTarget.set(vehicle.x + fwdX * 6.5, 1.85, vehicle.z + fwdZ * 6.5)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'orbit') {
      camPos.set(
        vehicle.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist,
        Math.max(4, Math.sin(orbitPitch) * orbitDist),
        vehicle.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      )
      camTarget.set(vehicle.x, 3.0, vehicle.z)
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    }
  }

  const teleportTo = (spotId: string) => {
    const s = SPOTS[spotId]
    if (!s) return
    vehicle.x = s.x
    vehicle.z = s.z
    vehicle.yaw = s.yaw
    vehicle.speed = 0
    vehicle.steer = 0
    chaseLookOffset = 0
    orbitYaw = s.yaw + 0.45
    truck.root.position.set(vehicle.x, 0, vehicle.z)
    truck.root.rotation.y = vehicle.yaw
    snapCameraToVehicle()
    locationLabel.textContent = s.label

    document.querySelectorAll<HTMLButtonElement>('.spot-chip').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.spot === spotId)
    })
  }

  const setCameraMode = (mode: CameraMode) => {
    cameraMode = mode
    if (mode === 'orbit') {
      orbitYaw = vehicle.yaw + 0.45
      orbitPitch = 0.45
      orbitDist = 52
    }
    document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.cam === mode)
    })
  }

  // --- UI EVENT BINDINGS ---
  document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const t = btn.dataset.time as TimeOfDay
      applyTimeOfDay(t)
      document.querySelectorAll<HTMLButtonElement>('[data-time]').forEach((b) => {
        b.classList.toggle('active', b === btn)
      })
    })
  })

  document.querySelectorAll<HTMLButtonElement>('[data-cam]').forEach((btn) => {
    btn.addEventListener('click', () => {
      setCameraMode(btn.dataset.cam as CameraMode)
    })
  })

  document.querySelectorAll<HTMLButtonElement>('.spot-chip').forEach((btn) => {
    btn.addEventListener('click', () => {
      audio.unlock()
      teleportTo(btn.dataset.spot || 'arcos')
    })
  })

  const animoBtn = document.getElementById('btn-animo')!
  animoBtn.addEventListener('pointerdown', (e) => {
    e.stopPropagation()
    triggerAnimoShout()
  })
  animoBtn.addEventListener('click', (e) => {
    e.stopPropagation()
    triggerAnimoShout()
  })

  const audioBtn = document.getElementById('btn-audio')!
  const audioWaves = document.getElementById('audio-waves')!
  audioBtn.addEventListener('click', () => {
    audio.unlock()
    const nextMuted = !audio.isMuted()
    audio.setMuted(nextMuted)
    audioBtn.classList.toggle('muted', nextMuted)
    audioWaves.style.opacity = nextMuted ? '0.2' : '1'
  })

  // Keyboard listeners
  window.addEventListener('keydown', (e) => {
    const code = e.code
    if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(code)) {
      e.preventDefault()
    }
    audio.unlock()
    keys.add(code)

    if (code === 'KeyH' && !e.repeat) {
      triggerAnimoShout()
    } else if (code === 'KeyC' && !e.repeat) {
      const order: CameraMode[] = ['chase', 'hood', 'orbit']
      setCameraMode(order[(order.indexOf(cameraMode) + 1) % order.length])
    } else if (code === 'KeyR' && !e.repeat) {
      teleportTo('arcos')
    }
  })

  window.addEventListener('keyup', (e) => {
    keys.delete(e.code)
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

  // Pointer drag for camera look / aerial orbit
  canvas.addEventListener('pointerdown', (e) => {
    dragging = true
    lastPointerX = e.clientX
    lastPointerY = e.clientY
  })
  window.addEventListener('pointermove', (e) => {
    if (!dragging) return
    const dx = e.clientX - lastPointerX
    const dy = e.clientY - lastPointerY
    lastPointerX = e.clientX
    lastPointerY = e.clientY
    if (cameraMode === 'orbit') {
      orbitYaw -= dx * 0.0065
      orbitPitch = THREE.MathUtils.clamp(orbitPitch + dy * 0.005, 0.14, 1.38)
    } else if (cameraMode === 'chase') {
      chaseLookOffset = THREE.MathUtils.clamp(chaseLookOffset - dx * 0.006, -1.6, 1.6)
    }
  })
  window.addEventListener('pointerup', () => {
    dragging = false
  })
  canvas.addEventListener(
    'wheel',
    (e) => {
      if (cameraMode === 'orbit') {
        orbitDist = THREE.MathUtils.clamp(orbitDist + e.deltaY * 0.08, 14, 240)
      }
    },
    { passive: true }
  )

  window.addEventListener('resize', () => {
    camera.aspect = window.innerWidth / window.innerHeight
    camera.updateProjectionMatrix()
    renderer.setSize(window.innerWidth, window.innerHeight)
  })

  // Initial mood & camera snap
  applyTimeOfDay('day')
  truck.root.position.set(vehicle.x, 0, vehicle.z)
  truck.root.rotation.y = vehicle.yaw
  snapCameraToVehicle()

  // Hide loader smoothly
  loaderFill.style.width = '100%'
  loaderStatus.textContent = '¡Listo! Presiona W o ↑ para recorrer Querétaro'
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
  const sunOffset = new THREE.Vector3()
  const desiredCam = new THREE.Vector3()
  const desiredTarget = new THREE.Vector3()

  function animate(now: number) {
    requestAnimationFrame(animate)
    const dt = Math.min(0.05, (now - prevTime) / 1000)
    prevTime = now
    const timeSec = now * 0.001

    // Read controls
    const accelInput = (keys.has('KeyW') || keys.has('ArrowUp') ? 1 : 0) - (keys.has('KeyS') || keys.has('ArrowDown') ? 1 : 0)
    const steerInput = (keys.has('KeyA') || keys.has('ArrowLeft') ? 1 : 0) - (keys.has('KeyD') || keys.has('ArrowRight') ? 1 : 0)
    const handbrake = keys.has('Space')

    // Smooth steering
    const targetSteer = steerInput
    vehicle.steer = THREE.MathUtils.lerp(vehicle.steer, targetSteer, Math.min(1, dt * 10))

    // Longitudinal physics (max ~82 km/h = 23 m/s, reverse ~25 km/h = -7 m/s)
    const maxFwd = 23.0
    const maxRev = -7.5
    let braking = false

    if (handbrake) {
      braking = true
      const decel = 26 * dt
      if (Math.abs(vehicle.speed) <= decel) vehicle.speed = 0
      else vehicle.speed -= Math.sign(vehicle.speed) * decel
    } else if (accelInput > 0) {
      if (vehicle.speed < 0) {
        braking = true
        vehicle.speed += 24 * dt
      } else {
        vehicle.speed = Math.min(maxFwd, vehicle.speed + 14.5 * dt)
      }
    } else if (accelInput < 0) {
      if (vehicle.speed > 0.6) {
        braking = true
        vehicle.speed -= 26 * dt
      } else {
        vehicle.speed = Math.max(maxRev, vehicle.speed - 11.5 * dt)
      }
    } else {
      // Natural rolling resistance
      const drag = 5.2 * dt
      if (Math.abs(vehicle.speed) <= drag) vehicle.speed = 0
      else vehicle.speed -= Math.sign(vehicle.speed) * drag
    }

    // Turn rate scales cleanly with speed (responsive at city speeds, stable at high speed)
    if (Math.abs(vehicle.speed) > 0.08) {
      const speedFactor = Math.min(1, Math.abs(vehicle.speed) / 5.5) * (1 - Math.abs(vehicle.speed) / 48)
      const dirSign = vehicle.speed >= 0 ? 1 : -1
      vehicle.yaw += vehicle.steer * 2.15 * speedFactor * dirSign * dt
    }

    // Move along forward vector (-sin(yaw), -cos(yaw))
    const nextX = vehicle.x - Math.sin(vehicle.yaw) * vehicle.speed * dt
    const nextZ = vehicle.z - Math.cos(vehicle.yaw) * vehicle.speed * dt

    const col = city.resolveCollision(nextX, nextZ, 1.45)
    vehicle.x = col.x
    vehicle.z = col.z
    if (col.hit) {
      vehicle.speed *= 0.62
    }

    if (vehicle.honkTimer > 0) {
      vehicle.honkTimer = Math.max(0, vehicle.honkTimer - dt)
    }

    // Update El Ánimo's yellow truck mesh & animations
    truck.root.position.set(vehicle.x, 0, vehicle.z)
    truck.root.rotation.y = vehicle.yaw
    truck.update({
      dt,
      speed: vehicle.speed,
      steer: vehicle.steer,
      braking,
      honkTimer: vehicle.honkTimer,
      isNight: timeOfDay === 'night',
      isSunset: timeOfDay === 'sunset',
      time: timeSec
    })

    audio.updateEngine(Math.abs(vehicle.speed), accelInput !== 0)

    // Keep shadow frustum & sky dome centered on truck for crisp shadows everywhere in Querétaro
    skyDome.position.set(vehicle.x, 0, vehicle.z)
    if (timeOfDay === 'day') sunOffset.set(85, 130, 65)
    else if (timeOfDay === 'sunset') sunOffset.set(-145, 34, 48)
    else sunOffset.set(-60, 110, -75)

    sunLight.position.set(vehicle.x + sunOffset.x, sunOffset.y, vehicle.z + sunOffset.z)
    sunLight.target.position.set(vehicle.x, 0, vehicle.z)
    sunLight.target.updateMatrixWorld()

    // Gently re-center manual chase drag when driving
    if (!dragging && Math.abs(vehicle.speed) > 1.5) {
      chaseLookOffset = THREE.MathUtils.lerp(chaseLookOffset, 0, Math.min(1, dt * 2.5))
    }

    // Camera modes
    const fwdX = -Math.sin(vehicle.yaw)
    const fwdZ = -Math.cos(vehicle.yaw)

    if (cameraMode === 'chase') {
      const lookYaw = vehicle.yaw + chaseLookOffset
      const dist = 9.4 + Math.min(3.0, Math.abs(vehicle.speed) * 0.12)
      const height = 4.15 + Math.min(0.8, Math.abs(vehicle.speed) * 0.03)
      desiredCam.set(
        vehicle.x + Math.sin(lookYaw) * dist,
        height,
        vehicle.z + Math.cos(lookYaw) * dist
      )
      desiredTarget.set(vehicle.x + fwdX * 6.5, 1.85, vehicle.z + fwdZ * 6.5)
      camPos.lerp(desiredCam, Math.min(1, dt * 6.5))
      camTarget.lerp(desiredTarget, Math.min(1, dt * 9.0))
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    } else if (cameraMode === 'hood') {
      // Right from the cabin / hood view looking over the yellow checkered hood!
      camera.position.set(vehicle.x + fwdX * 0.15 - Math.cos(vehicle.yaw) * 0.25, 1.82, vehicle.z + fwdZ * 0.15 + Math.sin(vehicle.yaw) * 0.25)
      camera.lookAt(vehicle.x + fwdX * 26, 1.45, vehicle.z + fwdZ * 26)
      camPos.copy(camera.position)
    } else {
      // Free aerial orbit view around the truck
      desiredCam.set(
        vehicle.x + Math.sin(orbitYaw) * Math.cos(orbitPitch) * orbitDist,
        Math.max(4, Math.sin(orbitPitch) * orbitDist),
        vehicle.z + Math.cos(orbitYaw) * Math.cos(orbitPitch) * orbitDist
      )
      desiredTarget.set(vehicle.x, 3.0, vehicle.z)
      camPos.lerp(desiredCam, Math.min(1, dt * 8))
      camTarget.lerp(desiredTarget, Math.min(1, dt * 10))
      camera.position.copy(camPos)
      camera.lookAt(camTarget)
    }

    // Update HUD readouts & live minimap
    const kmh = Math.round(Math.abs(vehicle.speed) * 3.6)
    speedReadout.textContent = `${kmh} km/h`
    headingReadout.textContent = headingToCompass(vehicle.yaw)
    minimap.update(vehicle.x, vehicle.z, vehicle.yaw)

    districtTimer += dt
    if (districtTimer > 0.35) {
      districtTimer = 0
      locationLabel.textContent = city.getNearestDistrict(vehicle.x, vehicle.z)
    }

    renderer.render(scene, camera)
  }

  requestAnimationFrame(animate)
}

void init()

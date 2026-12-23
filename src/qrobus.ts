import * as THREE from 'three'
import type { PlayerVehicle, VehicleUpdateOpts } from './types'
import { loadPs1Glb } from './glbLoader'

function makeTex(
  w: number,
  h: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const c = document.createElement('canvas')
  c.width = w
  c.height = h
  const ctx = c.getContext('2d')!
  draw(ctx, w, h)
  const tex = new THREE.CanvasTexture(c)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function createQrobusFlankTex(): THREE.CanvasTexture {
  return makeTex(1024, 320, (ctx, w, h) => {
    // Exact QroBus Urbanuss Pluss livery from user's photos (shot_06, shot_07, shot_08!)
    ctx.fillStyle = '#1494eb'
    ctx.fillRect(0, 0, w, h)

    // Upper glossy black window surround
    ctx.fillStyle = '#13181e'
    ctx.fillRect(16, 16, w - 32, 165)

    // Cyan/teal sweeping lower wave
    ctx.fillStyle = '#22b89a'
    ctx.beginPath()
    ctx.moveTo(0, 212)
    ctx.quadraticCurveTo(360, 148, 690, 224)
    ctx.lineTo(w, 192)
    ctx.lineTo(w, h - 24)
    ctx.lineTo(0, h - 24)
    ctx.closePath()
    ctx.fill()

    // Iconic pink/magenta, white & gold concentric geometric Qrobús arch rings!
    const drawRing = (cx: number, r: number, color: string, lw: number) => {
      ctx.strokeStyle = color
      ctx.lineWidth = lw
      ctx.beginPath()
      ctx.arc(cx, h - 24, r, Math.PI, 0)
      ctx.stroke()
    }
    drawRing(245, 118, '#ffffff', 10)
    drawRing(245, 100, '#e62e8a', 18)
    drawRing(245, 76, '#22b89a', 14)

    drawRing(740, 110, '#ffffff', 10)
    drawRing(740, 90, '#f2b705', 18)
    drawRing(740, 68, '#1494eb', 14)

    // Smoked glass windows with crisp mullions
    ctx.fillStyle = '#1e2c3a'
    for (let x = 36; x < w - 58; x += 116) {
      ctx.fillRect(x, 30, 96, 122)
    }

    // Center "qro Bus" logo
    ctx.font = '900 58px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#2eb8e6'; ctx.fillText('q', 416, 250)
    ctx.fillStyle = '#38d39f'; ctx.fillText('r', 452, 250)
    ctx.fillStyle = '#f02d8c'; ctx.fillText('o', 494, 250)
    ctx.fillStyle = '#f4f7fa'; ctx.font = '700 50px "Plus Jakarta Sans", sans-serif'
    ctx.fillText('Bus', 576, 250)

    // Unit ID "63006" near front door & gold accent bar
    ctx.fillStyle = '#f2b705'
    ctx.fillRect(w - 224, 34, 24, 232)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 24px monospace'
    ctx.fillText('63006', w - 120, 198)

    // Sky-blue bottom skirt stripe
    ctx.fillStyle = '#0e7fd1'
    ctx.fillRect(0, h - 24, w, 24)
  })
}

function createQrobusRearTex(): THREE.CanvasTexture {
  return makeTex(384, 384, (ctx, w, h) => {
    ctx.fillStyle = '#1494eb'
    ctx.fillRect(0, 0, w, h)
    // Dark rear glass
    ctx.fillStyle = '#16202a'
    ctx.fillRect(28, 34, w - 56, 128)
    // Teal/pink/white geometric Qrobús rear badge panel
    ctx.fillStyle = '#22b89a'
    ctx.fillRect(0, 186, w, 92)
    ctx.font = '900 50px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#ffffff'
    ctx.fillText('qro Bus', w / 2, 246)
    ctx.font = '700 22px monospace'
    ctx.fillText('63006 · C-21', w / 2, 306)
    // Plate
    ctx.fillStyle = '#f4f6f8'
    ctx.fillRect(w / 2 - 58, 326, 116, 40)
    ctx.fillStyle = '#1e242c'
    ctx.font = '800 20px monospace'
    ctx.fillText('A-542-Q', w / 2, 353)
  })
}

function createLedDestTex(): THREE.CanvasTexture {
  return makeTex(512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#12100e'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffb81c'
    ctx.font = '800 32px monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('C-21  ALAMEDA · LOS ARCOS', w / 2, h / 2 + 2)
  })
}

function buildBusWheel(): THREE.Group {
  const w = new THREE.Group()
  const tireMat = new THREE.MeshStandardMaterial({ color: 0x191b1f, roughness: 0.88 })
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xcfd6dd, roughness: 0.32, metalness: 0.65 })
  const hubMat = new THREE.MeshStandardMaterial({ color: 0x262a30, roughness: 0.55 })

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.46, 0.46, 0.28, 22), tireMat)
  tire.rotation.z = Math.PI / 2
  tire.castShadow = true
  w.add(tire)

  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.27, 0.29, 18), rimMat)
  rim.rotation.z = Math.PI / 2
  w.add(rim)

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.305, 12), hubMat)
  hub.rotation.z = Math.PI / 2
  w.add(hub)
  return w
}

/**
 * Playable Querétaro Qrobús (Urbanuss Pluss — Unit 63006!)
 * Rounded aerodynamic nose, full QroBus livery, Yakima front bike rack, LED destination display,
 * roof AC units, spinning steering wheels & high panoramic bus cabin camera!
 */
export function createPlayableQroBus(): PlayerVehicle {
  const root = new THREE.Group()
  const bodyGroup = new THREE.Group()
  root.add(bodyGroup)
  const proceduralBody = new THREE.Group()
  bodyGroup.add(proceduralBody)
  const proceduralWheelsGroup = new THREE.Group()
  root.add(proceduralWheelsGroup)

  const skyBlue = new THREE.MeshPhysicalMaterial({
    color: 0x1494eb,
    roughness: 0.28,
    metalness: 0.24,
    clearcoat: 0.65
  })
  const darkMetal = new THREE.MeshStandardMaterial({ color: 0x181c22, roughness: 0.58, metalness: 0.35 })
  const whiteTrim = new THREE.MeshStandardMaterial({ color: 0xf4f7fa, roughness: 0.35 })
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x15222d,
    roughness: 0.08,
    metalness: 0.18,
    transparent: true,
    opacity: 0.72,
    clearcoat: 0.9
  })

  // Smooth rounded modern bus body (ExtrudeGeometry side profile with beveled corners!)
  const s = new THREE.Shape()
  s.moveTo(-4.55, 0.44)
  s.quadraticCurveTo(-4.82, 0.64, -4.76, 1.48)
  s.bezierCurveTo(-4.68, 2.65, -4.45, 3.16, -3.72, 3.24)
  s.lineTo(4.05, 3.24)
  s.quadraticCurveTo(4.64, 3.18, 4.66, 2.48)
  s.lineTo(4.66, 0.64)
  s.quadraticCurveTo(4.62, 0.44, 4.32, 0.44)
  s.closePath()

  const shellGeo = new THREE.ExtrudeGeometry(s, {
    depth: 2.28,
    bevelEnabled: true,
    bevelThickness: 0.14,
    bevelSize: 0.06,
    bevelSegments: 5,
    curveSegments: 18
  })
  shellGeo.translate(0, 0, -1.14)
  shellGeo.rotateY(-Math.PI / 2)
  shellGeo.computeVertexNormals()

  const shell = new THREE.Mesh(shellGeo, skyBlue)
  shell.castShadow = true
  shell.receiveShadow = true
  proceduralBody.add(shell)

  // Full authentic Qrobús livery panels on both sides + rear face
  const flankMat = new THREE.MeshStandardMaterial({ map: createQrobusFlankTex(), roughness: 0.3 })
  for (const sx of [-1.29, 1.29]) {
    const flank = new THREE.Mesh(new THREE.PlaneGeometry(8.8, 2.52), flankMat)
    flank.position.set(sx, 1.78, 0.02)
    flank.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2
    proceduralBody.add(flank)
  }

  const rearFace = new THREE.Mesh(
    new THREE.PlaneGeometry(2.38, 2.52),
    new THREE.MeshStandardMaterial({ map: createQrobusRearTex(), roughness: 0.34 })
  )
  rearFace.position.set(0, 1.82, 4.74)
  proceduralBody.add(rearFace)

  // Curved panoramic black front windshield (-Z) + twin wipers + glowing amber LED destination sign!
  const frontGlass = new THREE.Mesh(new THREE.BoxGeometry(2.3, 1.85, 0.14), glassMat)
  frontGlass.position.set(0, 2.04, -4.64)
  frontGlass.rotation.x = 0.12
  proceduralBody.add(frontGlass)

  for (const wx of [-0.45, 0.45]) {
    const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.92, 0.03), darkMetal)
    wiper.position.set(wx, 1.9, -4.74)
    wiper.rotation.z = wx < 0 ? -0.18 : 0.18
    proceduralBody.add(wiper)
  }

  const ledMat = new THREE.MeshStandardMaterial({
    map: createLedDestTex(),
    emissive: 0xffb300,
    emissiveMap: createLedDestTex(),
    emissiveIntensity: 1.4
  })
  const ledBoard = new THREE.Mesh(new THREE.PlaneGeometry(1.88, 0.24), ledMat)
  ledBoard.position.set(0, 2.98, -4.55)
  ledBoard.rotation.y = Math.PI
  proceduralBody.add(ledBoard)

  // White smile trim & iconic black Yakima front bicycle rack (shot_07!)
  const frontSmile = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.4, 0.16), whiteTrim)
  frontSmile.position.set(0, 0.9, -4.73)
  proceduralBody.add(frontSmile)

  const bikeRackBase = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.14, 0.56), darkMetal)
  bikeRackBase.position.set(0, 0.72, -5.04)
  proceduralBody.add(bikeRackBase)
  const bikeRackFrame = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.68, 0.06), darkMetal)
  bikeRackFrame.position.set(0, 1.06, -5.2)
  proceduralBody.add(bikeRackFrame)

  // Roof A/C pod & tall side mirrors
  const acPod = new THREE.Mesh(new THREE.BoxGeometry(1.85, 0.28, 3.6), whiteTrim)
  acPod.position.set(0, 3.42, 0.35)
  acPod.castShadow = true
  proceduralBody.add(acPod)

  for (const sx of [-1, 1]) {
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.05, 0.06), darkMetal)
    arm.position.set(sx * 1.38, 2.42, -4.45)
    proceduralBody.add(arm)
    const mirror = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.36, 0.16), darkMetal)
    mirror.position.set(sx * 1.54, 2.26, -4.45)
    proceduralBody.add(mirror)
  }

  // Headlights & brake lights
  const headlightGlows: THREE.Mesh[] = []
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff0c8, emissiveIntensity: 0.4 })
  const brakeLights: THREE.Mesh[] = []
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xd41616, emissive: 0xc20000, emissiveIntensity: 0.45 })

  for (const sx of [-0.94, 0.94]) {
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 8), hlMat.clone())
    hl.scale.set(1.3, 0.75, 0.8)
    hl.position.set(sx, 0.78, -4.78)
    proceduralBody.add(hl)
    headlightGlows.push(hl)

    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.56, 0.08), tlMat.clone())
    tl.position.set(sx * 1.08, 1.08, 4.74)
    proceduralBody.add(tl)
    brakeLights.push(tl)
  }

  // Steering front wheels & heavy rear wheels
  const frontLeftPivot = new THREE.Group()
  frontLeftPivot.position.set(-1.14, 0.46, -2.75)
  const wFL = buildBusWheel()
  frontLeftPivot.add(wFL)
  proceduralWheelsGroup.add(frontLeftPivot)

  const frontRightPivot = new THREE.Group()
  frontRightPivot.position.set(1.14, 0.46, -2.75)
  const wFR = buildBusWheel()
  frontRightPivot.add(wFR)
  proceduralWheelsGroup.add(frontRightPivot)

  const wRL = buildBusWheel()
  wRL.position.set(-1.14, 0.46, 2.55)
  proceduralWheelsGroup.add(wRL)

  const wRR = buildBusWheel()
  wRR.position.set(1.14, 0.46, 2.55)
  proceduralWheelsGroup.add(wRR)

  const wheels = [wFL, wFR, wRL, wRR]
  const glbSteerPivots: THREE.Group[] = []
  const glbWheels: THREE.Object3D[] = []
  let glbHeadlightMats: THREE.MeshStandardMaterial[] = []
  let glbTaillightMats: THREE.MeshStandardMaterial[] = []
  let glbAmberMats: THREE.MeshStandardMaterial[] = []
  let glbRouteSignMats: THREE.MeshStandardMaterial[] = []
  let glbXmasMats: THREE.MeshStandardMaterial[] = []

  // Swap in Blender-exported QroBus Navideño GLB cleanly once loaded (procedural stays as fallback)
  loadPs1Glb('./models/qrobus_navideno.glb', { cloneMaterials: true })
    .then((loaded) => {
      loaded.scene.updateMatrixWorld(true)
      const glbWheelsRoot = new THREE.Group()
      root.add(glbWheelsRoot)

      const reparentWheel = (w: THREE.Object3D, steerable: boolean) => {
        const localPos = new THREE.Vector3()
        w.getWorldPosition(localPos)
        loaded.scene.worldToLocal(localPos)
        if (steerable) {
          const pivot = new THREE.Group()
          pivot.position.copy(localPos)
          w.position.set(0, 0, 0)
          pivot.add(w)
          glbWheelsRoot.add(pivot)
          glbSteerPivots.push(pivot)
        } else {
          w.position.copy(localPos)
          glbWheelsRoot.add(w)
        }
        glbWheels.push(w)
      }
      for (const fw of loaded.frontWheels) reparentWheel(fw, true)
      for (const rw of loaded.rearWheels) reparentWheel(rw, false)

      glbHeadlightMats = loaded.findMaterials((n) => n === 'Mat_Headlight')
      glbTaillightMats = loaded.findMaterials((n) => n === 'Mat_Taillight')
      glbAmberMats = loaded.findMaterials((n) => n === 'Mat_AmberLight')
      glbRouteSignMats = loaded.findMaterials((n) => n === 'Mat_RouteSign')
      glbXmasMats = loaded.findMaterials((n) => n.startsWith('Mat_XmasLights'))

      bodyGroup.add(loaded.scene)
      proceduralBody.visible = false
      proceduralWheelsGroup.visible = false
    })
    .catch(() => {
      // Keep procedural fallback silently if GLB fails to fetch
    })

  // Dynamic headlight spotlights
  const makeSpot = (x: number) => {
    const spot = new THREE.SpotLight(0xf6f9ff, 0, 68, Math.PI / 4.5, 0.5, 1.25)
    spot.position.set(x, 0.82, -4.85)
    const target = new THREE.Object3D()
    target.position.set(x * 1.2, 0.12, -24)
    bodyGroup.add(target)
    spot.target = target
    bodyGroup.add(spot)
    return spot
  }
  const hlLeft = makeSpot(-0.9)
  const hlRight = makeSpot(0.9)

  const update = ({ dt, speed, steer, braking, honkTimer, isNight, isSunset, time }: VehicleUpdateOpts) => {
    frontLeftPivot.rotation.y = steer * 0.48
    frontRightPivot.rotation.y = steer * 0.48
    for (const p of glbSteerPivots) p.rotation.y = steer * 0.48
    const spin = -(speed * dt) / 0.46
    for (const w of wheels) w.rotation.x += spin
    for (const w of glbWheels) w.rotation.x += spin

    const idleVib = Math.sin(time * 26) * 0.003
    const honkHop = honkTimer > 0 ? Math.abs(Math.sin(honkTimer * 12)) * 0.035 : 0
    bodyGroup.position.y = idleVib + honkHop

    const targetRoll = THREE.MathUtils.clamp(-steer * speed * 0.008, -0.06, 0.06)
    const targetPitch = braking ? 0.025 : THREE.MathUtils.clamp(-speed * 0.001, -0.02, 0.015)
    bodyGroup.rotation.z = THREE.MathUtils.lerp(bodyGroup.rotation.z, targetRoll, Math.min(1, dt * 6))
    bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, targetPitch, Math.min(1, dt * 6))

    const hlInt = isNight ? 58 : isSunset ? 22 : 0
    hlLeft.intensity = hlInt
    hlRight.intensity = hlInt
    const gVal = isNight ? 3.0 : isSunset ? 1.5 : 0.4
    for (const m of headlightGlows) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = gVal
    }
    for (const m of glbHeadlightMats) m.emissiveIntensity = gVal

    const bVal = braking ? 3.0 : isNight ? 1.2 : 0.42
    for (const m of brakeLights) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = bVal
    }
    for (const m of glbTaillightMats) m.emissiveIntensity = bVal

    const amberVal = isNight ? 1.8 : isSunset ? 1.1 : 0.4
    for (const m of glbAmberMats) m.emissiveIntensity = amberVal
    const signVal = isNight ? 2.0 : isSunset ? 1.4 : 0.85
    for (const m of glbRouteSignMats) m.emissiveIntensity = signVal

    // Warm nostalgic twinkle on Christmas light strands!
    const xmasBase = isNight ? 2.4 : isSunset ? 1.8 : 0.45
    const xmasAmp = isNight ? 0.95 : isSunset ? 0.65 : 0.15
    for (let i = 0; i < glbXmasMats.length; i++) {
      const twinkle = 0.5 + 0.5 * Math.sin(time * 3.8 + i * 1.7)
      glbXmasMats[i].emissiveIntensity = xmasBase + xmasAmp * twinkle
    }
  }

  return {
    id: 'qrobus',
    root,
    hoodCamHeight: 2.38,
    hoodCamForward: 3.4,
    chaseDistBase: 14.5,
    chaseHeightBase: 5.8,
    colliderRadius: 1.95,
    maxSpeed: 34.0,
    minimapColor: '#1494eb',
    update
  }
}

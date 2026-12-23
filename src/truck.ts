import * as THREE from 'three'
import type { PlayerVehicle, VehicleUpdateOpts } from './types'

export interface AnimoTruck extends PlayerVehicle {
  bodyGroup: THREE.Group
  frontLeftPivot: THREE.Group
  frontRightPivot: THREE.Group
  wheels: THREE.Object3D[]
  waveArm: THREE.Group
  beaconLeft: THREE.Mesh
  beaconRight: THREE.Mesh
  beaconLight: THREE.PointLight
  headlightLeft: THREE.SpotLight
  headlightRight: THREE.SpotLight
  headlightGlows: THREE.Mesh[]
  brakeLights: THREE.Mesh[]
  update: (opts: VehicleUpdateOpts) => void
}

function makeCanvasTexture(
  width: number,
  height: number,
  draw: (ctx: CanvasRenderingContext2D, w: number, h: number) => void
): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')!
  draw(ctx, width, height)
  const tex = new THREE.CanvasTexture(canvas)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.anisotropy = 8
  return tex
}

function createDoorTexture(flipText = false): THREE.CanvasTexture {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    // Iconic vibrant golden yellow paint with slight vintage texture
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#f8cd18')
    grad.addColorStop(0.55, '#efc004')
    grad.addColorStop(1, '#d9a800')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Subtle body crease line (classic Datsun 620 horizontal swage)
    ctx.fillStyle = 'rgba(255,255,255,0.22)'
    ctx.fillRect(0, 44, w, 5)
    ctx.fillStyle = 'rgba(90,65,0,0.22)'
    ctx.fillRect(0, 49, w, 4)

    // Subtle vintage scuffs
    ctx.fillStyle = 'rgba(70, 52, 8, 0.08)'
    for (let i = 0; i < 18; i++) {
      ctx.fillRect((i * 73) % w, 195 + ((i * 19) % 50), 26, 3)
    }

    ctx.save()
    if (flipText) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }

    // Bold hand-painted black "ÁNIMO" across the door
    ctx.fillStyle = '#181614'
    ctx.font = '900 124px "Plus Jakarta Sans", "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.save()
    ctx.translate(w * 0.5, h * 0.6)
    ctx.scale(0.95, 1.15)
    ctx.fillText('ÁNIMO', 0, 0)
    ctx.restore()

    // Subtle smiley inside the O (homage to his shirt & decal style)
    ctx.fillStyle = '#f2c308'
    ctx.beginPath()
    ctx.arc(w * 0.818, h * 0.6, 17, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = '#181614'
    ctx.beginPath()
    ctx.arc(w * 0.808, h * 0.575, 3, 0, Math.PI * 2)
    ctx.arc(w * 0.828, h * 0.575, 3, 0, Math.PI * 2)
    ctx.fill()
    ctx.strokeStyle = '#181614'
    ctx.lineWidth = 3.2
    ctx.beginPath()
    ctx.arc(w * 0.818, h * 0.602, 8, 0.2, Math.PI - 0.2)
    ctx.stroke()

    ctx.restore()
  })
}

function createBedSideTexture(flipText = false): THREE.CanvasTexture {
  return makeCanvasTexture(512, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#f8cd18')
    grad.addColorStop(0.55, '#efc004')
    grad.addColorStop(1, '#d8a600')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Top bed rail lip
    ctx.fillStyle = 'rgba(255,255,255,0.28)'
    ctx.fillRect(0, 0, w, 12)
    ctx.fillStyle = 'rgba(85,60,0,0.25)'
    ctx.fillRect(0, 12, w, 5)

    // Body line
    ctx.fillStyle = 'rgba(90,65,0,0.2)'
    ctx.fillRect(0, 56, w, 4)

    ctx.save()
    if (flipText) {
      ctx.translate(w, 0)
      ctx.scale(-1, 1)
    }

    // "ECUÁNIMO" along the pickup bed side (exact detail from photo yt4)
    ctx.fillStyle = '#181614'
    ctx.font = '900 72px "Plus Jakarta Sans", "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.save()
    ctx.translate(w * 0.54, h * 0.44)
    ctx.scale(0.92, 1.08)
    ctx.fillText('ECUÁNIMO', 0, 0)
    ctx.restore()

    // Small vintage toolbox latch detail
    ctx.strokeStyle = 'rgba(30,24,10,0.45)'
    ctx.lineWidth = 3
    ctx.strokeRect(42, 118, 48, 84)

    ctx.restore()
  })
}

function createTailgateTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(512, 224, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#f7cb15')
    grad.addColorStop(0.6, '#ebb900')
    grad.addColorStop(1, '#cf9d00')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Raised tailgate border frame
    ctx.strokeStyle = 'rgba(95,68,0,0.42)'
    ctx.lineWidth = 10
    ctx.strokeRect(10, 10, w - 20, h - 20)

    // Giant black hand-painted "ANIMO" spanning full tailgate (exact from yt1.jpg!)
    ctx.fillStyle = '#181614'
    ctx.font = '900 144px "Plus Jakarta Sans", "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.save()
    ctx.translate(w * 0.5, h * 0.54)
    ctx.scale(0.88, 1.18)
    ctx.fillText('ANIMO', 0, 0)
    ctx.restore()

    // Small red sticker inside the O (seen in yt1.jpg)
    ctx.fillStyle = '#c82822'
    ctx.beginPath()
    ctx.roundRect(w * 0.805, h * 0.34, 30, 42, 6)
    ctx.fill()
    ctx.fillStyle = '#fff'
    ctx.font = '800 18px sans-serif'
    ctx.fillText('Q', w * 0.834, h * 0.44)

    // Querétaro license plate SU-1229-D mounted at bottom center (exact from yt1.jpg!)
    const px = w * 0.355
    const py = h * 0.54
    const pw = 148
    const ph = 78
    ctx.fillStyle = '#f5f6f8'
    ctx.strokeStyle = '#2d4575'
    ctx.lineWidth = 3
    ctx.beginPath()
    ctx.roundRect(px, py, pw, ph, 6)
    ctx.fill()
    ctx.stroke()

    // Blue bottom band of Querétaro plate
    ctx.fillStyle = '#23529c'
    ctx.fillRect(px + 2, py + ph - 20, pw - 4, 18)

    // Plate number
    ctx.fillStyle = '#1a202c'
    ctx.font = '800 25px monospace'
    ctx.textAlign = 'center'
    ctx.fillText('SU-1229-D', px + pw / 2, py + 34)

    ctx.fillStyle = '#ffffff'
    ctx.font = '700 11px sans-serif'
    ctx.fillText('QUERÉTARO', px + pw / 2, py + ph - 10)
  })
}

function createHoodTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    const grad = ctx.createLinearGradient(0, 0, 0, h)
    grad.addColorStop(0, '#fad11d')
    grad.addColorStop(1, '#e8b700')
    ctx.fillStyle = grad
    ctx.fillRect(0, 0, w, h)

    // Subtle hood center ridge
    ctx.fillStyle = 'rgba(255,255,255,0.22)'
    ctx.fillRect(w / 2 - 3, 0, 6, h)

    // Checkered racing emblem on front of hood (visible in yt2_hq.jpg)
    const cx = w / 2
    const cy = h * 0.62
    const size = 14
    ctx.save()
    ctx.translate(cx, cy)
    ctx.rotate(-0.1)
    for (let r = -2; r <= 1; r++) {
      for (let c = -3; c <= 2; c++) {
        ctx.fillStyle = (r + c) % 2 === 0 ? '#181614' : '#ffffff'
        ctx.fillRect(c * size, r * size, size, size)
      }
    }
    ctx.strokeStyle = '#181614'
    ctx.lineWidth = 3
    ctx.strokeRect(-3 * size, -2 * size, 6 * size, 4 * size)
    ctx.restore()
  })
}

function createShirtTexture(): THREE.CanvasTexture {
  return makeCanvasTexture(256, 256, (ctx, w, h) => {
    ctx.fillStyle = '#d32323'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffffff'
    ctx.font = '900 48px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('ÁNIMO', w / 2, 92)
    // Raised arms silhouette
    ctx.strokeStyle = '#ffffff'
    ctx.lineWidth = 10
    ctx.lineCap = 'round'
    ctx.beginPath()
    ctx.moveTo(w / 2 - 42, 118)
    ctx.lineTo(w / 2, 152)
    ctx.lineTo(w / 2 + 42, 118)
    ctx.stroke()
    ctx.beginPath()
    ctx.arc(w / 2, 128, 12, 0, Math.PI * 2)
    ctx.fill()
    ctx.font = '800 28px "Plus Jakarta Sans", sans-serif'
    ctx.fillText('ECUÁNIMO', w / 2, 198)
  })
}

interface WheelMaterials {
  tireMat: THREE.MeshStandardMaterial
  rimYellowMat: THREE.MeshStandardMaterial
  hubMat: THREE.MeshStandardMaterial
}

function buildWheel(mats: WheelMaterials): THREE.Group {
  const wheel = new THREE.Group()
  const { tireMat, rimYellowMat, hubMat } = mats

  const tire = new THREE.Mesh(new THREE.CylinderGeometry(0.36, 0.36, 0.24, 22), tireMat)
  tire.rotation.z = Math.PI / 2
  tire.castShadow = true
  wheel.add(tire)

  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.22, 0.22, 0.252, 18), rimYellowMat)
  rim.rotation.z = Math.PI / 2
  wheel.add(rim)

  const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.095, 0.27, 12), hubMat)
  hub.rotation.z = Math.PI / 2
  wheel.add(hub)

  // Lug nuts / spokes so wheel rotation is super legible
  for (let i = 0; i < 6; i++) {
    const a = (i / 6) * Math.PI * 2
    const lug = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.268, 6), hubMat)
    lug.rotation.z = Math.PI / 2
    lug.position.set(0, Math.sin(a) * 0.145, Math.cos(a) * 0.145)
    wheel.add(lug)
  }

  return wheel
}

export function createAnimoTruck(): AnimoTruck {
  const root = new THREE.Group()
  const bodyGroup = new THREE.Group()
  root.add(bodyGroup)

  // Shared materials
  const yellowPaint = new THREE.MeshStandardMaterial({
    color: 0xf2c408,
    roughness: 0.38,
    metalness: 0.16
  })
  const yellowWeathered = new THREE.MeshStandardMaterial({
    color: 0xe3b404,
    roughness: 0.52,
    metalness: 0.22
  })
  const darkMetal = new THREE.MeshStandardMaterial({
    color: 0x242321,
    roughness: 0.62,
    metalness: 0.65
  })
  const chromeMat = new THREE.MeshStandardMaterial({
    color: 0xdde2e8,
    roughness: 0.18,
    metalness: 0.88
  })
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x203240,
    roughness: 0.12,
    metalness: 0.1,
    transparent: true,
    opacity: 0.42
  })

  // Textured materials from real El Ánimo truck references (shared between left & right sides)
  const doorMat = new THREE.MeshStandardMaterial({
    map: createDoorTexture(false),
    roughness: 0.4,
    metalness: 0.14
  })
  const leftDoorMat = doorMat
  const rightDoorMat = doorMat
  const bedMat = new THREE.MeshStandardMaterial({
    map: createBedSideTexture(false),
    roughness: 0.44,
    metalness: 0.14
  })
  const leftBedMat = bedMat
  const rightBedMat = bedMat
  const tailgateMat = new THREE.MeshStandardMaterial({
    map: createTailgateTexture(),
    roughness: 0.42,
    metalness: 0.14
  })
  const hoodMat = new THREE.MeshStandardMaterial({
    map: createHoodTexture(),
    roughness: 0.38,
    metalness: 0.16
  })

  // --- CHASSIS FRAME ---
  const chassis = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.18, 4.18), darkMetal)
  chassis.position.set(0, 0.42, 0.02)
  chassis.castShadow = true
  bodyGroup.add(chassis)

  // --- FRONT NOSE & HOOD (facing -Z) ---
  const hood = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.56, 1.24), [
    yellowPaint,
    yellowPaint,
    hoodMat,
    darkMetal,
    yellowPaint,
    yellowPaint
  ])
  hood.position.set(0, 0.79, -1.42)
  hood.castShadow = true
  hood.receiveShadow = true
  bodyGroup.add(hood)

  // Chrome grille & vintage round headlights
  const grille = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.3, 0.08), darkMetal)
  grille.position.set(0, 0.78, -2.04)
  bodyGroup.add(grille)

  for (let i = -2; i <= 2; i++) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.022, 0.09), chromeMat)
    bar.position.set(0, 0.78 + i * 0.055, -2.045)
    bodyGroup.add(bar)
  }

  const headlightGlows: THREE.Mesh[] = []
  const hlMat = new THREE.MeshStandardMaterial({
    color: 0xfff8dc,
    emissive: 0xffe49a,
    emissiveIntensity: 0.35,
    roughness: 0.1
  })
  const turnMat = new THREE.MeshStandardMaterial({
    color: 0xff8c1a,
    emissive: 0xff6a00,
    emissiveIntensity: 0.3
  })

  for (const sx of [-1, 1]) {
    // Dual classic headlights
    for (const offset of [0.46, 0.62]) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.082, 0.082, 0.06, 14), chromeMat)
      bezel.rotation.x = Math.PI / 2
      bezel.position.set(sx * offset, 0.81, -2.05)
      bodyGroup.add(bezel)

      const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.068, 0.068, 0.07, 14), hlMat.clone())
      lamp.rotation.x = Math.PI / 2
      lamp.position.set(sx * offset, 0.81, -2.055)
      bodyGroup.add(lamp)
      headlightGlows.push(lamp)
    }

    // Amber turn signal
    const turn = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.055, 0.05), turnMat)
    turn.position.set(sx * 0.56, 0.64, -2.045)
    bodyGroup.add(turn)
  }

  // Front & rear chrome bumpers
  const frontBumper = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.14, 0.16), chromeMat)
  frontBumper.position.set(0, 0.48, -2.12)
  frontBumper.castShadow = true
  bodyGroup.add(frontBumper)

  // Yellow rear bumper painted with "ECUANIMO" (exact detail from real photo!)
  const bumperEcuanimoTex = makeCanvasTexture(512, 64, (ctx, w, h) => {
    ctx.fillStyle = '#f0be04'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#181614'
    ctx.font = '900 44px "Plus Jakarta Sans", "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('ECUANIMO', w / 2, h / 2 + 2)
  })
  const rearBumperMat = new THREE.MeshStandardMaterial({ map: bumperEcuanimoTex, roughness: 0.48, metalness: 0.15 })
  const rearBumper = new THREE.Mesh(new THREE.BoxGeometry(1.7, 0.16, 0.16), [
    yellowWeathered,
    yellowWeathered,
    yellowWeathered,
    darkMetal,
    rearBumperMat,
    yellowWeathered
  ])
  rearBumper.position.set(0, 0.46, 2.16)
  rearBumper.castShadow = true
  bodyGroup.add(rearBumper)

  // --- CABIN (with open side windows so you see El Ánimo inside!) ---
  const cabFloor = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.1, 1.32), darkMetal)
  cabFloor.position.set(0, 0.55, -0.22)
  bodyGroup.add(cabFloor)

  // Doors with bold "ÁNIMO" lettering
  const leftDoor = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 1.18), [
    yellowPaint,
    leftDoorMat,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint
  ])
  leftDoor.position.set(-0.755, 0.8, -0.24)
  leftDoor.castShadow = true
  bodyGroup.add(leftDoor)

  const rightDoor = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 1.18), [
    rightDoorMat,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint
  ])
  rightDoor.position.set(0.755, 0.8, -0.24)
  rightDoor.castShadow = true
  bodyGroup.add(rightDoor)

  // Door handles & vintage black side mirrors
  for (const sx of [-1, 1]) {
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.035, 0.14), chromeMat)
    handle.position.set(sx * 0.81, 0.96, 0.05)
    bodyGroup.add(handle)

    const mirrorArm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.028, 0.028), darkMetal)
    mirrorArm.position.set(sx * 0.85, 1.07, -0.64)
    bodyGroup.add(mirrorArm)

    const mirrorHead = new THREE.Mesh(new THREE.BoxGeometry(0.05, 0.12, 0.09), darkMetal)
    mirrorHead.position.set(sx * 0.93, 1.09, -0.64)
    bodyGroup.add(mirrorHead)
  }

  // Cab back wall with rear window frame
  const cabBackLower = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.62, 0.1), yellowPaint)
  cabBackLower.position.set(0, 0.81, 0.36)
  cabBackLower.castShadow = true
  bodyGroup.add(cabBackLower)

  for (const sx of [-0.71, 0.71]) {
    const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.64, 0.14), yellowPaint)
    bPillar.position.set(sx, 1.38, 0.34)
    bPillar.castShadow = true
    bodyGroup.add(bPillar)
  }
  const rearGlass = new THREE.Mesh(new THREE.BoxGeometry(1.24, 0.48, 0.03), glassMat)
  rearGlass.position.set(0, 1.38, 0.35)
  bodyGroup.add(rearGlass)

  // Slanted A-pillars + windshield
  for (const sx of [-0.73, 0.73]) {
    const aPillar = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.68, 0.07), yellowPaint)
    aPillar.position.set(sx, 1.38, -0.71)
    aPillar.rotation.x = 0.32
    aPillar.castShadow = true
    bodyGroup.add(aPillar)

    // Classic triangular vent-window divider (visible in yt2 & yt3!)
    const ventBar = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.56, 0.025), chromeMat)
    ventBar.position.set(sx * 1.01, 1.35, -0.54)
    bodyGroup.add(ventBar)
  }

  const windshield = new THREE.Mesh(new THREE.BoxGeometry(1.4, 0.58, 0.03), glassMat)
  windshield.position.set(0, 1.37, -0.7)
  windshield.rotation.x = 0.32
  bodyGroup.add(windshield)

  // Roof (slightly curved vintage cab roof)
  const cabRoof = new THREE.Mesh(new THREE.BoxGeometry(1.54, 0.09, 1.04), yellowPaint)
  cabRoof.position.set(0, 1.69, -0.1)
  cabRoof.castShadow = true
  bodyGroup.add(cabRoof)

  // Interior dashboard, bench seat & steering wheel
  const dash = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.24, 0.32), darkMetal)
  dash.position.set(0, 0.96, -0.66)
  bodyGroup.add(dash)

  const seatMat = new THREE.MeshStandardMaterial({ color: 0x543a2c, roughness: 0.85 })
  const seatBase = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.16, 0.48), seatMat)
  seatBase.position.set(0, 0.72, -0.02)
  bodyGroup.add(seatBase)
  const seatBack = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.54, 0.14), seatMat)
  seatBack.position.set(0, 1.04, 0.2)
  bodyGroup.add(seatBack)

  const steerWheel = new THREE.Mesh(new THREE.TorusGeometry(0.17, 0.022, 8, 18), darkMetal)
  steerWheel.position.set(-0.36, 1.07, -0.45)
  steerWheel.rotation.x = 0.45
  bodyGroup.add(steerWheel)

  // --- PEDRO GONZÁLEZ QUIROZ («EL ÁNIMO») IN THE DRIVER'S SEAT! ---
  const driver = new THREE.Group()
  driver.position.set(-0.35, 0.82, 0.02)
  bodyGroup.add(driver)

  const skinMat = new THREE.MeshStandardMaterial({ color: 0xc88a62, roughness: 0.72 })
  const shirtMat = new THREE.MeshStandardMaterial({
    map: createShirtTexture(),
    roughness: 0.82
  })
  const strawMat = new THREE.MeshStandardMaterial({ color: 0xd9be8a, roughness: 0.92 })
  const hatBandMat = new THREE.MeshStandardMaterial({ color: 0x3a2618, roughness: 0.85 })

  // Red "ÁNIMO" t-shirt torso
  const torso = new THREE.Mesh(new THREE.CylinderGeometry(0.17, 0.19, 0.44, 12), shirtMat)
  torso.position.set(0, 0.24, 0)
  driver.add(torso)

  // Head
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.125, 14, 12), skinMat)
  head.position.set(0, 0.54, -0.02)
  driver.add(head)

  // Iconic woven straw sombrero (sombrero de palma)
  const hatBrim = new THREE.Mesh(new THREE.CylinderGeometry(0.27, 0.28, 0.022, 18), strawMat)
  hatBrim.position.set(0, 0.625, -0.02)
  hatBrim.rotation.x = -0.06
  driver.add(hatBrim)

  const hatCrown = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.145, 0.13, 14), strawMat)
  hatCrown.position.set(0, 0.685, -0.02)
  driver.add(hatCrown)

  const hatBand = new THREE.Mesh(new THREE.CylinderGeometry(0.142, 0.148, 0.028, 14), hatBandMat)
  hatBand.position.set(0, 0.642, -0.02)
  driver.add(hatBand)

  // Right arm holding steering wheel
  const rightArm = new THREE.Mesh(new THREE.CylinderGeometry(0.042, 0.038, 0.36, 8), skinMat)
  rightArm.position.set(0.12, 0.3, -0.18)
  rightArm.rotation.x = Math.PI / 2.4
  rightArm.rotation.z = 0.28
  driver.add(rightArm)

  // Left arm sticking cheerfully out the driver window (animated on ¡ÁNIMO! honk!)
  const waveArm = new THREE.Group()
  waveArm.position.set(-0.2, 0.36, -0.04)
  driver.add(waveArm)

  const leftSleeve = new THREE.Mesh(new THREE.CylinderGeometry(0.055, 0.052, 0.16, 8), new THREE.MeshStandardMaterial({ color: 0xd32323, roughness: 0.82 }))
  leftSleeve.rotation.z = Math.PI / 2.2
  leftSleeve.position.set(-0.08, 0.02, 0)
  waveArm.add(leftSleeve)

  const forearm = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.036, 0.26, 8), skinMat)
  forearm.rotation.z = Math.PI / 3.4
  forearm.position.set(-0.26, 0.1, -0.02)
  waveArm.add(forearm)

  const hand = new THREE.Mesh(new THREE.SphereGeometry(0.052, 10, 8), skinMat)
  hand.position.set(-0.37, 0.21, -0.03)
  waveArm.add(hand)

  // Thumbs up!
  const thumb = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.015, 0.075, 6), skinMat)
  thumb.position.set(-0.37, 0.275, -0.03)
  waveArm.add(thumb)

  // --- PICKUP BED (BATEA) WITH "ECUÁNIMO" ON SIDES & "ANIMO" + SU-1229-D ON TAILGATE ---
  const bedFloor = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.1, 1.68), darkMetal)
  bedFloor.position.set(0, 0.56, 1.24)
  bodyGroup.add(bedFloor)

  const leftBedWall = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 1.72), [
    yellowWeathered,
    leftBedMat,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint
  ])
  leftBedWall.position.set(-0.755, 0.81, 1.24)
  leftBedWall.castShadow = true
  leftBedWall.receiveShadow = true
  bodyGroup.add(leftBedWall)

  const rightBedWall = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.58, 1.72), [
    rightBedMat,
    yellowWeathered,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint
  ])
  rightBedWall.position.set(0.755, 0.81, 1.24)
  rightBedWall.castShadow = true
  rightBedWall.receiveShadow = true
  bodyGroup.add(rightBedWall)

  // Tailgate (+Z faces rear)
  const tailgate = new THREE.Mesh(new THREE.BoxGeometry(1.58, 0.58, 0.09), [
    yellowPaint,
    yellowPaint,
    yellowPaint,
    yellowPaint,
    tailgateMat,
    yellowWeathered
  ])
  tailgate.position.set(0, 0.81, 2.08)
  tailgate.castShadow = true
  bodyGroup.add(tailgate)

  // Taillights / brake lights
  const brakeLights: THREE.Mesh[] = []
  const tailMat = new THREE.MeshStandardMaterial({
    color: 0xcc1c1c,
    emissive: 0xaa0000,
    emissiveIntensity: 0.45,
    roughness: 0.25
  })
  for (const sx of [-0.73, 0.73]) {
    const tl = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.22, 0.06), tailMat.clone())
    tl.position.set(sx, 0.76, 2.11)
    bodyGroup.add(tl)
    brakeLights.push(tl)
  }

  // --- ICONIC YELLOW TOW-TRUCK A-FRAME BOOM / GRÚA (exact detail from yt1, yt2, yt3, yt4!) ---
  const gantry = new THREE.Group()
  gantry.position.set(0, 0.6, 0.62)
  bodyGroup.add(gantry)

  for (const sx of [-0.56, 0.56]) {
    // Chunky sculpted yellow side tower pillar
    const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.18, 1.38, 0.34), yellowWeathered)
    pillar.position.set(sx, 0.68, 0)
    pillar.rotation.z = sx > 0 ? 0.14 : -0.14
    pillar.castShadow = true
    gantry.add(pillar)

    // Vertical translucent side marker light on tower pillar (seen clearly in yt2 & yt3!)
    const sideLamp = new THREE.Mesh(
      new THREE.BoxGeometry(0.2, 0.18, 0.09),
      new THREE.MeshStandardMaterial({ color: 0xf4f0d8, emissive: 0xffc436, emissiveIntensity: 0.25 })
    )
    sideLamp.position.set(sx * 1.03, 0.62, 0.04)
    gantry.add(sideLamp)
  }

  // Dark weathered wooden/steel toolbox chest inside pickup bed (seen in real photo!)
  const toolbox = new THREE.Mesh(
    new THREE.BoxGeometry(1.38, 0.34, 0.48),
    new THREE.MeshStandardMaterial({ color: 0x453528, roughness: 0.88, metalness: 0.25 })
  )
  toolbox.position.set(0, 0.78, 0.76)
  toolbox.castShadow = true
  bodyGroup.add(toolbox)

  // Top yellow crossbar painted with "ANIMO" (exact detail from real photo!)
  const crossbarAnimoTex = makeCanvasTexture(256, 48, (ctx, w, h) => {
    ctx.fillStyle = '#e8b804'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#181614'
    ctx.font = '900 38px "Plus Jakarta Sans", "Arial Black", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('ANIMO', w / 2, h / 2 + 2)
  })
  const topBarAnimoMat = new THREE.MeshStandardMaterial({ map: crossbarAnimoTex, roughness: 0.45 })
  const topBar = new THREE.Mesh(new THREE.BoxGeometry(1.16, 0.15, 0.36), [
    yellowWeathered,
    yellowWeathered,
    yellowWeathered,
    yellowWeathered,
    topBarAnimoMat,
    topBarAnimoMat
  ])
  topBar.position.set(0, 1.38, 0)
  topBar.castShadow = true
  gantry.add(topBar)

  // Small Mexican flag mounted on the left side of El Ánimo's tow boom (exact from real photo!)
  const flagTex = makeCanvasTexture(128, 84, (ctx, w, h) => {
    ctx.fillStyle = '#006847'
    ctx.fillRect(0, 0, w / 3, h)
    ctx.fillStyle = '#ffffff'
    ctx.fillRect(w / 3, 0, w / 3, h)
    ctx.fillStyle = '#ce1126'
    ctx.fillRect((w * 2) / 3, 0, w / 3, h)
    ctx.fillStyle = '#6c4d28'
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, 10, 0, Math.PI * 2)
    ctx.fill()
  })
  const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.72, 6), woodPoleMat())
  flagPole.position.set(-0.56, 1.66, 0.08)
  flagPole.rotation.z = 0.22
  gantry.add(flagPole)
  const flagCloth = new THREE.Mesh(
    new THREE.PlaneGeometry(0.42, 0.26),
    new THREE.MeshStandardMaterial({ map: flagTex, side: THREE.DoubleSide, roughness: 0.7 })
  )
  flagCloth.position.set(-0.76, 1.88, 0.08)
  flagCloth.rotation.y = 0.25
  gantry.add(flagCloth)

  function woodPoleMat() {
    return new THREE.MeshStandardMaterial({ color: 0xa68960, roughness: 0.9 })
  }

  // Flashing amber warning beacons on top of the tow boom
  const beaconMatL = new THREE.MeshStandardMaterial({
    color: 0xffa000,
    emissive: 0xff8800,
    emissiveIntensity: 0.6,
    roughness: 0.2
  })
  const beaconMatR = beaconMatL.clone()
  const beaconLeft = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 0.14, 12), beaconMatL)
  beaconLeft.position.set(-0.36, 1.52, 0)
  gantry.add(beaconLeft)

  const beaconRight = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.095, 0.14, 12), beaconMatR)
  beaconRight.position.set(0.36, 1.52, 0)
  gantry.add(beaconRight)

  const beaconLight = new THREE.PointLight(0xffaa22, 0, 12, 1.8)
  beaconLight.position.set(0, 1.72, 0)
  gantry.add(beaconLight)

  // Winch drum & angled tow boom arm extending into the bed
  const winchDrum = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.14, 0.62, 12), darkMetal)
  winchDrum.rotation.z = Math.PI / 2
  winchDrum.position.set(0, 0.34, 0.16)
  gantry.add(winchDrum)

  const boomArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 1.48), yellowWeathered)
  boomArm.position.set(0, 0.84, 0.66)
  boomArm.rotation.x = -0.34
  boomArm.castShadow = true
  gantry.add(boomArm)

  // Steel cable & hanging tow hook
  const cable = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.015, 0.56, 6), chromeMat)
  cable.position.set(0, 0.82, 1.32)
  gantry.add(cable)

  const hook = new THREE.Mesh(new THREE.TorusGeometry(0.075, 0.022, 8, 12, Math.PI * 1.4), darkMetal)
  hook.position.set(0, 0.52, 1.32)
  hook.rotation.z = Math.PI * 0.75
  gantry.add(hook)

  // --- WHEELS (steering front pivots + spinning rear, shared materials) ---
  const wheelMats: WheelMaterials = {
    tireMat: new THREE.MeshStandardMaterial({ color: 0x1e1f22, roughness: 0.88, metalness: 0.05 }),
    rimYellowMat: new THREE.MeshStandardMaterial({ color: 0xdab010, roughness: 0.45, metalness: 0.35 }),
    hubMat: new THREE.MeshStandardMaterial({ color: 0x3b3526, roughness: 0.5, metalness: 0.65 })
  }

  const frontLeftPivot = new THREE.Group()
  frontLeftPivot.position.set(-0.77, 0.36, -1.34)
  const wFL = buildWheel(wheelMats)
  frontLeftPivot.add(wFL)
  root.add(frontLeftPivot)

  const frontRightPivot = new THREE.Group()
  frontRightPivot.position.set(0.77, 0.36, -1.34)
  const wFR = buildWheel(wheelMats)
  frontRightPivot.add(wFR)
  root.add(frontRightPivot)

  const wRL = buildWheel(wheelMats)
  wRL.position.set(-0.77, 0.36, 1.24)
  root.add(wRL)

  const wRR = buildWheel(wheelMats)
  wRR.position.set(0.77, 0.36, 1.24)
  root.add(wRR)

  const wheels = [wFL, wFR, wRL, wRR]

  // --- DYNAMIC HEADLIGHT SPOTLIGHTS (for sunset & night) ---
  const makeHeadlight = (x: number) => {
    const spot = new THREE.SpotLight(0xffe7b8, 0, 56, Math.PI / 5, 0.55, 1.3)
    spot.position.set(x, 0.85, -2.06)
    const target = new THREE.Object3D()
    target.position.set(x * 1.2, 0.1, -18)
    bodyGroup.add(target)
    spot.target = target
    bodyGroup.add(spot)
    return spot
  }
  const headlightLeft = makeHeadlight(-0.54)
  const headlightRight = makeHeadlight(0.54)

  const update: AnimoTruck['update'] = ({ dt, speed, steer, braking, honkTimer, isNight, isSunset, time }) => {
    // Steering visual angle
    frontLeftPivot.rotation.y = steer * 0.52
    frontRightPivot.rotation.y = steer * 0.52

    // Wheel rotation (forward is -Z, so positive speed rotates negative around X)
    const spin = -(speed * dt) / 0.36
    for (const w of wheels) {
      w.rotation.x += spin
    }

    // Subtle vintage engine idle vibration + body roll/pitch + joyful bounce on ¡ÁNIMO!
    const idleVib = Math.sin(time * 34) * 0.004
    const honkBounce = honkTimer > 0 ? Math.abs(Math.sin(honkTimer * 16)) * 0.075 : 0
    bodyGroup.position.y = idleVib + honkBounce

    const targetRoll = THREE.MathUtils.clamp(-steer * speed * 0.012, -0.09, 0.09)
    const targetPitch = braking ? 0.035 : THREE.MathUtils.clamp(-speed * 0.0018, -0.03, 0.02)
    bodyGroup.rotation.z = THREE.MathUtils.lerp(bodyGroup.rotation.z, targetRoll, Math.min(1, dt * 8))
    bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, targetPitch, Math.min(1, dt * 7))

    // El Ánimo's waving arm animation!
    if (honkTimer > 0) {
      waveArm.rotation.z = Math.sin(time * 22) * 0.32 + 0.25
      waveArm.rotation.y = Math.cos(time * 16) * 0.22
    } else {
      waveArm.rotation.z = Math.sin(time * 2.8) * 0.06
      waveArm.rotation.y = 0
    }

    // Flashing amber beacons (faster during honk, gentle cruise pulse otherwise)
    const flashRate = honkTimer > 0 ? 18 : 6.5
    const pulseA = Math.sin(time * flashRate) > 0 ? 1 : 0.15
    const pulseB = Math.sin(time * flashRate + Math.PI) > 0 ? 1 : 0.15
    const beaconMult = isNight ? 2.6 : isSunset ? 1.8 : honkTimer > 0 ? 2.2 : 0.9
    ;(beaconLeft.material as THREE.MeshStandardMaterial).emissiveIntensity = pulseA * beaconMult
    ;(beaconRight.material as THREE.MeshStandardMaterial).emissiveIntensity = pulseB * beaconMult
    beaconLight.intensity = (isNight || isSunset || honkTimer > 0) ? (pulseA > 0.5 ? 2.2 : 1.0) : 0

    // Headlights & brake lights
    const hlIntensity = isNight ? 48 : isSunset ? 18 : 0
    headlightLeft.intensity = hlIntensity
    headlightRight.intensity = hlIntensity
    const glowVal = isNight ? 2.8 : isSunset ? 1.5 : 0.35
    for (const m of headlightGlows) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = glowVal
    }
    const brakeVal = braking ? 2.6 : isNight ? 1.1 : 0.35
    for (const m of brakeLights) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = brakeVal
    }
  }

  return {
    id: 'animo',
    root,
    hoodCamHeight: 1.82,
    hoodCamForward: 0.15,
    chaseDistBase: 9.4,
    chaseHeightBase: 4.15,
    colliderRadius: 1.38,
    maxSpeed: 44.0,
    minimapColor: '#f7c600',
    bodyGroup,
    frontLeftPivot,
    frontRightPivot,
    wheels,
    waveArm,
    beaconLeft,
    beaconRight,
    beaconLight,
    headlightLeft,
    headlightRight,
    headlightGlows,
    brakeLights,
    update
  }
}

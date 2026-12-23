import * as THREE from 'three'
import type { CityData, TimeOfDay } from './types'

export interface LivingWorld {
  group: THREE.Group
  update: (
    dt: number,
    timeSec: number,
    playerX: number,
    playerZ: number,
    timeOfDay: TimeOfDay
  ) => void
  resolveTrafficCollision: (
    x: number,
    z: number,
    playerRadius: number
  ) => { x: number; z: number; hit: boolean }
}

interface TrafficAgent {
  mesh: THREE.Group
  p0x: number
  p0z: number
  dx: number
  dz: number
  len: number
  dist: number
  baseSpeed: number
  curSpeed: number
  stopTimer: number
  halfW: number
  halfL: number
  curX: number
  curZ: number
  wheels: THREE.Object3D[]
  headlights: THREE.MeshStandardMaterial
  taillights: THREE.MeshStandardMaterial
}

interface PedestrianAgent {
  mesh: THREE.Group
  leftLeg: THREE.Mesh
  rightLeg: THREE.Mesh
  leftArm: THREE.Mesh
  rightArm: THREE.Mesh
  p0x: number
  p0z: number
  dx: number
  dz: number
  len: number
  dist: number
  dir: 1 | -1
  speed: number
  phase: number
}

interface BirdAgent {
  group: THREE.Group
  leftWing: THREE.Mesh
  rightWing: THREE.Mesh
  cx: number
  cz: number
  rx: number
  rz: number
  altitude: number
  speed: number
  phase: number
  flapSpeed: number
}

function makeSignTex(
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

function createQrobusSideTex(): THREE.CanvasTexture {
  return makeSignTex(512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#1494eb'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#13181e'
    ctx.fillRect(10, 14, w - 20, 96)
    ctx.fillStyle = '#24b59b'
    ctx.beginPath()
    ctx.moveTo(0, 128)
    ctx.quadraticCurveTo(180, 92, 340, 138)
    ctx.lineTo(w, 118)
    ctx.lineTo(w, h - 18)
    ctx.lineTo(0, h - 18)
    ctx.closePath()
    ctx.fill()

    const drawArchRing = (cx: number, r: number, color: string, lw: number) => {
      ctx.strokeStyle = color
      ctx.lineWidth = lw
      ctx.beginPath()
      ctx.arc(cx, h - 18, r, Math.PI, 0)
      ctx.stroke()
    }
    drawArchRing(138, 62, '#ffffff', 6)
    drawArchRing(138, 52, '#e62e8a', 10)
    drawArchRing(138, 40, '#24b59b', 8)
    drawArchRing(368, 58, '#ffffff', 6)
    drawArchRing(368, 47, '#f2b705', 10)
    drawArchRing(368, 35, '#1494eb', 8)

    ctx.font = '900 32px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#2eb8e6'; ctx.fillText('q', 214, 152)
    ctx.fillStyle = '#38d39f'; ctx.fillText('r', 234, 152)
    ctx.fillStyle = '#f02d8c'; ctx.fillText('o', 256, 152)
    ctx.fillStyle = '#f2f5f7'; ctx.font = '700 28px "Plus Jakarta Sans", sans-serif'; ctx.fillText('Bus', 302, 152)

    ctx.fillStyle = '#1e2c3a'
    for (let x = 22; x < w - 34; x += 68) ctx.fillRect(x, 22, 56, 68)
    ctx.fillStyle = '#f2b705'
    ctx.fillRect(w - 118, 22, 14, 142)
    ctx.fillStyle = '#0d80d4'
    ctx.fillRect(0, h - 18, w, 18)
  })
}

function createQroTaxiSideTex(): THREE.CanvasTexture {
  return makeSignTex(512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#f4f6f8'
    ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#1b9ad6'
    ctx.fillRect(0, 0, 145, h)
    ctx.fillRect(365, 0, 147, h)
    ctx.fillStyle = '#f7c808'
    ctx.fillRect(0, h - 24, w, 24)
    ctx.strokeStyle = '#f7c808'
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.moveTo(10, 128)
    ctx.quadraticCurveTo(95, 68, 175, 118)
    ctx.lineTo(w - 10, 118)
    ctx.stroke()
    ctx.font = '900 30px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillStyle = '#1b9ad6'; ctx.fillText('q', 198, 144)
    ctx.fillStyle = '#38c796'; ctx.fillText('r', 216, 144)
    ctx.fillStyle = '#e82e8c'; ctx.fillText('o', 236, 144)
    ctx.fillStyle = '#1e2124'; ctx.font = '800 26px "Plus Jakarta Sans", sans-serif'; ctx.fillText('Taxi', 278, 144)
  })
}

function createClassicTaxiHoodTex(): THREE.CanvasTexture {
  return makeSignTex(256, 192, (ctx, w, h) => {
    ctx.fillStyle = '#f7c808'
    ctx.fillRect(0, 0, w, h)
    const sq = 16
    for (let c = 0; c < Math.ceil(w / sq); c++) {
      ctx.fillStyle = c % 2 === 0 ? '#181818' : '#f7c808'
      ctx.fillRect(c * sq, h - 42, sq, sq)
      ctx.fillStyle = c % 2 === 0 ? '#f7c808' : '#181818'
      ctx.fillRect(c * sq, h - 26, sq, sq)
    }
    ctx.fillStyle = '#181818'
    ctx.font = '900 62px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('TAXI', w / 2, h * 0.44)
  })
}

function createClassicTaxiSideTex(): THREE.CanvasTexture {
  return makeSignTex(512, 160, (ctx, w, h) => {
    ctx.fillStyle = '#f7c808'
    ctx.fillRect(0, 0, w, h)
    const sq = 14
    for (let c = 0; c < Math.ceil(w / sq); c++) {
      ctx.fillStyle = c % 2 === 0 ? '#181818' : '#f7c808'
      ctx.fillRect(c * sq, 24, sq, sq)
      ctx.fillStyle = c % 2 === 0 ? '#f7c808' : '#181818'
      ctx.fillRect(c * sq, 38, sq, sq)
    }
    ctx.fillStyle = '#181818'
    ctx.font = '800 32px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'
    ctx.fillText('TAXI', w / 2, 102)
  })
}

let cachedQrobusTex: THREE.CanvasTexture | null = null
let cachedQrotaxiSideTex: THREE.CanvasTexture | null = null
let cachedClassicTaxiHoodTex: THREE.CanvasTexture | null = null
let cachedClassicTaxiSideTex: THREE.CanvasTexture | null = null
let cachedSedanBodyGeo: THREE.ExtrudeGeometry | null = null
let cachedBusBodyGeo: THREE.ExtrudeGeometry | null = null

function getRoundedSedanGeo(): THREE.ExtrudeGeometry {
  if (cachedSedanBodyGeo) return cachedSedanBodyGeo
  const s = new THREE.Shape()
  s.moveTo(-1.95, 0.28)
  s.quadraticCurveTo(-2.12, 0.36, -2.08, 0.62)
  s.bezierCurveTo(-2.0, 0.82, -1.65, 0.88, -1.18, 0.92)
  s.bezierCurveTo(-0.92, 1.18, -0.68, 1.4, -0.34, 1.44)
  s.bezierCurveTo(0.15, 1.49, 0.56, 1.46, 0.88, 1.38)
  s.bezierCurveTo(1.16, 1.18, 1.32, 0.96, 1.56, 0.92)
  s.quadraticCurveTo(1.98, 0.88, 2.08, 0.66)
  s.quadraticCurveTo(2.12, 0.34, 1.94, 0.28)
  s.closePath()
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 1.42,
    bevelEnabled: true,
    bevelThickness: 0.16,
    bevelSize: 0.06,
    bevelSegments: 5,
    curveSegments: 16
  })
  geo.translate(0, 0, -0.71)
  geo.rotateY(-Math.PI / 2)
  geo.computeVertexNormals()
  cachedSedanBodyGeo = geo
  return geo
}

function getRoundedBusGeo(): THREE.ExtrudeGeometry {
  if (cachedBusBodyGeo) return cachedBusBodyGeo
  const s = new THREE.Shape()
  s.moveTo(-4.45, 0.44)
  s.quadraticCurveTo(-4.68, 0.62, -4.64, 1.4)
  s.bezierCurveTo(-4.58, 2.55, -4.38, 3.05, -3.75, 3.12)
  s.lineTo(3.95, 3.12)
  s.quadraticCurveTo(4.56, 3.08, 4.58, 2.45)
  s.lineTo(4.58, 0.65)
  s.quadraticCurveTo(4.56, 0.44, 4.3, 0.44)
  s.closePath()
  const geo = new THREE.ExtrudeGeometry(s, {
    depth: 2.24,
    bevelEnabled: true,
    bevelThickness: 0.12,
    bevelSize: 0.06,
    bevelSegments: 4,
    curveSegments: 14
  })
  geo.translate(0, 0, -1.12)
  geo.rotateY(-Math.PI / 2)
  geo.computeVertexNormals()
  cachedBusBodyGeo = geo
  return geo
}

function buildTrafficVehicle(
  kind: 'taxi_yellow' | 'qrotaxi' | 'qrobus' | 'car' | 'pickup',
  bodyHex: number
): {
  group: THREE.Group
  halfW: number
  halfL: number
  wheels: THREE.Object3D[]
  headlights: THREE.MeshStandardMaterial
  taillights: THREE.MeshStandardMaterial
} {
  const group = new THREE.Group()
  const wheels: THREE.Object3D[] = []

  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.72 })
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x1b2936, roughness: 0.12, metalness: 0.35 })
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xfff9e6, emissive: 0xffebb2, emissiveIntensity: 0.25 })
  const tlMat = new THREE.MeshStandardMaterial({ color: 0xcc1818, emissive: 0xbb0000, emissiveIntensity: 0.35 })

  const wheelGeo = new THREE.CylinderGeometry(0.32, 0.32, 0.21, 14)
  wheelGeo.rotateZ(Math.PI / 2)
  const rimGeo = new THREE.CylinderGeometry(0.18, 0.18, 0.22, 10)
  rimGeo.rotateZ(Math.PI / 2)
  const rimMat = new THREE.MeshStandardMaterial({ color: 0xd0d6dc, roughness: 0.3, metalness: 0.65 })
  const addWheel = (x: number, y: number, z: number, scale = 1) => {
    const wg = new THREE.Group()
    wg.position.set(x, y, z)
    wg.scale.setScalar(scale)
    wg.add(new THREE.Mesh(wheelGeo, darkMat))
    wg.add(new THREE.Mesh(rimGeo, rimMat))
    group.add(wg)
    wheels.push(wg)
  }

  let halfW = 0.92
  let halfL = 2.18

  if (kind === 'qrobus') {
    halfW = 1.32
    halfL = 4.82
    if (!cachedQrobusTex) cachedQrobusTex = createQrobusSideTex()
    const blueBody = new THREE.MeshStandardMaterial({ color: 0x1494eb, roughness: 0.32, metalness: 0.22 })
    const sideLiveryMat = new THREE.MeshStandardMaterial({ map: cachedQrobusTex, roughness: 0.32, metalness: 0.16 })

    const shell = new THREE.Mesh(getRoundedBusGeo(), blueBody)
    shell.castShadow = true
    group.add(shell)

    for (const sx of [-1.255, 1.255]) {
      const panel = new THREE.Mesh(new THREE.PlaneGeometry(8.5, 2.35), sideLiveryMat)
      panel.position.set(sx, 1.72, 0.05)
      panel.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2
      group.add(panel)
    }

    const ws = new THREE.Mesh(new THREE.BoxGeometry(2.26, 1.75, 0.24), darkMat)
    ws.position.set(0, 1.98, -4.52)
    ws.rotation.x = 0.12
    group.add(ws)

    const whiteTrim = new THREE.Mesh(new THREE.BoxGeometry(1.45, 0.38, 0.16), new THREE.MeshStandardMaterial({ color: 0xf4f7fa }))
    whiteTrim.position.set(0, 0.88, -4.6)
    group.add(whiteTrim)
    const rack = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.16, 0.56), darkMat)
    rack.position.set(0, 0.72, -4.9)
    group.add(rack)
    const rackBar = new THREE.Mesh(new THREE.BoxGeometry(1.25, 0.65, 0.06), darkMat)
    rackBar.position.set(0, 1.04, -5.05)
    group.add(rackBar)

    const led = new THREE.Mesh(
      new THREE.BoxGeometry(1.5, 0.2, 0.08),
      new THREE.MeshStandardMaterial({ color: 0xffb300, emissive: 0xff9900, emissiveIntensity: 1.3 })
    )
    led.position.set(0, 2.9, -4.4)
    group.add(led)

    for (const sx of [-0.88, 0.88]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.14, 8, 6), hlMat)
      hl.position.set(sx, 0.72, -4.62)
      group.add(hl)
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.42, 0.08), tlMat)
      tl.position.set(sx, 1.05, 4.62)
      group.add(tl)
    }

    addWheel(-1.14, 0.44, -2.75, 1.38)
    addWheel(1.14, 0.44, -2.75, 1.38)
    addWheel(-1.14, 0.44, 2.55, 1.38)
    addWheel(1.14, 0.44, 2.55, 1.38)
  } else if (kind === 'pickup') {
    halfW = 0.96
    halfL = 2.34
    const bodyMat = new THREE.MeshStandardMaterial({ color: bodyHex, roughness: 0.36, metalness: 0.34 })
    const lower = new THREE.Mesh(new THREE.CapsuleGeometry(0.42, 3.6, 6, 12), bodyMat)
    lower.rotation.x = Math.PI / 2
    lower.scale.set(2.05, 1.0, 0.78)
    lower.position.set(0, 0.68, 0)
    lower.castShadow = true
    group.add(lower)

    const cab = new THREE.Mesh(new THREE.BoxGeometry(1.64, 0.64, 1.75), bodyMat)
    cab.position.set(0, 1.28, -0.35)
    cab.castShadow = true
    group.add(cab)
    const glass = new THREE.Mesh(new THREE.BoxGeometry(1.66, 0.44, 1.42), glassMat)
    glass.position.set(0, 1.3, -0.36)
    group.add(glass)
    const bed = new THREE.Mesh(new THREE.BoxGeometry(1.5, 0.16, 1.68), darkMat)
    bed.position.set(0, 0.94, 1.32)
    group.add(bed)

    for (const sx of [-0.62, 0.62]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), hlMat)
      hl.position.set(sx, 0.74, -2.22)
      group.add(hl)
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.24, 0.06), tlMat)
      tl.position.set(sx, 0.76, 2.22)
      group.add(tl)
    }
    addWheel(-0.84, 0.35, -1.35, 1.08)
    addWheel(0.84, 0.35, -1.35, 1.08)
    addWheel(-0.84, 0.35, 1.35, 1.08)
    addWheel(0.84, 0.35, 1.35, 1.08)
  } else {
    const isYellowTaxi = kind === 'taxi_yellow'
    const isQroTaxi = kind === 'qrotaxi'
    const paintColor = isYellowTaxi ? 0xf7c808 : isQroTaxi ? 0xf4f6f8 : bodyHex
    const paintMat = new THREE.MeshStandardMaterial({ color: paintColor, roughness: 0.3, metalness: isYellowTaxi ? 0.18 : 0.4 })

    const body = new THREE.Mesh(getRoundedSedanGeo(), paintMat)
    body.castShadow = true
    group.add(body)

    for (const sx of [-0.875, 0.875]) {
      const win = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.36, 1.72), glassMat)
      win.position.set(sx, 1.18, 0.04)
      group.add(win)
    }
    const fws = new THREE.Mesh(new THREE.BoxGeometry(1.38, 0.46, 0.06), glassMat)
    fws.position.set(0, 1.19, -0.84)
    fws.rotation.x = 0.68
    group.add(fws)
    const rws = new THREE.Mesh(new THREE.BoxGeometry(1.32, 0.42, 0.06), glassMat)
    rws.position.set(0, 1.18, 1.08)
    rws.rotation.x = -0.62
    group.add(rws)

    if (isYellowTaxi) {
      if (!cachedClassicTaxiHoodTex) cachedClassicTaxiHoodTex = createClassicTaxiHoodTex()
      if (!cachedClassicTaxiSideTex) cachedClassicTaxiSideTex = createClassicTaxiSideTex()
      const hoodPlane = new THREE.Mesh(
        new THREE.PlaneGeometry(1.42, 0.88),
        new THREE.MeshStandardMaterial({ map: cachedClassicTaxiHoodTex, roughness: 0.32 })
      )
      hoodPlane.rotation.x = -Math.PI / 2 + 0.08
      hoodPlane.position.set(0, 0.945, -1.42)
      group.add(hoodPlane)
      const sideMat = new THREE.MeshStandardMaterial({ map: cachedClassicTaxiSideTex, roughness: 0.32 })
      for (const sx of [-0.885, 0.885]) {
        const sp = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.56), sideMat)
        sp.position.set(sx, 0.68, 0.05)
        sp.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2
        group.add(sp)
      }
      const topper = new THREE.Mesh(
        new THREE.BoxGeometry(0.5, 0.14, 0.2),
        new THREE.MeshStandardMaterial({ color: 0xffe042, emissive: 0xffb300, emissiveIntensity: 0.5 })
      )
      topper.position.set(0, 1.56, 0)
      group.add(topper)
    } else if (isQroTaxi) {
      if (!cachedQrotaxiSideTex) cachedQrotaxiSideTex = createQroTaxiSideTex()
      const skyBlueMat = new THREE.MeshStandardMaterial({ color: 0x1b9ad6, roughness: 0.3 })
      const yellowMat = new THREE.MeshStandardMaterial({ color: 0xf7c808, roughness: 0.3 })
      const hoodYellow = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.08, 0.9), yellowMat)
      hoodYellow.position.set(0, 0.91, -1.42); hoodYellow.rotation.x = 0.08; group.add(hoodYellow)
      const frontBlue = new THREE.Mesh(new THREE.BoxGeometry(1.56, 0.44, 0.36), skyBlueMat)
      frontBlue.position.set(0, 0.54, -1.96); group.add(frontBlue)
      const roofYellow = new THREE.Mesh(new THREE.BoxGeometry(1.36, 0.06, 1.15), yellowMat)
      roofYellow.position.set(0, 1.49, 0.08); group.add(roofYellow)
      const sideMat = new THREE.MeshStandardMaterial({ map: cachedQrotaxiSideTex, roughness: 0.32 })
      for (const sx of [-0.885, 0.885]) {
        const sp = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.62), sideMat)
        sp.position.set(sx, 0.64, 0.04)
        sp.rotation.y = sx > 0 ? Math.PI / 2 : -Math.PI / 2
        group.add(sp)
      }
    }

    for (const sx of [-0.6, 0.6]) {
      const hl = new THREE.Mesh(new THREE.SphereGeometry(0.11, 8, 6), hlMat)
      hl.scale.set(1.2, 0.75, 1.1); hl.position.set(sx, 0.72, -2.02); group.add(hl)
      const tl = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), tlMat)
      tl.scale.set(1.3, 0.7, 0.7); tl.position.set(sx, 0.76, 2.02); group.add(tl)
    }

    addWheel(-0.82, 0.32, -1.24, 1.0)
    addWheel(0.82, 0.32, -1.24, 1.0)
    addWheel(-0.82, 0.32, 1.24, 1.0)
    addWheel(0.82, 0.32, 1.24, 1.0)
  }

  return { group, halfW, halfL, wheels, headlights: hlMat, taillights: tlMat }
}

function buildPedestrian(shirtColor: number, pantsColor: number, skinColor: number) {
  const group = new THREE.Group()
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirtColor, roughness: 0.85 })
  const pantsMat = new THREE.MeshStandardMaterial({ color: pantsColor, roughness: 0.88 })
  const skinMat = new THREE.MeshStandardMaterial({ color: skinColor, roughness: 0.75 })
  const hairMat = new THREE.MeshStandardMaterial({ color: 0x221b17, roughness: 0.9 })

  const torso = new THREE.Mesh(new THREE.CapsuleGeometry(0.17, 0.32, 4, 8), shirtMat)
  torso.position.y = 1.12; torso.castShadow = true; group.add(torso)
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.135, 10, 8), skinMat)
  head.position.y = 1.56; group.add(head)
  const hair = new THREE.Mesh(new THREE.SphereGeometry(0.14, 10, 6, 0, Math.PI * 2, 0, Math.PI * 0.55), hairMat)
  hair.position.y = 1.58; group.add(hair)

  const legGeo = new THREE.CapsuleGeometry(0.068, 0.58, 4, 6); legGeo.translate(0, -0.32, 0)
  const leftLeg = new THREE.Mesh(legGeo, pantsMat); leftLeg.position.set(-0.095, 0.84, 0); group.add(leftLeg)
  const rightLeg = new THREE.Mesh(legGeo, pantsMat); rightLeg.position.set(0.095, 0.84, 0); group.add(rightLeg)

  const armGeo = new THREE.CapsuleGeometry(0.05, 0.38, 4, 6); armGeo.translate(0, -0.22, 0)
  const leftArm = new THREE.Mesh(armGeo, shirtMat); leftArm.position.set(-0.23, 1.34, 0); group.add(leftArm)
  const rightArm = new THREE.Mesh(armGeo, shirtMat); rightArm.position.set(0.23, 1.34, 0); group.add(rightArm)

  return { group, leftLeg, rightLeg, leftArm, rightArm }
}

/**
 * Helper to create Querétaro standard silver-steel traffic signal gantry with street-name plaque!
 * Matches user voice instruction: "copia el diseño de los semáforos, todos se ven así con su leyenda de la calle"
 */
function buildQueretaroTrafficLight(streetLabel: string, span = 7.4): THREE.Group {
  const g = new THREE.Group()
  const galvMat = new THREE.MeshStandardMaterial({ color: 0xadb4bc, roughness: 0.42, metalness: 0.65 })
  const housingMat = new THREE.MeshStandardMaterial({ color: 0x1e2024, roughness: 0.55 })
  const redGlow = new THREE.MeshStandardMaterial({ color: 0xff2222, emissive: 0xff1111, emissiveIntensity: 1.8 })
  const ambGlow = new THREE.MeshStandardMaterial({ color: 0xffb300, emissive: 0xff9900, emissiveIntensity: 0.25 })
  const grnGlow = new THREE.MeshStandardMaterial({ color: 0x22e055, emissive: 0x11cc44, emissiveIntensity: 1.8 })

  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 6.2, 8), galvMat)
  pole.position.set(0, 3.1, 0)
  g.add(pole)
  const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.1, span, 8), galvMat)
  arm.rotation.x = Math.PI / 2
  arm.position.set(0, 5.95, -span * 0.48)
  g.add(arm)

  // Street-name plaque mounted on crossbar (exact Querétaro traffic-light detail!)
  const plaqueTex = makeSignTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#f2f4f7'; ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#181a1e'; ctx.lineWidth = 5; ctx.strokeRect(3, 3, w - 6, h - 6)
    ctx.fillStyle = '#14161a'; ctx.font = '800 24px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
    ctx.fillText(streetLabel, w / 2, h / 2 + 1)
  })
  const plaque = new THREE.Mesh(
    new THREE.BoxGeometry(0.08, 0.46, 2.2),
    new THREE.MeshStandardMaterial({ map: plaqueTex, roughness: 0.4 })
  )
  plaque.position.set(0, 6.38, -span * 0.45)
  g.add(plaque)

  for (const zOff of [-span * 0.34, -span * 0.68]) {
    const box = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.96, 0.34), housingMat)
    box.position.set(0, 5.55, zOff)
    g.add(box)
    const rl = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), redGlow); rl.position.set(-0.17, 5.78, zOff); g.add(rl)
    const al = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), ambGlow); al.position.set(-0.17, 5.55, zOff); g.add(al)
    const gl = new THREE.Mesh(new THREE.SphereGeometry(0.09, 6, 6), grnGlow); gl.position.set(-0.17, 5.32, zOff); g.add(gl)
  }
  return g
}

/**
 * Dense, named real-world Calzada de los Arcos corridor + Detailed Explanada de Bernardo Quintana × Los Arcos!
 * Every real storefront name read directly from user's Street View footage!
 */
function buildArcosCorridorProps(
  p1: [number, number],
  ux: number,
  uz: number,
  nx: number,
  nz: number,
  rotAlong: number
): THREE.Group {
  const group = new THREE.Group()

  const placeAt = (along: number, perp: number, yawExtra = 0): THREE.Group => {
    const g = new THREE.Group()
    g.position.set(p1[0] + ux * along + nx * perp, 0, p1[1] + uz * along + nz * perp)
    g.rotation.y = rotAlong + yawExtra
    group.add(g)
    return g
  }

  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.5, metalness: 0.65 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: 0.48, metalness: 0.6 })
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc4, roughness: 0.9 })
  const pinkPlazaMat = new THREE.MeshStandardMaterial({ color: 0xdca594, roughness: 0.86 })
  const pinkParapetMat = new THREE.MeshStandardMaterial({ color: 0xc97b68, roughness: 0.8 })
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x9ec4d6, transparent: true, opacity: 0.35, roughness: 0.1 })
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4e2d, roughness: 0.82 })
  const fenceGreyMat = new THREE.MeshStandardMaterial({ color: 0x7b8087, roughness: 0.65, metalness: 0.4 })
  const greenFenceMat = new THREE.MeshStandardMaterial({ color: 0x1b5239, roughness: 0.6, metalness: 0.4 })
  const treeLeafMat = new THREE.MeshStandardMaterial({ color: 0x4b7f38, roughness: 0.88 })
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x5c4738, roughness: 0.94 })

  // --- 1. DETAILED EXPLANADA DE BLVD. BERNARDO QUINTANA × LOS ARCOS (shot_01–shot_05!) ---
  const bqExplanada = placeAt(910, 0, 0)
  const trenchDark = new THREE.MeshBasicMaterial({ color: 0x1c1f24 })
  const yellowLineMat = new THREE.MeshBasicMaterial({ color: 0xf7c600 })

  for (const side of [-1, 1]) {
    // Wide salmon-pink stone pedestrian plaza apron spanning BQ crossing
    const deck = new THREE.Mesh(new THREE.BoxGeometry(74, 0.18, 26), pinkPlazaMat)
    deck.position.set(0, 0.09, side * 27)
    deck.receiveShadow = true
    bqExplanada.add(deck)

    // Depressed paso-a-desnivel trench running under the pedestrian plaza + yellow stripe along trench floor
    const zPos = side * 26
    const pit = new THREE.Mesh(new THREE.BoxGeometry(16, 0.22, 34), trenchDark)
    pit.position.set(0, 0.03, zPos + side * 6)
    bqExplanada.add(pit)
    const pitLine = new THREE.Mesh(new THREE.BoxGeometry(0.3, 0.24, 30), yellowLineMat)
    pitLine.position.set(0, 0.04, zPos + side * 6)
    bqExplanada.add(pitLine)

    // Pink cantera parapet walls + black ornate wrought-iron railings framing the trench!
    for (const wx of [-8.2, 8.2]) {
      const pWall = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.9, 30), pinkParapetMat)
      pWall.position.set(wx, 0.45, zPos + side * 6)
      pWall.castShadow = true
      bqExplanada.add(pWall)
      const cap = new THREE.Mesh(new THREE.BoxGeometry(0.84, 0.14, 30.2), concreteMat)
      cap.position.set(wx, 0.94, zPos + side * 6)
      bqExplanada.add(cap)
      const topRail = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.1, 30), darkSteel)
      topRail.position.set(wx, 1.62, zPos + side * 6)
      bqExplanada.add(topRail)
      const midRail = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.07, 30), darkSteel)
      midRail.position.set(wx, 1.28, zPos + side * 6)
      bqExplanada.add(midRail)
      for (let rz = -14; rz <= 14; rz += 2.0) {
        const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.68, 0.08), darkSteel)
        post.position.set(wx, 1.28, zPos + side * 6 + rz)
        bqExplanada.add(post)
      }
    }
    const endWall = new THREE.Mesh(new THREE.BoxGeometry(17.1, 0.9, 0.68), pinkParapetMat)
    endWall.position.set(0, 0.45, zPos - side * 8.5)
    bqExplanada.add(endWall)
    const endRail = new THREE.Mesh(new THREE.BoxGeometry(17.1, 0.1, 0.12), darkSteel)
    endRail.position.set(0, 1.62, zPos - side * 8.5)
    bqExplanada.add(endRail)

    // Black bollards + curved gooseneck lampposts + leafy plaza shade trees + stone benches right on the explanada (shot_01 & shot_02!)
    for (let bx = -22; bx <= 22; bx += 4.2) {
      if (Math.abs(bx) < 9.5) continue
      const bol = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.15, 0.85, 8), darkSteel)
      bol.position.set(bx, 0.42, side * 14.6)
      bqExplanada.add(bol)
    }
    for (const tx of [-18, 18]) {
      // Explanada stone planter with shade tree & wooden bench
      const planter = new THREE.Mesh(new THREE.BoxGeometry(4.2, 0.48, 4.2), pinkParapetMat)
      planter.position.set(tx, 0.24, side * 24)
      bqExplanada.add(planter)
      const tr = new THREE.Mesh(new THREE.CylinderGeometry(0.18, 0.28, 3.2, 7), trunkMat)
      tr.position.set(tx, 1.8, side * 24)
      bqExplanada.add(tr)
      const cr = new THREE.Mesh(new THREE.IcosahedronGeometry(2.4, 1), treeLeafMat)
      cr.scale.set(1.2, 0.75, 1.15)
      cr.position.set(tx, 4.5, side * 24)
      cr.castShadow = true
      bqExplanada.add(cr)

      // Tall black curved colonial streetlamp on explanada
      const lp = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.12, 6.2, 6), darkSteel)
      lp.position.set(tx * 0.72, 3.1, side * 16.2)
      bqExplanada.add(lp)
      const lb = new THREE.Mesh(
        new THREE.SphereGeometry(0.28, 8, 6),
        new THREE.MeshStandardMaterial({ color: 0xfff3d4, emissive: 0xffc055, emissiveIntensity: 0.4 })
      )
      lb.position.set(tx * 0.72, 6.3, side * 16.2)
      bqExplanada.add(lb)
    }
  }

  // Yellow sticker-bombed pedestrian warning sign on the pier nose (shot_03!)
  const pedSignTex = makeSignTex(128, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f7c600'; ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#181818'; ctx.lineWidth = 6; ctx.strokeRect(4, 4, w - 8, h - 8)
    ctx.fillStyle = '#181818'; ctx.beginPath(); ctx.arc(w / 2, 34, 12, 0, Math.PI * 2); ctx.fill(); ctx.fillRect(w / 2 - 8, 48, 16, 36)
    ctx.fillStyle = '#e53935'; ctx.fillRect(16, 78, 28, 22)
    ctx.fillStyle = '#1e88e5'; ctx.fillRect(72, 68, 34, 24)
    ctx.fillStyle = '#43a047'; ctx.fillRect(42, 92, 26, 20)
  })
  const pPost = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.5, 6), darkSteel)
  pPost.position.set(-34, 1.25, 2.2); bqExplanada.add(pPost)
  const pPlate = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.9, 0.06), new THREE.MeshStandardMaterial({ map: pedSignTex }))
  pPlate.position.set(-34, 2.35, 2.2); pPlate.rotation.z = Math.PI / 4; bqExplanada.add(pPlate)

  // Overhead green highway sign gantries at BQ (shot_01 & shot_04!)
  const makeHighwaySign = (along: number, perp: number, yaw: number, l1: string, l2: string) => {
    const tex = makeSignTex(512, 160, (ctx, w, h) => {
      ctx.fillStyle = '#0d6b38'; ctx.fillRect(0, 0, w, h)
      ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 8; ctx.strokeRect(8, 8, w - 16, h - 16)
      ctx.fillStyle = '#ffffff'; ctx.font = '800 30px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'
      ctx.fillText(l1, w / 2, 62); ctx.font = '700 24px "Plus Jakarta Sans", sans-serif'; ctx.fillText(l2, w / 2, 114)
    })
    const sg = placeAt(along, perp, yaw)
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.14, 0.16, 6.4, 8), darkSteel); p.position.set(0, 3.2, 0); sg.add(p)
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.22, 6.8), darkSteel); arm.position.set(0, 5.8, -3.2); sg.add(arm)
    const board = new THREE.Mesh(new THREE.BoxGeometry(0.16, 1.55, 5.1), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.35 }))
    board.position.set(0, 5.8, -4.1); sg.add(board)
  }
  makeHighwaySign(872, 14.5, 0, 'QUERÉTARO Centro ↑', 'JURIQUILLA →  ·  B. QUINTANA')
  makeHighwaySign(952, -15.0, Math.PI, 'MÉXICO ↑  ·  AEROPUERTO ←', 'CALZADA DE LOS ARCOS')

  // --- 2. CONTINUOUS NAMED COMMERCIAL CORRIDOR ALONG BOTH SIDES OF CALZADA DE LOS ARCOS ---
  const addStore = (
    along: number, perp: number, yaw: number,
    w: number, h: number, d: number, bodyColor: number, faceTex?: THREE.CanvasTexture,
    opts?: { pergola?: boolean; umbrellas?: boolean; bollards?: boolean; awningColor?: number; greenFence?: boolean; metalFence?: boolean }
  ) => {
    const g = placeAt(along, perp, yaw)
    const wallMat = new THREE.MeshStandardMaterial({ color: bodyColor, roughness: 0.78 })
    const faceMat = faceTex ? new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.45 }) : wallMat
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
      wallMat, wallMat, new THREE.MeshStandardMaterial({ color: 0xbdaea0, roughness: 0.9 }), wallMat, wallMat, faceMat
    ])
    box.position.set(0, h * 0.5, d * 0.5); box.castShadow = true; box.receiveShadow = true; g.add(box)

    if (opts?.awningColor !== undefined) {
      const aw = new THREE.Mesh(new THREE.BoxGeometry(w + 0.2, 0.32, 2.2), new THREE.MeshStandardMaterial({ color: opts.awningColor }))
      aw.position.set(0, 3.3, -1.0); aw.rotation.x = 0.22; g.add(aw)
    }
    if (opts?.pergola) {
      const can = new THREE.Mesh(new THREE.BoxGeometry(w - 0.6, 0.16, 3.2), new THREE.MeshStandardMaterial({ color: 0xf4f2ee }))
      can.position.set(0, 3.35, -1.6); can.rotation.x = 0.08; g.add(can)
      for (let px = -w * 0.42; px <= w * 0.42; px += 3.6) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.14, 3.35, 0.14), darkSteel); col.position.set(px, 1.67, -2.9); g.add(col)
      }
      const rail = new THREE.Mesh(new THREE.BoxGeometry(w - 0.4, 1.1, 0.18), darkSteel); rail.position.set(0, 0.55, -3.0); g.add(rail)
    }
    if (opts?.umbrellas) {
      const umbMat = new THREE.MeshStandardMaterial({ color: 0xd13838, roughness: 0.7 })
      for (const uxPos of [-3.4, 0, 3.4]) {
        const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 2.4, 6), darkSteel); pole.position.set(uxPos, 1.2, -1.7); g.add(pole)
        const top = new THREE.Mesh(new THREE.ConeGeometry(1.45, 0.55, 8), umbMat); top.position.set(uxPos, 2.45, -1.7); g.add(top)
      }
    }
    if (opts?.bollards) {
      const yMat = new THREE.MeshStandardMaterial({ color: 0xf7c600 })
      for (let bx = -w * 0.45; bx <= w * 0.45; bx += 2.2) {
        const b = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.09, 0.85, 6), darkSteel); b.position.set(bx, 0.42, -1.0); g.add(b)
        const r = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.12, 6), yMat); r.position.set(bx, 0.72, -1.0); g.add(r)
      }
    }
    if (opts?.greenFence) {
      for (let fx = -w * 0.46; fx <= w * 0.46; fx += 0.9) {
        const bar = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.65, 0.12), greenFenceMat); bar.position.set(fx, 0.82, -1.35); g.add(bar)
      }
    }
    if (opts?.metalFence) {
      const sheet = new THREE.Mesh(new THREE.BoxGeometry(w, 2.8, 0.2), fenceGreyMat); sheet.position.set(0, 1.4, -0.3); g.add(sheet)
    }
  }

  // Real named business facade textures read directly from user's Street View tours!
  const oxxoTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#ece9e2'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#d91e26'; ctx.fillRect(0, 18, w, 74)
    ctx.fillStyle = '#ffcc00'; ctx.fillRect(0, 86, w, 12); ctx.fillRect(0, 14, w, 8)
    ctx.fillStyle = '#ffffff'; ctx.beginPath(); ctx.roundRect(w / 2 - 92, 24, 184, 58, 12); ctx.fill()
    ctx.fillStyle = '#d91e26'; ctx.font = '900 48px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'; ctx.fillText('OXXO', w / 2, 54)
    ctx.fillStyle = '#2b3c4a'; ctx.fillRect(28, 118, w - 56, 126); ctx.fillStyle = '#d91e26'; ctx.fillRect(28, 178, w - 56, 10)
  })
  const farmAhorroTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f5f4f2'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#d31f26'; ctx.beginPath(); ctx.roundRect(42, 22, w - 84, 78, 36); ctx.fill()
    ctx.fillStyle = '#ffffff'; ctx.font = '900 32px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('Farmacias del Ahorro', w / 2, 56)
    ctx.font = '700 20px "Plus Jakarta Sans", sans-serif'; ctx.fillText('CONSULTORIO MÉDICO', w / 2, 86)
    ctx.fillStyle = '#294054'; ctx.fillRect(36, 118, w - 72, 126)
  })
  const dentalTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f8f9fa'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#0e85c8'; ctx.fillRect(58, 38, 56, 56)
    ctx.fillStyle = '#1b4965'; ctx.font = '800 34px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'left'
    ctx.fillText('Dental Acueducto', 128, 68)
    ctx.font = '600 20px "Plus Jakarta Sans", sans-serif'; ctx.fillStyle = '#4a6b82'; ctx.fillText('Clínica dental · 442 195 3680', 128, 96)
    ctx.fillStyle = '#d4dae0'; ctx.fillRect(32, 128, w - 64, 122)
    ctx.fillStyle = '#384652'; ctx.fillRect(160, 140, 180, 110)
  })
  const nortenoTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1d1f22'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#2d3036'; ctx.fillRect(0, 18, w, 74)
    ctx.fillStyle = '#ffffff'; ctx.font = '900 42px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('NORTEÑO GRILL', w / 2, 68)
    ctx.fillStyle = '#363b42'; ctx.fillRect(28, 112, w - 56, 130)
    ctx.fillStyle = 'rgba(255,195,95,0.28)'; for (let x = 44; x < w - 50; x += 90) ctx.fillRect(x, 128, 68, 96)
  })
  const podadorasTex = makeSignTex(512, 224, (ctx, w, h) => {
    ctx.fillStyle = '#ede8e0'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#c92323'; ctx.fillRect(0, 18, w, 58)
    ctx.fillStyle = '#ffffff'; ctx.font = '900 26px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('PODADORAS · MOTOBOMBAS', w / 2, 54)
    ctx.fillStyle = '#2e7d32'; ctx.fillRect(28, 92, 190, 118)
    ctx.fillStyle = '#262b30'; ctx.fillRect(240, 92, 240, 118)
  })
  const studio36Tex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#e8e2d8'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#1d2228'; ctx.fillRect(20, 20, 220, 74)
    ctx.fillStyle = '#ffffff'; ctx.font = '800 32px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('STUDIO 36', 130, 68)
    // Vibrant urban mural beside Studio 36 (sheet_15 bottom-right!)
    ctx.fillStyle = '#29b6f6'; ctx.fillRect(260, 18, 232, 222)
    ctx.fillStyle = '#ff7043'; ctx.beginPath(); ctx.arc(340, 128, 56, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#ffee58'; ctx.beginPath(); ctx.arc(420, 110, 42, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#2c343d'; ctx.fillRect(28, 110, 204, 134)
  })
  const mcWallTex = makeSignTex(512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#f25c19'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#ffffff'; ctx.font = '900 44px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'left'; ctx.fillText('ARMANDO', 34, 96)
    ctx.font = '800 22px "Plus Jakarta Sans", sans-serif'; ctx.fillText('MOVIMIENTO', 330, 84); ctx.fillText('CIUDADANO', 330, 112)
  })
  const selvaTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#1b4731'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#8b261d'; ctx.fillRect(0, 108, w, 46)
    ctx.fillStyle = '#f7e6c4'; ctx.font = '800 32px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('SELVA TAURINA LOS ARCOS', w / 2, 140)
    ctx.fillStyle = '#14241c'; ctx.fillRect(28, 168, w - 56, 76)
  })
  const bufaloTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#c4a978'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#6e4526'; ctx.fillRect(36, 36, w - 72, 68)
    ctx.fillStyle = '#ff9800'; ctx.font = '900 38px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('BÚFALO · NOTARÍA 34', w / 2, 82)
    ctx.fillStyle = '#382a1e'; ctx.fillRect(28, 128, w - 56, 118)
  })
  const unicaTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#3c3e3f'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#55585a'; ctx.fillRect(0, 0, w, 58)
    ctx.fillStyle = '#f8f6f2'; ctx.font = '700 38px "Fraunces", Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText('LA ÚNICA', w / 2, 42)
    ctx.fillStyle = '#252b30'; ctx.fillRect(24, 72, w - 48, 152)
  })
  const cerveceriaTex = makeSignTex(512, 224, (ctx, w, h) => {
    ctx.fillStyle = '#e8e2d8'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#18345e'; ctx.fillRect(0, 16, w, 68)
    ctx.fillStyle = '#ffffff'; ctx.font = '900 28px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('CAFETERÍA · CERVECERÍA', w / 2, 58)
    ctx.fillStyle = '#333b42'; for (let x = 30; x < w - 40; x += 95) ctx.fillRect(x, 102, 74, 104)
  })
  const rentaTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#f2f0ec'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#222a30'; ctx.fillRect(16, 16, w - 32, 90)
    ctx.fillStyle = '#995c44'; ctx.fillRect(0, 110, w, 24)
    ctx.fillStyle = '#ffffff'; ctx.fillRect(22, 142, 210, 104)
    ctx.fillStyle = '#d32323'; ctx.font = '900 46px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('RENTA', 127, 190)
    ctx.fillStyle = '#1d3557'; ctx.font = '800 22px "Plus Jakarta Sans", sans-serif'; ctx.fillText('442 168 3036', 127, 228)
    ctx.fillStyle = '#4ecdc4'; ctx.fillRect(256, 146, 230, 96)
  })
  const xochitlTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#a84d3a'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#221f1e'; ctx.fillRect(18, 18, w - 36, 56)
    ctx.fillStyle = '#ffe184'; ctx.font = '800 32px "Fraunces", Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText('XÓCHITL · COCINA', w / 2, 56)
    ctx.fillStyle = '#2a85b8'; ctx.fillRect(24, 92, 145, 148); ctx.fillStyle = '#262423'; ctx.fillRect(190, 96, 128, 154)
  })
  const cocaTex = makeSignTex(512, 192, (ctx, w, h) => {
    ctx.fillStyle = '#f2f0ec'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#d91e26'; ctx.fillRect(0, 22, w, 58)
    ctx.fillStyle = '#ffffff'; ctx.font = 'italic 800 40px Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText('Coca-Cola', w / 2, 62)
    ctx.fillStyle = '#333b42'; ctx.fillRect(32, 98, w - 64, 82)
  })
  const grupoTex = makeSignTex(512, 256, (ctx, w, h) => {
    ctx.fillStyle = '#9c1c28'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#1d1d1f'; ctx.fillRect(20, 24, w - 40, 56)
    ctx.fillStyle = '#f7e6c4'; ctx.font = '800 28px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('GRUPO ACUEDUCTO', w / 2, 60)
    ctx.fillStyle = '#262423'; for (let x = 40; x < w - 50; x += 140) ctx.fillRect(x, 108, 100, 128)
  })

  // SE SIDE (+18.2m) — dense continuous row of real named businesses from Mirador to East!
  addStore(115, 18.2, 0, 20, 6.4, 8.0, 0xf8f9fa, dentalTex)           // Dental Acueducto
  addStore(168, 18.2, 0, 22, 6.2, 8.0, 0xf5f4f2, farmAhorroTex)       // Farmacias del Ahorro
  addStore(255, 18.0, 0, 20, 5.8, 8.0, 0x9b4634, xochitlTex, { umbrellas: true })
  addStore(318, 18.4, 0, 22, 6.0, 8.0, 0xede8e0, podadorasTex)        // Podadoras · Motobombas
  addStore(382, 18.4, 0, 22, 7.2, 8.5, 0x1d1f22, nortenoTex)          // Norteño Grill
  addStore(442, 18.5, 0, 22, 6.6, 8.0, 0xe8e2d8, studio36Tex)         // Studio 36 + Mural
  addStore(510, 18.4, 0, 22, 6.6, 9.0, 0x3b3d3e, unicaTex, { pergola: true }) // La Única
  addStore(595, 18.6, 0, 26, 6.8, 8.5, 0xede5d8, oxxoTex)             // OXXO mid-Arcos
  addStore(690, 18.6, 0, 24, 6.2, 8.0, 0xe0d1c0)
  addStore(765, 18.5, 0, 22, 6.4, 8.0, 0xd5b391)
  addStore(835, 18.2, 0, 18, 5.4, 7.5, 0xeae5dc, oxxoTex)             // OXXO BQ corner
  addStore(858, 18.5, 0, 22, 7.2, 8.5, 0xc4a978, bufaloTex)           // Búfalo · Notaría 34
  addStore(995, 18.5, 0, 24, 5.6, 8.0, 0xf2f0ec, cocaTex)             // Coca-Cola strip
  addStore(1040, 18.2, 0, 20, 6.6, 8.0, 0xedeae4, rentaTex)           // Renta 442 168 3036
  addStore(1110, 18.5, 0, 28, 7.0, 9.0, 0xe6d6c3)

  // NW SIDE (-18.6m) — dense continuous row wrapping EVERY landmark & electoral wall!
  addStore(185, -18.5, Math.PI, 20, 6.8, 8.5, 0x2a69b0)
  addStore(265, -18.5, Math.PI, 22, 6.2, 8.0, 0x9c1c28, grupoTex)     // Grupo Acueducto
  addStore(340, -18.6, Math.PI, 24, 6.6, 8.0, 0xe5d8c8)
  addStore(408, -18.4, Math.PI, 22, 5.8, 8.0, 0xdfe0e2, cerveceriaTex)// Cafetería · Cervecería
  addStore(490, -18.6, Math.PI, 28, 6.5, 8.5, 0xd8c3b0)
  addStore(610, -18.8, Math.PI, 26, 7.4, 8.5, 0xece3d8)
  addStore(715, -18.8, Math.PI, 24, 6.2, 8.0, 0xc2b8ac, undefined, { metalFence: true })
  addStore(785, -18.5, Math.PI, 24, 7.2, 9.0, 0xdfe2e6)
  addStore(818, -18.2, Math.PI, 20, 3.8, 2.2, 0xf25c19, mcWallTex, { bollards: true })
  addStore(848, -18.6, Math.PI, 22, 6.8, 8.5, 0xece8e0)
  addStore(958, -18.4, Math.PI, 24, 7.4, 9.5, 0x1b4731, selvaTex, { awningColor: 0x8b261d, greenFence: true, bollards: true })
  addStore(1020, -18.5, Math.PI, 28, 6.4, 8.5, 0xd8d3cb)
  addStore(1095, -18.6, Math.PI, 26, 5.8, 8.0, 0xe5d6c3)

  // --- 3. QROBÚS BUS STOP SHELTERS + ILLUMINATED ELECTORAL/CIVIC MUPIs ---
  const mupiTextures = [
    makeSignTex(256, 384, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#78142c'); g.addColorStop(1, '#4c0b1c')
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#f5d28b'; ctx.font = '800 22px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('LAS MUJERES', w / 2, 115)
      ctx.fillStyle = '#ffffff'; ctx.font = '900 30px sans-serif'; ctx.fillText('TRANSFORMAN', w / 2, 158); ctx.fillText('QUERÉTARO', w / 2, 198)
      ctx.fillStyle = '#f4e8dc'; ctx.font = '700 18px sans-serif'; ctx.fillText('QROBÚS · CONTIGO', w / 2, 275)
    }),
    makeSignTex(256, 384, (ctx, w, h) => {
      const g = ctx.createLinearGradient(0, 0, 0, h); g.addColorStop(0, '#0f52ba'); g.addColorStop(1, '#082d6b')
      ctx.fillStyle = g; ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#ffffff'; ctx.font = '900 30px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('QUERÉTARO', w / 2, 128)
      ctx.fillStyle = '#ffd026'; ctx.font = '800 24px sans-serif'; ctx.fillText('AVANZA CONTIGO', w / 2, 174)
    }),
    makeSignTex(256, 384, (ctx, w, h) => {
      ctx.fillStyle = '#f26522'; ctx.fillRect(0, 0, w, h)
      ctx.fillStyle = '#ffffff'; ctx.font = '900 32px sans-serif'; ctx.textAlign = 'center'; ctx.fillText('LO NUEVO', w / 2, 132); ctx.fillText('EN QUERÉTARO', w / 2, 174)
      ctx.font = '800 20px sans-serif'; ctx.fillText('MOVIMIENTO CIUDADANO', w / 2, 260)
    })
  ]

  const busStops: [number, number, number][] = [
    [335, 14.3, 0],
    [555, -15.3, Math.PI],
    [750, 14.3, 0],
    [1085, -15.3, Math.PI]
  ]
  busStops.forEach(([along, perp, yaw], idx) => {
    const s = placeAt(along, perp, yaw)
    s.add(new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.12, 2.2), concreteMat))
    for (const px of [-2.2, 0.8]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 2.55, 8), bronzeMat); post.position.set(px, 1.32, 0.72); s.add(post)
    }
    const roof = new THREE.Mesh(new THREE.BoxGeometry(4.4, 0.11, 1.85), bronzeMat); roof.position.set(-0.6, 2.6, 0.1); roof.rotation.x = 0.06; s.add(roof)
    const backGlass = new THREE.Mesh(new THREE.BoxGeometry(3.0, 1.85, 0.05), glassMat); backGlass.position.set(-0.7, 1.4, 0.72); s.add(backGlass)
    const bench = new THREE.Mesh(new THREE.BoxGeometry(2.3, 0.09, 0.48), woodMat); bench.position.set(-0.7, 0.52, 0.42); s.add(bench)
    const mupiMat = new THREE.MeshStandardMaterial({
      map: mupiTextures[idx % mupiTextures.length],
      emissive: 0xffffff, emissiveMap: mupiTextures[idx % mupiTextures.length], emissiveIntensity: 0.25
    })
    const mupiFrame = new THREE.Mesh(new THREE.BoxGeometry(0.18, 2.05, 1.28), darkSteel); mupiFrame.position.set(1.75, 1.38, 0.15); s.add(mupiFrame)
    const mupiPoster = new THREE.Mesh(new THREE.BoxGeometry(0.21, 1.82, 1.12), mupiMat); mupiPoster.position.set(1.75, 1.38, 0.15); s.add(mupiPoster)
    const waiter = buildPedestrian(idx % 2 === 0 ? 0x2d5e8c : 0xc94a38, 0x2c3038, 0xc78f69)
    waiter.group.position.set(-1.35, 0.12, -0.05); waiter.group.rotation.y = Math.PI; s.add(waiter.group)
  })

  // --- 4. QROBICI MUNICIPAL BIKE STATIONS ---
  const bikeBlueMat = new THREE.MeshStandardMaterial({ color: 0x1e88e5, roughness: 0.35 })
  const bikeWheelGeo = new THREE.TorusGeometry(0.31, 0.035, 6, 14)
  for (const [along, perp, yaw] of [[572, -16.2, Math.PI], [352, 15.2, 0]] as [number, number, number][]) {
    const st = placeAt(along, perp, yaw)
    st.add(new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.1, 1.9), concreteMat))
    const totem = new THREE.Mesh(new THREE.BoxGeometry(0.62, 2.25, 0.24), new THREE.MeshStandardMaterial({ color: 0x0d47a1 }))
    totem.position.set(-4.1, 1.15, 0); st.add(totem)
    for (let b = 0; b < 8; b++) {
      const bx = -2.9 + b * 0.96
      const bike = new THREE.Group(); bike.position.set(bx, 0.08, -0.05)
      const fw = new THREE.Mesh(bikeWheelGeo, darkSteel); fw.position.set(0, 0.31, 0.45); fw.rotation.y = Math.PI / 2; bike.add(fw)
      const rw = new THREE.Mesh(bikeWheelGeo, darkSteel); rw.position.set(0, 0.31, -0.45); rw.rotation.y = Math.PI / 2; bike.add(rw)
      const fr = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.46, 0.88), bikeBlueMat); fr.position.set(0, 0.54, 0); bike.add(fr)
      const hb = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.05, 0.05), darkSteel); hb.position.set(0, 0.94, 0.38); bike.add(hb)
      st.add(bike)
    }
  }

  // --- 5. EXACT CICLOVÍA CROSSINGS, YELLOW BOYAS & QUERÉTARO TRAFFIC SIGNALS WITH STREET NAMES ---
  const whitePaint = new THREE.MeshBasicMaterial({ color: 0xf4f4f0, polygonOffset: true, polygonOffsetFactor: -5 })
  const greenBikePaint = new THREE.MeshBasicMaterial({ color: 0x2ea84f, polygonOffset: true, polygonOffsetFactor: -5 })
  const boyaMat = new THREE.MeshStandardMaterial({ color: 0xf7c600, roughness: 0.5 })

  const arcSignals: [number, string][] = [
    [216, 'INDEPENDENCIA'],
    [470, 'R. FAMILIAR'],
    [910, 'B. QUINTANA']
  ]
  for (const [al, label] of arcSignals) {
    const cg = placeAt(al, 0, 0)
    for (const lanePerp of [-10.0, 9.3]) {
      for (let s = -3.0; s <= 3.0; s += 1.0) {
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.45), whitePaint)
        stripe.rotation.x = -Math.PI / 2; stripe.position.set(-7.5, 0.145, lanePerp + s); cg.add(stripe)
        const bikeStripe = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.65), greenBikePaint)
        bikeStripe.rotation.x = -Math.PI / 2; bikeStripe.position.set(-10.4, 0.145, lanePerp + s); cg.add(bikeStripe)
      }
    }
    if (al === 470) {
      for (let k = -24; k <= -12; k += 2.2) {
        const boya = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.1, 8), boyaMat)
        boya.position.set(k, 0.16, 6.2); cg.add(boya)
      }
    }
    const tl = buildQueretaroTrafficLight(label, 7.6)
    tl.position.set(-5.5, 0, 14.0)
    cg.add(tl)
  }

  return group
}

/**
 * COMPLETE ALAMEDA PERIMETER + AV. CONSTITUYENTES + GÓMEZ MORÍN + ESTADIO OLÍMPICO + PASTEUR + CORREGIDORA + ZARAGOZA!
 * Directly faithful to user's 13-minute narrated tour (mov3 & mov4 + sheet_01..sheet_12)!
 */
function buildAlamedaPerimeterAndGomezMorin(): THREE.Group {
  const group = new THREE.Group()
  const rotC = 0.362 // Exact Constituyentes / Zaragoza / Alameda tilt

  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.5, metalness: 0.65 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x383430, roughness: 0.48, metalness: 0.55 })
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xdccfc0, roughness: 0.88 })
  const glassBlueMat = new THREE.MeshPhysicalMaterial({ color: 0x2b6e9e, roughness: 0.14, metalness: 0.35, clearcoat: 0.8 })
  const cortenBronzeMat = new THREE.MeshStandardMaterial({ color: 0x7c4628, roughness: 0.52, metalness: 0.45 })
  const orangeCurbMat = new THREE.MeshStandardMaterial({ color: 0xe68419, roughness: 0.78 })
  const greenTowerMat = new THREE.MeshStandardMaterial({ color: 0x5d822c, roughness: 0.45, metalness: 0.48 })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x4ca7be, roughness: 0.14 })

  // --- 1. ESTACIÓN QROBÚS ALAMEDA (sleek black glass BRT median station at -204.1, 706.6, sheet_01!) ---
  const brt = new THREE.Group()
  brt.position.set(-204.1, 0, 706.6); brt.rotation.y = rotC
  const platform = new THREE.Mesh(new THREE.BoxGeometry(54, 0.9, 6.2), stoneMat)
  platform.position.y = 0.45; platform.receiveShadow = true; brt.add(platform)
  const yellowEdge = new THREE.Mesh(new THREE.BoxGeometry(54, 0.12, 0.32), new THREE.MeshStandardMaterial({ color: 0xf7c600 }))
  yellowEdge.position.set(0, 0.91, 2.95); brt.add(yellowEdge)
  const yellowEdge2 = yellowEdge.clone(); yellowEdge2.position.z = -2.95; brt.add(yellowEdge2)
  const canopy = new THREE.Mesh(new THREE.BoxGeometry(56, 0.52, 7.6), bronzeMat)
  canopy.position.y = 4.65; canopy.castShadow = true; brt.add(canopy)
  for (let px = -24; px <= 24; px += 8) {
    const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.8, 0.32), darkSteel); col.position.set(px, 2.7, 0); brt.add(col)
  }
  const glassSide = new THREE.Mesh(new THREE.BoxGeometry(50, 2.3, 0.12), new THREE.MeshStandardMaterial({ color: 0x7da4ba, transparent: true, opacity: 0.36 }))
  glassSide.position.set(0, 2.1, -2.8); brt.add(glassSide)
  const stSignTex = makeSignTex(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#1b1e22'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#1494eb'; ctx.fillRect(0, h - 14, w, 14)
    ctx.fillStyle = '#ffffff'; ctx.font = '800 36px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ESTACIÓN ALAMEDA · QROBÚS', w / 2, 56)
  })
  const stSign = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.3, 0.18), new THREE.MeshStandardMaterial({ map: stSignTex }))
  stSign.position.set(0, 5.1, 3.85); brt.add(stSign)
  group.add(brt)

  // --- 2. CENTRO EDUCATIVO Y CULTURAL MANUEL GÓMEZ MORÍN + ESTADIO OLÍMPICO FLOODLIGHTS! ---
  const gm = new THREE.Group()
  gm.position.set(-252, 0, 770); gm.rotation.y = rotC
  const gmPlaza = new THREE.Mesh(new THREE.BoxGeometry(82, 0.22, 24), stoneMat)
  gmPlaza.position.set(0, 0.11, -18); gmPlaza.receiveShadow = true; gm.add(gmPlaza)
  for (let bx = -36; bx <= 36; bx += 4.5) {
    const b = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.14, 0.85, 8), darkSteel); b.position.set(bx, 0.6, -29); gm.add(b)
  }
  const gmGlass = new THREE.Mesh(new THREE.BoxGeometry(62, 11.0, 16), glassBlueMat)
  gmGlass.position.set(0, 5.5, 2); gmGlass.castShadow = true; gm.add(gmGlass)
  for (let mx = -30; mx <= 30; mx += 7.5) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(0.45, 11.6, 16.5), darkSteel); m.position.set(mx, 5.8, 2); gm.add(m)
  }
  const gmHeaderTex = makeSignTex(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#21262c'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#f4f6f8'; ctx.font = '800 26px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('CENTRO CULTURAL MANUEL GÓMEZ MORÍN', w / 2, 58)
  })
  const gmSign = new THREE.Mesh(new THREE.BoxGeometry(24, 1.9, 0.4), new THREE.MeshStandardMaterial({ map: gmHeaderTex }))
  gmSign.position.set(0, 11.8, -6.2); gm.add(gmSign)

  // Tall white column statue + angled bronze wedge monument on Gómez Morín corner plaza (sheet_01!)
  const wedgeShape = new THREE.Shape()
  wedgeShape.moveTo(-6, 0); wedgeShape.lineTo(6, 0); wedgeShape.lineTo(5.5, 2.2); wedgeShape.lineTo(-6, 7.6); wedgeShape.closePath()
  const wedgeGeo = new THREE.ExtrudeGeometry(wedgeShape, { depth: 1.8, bevelEnabled: true, bevelThickness: 0.15, bevelSize: 0.1 })
  wedgeGeo.translate(0, 0, -0.9)
  const wedge = new THREE.Mesh(wedgeGeo, cortenBronzeMat)
  wedge.position.set(22, 0.22, -21); wedge.rotation.y = 0.25; wedge.castShadow = true; gm.add(wedge)

  const colStat = new THREE.Mesh(new THREE.CylinderGeometry(0.75, 1.0, 9.5, 10), stoneMat)
  colStat.position.set(-22, 4.9, -20); colStat.castShadow = true; gm.add(colStat)
  const colFig = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.5, 2.2, 8), cortenBronzeMat)
  colFig.position.set(-22, 10.6, -20); gm.add(colFig)

  // Estadio Olímpico tall stadium floodlight towers rising behind Gómez Morín (sheet_05!)
  for (const [fx, fz] of [[-52, 85], [32, 92], [-45, 145], [38, 150]]) {
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.32, 0.55, 34, 8), darkSteel)
    mast.position.set(fx, 17, fz); gm.add(mast)
    const bank = new THREE.Mesh(
      new THREE.BoxGeometry(5.2, 2.4, 0.9),
      new THREE.MeshStandardMaterial({ color: 0xeef4fa, emissive: 0xfff5d6, emissiveIntensity: 0.45 })
    )
    bank.position.set(fx, 34.5, fz); gm.add(bank)
  }
  group.add(gm)

  // --- 3. HOTEL MIRABEL (iconic white modernist hotel + bright RED-ORANGE vertical elevator tower at -355, 806 — sheet_06!) ---
  const mirabel = new THREE.Group()
  mirabel.position.set(-355, 0, 806); mirabel.rotation.y = rotC
  const mirWhite = new THREE.MeshStandardMaterial({ color: 0xedf0f2, roughness: 0.65 })
  const mirRed = new THREE.MeshStandardMaterial({ color: 0xd93822, roughness: 0.55 })
  const mirGlass = new THREE.MeshStandardMaterial({ color: 0x2a3b48, roughness: 0.2, metalness: 0.3 })

  const mMain = new THREE.Mesh(new THREE.BoxGeometry(36, 23, 18), mirWhite)
  mMain.position.y = 11.5; mMain.castShadow = true; mirabel.add(mMain)
  // Horizontal modernist ribbon windows
  for (let wy = 5.5; wy <= 20; wy += 3.4) {
    const band = new THREE.Mesh(new THREE.BoxGeometry(36.4, 1.5, 18.4), mirGlass)
    band.position.y = wy; mirabel.add(band)
  }
  // Iconic bright red-orange tapered vertical front tower core ("Hotel Mirabel"!)
  const mCore = new THREE.Mesh(new THREE.BoxGeometry(5.6, 26.5, 4.2), mirRed)
  mCore.position.set(-3, 13.25, -9.8); mCore.castShadow = true; mirabel.add(mCore)
  const mirSignTex = makeSignTex(256, 64, (ctx, w, h) => {
    ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#d93822'; ctx.font = '800 32px "Fraunces", Georgia, serif'; ctx.textAlign = 'center'; ctx.fillText('Hotel Mirabel', w / 2, 44)
  })
  const mSign = new THREE.Mesh(new THREE.BoxGeometry(8.5, 1.8, 0.24), new THREE.MeshStandardMaterial({ map: mirSignTex }))
  mSign.position.set(-3, 5.2, -12.0); mirabel.add(mSign)
  group.add(mirabel)

  // --- 4. HOTEL REAL ALAMEDA & HOTEL IMPALA ("HI") + LA MICHOACANA + PANADERÍA LECAROZ on Corregidora / Zaragoza! ---
  const makeNamedTower = (x: number, z: number, rot: number, w: number, h: number, d: number, col: number, title: string, bg: string, fg: string) => {
    const tg = new THREE.Group()
    tg.position.set(x, 0, z); tg.rotation.y = rot
    const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.68 })
    const box = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat)
    box.position.y = h * 0.5; box.castShadow = true; tg.add(box)
    const signTex = makeSignTex(256, 96, (ctx, sw, sh) => {
      ctx.fillStyle = bg; ctx.fillRect(0, 0, sw, sh)
      ctx.fillStyle = fg; ctx.font = '900 34px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle'
      ctx.fillText(title, sw / 2, sh / 2)
    })
    const sign = new THREE.Mesh(new THREE.BoxGeometry(Math.min(w * 0.85, 14), 2.4, 0.35), new THREE.MeshStandardMaterial({ map: signTex }))
    sign.position.set(0, h - 2.2, d * 0.52); tg.add(sign)
    group.add(tg)
  }
  // Hotel Real Alameda (Corregidora west side facing Alameda!)
  makeNamedTower(-476, 605, rotC + Math.PI / 2, 22, 16, 16, 0xdfe3e8, 'REAL ALAMEDA', '#1b365d', '#ffffff')
  // Hotel Impala ("HI" iconic tower at Corregidora × Zaragoza, sheet_08!)
  makeNamedTower(-534, 480, rotC + Math.PI / 2, 18, 22, 16, 0xd8dfe6, 'HI · IMPALA', '#1e4ea8', '#ffffff')
  // Paletería La Michoacana & Panadería Lecaroz near Alameda Corregidora/Constituyentes
  makeNamedTower(-494, 525, rotC + Math.PI / 2, 14, 6.2, 10, 0xf28db2, 'LA MICHOACANA', '#e91e63', '#ffffff')
  makeNamedTower(-324, 790, rotC, 26, 7.2, 10, 0x5c6066, 'ETERNUM FUNERARIA', '#24272b', '#d4d8de')

  // --- 5. AV. CONSTITUYENTES × AV. LUIS PASTEUR: GREEN LATTICE TOWER STRICTLY ON THE SIDEWALK CORNER (NOT IN THE STREET!) ---
  const tower = new THREE.Group()
  // Placed strictly on the SW Gómez Morín × Pasteur sidewalk corner (-108, 690) — ZERO road intrusion!
  tower.position.set(-108, 0, 690); tower.rotation.y = rotC
  for (const sx of [-1.2, 1.2]) {
    for (const sz of [-0.5, 0.5]) {
      const leg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 17.5, 0.28), greenTowerMat)
      leg.position.set(sx, 8.75, sz); leg.castShadow = true; tower.add(leg)
    }
  }
  for (let y = 2.0; y <= 17.0; y += 2.2) {
    const bar = new THREE.Mesh(new THREE.BoxGeometry(2.7, 0.22, 1.2), greenTowerMat); bar.position.set(0, y, 0); tower.add(bar)
    const diag = new THREE.Mesh(new THREE.BoxGeometry(2.9, 0.14, 0.14), greenTowerMat)
    diag.position.set(0, y - 1.1, 0.45); diag.rotation.z = 0.72; tower.add(diag)
  }
  group.add(tower)

  // Corner businesses narrated by user at Constituyentes × Pasteur: Almacenes Ánfora, Azulejos/Porcelanite, Panadería Lecaroz, Farmacia Guadalajara, Italian Coffee!
  makeNamedTower(-52, 695, rotC, 32, 8.2, 18, 0xe5a93e, 'ÁNFORA · MENUDEO', '#1d4d8f', '#f7c600')
  makeNamedTower(-56, 636, rotC + Math.PI, 26, 7.6, 14, 0xe8edf2, 'PORCELANITE · GERSA', '#184e9e', '#ffffff')
  makeNamedTower(-122, 748, rotC - Math.PI / 2, 18, 6.4, 12, 0xf2eadc, 'PANADERÍA LECAROZ', '#2d4c7c', '#ffe184')
  makeNamedTower(-82, 792, rotC + Math.PI / 2, 20, 6.2, 12, 0xeef2f6, 'FARM. GUADALAJARA', '#1954a6', '#ff3b30')
  makeNamedTower(-134, 818, rotC - Math.PI / 2, 16, 6.2, 10, 0x3b2c26, 'ITALIAN COFFEE', '#1f5e3b', '#f5e6c8')

  // --- 6. ESTATUA / FUENTE DE LOS CONCHEROS (NE Zaragoza × Pasteur Y-junction corner at -175, 344 — sheet_11 bottom-right!) ---
  const concheros = new THREE.Group()
  concheros.position.set(-175, 0, 344)
  const cPlaza = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.8, 0.22, 20), stoneMat)
  cPlaza.position.y = 0.11; concheros.add(cPlaza)
  const cBasin = new THREE.Mesh(new THREE.CylinderGeometry(5.6, 6.0, 1.0, 16), stoneMat)
  cBasin.position.y = 0.55; cBasin.castShadow = true; concheros.add(cBasin)
  const cWater = new THREE.Mesh(new THREE.CylinderGeometry(5.0, 5.0, 0.16, 16), waterMat)
  cWater.position.y = 0.98; concheros.add(cWater)
  const cPed = new THREE.Mesh(new THREE.CylinderGeometry(1.1, 1.5, 2.8, 10), stoneMat)
  cPed.position.y = 2.0; concheros.add(cPed)
  // Bronze Conchero dancer statue with iconic dramatic radial feathered headdress (penacho)!
  const cBody = new THREE.Mesh(new THREE.CylinderGeometry(0.4, 0.55, 2.3, 8), cortenBronzeMat)
  cBody.position.y = 4.55; cBody.castShadow = true; concheros.add(cBody)
  for (let f = -4; f <= 4; f++) {
    const feather = new THREE.Mesh(new THREE.BoxGeometry(0.12, 1.55, 0.08), cortenBronzeMat)
    feather.position.set(Math.sin(f * 0.22) * 0.65, 6.25, 0)
    feather.rotation.z = -f * 0.24
    concheros.add(feather)
  }
  group.add(concheros)

  // --- 7. PARADA "ALAMEDA B" ON AV. ZARAGOZA (sheet_11 bottom-left!) + CARRIL EXCLUSIVO BUS + POP-UP TENTS ---
  const zStop = new THREE.Group()
  zStop.position.set(-252, 0, 378); zStop.rotation.y = rotC + Math.PI
  const zRoof = new THREE.Mesh(new THREE.BoxGeometry(11.5, 0.16, 2.4), new THREE.MeshStandardMaterial({ color: 0x1b2620 }))
  zRoof.position.set(0, 2.75, 0); zStop.add(zRoof)
  const zSignTex = makeSignTex(384, 64, (ctx, w, h) => {
    ctx.fillStyle = '#1b2620'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#38a852'; ctx.fillRect(w - 72, 6, 62, h - 12)
    ctx.fillStyle = '#ffffff'; ctx.font = '800 34px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'
    ctx.fillText('ALAMEDA', w / 2 - 28, 44); ctx.fillText('B', w - 41, 44)
  })
  const zSign = new THREE.Mesh(new THREE.BoxGeometry(5.4, 0.8, 0.12), new THREE.MeshStandardMaterial({ map: zSignTex }))
  zSign.position.set(0, 3.15, 1.2); zStop.add(zSign)
  group.add(zStop)

  // Orange SOLO BUS curb + Querétaro traffic signals at Corregidora & Pasteur + colorful pop-up tents on Alameda corner
  const soloCurb = new THREE.Mesh(new THREE.BoxGeometry(275, 0.24, 0.55), orangeCurbMat)
  soloCurb.position.set(-252, 0.12, 718); soloCurb.rotation.y = rotC; group.add(soloCurb)

  const tlCorr = buildQueretaroTrafficLight('CORREGIDORA', 7.4)
  tlCorr.position.set(-398, 0, 764); tlCorr.rotation.y = rotC; group.add(tlCorr)
  const tlPast = buildQueretaroTrafficLight('LUIS PASTEUR', 7.4)
  tlPast.position.set(-106, 0, 668); tlPast.rotation.y = rotC; group.add(tlPast)

  // Colorful pop-up canopies strictly inside Alameda / Gómez Morín plaza apron (NOT on the road!)
  const canopyCols = [0x1e60b8, 0xd93838, 0x2e9458, 0xf2b705]
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Group()
    t.position.set(-356 + i * 7.8, 0, 766 - i * 2.95)
    t.rotation.y = rotC
    const roof = new THREE.Mesh(new THREE.ConeGeometry(2.0, 0.8, 4), new THREE.MeshStandardMaterial({ color: canopyCols[i] }))
    roof.rotation.y = Math.PI / 4; roof.position.y = 2.55; t.add(roof)
    for (const sx of [-1.1, 1.1]) {
      for (const sz of [-1.1, 1.1]) {
        const leg = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 2.25, 4), darkSteel); leg.position.set(sx, 1.12, sz); t.add(leg)
      }
    }
    group.add(t)
  }

  return group
}

export function createLivingWorld(data: CityData): LivingWorld {
  const group = new THREE.Group()
  const aq = data.landmarks.acueducto_line
  const p1 = aq[1]
  const p2 = aq[2]
  const dx = p2[0] - p1[0]
  const dz = p2[1] - p1[1]
  const aqLen = Math.hypot(dx, dz)
  const ux = dx / aqLen
  const uz = dz / aqLen
  const nx = -uz
  const nz = ux
  const rotAlong = -Math.atan2(uz, ux)

  // 1. Dense Calzada de los Arcos corridor + Detailed Explanada de Bernardo Quintana
  group.add(buildArcosCorridorProps(p1, ux, uz, nx, nz, rotAlong))

  // 2. Complete Alameda Hidalgo Perimeter + Constituyentes + Gómez Morín + Hotels + Los Concheros!
  group.add(buildAlamedaPerimeterAndGomezMorin())

  // 3. Live Querétaro Traffic with SOLID OBB COLLISIONS!
  const traffic: TrafficAgent[] = []
  const carColors = [0xf2f4f7, 0xc9d0d8, 0x2c3440, 0xb82929, 0x26548a, 0x6f7782, 0xe8e3d8]

  const addTrafficLane = (
    x0: number, z0: number, x1: number, z1: number,
    count: number, speedMin: number, speedMax: number, busChance = 5
  ) => {
    const ldx = x1 - x0; const ldz = z1 - z0; const len = Math.hypot(ldx, ldz)
    const dirX = ldx / len; const dirZ = ldz / len
    const yaw = Math.atan2(-dirX, -dirZ)

    for (let i = 0; i < count; i++) {
      const r = (i * 0.6180339 + 0.17) % 1
      let kind: 'taxi_yellow' | 'qrotaxi' | 'qrobus' | 'car' | 'pickup' = 'car'
      if (i % busChance === 0) kind = 'qrobus'
      else if (i % 5 === 1) kind = 'taxi_yellow'
      else if (i % 5 === 2) kind = 'qrotaxi'
      else if (i % 6 === 4) kind = 'pickup'

      const built = buildTrafficVehicle(kind, carColors[i % carColors.length])
      built.group.rotation.y = yaw
      group.add(built.group)

      const startDist = r * len
      const baseSpeed = speedMin + ((i * 3.7) % (speedMax - speedMin))
      traffic.push({
        mesh: built.group,
        p0x: x0, p0z: z0, dx: dirX, dz: dirZ, len,
        dist: startDist,
        baseSpeed: kind === 'qrobus' ? baseSpeed * 0.78 : baseSpeed,
        curSpeed: baseSpeed,
        stopTimer: 0,
        halfW: built.halfW,
        halfL: built.halfL,
        curX: x0 + dirX * startDist,
        curZ: z0 + dirZ * startDist,
        wheels: built.wheels,
        headlights: built.headlights,
        taillights: built.taillights
      })
    }
  }

  // Calzada de los Arcos (eastbound & westbound)
  addTrafficLane(p1[0] + ux * 35 + nx * 9.3, p1[1] + uz * 35 + nz * 9.3, p1[0] + ux * (aqLen - 35) + nx * 9.3, p1[1] + uz * (aqLen - 35) + nz * 9.3, 12, 11, 17, 6)
  addTrafficLane(p1[0] + ux * (aqLen - 35) - nx * 10.2, p1[1] + uz * (aqLen - 35) - nz * 10.2, p1[0] + ux * 35 - nx * 10.2, p1[1] + uz * 35 - nz * 10.2, 12, 11, 17, 6)

  // Blvd. Bernardo Quintana passing beneath Los Arcos
  const bq = data.landmarks.bernardo_quintana_arcos
  addTrafficLane(bq[0] - 250 * nx + 9 * ux, bq[1] - 250 * nz + 9 * uz, bq[0] + 250 * nx + 9 * ux, bq[1] + 250 * nz + 9 * uz, 6, 14, 21, 5)
  addTrafficLane(bq[0] + 250 * nx - 9 * ux, bq[1] + 250 * nz - 9 * uz, bq[0] - 250 * nx - 9 * ux, bq[1] - 250 * nz - 9 * uz, 6, 14, 21, 5)

  // Av. Constituyentes right past Alameda Hidalgo & Gómez Morín (accurate OSM asphalt lane centerlines!)
  addTrafficLane(-385, 786, -108, 680, 8, 12, 17, 3)
  addTrafficLane(-148, 672, -396, 768, 7, 12, 17, 3)

  // 4. 100% VERIFIED SIDEWALK PEDESTRIANS (ZERO pedestrians walking in the middle of any road!)
  const pedestrians: PedestrianAgent[] = []
  const shirtPalette = [0xe85d4a, 0x2e6eb5, 0xf2f0eb, 0x3b8c57, 0xf0b429, 0x7c4dff, 0x30343a, 0xe88ca5]
  const pantsPalette = [0x26344a, 0x2b2b2e, 0x5c4c3e, 0x3f4c5c]
  const skinPalette = [0xd49c74, 0xc2865e, 0xe0b08e, 0xa86f4c]

  const addSidewalkWalkers = (x0: number, z0: number, x1: number, z1: number, count: number, seedOffset: number) => {
    const ldx = x1 - x0; const ldz = z1 - z0; const len = Math.hypot(ldx, ldz)
    for (let i = 0; i < count; i++) {
      const idx = seedOffset + i
      const ped = buildPedestrian(shirtPalette[idx % shirtPalette.length], pantsPalette[idx % pantsPalette.length], skinPalette[idx % skinPalette.length])
      group.add(ped.group)
      pedestrians.push({
        mesh: ped.group, leftLeg: ped.leftLeg, rightLeg: ped.rightLeg, leftArm: ped.leftArm, rightArm: ped.rightArm,
        p0x: x0, p0z: z0, dx: ldx / len, dz: ldz / len, len,
        dist: ((i * 0.31 + 0.08) % 1) * len,
        dir: i % 2 === 0 ? 1 : -1,
        speed: 1.1 + (i % 4) * 0.15,
        phase: idx * 1.2
      })
    }
  }

  // Calzada de los Arcos SE & NW stone sidewalks (strictly at +14.8m / -15.8m, well clear of +9.3m / -10.2m lanes!)
  addSidewalkWalkers(p1[0] + ux * 60 + nx * 14.8, p1[1] + uz * 60 + nz * 14.8, p1[0] + ux * 845 + nx * 14.8, p1[1] + uz * 845 + nz * 14.8, 12, 0)
  addSidewalkWalkers(p1[0] + ux * 60 - nx * 15.8, p1[1] + uz * 60 - nz * 15.8, p1[0] + ux * 845 - nx * 15.8, p1[1] + uz * 845 - nz * 15.8, 12, 12)
  // Alameda Hidalgo INSIDE south pedestrian stone promenade (strictly north of Constituyentes asphalt, right along the iron fence!)
  addSidewalkWalkers(-372, 745, -135, 656, 8, 24)
  // Alameda Zaragoza wide north pedestrian explanada (where cars NEVER pass!)
  addSidewalkWalkers(-445, 434, -222, 350, 8, 32)
  // Gómez Morín wide pedestrian plaza apron (strictly south of Constituyentes!)
  addSidewalkWalkers(-288, 768, -216, 742, 6, 40)

  // 5. Soaring Birds above Los Arcos & Alameda
  const birds: BirdAgent[] = []
  const birdMat = new THREE.MeshStandardMaterial({ color: 0x3b4048, roughness: 0.75, side: THREE.DoubleSide })
  const wingGeo = new THREE.BoxGeometry(0.46, 0.03, 0.16); wingGeo.translate(0.23, 0, 0)
  const wingGeoL = new THREE.BoxGeometry(0.46, 0.03, 0.16); wingGeoL.translate(-0.23, 0, 0)
  const bodyGeo = new THREE.ConeGeometry(0.08, 0.42, 5); bodyGeo.rotateX(-Math.PI / 2)

  for (let i = 0; i < 18; i++) {
    const bg = new THREE.Group()
    bg.add(new THREE.Mesh(bodyGeo, birdMat))
    const lw = new THREE.Mesh(wingGeoL, birdMat); const rw = new THREE.Mesh(wingGeo, birdMat)
    bg.add(lw, rw); group.add(bg)
    const along = 180 + (i % 6) * 195
    birds.push({
      group: bg, leftWing: lw, rightWing: rw,
      cx: i < 14 ? p1[0] + ux * along : -298, cz: i < 14 ? p1[1] + uz * along : 560,
      rx: 28 + (i % 4) * 14, rz: 22 + (i % 3) * 12,
      altitude: 24 + (i % 5) * 5.5, speed: 0.22 + (i % 4) * 0.055, phase: i * 0.9, flapSpeed: 7.5 + (i % 4) * 1.4
    })
  }

  // --- REAL-TIME UPDATE ---
  const update: LivingWorld['update'] = (dt, timeSec, playerX, playerZ, timeOfDay) => {
    const isNight = timeOfDay === 'night'
    const isSunset = timeOfDay === 'sunset'
    const hlVal = isNight ? 2.6 : isSunset ? 1.2 : 0.2
    const tlVal = isNight ? 1.8 : isSunset ? 0.9 : 0.3

    for (let i = 0; i < traffic.length; i++) {
      const a = traffic[i]
      if (a.stopTimer > 0) a.stopTimer = Math.max(0, a.stopTimer - dt)

      const toPx = playerX - a.curX
      const toPz = playerZ - a.curZ
      const fwdDot = toPx * a.dx + toPz * a.dz
      const sideDist = Math.abs(toPx * -a.dz + toPz * a.dx)
      const shouldYield = a.stopTimer > 0 || (fwdDot > a.halfL && fwdDot < a.halfL + 11.5 && sideDist < a.halfW + 2.2)

      a.curSpeed = THREE.MathUtils.lerp(a.curSpeed, shouldYield ? 0 : a.baseSpeed, Math.min(1, dt * 5.5))
      a.dist = (a.dist + a.curSpeed * dt) % a.len
      a.curX = a.p0x + a.dx * a.dist
      a.curZ = a.p0z + a.dz * a.dist
      a.mesh.position.set(a.curX, 0, a.curZ)

      const spin = -(a.curSpeed * dt) / 0.34
      for (const w of a.wheels) w.rotation.x += spin
      a.headlights.emissiveIntensity = hlVal
      a.taillights.emissiveIntensity = shouldYield ? 2.8 : tlVal
    }

    for (let i = 0; i < pedestrians.length; i++) {
      const p = pedestrians[i]
      p.dist += p.dir * p.speed * dt
      if (p.dist > p.len) { p.dist = p.len; p.dir = -1 }
      else if (p.dist < 0) { p.dist = 0; p.dir = 1 }
      p.mesh.position.set(p.p0x + p.dx * p.dist, 0, p.p0z + p.dz * p.dist)
      p.mesh.rotation.y = Math.atan2(p.dx * p.dir, p.dz * p.dir)
      const swing = Math.sin(timeSec * 6.5 + p.phase) * 0.45
      p.leftLeg.rotation.x = swing; p.rightLeg.rotation.x = -swing
      p.leftArm.rotation.x = -swing * 0.7; p.rightArm.rotation.x = swing * 0.7
    }

    for (let i = 0; i < birds.length; i++) {
      const b = birds[i]
      b.group.visible = !isNight
      if (isNight) continue
      const ang = timeSec * b.speed + b.phase
      const x = b.cx + Math.cos(ang) * b.rx
      const z = b.cz + Math.sin(ang) * b.rz
      const vx = -Math.sin(ang) * b.rx
      const vz = Math.cos(ang) * b.rz
      b.group.position.set(x, b.altitude + Math.sin(timeSec * 1.4 + b.phase) * 1.4, z)
      b.group.rotation.y = Math.atan2(-vx, -vz)
      b.group.rotation.z = 0.22
      const glide = Math.sin(timeSec * 0.8 + b.phase) > -0.25 ? 1 : 0.15
      const flap = Math.sin(timeSec * b.flapSpeed + b.phase) * 0.52 * glide
      b.leftWing.rotation.z = -flap; b.rightWing.rotation.z = flap
    }
  }

  // --- SOLID ORIENTED-BOUNDING-BOX (OBB) TRAFFIC COLLISIONS ---
  // Player NEVER passes through cars, taxis, pickups, or Qrobús buses!
  const resolveTrafficCollision: LivingWorld['resolveTrafficCollision'] = (x, z, playerRadius) => {
    let rx = x
    let rz = z
    let hit = false

    for (let i = 0; i < traffic.length; i++) {
      const a = traffic[i]
      const relX = rx - a.curX
      const relZ = rz - a.curZ
      // Broadphase sphere check
      const maxReach = a.halfL + a.halfW + playerRadius + 1.0
      if (relX * relX + relZ * relZ > maxReach * maxReach) continue

      // Project into traffic vehicle's local oriented axes:
      // forward axis = (a.dx, a.dz), right axis = (-a.dz, a.dx)
      const localFwd = relX * a.dx + relZ * a.dz
      const localRight = relX * -a.dz + relZ * a.dx

      // Clamp to OBB extent
      const clFwd = Math.max(-a.halfL, Math.min(a.halfL, localFwd))
      const clRight = Math.max(-a.halfW, Math.min(a.halfW, localRight))

      const diffF = localFwd - clFwd
      const diffR = localRight - clRight
      const d2 = diffF * diffF + diffR * diffR

      if (d2 < playerRadius * playerRadius) {
        hit = true
        a.stopTimer = 1.6 // Traffic vehicle brakes immediately upon bump!
        let pushF = 0
        let pushR = 0
        if (d2 > 1e-6) {
          const d = Math.sqrt(d2)
          const pen = playerRadius - d + 0.04
          pushF = (diffF / d) * pen
          pushR = (diffR / d) * pen
        } else {
          // Inside OBB fallback: push out along nearest side
          const distSide = a.halfW - Math.abs(localRight)
          const distEnd = a.halfL - Math.abs(localFwd)
          if (distSide < distEnd) pushR = (localRight >= 0 ? 1 : -1) * (distSide + playerRadius)
          else pushF = (localFwd >= 0 ? 1 : -1) * (distEnd + playerRadius)
        }
        // Transform push back to world space
        rx += pushF * a.dx + pushR * -a.dz
        rz += pushF * a.dz + pushR * a.dx
      }
    }

    return { x: rx, z: rz, hit }
  }

  return { group, update, resolveTrafficCollision }
}

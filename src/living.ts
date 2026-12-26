import * as THREE from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import type { CityData, TimeOfDay } from './types'
import { bqLaneCenter, bqLoc, bqTrafficElevation, bqUnloc } from './arcosCrossing'
import {
  applyPs1Filter,
  getPs1RoofTexture,
  getPs1SidewalkTexture,
  getPs1StuccoTexture
} from './ps1Textures'
import { loadPs1Glb, type LoadedGlb } from './glbLoader'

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

type TrafficKind = 'taxi_yellow' | 'qrotaxi' | 'qrobus' | 'car' | 'pickup'

interface TrafficAgent {
  kind: TrafficKind
  mesh: THREE.Group
  fallback: THREE.Group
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
  wheelRadius: number
  headlights: THREE.MeshStandardMaterial
  taillights: THREE.MeshStandardMaterial
  trench?: boolean
  glbLoaded?: boolean
}

interface LiveryEmissivePool {
  headlights: THREE.MeshStandardMaterial[]
  taillights: THREE.MeshStandardMaterial[]
  taxiSigns: THREE.MeshStandardMaterial[]
  amberLights: THREE.MeshStandardMaterial[]
  routeSigns: THREE.MeshStandardMaterial[]
  xmasLights: THREE.MeshStandardMaterial[]
}

interface GomezMorinHandle {
  group: THREE.Group
  windowGlowMats: THREE.MeshStandardMaterial[]
  signMats: THREE.MeshStandardMaterial[]
  lampGlowMats: THREE.MeshStandardMaterial[]
  domeLampMats: THREE.MeshStandardMaterial[]
  domeWindowMats: THREE.MeshStandardMaterial[]
  domeSignMats: THREE.MeshStandardMaterial[]
  stadiumGlowMats: THREE.MeshStandardMaterial[]
  stadiumLightMats: THREE.MeshStandardMaterial[]
  annexGlowMats: THREE.MeshStandardMaterial[]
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
  baseY?: number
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
  // Subtle PS1 weathering speckle on signs so storefronts blend naturally into the city
  for (let i = 0; i < Math.floor((w * h) / 280); i++) {
    const gx = (i * 97) % w
    const gy = (i * 151) % h
    ctx.fillStyle = i % 2 === 0 ? 'rgba(28,22,18,0.06)' : 'rgba(255,248,236,0.05)'
    ctx.fillRect(gx, gy, 3, 3)
  }
  const tex = new THREE.CanvasTexture(c)
  return applyPs1Filter(tex, false)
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
  kind: TrafficKind,
  bodyHex: number
): {
  group: THREE.Group
  fallback: THREE.Group
  halfW: number
  halfL: number
  wheels: THREE.Object3D[]
  headlights: THREE.MeshStandardMaterial
  taillights: THREE.MeshStandardMaterial
} {
  const root = new THREE.Group()
  const group = new THREE.Group()
  root.add(group)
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

  return { group: root, fallback: group, halfW, halfL, wheels, headlights: hlMat, taillights: tlMat }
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
  rotAlong: number,
  sampleY: (x: number, z: number) => number
): THREE.Group {
  const group = new THREE.Group()

  const placeAt = (along: number, perp: number, yawExtra = 0): THREE.Group => {
    const wx = p1[0] + ux * along + nx * perp
    const wz = p1[1] + uz * along + nz * perp
    const g = new THREE.Group()
    g.position.set(wx, sampleY(wx, wz), wz)
    g.rotation.y = rotAlong + yawExtra
    group.add(g)
    return g
  }

  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.5, metalness: 0.65 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x3b3530, roughness: 0.48, metalness: 0.6 })
  const concreteMat = new THREE.MeshStandardMaterial({ color: 0xd6cfc4, roughness: 0.9 })
  const glassMat = new THREE.MeshStandardMaterial({ color: 0x9ec4d6, transparent: true, opacity: 0.35, roughness: 0.1 })
  const woodMat = new THREE.MeshStandardMaterial({ color: 0x7c4e2d, roughness: 0.82 })
  const fenceGreyMat = new THREE.MeshStandardMaterial({ color: 0x7b8087, roughness: 0.65, metalness: 0.4 })
  const greenFenceMat = new THREE.MeshStandardMaterial({ color: 0x1b5239, roughness: 0.6, metalness: 0.4 })

  // --- 1. CONTINUOUS NAMED COMMERCIAL CORRIDOR ALONG BOTH SIDES OF CALZADA DE LOS ARCOS ---
  // (The Blvd. Bernardo Quintana × Calzada de los Arcos crossing itself — sunken carriageways,
  //  bridge, esplanade, fountain, signage and railings — is built in src/arcosCrossingBuild.ts)
  const storeRoofMat = new THREE.MeshStandardMaterial({ map: getPs1RoofTexture(), color: 0xcabaa8, roughness: 0.92 })
  const storeWallBatchMat = new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), color: 0xffffff, vertexColors: true, roughness: 0.86 })
  const storePergolaCanopyMat = new THREE.MeshStandardMaterial({ color: 0xf4f2ee })
  const storeUmbrellaMat = new THREE.MeshStandardMaterial({ color: 0xd13838, roughness: 0.7 })
  const storeYellowMat = new THREE.MeshStandardMaterial({ color: 0xf7c600 })
  const storeWallGeos: THREE.BufferGeometry[] = []
  const storeSkirtGeos: THREE.BufferGeometry[] = []
  const storeRoofGeos: THREE.BufferGeometry[] = []
  const storePropBuckets = new Map<string, { mat: THREE.Material; geos: THREE.BufferGeometry[] }>()
  const storeAwningMats = new Map<number, THREE.MeshStandardMaterial>()
  const tmpStoreCol = new THREE.Color()
  const storeMat4 = new THREE.Matrix4()
  const storePos = new THREE.Vector3()
  const storeQuat = new THREE.Quaternion()
  const storeScale = new THREE.Vector3(1, 1, 1)
  const storeEuler = new THREE.Euler()

  const addStorePropGeo = (mat: THREE.Material, geo: THREE.BufferGeometry, worldM: THREE.Matrix4) => {
    const g = geo.index ? geo.toNonIndexed() : geo.clone()
    geo.dispose()
    g.applyMatrix4(worldM)
    if (!g.getAttribute('normal')) g.computeVertexNormals()
    for (const k of Object.keys(g.attributes)) {
      if (k !== 'position' && k !== 'normal' && k !== 'uv') g.deleteAttribute(k)
    }
    let b = storePropBuckets.get(mat.uuid)
    if (!b) {
      b = { mat, geos: [] }
      storePropBuckets.set(mat.uuid, b)
    }
    b.geos.push(g)
  }

  const paintVertexColor = (g: THREE.BufferGeometry, hex: number) => {
    tmpStoreCol.setHex(hex)
    const n = g.attributes.position.count
    const cols = new Float32Array(n * 3)
    for (let i = 0; i < n; i++) {
      cols[i * 3] = tmpStoreCol.r
      cols[i * 3 + 1] = tmpStoreCol.g
      cols[i * 3 + 2] = tmpStoreCol.b
    }
    g.setAttribute('color', new THREE.BufferAttribute(cols, 3))
  }

  const extractBoxFace = (srcNonIdx: THREE.BufferGeometry, faceIdx: number, worldM: THREE.Matrix4): THREE.BufferGeometry => {
    const start = faceIdx * 6
    const g = new THREE.BufferGeometry()
    const posArr = new Float32Array(6 * 3)
    const normArr = new Float32Array(6 * 3)
    const uvArr = new Float32Array(6 * 2)
    const sp = srcNonIdx.attributes.position
    const sn = srcNonIdx.attributes.normal
    const su = srcNonIdx.attributes.uv
    for (let i = 0; i < 6; i++) {
      posArr[i * 3] = sp.getX(start + i)
      posArr[i * 3 + 1] = sp.getY(start + i)
      posArr[i * 3 + 2] = sp.getZ(start + i)
      normArr[i * 3] = sn.getX(start + i)
      normArr[i * 3 + 1] = sn.getY(start + i)
      normArr[i * 3 + 2] = sn.getZ(start + i)
      uvArr[i * 2] = su.getX(start + i)
      uvArr[i * 2 + 1] = su.getY(start + i)
    }
    g.setAttribute('position', new THREE.BufferAttribute(posArr, 3))
    g.setAttribute('normal', new THREE.BufferAttribute(normArr, 3))
    g.setAttribute('uv', new THREE.BufferAttribute(uvArr, 2))
    g.applyMatrix4(worldM)
    return g
  }

  const addStore = (
    along: number, perp: number, yaw: number,
    w: number, h: number, d: number, bodyColor: number, faceTex?: THREE.CanvasTexture,
    opts?: { pergola?: boolean; umbrellas?: boolean; bollards?: boolean; awningColor?: number; greenFence?: boolean; metalFence?: boolean }
  ) => {
    const storeRot = rotAlong + yaw
    const gx = p1[0] + ux * along + nx * perp
    const gz = p1[1] + uz * along + nz * perp
    const gy = sampleY(gx, gz)
    const baseM = new THREE.Matrix4().compose(
      storePos.set(gx, gy, gz),
      storeQuat.setFromEuler(storeEuler.set(0, storeRot, 0)),
      storeScale.set(1, 1, 1)
    )
    const composeLocal = (lx: number, ly: number, lz: number, rx = 0) => {
      const lm = new THREE.Matrix4().compose(
        storePos.set(lx, ly, lz),
        storeQuat.setFromEuler(storeEuler.set(rx, 0, 0)),
        storeScale.set(1, 1, 1)
      )
      return storeMat4.clone().multiplyMatrices(baseM, lm)
    }

    const boxM = composeLocal(0, h * 0.5, d * 0.5)
    const rawBox = new THREE.BoxGeometry(w, h, d)
    const boxNonIdx = rawBox.toNonIndexed()
    rawBox.dispose()

    // Faces: 0:+X, 1:-X, 2:+Y roof, 3:-Y bottom, 4:+Z back, 5:-Z front
    for (let f = 0; f < 6; f++) {
      if (f === 2) {
        storeRoofGeos.push(extractBoxFace(boxNonIdx, 2, boxM))
      } else if (f === 5 && faceTex) {
        const faceGeo = extractBoxFace(boxNonIdx, 5, boxM)
        faceGeo.computeBoundingSphere()
        const faceMat = new THREE.MeshStandardMaterial({ map: faceTex, roughness: 0.58 })
        const fm = new THREE.Mesh(faceGeo, faceMat)
        fm.receiveShadow = true
        group.add(fm)
      } else {
        const fg = extractBoxFace(boxNonIdx, f, boxM)
        paintVertexColor(fg, bodyColor)
        storeWallGeos.push(fg)
      }
    }
    boxNonIdx.dispose()

    // Foundation skirt so wide storefronts stay grounded on Calzada de los Arcos slopes
    const cosR = Math.cos(storeRot)
    const sinR = Math.sin(storeRot)
    let minCornerY = gy
    for (const cx of [-w * 0.5, w * 0.5]) {
      for (const cz of [0, d]) {
        const cy = sampleY(gx + cx * cosR + cz * sinR, gz - cx * sinR + cz * cosR)
        if (cy < minCornerY) minCornerY = cy
      }
    }
    const skirtH = Math.max(1.4, gy - minCornerY + 0.5)
    const skRaw = new THREE.BoxGeometry(w, skirtH, d)
    const sk = skRaw.toNonIndexed()
    skRaw.dispose()
    sk.applyMatrix4(composeLocal(0, -skirtH * 0.5, d * 0.5))
    paintVertexColor(sk, bodyColor)
    storeSkirtGeos.push(sk)

    if (opts?.awningColor !== undefined) {
      let awMat = storeAwningMats.get(opts.awningColor)
      if (!awMat) {
        awMat = new THREE.MeshStandardMaterial({ color: opts.awningColor })
        storeAwningMats.set(opts.awningColor, awMat)
      }
      addStorePropGeo(awMat, new THREE.BoxGeometry(w + 0.2, 0.32, 2.2), composeLocal(0, 3.3, -1.0, 0.22))
    }
    if (opts?.pergola) {
      addStorePropGeo(storePergolaCanopyMat, new THREE.BoxGeometry(w - 0.6, 0.16, 3.2), composeLocal(0, 3.35, -1.6, 0.08))
      for (let px = -w * 0.42; px <= w * 0.42; px += 3.6) {
        addStorePropGeo(darkSteel, new THREE.BoxGeometry(0.14, 4.55, 0.14), composeLocal(px, 1.07, -2.9))
      }
      addStorePropGeo(darkSteel, new THREE.BoxGeometry(w - 0.4, 2.3, 0.18), composeLocal(0, -0.05, -3.0))
    }
    if (opts?.umbrellas) {
      for (const uxPos of [-3.4, 0, 3.4]) {
        addStorePropGeo(darkSteel, new THREE.CylinderGeometry(0.04, 0.04, 3.2, 6), composeLocal(uxPos, 0.8, -1.7))
        addStorePropGeo(storeUmbrellaMat, new THREE.ConeGeometry(1.45, 0.55, 8), composeLocal(uxPos, 2.45, -1.7))
      }
    }
    if (opts?.bollards) {
      for (let bx = -w * 0.45; bx <= w * 0.45; bx += 2.2) {
        addStorePropGeo(darkSteel, new THREE.CylinderGeometry(0.08, 0.09, 1.65, 6), composeLocal(bx, 0.02, -1.0))
        addStorePropGeo(storeYellowMat, new THREE.CylinderGeometry(0.085, 0.085, 0.12, 6), composeLocal(bx, 0.72, -1.0))
      }
    }
    if (opts?.greenFence) {
      for (let fx = -w * 0.46; fx <= w * 0.46; fx += 0.9) {
        addStorePropGeo(greenFenceMat, new THREE.BoxGeometry(0.12, 2.45, 0.12), composeLocal(fx, 0.42, -1.35))
      }
    }
    if (opts?.metalFence) {
      addStorePropGeo(fenceGreyMat, new THREE.BoxGeometry(w, 3.6, 0.2), composeLocal(0, 1.0, -0.3))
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
  addStore(296, 18.4, 0, 22, 6.0, 8.0, 0xede8e0, podadorasTex)        // Podadoras · Motobombas (moved from 318: it sat across the Plateros mouth)
  addStore(382, 18.4, 0, 22, 7.2, 8.5, 0x1d1f22, nortenoTex)          // Norteño Grill
  addStore(442, 18.5, 0, 22, 6.6, 8.0, 0xe8e2d8, studio36Tex)         // Studio 36 + Mural
  addStore(510, 18.4, 0, 22, 6.6, 9.0, 0x3b3d3e, unicaTex, { pergola: true }) // La Única
  addStore(595, 18.6, 0, 26, 6.8, 8.5, 0xede5d8, oxxoTex)             // OXXO mid-Arcos
  addStore(690, 18.6, 0, 24, 6.2, 8.0, 0xe0d1c0)
  addStore(765, 18.5, 0, 22, 6.4, 8.0, 0xd5b391)
  addStore(971, 18.5, 0, 18, 6.2, 7.6, 0xc4a978, bufaloTex)           // Búfalo · Notaría 34 (just east of the crossing)
  addStore(995, 18.5, 0, 24, 5.6, 8.0, 0xf2f0ec, cocaTex)             // Coca-Cola strip (east of crossing)
  addStore(1040, 18.2, 0, 20, 6.6, 8.0, 0xedeae4, rentaTex)           // Renta 442 168 3036
  addStore(1090, 18.5, 0, 28, 7.0, 9.0, 0xe6d6c3)                        // (moved from 1110: it sat across Calle de la Asunción)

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
  addStore(958, -18.4, Math.PI, 24, 7.4, 9.5, 0x1b4731, selvaTex, { awningColor: 0x8b261d, greenFence: true, bollards: true }) // Selva Taurina Los Arcos
  addStore(1020, -18.5, Math.PI, 28, 6.4, 8.5, 0xd8d3cb)
  addStore(1095, -18.6, Math.PI, 26, 5.8, 8.0, 0xe5d6c3)

  // Flush batched corridor store walls, skirts, roofs, and shared props into ~10 draw calls
  if (storeWallGeos.length > 0) {
    const merged = mergeGeometries(storeWallGeos, false)
    for (const g of storeWallGeos) g.dispose()
    if (merged) {
      merged.computeBoundingSphere()
      const m = new THREE.Mesh(merged, storeWallBatchMat)
      m.castShadow = true
      m.receiveShadow = true
      group.add(m)
    }
  }
  if (storeSkirtGeos.length > 0) {
    const merged = mergeGeometries(storeSkirtGeos, false)
    for (const g of storeSkirtGeos) g.dispose()
    if (merged) {
      merged.computeBoundingSphere()
      const m = new THREE.Mesh(merged, storeWallBatchMat)
      m.castShadow = false
      m.receiveShadow = true
      group.add(m)
    }
  }
  if (storeRoofGeos.length > 0) {
    const merged = mergeGeometries(storeRoofGeos, false)
    for (const g of storeRoofGeos) g.dispose()
    if (merged) {
      merged.computeBoundingSphere()
      const m = new THREE.Mesh(merged, storeRoofMat)
      m.castShadow = false
      m.receiveShadow = true
      group.add(m)
    }
  }
  for (const b of storePropBuckets.values()) {
    const merged = mergeGeometries(b.geos, false)
    for (const g of b.geos) g.dispose()
    if (merged) {
      merged.computeBoundingSphere()
      group.add(new THREE.Mesh(merged, b.mat))
    }
  }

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
    const pad = new THREE.Mesh(new THREE.BoxGeometry(5.8, 0.86, 2.2), concreteMat)
    pad.position.y = -0.37
    s.add(pad)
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
    const bikePad = new THREE.Mesh(new THREE.BoxGeometry(9.2, 0.85, 1.9), concreteMat)
    bikePad.position.y = -0.375
    st.add(bikePad)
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
    [470, 'R. FAMILIAR']
  ]
  for (const [al, label] of arcSignals) {
    const cg = placeAt(al, 0, 0)
    const cgX = cg.position.x
    const cgZ = cg.position.z
    const cgY = cg.position.y
    const relY = (lx: number, lz: number, offset = 0) =>
      sampleY(cgX + lx * ux + lz * nx, cgZ + lx * uz + lz * nz) + offset - cgY
    for (const lanePerp of [-10.0, 9.3]) {
      for (let s = -3.0; s <= 3.0; s += 1.0) {
        const stripe = new THREE.Mesh(new THREE.PlaneGeometry(2.6, 0.45), whitePaint)
        stripe.rotation.x = -Math.PI / 2; stripe.position.set(-7.5, relY(-7.5, lanePerp + s, 0.145), lanePerp + s); cg.add(stripe)
        const bikeStripe = new THREE.Mesh(new THREE.PlaneGeometry(1.5, 0.65), greenBikePaint)
        bikeStripe.rotation.x = -Math.PI / 2; bikeStripe.position.set(-10.4, relY(-10.4, lanePerp + s, 0.145), lanePerp + s); cg.add(bikeStripe)
      }
    }
    if (al === 470) {
      for (let k = -24; k <= -12; k += 2.2) {
        const boya = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.16, 0.1, 8), boyaMat)
        boya.position.set(k, relY(k, 6.2, 0.16), 6.2); cg.add(boya)
      }
    }
    const tl = buildQueretaroTrafficLight(label, 7.6)
    tl.position.set(-5.5, relY(-5.5, 14.0, 0), 14.0)
    cg.add(tl)
  }

  return group
}

/**
 * COMPLETE ALAMEDA PERIMETER + AV. CONSTITUYENTES + GÓMEZ MORÍN + ESTADIO OLÍMPICO + PASTEUR + CORREGIDORA + ZARAGOZA!
 * Directly faithful to user's 13-minute narrated tour (mov3 & mov4 + sheet_01..sheet_12)!
 */
function buildAlamedaPerimeterAndGomezMorin(
  sampleY: (x: number, z: number) => number
): { group: THREE.Group; gmHandle: GomezMorinHandle } {
  const group = new THREE.Group()
  const rotC = 0.362 // Exact Constituyentes / Zaragoza / Alameda tilt
  const cosC = Math.cos(rotC)
  const sinC = Math.sin(rotC)

  const addSkirt = (
    parent: THREE.Group,
    w: number,
    d: number,
    cx: number,
    cz: number,
    depth: number,
    mat: THREE.Material
  ) => {
    const skirt = new THREE.Mesh(new THREE.BoxGeometry(w, depth, d), mat)
    skirt.position.set(cx, -depth * 0.5, cz)
    skirt.receiveShadow = true
    parent.add(skirt)
  }

  const darkSteel = new THREE.MeshStandardMaterial({ color: 0x25282c, roughness: 0.5, metalness: 0.65 })
  const bronzeMat = new THREE.MeshStandardMaterial({ color: 0x383430, roughness: 0.48, metalness: 0.55 })
  const stoneMat = new THREE.MeshStandardMaterial({ color: 0xdccfc0, roughness: 0.88 })
  const glassBlueMat = new THREE.MeshPhysicalMaterial({ color: 0x2b6e9e, roughness: 0.14, metalness: 0.35, clearcoat: 0.8 })
  const cortenBronzeMat = new THREE.MeshStandardMaterial({ color: 0x7c4628, roughness: 0.52, metalness: 0.45 })
  const orangeCurbMat = new THREE.MeshStandardMaterial({ color: 0xe68419, roughness: 0.78 })
  const greenTowerMat = new THREE.MeshStandardMaterial({ color: 0x5d822c, roughness: 0.45, metalness: 0.48 })
  const waterMat = new THREE.MeshStandardMaterial({ color: 0x4ca7be, roughness: 0.14 })

  // --- 1. ESTACIÓN QROBÚS ALAMEDA (Blender hero, real Eje Constituyentes BRT station) ---
  // Sophisticated current-model station (scripts/blender/build_qrobus_estacion.py,
  // modelled live via Blender MCP): white slab roof, black fascia/columns,
  // full glass curtain walls with end doors, stone end panels, bench rows.
  // Explicitly commissioned hero replacing the old procedural canopy (rule #7 exception).
  const brt = new THREE.Group()
  brt.position.set(-204.1, sampleY(-204.1, 706.6), 706.6); brt.rotation.y = rotC
  loadPs1Glb('./models/qrobus_estacion.glb', { cloneMaterials: false })
    .then((loaded) => {
      brt.add(loaded.scene)
    })
    .catch(() => {
      // Fallback: previous bare procedural station if the GLB fails to load
      addSkirt(brt, 54, 6.2, 0, 0, 1.6, stoneMat)
      const platform = new THREE.Mesh(new THREE.BoxGeometry(54, 0.9, 6.2), stoneMat)
      platform.position.y = 0.45; platform.receiveShadow = true; brt.add(platform)
      const canopy = new THREE.Mesh(new THREE.BoxGeometry(56, 0.52, 7.6), bronzeMat)
      canopy.position.y = 4.65; canopy.castShadow = true; brt.add(canopy)
      for (let px = -24; px <= 24; px += 8) {
        const col = new THREE.Mesh(new THREE.BoxGeometry(0.32, 3.8, 0.32), darkSteel); col.position.set(px, 2.7, 0); brt.add(col)
      }
    })
  const stSignTex = makeSignTex(512, 96, (ctx, w, h) => {
    ctx.fillStyle = '#1b1e22'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#1494eb'; ctx.fillRect(0, h - 14, w, 14)
    ctx.fillStyle = '#ffffff'; ctx.font = '800 36px "Plus Jakarta Sans", sans-serif'; ctx.textAlign = 'center'; ctx.fillText('ESTACIÓN ALAMEDA · QROBÚS', w / 2, 56)
  })
  const stSign = new THREE.Mesh(new THREE.BoxGeometry(10.5, 1.3, 0.18), new THREE.MeshStandardMaterial({ map: stSignTex }))
  stSign.position.set(0, 4.55, 3.95); brt.add(stSign)
  group.add(brt)

  // --- 1b. ALAMEDA SOUTH ESPLANADE APRON & CONSTITUYENTES BIKE BOX / CROSSWALK (drone ref alameda_06.png!) ---
  const brtY = brt.position.y
  const brtRelY = (lx: number, lz: number, offset = 0) =>
    sampleY(-204.1 + lx * cosC + lz * sinC, 706.6 - lx * sinC + lz * cosC) + offset - brtY

  // Pale-stone esplanade apron flush outside alameda_facade.glb (stops clear of westbound lane at z≈-11.8!)
  const apronTex = getPs1SidewalkTexture().clone()
  apronTex.repeat.set(4, 0.6)
  apronTex.needsUpdate = true
  const apronMat = new THREE.MeshStandardMaterial({
    color: 0xf4eee4,
    map: apronTex,
    roughness: 0.9,
    polygonOffset: true,
    polygonOffsetFactor: -1,
    polygonOffsetUnits: -1
  })
  const apronY = brtRelY(-35.9, -18.5, 0)
  const apron = new THREE.Mesh(new THREE.BoxGeometry(56, 0.74, 4.8), apronMat)
  apron.position.set(-35.9, apronY - 0.235, -18.5) // top at +0.135m, skirt buried to -0.605m
  apron.receiveShadow = true
  apron.userData.noPs1Snap = true
  brt.add(apron)

  // Green bike box + white zebra crosswalk stripes right beside west end of Estación Alameda (alameda_06.png)
  const brtWhitePaint = new THREE.MeshBasicMaterial({
    color: 0xf4f4ee,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5
  })
  const brtBikePaint = new THREE.MeshBasicMaterial({
    color: 0x2ea84f,
    polygonOffset: true,
    polygonOffsetFactor: -5,
    polygonOffsetUnits: -5
  })
  const bikeBox = new THREE.Mesh(new THREE.PlaneGeometry(5.2, 5.6), brtBikePaint)
  bikeBox.rotation.x = -Math.PI / 2
  bikeBox.position.set(-23.0, brtRelY(-23.0, -10.8, 0.145), -10.8)
  bikeBox.userData.noPs1Snap = true
  brt.add(bikeBox)
  const bikeStopLine = new THREE.Mesh(new THREE.PlaneGeometry(0.32, 5.6), brtWhitePaint)
  bikeStopLine.rotation.x = -Math.PI / 2
  bikeStopLine.position.set(-25.8, brtRelY(-25.8, -10.8, 0.15), -10.8)
  bikeStopLine.userData.noPs1Snap = true
  brt.add(bikeStopLine)
  for (let sz = -4.8; sz >= -15.2; sz -= 1.3) {
    const stripe = new THREE.Mesh(new THREE.PlaneGeometry(3.2, 0.56), brtWhitePaint)
    stripe.rotation.x = -Math.PI / 2
    stripe.position.set(-30.0, brtRelY(-30.0, sz, 0.148), sz)
    stripe.userData.noPs1Snap = true
    brt.add(stripe)
  }

  // --- 2. DISTRITO ALAMEDA REAL SUPERBLOCK (exact OSM frame: origin (-200,750), rotC=+0.362) ---
  // Includes: Gómez Morín square donut GLB, standalone Péndulo dome GLB, Estadio Olímpico GLB,
  // and Gonzalo Río Arronte warm-louver annex wing with portrait mural end wall.
  const daUvToW = (u: number, v: number): [number, number] => [
    -200 + u * cosC + v * sinC,
    750 - u * sinC + v * cosC
  ]
  const daMaxGroundY = (u0: number, u1: number, v0: number, v1: number): number => {
    let mx = -Infinity
    for (let u = u0; u <= u1; u += 10) {
      for (let v = v0; v <= v1; v += 10) {
        const [wx, wz] = daUvToW(u, v)
        const sy = sampleY(wx, wz)
        if (sy > mx) mx = sy
      }
    }
    return mx
  }

  const gmHandle: GomezMorinHandle = {
    group,
    windowGlowMats: [],
    signMats: [],
    lampGlowMats: [],
    domeLampMats: [],
    domeWindowMats: [],
    domeSignMats: [],
    stadiumGlowMats: [],
    stadiumLightMats: [],
    annexGlowMats: []
  }

  // 2a. Gómez Morín square glass donut pavilion + hollow pink portal + velarias (uv = 62, 28)
  const [gmWx, gmWz] = daUvToW(62, 28)
  const gmY = daMaxGroundY(18.6, 106.2, -13.0, 69.0) + 0.12
  const gm = new THREE.Group()
  gm.position.set(gmWx, gmY, gmWz)
  gm.rotation.y = rotC
  group.add(gm)
  loadPs1Glb('./models/gomez_morin.glb', { cloneMaterials: false })
    .then((loaded) => {
      gm.add(loaded.scene)
      gmHandle.windowGlowMats = loaded.findMaterials((n) => n.startsWith('Mat_GmWindowGlow'))
      gmHandle.signMats = loaded.findMaterials((n) => n.startsWith('Mat_GmSign'))
      gmHandle.lampGlowMats = loaded.findMaterials((n) => n.startsWith('Mat_GmLampGlow'))
    })
    .catch((err) => {
      console.warn('[living] Failed to load ./models/gomez_morin.glb:', err)
    })

  // 2b. Standalone Péndulo de Foucault dome + sculpture + DISTRITO ALAMEDA monolith (uv = -8, 96)
  const [domeWx, domeWz] = daUvToW(-8, 96)
  const domeY = daMaxGroundY(-27.5, 11.5, 64.0, 113.6) + 0.12
  const domeGroup = new THREE.Group()
  domeGroup.position.set(domeWx, domeY, domeWz)
  domeGroup.rotation.y = rotC
  group.add(domeGroup)
  loadPs1Glb('./models/pendulo_dome.glb', { cloneMaterials: false })
    .then((loaded) => {
      domeGroup.add(loaded.scene)
      gmHandle.domeLampMats = loaded.findMaterials((n) => n.startsWith('Mat_DomeLampGlow'))
      gmHandle.domeWindowMats = loaded.findMaterials((n) => n.startsWith('Mat_DomeWindowGlow'))
      gmHandle.domeSignMats = loaded.findMaterials((n) => n.startsWith('Mat_DomeSign'))
    })
    .catch((err) => {
      console.warn('[living] Failed to load ./models/pendulo_dome.glb:', err)
    })

  // 2c. Full wraparound Estadio Olímpico de Querétaro + 4 floodlight masts (uv = -110, 108)
  const [stWx, stWz] = daUvToW(-110, 108)
  const stY = daMaxGroundY(-158.1, -63.3, 34.1, 190.3) + 0.12
  const estadioGroup = new THREE.Group()
  estadioGroup.position.set(stWx, stY, stWz)
  estadioGroup.rotation.y = rotC
  group.add(estadioGroup)
  loadPs1Glb('./models/estadio_olimpico.glb', { cloneMaterials: false })
    .then((loaded) => {
      estadioGroup.add(loaded.scene)
      // Lift oval field slightly above the concrete base slab (0.08 -> 0.33m) so PS1 vertex snapping
      // never causes radial stripes between Mat_StadiumField and Mat_StadiumWhite from aerial views
      loaded.scene.traverse((obj) => {
        const mesh = obj as THREE.Mesh
        if (!mesh.isMesh) return
        const mat = mesh.material as THREE.MeshStandardMaterial
        if (mat && mat.name === 'Mat_StadiumField') {
          mesh.position.y += 0.28
          mat.polygonOffset = true
          mat.polygonOffsetFactor = -4
          mat.polygonOffsetUnits = -4
        }
      })
      gmHandle.stadiumGlowMats = loaded.findMaterials((n) => n.startsWith('Mat_StadiumGlow'))
      gmHandle.stadiumLightMats = loaded.findMaterials((n) => n.startsWith('Mat_StadiumLights'))
    })
    .catch((err) => {
      console.warn('[living] Failed to load ./models/estadio_olimpico.glb:', err)
    })

  // 2d. Gonzalo Río Arronte annex wing (drone ref 2.42.52 / 2.59.43): warm vertical louvers + portrait mural end wall
  const [anWx, anWz] = daUvToW(72, 148)
  const anY = daMaxGroundY(30, 114, 136, 160) + 0.10
  const annex = new THREE.Group()
  annex.position.set(anWx, anY, anWz)
  annex.rotation.y = rotC
  const annexW = 84, annexH = 11.4, annexD = 24
  const annexConcrete = new THREE.MeshStandardMaterial({ map: getPs1StuccoTexture(), color: 0xe6dccb, roughness: 0.86 })
  const annexRoofMat = new THREE.MeshStandardMaterial({ map: getPs1RoofTexture(), color: 0x5c5350, roughness: 0.92 })
  const annexGlowMat = new THREE.MeshStandardMaterial({
    color: 0xffe4ad,
    emissive: 0xffb84d,
    emissiveIntensity: 0.75,
    roughness: 0.35
  })
  gmHandle.annexGlowMats.push(annexGlowMat)
  addSkirt(annex, annexW, annexD, 0, 0, 2.0, annexConcrete)
  const annexBody = new THREE.Mesh(
    new THREE.BoxGeometry(annexW, annexH, annexD),
    [annexConcrete, annexConcrete, annexRoofMat, annexConcrete, annexConcrete, annexConcrete]
  )
  annexBody.position.y = annexH * 0.5
  annexBody.castShadow = true
  annexBody.receiveShadow = true
  annex.add(annexBody)
  // Glowing warm recessed louver glass strips along both long N/S facades
  for (const side of [-1, 1]) {
    const glowStrip = new THREE.Mesh(new THREE.BoxGeometry(annexW - 1.6, annexH - 2.6, 0.28), annexGlowMat)
    glowStrip.position.set(0, annexH * 0.46, side * (annexD * 0.5 + 0.04))
    annex.add(glowStrip)
    for (let fx = -annexW * 0.5 + 1.8; fx <= annexW * 0.5 - 1.8; fx += 3.0) {
      const fin = new THREE.Mesh(new THREE.BoxGeometry(0.45, annexH - 1.0, 0.85), annexConcrete)
      fin.position.set(fx, annexH * 0.5, side * (annexD * 0.5 + 0.28))
      fin.castShadow = true
      annex.add(fin)
    }
  }
  // Low rooftop HVAC utility boxes (2.42.52)
  for (const [hx, hz, hw, hd] of [[-22, -4, 7, 5], [4, 3, 9, 6], [26, -3, 6, 5]]) {
    const hvac = new THREE.Mesh(new THREE.BoxGeometry(hw, 1.8, hd), new THREE.MeshStandardMaterial({ color: 0xbcb8b0, roughness: 0.8 }))
    hvac.position.set(hx, annexH + 0.9, hz)
    annex.add(hvac)
  }
  // Colorful portrait mural on west end wall (-X, facing Péndulo dome plaza — 2.42.52!)
  const annexMuralTex = makeSignTex(128, 96, (ctx, w, h) => {
    ctx.fillStyle = '#382a54'; ctx.fillRect(0, 0, w, h)
    ctx.fillStyle = '#e87a2e'; ctx.beginPath(); ctx.moveTo(w * 0.45, h); ctx.lineTo(w, h * 0.12); ctx.lineTo(w, h); ctx.closePath(); ctx.fill()
    ctx.fillStyle = '#2098b0'; ctx.beginPath(); ctx.arc(w * 0.72, h * 0.65, 22, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#f2c14e'; ctx.beginPath(); ctx.arc(w * 0.65, h * 0.3, 12, 0, Math.PI * 2); ctx.fill()
    // Stylized dark-haired portrait facing the dome plaza
    ctx.fillStyle = '#1b141a'; ctx.beginPath(); ctx.ellipse(w * 0.34, h * 0.5, 22, 34, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#c88c66'; ctx.beginPath(); ctx.ellipse(w * 0.35, h * 0.46, 13, 17, 0, 0, Math.PI * 2); ctx.fill()
    ctx.fillStyle = '#4a8c5c'; ctx.beginPath(); ctx.ellipse(w * 0.35, h * 0.86, 24, 18, 0, Math.PI, 0); ctx.fill()
  })
  const annexMural = new THREE.Mesh(
    new THREE.PlaneGeometry(annexD - 1.4, annexH - 1.2),
    new THREE.MeshStandardMaterial({ map: annexMuralTex, roughness: 0.78 })
  )
  annexMural.position.set(-annexW * 0.5 - 0.18, annexH * 0.5, 0)
  annexMural.rotation.y = -Math.PI / 2
  annex.add(annexMural)
  group.add(annex)

  // --- 3. HOTEL MIRABEL (iconic white modernist hotel + bright RED-ORANGE vertical elevator tower at -355, 806 — sheet_06!) ---
  const mirabel = new THREE.Group()
  mirabel.position.set(-355, sampleY(-355, 806), 806); mirabel.rotation.y = rotC
  const mirWhite = new THREE.MeshStandardMaterial({ color: 0xedf0f2, roughness: 0.65 })
  const mirRed = new THREE.MeshStandardMaterial({ color: 0xd93822, roughness: 0.55 })
  const mirGlass = new THREE.MeshStandardMaterial({ color: 0x2a3b48, roughness: 0.2, metalness: 0.3 })
  addSkirt(mirabel, 36, 18, 0, 0, 2.0, mirWhite)
  addSkirt(mirabel, 5.6, 4.2, -3, -9.8, 2.0, mirRed)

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
    tg.position.set(x, sampleY(x, z), z); tg.rotation.y = rot
    const mat = new THREE.MeshStandardMaterial({ color: col, roughness: 0.68 })
    addSkirt(tg, w, d, 0, 0, 1.6, mat)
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
  makeNamedTower(-516, 522, rotC + Math.PI / 2, 14, 6.2, 10, 0xf28db2, 'LA MICHOACANA', '#e91e63', '#ffffff')
  makeNamedTower(-324, 790, rotC, 26, 7.2, 10, 0x5c6066, 'ETERNUM FUNERARIA', '#24272b', '#d4d8de')

  // --- 5. AV. CONSTITUYENTES × AV. LUIS PASTEUR: GREEN LATTICE TOWER STRICTLY ON THE SIDEWALK CORNER (NOT IN THE STREET!) ---
  const tower = new THREE.Group()
  // Placed strictly on the SW Gómez Morín × Pasteur sidewalk corner (-108, 690) — ZERO road intrusion!
  tower.position.set(-108, sampleY(-108, 690), 690); tower.rotation.y = rotC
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

  // Corner businesses narrated by user across Pasteur Sur (duplicate Lecaroz/FarmGdl/Italian removed inside Distrito Alameda GLB superblock)
  makeNamedTower(-52, 695, rotC, 32, 8.2, 18, 0xe5a93e, 'ÁNFORA · MENUDEO', '#1d4d8f', '#f7c600')
  makeNamedTower(-56, 636, rotC + Math.PI, 26, 7.6, 14, 0xe8edf2, 'PORCELANITE · GERSA', '#184e9e', '#ffffff')

  // --- 6. ESTATUA / FUENTE DE LOS CONCHEROS (NE Zaragoza × Pasteur Y-junction corner at -175, 344 — sheet_11 bottom-right!) ---
  const concheros = new THREE.Group()
  concheros.position.set(-175, sampleY(-175, 344), 344)
  const cPlaza = new THREE.Mesh(new THREE.CylinderGeometry(9.5, 9.8, 1.42, 20), stoneMat)
  cPlaza.position.y = -0.49; concheros.add(cPlaza)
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
  zStop.position.set(-252, sampleY(-252, 378), 378); zStop.rotation.y = rotC + Math.PI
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

  // Orange SOLO BUS curb (split into pitched segments so it stays flush across 275 m of Constituyentes!)
  const soloSegs = 20
  const soloTotalLen = 275
  const soloSegLen = soloTotalLen / soloSegs
  for (let i = 0; i < soloSegs; i++) {
    const l0 = -soloTotalLen * 0.5 + i * soloSegLen
    const l1 = l0 + soloSegLen
    const x0 = -252 + l0 * cosC
    const z0 = 718 - l0 * sinC
    const x1 = -252 + l1 * cosC
    const z1 = 718 - l1 * sinC
    const y0 = sampleY(x0, z0)
    const y1 = sampleY(x1, z1)
    const dy = y1 - y0
    const segLen3d = Math.hypot(soloSegLen, dy)
    const segGroup = new THREE.Group()
    segGroup.position.set(0.5 * (x0 + x1), 0.5 * (y0 + y1), 0.5 * (z0 + z1))
    segGroup.rotation.y = rotC
    const curbSeg = new THREE.Mesh(new THREE.BoxGeometry(segLen3d + 0.08, 0.36, 0.55), orangeCurbMat)
    curbSeg.position.y = 0.06
    curbSeg.rotation.z = Math.atan2(dy, soloSegLen)
    segGroup.add(curbSeg)
    group.add(segGroup)
  }

  const tlCorr = buildQueretaroTrafficLight('CORREGIDORA', 7.4)
  tlCorr.position.set(-398, sampleY(-398, 764), 764); tlCorr.rotation.y = rotC; group.add(tlCorr)
  const tlPast = buildQueretaroTrafficLight('LUIS PASTEUR', 7.4)
  tlPast.position.set(-106, sampleY(-106, 668), 668); tlPast.rotation.y = rotC; group.add(tlPast)

  // Colorful pop-up canopies strictly inside Alameda / Gómez Morín plaza apron (NOT on the road!)
  const canopyCols = [0x1e60b8, 0xd93838, 0x2e9458, 0xf2b705]
  for (let i = 0; i < 4; i++) {
    const t = new THREE.Group()
    const cx = -356 + i * 7.8
    const cz = 766 - i * 2.95
    t.position.set(cx, sampleY(cx, cz), cz)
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

  return { group, gmHandle }
}

export function createLivingWorld(
  data: CityData,
  sampleY: (x: number, z: number) => number = () => 0
): LivingWorld {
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
  group.add(buildArcosCorridorProps(p1, ux, uz, nx, nz, rotAlong, sampleY))

  // 2. Complete Alameda Hidalgo Perimeter + Constituyentes + Gómez Morín + Hotels + Los Concheros!
  const alamedaBuilt = buildAlamedaPerimeterAndGomezMorin(sampleY)
  const gmHandle = alamedaBuilt.gmHandle
  group.add(alamedaBuilt.group)

  // 3. Live Querétaro Traffic with SOLID OBB COLLISIONS!
  const traffic: TrafficAgent[] = []
  const carColors = [0xf2f4f7, 0xc9d0d8, 0x2c3440, 0xb82929, 0x26548a, 0x6f7782, 0xe8e3d8]

  const addTrafficLane = (
    x0: number, z0: number, x1: number, z1: number,
    count: number, speedMin: number, speedMax: number, busChance = 5,
    trench = false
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
      built.group.rotation.order = 'YXZ'
      built.group.rotation.y = yaw
      const startDist = r * len
      const initX = x0 + dirX * startDist
      const initZ = z0 + dirZ * startDist
      built.group.position.set(initX, trench ? bqTrafficElevation(initX, initZ) + sampleY(initX, initZ) : sampleY(initX, initZ), initZ)
      group.add(built.group)

      const baseSpeed = speedMin + ((i * 3.7) % (speedMax - speedMin))
      traffic.push({
        kind,
        mesh: built.group,
        fallback: built.fallback,
        p0x: x0, p0z: z0, dx: dirX, dz: dirZ, len,
        dist: startDist,
        baseSpeed: kind === 'qrobus' ? baseSpeed * 0.78 : baseSpeed,
        curSpeed: baseSpeed,
        stopTimer: 0,
        halfW: built.halfW,
        halfL: built.halfL,
        curX: initX,
        curZ: initZ,
        wheels: built.wheels,
        wheelRadius: 0.34,
        headlights: built.headlights,
        taillights: built.taillights,
        trench
      })
    }
  }

  // Calzada de los Arcos (eastbound & westbound)
  addTrafficLane(p1[0] + ux * 35 + nx * 9.3, p1[1] + uz * 35 + nz * 9.3, p1[0] + ux * (aqLen - 35) + nx * 9.3, p1[1] + uz * (aqLen - 35) + nz * 9.3, 12, 11, 17, 6)
  addTrafficLane(p1[0] + ux * (aqLen - 35) - nx * 10.2, p1[1] + uz * (aqLen - 35) - nz * 10.2, p1[0] + ux * 35 - nx * 10.2, p1[1] + uz * 35 - nz * 10.2, 12, 11, 17, 6)

  // Blvd. Bernardo Quintana main carriageways through the Los Arcos trench (real OSM centres)
  const bqWestA = bqUnloc(bqLaneCenter(-116, -1), -116)
  const bqWestB = bqUnloc(bqLaneCenter(208, -1), 208)
  addTrafficLane(bqWestA[0], bqWestA[1], bqWestB[0], bqWestB[1], 6, 15, 22, 4, true)
  const bqEastA = bqUnloc(bqLaneCenter(208, 1), 208)
  const bqEastB = bqUnloc(bqLaneCenter(-116, 1), -116)
  addTrafficLane(bqEastA[0], bqEastA[1], bqEastB[0], bqEastB[1], 6, 15, 22, 4, true)

  // Av. Constituyentes right past Alameda Hidalgo & Gómez Morín (accurate OSM asphalt lane centerlines!)
  addTrafficLane(-385, 786, -108, 680, 8, 12, 17, 3)
  addTrafficLane(-148, 672, -396, 768, 7, 12, 17, 3)

  // Preload shared Blender hero GLBs once per livery for AI traffic (shared materials, zero churn!)
  const liveryPools: LiveryEmissivePool[] = []
  const registerTrafficGlb = (kind: TrafficKind, url: string, wheelRadius: number) => {
    const matching = traffic.filter((a) => a.kind === kind)
    if (matching.length === 0) return
    const pool: LiveryEmissivePool = {
      headlights: [],
      taillights: [],
      taxiSigns: [],
      amberLights: [],
      routeSigns: [],
      xmasLights: []
    }
    liveryPools.push(pool)
    // Load once to fetch & cache, then clone scene tree per agent sharing materials
    loadPs1Glb(url, { cloneMaterials: false })
      .then((first: LoadedGlb) => {
        pool.headlights = first.findMaterials((n) => n.startsWith('Mat_Headlight'))
        pool.taillights = first.findMaterials((n) => n.startsWith('Mat_Taillight'))
        pool.taxiSigns = first.findMaterials((n) => n.startsWith('Mat_TaxiSign'))
        pool.amberLights = first.findMaterials((n) => n.startsWith('Mat_AmberLight'))
        pool.routeSigns = first.findMaterials((n) => n.startsWith('Mat_RouteSign'))
        pool.xmasLights = first.findMaterials((n) => n.startsWith('Mat_XmasLights'))

        const attach = (agent: TrafficAgent, loaded: LoadedGlb) => {
          agent.fallback.visible = false
          agent.mesh.add(loaded.scene)
          agent.wheels = loaded.wheels
          agent.wheelRadius = wheelRadius
          agent.glbLoaded = true
        }
        attach(matching[0], first)
        for (let i = 1; i < matching.length; i++) {
          const agent = matching[i]
          void loadPs1Glb(url, { cloneMaterials: false }).then((inst) => attach(agent, inst))
        }
      })
      .catch((err) => {
        console.warn(`[living] Failed to load ${url}, keeping procedural traffic fallback:`, err)
      })
  }
  registerTrafficGlb('qrobus', './models/qrobus_navideno.glb', 0.46)
  registerTrafficGlb('taxi_yellow', './models/taxi_amarillo.glb', 0.315)
  registerTrafficGlb('qrotaxi', './models/qrotaxi_azul.glb', 0.315)

  // 4. 100% VERIFIED SIDEWALK PEDESTRIANS (ZERO pedestrians walking in the middle of any road!)
  const pedestrians: PedestrianAgent[] = []
  const shirtPalette = [0xe85d4a, 0x2e6eb5, 0xf2f0eb, 0x3b8c57, 0xf0b429, 0x7c4dff, 0x30343a, 0xe88ca5]
  const pantsPalette = [0x26344a, 0x2b2b2e, 0x5c4c3e, 0x3f4c5c]
  const skinPalette = [0xd49c74, 0xc2865e, 0xe0b08e, 0xa86f4c]

  const addSidewalkWalkers = (
    x0: number, z0: number, x1: number, z1: number, count: number, seedOffset: number, baseY = 0
  ) => {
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
        phase: idx * 1.2,
        baseY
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
  // Los Arcos esplanade strollers (between the two sunken BQ carriageways)
  const espA0 = bqUnloc(-6.2, 17); const espA1 = bqUnloc(-6.2, 62)
  addSidewalkWalkers(espA0[0], espA0[1], espA1[0], espA1[1], 5, 46, 0.146)
  const espB0 = bqUnloc(5.1, 62); const espB1 = bqUnloc(5.1, 17)
  addSidewalkWalkers(espB0[0], espB0[1], espB1[0], espB1[1], 5, 51, 0.146)
  // Calzada bridge north sidewalk above the BQ trench
  const brA = bqUnloc(-23, -19.2); const brB = bqUnloc(24.5, -19.2)
  addSidewalkWalkers(brA[0], brA[1], brB[0], brB[1], 4, 56, 0.06)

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
  const trafficGroundY = (trench: boolean | undefined, x: number, z: number) =>
    trench ? bqTrafficElevation(x, z) + sampleY(x, z) : sampleY(x, z)
  let lastLightingMode: TimeOfDay | null = null

  const update: LivingWorld['update'] = (dt, timeSec, playerX, playerZ, timeOfDay) => {
    const isNight = timeOfDay === 'night'
    const isGolden = timeOfDay === 'golden'
    const isSunset = timeOfDay === 'sunset'
    const hlVal = isNight ? 2.6 : isSunset ? 1.2 : isGolden ? 0.72 : 0.2
    const tlVal = isNight ? 1.8 : isSunset ? 0.9 : isGolden ? 0.65 : 0.3
    const taxiSignVal = isNight ? 1.8 : isSunset ? 1.15 : isGolden ? 0.75 : 0.35
    const amberVal = isNight ? 1.6 : isSunset ? 1.0 : isGolden ? 0.68 : 0.35
    const routeVal = isNight ? 1.8 : isSunset ? 1.25 : isGolden ? 0.92 : 0.6
    const xmasBase = isNight ? 2.1 : isSunset ? 1.35 : isGolden ? 0.85 : 0.4

    const modeChanged = timeOfDay !== lastLightingMode
    if (modeChanged) {
      lastLightingMode = timeOfDay
      // Update Distrito Alameda GLB + annex emissive materials only when timeOfDay changes
      const gmWinVal = isNight ? 1.45 : isSunset ? 0.85 : isGolden ? 0.38 : 0.12
      const gmSignVal = isNight ? 1.6 : isSunset ? 0.95 : isGolden ? 0.52 : 0.25
      const gmLampVal = isNight ? 2.2 : isSunset ? 1.2 : isGolden ? 0.68 : 0.15
      const stGlowVal = isNight ? 1.4 : isSunset ? 0.85 : isGolden ? 0.36 : 0.12
      const stLightVal = isNight ? 2.8 : isSunset ? 1.6 : isGolden ? 0.78 : 0.2
      for (const m of gmHandle.windowGlowMats) m.emissiveIntensity = gmWinVal
      for (const m of gmHandle.signMats) m.emissiveIntensity = gmSignVal
      for (const m of gmHandle.lampGlowMats) m.emissiveIntensity = gmLampVal
      for (const m of gmHandle.domeLampMats) m.emissiveIntensity = gmLampVal
      for (const m of gmHandle.domeWindowMats) m.emissiveIntensity = gmWinVal
      for (const m of gmHandle.domeSignMats) m.emissiveIntensity = gmSignVal
      for (const m of gmHandle.stadiumGlowMats) m.emissiveIntensity = stGlowVal
      for (const m of gmHandle.stadiumLightMats) m.emissiveIntensity = stLightVal
      for (const m of gmHandle.annexGlowMats) m.emissiveIntensity = gmWinVal

      for (const pool of liveryPools) {
        for (const m of pool.headlights) m.emissiveIntensity = hlVal
        for (const m of pool.taillights) m.emissiveIntensity = tlVal
        for (const m of pool.taxiSigns) m.emissiveIntensity = taxiSignVal
        for (const m of pool.amberLights) m.emissiveIntensity = amberVal
        for (const m of pool.routeSigns) m.emissiveIntensity = routeVal
        if (timeOfDay === 'day') {
          for (let xi = 0; xi < pool.xmasLights.length; xi++) {
            pool.xmasLights[xi].emissiveIntensity = xmasBase
          }
        }
      }
    }

    // Keep Christmas twinkle live outside daytime
    if (timeOfDay !== 'day') {
      for (const pool of liveryPools) {
        for (let xi = 0; xi < pool.xmasLights.length; xi++) {
          const twinkle = 0.78 + 0.34 * Math.sin(timeSec * 4.2 + xi * 1.65)
          pool.xmasLights[xi].emissiveIntensity = xmasBase * twinkle
        }
      }
    }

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
      const curY = trafficGroundY(a.trench, a.curX, a.curZ)
      a.mesh.position.set(a.curX, curY, a.curZ)
      // Pitch gently along local forward axis (-Z faces forward; rotation.order = 'YXZ')
      const yAhead = trafficGroundY(a.trench, a.curX + a.dx * 2.0, a.curZ + a.dz * 2.0)
      const yBehind = trafficGroundY(a.trench, a.curX - a.dx * 2.0, a.curZ - a.dz * 2.0)
      const pitch = Math.atan2(yAhead - yBehind, 4.0)
      a.mesh.rotation.x = Math.abs(pitch) > 0.01 ? THREE.MathUtils.clamp(pitch, -0.28, 0.28) : 0

      const spin = -(a.curSpeed * dt) / a.wheelRadius
      for (const w of a.wheels) w.rotation.x += spin
      if (!a.glbLoaded) {
        a.headlights.emissiveIntensity = hlVal
        a.taillights.emissiveIntensity = shouldYield ? 2.8 : tlVal
      }
    }

    for (let i = 0; i < pedestrians.length; i++) {
      const p = pedestrians[i]
      p.dist += p.dir * p.speed * dt
      if (p.dist > p.len) { p.dist = p.len; p.dir = -1 }
      else if (p.dist < 0) { p.dist = 0; p.dir = 1 }
      const px = p.p0x + p.dx * p.dist
      const pz = p.p0z + p.dz * p.dist
      p.mesh.position.set(px, (p.baseY ?? 0) + sampleY(px, pz), pz)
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
      b.group.position.set(x, sampleY(x, z) + b.altitude + Math.sin(timeSec * 1.4 + b.phase) * 1.4, z)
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

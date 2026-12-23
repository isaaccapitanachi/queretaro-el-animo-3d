import * as THREE from 'three'
import type { PlayerVehicle, VehicleUpdateOpts } from './types'
import { loadPs1Glb } from './glbLoader'

function makeCanvasTex(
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

function createQroPlateTexture(plateText: string): THREE.CanvasTexture {
  return makeCanvasTex(256, 128, (ctx, w, h) => {
    ctx.fillStyle = '#f5f6f8'
    ctx.fillRect(0, 0, w, h)
    ctx.strokeStyle = '#2d4575'
    ctx.lineWidth = 6
    ctx.strokeRect(4, 4, w - 8, h - 8)
    ctx.fillStyle = '#1f4f9c'
    ctx.fillRect(6, h - 32, w - 12, 26)
    ctx.fillStyle = '#1a202c'
    ctx.font = '800 42px monospace'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText(plateText, w / 2, h * 0.44)
    ctx.fillStyle = '#ffffff'
    ctx.font = '700 17px sans-serif'
    ctx.fillText('QUERÉTARO', w / 2, h - 18)
  })
}

function createBadgeTexture(): THREE.CanvasTexture {
  return makeCanvasTex(128, 128, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.strokeStyle = '#eef3f8'
    ctx.lineWidth = 10
    ctx.beginPath()
    ctx.arc(w / 2, h / 2, 42, 0, Math.PI * 2)
    ctx.stroke()
    ctx.fillStyle = '#e0e7ee'
    ctx.fillRect(14, h / 2 - 11, w - 28, 22)
    ctx.fillStyle = '#262b30'
    ctx.font = '800 15px sans-serif'
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.fillText('NISSAN', w / 2, h / 2 + 1)
  })
}

function createMarchTailDecal(): THREE.CanvasTexture {
  return makeCanvasTex(512, 96, (ctx, w, h) => {
    ctx.clearRect(0, 0, w, h)
    ctx.fillStyle = '#384048'
    ctx.font = '700 28px "Plus Jakarta Sans", sans-serif'
    ctx.textAlign = 'left'
    ctx.fillText('MARCH', 34, 58)
    ctx.textAlign = 'right'
    ctx.font = '600 20px "Plus Jakarta Sans", sans-serif'
    ctx.fillText('ADVANCE', w - 34, 58)
  })
}

/**
 * Builds a true 3D smoothly lofted hatchback shell with authentic Nissan March K13 tumblehome:
 * Wide plump rounded lower hips (~1.68m wide) tapering smoothly inward to a narrower domed roof (~1.16m wide),
 * sloped short nose, arched cabin, rounded rear hatch, and zero flat vertical bread-van walls!
 */
interface LoftSection {
  z: number
  yBot: number
  yBelt: number
  yTop: number
  wBot: number
  wBelt: number
  wTop: number
  roofCrown: number
}

function buildLoftedMarchBody(): THREE.BufferGeometry {
  // 13 longitudinal cross-sections from front bumper (-1.92) to rear bumper (+1.82)
  const sections: LoftSection[] = [
    { z: -1.92, yBot: 0.32, yBelt: 0.48, yTop: 0.62, wBot: 0.56, wBelt: 0.66, wTop: 0.52, roofCrown: 0.03 },
    { z: -1.82, yBot: 0.25, yBelt: 0.56, yTop: 0.76, wBot: 0.72, wBelt: 0.80, wTop: 0.68, roofCrown: 0.04 },
    { z: -1.56, yBot: 0.23, yBelt: 0.68, yTop: 0.88, wBot: 0.80, wBelt: 0.85, wTop: 0.74, roofCrown: 0.045 },
    { z: -1.18, yBot: 0.22, yBelt: 0.78, yTop: 0.94, wBot: 0.82, wBelt: 0.86, wTop: 0.76, roofCrown: 0.04 },
    { z: -0.88, yBot: 0.22, yBelt: 0.85, yTop: 0.98, wBot: 0.82, wBelt: 0.86, wTop: 0.75, roofCrown: 0.035 },
    // Windshield sweeps steeply up while width tapers sharply inward (signature K13 tumblehome!)
    { z: -0.56, yBot: 0.22, yBelt: 0.90, yTop: 1.32, wBot: 0.82, wBelt: 0.86, wTop: 0.62, roofCrown: 0.05 },
    { z: -0.22, yBot: 0.22, yBelt: 0.92, yTop: 1.48, wBot: 0.82, wBelt: 0.86, wTop: 0.57, roofCrown: 0.065 },
    // Signature arched domed K13 bubble roof peak!
    { z: 0.24, yBot: 0.22, yBelt: 0.94, yTop: 1.51, wBot: 0.82, wBelt: 0.86, wTop: 0.57, roofCrown: 0.068 },
    { z: 0.72, yBot: 0.22, yBelt: 0.96, yTop: 1.48, wBot: 0.82, wBelt: 0.86, wTop: 0.57, roofCrown: 0.06 },
    { z: 1.14, yBot: 0.23, yBelt: 0.98, yTop: 1.40, wBot: 0.81, wBelt: 0.86, wTop: 0.58, roofCrown: 0.045 },
    // Rounded sloping hatchback rear glass & plump lower haunches
    { z: 1.48, yBot: 0.24, yBelt: 0.96, yTop: 1.12, wBot: 0.80, wBelt: 0.85, wTop: 0.67, roofCrown: 0.035 },
    { z: 1.72, yBot: 0.27, yBelt: 0.74, yTop: 0.90, wBot: 0.74, wBelt: 0.80, wTop: 0.70, roofCrown: 0.03 },
    { z: 1.84, yBot: 0.34, yBelt: 0.56, yTop: 0.68, wBot: 0.58, wBelt: 0.66, wTop: 0.56, roofCrown: 0.02 }
  ]

  // Sample 18 points around each closed cross-section ring (counter-clockwise when viewed from +Z)
  const sampleRing = (sec: LoftSection): [number, number, number][] => {
    const pts: [number, number, number][] = []
    const { z, yBot, yBelt, yTop, wBot, wBelt, wTop, roofCrown } = sec
    const yMidLower = yBot + (yBelt - yBot) * 0.52
    const yMidUpper = yBelt + (yTop - yBelt) * 0.52
    const wUpperMid = (wBelt + wTop) * 0.5 + 0.025

    // Start at bottom center -> right side -> roof -> left side -> bottom center
    pts.push([0, yBot, z])
    pts.push([wBot * 0.65, yBot + 0.01, z])
    pts.push([wBot, yBot + 0.07, z])
    pts.push([wBelt, yMidLower, z])
    pts.push([wBelt * 0.99, yBelt, z])
    pts.push([wUpperMid, yMidUpper, z])
    pts.push([wTop, yTop - 0.04, z])
    pts.push([wTop * 0.62, yTop + roofCrown * 0.75, z])
    pts.push([0, yTop + roofCrown, z])
    pts.push([-wTop * 0.62, yTop + roofCrown * 0.75, z])
    pts.push([-wTop, yTop - 0.04, z])
    pts.push([-wUpperMid, yMidUpper, z])
    pts.push([-wBelt * 0.99, yBelt, z])
    pts.push([-wBelt, yMidLower, z])
    pts.push([-wBot, yBot + 0.07, z])
    pts.push([-wBot * 0.65, yBot + 0.01, z])
    return pts
  }

  const rings = sections.map(sampleRing)
  const ringN = rings[0].length
  const positions: number[] = []
  const indices: number[] = []

  for (const ring of rings) {
    for (const [x, y, z] of ring) {
      positions.push(x, y, z)
    }
  }

  // Connect adjacent rings
  for (let r = 0; r < rings.length - 1; r++) {
    const baseA = r * ringN
    const baseB = (r + 1) * ringN
    for (let i = 0; i < ringN; i++) {
      const next = (i + 1) % ringN
      const a0 = baseA + i
      const a1 = baseA + next
      const b0 = baseB + i
      const b1 = baseB + next
      indices.push(a0, a1, b1, a0, b1, b0)
    }
  }

  // Cap front nose (section 0) & rear tail (last section)
  const frontCenterIdx = positions.length / 3
  positions.push(0, 0.48, -1.96)
  for (let i = 0; i < ringN; i++) {
    const next = (i + 1) % ringN
    indices.push(frontCenterIdx, next, i)
  }

  const rearCenterIdx = positions.length / 3
  positions.push(0, 0.54, 1.88)
  const lastBase = (rings.length - 1) * ringN
  for (let i = 0; i < ringN; i++) {
    const next = (i + 1) % ringN
    indices.push(rearCenterIdx, lastBase + i, lastBase + next)
  }

  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geo.setIndex(indices)
  geo.computeVertexNormals()
  return geo
}

interface MarchWheelMats {
  tire: THREE.MeshStandardMaterial
  alloy: THREE.MeshStandardMaterial
  hub: THREE.MeshStandardMaterial
}

function buildMarchWheel(mats: MarchWheelMats): THREE.Group {
  const wheel = new THREE.Group()
  const tireProfile = [
    new THREE.Vector2(0.185, -0.095),
    new THREE.Vector2(0.28, -0.102),
    new THREE.Vector2(0.305, -0.075),
    new THREE.Vector2(0.308, 0.0),
    new THREE.Vector2(0.305, 0.075),
    new THREE.Vector2(0.28, 0.102),
    new THREE.Vector2(0.185, 0.095)
  ]
  const tireGeo = new THREE.LatheGeometry(tireProfile, 26)
  tireGeo.rotateZ(Math.PI / 2)
  const tire = new THREE.Mesh(tireGeo, mats.tire)
  tire.castShadow = true
  wheel.add(tire)

  const rim = new THREE.Mesh(new THREE.CylinderGeometry(0.195, 0.195, 0.19, 20), mats.alloy)
  rim.rotation.z = Math.PI / 2
  wheel.add(rim)

  const inner = new THREE.Mesh(new THREE.CylinderGeometry(0.155, 0.155, 0.195, 18), mats.hub)
  inner.rotation.z = Math.PI / 2
  wheel.add(inner)

  // 7-spoke silver alloy pattern matching 2013 Nissan March Advance
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2
    const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.028, 0.18), mats.alloy)
    spoke.position.set(0, Math.sin(a) * 0.092, Math.cos(a) * 0.092)
    spoke.rotation.x = -a
    wheel.add(spoke)
  }

  const cap = new THREE.Mesh(new THREE.SphereGeometry(0.052, 12, 8), mats.alloy)
  cap.scale.set(0.55, 1, 1)
  wheel.add(cap)

  return wheel
}

/**
 * True sculpted 2013 Nissan March (K13 generation) — Gris Claro / Plata Metálico
 * Smoothly lofted tumblehome hatchback body (wide plump hips tapering cleanly to arched bubble roof!)
 */
export function createNissanMarch(): PlayerVehicle {
  const root = new THREE.Group()
  const bodyGroup = new THREE.Group()
  root.add(bodyGroup)
  const proceduralBody = new THREE.Group()
  bodyGroup.add(proceduralBody)
  const proceduralWheelsGroup = new THREE.Group()
  root.add(proceduralWheelsGroup)

  const silverPaint = new THREE.MeshPhysicalMaterial({
    color: 0xd6dce2,
    roughness: 0.22,
    metalness: 0.56,
    clearcoat: 0.85,
    clearcoatRoughness: 0.12
  })
  const darkTrim = new THREE.MeshStandardMaterial({ color: 0x1b1e23, roughness: 0.65, metalness: 0.18 })
  const chromeMat = new THREE.MeshStandardMaterial({ color: 0xf0f4f8, roughness: 0.14, metalness: 0.92 })
  const glassMat = new THREE.MeshPhysicalMaterial({
    color: 0x13202b,
    roughness: 0.05,
    metalness: 0.16,
    transparent: true,
    opacity: 0.88,
    clearcoat: 1.0,
    clearcoatRoughness: 0.04
  })
  const plateMat = new THREE.MeshStandardMaterial({ map: createQroPlateTexture('UMF-412-C'), roughness: 0.35 })
  const badgeMat = new THREE.MeshStandardMaterial({ map: createBadgeTexture(), transparent: true, roughness: 0.2, metalness: 0.85 })
  const decalMat = new THREE.MeshStandardMaterial({ map: createMarchTailDecal(), transparent: true, roughness: 0.3, metalness: 0.7 })

  // --- 1. SMOOTHLY LOFTED TUMBLEHOME HATCHBACK SHELL ---
  const mainBody = new THREE.Mesh(buildLoftedMarchBody(), silverPaint)
  mainBody.castShadow = true
  mainBody.receiveShadow = true
  proceduralBody.add(mainBody)

  // --- 2. DARK WHEEL ARCH WELLS & SUBTLE ROUNDED FENDER LIPS ---
  const wellGeo = new THREE.CylinderGeometry(0.355, 0.355, 0.26, 22, 1, false, 0, Math.PI)
  wellGeo.rotateZ(Math.PI / 2)
  wellGeo.rotateX(Math.PI)
  for (const sx of [-0.73, 0.73]) {
    for (const wz of [-1.22, 1.1]) {
      const well = new THREE.Mesh(wellGeo, darkTrim)
      well.position.set(sx, 0.31, wz)
      proceduralBody.add(well)

      const lip = new THREE.Mesh(new THREE.TorusGeometry(0.365, 0.042, 8, 18, Math.PI), silverPaint)
      lip.rotation.y = Math.PI / 2
      lip.position.set(sx * 1.13, 0.31, wz)
      proceduralBody.add(lip)
    }
  }

  // --- 3. FLUSH TAPERED GREENHOUSE WINDOWS (Conforming cleanly to the tumblehome!) ---
  // Sloped curved front windshield sitting flush above the hood
  const wsPts = [
    [-0.68, 0.96, -0.92],
    [0.68, 0.96, -0.92],
    [0.54, 1.44, -0.28],
    [-0.54, 1.44, -0.28]
  ]
  const makeQuadGlass = (p: number[][]) => {
    const g = new THREE.BufferGeometry()
    g.setAttribute('position', new THREE.Float32BufferAttribute([
      ...p[0], ...p[1], ...p[2],
      ...p[0], ...p[2], ...p[3]
    ], 3))
    g.computeVertexNormals()
    return new THREE.Mesh(g, glassMat)
  }
  const frontGlass = makeQuadGlass(wsPts)
  proceduralBody.add(frontGlass)

  // Curved rear hatch window cleanly proud of the domed silver loft surface (zero z-clipping!)
  const rwShape = new THREE.Shape()
  rwShape.moveTo(-0.56, 0)
  rwShape.quadraticCurveTo(0, 0.03, 0.56, 0)
  rwShape.quadraticCurveTo(0.52, 0.34, 0.45, 0.44)
  rwShape.quadraticCurveTo(0, 0.48, -0.45, 0.44)
  rwShape.quadraticCurveTo(-0.52, 0.34, -0.56, 0)
  const rwGeo = new THREE.ExtrudeGeometry(rwShape, { depth: 0.06, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.01, bevelSegments: 3 })
  rwGeo.translate(0, 0, -0.03)
  const rearGlass = new THREE.Mesh(rwGeo, glassMat)
  rearGlass.position.set(0, 1.0, 1.63)
  rearGlass.rotation.x = -0.72
  proceduralBody.add(rearGlass)

  // Left & Right tapered greenhouse side windows + black B-pillar
  for (const sx of [-1, 1]) {
    const sw = [
      [sx * 0.75, 0.95, -0.76],
      [sx * 0.76, 0.98, 1.04],
      [sx * 0.59, 1.4, 0.98],
      [sx * 0.59, 1.42, -0.24]
    ]
    const quad = sx > 0 ? [sw[0], sw[1], sw[2], sw[3]] : [sw[1], sw[0], sw[3], sw[2]]
    proceduralBody.add(makeQuadGlass(quad))

    // Slanted black B-pillar separating front & rear side doors
    const bPillar = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.48, 0.11), darkTrim)
    bPillar.position.set(sx * 0.69, 1.18, 0.16)
    bPillar.rotation.z = sx * 0.34
    proceduralBody.add(bPillar)

    // Rounded aerodynamic body-colored side mirrors
    const mir = new THREE.Mesh(new THREE.SphereGeometry(0.085, 12, 10), silverPaint)
    mir.scale.set(1.3, 0.78, 0.85)
    mir.position.set(sx * 0.9, 0.97, -0.62)
    proceduralBody.add(mir)

    // 4-door handles
    for (const hz of [-0.04, 0.66]) {
      const h = new THREE.Mesh(new THREE.CapsuleGeometry(0.016, 0.1, 4, 8), silverPaint)
      h.rotation.x = Math.PI / 2
      h.position.set(sx * 0.86, 0.84, hz)
      proceduralBody.add(h)
    }
  }

  // Rear wiper blade sitting right on the sloped rear hatch window
  const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.36, 0.025, 0.025), darkTrim)
  wiper.position.set(-0.08, 1.06, 1.56)
  wiper.rotation.z = 0.08
  proceduralBody.add(wiper)

  // Signature short angled black roof antenna
  const antRod = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.012, 0.28, 6), darkTrim)
  antRod.position.set(0, 1.66, -0.18)
  antRod.rotation.x = 0.5
  proceduralBody.add(antRod)

  // --- 4. AUTHENTIC 2013 K13 MARCH FRONT FACE & REAR HATCH DETAILS ---
  // Smiling rounded black lower bumper grille
  const smileGrille = new THREE.Mesh(new THREE.CapsuleGeometry(0.105, 0.72, 6, 12), darkTrim)
  smileGrille.rotation.z = Math.PI / 2
  smileGrille.scale.set(1, 1, 0.5)
  smileGrille.position.set(0, 0.42, -1.94)
  proceduralBody.add(smileGrille)

  // Upper slim rounded grille + V-chrome accent + Nissan badge
  const upperGrille = new THREE.Mesh(new THREE.CapsuleGeometry(0.052, 0.56, 6, 10), darkTrim)
  upperGrille.rotation.z = Math.PI / 2
  upperGrille.position.set(0, 0.67, -1.87)
  proceduralBody.add(upperGrille)
  const chromeBar = new THREE.Mesh(new THREE.CapsuleGeometry(0.014, 0.62, 4, 8), chromeMat)
  chromeBar.rotation.z = Math.PI / 2
  chromeBar.position.set(0, 0.7, -1.89)
  proceduralBody.add(chromeBar)

  const frontBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), badgeMat)
  frontBadge.position.set(0, 0.68, -1.93)
  frontBadge.rotation.y = Math.PI
  proceduralBody.add(frontBadge)

  // Rear Nissan circular badge + "MARCH / ADVANCE" lettering + sculpted rear bumper lip + plate UMF-412-C
  const rearBadge = new THREE.Mesh(new THREE.PlaneGeometry(0.14, 0.14), badgeMat)
  rearBadge.position.set(0, 0.87, 1.77)
  proceduralBody.add(rearBadge)

  const rearDecal = new THREE.Mesh(new THREE.PlaneGeometry(1.16, 0.22), decalMat)
  rearDecal.position.set(0, 0.77, 1.8)
  proceduralBody.add(rearDecal)

  const rearBumperLip = new THREE.Mesh(new THREE.CapsuleGeometry(0.025, 1.12, 4, 8), darkTrim)
  rearBumperLip.rotation.z = Math.PI / 2
  rearBumperLip.position.set(0, 0.34, 1.86)
  proceduralBody.add(rearBumperLip)

  const frontPlate = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.15, 0.025), plateMat)
  frontPlate.position.set(0, 0.4, -1.99)
  proceduralBody.add(frontPlate)

  const rearPlate = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.16, 0.025), plateMat)
  rearPlate.position.set(0, 0.52, 1.88)
  proceduralBody.add(rearPlate)

  // --- 5. ICONIC BULGING TEARDROP HEADLAMPS & CURVED BOOMERANG TAILLIGHTS ---
  const headlightGlows: THREE.Mesh[] = []
  const hlMat = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xfff3d4, emissiveIntensity: 0.35, roughness: 0.08 })
  const brakeLights: THREE.Mesh[] = []
  const tailMat = new THREE.MeshStandardMaterial({ color: 0xd41414, emissive: 0xc20000, emissiveIntensity: 0.42, roughness: 0.16 })

  for (const sx of [-1, 1]) {
    // Bulging frog-eye teardrop headlamp nestled into front fender crown (signature K13!)
    const hl = new THREE.Mesh(new THREE.SphereGeometry(0.155, 16, 12), hlMat.clone())
    hl.scale.set(0.95, 0.75, 1.65)
    hl.position.set(sx * 0.58, 0.8, -1.58)
    hl.rotation.y = sx * -0.32
    hl.rotation.x = 0.24
    proceduralBody.add(hl)
    headlightGlows.push(hl)

    // Iconic vertical curved boomerang taillight hugging the tapered C-pillar!
    const tl = new THREE.Mesh(new THREE.CapsuleGeometry(0.082, 0.34, 8, 12), tailMat.clone())
    tl.scale.set(0.92, 1.0, 0.78)
    tl.position.set(sx * 0.67, 0.96, 1.56)
    tl.rotation.z = sx * 0.22
    tl.rotation.x = -0.38
    proceduralBody.add(tl)
    brakeLights.push(tl)
  }

  // Center high-mount LED brake light at top of rear hatch
  const chmsl = new THREE.Mesh(new THREE.CapsuleGeometry(0.022, 0.28, 4, 8), tailMat.clone())
  chmsl.rotation.z = Math.PI / 2
  chmsl.position.set(0, 1.42, 1.24)
  proceduralBody.add(chmsl)
  brakeLights.push(chmsl)

  // --- 6. WHEELS ---
  const wheelMats: MarchWheelMats = {
    tire: new THREE.MeshStandardMaterial({ color: 0x1a1c1f, roughness: 0.86, metalness: 0.05 }),
    alloy: new THREE.MeshStandardMaterial({ color: 0xdce2e8, roughness: 0.24, metalness: 0.76 }),
    hub: new THREE.MeshStandardMaterial({ color: 0x2c3138, roughness: 0.6, metalness: 0.4 })
  }

  const frontLeftPivot = new THREE.Group()
  frontLeftPivot.position.set(-0.77, 0.305, -1.22)
  const wFL = buildMarchWheel(wheelMats)
  frontLeftPivot.add(wFL)
  proceduralWheelsGroup.add(frontLeftPivot)

  const frontRightPivot = new THREE.Group()
  frontRightPivot.position.set(0.77, 0.305, -1.22)
  const wFR = buildMarchWheel(wheelMats)
  frontRightPivot.add(wFR)
  proceduralWheelsGroup.add(frontRightPivot)

  const wRL = buildMarchWheel(wheelMats)
  wRL.position.set(-0.77, 0.305, 1.1)
  proceduralWheelsGroup.add(wRL)

  const wRR = buildMarchWheel(wheelMats)
  wRR.position.set(0.77, 0.305, 1.1)
  proceduralWheelsGroup.add(wRR)

  const wheels = [wFL, wFR, wRL, wRR]
  const glbSteerPivots: THREE.Group[] = []
  const glbWheels: THREE.Object3D[] = []
  let glbHeadlightMats: THREE.MeshStandardMaterial[] = []
  let glbTaillightMats: THREE.MeshStandardMaterial[] = []
  let glbBrakeLightMats: THREE.MeshStandardMaterial[] = []

  // Swap in Blender-exported PS1 hero GLB cleanly once loaded (procedural stays visible as fallback)
  loadPs1Glb('./models/march_2013.glb', { cloneMaterials: true })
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
      glbBrakeLightMats = loaded.findMaterials((n) => n === 'Mat_BrakeLight')

      bodyGroup.add(loaded.scene)
      proceduralBody.visible = false
      proceduralWheelsGroup.visible = false
    })
    .catch(() => {
      // Keep procedural fallback silently if GLB fails to fetch
    })

  // --- 7. DYNAMIC HEADLIGHT SPOTLIGHTS ---
  const makeHeadlight = (x: number) => {
    const spot = new THREE.SpotLight(0xf6f9ff, 0, 58, Math.PI / 5, 0.52, 1.3)
    spot.position.set(x, 0.78, -1.9)
    const target = new THREE.Object3D()
    target.position.set(x * 1.15, 0.12, -20)
    bodyGroup.add(target)
    spot.target = target
    bodyGroup.add(spot)
    return spot
  }
  const headlightLeft = makeHeadlight(-0.56)
  const headlightRight = makeHeadlight(0.56)

  const update = ({ dt, speed, steer, braking, honkTimer, isNight, isSunset, time }: VehicleUpdateOpts) => {
    frontLeftPivot.rotation.y = steer * 0.54
    frontRightPivot.rotation.y = steer * 0.54
    for (const p of glbSteerPivots) p.rotation.y = steer * 0.54

    const spin = -(speed * dt) / 0.305
    for (const w of wheels) w.rotation.x += spin
    for (const w of glbWheels) w.rotation.x += spin

    const idleVib = Math.sin(time * 42) * 0.0018
    const honkBounce = honkTimer > 0 ? Math.abs(Math.sin(honkTimer * 18)) * 0.04 : 0
    bodyGroup.position.y = idleVib + honkBounce

    const targetRoll = THREE.MathUtils.clamp(-steer * speed * 0.0095, -0.075, 0.075)
    const targetPitch = braking ? 0.028 : THREE.MathUtils.clamp(-speed * 0.0014, -0.024, 0.018)
    bodyGroup.rotation.z = THREE.MathUtils.lerp(bodyGroup.rotation.z, targetRoll, Math.min(1, dt * 9))
    bodyGroup.rotation.x = THREE.MathUtils.lerp(bodyGroup.rotation.x, targetPitch, Math.min(1, dt * 8))

    const hlIntensity = isNight ? 52 : isSunset ? 20 : 0
    headlightLeft.intensity = hlIntensity
    headlightRight.intensity = hlIntensity
    const glowVal = isNight ? 2.8 : isSunset ? 1.5 : 0.35
    for (const m of headlightGlows) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = glowVal
    }
    for (const m of glbHeadlightMats) m.emissiveIntensity = glowVal

    const tailVal = braking ? 2.6 : isNight ? 1.2 : isSunset ? 0.65 : 0.28
    const brakeVal = braking ? 3.0 : isNight ? 1.1 : 0.35
    for (const m of brakeLights) {
      ;(m.material as THREE.MeshStandardMaterial).emissiveIntensity = brakeVal
    }
    for (const m of glbTaillightMats) m.emissiveIntensity = tailVal
    for (const m of glbBrakeLightMats) m.emissiveIntensity = brakeVal
  }

  return {
    id: 'march',
    root,
    hoodCamHeight: 1.52,
    hoodCamForward: 0.14,
    chaseDistBase: 8.6,
    chaseHeightBase: 3.7,
    colliderRadius: 1.25,
    maxSpeed: 45.0,
    minimapColor: '#cbd3dc',
    update
  }
}

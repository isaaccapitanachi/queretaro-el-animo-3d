import * as THREE from 'three'
import type { QrobusStop, QrobusStopsData } from './types'
import { applyPs1Filter } from './ps1Textures'

/**
 * Real QroBus stops from the official AMEQ GTFS feed (see scripts/build_qrobus_stops.py).
 * Procedural shelter modeled on the real AMEQ paradas: black steel canopy (flat roof on
 * four posts), long solid bench, route panel hanging under the roof front, plus the
 * separate blue bus pictogram sign pole. Deliberately low-detail (forms + colors).
 */
export interface QrobusStopsWorld {
  group: THREE.Group
}

const SHELTER_LEN = 5.0 // along the road (local X)
const SHELTER_DEPTH = 1.6 // local Z; open front faces +Z (the road)
const SHELTER_H = 2.6

function makeBusSignTexture(): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 128
  const ctx = canvas.getContext('2d')!
  // Blue square sign with white bus-front pictogram
  ctx.fillStyle = '#2456b8'
  ctx.fillRect(0, 0, 128, 128)
  ctx.strokeStyle = '#ffffff'
  ctx.lineWidth = 5
  ctx.strokeRect(4, 4, 120, 120)
  ctx.fillStyle = '#ffffff'
  // Bus body
  ctx.beginPath()
  ctx.roundRect(28, 22, 72, 66, 10)
  ctx.fill()
  // Windshield cut-out
  ctx.fillStyle = '#2456b8'
  ctx.beginPath()
  ctx.roundRect(38, 32, 52, 24, 5)
  ctx.fill()
  // Headlights
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(44, 76, 7, 0, Math.PI * 2)
  ctx.arc(84, 76, 7, 0, Math.PI * 2)
  ctx.fill()
  // Route line under the bus
  ctx.fillRect(34, 96, 60, 6)

  const tex = new THREE.CanvasTexture(canvas)
  applyPs1Filter(tex)
  return tex
}

function makeRoutePanelTexture(stop: QrobusStop): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 512
  canvas.height = 72
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#f4f6f4'
  ctx.fillRect(0, 0, 512, 72)
  // Blue block with mini bus glyph at the left end
  ctx.fillStyle = '#2456b8'
  ctx.fillRect(0, 0, 72, 72)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.roundRect(18, 16, 36, 30, 5)
  ctx.fill()
  ctx.fillStyle = '#2456b8'
  ctx.fillRect(24, 22, 24, 10)
  ctx.fillStyle = '#ffffff'
  ctx.beginPath()
  ctx.arc(27, 41, 3.5, 0, Math.PI * 2)
  ctx.arc(45, 41, 3.5, 0, Math.PI * 2)
  ctx.fill()

  // Serving routes
  const routesText = stop.routes.join('   ')
  ctx.fillStyle = '#1c2733'
  ctx.textBaseline = 'middle'
  let size = 34
  ctx.font = `800 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
  while (ctx.measureText(routesText).width > 420 && size > 14) {
    size -= 2
    ctx.font = `800 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
  }
  ctx.fillText(routesText, 88, 38)

  const tex = new THREE.CanvasTexture(canvas)
  applyPs1Filter(tex)
  return tex
}

function makeCodePlateTexture(stop: QrobusStop): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 128
  canvas.height = 48
  const ctx = canvas.getContext('2d')!
  ctx.fillStyle = '#eef1ee'
  ctx.fillRect(0, 0, 128, 48)
  ctx.strokeStyle = '#5a665e'
  ctx.lineWidth = 3
  ctx.strokeRect(2, 2, 124, 44)
  ctx.fillStyle = '#17301f'
  ctx.font = '800 24px "Plus Jakarta Sans", Arial, sans-serif'
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'
  ctx.fillText(stop.code, 64, 25)
  const tex = new THREE.CanvasTexture(canvas)
  applyPs1Filter(tex)
  return tex
}

export function buildQrobusStops(
  data: QrobusStopsData,
  sampleY: (x: number, z: number) => number
): QrobusStopsWorld {
  const group = new THREE.Group()
  group.name = 'qrobus-stops'

  const blackMat = new THREE.MeshStandardMaterial({ color: 0x15181a, roughness: 0.6, metalness: 0.45 })
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x6b7370, roughness: 0.5, metalness: 0.6 })
  const postGeo = new THREE.BoxGeometry(0.12, SHELTER_H, 0.12)
  const roofGeo = new THREE.BoxGeometry(SHELTER_LEN + 0.4, 0.14, SHELTER_DEPTH + 0.45)
  const fasciaGeo = new THREE.BoxGeometry(SHELTER_LEN + 0.4, 0.24, 0.07)
  const benchBlockGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.5, 0.46, 0.52)
  const benchTopGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.4, 0.09, 0.62)
  const panelGeo = new THREE.BoxGeometry(SHELTER_LEN - 0.3, 0.48, 0.05)
  const signPoleGeo = new THREE.CylinderGeometry(0.045, 0.055, 3.1, 8)
  const busSignGeo = new THREE.BoxGeometry(0.62, 0.62, 0.04)
  const codePlateGeo = new THREE.BoxGeometry(0.5, 0.2, 0.03)
  const roofSideMat = blackMat

  const busTex = makeBusSignTexture()
  const busFaceMat = new THREE.MeshStandardMaterial({
    map: busTex,
    emissive: 0xffffff,
    emissiveMap: busTex,
    emissiveIntensity: 0.3,
    roughness: 0.6
  })

  for (const stop of data.stops) {
    const g = new THREE.Group()
    g.position.set(stop.x, sampleY(stop.x, stop.z), stop.z)
    g.rotation.y = stop.face ?? stop.yaw

    // Four shelter posts
    for (const px of [-SHELTER_LEN / 2 + 0.18, SHELTER_LEN / 2 - 0.18]) {
      for (const pz of [-SHELTER_DEPTH / 2 + 0.12, SHELTER_DEPTH / 2 - 0.12]) {
        const post = new THREE.Mesh(postGeo, blackMat)
        post.position.set(px, SHELTER_H / 2, pz)
        post.castShadow = true
        g.add(post)
      }
    }

    // Flat roof slab + front fascia band
    const roof = new THREE.Mesh(roofGeo, roofSideMat)
    roof.position.y = SHELTER_H + 0.1
    roof.castShadow = true
    g.add(roof)
    const fascia = new THREE.Mesh(fasciaGeo, blackMat)
    fascia.position.set(0, SHELTER_H + 0.02, SHELTER_DEPTH / 2 + 0.2)
    g.add(fascia)

    // Route panel hanging under the roof front edge
    const panelTex = makeRoutePanelTexture(stop)
    const panelFaceMat = new THREE.MeshStandardMaterial({
      map: panelTex,
      emissive: 0xffffff,
      emissiveMap: panelTex,
      emissiveIntensity: 0.25,
      roughness: 0.7
    })
    const panel = new THREE.Mesh(panelGeo, [blackMat, blackMat, blackMat, blackMat, panelFaceMat, panelFaceMat])
    panel.position.set(0, SHELTER_H - 0.32, SHELTER_DEPTH / 2 - 0.05)
    g.add(panel)

    // Long solid bench along the back
    const benchBlock = new THREE.Mesh(benchBlockGeo, blackMat)
    benchBlock.position.set(0, 0.23, -SHELTER_DEPTH / 2 + 0.32)
    benchBlock.castShadow = true
    benchBlock.receiveShadow = true
    g.add(benchBlock)
    const benchTop = new THREE.Mesh(benchTopGeo, blackMat)
    benchTop.position.set(0, 0.5, -SHELTER_DEPTH / 2 + 0.34)
    benchTop.castShadow = true
    g.add(benchTop)

    // Separate blue bus sign pole at the front-right corner
    const signPole = new THREE.Mesh(signPoleGeo, poleMat)
    signPole.position.set(SHELTER_LEN / 2 + 0.65, 3.1 / 2, SHELTER_DEPTH / 2 + 0.25)
    signPole.castShadow = true
    g.add(signPole)
    const busSign = new THREE.Mesh(busSignGeo, [poleMat, poleMat, poleMat, poleMat, busFaceMat, busFaceMat])
    busSign.position.set(SHELTER_LEN / 2 + 0.65, 2.82, SHELTER_DEPTH / 2 + 0.25)
    busSign.castShadow = true
    g.add(busSign)
    const codeTex = makeCodePlateTexture(stop)
    const codeFaceMat = new THREE.MeshStandardMaterial({
      map: codeTex,
      emissive: 0xffffff,
      emissiveMap: codeTex,
      emissiveIntensity: 0.3,
      roughness: 0.7
    })
    const codePlate = new THREE.Mesh(codePlateGeo, [poleMat, poleMat, poleMat, poleMat, codeFaceMat, codeFaceMat])
    codePlate.position.set(SHELTER_LEN / 2 + 0.65, 2.38, SHELTER_DEPTH / 2 + 0.25)
    g.add(codePlate)

    group.add(g)
  }

  return { group }
}

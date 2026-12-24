import * as THREE from 'three'
import type { QrobusStop, QrobusStopsData } from './types'
import { applyPs1Filter } from './ps1Textures'

/**
 * Real QroBus stops from the official AMEQ GTFS feed (see scripts/build_qrobus_stops.py).
 * Stage 1 is deliberately simple/procedural: a pole + sign board per stop, with the
 * stop code and serving routes on the sign face so each stop can be verified in-game.
 */
export interface QrobusStopsWorld {
  group: THREE.Group
}

const POLE_H = 3.0
const BOARD_W = 1.5
const BOARD_H = 0.55

function makeSignTexture(stop: QrobusStop): THREE.CanvasTexture {
  const canvas = document.createElement('canvas')
  canvas.width = 256
  canvas.height = 96
  const ctx = canvas.getContext('2d')!

  // White face with the QroBus green header band
  ctx.fillStyle = '#f4f6f0'
  ctx.fillRect(0, 0, 256, 96)
  ctx.fillStyle = '#0b7a4b'
  ctx.fillRect(0, 0, 256, 30)
  ctx.fillStyle = '#ffffff'
  ctx.font = '800 19px "Plus Jakarta Sans", Arial, sans-serif'
  ctx.textBaseline = 'middle'
  ctx.fillText('QroBus', 10, 16)

  // Stop code + top serving routes
  ctx.fillStyle = '#17301f'
  ctx.font = '800 34px "Plus Jakarta Sans", Arial, sans-serif'
  ctx.fillText(stop.code, 10, 62)
  const routesText = stop.routes.join(' · ')
  ctx.fillStyle = '#43604e'
  ctx.font = '700 17px "Plus Jakarta Sans", Arial, sans-serif'
  if (routesText) {
    let size = 17
    ctx.font = `700 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
    while (ctx.measureText(routesText).width > 238 && size > 10) {
      size -= 1
      ctx.font = `700 ${size}px "Plus Jakarta Sans", Arial, sans-serif`
    }
    ctx.fillText(routesText, 128, 64)
  }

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

  const poleGeo = new THREE.CylinderGeometry(0.05, 0.065, POLE_H, 8)
  const poleMat = new THREE.MeshStandardMaterial({ color: 0x3d4a42, roughness: 0.55, metalness: 0.5 })
  const boardGeo = new THREE.BoxGeometry(BOARD_W, BOARD_H, 0.06)
  const boardSideMat = new THREE.MeshStandardMaterial({ color: 0x8b948c, roughness: 0.7, metalness: 0.3 })

  for (const stop of data.stops) {
    const g = new THREE.Group()
    g.position.set(stop.x, sampleY(stop.x, stop.z), stop.z)
    g.rotation.y = stop.yaw

    const pole = new THREE.Mesh(poleGeo, poleMat)
    pole.position.y = POLE_H / 2
    pole.castShadow = true
    g.add(pole)

    const faceTex = makeSignTexture(stop)
    const faceMat = new THREE.MeshStandardMaterial({
      map: faceTex,
      emissive: 0xffffff,
      emissiveMap: faceTex,
      emissiveIntensity: 0.38,
      roughness: 0.6
    })
    const board = new THREE.Mesh(boardGeo, [
      boardSideMat,
      boardSideMat,
      boardSideMat,
      boardSideMat,
      faceMat,
      faceMat
    ])
    board.position.y = POLE_H - 0.35
    board.castShadow = true
    g.add(board)

    group.add(g)
  }

  return { group }
}

import type { CityData, UrbanLabPilotData, Vec2 } from './types'

/**
 * Refined 2D real-time minimap aligned with the tighter built perimeter of Querétaro:
 * Crisp street hierarchy, rotated Alameda Hidalgo, subtle architectural aqueduct dots (no weird red slash!),
 * and live directional vehicle arrow.
 */
export class CityMinimap {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private baseCanvas: HTMLCanvasElement
  // Matches the drivable perimeter in city.ts (all UrbanLab pilots + margin)
  private minX = -1775
  private maxX = 1860
  private minZ = -1020
  private maxZ = 1160
  private lastX = NaN
  private lastZ = NaN
  private lastYaw = NaN
  private lastDrawMs = 0

  // Base map is rendered at 4× the display resolution so the zoomed, player-centred
  // viewport samples it at ~1:1 instead of magnifying a low-resolution raster.
  private static readonly BASE_SUPERSAMPLE = 4

  constructor(
    canvas: HTMLCanvasElement,
    data: CityData,
    pilots: UrbanLabPilotData[] = [],
    riverPts: Vec2[] = []
  ) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.baseCanvas = document.createElement('canvas')
    this.baseCanvas.width = canvas.width * CityMinimap.BASE_SUPERSAMPLE
    // Match the world rectangle aspect (x span > z span) so north-up views are
    // not vertically stretched; corner minimap scale derives from width only.
    this.baseCanvas.height = Math.round(
      (this.baseCanvas.width * (this.maxZ - this.minZ)) / (this.maxX - this.minX)
    )
    this.renderBase(data, pilots, riverPts)
  }

  /** Playable (developed) world rectangle, same bounds as the base map. */
  public worldBounds() {
    return { minX: this.minX, maxX: this.maxX, minZ: this.minZ, maxZ: this.maxZ }
  }

  /** World → base-map pixel coordinates (the high-resolution offscreen map). */
  private toCanvas(x: number, z: number): [number, number] {
    const u = (x - this.minX) / (this.maxX - this.minX)
    const v = (z - this.minZ) / (this.maxZ - this.minZ)
    return [u * this.baseCanvas.width, v * this.baseCanvas.height]
  }

  private renderBase(data: CityData, pilots: UrbanLabPilotData[], riverPts: Vec2[]) {
    const ctx = this.baseCanvas.getContext('2d')!
    const w = this.baseCanvas.width
    const h = this.baseCanvas.height

    // Clean refined warm-ivory map canvas
    ctx.fillStyle = '#f3eee6'
    ctx.fillRect(0, 0, w, h)

    // Subtle built urban footprint blocks (very light tint so streets pop!)
    ctx.fillStyle = 'rgba(182, 168, 152, 0.22)'
    for (let i = 0; i < data.buildings.length; i += 2) {
      const pts = data.buildings[i].p
      if (pts.length < 3) continue
      const [bx, by] = this.toCanvas(pts[0][0], pts[0][1])
      if (bx < -4 || bx > w + 4 || by < -4 || by > h + 4) continue
      ctx.fillRect(bx - 2.2, by - 2.2, 4.4, 4.4)
    }

    // UrbanLab pilot footprints (Catastro fine geometry): same dot treatment so
    // developed zones (incl. areas with no OSM buildings) read as built fabric.
    ctx.fillStyle = 'rgba(158, 136, 112, 0.4)'
    for (const pilot of pilots) {
      for (const b of pilot.buildings || []) {
        const pts = b.p
        if (pts.length < 3) continue
        const [bx, by] = this.toCanvas(pts[0][0], pts[0][1])
        if (bx < -4 || bx > w + 4 || by < -4 || by > h + 4) continue
        ctx.fillRect(bx - 2.2, by - 2.2, 4.4, 4.4)
      }
    }

    // Rio Queretaro channel (Universidad slice axis)
    if (riverPts.length >= 2) {
      ctx.save()
      ctx.strokeStyle = 'rgba(94, 158, 193, 0.85)'
      ctx.lineWidth = 5
      ctx.lineCap = 'round'
      ctx.lineJoin = 'round'
      ctx.beginPath()
      riverPts.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.stroke()
      ctx.restore()
    }

    // Parks (exact rotated Alameda Hidalgo between Zaragoza/Pasteur/Constituyentes/Corregidora)
    const ALAMEDA_CORNERS: [number, number][] = [
      [-498, 456],
      [-205, 349],
      [-95, 670],
      [-386, 769]
    ]
    for (const pk of data.parks) {
      if (pk.p.length < 3) continue
      const pts = pk.n === 'Alameda Hidalgo' ? ALAMEDA_CORNERS : pk.p
      ctx.fillStyle = pk.k === 'S' ? '#e2d3be' : '#9cc484'
      ctx.beginPath()
      pts.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.closePath()
      ctx.fill()
    }

    // Minor Centro Histórico streets
    ctx.strokeStyle = 'rgba(105, 96, 86, 0.24)'
    ctx.lineWidth = 2.2
    for (const r of data.roads) {
      if (r.k === 'T' || r.k === 'P' || r.k === 'S') continue
      ctx.beginPath()
      r.p.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.stroke()
    }

    // Primary avenues (Bernardo Quintana, Constituyentes, Zaragoza, Corregidora, Calzada de los Arcos)
    ctx.strokeStyle = '#6c655e'
    ctx.lineWidth = 4.5
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    for (const r of data.roads) {
      if (!(r.k === 'T' || r.k === 'P' || r.k === 'S')) continue
      ctx.beginPath()
      r.p.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.stroke()
    }

    // Subtle refined dashed architectural trace for Acueducto de Querétaro (reads cleanly as monument arches!)
    const aq = data.landmarks.acueducto_line
    if (aq.length >= 2) {
      ctx.save()
      ctx.strokeStyle = 'rgba(176, 86, 66, 0.72)'
      ctx.lineWidth = 5
      ctx.setLineDash([7, 7])
      ctx.beginPath()
      aq.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.stroke()
      ctx.restore()
    }

    // Crisp minimal neighborhood labels with clean soft halo
    ctx.font = `800 ${Math.round(w * 0.01)}px "Plus Jakarta Sans", sans-serif`
    ctx.lineJoin = 'round'
    ctx.lineWidth = 5
    ctx.strokeStyle = 'rgba(243, 238, 230, 0.94)'

    const drawLabel = (text: string, wx: number, wz: number, color: string, ox = 0, oy = 0) => {
      const [lx, ly] = this.toCanvas(wx, wz)
      ctx.strokeText(text, lx + ox, ly + oy)
      ctx.fillStyle = color
      ctx.fillText(text, lx + ox, ly + oy)
    }

    drawLabel('CENTRO', -700, 10, '#5a4a3c', -18, 3)
    drawLabel('ALAMEDA', -296, 560, '#375c28', -20, 3)
    drawLabel('LOS ARCOS', 1020, -245, '#8f3a2a', -26, -7)
    drawLabel('UNIVERSIDAD', -1050, -620, '#2f6f8f', -34, 3)
  }

  public invalidate() {
    this.lastX = NaN
  }

  public update(x: number, z: number, yaw: number) {
    const hasPrev = Number.isFinite(this.lastX)
    if (
      hasPrev &&
      Math.abs(x - this.lastX) < 0.35 &&
      Math.abs(z - this.lastZ) < 0.35 &&
      Math.abs(yaw - this.lastYaw) < 0.004
    ) {
      return
    }
    const now = performance.now()
    // Cap continuous 1408x1408 2D redraws to ~30 Hz while driving smoothly
    if (hasPrev && now - this.lastDrawMs < 32) {
      return
    }
    this.lastX = x
    this.lastZ = z
    this.lastYaw = yaw
    this.lastDrawMs = now

    const ctx = this.ctx
    const w = this.canvas.width
    const h = this.canvas.height
    const cx = w / 2
    const cy = h / 2

    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#f3eee6'
    ctx.fillRect(0, 0, w, h)

    // Player-centred, zoomed viewport (~600 m across) rotated so the heading points up,
    // Drive Slovenia style. The base map is drawn scaled around the vehicle position.
    const [px, py] = this.toCanvas(x, z)
    const fwdAngle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw))
    const rot = -Math.PI / 2 - fwdAngle
    // ~620 m across the circle; base pixels-per-metre ↔ display pixels-per-metre
    const viewMeters = 620
    const scale = (w / viewMeters) / (this.baseCanvas.width / (this.maxX - this.minX))

    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, w / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.translate(cx, cy)
    ctx.rotate(rot)
    ctx.scale(scale, scale)
    ctx.translate(-px, -py)
    ctx.drawImage(this.baseCanvas, 0, 0)
    ctx.restore()

    // North marker riding the edge of the circle as the map rotates
    const na = -Math.PI / 2 + rot
    const nr = w / 2 - 17
    ctx.save()
    ctx.font = `800 ${Math.round(w * 0.045)}px "Plus Jakarta Sans", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(243, 238, 230, 0.9)'
    ctx.strokeText('N', cx + Math.cos(na) * nr, cy + Math.sin(na) * nr)
    ctx.fillStyle = '#8f3a2a'
    ctx.fillText('N', cx + Math.cos(na) * nr, cy + Math.sin(na) * nr)
    ctx.restore()

    // Fixed up-pointing vehicle arrow at the centre
    ctx.save()
    ctx.translate(cx, cy)
    ctx.beginPath()
    ctx.moveTo(0, -21)
    ctx.lineTo(12, 14)
    ctx.lineTo(0, 7)
    ctx.lineTo(-12, 14)
    ctx.closePath()
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(20, 18, 16, 0.9)'
    ctx.stroke()
    ctx.restore()
  }

  /** World metres per screen pixel for the full-map view at a given zoom (for panning). */
  public fullMapMetersPerPixel(canvas: HTMLCanvasElement, zoom: number) {
    const fit = Math.min(canvas.width / this.baseCanvas.width, canvas.height / this.baseCanvas.height)
    return {
      x: (this.maxX - this.minX) / (this.baseCanvas.width * fit * zoom),
      z: (this.maxZ - this.minZ) / (this.baseCanvas.height * fit * zoom)
    }
  }

  /**
   * Full-map view (Drive Slovenia style): north-up rendering of the same base
   * map, centred on (centerX, centerZ) at `zoom` (1 = whole developed area),
   * with the playable/developed rectangle highlighted and a heading arrow.
   */
  public drawFullMap(
    canvas: HTMLCanvasElement,
    carX: number,
    carZ: number,
    carYaw: number,
    centerX: number,
    centerZ: number,
    zoom: number
  ) {
    const ctx = canvas.getContext('2d')
    if (!ctx) return
    const w = canvas.width
    const h = canvas.height
    ctx.setTransform(1, 0, 0, 1, 0, 0)
    ctx.fillStyle = '#101b28'
    ctx.fillRect(0, 0, w, h)

    const fit = Math.min(w / this.baseCanvas.width, h / this.baseCanvas.height)
    const scale = fit * zoom
    const [bcx, bcy] = this.toCanvas(centerX, centerZ)
    const toScreen = (x: number, z: number): [number, number] => {
      const [bx, by] = this.toCanvas(x, z)
      return [w / 2 + (bx - bcx) * scale, h / 2 + (by - bcy) * scale]
    }

    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.scale(scale, scale)
    ctx.translate(-bcx, -bcy)
    ctx.drawImage(this.baseCanvas, 0, 0)
    ctx.restore()

    // Developed-area highlight: dim everything outside the playable rectangle,
    // tint inside and stroke the border in the project yellow.
    const [rx0, ry0] = toScreen(this.minX, this.minZ)
    const [rx1, ry1] = toScreen(this.maxX, this.maxZ)
    ctx.save()
    ctx.fillStyle = 'rgba(247, 198, 0, 0.07)'
    ctx.fillRect(rx0, ry0, rx1 - rx0, ry1 - ry0)
    ctx.fillStyle = 'rgba(10, 16, 24, 0.5)'
    ctx.fillRect(0, 0, w, Math.max(0, ry0))
    ctx.fillRect(0, Math.min(h, ry1), w, h - Math.min(h, ry1))
    ctx.fillRect(0, ry0, Math.max(0, rx0), ry1 - ry0)
    ctx.fillRect(Math.min(w, rx1), ry0, w - Math.min(w, rx1), ry1 - ry0)
    ctx.strokeStyle = '#f7c600'
    ctx.lineWidth = 3
    ctx.strokeRect(rx0, ry0, rx1 - rx0, ry1 - ry0)
    ctx.restore()

    // Place labels only when zoomed out enough for them to read
    if (zoom <= 2.5) {
      const labels: [string, number, number, string][] = [
        ['CENTRO', -700, 10, '#5a4a3c'],
        ['ALAMEDA', -296, 560, '#375c28'],
        ['LOS ARCOS', 1020, -245, '#8f3a2a'],
        ['UNIVERSIDAD', -1050, -620, '#2f6f8f']
      ]
      ctx.save()
      ctx.font = `800 ${Math.round(h * 0.032)}px "Plus Jakarta Sans", sans-serif`
      ctx.textAlign = 'center'
      ctx.textBaseline = 'middle'
      ctx.lineJoin = 'round'
      ctx.lineWidth = 4
      ctx.strokeStyle = 'rgba(243, 238, 230, 0.92)'
      for (const [text, lx, lz, color] of labels) {
        const [sx, sy] = toScreen(lx, lz)
        if (sx < -80 || sx > w + 80 || sy < -30 || sy > h + 30) continue
        ctx.strokeText(text, sx, sy)
        ctx.fillStyle = color
        ctx.fillText(text, sx, sy)
      }
      ctx.restore()
    }

    // Vehicle arrow, north-up, yellow like Drive Slovenia
    const [sx, sy] = toScreen(carX, carZ)
    if (sx >= -40 && sx <= w + 40 && sy >= -40 && sy <= h + 40) {
      const fwdAngle = Math.atan2(-Math.cos(carYaw), -Math.sin(carYaw))
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(fwdAngle + Math.PI / 2)
      ctx.beginPath()
      ctx.moveTo(0, -19)
      ctx.lineTo(11, 13)
      ctx.lineTo(0, 6)
      ctx.lineTo(-11, 13)
      ctx.closePath()
      ctx.fillStyle = '#f7c600'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = 'rgba(13, 20, 32, 0.95)'
      ctx.stroke()
      ctx.restore()
    }

    // North marker
    ctx.save()
    ctx.font = `800 ${Math.round(h * 0.04)}px "Plus Jakarta Sans", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(16, 27, 40, 0.9)'
    ctx.strokeText('N ↑', w - 26, 24)
    ctx.fillStyle = '#f7c600'
    ctx.fillText('N ↑', w - 26, 24)
    ctx.restore()
  }
}

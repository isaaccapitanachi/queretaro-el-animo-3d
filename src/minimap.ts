import type { CityData } from './types'

export class CityMinimap {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  private baseCanvas: HTMLCanvasElement
  private minX = -1480
  private maxX = 1820
  private minZ = -860
  private maxZ = 920

  constructor(canvas: HTMLCanvasElement, data: CityData) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    this.baseCanvas = document.createElement('canvas')
    this.baseCanvas.width = canvas.width
    this.baseCanvas.height = canvas.height
    this.renderBase(data)
  }

  private toCanvas(x: number, z: number): [number, number] {
    const u = (x - this.minX) / (this.maxX - this.minX)
    const v = (z - this.minZ) / (this.maxZ - this.minZ)
    return [u * this.canvas.width, v * this.canvas.height]
  }

  private renderBase(data: CityData) {
    const ctx = this.baseCanvas.getContext('2d')!
    const w = this.baseCanvas.width
    const h = this.baseCanvas.height

    ctx.fillStyle = '#efe7dc'
    ctx.fillRect(0, 0, w, h)

    // Parks
    for (const pk of data.parks) {
      if (pk.p.length < 3) continue
      ctx.fillStyle = pk.k === 'S' ? '#d8c5ae' : '#a7c292'
      ctx.beginPath()
      pk.p.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.closePath()
      ctx.fill()
    }

    // Minor roads
    ctx.strokeStyle = 'rgba(92, 82, 72, 0.28)'
    ctx.lineWidth = 0.8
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

    // Major avenues (Bernardo Quintana, Constituyentes, Zaragoza, Calzada de los Arcos)
    ctx.strokeStyle = '#5f5750'
    ctx.lineWidth = 1.9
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

    // Aqueduct highlighted in bold cantera rosa!
    const aq = data.landmarks.acueducto_line
    if (aq.length >= 2) {
      ctx.strokeStyle = '#a83c38'
      ctx.lineWidth = 3.2
      ctx.lineCap = 'round'
      ctx.beginPath()
      aq.forEach(([x, z], i) => {
        const [cx, cy] = this.toCanvas(x, z)
        if (i === 0) ctx.moveTo(cx, cy)
        else ctx.lineTo(cx, cy)
      })
      ctx.stroke()
    }

    // Subtle labels
    ctx.fillStyle = '#6c5a4b'
    ctx.font = '700 8px "Plus Jakarta Sans", sans-serif'
    const [cx, cy] = this.toCanvas(-680, 0)
    ctx.fillText('CENTRO', cx - 18, cy + 3)
    const [ax, ay] = this.toCanvas(1120, -250)
    ctx.fillStyle = '#8b2622'
    ctx.fillText('ARCOS', ax - 14, ay - 6)
  }

  public update(x: number, z: number, yaw: number) {
    const ctx = this.ctx
    ctx.drawImage(this.baseCanvas, 0, 0)

    const [px, py] = this.toCanvas(x, z)

    // Draw bright El Ánimo yellow directional arrow
    ctx.save()
    ctx.translate(px, py)
    // Forward in world is (-sin(yaw), -cos(yaw)) -> canvas (dx = -sin(yaw), dy = -cos(yaw))
    const angle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw))
    ctx.rotate(angle)

    ctx.beginPath()
    ctx.moveTo(7.5, 0)
    ctx.lineTo(-5.5, -4.8)
    ctx.lineTo(-3.2, 0)
    ctx.lineTo(-5.5, 4.8)
    ctx.closePath()
    ctx.fillStyle = '#f7c600'
    ctx.fill()
    ctx.lineWidth = 1.6
    ctx.strokeStyle = '#141210'
    ctx.stroke()
    ctx.restore()
  }
}

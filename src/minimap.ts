import type { CityData, UrbanLabPilotData, Vec2 } from './types'

/**
 * Vector 2D minimap + full map, Drive Slovenia technique (reverse-engineered
 * from driveslovenia.com's bundle): features are drawn directly as vectors
 * (building polygons, road centrelines by hierarchy, parks, river) in
 * world coordinates; Path2D traces for the visible region are cached and
 * rebuilt only when the centre moves (their local-cache pattern), while the
 * per-frame transform handles heading-up rotation (corner) or north-up
 * zoom/pan (full map). Palette matches their dark basemap.
 */

type Poly = { pts: Vec2[]; holes?: Vec2[][]; minX: number; maxX: number; minZ: number; maxZ: number }
type RoadLine = Poly & { tier: 0 | 1 | 2; w: number }

const COL = {
  bg: '#102236',
  building: '#33495f',
  park: '#235b55',
  river: '#1ea7db',
  roadMinor: '#425d70',
  roadMid: '#7b949e',
  roadMajorCasing: '#5d7484',
  roadMajor: '#d9e6f0',
  aqueduct: 'rgba(184, 203, 215, 0.5)'
}

function bboxOf(pts: Vec2[], holes?: Vec2[][]): Omit<Poly, 'pts' | 'holes'> {
  let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity
  const visit = (p: Vec2) => {
    if (p[0] < minX) minX = p[0]
    if (p[0] > maxX) maxX = p[0]
    if (p[1] < minZ) minZ = p[1]
    if (p[1] > maxZ) maxZ = p[1]
  }
  pts.forEach(visit)
  holes?.forEach((h) => h.forEach(visit))
  return { minX, maxX, minZ, maxZ }
}

function tracePoly(path: Path2D, pts: Vec2[], holes?: Vec2[][]) {
  if (pts.length < 2) return
  path.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1])
  path.closePath()
  if (holes) {
    for (const hole of holes) {
      if (hole.length < 2) continue
      path.moveTo(hole[0][0], hole[0][1])
      for (let i = 1; i < hole.length; i++) path.lineTo(hole[i][0], hole[i][1])
      path.closePath()
    }
  }
}

function traceLine(path: Path2D, pts: Vec2[]) {
  if (pts.length < 2) return
  path.moveTo(pts[0][0], pts[0][1])
  for (let i = 1; i < pts.length; i++) path.lineTo(pts[i][0], pts[i][1])
}

const LABELS: [string, number, number][] = [
  ['CENTRO', -700, 10],
  ['ALAMEDA', -296, 560],
  ['LOS ARCOS', 1020, -245],
  ['UNIVERSIDAD', -1050, -620]
]

export class CityMinimap {
  private canvas: HTMLCanvasElement
  private ctx: CanvasRenderingContext2D
  // Matches the drivable perimeter in city.ts (all UrbanLab pilots + margin)
  private minX = -1775
  private maxX = 1860
  private minZ = -1020
  private maxZ = 1160
  private lastX = NaN
  private lastZ = NaN
  private lastYaw = NaN
  private lastDrawMs = 0

  private buildings: Poly[] = []
  private parks: Poly[] = []
  private roads: RoadLine[] = []
  private river: Poly[] = []
  private aqueduct: Vec2[] = []

  private cacheKey = ''
  private cachePaths = {
    buildings: new Path2D(),
    parks: new Path2D(),
    river: new Path2D(),
    minor: new Path2D(),
    mid: new Path2D(),
    major: new Path2D(),
    aqueduct: new Path2D()
  }

  constructor(
    canvas: HTMLCanvasElement,
    data: CityData,
    pilots: UrbanLabPilotData[] = [],
    riverPts: Vec2[] = [],
    sliceRoads: Vec2[][] = []
  ) {
    this.canvas = canvas
    this.ctx = canvas.getContext('2d')!
    for (const b of data.buildings) {
      if (b.p.length >= 3) this.buildings.push({ pts: b.p, ...bboxOf(b.p) })
    }
    for (const pilot of pilots) {
      for (const b of pilot.buildings || []) {
        if (b.p.length >= 3) this.buildings.push({ pts: b.p, holes: b.holes, ...bboxOf(b.p, b.holes) })
      }
    }
    for (const pk of data.parks) {
      if (pk.p.length >= 3) this.parks.push({ pts: pk.p, ...bboxOf(pk.p) })
    }
    for (const r of data.roads) {
      if (r.p.length < 2) continue
      const tier: RoadLine['tier'] = r.k === 'T' || r.k === 'P' || r.k === 'S' ? 2 : r.k === 'R' ? 1 : 0
      this.roads.push({ pts: r.p, tier, w: r.w, ...bboxOf(r.p) })
    }
    // Universidad slice carriageways/bridges (the rendered roads in 3D; their
    // geometry diverges from the base OSM centrelines toward the BQ end)
    for (const pts of sliceRoads) {
      if (pts.length >= 2) this.roads.push({ pts, tier: 2, w: 9.0, ...bboxOf(pts) })
    }
    if (riverPts.length >= 2) this.river.push({ pts: riverPts, ...bboxOf(riverPts) })
    this.aqueduct = data.landmarks.acueducto_line
  }

  /** Playable (developed) world rectangle. */
  public worldBounds() {
    return { minX: this.minX, maxX: this.maxX, minZ: this.minZ, maxZ: this.maxZ }
  }

  public invalidate() {
    this.lastX = NaN
    this.cacheKey = ''
  }

  /** Rebuild cached Path2D traces when the viewed region cell changes. */
  private ensureRegion(cx: number, cz: number, half: number) {
    const key = `${Math.round(cx / 100)},${Math.round(cz / 100)},${Math.round(half / 100)}`
    if (key === this.cacheKey) return
    this.cacheKey = key
    const x0 = cx - half, x1 = cx + half, z0 = cz - half, z1 = cz + half
    const hit = (p: Poly) => p.maxX >= x0 && p.minX <= x1 && p.maxZ >= z0 && p.minZ <= z1
    const paths = {
      buildings: new Path2D(),
      parks: new Path2D(),
      river: new Path2D(),
      minor: new Path2D(),
      mid: new Path2D(),
      major: new Path2D(),
      aqueduct: new Path2D()
    }
    for (const b of this.buildings) if (hit(b)) tracePoly(paths.buildings, b.pts, b.holes)
    for (const p of this.parks) if (hit(p)) tracePoly(paths.parks, p.pts)
    for (const r of this.river) if (hit(r)) traceLine(paths.river, r.pts)
    for (const r of this.roads) {
      if (!hit(r)) continue
      traceLine(r.tier === 2 ? paths.major : r.tier === 1 ? paths.mid : paths.minor, r.pts)
    }
    traceLine(paths.aqueduct, this.aqueduct)
    this.cachePaths = paths
  }

  /** Paint all layers; ctx transform must already map world -> screen. */
  private paintLayers(ctx: CanvasRenderingContext2D, scale: number) {
    const p = this.cachePaths
    ctx.lineCap = 'round'
    ctx.lineJoin = 'round'
    ctx.fillStyle = COL.park
    ctx.fill(p.parks, 'evenodd')
    ctx.fillStyle = COL.building
    ctx.fill(p.buildings, 'evenodd')
    ctx.strokeStyle = COL.river
    ctx.lineWidth = Math.max(5, 2.2 / scale)
    ctx.stroke(p.river)
    const strokeTier = (path: Path2D, color: string, widthM: number, minPx: number) => {
      ctx.strokeStyle = color
      ctx.lineWidth = Math.max(widthM, minPx / scale)
      ctx.stroke(path)
    }
    strokeTier(p.minor, COL.roadMinor, 3.2, 1.1)
    strokeTier(p.mid, COL.roadMid, 4.6, 1.5)
    strokeTier(p.major, COL.roadMajorCasing, 10.5, 3)
    strokeTier(p.major, COL.roadMajor, 7.6, 2)
    ctx.save()
    ctx.strokeStyle = COL.aqueduct
    ctx.lineWidth = Math.max(2, 1.1 / scale)
    ctx.setLineDash([Math.max(4 / scale, 2), Math.max(3 / scale, 2)])
    ctx.stroke(p.aqueduct)
    ctx.restore()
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
    ctx.fillStyle = COL.bg
    ctx.fillRect(0, 0, w, h)

    // Heading-up viewport, ~360 m across (Drive Slovenia corner minimap)
    const viewMeters = 360
    const scale = w / viewMeters
    const fwdAngle = Math.atan2(-Math.cos(yaw), -Math.sin(yaw))
    const rot = -Math.PI / 2 - fwdAngle

    this.ensureRegion(x, z, 460)
    ctx.save()
    ctx.beginPath()
    ctx.arc(cx, cy, w / 2, 0, Math.PI * 2)
    ctx.clip()
    ctx.translate(cx, cy)
    ctx.rotate(rot)
    ctx.scale(scale, scale)
    ctx.translate(-x, -z)
    this.paintLayers(ctx, scale)
    ctx.restore()

    // North marker riding the rim (white on dark, Slovenia drawNorth style)
    const na = -Math.PI / 2 + rot
    const nr = w / 2 - 17
    ctx.save()
    ctx.font = `800 ${Math.round(w * 0.045)}px "Plus Jakarta Sans", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(9, 25, 44, 0.95)'
    ctx.strokeText('N', cx + Math.cos(na) * nr, cy + Math.sin(na) * nr)
    ctx.fillStyle = '#ffffff'
    ctx.fillText('N', cx + Math.cos(na) * nr, cy + Math.sin(na) * nr)
    ctx.restore()

    // Fixed up-pointing vehicle arrow (large, Slovenia style)
    ctx.save()
    ctx.translate(cx, cy)
    ctx.beginPath()
    ctx.moveTo(0, -24)
    ctx.lineTo(14, 16)
    ctx.lineTo(0, 8)
    ctx.lineTo(-14, 16)
    ctx.closePath()
    ctx.fillStyle = '#ffffff'
    ctx.fill()
    ctx.lineWidth = 3
    ctx.strokeStyle = '#071729'
    ctx.stroke()
    ctx.restore()
  }

  /** World metres per screen pixel for the full-map view at a given zoom (for panning). */
  public fullMapMetersPerPixel(canvas: HTMLCanvasElement, zoom: number) {
    const scale = this.fullMapScale(canvas.width, canvas.height, zoom)
    return { x: 1 / scale, z: 1 / scale }
  }

  private fullMapScale(w: number, h: number, zoom: number) {
    const fit = Math.min(w / (this.maxX - this.minX), h / (this.maxZ - this.minZ))
    return fit * zoom
  }

  /**
   * Full-map view (Drive Slovenia style): north-up vector rendering, centred
   * on (centerX, centerZ) at `zoom` (1 = whole developed area), with the
   * playable/developed rectangle highlighted and a heading arrow.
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
    ctx.fillStyle = COL.bg
    ctx.fillRect(0, 0, w, h)

    const scale = this.fullMapScale(w, h, zoom)
    const halfView = Math.max(w, h) / 2 / scale + 90
    this.ensureRegion(centerX, centerZ, halfView)

    ctx.save()
    ctx.translate(w / 2, h / 2)
    ctx.scale(scale, scale)
    ctx.translate(-centerX, -centerZ)
    this.paintLayers(ctx, scale)
    ctx.restore()

    const toScreen = (x: number, z: number): [number, number] => [
      w / 2 + (x - centerX) * scale,
      h / 2 + (z - centerZ) * scale
    ]

    // Developed-area highlight: tint inside, dim outside, yellow border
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

    // Place labels (single set, only when zoomed out enough to read)
    if (zoom <= 2) {
      ctx.save()
      ctx.font = `800 ${Math.round(h * 0.03)}px "Plus Jakarta Sans", sans-serif`
      ctx.textBaseline = 'middle'
      for (const [text, lx, lz] of LABELS) {
        const [sx, sy] = toScreen(lx, lz)
        if (sx < -120 || sx > w + 40 || sy < -30 || sy > h + 30) continue
        ctx.beginPath()
        ctx.arc(sx, sy, 3.5, 0, Math.PI * 2)
        ctx.fillStyle = '#eef2f7'
        ctx.fill()
        ctx.lineWidth = 3.5
        ctx.strokeStyle = 'rgba(9, 25, 44, 0.9)'
        ctx.strokeText(text, sx + 10, sy)
        ctx.fillStyle = '#f2f6fa'
        ctx.fillText(text, sx + 10, sy)
      }
      ctx.restore()
    }

    // Vehicle arrow, north-up, their signal-yellow — noticeably sized like
    // Slovenia's own-car arrow (r 26 in their chart space) without dominating
    const [sx, sy] = toScreen(carX, carZ)
    if (sx >= -60 && sx <= w + 60 && sy >= -60 && sy <= h + 60) {
      const fwdAngle = Math.atan2(-Math.cos(carYaw), -Math.sin(carYaw))
      const r = Math.max(24, h * 0.04)
      ctx.save()
      ctx.translate(sx, sy)
      ctx.rotate(fwdAngle + Math.PI / 2)
      ctx.beginPath()
      ctx.moveTo(0, -r)
      ctx.lineTo(0.68 * r, 0.72 * r)
      ctx.lineTo(0, 0.39 * r)
      ctx.lineTo(-0.68 * r, 0.72 * r)
      ctx.closePath()
      ctx.fillStyle = '#d9ff37'
      ctx.fill()
      ctx.lineWidth = 2.5
      ctx.strokeStyle = '#071729'
      ctx.stroke()
      ctx.restore()
    }

    // North marker
    ctx.save()
    ctx.font = `800 ${Math.round(h * 0.04)}px "Plus Jakarta Sans", sans-serif`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    ctx.lineWidth = 3
    ctx.strokeStyle = 'rgba(9, 25, 44, 0.9)'
    ctx.strokeText('N ↑', w - 26, 24)
    ctx.fillStyle = '#f7c600'
    ctx.fillText('N ↑', w - 26, 24)
    ctx.restore()
  }
}

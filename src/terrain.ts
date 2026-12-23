import type { CityData } from './types'

export interface DemAnchor {
  name: string
  x: number
  z: number
  bqRot: number
  flatBoxPQ: [number, number, number, number]
  blendMarginM: number
  maxAbsErrorInFlatBoxM: number
}

export interface DemData {
  source: string
  license: string
  origin: { lat: number; lon: number }
  anchor: DemAnchor
  rawMinM: number
  rawMaxM: number
  anchorM: number
  softCapStartM: number
  minM: number
  maxM: number
  xMin: number
  xMax: number
  zMin: number
  zMax: number
  nx: number
  nz: number
  /** Row-major grid (iz = 0..nz-1, ix = 0..nx-1), relative meters anchored at BQ_O = 0.0 */
  heights: number[]
}

export interface HeightZoneStats {
  count: number
  avgM?: number
  medianM?: number
  p95M?: number
  maxM?: number
}

export interface BuildingHeightsData {
  source: string
  srcLegend: Record<string, string>
  totalBuildings: number
  matchedCount: number
  osmCount: number
  wsf3dCount: number
  fallbackCount: number
  wsf3dMeta: {
    rawValidCells: number
    totalCells: number
    rawMedianM: number | null
    rawMaxM: number | null
    outlierCapM: number
    floorM: number
  }
  stats: {
    minM: number
    medianM: number
    avgM: number
    p95M: number
    maxM: number
    gt12m: number
    gt18m: number
    byZone: Record<string, HeightZoneStats>
  }
  /** One character per building: 'o' = OSM, 'w' = DLR WSF3D V02, 'f' = fallback */
  srcCode: string
  /** Dense per-building heights in meters matching public/data/queretaro.json order */
  heights: number[]
}

export interface TerrainSampler {
  sampleY: (x: number, z: number) => number
  sampleNormal: (x: number, z: number) => [number, number, number]
  applyToCityData: (city: CityData, heights: BuildingHeightsData | null) => void
}

/**
 * Creates a fast bilinear sampler over the Querétaro DEM grid (anchored to y = 0
 * at Blvd. Bernardo Quintana × Calzada de los Arcos). When `dem` is null, returns
 * a flat y = 0 sampler with upward unit normals.
 */
export function createTerrainSampler(dem: DemData | null): TerrainSampler {
  const sampleY = (x: number, z: number): number => {
    if (!dem || dem.nx < 2 || dem.nz < 2 || dem.heights.length !== dem.nx * dem.nz) {
      return 0
    }
    const u = ((x - dem.xMin) / (dem.xMax - dem.xMin)) * (dem.nx - 1)
    const v = ((z - dem.zMin) / (dem.zMax - dem.zMin)) * (dem.nz - 1)
    const cu = Math.max(0, Math.min(dem.nx - 1, u))
    const cv = Math.max(0, Math.min(dem.nz - 1, v))
    const ix0 = Math.min(Math.floor(cu), dem.nx - 2)
    const iz0 = Math.min(Math.floor(cv), dem.nz - 2)
    const tx = cu - ix0
    const tz = cv - iz0
    const row0 = iz0 * dem.nx
    const row1 = row0 + dem.nx
    const h00 = dem.heights[row0 + ix0]
    const h10 = dem.heights[row0 + ix0 + 1]
    const h01 = dem.heights[row1 + ix0]
    const h11 = dem.heights[row1 + ix0 + 1]
    const top = h00 + (h10 - h00) * tx
    const bot = h01 + (h11 - h01) * tx
    return top + (bot - top) * tz
  }

  const sampleNormal = (x: number, z: number): [number, number, number] => {
    if (!dem) return [0, 1, 0]
    const eps = 2.5
    const dhdx = (sampleY(x + eps, z) - sampleY(x - eps, z)) / (2 * eps)
    const dhdz = (sampleY(x, z + eps) - sampleY(x, z - eps)) / (2 * eps)
    const nx = -dhdx
    const ny = 1
    const nz = -dhdz
    const invLen = 1 / Math.hypot(nx, ny, nz)
    return [nx * invLen, ny * invLen, nz * invLen]
  }

  const applyToCityData = (city: CityData, heights: BuildingHeightsData | null): void => {
    if (!heights || heights.heights.length !== city.buildings.length) return
    for (let i = 0; i < city.buildings.length; i++) {
      const h = heights.heights[i]
      if (Number.isFinite(h) && h > 0) {
        city.buildings[i].h = h
      }
    }
  }

  return { sampleY, sampleNormal, applyToCityData }
}

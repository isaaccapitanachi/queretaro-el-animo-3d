import type * as THREE from 'three'

export type Vec2 = [number, number]

export interface CityBuilding {
  p: Vec2[]
  h: number
  t: string
  n: string
}

export interface CityRoad {
  p: Vec2[]
  k: 'T' | 'P' | 'S' | 'R' | 'U' | 'L' | 'D' | 'V'
  w: number
  n: string
}

export interface CityPark {
  p: Vec2[]
  k: 'P' | 'S'
  n: string
}

export interface Landmarks {
  acueducto_line: Vec2[]
  acueducto_poly: Vec2[]
  mirador: Vec2
  el_tanque: Vec2
  cruz: Vec2
  fundadores: Vec2
  plaza_armas: Vec2
  jardin_zenea: Vec2
  jardin_corregidora: Vec2
  teatro_republica: Vec2
  jardin_guerrero: Vec2
  fuente_neptuno: Vec2
  santa_rosa: Vec2
  catedral: Vec2
  alameda: Vec2
  mercado_cruz: Vec2
  bernardo_quintana_arcos: Vec2
}

export interface CityData {
  origin: { lat: number; lon: number }
  buildings: CityBuilding[]
  roads: CityRoad[]
  parks: CityPark[]
  trees: Vec2[]
  landmarks: Landmarks
}

export type TimeOfDay = 'day' | 'golden' | 'sunset' | 'night'
export type WeatherMode = 'clear' | 'sunshower'
export type SurfaceMode = 'dry' | 'damp'
export type CameraMode = 'chase' | 'front' | 'hood' | 'orbit'
export type VehicleId = 'animo' | 'march' | 'qrobus'

export interface VehicleUpdateOpts {
  dt: number
  speed: number
  steer: number
  braking: boolean
  honkTimer: number
  isNight: boolean
  isSunset: boolean
  time: number
}

export interface PlayerVehicle {
  id: VehicleId
  root: THREE.Group
  hoodCamHeight: number
  hoodCamForward: number
  chaseDistBase: number
  chaseHeightBase: number
  colliderRadius: number
  maxSpeed: number
  minimapColor: string
  update: (opts: VehicleUpdateOpts) => void
}

export interface TeleportSpot {
  id: string
  label: string
  x: number
  z: number
  yaw: number // radians, 0 = facing -Z (north)
}

export type DenueCategory =
  | 'comida'
  | 'cafe'
  | 'bar'
  | 'tienda'
  | 'farmacia'
  | 'ropa'
  | 'taller'
  | 'hotel'

export interface DenueStore {
  x: number
  z: number
  r: number
  w: number
  y: number
  n: string
  c: DenueCategory
}

export interface DenueData {
  source: string
  count: number
  stores: DenueStore[]
}

export interface QrobusStop {
  code: string
  name: string
  x: number
  z: number
  yaw: number
  /** Shelter orientation: local +Z (open side) faces the road. Falls back to yaw when absent. */
  face?: number
  routes: string[]
}

export interface QrobusStopsData {
  source: string
  count: number
  stops: QrobusStop[]
}

/** Centro Histórico temple/monument identification (scripts/build_monumentos_centro.py). */
export interface CentroMonumento {
  name: string
  kind: 'templo' | 'inmueble' | 'fuente' | 'monumento' | string
  x: number
  z: number
  osmType?: string
  osmId?: number
  buildingIndex?: number | null
  status?: string
  heroCandidate?: boolean
  aliases?: string[]
}

export interface CentroMonumentosData {
  source?: string
  count?: number
  monuments: CentroMonumento[]
}

export interface UrbanLabBuilding {
  p: Vec2[]
  holes?: Vec2[][]
  h: number
  r: string
  m: number
}

export interface UrbanLabPilotData {
  source: string
  zone: string
  note?: string
  keepOsmIndices?: number[]
  replacedHistCount: number
  replacedGenericCount?: number
  skipHistManzanas?: Vec2[][]
  skipGenericManzanas?: Vec2[][]
  buildings: UrbanLabBuilding[]
}

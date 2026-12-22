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

export type TimeOfDay = 'day' | 'sunset' | 'night'
export type CameraMode = 'chase' | 'hood' | 'orbit'

export interface TeleportSpot {
  id: string
  label: string
  x: number
  z: number
  yaw: number // radians, 0 = facing -Z (north)
}

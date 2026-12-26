import type { CentroMonumentosData, CityData, DenueData, QrobusStopsData, TeleportSpot, Vec2 } from './types'

export type AddressResultKind = 'recent' | 'spot' | 'address' | 'intersection' | 'street' | 'landmark' | 'business' | 'stop'

export interface AddressResult {
  id: string
  kind: AddressResultKind
  title: string
  subtitle: string
  /** Exact target coordinates in local game meters (used for aerial focus & recents). */
  targetX: number
  targetZ: number
  /** Safe drivable road coordinates where the player vehicle spawns. */
  x: number
  z: number
  /** Vehicle yaw aligned with the road segment (Math.atan2(-dx, -dz)). */
  yaw: number
  /** Optional curated spot id when the item corresponds to a predefined teleport spot. */
  spotId?: string
  /** True when the requested address is on a pedestrian zone and snapped to the nearest car street. */
  snappedToRoad?: boolean
  /** True when returned from the live OpenStreetMap Photon geocoder. */
  fromPhoton?: boolean
}

export interface SearchOutput {
  results: AddressResult[]
  usedPhoton: boolean
}

// Exact playable perimeter matching city.ts resolveCollision
const PLAYABLE_X_MIN = -1775
const PLAYABLE_X_MAX = 1860
const PLAYABLE_Z_MIN = -1020
const PLAYABLE_Z_MAX = 1160
const BOUNDS_MARGIN = 12

const RECENT_STORAGE_KEY = 'q3d_recent_addresses_v1'
const MAX_RECENTS = 4

interface DrivableSegment {
  streetNorm: string
  streetName: string
  x1: number
  z1: number
  x2: number
  z2: number
}

interface StreetRecord {
  name: string
  norm: string
  tokens: string[]
  segments: { x1: number; z1: number; x2: number; z2: number; drivable: boolean; len: number }[]
  totalLen: number
  drivable: boolean
  midX: number
  midZ: number
  yaw: number
}

interface LocalEntry {
  id: string
  kind: AddressResultKind
  title: string
  subtitle: string
  normTitle: string
  normSearch: string
  x: number
  z: number
  yaw?: number
  spotId?: string
  preferStreetNorm?: string
  priority: number
}

/** Normalize Spanish text for accent-insensitive, punctuation-tolerant matching. */
export function normalizeQuery(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[.,#°º]/g, ' ')
    .replace(/\bav\.?\b/g, 'avenida')
    .replace(/\bcalz\.?\b/g, 'calzada')
    .replace(/\bblvd\.?\b/g, 'boulevard')
    .replace(/\bprol\.?\b/g, 'prolongacion')
    .replace(/\bgta\.?\b/g, 'glorieta')
    .replace(/\bpte\.?\b/g, 'poniente')
    .replace(/\bote\.?\b/g, 'oriente')
    .replace(/\bnte\.?\b/g, 'norte')
    .replace(/\bnum\.?\b/g, '')
    .replace(/\bno\.?\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

function yawTo(dx: number, dz: number): number {
  return Math.atan2(-dx, -dz)
}

function insidePlayable(x: number, z: number, margin = BOUNDS_MARGIN): boolean {
  return (
    x >= PLAYABLE_X_MIN + margin &&
    x <= PLAYABLE_X_MAX - margin &&
    z >= PLAYABLE_Z_MIN + margin &&
    z <= PLAYABLE_Z_MAX - margin
  )
}

function closestPointOnSegment(
  px: number,
  pz: number,
  x1: number,
  z1: number,
  x2: number,
  z2: number
): { cx: number; cz: number; d2: number; dx: number; dz: number } {
  const dx = x2 - x1
  const dz = z2 - z1
  const l2 = dx * dx + dz * dz
  const t = l2 > 1e-6 ? Math.max(0, Math.min(1, ((px - x1) * dx + (pz - z1) * dz) / l2)) : 0
  const cx = x1 + t * dx
  const cz = z1 + t * dz
  const ex = px - cx
  const ez = pz - cz
  return { cx, cz, d2: ex * ex + ez * ez, dx, dz }
}

const CATEGORY_LABELS: Record<string, string> = {
  comida: 'Restaurante',
  cafe: 'Café',
  bar: 'Bar',
  tienda: 'Tienda',
  farmacia: 'Farmacia',
  ropa: 'Comercio',
  taller: 'Taller',
  hotel: 'Hotel'
}

function titleCaseBusiness(name: string): string {
  const trimmed = name.trim()
  if (trimmed !== trimmed.toUpperCase()) return trimmed
  return trimmed
    .toLowerCase()
    .replace(/(^|\s|[-/.])([a-záéíóúñü])/g, (_m, sep, ch) => sep + ch.toUpperCase())
}

export interface AddressSearchEngine {
  /** Fast synchronous local suggestions (0 ms). */
  searchLocal: (query: string) => AddressResult[]
  /** Live OpenStreetMap Photon lookup strictly clipped to the playable 3D perimeter, merged with local matches. */
  searchLive: (query: string, signal?: AbortSignal) => Promise<SearchOutput>
  /** Retrieve recently visited searched addresses. */
  getRecents: () => AddressResult[]
  /** Save a selected result into recents. */
  recordRecent: (item: AddressResult) => void
  /** Snap any local game point onto the nearest drivable street segment with a clean lane heading. */
  snapToRoad: (x: number, z: number, preferStreetNorm?: string) => { x: number; z: number; yaw: number; dist: number }
}

export function createAddressSearchEngine(opts: {
  cityData: CityData
  spots: Record<string, TeleportSpot>
  spotShortLabels: Record<string, string>
  denueData: DenueData | null
  qrobusStopsData: QrobusStopsData | null
  monumentosData?: CentroMonumentosData | null
  getStreetAt: (x: number, z: number) => string
}): AddressSearchEngine {
  const { cityData, spots, spotShortLabels, denueData, qrobusStopsData, monumentosData, getStreetAt } = opts
  const { lat: lat0, lon: lon0 } = cityData.origin
  const mLat = 111320.0
  const mLon = 111320.0 * Math.cos((lat0 * Math.PI) / 180)

  const latLonToGame = (lat: number, lon: number): Vec2 => [(lon - lon0) * mLon, (lat0 - lat) * mLat]

  const bboxSouth = lat0 - PLAYABLE_Z_MAX / mLat
  const bboxNorth = lat0 - PLAYABLE_Z_MIN / mLat
  const bboxWest = lon0 + PLAYABLE_X_MIN / mLon
  const bboxEast = lon0 + PLAYABLE_X_MAX / mLon

  // 1. Index all drivable road segments for safe car placement & heading
  const drivableSegments: DrivableSegment[] = []
  const streetMap = new Map<string, StreetRecord>()

  for (const r of cityData.roads) {
    const isDrivable = r.k !== 'D'
    const name = r.n.trim()
    const norm = name ? normalizeQuery(name) : ''

    for (let i = 0; i < r.p.length - 1; i++) {
      const [x1, z1] = r.p[i]
      const [x2, z2] = r.p[i + 1]
      const mx = (x1 + x2) * 0.5
      const mz = (z1 + z2) * 0.5
      if (!insidePlayable(mx, mz, 4)) continue
      const len = Math.hypot(x2 - x1, z2 - z1)
      if (len < 0.5) continue

      if (isDrivable) {
        drivableSegments.push({ streetNorm: norm, streetName: name, x1, z1, x2, z2 })
      }
      if (!name) continue

      let rec = streetMap.get(norm)
      if (!rec) {
        rec = {
          name,
          norm,
          tokens: norm.split(' ').filter(Boolean),
          segments: [],
          totalLen: 0,
          drivable: false,
          midX: mx,
          midZ: mz,
          yaw: yawTo(x2 - x1, z2 - z1)
        }
        streetMap.set(norm, rec)
      }
      rec.segments.push({ x1, z1, x2, z2, drivable: isDrivable, len })
      rec.totalLen += len
      if (isDrivable) rec.drivable = true
    }
  }

  // Pick a clean midpoint along each street (preferring drivable segments)
  const streets: StreetRecord[] = []
  for (const rec of streetMap.values()) {
    const pool = rec.drivable ? rec.segments.filter((s) => s.drivable) : rec.segments
    const poolLen = pool.reduce((acc, s) => acc + s.len, 0)
    let acc = 0
    const target = poolLen * 0.5
    let chosen = pool[0]
    for (const seg of pool) {
      if (acc + seg.len >= target) {
        chosen = seg
        break
      }
      acc += seg.len
    }
    rec.midX = (chosen.x1 + chosen.x2) * 0.5
    rec.midZ = (chosen.z1 + chosen.z2) * 0.5
    rec.yaw = yawTo(chosen.x2 - chosen.x1, chosen.z2 - chosen.z1)
    streets.push(rec)
  }

  const snapToRoad = (
    tx: number,
    tz: number,
    preferStreetNorm?: string
  ): { x: number; z: number; yaw: number; dist: number } => {
    const clampedX = Math.max(PLAYABLE_X_MIN + 20, Math.min(PLAYABLE_X_MAX - 20, tx))
    const clampedZ = Math.max(PLAYABLE_Z_MIN + 20, Math.min(PLAYABLE_Z_MAX - 20, tz))

    let bestPref = { x: clampedX, z: clampedZ, yaw: 0, d2: Infinity }
    let bestAny = { x: clampedX, z: clampedZ, yaw: 0, d2: Infinity }

    for (let i = 0; i < drivableSegments.length; i++) {
      const s = drivableSegments[i]
      const { cx, cz, d2, dx, dz } = closestPointOnSegment(clampedX, clampedZ, s.x1, s.z1, s.x2, s.z2)
      if (d2 < bestAny.d2) {
        bestAny = { x: cx, z: cz, yaw: yawTo(dx, dz), d2 }
      }
      if (preferStreetNorm && s.streetNorm && (s.streetNorm === preferStreetNorm || s.streetNorm.includes(preferStreetNorm))) {
        if (d2 < bestPref.d2) {
          bestPref = { x: cx, z: cz, yaw: yawTo(dx, dz), d2 }
        }
      }
    }

    // Use the preferred street if within 45 m; otherwise fall back to closest drivable road
    const chosen = bestPref.d2 <= 45 * 45 ? bestPref : bestAny
    return {
      x: chosen.x,
      z: chosen.z,
      yaw: chosen.yaw,
      dist: Math.sqrt(chosen.d2)
    }
  }

  // 2. Build local searchable entries (curated spots, streets, parks/landmarks, DENUE stores, QroBus stops)
  const localEntries: LocalEntry[] = []
  const seenKeys = new Set<string>()

  // Curated spots (highest priority)
  const spotAliases: Record<string, string> = {
    arcos: 'acueducto calzada de los arcos',
    bq: 'bernardo quintana puente explanada los arcos',
    bqsur: 'deprimido bernardo quintana fuente de los arcos explanada',
    tanque: 'glorieta el tanque zaragoza',
    mirador: 'mirador de los arcos loma de sangremal',
    cruz: 'templo de la cruz plaza fundadores',
    armas: 'plaza de armas centro historico fuente del marques',
    zenea: 'jardin zenea templo de san francisco kiosco centro',
    alameda: 'alameda hidalgo gomez morin estadio olimpico constituyentes',
    mercado: 'mercado de la cruz barrio de la cruz'
  }
  for (const [id, spot] of Object.entries(spots)) {
    const shortTitle = spotShortLabels[id] || spot.label.split('·')[0].trim()
    const subtitle = spot.label
    const normTitle = normalizeQuery(shortTitle)
    const normSearch = normalizeQuery(`${shortTitle} ${subtitle} ${spotAliases[id] || ''}`)
    localEntries.push({
      id: `spot:${id}`,
      kind: 'spot',
      title: shortTitle,
      subtitle,
      normTitle,
      normSearch,
      x: spot.x,
      z: spot.z,
      yaw: spot.yaw,
      spotId: id,
      priority: 100
    })
    seenKeys.add(`place:${normTitle}`)
  }

  // Named OSM streets
  for (const st of streets) {
    const subtitle = st.drivable
      ? 'Vialidad · Santiago de Querétaro'
      : 'Andador peatonal · Te sitúa en calle cercana'
    localEntries.push({
      id: `street:${st.norm}`,
      kind: 'street',
      title: st.name,
      subtitle,
      normTitle: st.norm,
      normSearch: st.norm,
      x: st.midX,
      z: st.midZ,
      yaw: st.yaw,
      preferStreetNorm: st.drivable ? st.norm : undefined,
      priority: st.drivable ? 82 : 76
    })
  }

  // Key landmarks not already listed as spots
  const extraLandmarks: [string, Vec2, string][] = [
    ['Jardín Guerrero', cityData.landmarks.jardin_guerrero, 'Plaza · Centro Histórico'],
    ['Jardín de la Corregidora', cityData.landmarks.jardin_corregidora, 'Plaza · Centro Histórico'],
    ['Teatro de la República', cityData.landmarks.teatro_republica, 'Monumento · Centro Histórico'],
    ['Fuente de Neptuno', cityData.landmarks.fuente_neptuno, 'Monumento · Calle Madero y Allende'],
    ['Templo de Santa Rosa de Viterbo', cityData.landmarks.santa_rosa, 'Templo · Centro Histórico'],
    ['Catedral de Querétaro', cityData.landmarks.catedral, 'Templo de San Felipe Neri · Centro Histórico']
  ]
  for (const [name, pos, subtitle] of extraLandmarks) {
    if (!insidePlayable(pos[0], pos[1])) continue
    const norm = normalizeQuery(name)
    if (seenKeys.has(`place:${norm}`)) continue
    seenKeys.add(`place:${norm}`)
    localEntries.push({
      id: `lm:${norm}`,
      kind: 'landmark',
      title: name,
      subtitle,
      normTitle: norm,
      normSearch: normalizeQuery(`${name} ${subtitle}`),
      x: pos[0],
      z: pos[1],
      priority: 92
    })
  }

  // Centro Histórico temples & monuments identified vs INAH/OSM
  // (scripts/build_monumentos_centro.py): many temple footprints exist in
  // queretaro.json but unnamed, so the inventory supplies the names.
  if (monumentosData?.monuments) {
    const kindLabel: Record<string, string> = {
      templo: 'Templo · Centro Histórico',
      inmueble: 'Inmueble histórico · Centro Histórico',
      fuente: 'Fuente · Centro Histórico',
      monumento: 'Monumento · Centro Histórico'
    }
    for (const m of monumentosData.monuments) {
      if (!insidePlayable(m.x, m.z)) continue
      const norm = normalizeQuery(m.name)
      if (!norm || seenKeys.has(`place:${norm}`)) continue
      seenKeys.add(`place:${norm}`)
      const subtitle = kindLabel[m.kind] || 'Monumento · Centro Histórico'
      localEntries.push({
        id: `mon:${norm}`,
        kind: 'landmark',
        title: m.name,
        subtitle,
        normTitle: norm,
        normSearch: normalizeQuery(`${m.name} ${(m.aliases || []).join(' ')} ${subtitle}`),
        x: m.x,
        z: m.z,
        priority: m.heroCandidate ? 91 : 88
      })
    }
  }

  // Named parks & named buildings from OSM
  for (const pk of cityData.parks) {
    const name = pk.n.trim()
    if (!name || pk.p.length < 3) continue
    const norm = normalizeQuery(name)
    if (seenKeys.has(`place:${norm}`)) continue
    let cx = 0
    let cz = 0
    for (const [px, pz] of pk.p) {
      cx += px
      cz += pz
    }
    cx /= pk.p.length
    cz /= pk.p.length
    if (!insidePlayable(cx, cz)) continue
    seenKeys.add(`place:${norm}`)
    localEntries.push({
      id: `park:${norm}`,
      kind: 'landmark',
      title: name,
      subtitle: 'Parque / Jardín · Querétaro',
      normTitle: norm,
      normSearch: norm,
      x: cx,
      z: cz,
      priority: 86
    })
  }

  for (const b of cityData.buildings) {
    const name = b.n.trim()
    if (!name || b.p.length < 3) continue
    const norm = normalizeQuery(name)
    if (seenKeys.has(`place:${norm}`)) continue
    let cx = 0
    let cz = 0
    for (const [px, pz] of b.p) {
      cx += px
      cz += pz
    }
    cx /= b.p.length
    cz /= b.p.length
    if (!insidePlayable(cx, cz)) continue
    seenKeys.add(`place:${norm}`)
    localEntries.push({
      id: `bld:${norm}`,
      kind: 'landmark',
      title: name,
      subtitle: 'Edificio histórico · Querétaro',
      normTitle: norm,
      normSearch: norm,
      x: cx,
      z: cz,
      priority: 85
    })
  }

  // Real DENUE businesses
  if (denueData?.stores) {
    for (let i = 0; i < denueData.stores.length; i++) {
      const s = denueData.stores[i]
      if (!insidePlayable(s.x, s.z)) continue
      const title = titleCaseBusiness(s.n)
      const norm = normalizeQuery(title)
      if (!norm) continue
      const cat = CATEGORY_LABELS[s.c] || 'Negocio'
      const nearStreet = getStreetAt(s.x, s.z)
      localEntries.push({
        id: `denue:${i}`,
        kind: 'business',
        title,
        subtitle: nearStreet ? `${cat} · ${nearStreet}` : `${cat} · INEGI DENUE`,
        normTitle: norm,
        normSearch: normalizeQuery(`${title} ${cat} ${nearStreet}`),
        x: s.x,
        z: s.z,
        priority: 64
      })
    }
  }

  // Real AMEQ QroBus stops
  if (qrobusStopsData?.stops) {
    for (const st of qrobusStopsData.stops) {
      if (!insidePlayable(st.x, st.z)) continue
      const title = `Parada ${st.name}`
      const routesTxt = st.routes.slice(0, 3).join(', ')
      localEntries.push({
        id: `stop:${st.code}`,
        kind: 'stop',
        title,
        subtitle: routesTxt ? `QroBus · Rutas ${routesTxt}` : `QroBus · Código ${st.code}`,
        normTitle: normalizeQuery(st.name),
        normSearch: normalizeQuery(`parada qrobus ${st.name} ${st.code} ${routesTxt}`),
        x: st.x,
        z: st.z,
        yaw: st.yaw,
        priority: 58
      })
    }
  }

  const toAddressResult = (e: LocalEntry, subtitleOverride?: string): AddressResult => {
    if (e.kind === 'spot' && e.yaw !== undefined) {
      return {
        id: e.id,
        kind: 'spot',
        title: e.title,
        subtitle: subtitleOverride ?? e.subtitle,
        targetX: e.x,
        targetZ: e.z,
        x: e.x,
        z: e.z,
        yaw: e.yaw,
        spotId: e.spotId
      }
    }
    const snapped = snapToRoad(e.x, e.z, e.preferStreetNorm)
    const snappedFar = snapped.dist > 14
    return {
      id: e.id,
      kind: e.kind,
      title: e.title,
      subtitle: subtitleOverride ?? e.subtitle,
      targetX: e.x,
      targetZ: e.z,
      x: snapped.x,
      z: snapped.z,
      yaw: snapped.yaw,
      snappedToRoad: snappedFar
    }
  }

  // Match street intersections like "arcos y quintana", "juarez esq madero", "corregidora / zaragoza"
  const findIntersections = (normQuery: string): AddressResult[] => {
    const parts = normQuery.split(/\s+(?:y|e|esq|esquina|con|\/|&|x)\s+/).map((p) => p.trim()).filter((p) => p.length >= 2)
    if (parts.length !== 2) return []
    const [aQ, bQ] = parts
    const matchA = streets.filter((s) => s.norm.includes(aQ)).slice(0, 6)
    const matchB = streets.filter((s) => s.norm.includes(bQ)).slice(0, 6)
    if (!matchA.length || !matchB.length) return []

    const hits: { dist: number; a: StreetRecord; b: StreetRecord; x: number; z: number }[] = []
    for (const sa of matchA) {
      for (const sb of matchB) {
        if (sa.norm === sb.norm) continue
        let bestD2 = Infinity
        let bestX = 0
        let bestZ = 0
        for (const segA of sa.segments) {
          const ax = (segA.x1 + segA.x2) * 0.5
          const az = (segA.z1 + segA.z2) * 0.5
          for (const segB of sb.segments) {
            const p = closestPointOnSegment(ax, az, segB.x1, segB.z1, segB.x2, segB.z2)
            if (p.d2 < bestD2) {
              bestD2 = p.d2
              bestX = (ax + p.cx) * 0.5
              bestZ = (az + p.cz) * 0.5
            }
          }
        }
        const dist = Math.sqrt(bestD2)
        if (dist <= 40) {
          hits.push({ dist, a: sa, b: sb, x: bestX, z: bestZ })
        }
      }
    }
    hits.sort((u, v) => u.dist - v.dist)
    return hits.slice(0, 3).map((h) => {
      const snapped = snapToRoad(h.x, h.z, h.a.drivable ? h.a.norm : h.b.norm)
      return {
        id: `ix:${h.a.norm}:${h.b.norm}`,
        kind: 'intersection' as const,
        title: `${h.a.name} y ${h.b.name}`,
        subtitle: 'Cruce de calles · Santiago de Querétaro',
        targetX: h.x,
        targetZ: h.z,
        x: snapped.x,
        z: snapped.z,
        yaw: snapped.yaw,
        snappedToRoad: snapped.dist > 14
      }
    })
  }

  const scoreEntry = (e: LocalEntry, normQ: string, tokens: string[]): number => {
    if (!normQ) return 0
    let score = 0
    if (e.normTitle === normQ) score += 220
    else if (e.normTitle.startsWith(normQ)) score += 160
    else if (e.normTitle.includes(normQ)) score += 115
    else if (e.normSearch.includes(normQ)) score += 80
    else {
      // Every query token must match somewhere in normSearch
      let allMatched = true
      let prefixHits = 0
      for (const tok of tokens) {
        if (!e.normSearch.includes(tok)) {
          allMatched = false
          break
        }
        if (e.normTitle.includes(tok)) prefixHits += 1
      }
      if (!allMatched) return 0
      score += 55 + prefixHits * 18
    }
    return score + e.priority * 0.35
  }

  const searchLocal = (rawQuery: string): AddressResult[] => {
    const normQ = normalizeQuery(rawQuery)
    if (!normQ) return []

    const results: AddressResult[] = []
    const intersections = findIntersections(normQ)
    results.push(...intersections)

    // Detect if the user included a trailing/embedded house number (e.g. "madero 70", "5 de mayo 45")
    const strippedNum = normQ.replace(/\s+\d+[a-z]?$/i, '').trim()
    const hasTrailingNumber = strippedNum.length >= 2 && strippedNum !== normQ
    const tokens = normQ.split(' ').filter(Boolean)

    const scored: { score: number; entry: LocalEntry; sub?: string }[] = []
    for (let i = 0; i < localEntries.length; i++) {
      const e = localEntries[i]
      let sc = scoreEntry(e, normQ, tokens)
      let sub: string | undefined
      if (sc === 0 && hasTrailingNumber && (e.kind === 'street' || e.kind === 'spot')) {
        const scStreet = scoreEntry(e, strippedNum, strippedNum.split(' ').filter(Boolean))
        if (scStreet > 0) {
          sc = scStreet - 18
          if (e.kind === 'street') sub = 'Vialidad · Buscando número exacto...'
        }
      }
      if (sc > 0) scored.push({ score: sc, entry: e, sub })
    }

    scored.sort((a, b) => b.score - a.score)
    const seenTitle = new Set(results.map((r) => normalizeQuery(r.title)))
    for (const item of scored) {
      if (results.length >= 8) break
      const key = `${item.entry.kind}:${item.entry.normTitle}`
      if (seenTitle.has(key)) continue
      seenTitle.add(key)
      results.push(toAddressResult(item.entry, item.sub))
    }
    return results
  }

  // 3. Live Photon (OpenStreetMap) lookup with in-memory cache
  const photonCache = new Map<string, AddressResult[]>()

  const queryPhoton = async (rawQuery: string, signal?: AbortSignal): Promise<AddressResult[]> => {
    const normQ = normalizeQuery(rawQuery)
    if (normQ.length < 3) return []
    const cached = photonCache.get(normQ)
    if (cached) return cached

    const params = new URLSearchParams({
      q: rawQuery.trim(),
      lat: lat0.toFixed(5),
      lon: lon0.toFixed(5),
      bbox: `${bboxWest.toFixed(5)},${bboxSouth.toFixed(5)},${bboxEast.toFixed(5)},${bboxNorth.toFixed(5)}`,
      limit: '8'
    })
    const url = `https://photon.komoot.io/api/?${params.toString()}`
    const resp = await fetch(url, { signal })
    if (!resp.ok) return []

    const json = (await resp.json()) as {
      features?: {
        geometry?: { coordinates?: [number, number] }
        properties?: {
          osm_id?: number
          osm_type?: string
          name?: string
          street?: string
          housenumber?: string
          locality?: string
          district?: string
          type?: string
        }
      }[]
    }

    const out: AddressResult[] = []
    const seen = new Set<string>()
    for (const f of json.features ?? []) {
      const coords = f.geometry?.coordinates
      const props = f.properties
      if (!coords || coords.length < 2 || !props) continue
      const [lon, lat] = coords
      const [gx, gz] = latLonToGame(lat, lon)
      if (!insidePlayable(gx, gz)) continue

      const street = props.street?.trim() || ''
      const hnum = props.housenumber?.trim() || ''
      const name = props.name?.trim() || ''
      const loc = props.locality?.trim() || props.district?.trim() || 'Querétaro'

      let title = ''
      let subtitle = ''
      let kind: AddressResultKind = 'address'

      if (street && hnum) {
        const addrLine = `${street} ${hnum}`
        if (name && normalizeQuery(name) !== normalizeQuery(addrLine) && normalizeQuery(name) !== normalizeQuery(street)) {
          title = name
          subtitle = `${addrLine} · ${loc}`
        } else {
          title = addrLine
          subtitle = `${loc} · Dirección exacta (OSM)`
        }
        kind = 'address'
      } else if (props.type === 'street' && name) {
        title = name
        subtitle = `${loc} · Vialidad (OSM)`
        kind = 'street'
      } else if (name) {
        title = name
        subtitle = street ? `${street} · ${loc}` : `${loc} · OpenStreetMap`
        kind = 'landmark'
      } else {
        continue
      }

      const dedupKey = normalizeQuery(`${title}|${street}|${hnum}`)
      if (seen.has(dedupKey)) continue
      seen.add(dedupKey)

      const preferStreet = street ? normalizeQuery(street) : props.type === 'street' ? normalizeQuery(name) : undefined
      const snapped = snapToRoad(gx, gz, preferStreet)
      const snappedFar = snapped.dist > 16
      out.push({
        id: `photon:${props.osm_type || 'N'}:${props.osm_id || dedupKey}`,
        kind,
        title,
        subtitle: snappedFar ? `${subtitle} · Calle cercana` : subtitle,
        targetX: gx,
        targetZ: gz,
        x: snapped.x,
        z: snapped.z,
        yaw: snapped.yaw,
        snappedToRoad: snappedFar,
        fromPhoton: true
      })
    }

    if (photonCache.size > 40) {
      const oldest = photonCache.keys().next().value
      if (oldest) photonCache.delete(oldest)
    }
    photonCache.set(normQ, out)
    return out
  }

  const searchLive = async (rawQuery: string, signal?: AbortSignal): Promise<SearchOutput> => {
    const local = searchLocal(rawQuery)
    const normQ = normalizeQuery(rawQuery)
    if (normQ.length < 3) return { results: local, usedPhoton: false }

    let remote: AddressResult[] = []
    try {
      remote = await queryPhoton(rawQuery, signal)
    } catch {
      return { results: local, usedPhoton: false }
    }

    if (!remote.length) {
      // Clean up temporary "Buscando número exacto..." hint if Photon had no exact house number
      const cleaned = local.map((r) =>
        r.subtitle.includes('Buscando número exacto')
          ? { ...r, subtitle: 'Número exacto no mapeado en OSM · Ir a la vialidad' }
          : r
      )
      return { results: cleaned, usedPhoton: false }
    }

    const queryHasNumber = /\d/.test(normQ)
    const merged: AddressResult[] = []
    const seenNorm = new Set<string>()

    const pushUnique = (item: AddressResult) => {
      const key = normalizeQuery(item.title)
      if (seenNorm.has(key)) return
      // Also avoid near-duplicate street/place entries within 22m
      for (const ex of merged) {
        if (Math.hypot(ex.targetX - item.targetX, ex.targetZ - item.targetZ) < 20 && ex.kind === item.kind) {
          return
        }
      }
      seenNorm.add(key)
      merged.push(item)
    }

    if (queryHasNumber) {
      // Put exact street+housenumber matches at the very top when the user typed a number
      for (const r of remote) {
        if (r.kind === 'address') pushUnique(r)
      }
      for (const l of local) {
        const cleaned = l.subtitle.includes('Buscando número exacto')
          ? { ...l, subtitle: 'Vialidad · Santiago de Querétaro' }
          : l
        pushUnique(cleaned)
      }
      for (const r of remote) pushUnique(r)
    } else {
      // Put curated spots & local matches first, then enrich with Photon streets/POIs
      for (const l of local.slice(0, 5)) pushUnique(l)
      for (const r of remote) pushUnique(r)
      for (const l of local.slice(5)) pushUnique(l)
    }

    return { results: merged.slice(0, 8), usedPhoton: remote.length > 0 }
  }

  // 4. Recents persistence (safe try/catch for private browsing)
  let recents: AddressResult[] = []
  try {
    const saved = window.localStorage.getItem(RECENT_STORAGE_KEY)
    if (saved) {
      const parsed = JSON.parse(saved) as AddressResult[]
      if (Array.isArray(parsed)) {
        recents = parsed
          .filter((r) => r && typeof r.title === 'string' && Number.isFinite(r.x) && Number.isFinite(r.z))
          .slice(0, MAX_RECENTS)
      }
    }
  } catch {
    recents = []
  }

  const getRecents = (): AddressResult[] => recents.map((r) => ({ ...r, kind: 'recent' as const }))

  const recordRecent = (item: AddressResult) => {
    const normTitle = normalizeQuery(item.title)
    recents = [
      { ...item, kind: 'recent' as const },
      ...recents.filter((r) => normalizeQuery(r.title) !== normTitle)
    ].slice(0, MAX_RECENTS)
    try {
      window.localStorage.setItem(RECENT_STORAGE_KEY, JSON.stringify(recents))
    } catch {
      // ignore quota/private-mode errors
    }
  }

  return {
    searchLocal,
    searchLive,
    getRecents,
    recordRecent,
    snapToRoad
  }
}

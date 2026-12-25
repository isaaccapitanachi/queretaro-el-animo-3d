# AVENIDA_UNIVERSIDAD_FUENTES.md — Paquete de fuentes Av. Universidad + Río Querétaro

> **Para cualquier agente (OpenCode/Antigravity) antes de modelar Av. Universidad:** lee este archivo. Las fuentes pesadas viven en `refs/avenida_universidad/` (**local, gitignored, nunca commitear** — AGENTS.md #5); este documento es el índice versionado y verificable. Re-descargar todo con:
>
> ```bash
> python3 scripts/fetch_avenida_universidad_sources.py   # requiere requests; pypdf opcional para hits de texto
> ```
>
> Investigación original del usuario: `refs/avenida_universidad/avenida_universidad_original.md` (copia de `~/Downloads/avenida_universidad_queretaro_3d.md`, 25-dic-2026). Cada afirmación abajo se contrastó contra la fuente descargada (hits de texto en `refs/avenida_universidad/pdf_text_hits/`), no solo contra el md.

---

## 1. Delimitación del corredor (verificada)

Fuente primaria: tesis UAQ *Externalidades inducidas por los carriles segregados de bicicleta. Caso particular: avenida universidad* (`pdf/uaq_tesis_universidad_ciclovia_RI000750.pdf`, hits p.593-608 del txt).

| Punto | Lat/Lon (tesis) | Coordenadas de juego* | ¿Jugable hoy? |
|---|---|---|---|
| Blvd. Bernardo Quintana | 20°36'0.84"N, 100°22'33.63"O | `(937, -805)` | Sí, extremo oriente |
| Av. Tecnológico (cambia a Río Ayutla) | 20°35'43.94"N, 100°24'25.42"O | `(-2299, -283)` | **No**: fuera del perímetro `x[-1540,1780]` |
| Av. 5 de Febrero | 20°35'42.85"N, 100°24'53.31"O | `(-3106, -249)` | **No**: fuera del perímetro y sin datos OSM cargados |

\* Origen `lat 20.593, lon -100.385`; `x=(lon-lon0)·111320·cos(lat0)`, `z=-(lat-lat0)·111320` (el mismo de `build_denue.py`/GTFS).

- **Tramo modelable sin expandir el mundo:** Ezequiel Montes → BQ. Su ciclovía segregada de **2.6 km** la confirman tres fuentes independientes: la tesis UAQ, El Economista (9-oct-2011, `html/eleconomista_liberan_obras_2011.html`) y `eloficio` (12-feb-2011). El segmento fluvial OSM principal mide **2,587 m** (way `245912030`, x `[-1524, 911]`), corroboración geométrica directa.
- El tramo Tecnológico→5 de Febrero solo se podría modelar expandiendo perímetro + datos OSM hacia el poniente (decisión explícita del usuario; **no** asumir).

## 2. Estado actual en el juego (huecos a llenar)

Snapshot reproducible: `refs/avenida_universidad/current_game_corridor.json`.

| Elemento | Hoy en el juego |
|---|---|
| Vialidad Universidad | 21 segmentos OSM `w=9.0`, bounds x `[-1528, 938]`, z `[-885, -413]` (en `queretaro.json`) |
| Tags OSM reales | **Descartados** al construir `queretaro.json` (solo guarda `n/k/w/p`). La extracción Overpass sí los conserva: 2–3 carriles por calzada, `oneway=yes`, `cycleway:left=track` (33 ways), `sidewalk=right/both/separate`, `lit=yes`, `maxspeed=40`, `alt_name` Oriente/Poniente |
| **Río Querétaro** | **No existe**: `queretaro.json` ni siquiera tiene capa de agua. Hay que crearlo (cauce+márgenes) desde OSM abajo |
| Cruces/puentes sobre el río | 30 vialidades cruzan el eje en el juego; OSM Overpass marca `bridge=yes, layer=1` en 19 puentes nombrados dentro del bbox jugable (Corregidora, Ezequiel Montes, Mariano Arista, Damián Carmona, Gutiértrez Nájera, Benito Juárez N, Vicente Guerrero, Melchor Ocampo, Circuito Calesa, BQ, Puente peatonal «de los Enamorados», líneas Morelos/Juárez…) |
| Vegetación | 55 árboles de dosel (`queretaro_canopy_trees.json`, derivados de ortofoto) a <80 m del eje; solo 53 nodos `natural=tree` en OSM en el bbox jugable. **No hay inventario georreferenciado** (ver §6) |
| Frente urbano | 30 edificios OSM a <40 m del eje (la mayor parte del corredor es parque/río, no fachada continua), 5 negocios DENUE a <80 m, 11 paradas QroBus GTFS a <60 m (ya modeladas en banqueta) |
| Topografía | DEM del juego es malla ~80 m/celda: sirve para contexto, **no** para el perfil del cauce de 5 m |

## 3. Fuentes descargadas (`refs/avenida_universidad/`, hashes en `MANIFEST.json`)

| Archivo local | Fuente | Qué aporta al modelo |
|---|---|---|
| `pdf/uaq_tesis_universidad_ciclovia_RI000750.pdf` (6.7 MB; 50 págs con hits) | UAQ, RI000750 | Delimitación §1; historia de la ciclovía segregada (concluida jun-2011); externalidades (tráfico/negocios) útiles para decidir escenario temporal |
| `pdf/municipio_corredores_ciclistas_universidad.pdf` (36.6 MB, 360 págs; 18 con hits) | Municipio de Querétaro (2019) | **Anexo 10.1 (p.~200 ss.)**: diagnóstico para *redefinir* la ciclovía existente sobre Av. Universidad contigua a la ribera; “Estado actual ciclovía en Av. Universidad” (levantamiento de campo, Imágenes 8 y 16: Av. Universidad Oriente casi esquina Ramón Rodríguez Familiar). Criterios de diseño ciclista del documento |
| `pdf/revista_inclusiones_rio_queretaro.pdf` (1.3 MB; 34 con hits) | Revista *Inclusiones* | Historia del cauce y de la regeneración (presentada oct-2010, $128 MDP según esta fuente); **Imagen 2 (2021)**: Univ. × Ezequiel Montes con andador/jardineras/árboles; **Imagen 3 (2021)**: Tecnológico–5 de Febrero con cauce y márgenes vegetadas |
| `pdf/municipio_cuaderno_rio_queretaro.pdf` (20.3 MB; 12 con hits) | Municipio, *La importancia del Río Querétaro* | Foto del río a la altura de Av. Universidad (2019, p.12): estado de márgenes previo a intervenciones recientes |
| `html/eloficio_margenes_regeneracion_2011.html` + `html/eloficio_avance_obras_2011.html` | El oficio de historiar (feb/may-2011) | Diseño 2011: parque lineal en márgenes, banqueta ampliada/adoquinada, ciclovía, puentes restaurados/nuevos, cableado subterráneo, bahías; “no se trabajará en el cauce”; **266 árboles trasplantados** + compromiso ≥1,000 especies (árboles+arbustos+cubresuelos). Cifras históricas del proyecto, **no** inventario actual |
| `html/eleconomista_liberan_obras_2011.html` | El Economista (9-oct-2011) | Primera fase liberada: ~2.6 km Ezequiel Montes–BQ, **$164 MDP + $36 MDP segunda etapa** (la diferencia con los $128 MDP de *Inclusiones* es proyecto oct-2010 vs ejecución 2011; citar ambas con fecha) |
| `html/meganoticias_rescate_rio_2026.html` | Meganoticias (7-dic-2026) **verificado textual** | Anuncio ~$2 MDP: pintura de guarniciones, rehabilitación de ciclovía, limpieza del río, luces navideñas en árboles “instaladas entre Ezequiel Montes y BQ, en ambos lados”. **Anuncio ≠ obra concluida** |
| `html/oem_ciclovia_reubicacion.html`, `html/oem_ciclovia_sentencia.html` | Diario de Querétaro | **BLOQUEADOS (403)** al fetcher; abrir en navegador. Titulares sugieren reubicación/retiro de la ciclovía: hay que verificar fecha y estado real antes de modelar la ciclovía como “actual” |
| `img/publimetro_rio_queretaro_arbolado.jpg` (252 KB) | Publimetro (30-abr-2024) | Referencia visual de cauce/márgenes arboladas. No es medición |
| `img/oem_ciclovia_arbolada.webp` (180 KB), `img/oem_ciclovia_separada.webp` (92 KB) | Diario de Querétaro | Ciclovía arbolada y carril separado. Bajaron OK con UA de navegador (curl sin UA dio 403) |
| `img/youtube_ciclovia_2011_thumb.jpg`, `img/youtube_puente_universidad_2024_thumb.jpg` | YouTube | Miniaturas; videos: ciclovía horas después de inaugurada (2011) `watch?v=31dxwcCh-OY` y Puente Universidad RTQ (17-ene-2024) `watch?v=W2nq4JfZYUA`. Archivar con `yt-dlp` solo local si se necesitan frames (nunca commitear mp4) |
| `html/inegi_ficha_F14C65_2023.html`, `html/inegi_vectorial_F14C65_2019.html` | INEGI F14C65 (1:50 000) | Curvas de nivel/hidrografía de contexto. **La descarga es flujo JS de INEGI**: el HTML no trae zip estático; descargar a mano desde la ficha si se necesita. Escala insuficiente para banquetas/muros |
| `html/cuenca_rio_mapas.html` | Comisión de Cuenca del Río Querétaro | Mapas de topografía/hidrografía/microcuencas (interactivos en navegador); no confirmado como vector descargable a escala de proyecto |

### Extracción OSM (ODbL) — la fuente geométrica principal hoy

`overpass_corridor_jugable.json` (crudo, 356 elementos) + `osm_corridor_jugable_game.json` (convertido a metros del juego con tags completos); `overpass_corridor_full.json` (958) + `osm_corridor_full_game.json` cubren el bbox del md del usuario hasta 5 de Febrero. Consulta en `scripts/fetch_avenida_universidad_sources.py` (`waterway, natural=water/tree, leisure park/garden, highway footway/path/cycleway/pedestrian, barrier=retaining_wall, bridge, name~Universidad|Ayutla`).

Río Querétaro dentro del bbox jugable (way, longitud, x, tags clave):

| way | Long. | Rango x (juego) | `width` | `layer` | Nota |
|---|---|---|---|---|---|
| `245912030` | 2,587 m | [-1524, 911] | — | — | Tramo principal Ezequiel Montes–BQ (= 2.6 km de la ciclovía); a ~6 m del eje Universidad más cercano |
| `239908754` | 1,510 m | [-2967, -1541] | 5 m | — | Continúa al poniente (Tecnológico–5Feb); **recortar** al perímetro si se usa |
| `307370644` | 405 m | [1047, 1430] | 5 m | — | Al oriente del BQ (sale del bbox jugable de Universidad) |
| `34574840` / `239627442` / `307370645` | 79/29/35 m | [911, 1047] | 5 m | `-1` en dos | Segmentos cortos junto al cruce BQ; `layer=-1` sugiere tramo entubado/bajo vialidad: verificar en ortofoto antes de dibujarlos |

Advertencias de uso:

- `width=5 m` de OSM es el **ancho del cauce de agua etiquetado**, no el corredor completo (cauce+márgenes+parque lineal es mucho más ancho: medir en ortofoto/fotos, no inventar).
- `natural=tree`: solo 53 nodos. La ausencia en OSM no prueba ausencia en terreno.
- Actualizar la extracción antes de construir (OSM cambia; el manifiesto guarda `timestamp_osm_base`).

## 4. Línea de tiempo verificada (decidir estado temporal al modelar)

1. **Oct-2010**: presentado el Proyecto de Regeneración Urbana de Av. Universidad ($128 MDP, *Inclusiones*): estructura exterior del cauce, banquetas, cableado, infraestructura hidráulica, fachadas, adoquines, puentes, ciclopista.
2. **Feb–may-2011**: obras en márgenes Ezequiel Montes–BQ **sin trabajar el cauce**; 266 árboles trasplantados, ≥1,000 especies plantadas (árboles/arbustos/cubresuelos), banquetas ampliadas y adoquinadas, ciclovía construida (`eloficio` ×2).
3. **Jun-2011**: regeneración concluida; 2.6 km de carril segregado Ezequiel Montes–BQ (tesis UAQ).
4. **9-oct-2011**: primera fase liberada, $164 MDP + $36 MDP segunda etapa (El Economista).
5. **2013-2019**: el documento municipal de ciclovías (2019) ya habla de *redefinir/reconformar* la ciclovía de Universidad (Anexo 10.1) con levantamiento de campo de su estado entonces — la ciclovía “actual” no es necesariamente la de 2011.
6. **2021**: fotos *Inclusiones* (Ezequiel Montes; Tecnológico–5Feb) — mejor referencia visual por tramo.
7. **2024**: Puente Universidad en video RTQ; foto Publimetro del río arbolado.
8. **7-dic-2026**: anuncio municipal ~$2 MDP (guarniciones, ciclovía, limpieza, luces navideñas Ezequiel Montes–BQ) — Meganoticias. La nota OEM de reubicación de ciclovía (HTML 403, sin verificar) obliga a confirmar en sitio/navegador qué ciclovía existe hoy.

> Corrección a una cifra repetida en respuestas previas: **no** usar “catálogo de 489 árboles” (sin fuente primaria localizable). Las únicas cifras documentadas son las históricas de 2011 (266 trasplantados, ≥1,000 especies plantadas).

## 5. Capas recomendadas al desarrollar (mapeadas a fuentes ya descargadas)

| Capa | Contenido | Fuente lista para usar |
|---|---|---|
| **Río** | Eje OSM recortado al tramo jugable, cauce 5 m (ancho a contrastar), márgenes/taludes, tramo `layer=-1` junto a BQ | `osm_corridor_jugable_game.json` + ortofoto Esri z18 (método ya usado en patios UrbanLab) + fotos 2021/2024 |
| **Parque lineal** | Andadores peatonales, jardineras, bancas, barandales, áreas verdes en ambas márgenes | Ways `footway/path/pedestrian` de la extracción (190 elementos jugables) + Imagen 2 de *Inclusiones* (2021) + diseño 2011 (`eloficio`) |
| **Avenida** | Calzadas Oriente/Poniente (2–3 carriles c/u, unidireccionales), guarniciones, banquetas, señalización, alumbrado | Tags OSM completos de la extracción (hoy perdidos en `queretaro.json`); anchos: las calzadas ya están en el juego, **no** duplicarlas |
| **Ciclovía** | Carril segregado lado izquierdo (`cycleway:left=track`) | Tags OSM + Anexo 10.1 municipal (estado/redefinición) + fotos OEM. **Decidir escenario** (2011 vs actual) con la nota OEM verificada / visita |
| **Vegetación** | Arbolado de márgenes y camellones | 55 árboles de dosel del juego a <80 m + 53 nodos OSM `natural=tree` + ortofoto. Sin inventario oficial: no prometer posiciones exactas especie por especie |
| **Puentes** | Vehiculares y peatonales listados en §2 (19 nombrados jugables) | Extracción `bridge=yes` con nombre/vialidad + video Puente Universidad 2024 (referencia visual) |
| **Arquitectura/frente** | Fachadas y mobiliario tras el parque | UrbanLab Catastro ya cubre ambos lados en pilotos (`urbanlab_centro_poniente/oriente/mirador/nororiente`); **regla #7: nunca encimar** — el cauce/parque nuevo es obstáculo duro para cualquier huella futura |

## 6. Lo que todavía falta (pedir/descargar a mano, no inventar)

1. Planos ejecutivos y *as-built* de la Regeneración 2011 (Municipio / Secretaría de Obras Públicas del Estado): secciones del cauce, anchos de banqueta/ciclovía/parque, detalle de puentes.
2. Levantamiento topográfico del río (secciones transversales, niveles de muros/taludes): el DEM del juego (~80 m) no alcanza; sin esto, el perfil del cauce se aproxima desde OSM+ortofoto+fotos y debe declararse aproximado.
3. Inventario georreferenciado actual de árboles (especie, copa, condición) — no localizado públicamente.
4. Proyecto/obra terminada de la intervención anunciada en dic-2026 y nota OEM de reubicación de la ciclovía (abrir en navegador; HTML 403 al fetcher).
5. Descarga manual INEGI F14C65 (flujo JS) solo si se quiere contexto de cuenca; para detalle de corredor rinde más la ortofoto z18 + OSM.
6. Capas vectoriales de la Comisión de Cuenca a escala de proyecto (hoy solo mapas web interactivos).

## 7. Orden mínimo sugerido cuando se pida desarrollar

1. Re-correr el fetcher (OSM fresco) y recortar el eje del río al tramo jugable Ezequiel Montes–BQ; validar contra ortofoto z18 (ancho de márgenes, tramo `layer=-1` junto al BQ, posición respecto a ambas calzadas).
2. Una etapa = un commit = capturas: primero **cauce+márgenes** (geometría con `width` OSM, sin tocar calzadas existentes ni perímetro), verificando que ningún puente `bridge=yes` quede tapado por el cauce.
3. Después parque lineal/andadores y ciclovía como props/ribbons sobre la extracción `footway/cycleway`, con el escenario temporal decidido (§4.8) y vegetación instanciada desde dosel+OSM.
4. Nunca generar huellas UrbanLab dentro del corredor río/parque; si se expande al poniente (Tecnológico/5Feb), primero decisión explícita de perímetro + datos, en su propia etapa.

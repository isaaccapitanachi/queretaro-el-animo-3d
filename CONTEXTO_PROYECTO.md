# CONTEXTO_PROYECTO.md — Briefing de relevo para Querétaro en 3D

> Documento compacto para retomar el proyecto sin perder contexto técnico, histórico ni artístico. Para la dirección visual permanente, lee también [`ESTETICA.md`](./ESTETICA.md).

---

## 1. Identidad y URLs

- **Proyecto:** Querétaro en 3D · El Ánimo
- **Demo en producción (Vercel):** `https://queretaro-en-3d.vercel.app/`
- **Repositorio GitHub:** `https://github.com/isaaccapitanachi/queretaro-en-3d`
- **Atlas comunitario:** PR abierto hacia `CoyStan/mexico-3d` usando [`queretaro-el-animo.city.json`](./queretaro-el-animo.city.json).
- **Licencia:** MIT · **Cero datos de Google Maps / Places / Open Buildings**.

---

## 2. Arquitectura y archivos clave

| Área | Archivos | Notas clave |
| --- | --- | --- |
| Core / Render PS1 | `src/main.ts`, `src/ps1Polish.ts`, `src/ps1Textures.ts`, `index.html`, `src/style.css` | Render interno `640×360` con `NearestFilter`, HUD nítido, toggle `PS1 / HD` (`P`), Bayer 4×4, `RGB555`, *vertex wobble* (`userData.noPs1Snap` para planos largos/cables). Cámaras: `chase`, **`front`**, `hood`, **`orbit` (vuelo libre desacoplado)**. |
| Ciudad y terreno | `src/city.ts`, `src/terrain.ts` | `6,712` edificios, `74` arcos, `1,158` segmentos viales (`333` calles nombradas), `66` parques. Excluye las 4 cajas OSM duplicadas de Distrito Alameda (`b[92..95]`) preservando Hotel Mirabel (`b[47]`) y QroBus Alameda (`b[80]`). |
| Paso deprimido BQ | `src/arcosCrossing.ts`, `src/arcosCrossingBuild.ts` | `BQ_O = (1316.2241, -406.7503)`, `BQ_ROT = 0.732241`, `BQ_FLOOR_Y = -3.95 m`. El terreno DEM tiene explanada plana exacta en `[-55..55 × -145..155]` y `groundSink = -0.22 m` fuera de la costura para evitar clipping de vialidades. |
| Negocios reales | `src/denueStorefronts.ts` | `512` locales de `public/data/denue_queretaro.json` (INEGI DENUE Querétaro 22). |
| Piloto Catastro Zenea | `public/data/urbanlab_zenea.json`, `scripts/build_urbanlab_zenea.py` | Piloto punto 7: `110` predios reales de UrbanLab Qro (`Centro_Historico.dxf`, Catastro 2016) reemplazando `186` cajas `hist` genéricas en las 9 manzanas construidas alrededor de Jardín Zenea (`20.6 KB`, alineación rígida `0.5263°`). |
| Piloto Catastro Mirador | `public/data/urbanlab_mirador.json`, `scripts/build_urbanlab_mirador.py` | Zona `mirador_arcos_pilot`: `1,596` huellas por predio/construcción (polígono delineado Av. Universidad/BQ/Calz. de los Arcos/Circunvalación ∪ rectángulo inicial del mirador, sin depender de la poligonización de manzanas; extracción completa del DXF en `refs/urbanlab/cache_mirador.pkl` porque `cache_centro.pkl` perdía ~86 % de las construcciones de esta colonia) reemplazando `274` cajas genéricas OSM (`47 hist` + `227 ''` sin nombre); excluye parques, corredor del acueducto y la terraza del Mirador; conserva especiales/nombrados dinámicos (`keepOsmIndices=[834]`, la capilla queda intacta y recortada de las huellas). |
| Paradas QroBus (GTFS AMEQ) | `src/qrobusStops.ts`, `scripts/build_qrobus_stops.py` | `75` paradas reales en `public/data/qrobus_stops.json` (feed v25 en `refs/gtfs-ameq/`, no versionado): poste + letrero procedural con código y rutas. |
| Mundo vivo | `src/living.ts`, `src/streetLife.ts`, `src/glbLoader.ts` | Distrito Alameda con 3 `.glb` reales + anexo Río Arronte, tráfico IA, postes CFE/cables, *puestos* con comerciantes, *papel picado*, bancas con vecinos, niños corriendo y 9 grupos de materiales emisivos actualizados según `day` / `sunset` / `night`. |
| Vehículos | `src/truck.ts`, `src/march.ts`, `src/qrobus.ts` | *El Ánimo* (procedural), *March '13* (`march_2013.glb`), *QroBus Navideño* (`qrobus_navideno.glb`). |
| HUD / Audio | `src/minimap.ts`, `src/audio.ts`, `src/types.ts` | Minimapa 2D, Web Audio sintetizado, 10 locaciones de teletransporte. |

---

## 3. Datasets abiertos (`public/data/`) y scripts (`scripts/`)

1. `public/data/queretaro.json` (`823 KB`) — OSM ODbL (`6,712` edificios, `1,158` segmentos viales, `66` parques, `74` arcos). Origen local `{ lat: 20.593, lon: -100.385 }`, `+X` este, `-Z` norte, `+Y` arriba.
2. `public/data/denue_queretaro.json` (`43 KB`) — `scripts/build_denue.py` — `512` negocios reales INEGI DENUE (Querétaro 22).
3. `public/data/queretaro_dem.json` (`8.4 KB`) — `scripts/build_heights_dem.py` — AWS Terrain Tiles (Terrarium z14) + Open-Meteo (Copernicus DEM), malla `45×29`, `X: -1600..1920`, `Z: -1000..1120`, `anchorM = 1831.96`, `minM = -19.79`, `maxM = 39.93`.
4. `public/data/queretaro_heights.json` (`34 KB`) — `scripts/build_heights_dem.py` — `96` alturas exactas OSM + `6,616` DLR WSF3D V02 (`TanDEM-X`, `CC-BY-4.0`), `0` fallbacks (`2.5–23.0 m`, mediana `4.0 m`).
5. **Capa aérea Esri World Imagery** — `scripts/build_satellite_aerial.py` (`queretaro_aerial.jpg`, `queretaro_roof_colors.json`, `queretaro_canopy_trees.json`) con atribución explícita a Esri.

---

## 4. Blender 4.5 LTS headless (`.glb` en `public/models/`)

- **Binario local:** `/Applications/Blender.app/Contents/MacOS/Blender` (`4.5.18 LTS` en Intel Mac; Python interno incluye `numpy`, **no `PIL`** — todos los scripts dibujan texturas pixel-art puras con `numpy` + Bayer 2×2 dither y `interpolation = 'Closest'`, exportando `magFilter: 9728` en glTF).
- **Convención de exportación:** `export_yup=True`, frente `-Z`, arriba `+Y`; vehículos con ruedas hijas `Wheel_FL/FR/RL/RR` centradas en su eje y `minY = 0.000`; edificios con faldón enterrado (`-0.8` a `-2.4 m`).
- **8 `.glb` actuales (total ~`1.47 MB`):** `alameda_facade.glb` (`290.8 KB`), `estadio_olimpico.glb` (`255.2 KB`), `pendulo_dome.glb` (`189.4 KB`), `qrobus_navideno.glb` (`173.2 KB`), `gomez_morin.glb` (`171.9 KB`), `march_2013.glb` (`160.7 KB`), `qrotaxi_azul.glb` (`116.4 KB`), `taxi_amarillo.glb` (`115.6 KB`).
- **Coordenadas exactas de Distrito Alameda** (marco `(-200, 750)`, `rotC = +0.362 rad`):
  - `gomez_morin.glb`: `uv = (62, 28)` → `(-132.1, 754.2)`
  - `pendulo_dome.glb`: `uv = (-8, 96)` → `(-173.5, 842.6)`
  - `estadio_olimpico.glb`: `uv = (-110, 108)` → `(-264.6, 890.0)`
  - Anexo Gonzalo Río Arronte: `uv = (72, 148)` → `(-80.3, 862.9)`
- **Nota Blender MCP:** El addon `BlenderMCP` está registrado en Blender 4.5 local, pero los scripts de `scripts/blender/build_*.py` corren completamente headless (`--background --python ...`) sin requerir GUI ni MCP activo.

---

## 5. Hitos recientes (`git log`)

- `e90183b` — Etapa 0: `ESTETICA.md`
- `49ad8de` / `9d3e168` / `19208c7` — Etapa 1: Pipeline PS1 `NearestFilter` (`384×216` → `480×270` → `640×360`) + toggle `PS1/HD`
- `5507e12` — Etapa 2: Atmósfera *Atardecer* / *Noche* estilo *Shenmue* con luna y vapor de sodio
- `33b8c94` — Etapa 3: Texturas PS1 `64–128 px` con patina urbana
- `9ee0492` — Etapa 4: `512` negocios reales INEGI DENUE
- `8702db5` — Etapa 6: Dithering Bayer 4×4, cuantización `RGB555` y *vertex wobble* suave
- `8b22a1e` — *Calles con vida* (`src/streetLife.ts`)
- `80fbf19` — Etapa 5: Relieve DEM real + alturas OSM/DLR WSF3D
- `63c076a` — Etapa 7: Primeros 6 modelos héroe Blender `.glb`
- `daa2b74` — Etapa 7b: Refinamiento con referencias de dron (Alameda naranja/volutas, Estadio Olímpico)
- `bd9d6b6` — Rebuild real de Distrito Alameda (Gómez Morín en dona, Péndulo independiente, Estadio envolvente) + cámaras `Frente` y `Aérea` libre
- **GTFS-1 · Paradas QroBus reales (AMEQ)** — Descarga del GTFS oficial (`gtfs_v25`: 2,694 paradas / 217 rutas / 32,536 viajes) y filtro al perímetro jugable con `scripts/build_qrobus_stops.py`: **74 paradas** colocadas sobre la **banqueta** (offset desde el eje = medio ancho de asfalto renderizado `0.42·w` + 1.35 m, validado contra polígonos de edificios, con exclusiones en la Estación Alameda BRT ya modelada en `living.ts` y en el corredor del deprimido BQ), con las 3 rutas principales derivadas de `stop_times.txt`. Render procedural estilo parada real AMEQ (`src/qrobusStops.ts`): refugio negro techado (techo plano sobre 4 postes, banca corrida sólida, panel de rutas bajo el techo) + poste aparte con señal azul y pictograma de camión, orientados hacia la calle vía campo `face` del JSON. El feed **no trae geometría de recorridos** (`shapes.txt` vacío, viajes sin `shape_id`); queda pendiente derivarla (ver §6).
- *(final v1)* — Cruce BQ despejado + mejoras de túnel subterráneo (`arcosCrossingBuild.ts`), ortofoto Esri World Imagery + colores reales de azoteas + `750` árboles de dosel (`build_satellite_aerial.py`), skyline 360° (`920` bloques + `21` torres), contención vial estricta (`k !== 'D'`), plazas con vendedores/bancas/niños (`streetLife.ts`), documentación de portafolio y fix de `skyDome` aéreo.
- **UI-1 · HUD limpio estilo Drive Slovenia** — Header superior izquierdo sin tarjeta (texto plano `QUERÉTARO 3D` + pin · solo la calle actual vía `CityWorld.getStreetAt`, sin zona ni hora) y un solo botón circular de trazo blanco arriba a la derecha que abre el dropdown `#hud-menu` con vehículo, hora, cámara, PS1/HD, «Ir a», sonido y controles de teclado. El botón ¡ÁNIMO! y la franja de atajos ya no se muestran en PC (`@media (pointer:fine)`; siguen en táctil).
- **UI-2 · Minimapa circular estilo Drive Slovenia** — `CityMinimap.update` dibuja un viewport centrado en el jugador (~620 m de ancho), rotado para que el rumbo apunte hacia arriba, con flecha blanca grande fija al centro y marcador **N** recorriendo el borde del círculo. El mapa base se renderiza una sola vez a **4× la resolución de pantalla** (`1408×1408`, `BASE_SUPERSAMPLE=4`) y el viewport lo recorta ~1:1 (antes se magnificaba un raster de `352 px` y se veía pixelado). Círculo compacto (`152 px`, `140 px` en móvil) con anillo de cristal; velocidad/rumbo quedan debajo del círculo, en texto blanco con sombra.
- **UI-4 · Interfaz móvil estilo Drive Slovenia** — En pantallas ≤720 px o puntero grueso el header oculta logo/título y deja solo pin · calle actual (`getStreetAt`) · icono de momento del día (sol / sol con horizonte / luna vía clases `body.theme-day|sunset|night`, sin reloj). El minimapa (`112 px`) se ubica sobre el cluster izquierdo con 16 px de separación — ya no lo enciman los botones táctiles: fila inferior con botones cuadrados amplios (`64×64`, gas amarillo). Botón ¡ÁNIMO! eliminado de todas las plataformas (el claxon sigue en `Espacio`/`H` en PC). Atribución móvil mínima en el borde inferior («© OpenStreetMap · México 3D», `0.56rem`).
- **UI-5 · Viñeta degradada + botón compartir** — Dos capas fijas `pointer-events:none` (superior `118px` a `rgba(12,9,16,.42)→0`; inferior `190px`/`230px` móvil a `.5→0`) bajo el HUD para resaltar botones e información, estilo Drive Slovenia. Botón circular de compartir junto al menú (`#btn-share`, icono de nodos) que copia `https://queretaro-en-3d.vercel.app/` al portapapeles **al momento del clic** (copia sincrónica con `textarea`+`execCommand` dentro del gesto, segundo intento con `navigator.clipboard.writeText`) y confirma con el toast inferior «Enlace copiado». La atribución inferior quedó reducida en ambas versiones a «Datos: © OpenStreetMap · INEGI DENUE · AWS Terrain · DLR WSF3D · Esri» (móvil: solo «© OpenStreetMap»), sin el enlace «Para México 3D».
- **UI-6 · Menú en dos niveles estilo Drive Slovenia** — El dropdown pasó a drawer lateral oscuro semitransparente (`rgba(13,20,32,.9)` + blur) con marca `QUERÉTARO 3D` itálica, botón amarillo «Seguir manejando» y filas (icono · etiqueta · valor actual amarillo · ›) para Vehículo, Hora del día, Cámara, Estilo de render, Ir a, Controles y Sonido. Cada fila abre un **popup centrado** estilo Passport (`/ TÍTULO` con barra amarilla inclinada, opciones grandes seleccionables, la activa en amarillo); al elegir se vuelve al menú (en «Ir a» se teleporta y cierra todo). Tras el menú/popup, un backdrop fijo oscurece (`rgba(6,8,14,.45)`) y difumina (`blur 6px`) la escena; clic en el backdrop o `Esc` cierra (primero el popup, luego el menú).
- **URBANLAB-1 · Piloto geometría fina alrededor de Jardín Zenea** — A partir de `refs/urbanlab/Centro_Historico.dxf` (local, no versionado; convertido con ODA File Converter a DXF de `436 MB`), se refinó el registro contra la red vial real de OSM corrigiendo la rotación de convergencia UTM 14N (`+0.5263°`, `s=1.0`): el error mediano borde de manzana → calle bajó de `18.25 m` a **`3.00 m`** (`93.6%` dentro de `8 m`). Con `scripts/build_urbanlab_zenea.py` se generaron **`110` huellas reales** por predio (`public/data/urbanlab_zenea.json`, `20.6 KB`, alturas IDW de DLR WSF3D `5.8–13.2 m` y colores de azotea Esri) en las **9 manzanas construidas** del primer anillo de Jardín Zenea (excluye Jardín Zenea y Plaza Constitución, recorta alrededor de `b[38]` Museo Regional, `b[39]` Teatro de la República y `b[45]` Templo de San Francisco, y deja libres todas las calles y andadores `T/P/S/R/L/D`), reemplazando **`186` cajas `hist` genéricas**.
- **URBANLAB-2 · Piloto Catastro alrededor del Mirador de los Arcos** — Con `scripts/build_urbanlab_mirador.py` (reusa helpers del piloto Zenea, que no se tocó) se generaron **`208` huellas reales** por predio (`public/data/urbanlab_mirador.json`, `32.3 KB`, alturas IDW WSF3D `5.8–8.6 m`, colores Esri) en las cuadras densas alrededor de la terraza del Mirador (503, -5). Como ahí casi no hay cajas `hist`, la supresión es de **genéricos sin nombre** (`hist` + `t==''` sin `n`): **`109` reemplazadas** (`33 hist`), conservando dinámicamente especiales/nombrados (`b.t` fuera de `hist/''` o con nombre) vía `keepOsmIndices`; se excluyen parques, el corredor del acueducto (`buffer 7 m`) y la terraza (`buffer 14 m`), y las huellas se recortan contra vialidades `T/P/S/R/L/D`. Validación geométrica: 0 huellas inválidas, 0 cruces >25 m² con vialidades/parques/acueducto, 0 duplicados >60 m² contra OSM no suprimido. El motor (`city.ts`/`types.ts`/`main.ts`) ahora acepta múltiples pilotos UrbanLab (`urbanlabPilots[]` + `skipGenericManzanas` optativo) sin cambiar la lógica del piloto Zenea. Verificado con `npm run build` y capturas aéreas (Mirador + Zenea) con 0 errores de consola. **Ampliación al polígono delineado por el usuario** (Av. Universidad → BQ → Calz. de los Arcos → Independencia/Circunvalación → Mariano Arista, ~0.52 km²): una primera pasada con `cache_centro.pkl` solo rindió 398 huellas y parecía que Catastro no cubría el interior —falso: el DXF crudo trae **4,601 construcciones ≥4 m²** dentro del polígono y el caché previo había perdido ~86 % en esta colonia—. Con la extracción completa `refs/urbanlab/cache_mirador.pkl` (13,971 construcciones / 2,935 predios en la zona ampliada) y generación también desde construcciones sin predio cerrado asociado, la zona quedó en **`1,596` huellas** (`305.8 KB`) reemplazando **`274` genéricas** (`47 hist`), densa en todo el polígono como la realidad. Misma validación limpia (0 inválidas/cruces/duplicados/sobre parques o acueducto) y capturas aéreas con 0 errores. Los patios interiores quedan diferidos como volumen macizo (ver §6.7).
- **URBANLAB-1b · Fix de puertas hundidas y despeje de andadores** — En `src/city.ts` (`buildBuildingsMeshes`), `uv.y = 0` estaba anclado en `baseY = minCornerY - 1.8 m`, hundiendo las puertas de planta baja en todos los edificios; se separó la fachada principal (`groundY = maxCornerY + 0.08 .. topRoofY`, `v = 0..vTop`) de un faldón/zócalo de cantera enterrado (`baseY .. groundY`, `v = 0.01..0.07`). En `scripts/build_urbanlab_zenea.py` también se recortaron los andadores peatonales (`k = 'D'`: Libertad, 16 de Septiembre, Portal Bueno, Pasaje de la Llata).

---

## 6. Notas conocidas y siguientes pasos sugeridos

- **Notas:** Revisar/archivar archivos sueltos locales no versionados (p. ej. videos `.mp4` de prueba) antes de releases grandes; mantener todo `.glb < 300 KB`.
- **Candidatos para siguientes sesiones (Etapa 8+):**
  1. Modelo héroe en Blender para la camioneta amarilla de **El Ánimo** (reemplazando o enriqueciendo `src/truck.ts`).
  2. **Esquina típica queretana** (tiendita de cantera/estuco, silla Coca-Cola, teléfono público, cortina metálica).
  3. **Templo y Convento de la Cruz** + **Plaza Fundadores** en Blender.
  4. **Fuente de Neptuno** y remates del **Mirador de los Arcos** (Loma de Sangremal).
  5. Ajustes de ambiente nocturno / audio regional sutil opcional y optimización de *draw calls* si se añaden más props.
  6. **Recorridos QroBus desde GTFS sin shapes (pendiente, probable de implementar):** el feed AMEQ no trae `shapes.txt` (vacío) ni `shape_id` en viajes, así que la geometría de ruta debe derivarse de las secuencias ordenadas de `stop_times.txt` por viaje/dirección (segmentos parada→parada; en la ruta de prueba Alameda→Socavón la mediana es ~236 m, con cortes de esquina en línea recta). Dos rutas posibles a evaluar: (a) polilíneas rectas suavizadas parada a parada, rápidas pero que se salen de la vialidad en curvas; (b) ajuste (snap) de esa polilínea a la red vial OSM ya cargada en el juego, con grafo de calles — más fiel, más trabajo. Con la geometría resuelta, el tráfico QroBus (hoy con rutas genéricas en `living.ts`) puede seguir recorridos verdaderos y horarios de `stop_times` (ojo: el calendario del feed vence oct-2026; los horarios sirven de patrón, no de reloj en vivo).
  7. **Expansión UrbanLab (Centro Histórico):** el piloto en Jardín Zenea (`URBANLAB-1`) demostró una mejora visual enorme frente a las cajas `hist` de relleno. Antes de expandir a Plaza de Armas, Jardín Guerrero, Catedral y Santa Rosa, confirmar **licencia/atribución de UrbanLab Qro** (no venía especificada en la página de descarga).
   - **Patios interiores UrbanLab (PENDIENTE, retomable con un modelo más capaz):** se decidió **no** preservarlos por ahora; el piloto quedó como volumen macizo por predio (sin `holes`). Procedimiento intentado y hasta dónde se llegó (dic-2026, scripts locales no versionados en `refs/urbanlab/`):
     1. *Geometría DXF:* en `ConstruccionesCatastro2016` no hay anillos interiores (0 de 51,095 polígonos; solo 8 entidades `LINE` en toda la capa) y la unión por predio cubre **95.1 %** del predio en la caja de Zenea (68.2 % en el entorno del Mirador): el contorno de cada construcción viene **rellenado incluyendo el patio**. Componentes abiertos realmente encerrados ≥30 m²: **0**. Análisis en `refs/urbanlab/analyze_patios.py` / `analyze_lines2.py` / `one_predio.py`.
     2. *Ortofoto local del juego:* `queretaro_aerial.jpg` a z16 ≈ 3.4 m/px no alcanza para derivar patios. Se descargaron tiles Esri World Imagery **z18 (≈0.56 m/px)** para la caja del piloto (`refs/urbanlab/fetch_esri_hires.py` → `zenea_esri_z18.png` + meta JSON con la afín píxel↔juego), donde los patios sí se distinguen (oscuro/vegetación rodeado de azotea).
     3. *Detección prototipo* (`refs/urbanlab/patio_proto.py`, `patio_proto2.py`, `patio_proto3.py`): máscara por edificio (vegetación G-dominante ∨ sombra `lum < 0.58·mediana` ∨ oscuro neutro; exclusión de teja roja y azulado de paneles solares), distancia ≥1.6–3.0 m al borde, semilla verde obligatoria, compacidad y anillo circundante de azotea ≥72 %. V3 estricta: **20 patios en 19 de 110 edificios**; la mayoría correctos en las 4 cuadras revisadas (`patio_zoom_sheet.png`), pero con falsos positivos residuales (laderas sombreadas, franjas de borde) y omisiones conservadoras. Bug resuelto en el camino: componentes diagonales de píxeles se parten en `MultiPolygon` al unir squares (buffer +0.06).
     4. *Render:* `city.ts` hoy solo **abre el techo** con `holes` (las paredes se generan únicamente para el anillo exterior); faltan **paredes interiores del patio + piso** para que se lean bien desde el aire.
     - Para retomarlo se recomienda: segmentación más robusta (idealmente modelo de visión o validación manual manzana por manzana), generar `holes` en `scripts/build_urbanlab_zenea.py` desde la malla z18 cacheada en `refs/urbanlab/esri_z18_<zona>/`, paredes/piso interiores en `city.ts` solo cuando `entry.holes` exista (sin tocar el resto de la ciudad) y revalidar con capturas aéreas por zona.

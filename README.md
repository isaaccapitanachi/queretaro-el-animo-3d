# Querétaro en 3D · Videojuego

**[Abrir demo en vivo en Vercel ↗](https://queretaro-en-3d.vercel.app/)** · **[Atlas comunitario México 3D ↗](https://coystan.github.io/mexico-3d/)**

Recorrido web interactivo en 3D por **Santiago de Querétaro** —Calzada de los Arcos, paso deprimido de Blvd. Bernardo Quintana, Alameda Hidalgo, Distrito Alameda (Centro Cultural Manuel Gómez Morín, cúpula del Péndulo de Foucault y Estadio Olímpico) y Centro Histórico— a bordo de la camioneta amarilla de **Pedro González Quiroz («El Ánimo»)**, un **Nissan March 2013** o un **QroBus Navideño**.

Construido con **Three.js + TypeScript + Vite** y **Blender 4.5 LTS** bajo una dirección artística **PS1 / *soft nostalgia*** (inspirada en *Boku no Natsuyasumi* y *Shenmue*), impulsado por un **pipeline geoespacial 100% basado en datos abiertos** —sin APIs ni datos de Google Maps/Places— ejecutado completamente estático en el navegador.

![Three.js](https://img.shields.io/badge/Three.js-0.174-black?logo=threedotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6.2-646CFF?logo=vite&logoColor=white)
![Blender](https://img.shields.io/badge/Blender-4.5_LTS-EA7600?logo=blender&logoColor=white)
![OpenStreetMap](https://img.shields.io/badge/Datos-OpenStreetMap_ODbL-7EBC6F?logo=openstreetmap&logoColor=white)
![License: MIT](https://img.shields.io/badge/Licencia-MIT-f7c600)

---

## Aspectos destacados

- **Pipeline geoespacial multi-fuente real:** Topografía DEM continua (relieve real de `-15.3 m` en la depresión Centro/Alameda hasta `+10.0 m` en Loma de la Cruz), `6,712` edificios con alturas reales (OSM + radar TanDEM-X), `512` comercios reales del **INEGI DENUE**, y ortofoto aérea **Esri World Imagery** para colores reales de azoteas y sembrado de arbolado.
- **8 modelos héroe en Blender 4.5 LTS (`.glb`, `< 300 KB`, `NearestFilter`):** Arquitectura emblemática de Distrito Alameda, pórtico de la Alameda Hidalgo y vehículos reales queretanos generados por scripts reproducibles en Python headless (`numpy` + `bmesh`).
- **Estética PS1 / *soft nostalgia* con toggle `PS1 / HD`:** Render interno offscreen `640×360` con `NearestFilter`, HUD HTML/CSS nítido, cielo de 3 bandas con luna y niebla densa, *dithering* ordenado Bayer 4×4, cuantización de color de 15 bits (`RGB555`) y *vertex wobble* suave configurable en vivo.
- **Calles y plazas con vida:** Postes CFE/Telmex con cables en catenaria, *puestos callejeros* con comerciantes, papel picado, farolas ámbar de vapor de sodio, bancas con vecinos sentados, niños corriendo en plazas del Centro, tráfico IA y contención vial mediante *spatial hashing*.
- **Cámara `Frente` y vuelo libre `Aérea`:** Además de persecución y cabina, incluye vista frontal del vehículo y modo aéreo desacoplado para volar libremente por toda la ciudad mientras el vehículo permanece estacionado.

---

## Datasets y pipeline geoespacial

Todos los datos se preprocesan offline en `public/data/` para ofrecer carga instantánea en cliente sin backend. **No se utilizan APIs, tiles ni huellas de Google Maps, Google Places o Google Open Buildings.**

| Capa / Fuente | Cobertura y resolución | Script / Salida | Licencia / Atribución |
| --- | --- | --- | --- |
| **OpenStreetMap (ODbL)** | `6,712` edificios (`4,203` huellas reales + `2,509` relleno colonial), `1,158` segmentos viales (`333` calles nombradas), `66` parques/plazas y `74` arcos del Acueducto | `public/data/queretaro.json` (`823 KB`) | © OpenStreetMap contributors ([ODbL](https://www.openstreetmap.org/copyright)) |
| **INEGI DENUE (Querétaro 22)** | `512` negocios reales ajustados a fachadas en `8` giros SCIAN (rótulos retroiluminados, toldos, cortinas y escaparates PS1) | `scripts/build_denue.py` → `public/data/denue_queretaro.json` (`43 KB`) | Datos abiertos INEGI |
| **AWS Open Data Terrain Tiles (Terrarium z14) + Open-Meteo (Copernicus DEM)** | Malla regular `45×29` (`X: -1600..1920 m`, `Z: -1000..1120 m`). Cota anclada a `0.0 m` en BQ × Los Arcos (`1,831.96 m s. n. m.`), con explanada plana `[-55..55 × -145..155]` para el paso deprimido. Relieve real: `~-15.3 m` (Alameda/Centro) → `0.0 m` (BQ) → `~+10.0 m` (La Cruz) | `scripts/build_heights_dem.py` → `public/data/queretaro_dem.json` (`8.4 KB`) | Mapzen/Tilezen Terrain Tiles (AWS Open Data) · Open-Meteo (`CC-BY-4.0`) |
| **DLR WSF3D V02 (TanDEM-X) + OSM Overpass** | Alturas reales para los `6,712` edificios (`96` exactos de OSM `height`/`building:levels` + `6,616` de radar WSF3D `~86.6 m`; `0` fallbacks). Rango `2.5–23.0 m`, mediana `4.0 m` | `scripts/build_heights_dem.py` → `public/data/queretaro_heights.json` (`34 KB`) | DLR WSF3D V02 (`CC-BY-4.0`, Esch et al. 2022) · OSM (`ODbL`) |
| **Esri World Imagery** | Ortofoto aérea de baja resolución PS1 para el terreno base, muestreo de color real de azoteas por edificio y detección de copas verdes para sembrado de árboles | `scripts/build_satellite_aerial.py` → `queretaro_aerial.jpg`, `queretaro_roof_colors.json`, `queretaro_canopy_trees.json` | Esri, Maxar, Earthstar Geographics y comunidad GIS |

---

## Modelos héroe en Blender 4.5 LTS (`.glb`)

Cada modelo se genera de forma reproducible en **Blender 4.5.18 LTS headless** con texturas *pixel-art* creadas en `numpy` y exportadas con interpolación `Closest` (`magFilter: 9728` / `NEAREST` en glTF), pivotes centrados en ruedas o faldones enterrados (`-0.8 m` a `-2.4 m`) para asentamiento limpio sobre el relieve DEM.

| Archivo | Descripción | Tamaño | Triángulos | Script |
| --- | --- | ---: | ---: | --- |
| `alameda_facade.glb` | Pórtico principal de la Alameda Hidalgo (cantera crema, alas naranja terracota, volutas blancas, rejas, medallón y faroles `Mat_AlamedaLamp`) | `290.8 KB` | `3,760` | `scripts/blender/build_alameda_facade.py` |
| `estadio_olimpico.glb` | Estadio Olímpico de Querétaro completo (pista azul real, cancha, gradas envolventes, techumbre sobre Corregidora, palco y 4 torres de luz) | `255.2 KB` | `1,212` | `scripts/blender/build_estadio_olimpico.py` |
| `pendulo_dome.glb` | Cúpula independiente del Péndulo de Foucault (tambor con 12 murales, ojos de buey, mural dual azteca/sol-coral, linternilla esculpida, escultura y tótem `DISTRITO ALAMEDA`) | `189.4 KB` | `2,460` | `scripts/blender/build_pendulo_dome.py` |
| `qrobus_navideno.glb` | Autobús QroBus Urbanuss Pluss (`63006 · T12`) con gorro y barba de Santa, mangueras LED cálidas, bastones de caramelo y corona trasera | `173.2 KB` | `1,848` | `scripts/blender/build_qrobus_navideno.py` |
| `gomez_morin.glb` | Centro Cultural Manuel Gómez Morín real: pabellón cuadrado en dona de cristal, patio circular con estrella, anillo de concreto, 4 velarias de esquina y portal rosa hueco | `171.9 KB` | `2,324` | `scripts/blender/build_gomez_morin.py` |
| `march_2013.glb` | Nissan March 2013 gris claro (carrocería redondeada K13, faros, calaveras, placa queretana y 4 ruedas independientes) | `160.7 KB` | `2,532` | `scripts/blender/build_march_2013.py` |
| `qrotaxi_azul.glb` | QroTaxi moderno blanco/azul con ola amarilla y cúpula luminosa (`Mat_TaxiSign`) | `116.4 KB` | `1,880` | `scripts/blender/build_taxis.py` |
| `taxi_amarillo.glb` | Taxi clásico amarillo de Querétaro con franja ajedrezada, número económico y letrero de techo | `115.6 KB` | `1,868` | `scripts/blender/build_taxis.py` |

*(La camioneta amarilla clásica de **El Ánimo** —`src/truck.ts`— se mantiene como modelo procedural con rótulos `ÁNIMO` / `ECUÁNIMO`, placa `SU-1229-D`, bandera mexicana y Pedro saludando al tocar el claxon.)*

---

## Motor, estética PS1 y mundo vivo

- **Pipeline PS1 (`src/main.ts`, `src/ps1Textures.ts`, `src/ps1Polish.ts`):**
  - Escena WebGL renderizada en un `WebGLRenderTarget` interno de **`640×360`** sin antialiasing y reescalada con `NearestFilter`, manteniendo el HUD 100% nítido.
  - Selector instantáneo **`PS1 / HD`** (tecla `P`) más tres toggles independientes de pulido retro: **Dithering Bayer 4×4**, **Color 15-bit (`RGB555`)** y **Vertex wobble suave** (`onBeforeCompile`, con `userData.noPs1Snap` para mallas continuas de piso/cables).
  - Tres atmósferas: **Atardecer** (modo protagonista índigo-morado → rosa → durazno con luna y niebla densa), **Noche** (violeta profundo con farolas ámbar de vapor de sodio y faros) y **Día** cálido.
- **Paso deprimido BQ × Los Arcos (`src/arcosCrossing.ts`, `src/arcosCrossingBuild.ts`):** Cruce real a desnivel bajo los 74 arcos (`BQ_FLOOR_Y = -3.95 m`) con muros de contención, rampas, puente de Calzada de los Arcos y explanada peatonal sin costuras sobre el terreno DEM.
- **Calles con vida (`src/streetLife.ts`, `src/living.ts`, `src/denueStorefronts.ts`):** Postes CFE/Telmex con cables en catenaria, puestos callejeros con comerciantes, *papel picado* sobre calles peatonales, bancas con vecinos, niños corriendo en plazas del Centro Histórico, tráfico IA (QroBus, taxis, autos), aves y fachadas DENUE encendidas al anochecer.
- **Contención vial por *spatial hashing*:** Las colisiones de edificios, camellones y la clasificación de segmentos viales manejables mantienen la exploración fluida por la red vial real con 10 puntos de teletransporte seguros.

---

## Controles

| Acción | Teclado / Mouse |
| --- | --- |
| Acelerar / Reversa / Girar | `WASD` o `↑ ↓ ← →` |
| Claxon y saludo `¡ÁNIMO!` | `Espacio` o `H` (o botón **`¡ÁNIMO!`**) |
| Freno de mano | `Shift` |
| Cambiar vehículo (`El Ánimo` / `March '13` / `QroBus`) | `V` |
| Cambiar cámara (`Auto` / **`Frente`** / `Cabina` / **`Aérea`**) | `C` |
| Alternar estilo `PS1` / `HD` | `P` |
| **En cámara `Aérea` (vuelo libre por toda la ciudad)** | `WASD` volar · `Shift` turbo · `Arrastrar` rotar · `Clic der.` mover · `Q`/`E` o `Scroll` zoom (el auto queda estacionado) |
| Girar cámara (`Auto` / `Frente`) | Arrastrar mouse |
| Volver a Calzada de los Arcos | `R` |
| Controles en pantalla (mouse / táctil) | Botón de teclado en la esquina superior derecha |

---

## Arquitectura del proyecto

```text
├── ESTETICA.md                  # Brief visual permanente (dirección PS1 / soft nostalgia)
├── CONTEXTO_PROYECTO.md         # Ficha técnica y estado de relevo para futuras sesiones
├── queretaro-el-animo.city.json # Ficha validada para el atlas CoyStan/mexico-3d
├── index.html                   # HUD nítido, selector de locaciones, panel PS1 y minimapa
├── public/
│   ├── data/                    # JSON geoespaciales (OSM, DENUE, DEM, alturas WSF3D, Esri)
│   └── models/                  # 8 archivos .glb optimizados exportados desde Blender 4.5
├── scripts/
│   ├── build_denue.py           # Pipeline INEGI DENUE → denue_queretaro.json
│   ├── build_heights_dem.py     # Pipeline AWS Terrarium + Copernicus + OSM + DLR WSF3D
│   └── blender/                 # Scripts reproducibles de Blender 4.5 headless (build_*.py)
└── src/
    ├── main.ts                  # Loop 3D, física, pipeline PS1, cámaras (incl. Frente y Aérea libre)
    ├── city.ts                  # 6,712 edificios, 74 arcos, terreno, colisiones y calles OSM
    ├── terrain.ts               # Interpolación bilineal del relieve DEM
    ├── arcosCrossing.ts         # Geometría matemática del paso deprimido BQ × Los Arcos
    ├── arcosCrossingBuild.ts    # Muros, rampas, puente y explanada de Bernardo Quintana
    ├── denueStorefronts.ts      # 512 locales DENUE con rótulos, toldos y escaparates PS1
    ├── streetLife.ts            # Postes CFE, cables, puestos, comerciantes, bancas, caminantes y niños
    ├── living.ts                # Distrito Alameda (.glb), anexo Río Arronte, tráfico IA y Alameda
    ├── glbLoader.ts             # Cargador GLTF con ajuste de filtros PS1 y materiales emisivos
    ├── ps1Textures.ts           # Set procedural 64–128 px con NearestFilter y patina urbana
    ├── ps1Polish.ts             # Bayer 4×4 dithering, RGB555 y vertex wobble suave
    ├── truck.ts / march.ts / qrobus.ts # Vehículos manejables (procedural + integración .glb)
    ├── minimap.ts / audio.ts / style.css / types.ts
```

---

## Desarrollo local y scripts

Requiere **Node.js 20+** (recomendado 22+).

```bash
git clone https://github.com/isaaccapitanachi/queretaro-en-3d.git
cd queretaro-en-3d
npm install
npm run dev
```

Compilación y vista previa de producción:

```bash
npm run build   # tsc --noEmit && vite build
npm run preview
```

Regenerar datasets o modelos héroe (opcional — los artefactos ya están incluidos en `public/`):

```bash
# Datos abiertos (Python 3)
python3 scripts/build_denue.py
python3 scripts/build_heights_dem.py

# Modelos héroe en macOS (Blender 4.5 LTS headless)
/Applications/Blender.app/Contents/MacOS/Blender --background --python scripts/blender/build_qrobus_navideno.py
```

---

## Integración con México 3D y contribuciones

Este proyecto tiene Pull Request abierto hacia el atlas federado comunitario **[CoyStan/mexico-3d](https://github.com/CoyStan/mexico-3d)** con la ficha validada [`queretaro-el-animo.city.json`](./queretaro-el-animo.city.json).

Las contribuciones son bienvenidas — consulta [`CONTRIBUTING.md`](./CONTRIBUTING.md) y abre un Pull Request hacia `main`.

---

## Créditos y licencia

- **Autor:** Isaac Capitanachi ([@isaaccapitanachi](https://github.com/isaaccapitanachi))
- **Datos abiertos:** © OpenStreetMap contributors ([ODbL](https://www.openstreetmap.org/copyright)) · INEGI DENUE (Querétaro 22) · AWS Open Data Terrain Tiles (Terrarium) · Open-Meteo / Copernicus DEM (`CC-BY-4.0`) · DLR WSF3D V02 (`CC-BY-4.0`, Esch et al. 2022) · Esri World Imagery
- **Homenaje cultural:** Pedro González Quiroz («El Ánimo»), personaje querido de Santiago de Querétaro
- **Licencia:** [MIT](./LICENSE)

# ESTETICA.md — Brief visual permanente de Querétaro en 3D

> **Regla para cualquier agente o colaborador:** lee este archivo antes de editar shaders, iluminación, texturas, materiales, vegetación o modelos 3D. Cada etapa visual se ejecuta por separado (**1 etapa = 1 commit = captura de verificación**).

---

## 1. Dirección artística vigente: Realismo Estilizado HD-first → PS1 derivado

A partir de la **Etapa 8**, el proyecto invierte su pipeline de producción:

- **Antes (Etapas 0–7, legado completado):** todo nacía nativo en estética *PS1 soft nostalgia* (`64–128 px`, `NearestFilter`, héroes `< 300 KB`).
- **Ahora (Etapa 8+, vigente):** los activos y materiales nuevos se diseñan **primero en HD** (**Realismo Estilizado + *Mid-Poly* + PBR**), y el **modo PS1 se deriva dinámicamente** al alternar con la tecla `P`.
- **Convivencia controlada:** las zonas PS1 ya terminadas (**Centro Histórico**, **Alameda Hidalgo / Distrito Alameda** y **Calzada de los Arcos**) permanecen intactas como patrimonio visual del proyecto, mientras el corredor **Av. Universidad × Ezequiel Montes** funciona como **Vertical Slice (configuración 2024–2026)** para validar el nuevo estándar antes de expandirlo.

### Vertical Slice — Av. Universidad × Ezequiel Montes (2024–2026)

Tramo demostrativo sobre Av. Universidad entre **Ezequiel Montes** y el entorno de **Melchor Ocampo** (`x ≈ -1538..-1310`), documentado con las fuentes verificadas en [`AVENIDA_UNIVERSIDAD_FUENTES.md`](./AVENIDA_UNIVERSIDAD_FUENTES.md):

- **Ciclovía ribereña verde** (`cycleway:left=track`): superficie verde desgastada sobre textura normal/rugosidad de asfalto, línea central punteada y pictogramas de bicicleta.
- **Guarnición jardinera amarilla**: bordo de concreto pintado amarillo separando la ciclovía de los carriles vehiculares, con pastos ornamentales instanciados.
- **Río Querétaro hundido con muros de piedra**: cauce trapezoidal recortado en el terreno con mampostería de piedra PBR, enrocamiento en línea de agua, pretil bajo con albardón ocre/amarillo, barandal tubular de herrería negra y **agua verde oliva animada** (*normal map* en desplazamiento UV + respuesta IBL).
- **Parque lineal y puentes**: andador adoquinado (`pavers`), puentes vehiculares de **Ezequiel Montes** y **Melchor Ocampo** con faldones/arcos de mampostería y pasos peatonales, luminarias coloniales de brazo curvo, bancas de madera/herrería y bolardos ribereños.
- **Vegetación *mid-poly* estilizada**: árboles con troncos irregulares y *alpha cards* de follaje — **sabino / sauce llorón** (base encalada), **laurel / ficus** y **jacaranda** — ubicados a partir del dosel real y nodos OSM.
- **Lo que buscamos:** luz creíble, volumen legible a nivel de calle y desde el aire, materiales con rugosidad y relieve sutil, color queretano cálido y rendimiento fluido en navegador.
- **Lo que evitamos:** PBR hiperrealista frío o pesado de descarga, plástico brillante sin desgaste, follaje de cajas/icosaedros en el slice y pérdida de identidad respecto al modo PS1.

---

## 2. Principios técnicos del render (HD-first → PS1 derivado)

1. **Producción HD como fuente de verdad (`public/textures/pbr/` y `public/models/univ_*.glb`).**
   - **Mapas PBR `512–1024 px`:** en el Vertical Slice se usan mapas optimizados `512×512` en **WebP/JPEG comprimido** (`difuso` en `SRGBColorSpace`, `normal` y `roughness` en `NoColorSpace`), más `water_normal.png` y hojas RGBA con recorte alfa (`leaf_laurel.png`, `leaf_willow.png`).
   - **Filtrado HD:** `LinearFilter` en ampliación, `LinearMipmapLinearFilter` en minificación y anisotropía moderada (`anisotropy`, p. ej. `4`) para evitar borrosidad oblicua en asfalto, adoquines y muros.
   - **Sombras suaves e IBL ligero:** `PMREMGenerator` hornea `scene.environment` directamente desde el domo de cielo de cada horario (sin HDRI externo descargado), con intensidad contenida (`environmentIntensity` sutil) para enriquecer agua, piedra, asfalto y metales sin lavar las zonas PS1 legadas.
   - **Follaje y GLB *mid-poly*:** copas hechas con *alpha cards* (`alphaTest`, `DoubleSide`, `MASK` en glTF) y modelos Blender optimizados con texturas WebP/JPEG embebidas.

2. **Derivación dinámica del modo PS1 (toggle `P`).**
   - Al activar `PS1`, el switcher de texturas compatibles (`registerDualTexture` / `setDualTexturesStyle`) cambia los mapas a **`NearestFilter`**, **`generateMipmaps = false`** y **`anisotropy = 1`** *(sobre mapas PBR ya subidos con mipmaps precreados en HD, el toggle evita realocar GPU dejando `minFilter`/`magFilter = NearestFilter` y `anisotropy = 1` sin warnings WebGL)*.
   - Activa el `WebGLRenderTarget` interno **`640×360` (16:9)** escalado con `NearestFilter`, manteniendo el HUD HTML/CSS completamente nítido.
   - Aplica **dithering ordenado Bayer 4×4**, **cuantización de color `RGB555` (15 bits)** y ***vertex snapping* suave opcional** (`userData.noPs1Snap` para planos largos/cables).
   - Toda `CanvasTexture` nueva del Vertical Slice (líneas de ciclovía, pictogramas, pasos peatonales) debe registrarse en el switcher dual para responder también a `P`.

3. **Iluminación protagonista en los 3 modos (`Día` / `Atardecer` / `Noche`).**
   - **Atardecer (modo icónico):** cielo degradado índigo/morado → rosa → naranja cálido, luna, sol bajo con sombras largas, ventanas cálidas encendidas y niebla `FogExp2` lila/durazno.
   - **Noche:** cielo azul-violeta profundo, farolas ámbar tipo vapor de sodio, luminarias coloniales encendidas sobre Av. Universidad, iluminación arquitectónica cálida en Los Arcos, faros de vehículos marcados y niebla nocturna con profundidad.
   - **Día:** cálido y atmosférico, nunca blanco quemado ni plástico; refleja fielmente el IBL del cielo diurno en agua y materiales PBR.
   - Los 3 modos actualizan al unísono cielo, niebla, materiales emisivos y `scene.environment` (`PMREMGenerator`).

---

## 3. Datos abiertos y alcance de Blender

- **Geometría base:** OpenStreetMap ([`public/data/queretaro.json`](./public/data/queretaro.json)) sigue siendo el esqueleto (`6,712` edificios, `74` arcos, `1,158` segmentos viales, `333` calles nombradas).
- **Capas integradas:** INEGI DENUE (negocios reales), alturas OSM + DLR WSF3D, relieve DEM (AWS Terrain / Copernicus), ortofoto Esri World Imagery (colores de azoteas y copas), paradas QroBus GTFS AMEQ y extracción Overpass completa del corredor Av. Universidad / Río Querétaro (ver [`AVENIDA_UNIVERSIDAD_FUENTES.md`](./AVENIDA_UNIVERSIDAD_FUENTES.md)).
- **Respeto de alturas y cruce BQ:** cualquier cambio de relieve o cauce debe preservar la explanada del paso deprimido de [arcosCrossing.ts](src/arcosCrossing.ts) (`BQ_FLOOR_Y = -3.95 m`) y mantener `groundSink = -0.22 m` fuera de costuras especiales.
- **No usar datos de Google Maps / Places / Open Buildings** dentro del repo por restricciones de licencia.
- **Rol de Blender 4.5 LTS headless** *(Intel Mac, exportación `export_yup=True`, frente `-Z`, arriba `+Y`)*:
  - **Héroes PS1 legados (Etapas 0–7):** `< 300 KB` cada uno, texturas pixel-art `64–128 px` con `Closest` (`magFilter: 9728`). Se conservan sin modificar.
  - **Biblioteca *Mid-Poly* PBR del Vertical Slice (Etapa 8+):** archivos `public/models/univ_*.glb` con `minY = 0.000`, texturas WebP/JPEG optimizadas (`256–512 px`), meta liviana **`< 1.2 MB` c/u** para follaje/ensambles PBR con *alpha cards*. Nombres de material claros (`Leaf`/`Willow`/`Foliage` para *alphaTest* + `DoubleSide`; `Emissive` para luminarias).
    - `univ_tree_willow.glb` (sabino / sauce llorón con base encalada)
    - `univ_tree_laurel.glb` (laurel / ficus de copa ancha)
    - `univ_tree_jacaranda.glb` (variante floral lavanda)
    - `univ_lamp.glb` (luminaria colonial de brazo curvo con globo emisivo)
    - `univ_bench.glb` (banca de parque lineal: herrería + madera)
    - `univ_bollard.glb` (bolardo ribereño de piedra/concreto)

---

## 4. Puntos fijos de verificación visual

Toda etapa estética debe verificarse con capturas desde estos **mismos puntos** (definidos en `SPOTS` de [main.ts](src/main.ts)) con **0 errores de consola**:

| ID | Zona | Coordenadas (`x, z`) | Modo obligatorio | Qué valida |
| --- | --- | --- | --- | --- |
| `arcos` | Calzada de los Arcos · Acueducto | `974.5, -131.0` | Referencia (regresión) | Silueta de arcos, cielo, niebla, farolas, asfalto y camioneta *El Ánimo* |
| `alameda` | Alameda Hidalgo · Av. Constituyentes | `-292.1, 729.6` | Referencia (regresión) | Pórtico, rejas, jacarandas, estación QroBus y Distrito Alameda |
| `zenea` | Jardín Zenea · Centro Histórico | `-771.8, 4.9` | Referencia (regresión) | Esquina colonial, ventanas cálidas, letreros, banqueta y tráfico nocturno |
| `bq` | Puente Calzada × Blvd. Bernardo Quintana | `bqUnloc(-36, 6.6)` | Referencia (regresión) | Paso deprimido, vista aérea del horizonte, niebla y densidad de edificios |
| `universidad` | Av. Universidad × Ezequiel Montes | Corredor `x ≈ -1538..-1310` *(exacto en `SPOTS.universidad`)* | **HD y PS1** | Vertical Slice 2024–2026: río hundido con muros de piedra y agua animada, puentes (Ezequiel Montes / Melchor Ocampo), ciclovía verde, guarnición jardinera amarilla, parque lineal, árboles *mid-poly*, luminarias coloniales, IBL y cero solapes |

---

## 5. Histórico: Arco PS1 legado (Etapas 0–7 — ✅ completado)

Resumen de lo que ya quedó cerrado y sirve como línea base intacta para las zonas legadas (detalles, commits y cifras exactas en [`CONTEXTO_PROYECTO.md`](./CONTEXTO_PROYECTO.md)):

- **Referencias originales del arco legado:** *Boku no Natsuyasumi* (calle de barrio al atardecer), *Shenmue* (cruce urbano al anochecer con luna y niebla) y renders mexicanos estilo PS1 (farola de vapor de sodio, banqueta gastada, rótulos pintados).
- **Etapas completadas:**
  - **Etapa 0** — Brief permanente original (`ESTETICA.md`).
  - **Etapa 1** — Pipeline de render PS1 interno (`384×216` → `480×270` → `640×360`) + upscale `NearestFilter` + HUD nítido + toggle `PS1 / HD`.
  - **Etapa 2** — Atmósfera *Atardecer* morado-rosa-naranja y *Noche* violeta-ámbar con luna y vapor de sodio.
  - **Etapa 3** — Texturas PS1 `64–128 px` con `NearestFilter`, sin mipmaps y patina urbana.
  - **Etapa 4** — Negocios reales INEGI DENUE en fachadas (`509` locales vigentes).
  - **Etapa 5** — Relieve DEM real + alturas OSM / DLR WSF3D (respetando paso deprimido BQ).
  - **Etapa 6** — Pulido PS1: dithering Bayer 4×4, cuantización `RGB555` y *vertex snapping* suave opcional.
  - **Etapa 7** — Modelos héroe Blender `.glb` `< 300 KB` (incl. vehículos y rebuild real de Distrito Alameda).
- **Valores base de iluminación conservados en [main.ts](src/main.ts):**
  - **Día:** cielo `#2270cc` → `#d8ebf8`, niebla `FogExp2('#d8e6f2', 0.00036)`.
  - **Atardecer:** cielo `#373e72` → `#f5945c`, niebla `FogExp2('#df8e6a', 0.00056)`, `emissiveIntensity = 0.52`.
  - **Noche:** cielo `#0b132b` → `#222c4f`, niebla `FogExp2('#19213c', 0.00066)`, `emissiveIntensity = 1.15`.
  - *Nota:* el IBL dinámico vía `PMREMGenerator` (Etapa 8+) se suma sobre esta misma paleta sin sustituirla.

---

## 6. Roadmap: Arco Etapa 8+ (Realismo Estilizado HD-first)

- **Etapa 0–7 — Arco PS1 legado.** ✅ *Completado (ver sección 5 y `CONTEXTO_PROYECTO.md`).*
- **Etapa 8a — Dirección visual y reglas HD-first → PS1 derivado.** *(esta actualización de `ESTETICA.md` y `AGENTS.md`)*
- **Etapa 8b — Pipeline PBR + IBL + switcher dual `HD ↔ PS1`.** Texturas `512 px` WebP/JPEG en `public/textures/pbr/`, `src/pbrTextures.ts`, `loadPbrGlb`, `PMREMGenerator` en `src/main.ts` y acoplamiento al toggle `P`.
- **Etapa 8c — Biblioteca *Mid-Poly* en Blender (`public/models/univ_*.glb`).** Sabino/sauce llorón encalado, laurel/ficus, jacaranda, luminaria colonial, banca y bolardo optimizados con *alpha cards*.
- **Etapa 8d — Vertical Slice Av. Universidad × Ezequiel Montes (2024–2026).** `scripts/build_universidad_slice.py`, `public/data/universidad_slice.json`, `src/universidadSlice.ts`, recorte suave del cauce en `src/city.ts` y punto fijo `universidad`.
- **Etapa 8e+ — Expansión gradual.** Tras validar visual y técnicamente el Vertical Slice en `HD` y `PS1`, extender hacia el resto del corredor Av. Universidad–BQ y evaluar mejoras progresivas de materiales/héroes en otras zonas.

### Reglas de oro
1. **Un prompt = una etapa = un commit** (fácil de revertir o ajustar).
2. **Captura antes/después** en los puntos fijos de la sección 4 (**`HD` y `PS1` para `universidad`**) al cerrar cada etapa.
3. **Nunca mezclar infraestructura/física con estética** en el mismo cambio.
4. **Cero solapes (`AGENTS.md` #7):** ninguna huella nueva o prop del corredor invade vialidades, puentes ni edificios conservados.

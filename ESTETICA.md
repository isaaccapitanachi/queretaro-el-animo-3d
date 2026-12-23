# ESTETICA.md — Brief visual permanente de Querétaro en 3D

> **Regla para cualquier agente o colaborador:** lee este archivo antes de editar shaders, iluminación, texturas, materiales, vegetación o modelos 3D. Cada etapa visual se ejecuta por separado (**1 etapa = 1 commit = captura de verificación**).

---

## 1. Dirección artística objetivo

Estética **PS1-style / "soft nostalgia"** (finales de los 90: *PlayStation 1* / *Nintendo 64* / liminal urbano mexicano):

- **Referencias clave:**
  - *Boku no Natsuyasumi*: calle de barrio al atardecer, cielo naranja intenso, siluetas sencillas pero llenas de ambiente.
  - *Shenmue*: cruce urbano al anochecer, cielo morado-rosa con luna, niebla densa del color del cielo, ventanas cálidas encendidas.
  - Renders mexicanos estilo PS1: tienda de esquina de noche iluminada por farola ámbar de vapor de sodio, silla de plástico Coca-Cola, banquetas gastadas, letreros pintados a mano y muros con patina/grafiti.
- **Lo que buscamos:** 3D sencillo pero **con atmósfera, grano, píxel visible y sabor queretano real**.
- **Lo que evitamos:** colores planos y limpios de maqueta corporativa, antialiasing cristalino, luz blanca de mediodía como imagen principal y superficies sin textura.

---

## 2. Principios técnicos del render

Orden de impacto (de mayor cambio visual por menos código):

1. **Resolución interna baja en 3D (widescreen 16:9), HUD nítido.**
   - Renderizar **solo la escena WebGL** a baja resolución (p. ej. `480×270` suave, `384×216` clásico o `320×180` muy retro) en un `WebGLRenderTarget` sin antialiasing, escalado a pantalla completa con `NearestFilter`.
   - Mantener la interfaz HTML/CSS (título, minimapa, nombres de calles, botón `¡ÁNIMO!`) completamente nítida.
   - Conservar un selector **`PS1 / HD`** en el panel de controles para comparar ambos estilos al instante.

2. **Iluminación protagonista: Atardecer morado-naranja y Noche violeta-ámbar.**
   - **Atardecer (modo estrella):** cielo degradado de índigo/morado en el cenit hacia rosa y naranja cálido en el horizonte, primeras estrellas/luna, sol bajo y cálido con sombras largas, ventanas encendidas y niebla densa teñida en tono lila/durazno (`FogExp2`).
   - **Noche:** cielo azul-violeta profundo, farolas ámbar tipo vapor de sodio, iluminación arquitectónica cálida sobre Los Arcos, faros de vehículos bien marcados y niebla nocturna que dé profundidad y oculte el horizonte plano.
   - **Día:** se conserva disponible, pero con ligera calidez atmosférica y grano, nunca plástico ni quemado.

3. **Texturas pequeñas (`64–128 px`) con `NearestFilter` y sin mipmaps suaves.**
   - Hoy [city.ts](src/city.ts), [living.ts](src/living.ts) y [arcosCrossingBuild.ts](src/arcosCrossingBuild.ts) generan `CanvasTexture` con filtrado lineal y `anisotropy = 8`.
   - En la etapa de texturas: pasar a muestras de baja resolución (`64×64` a `128×128`), `magFilter = NearestFilter`, `minFilter = NearestFilter`, `generateMipmaps = false`, añadiendo ruido sutil, juntas, manchas de humedad/desgaste en base de muros (*grime*) y detalle real de fachadas (cantera rosa, mampostería volcánica, cortina metálica, teja, asfalto, banqueta, rótulos pintados).

4. **Pulido PS1 final (etapa dedicada, con toggle).**
   - Dithering ordenado (matriz Bayer 4×4) en los degradados del cielo y la niebla.
   - Cuantización suave de color (~15 bits / 5 bits por canal) opcional.
   - *Vertex snapping* en clip-space muy suave (`onBeforeCompile`) y opcional, ajustado para no marear en conducción.

---

## 3. Datos abiertos y alcance de Blender

- **Geometría base:** OpenStreetMap ([public/data/queretaro.json](public/data/queretaro.json)) sigue siendo el esqueleto (6,712 edificios, 74 arcos, 1,158 segmentos viales, 333 calles con nombre).
- **Prioridad de capas de datos adicionales:**
  1. **DENUE (INEGI):** negocios reales (nombre, giro y ubicación) para convertir fachadas genéricas en tienditas, farmacias, taquerías y talleres de Querétaro.
  2. **Overture Maps / Microsoft Building Footprints + INEGI CEM:** alturas reales y topografía (cuidado al integrar con el paso deprimido de [arcosCrossing.ts](src/arcosCrossing.ts), `BQ_FLOOR_Y = -3.95 m`).
  3. **No usar datos de Google Maps/Places** dentro del repo por restricciones de licencia.
- **Rol de Blender** *(Intel Mac → Blender 4.5 LTS)*: únicamente para **modelos héroe** exportados en glTF (`.glb` livianos `< 300 KB`), no para los 6,712 edificios procedurales. Candidatos: camioneta de *El Ánimo*, *QroBus*, *Nissan March '13*, esquina típica queretana con tienda, silla Coca-Cola y teléfono público, o remates finos de Los Arcos.

---

## 4. Puntos fijos de verificación visual

Toda etapa estética debe verificarse con capturas desde estos **mismos puntos** (definidos en [main.ts](src/main.ts)) para comparar objetivamente contra la etapa anterior:

| ID | Zona | Coordenadas (`x, z`) | Qué valida |
| --- | --- | --- | --- |
| `arcos` | Calzada de los Arcos · Acueducto | `974.5, -131.0` | Silueta de arcos, cielo, niebla, farolas, asfalto y camioneta *El Ánimo* |
| `alameda` | Alameda Hidalgo · Av. Constituyentes | `-292.1, 729.6` | Pórtico, rejas, jacarandas, estación QroBus y profundidad urbana |
| `zenea` | Jardín Zenea · Centro Histórico | `-771.8, 4.9` | Esquina colonial, ventanas cálidas, letreros, banqueta y tráfico nocturno |
| `bq` | Puente Calzada × Blvd. Bernardo Quintana | `bqUnloc(-36, 6.6)` | Paso deprimido, vista aérea del horizonte, niebla y densidad de edificios |

---

## 5. Estado actual de referencia (antes de Etapa 1)

Resumen de la base técnica en [main.ts](src/main.ts):
- Renderer: `antialias: true`, `pixelRatio = Math.min(devicePixelRatio, 2)`, `ACESFilmicToneMapping`.
- Iluminación actual:
  - **Día (default):** cielo `#2270cc` → `#d8ebf8`, niebla `FogExp2('#d8e6f2', 0.00036)`.
  - **Atardecer:** cielo `#373e72` → `#f5945c`, niebla `FogExp2('#df8e6a', 0.00056)`, `emissiveIntensity = 0.52`.
  - **Noche:** cielo `#0b132b` → `#222c4f`, niebla `FogExp2('#19213c', 0.00066)`, `emissiveIntensity = 1.15`.
- Nota pendiente de limpieza (no mezclar con etapas estéticas salvo que se pida): bloque `// TEMP-DEBUG` (`window.__q3d`) en [main.ts](src/main.ts).

---

## 6. Roadmap por etapas y reglas de trabajo

- **Etapa 0 — Brief permanente (`ESTETICA.md`).** *(este documento)*
- **Etapa 1 — Pipeline de render PS1.** Render interno a baja resolución 16:9 + upscale `NearestFilter` sin antialiasing + HUD nítido + toggle `PS1 / HD`.
- **Etapa 2 — Atmósfera.** *Atardecer* como modo estrella (morado-rosa-naranja, luna, niebla densa, sombras largas) y *Noche* violeta con farolas ámbar.
- **Etapa 3 — Texturas PS1.** Set `64–128 px` con `NearestFilter`, sin mipmaps y desgaste urbano en fachadas, cantera, asfalto, banquetas y cortinas.
- **Etapa 4 — Negocios reales con DENUE (INEGI).** Rótulos y giros reales cruzados con edificios del perímetro.
- **Etapa 5 — Alturas y relieve.** Alturas Overture/Microsoft + terreno INEGI CEM (respetando el paso deprimido de Bernardo Quintana).
- **Etapa 6 — Pulido PS1.** Dithering Bayer, cuantización de color y *vertex snapping* suave opcional.
- **Etapa 7 — Modelos héroe en Blender.** Piezas puntuales exportadas a `.glb`.

### Reglas de oro
1. **Un prompt = una etapa = un commit** (fácil de revertir o ajustar).
2. **Captura antes/después** en los puntos fijos de la sección 4 al cerrar cada etapa.
3. **Nunca mezclar infraestructura/física con estética** en el mismo cambio.

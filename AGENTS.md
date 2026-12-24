# AGENTS.md — Reglas de trabajo para agentes en Querétaro en 3D

Antes de editar cualquier archivo, lee **`ESTETICA.md`** (dirección visual PS1) y **`CONTEXTO_PROYECTO.md`** (arquitectura, datasets y estado actual).

## Reglas obligatorias
1. **Un cambio = una etapa = un commit.** Nunca mezcles estética con física, datos o limpieza en el mismo commit.
2. **Solo datos abiertos legales.** Prohibido usar imágenes, mapas o APIs de Google; usa únicamente fuentes abiertas con atribución (OSM, INEGI DENUE, AWS Terrain/Copernicus, DLR WSF3D, Esri World Imagery).
3. **Verificación antes de entregar:** ejecuta `npm run build` (`tsc --noEmit && vite build`, exit `0`) y toma capturas visuales desde los puntos fijos de `ESTETICA.md` (`arcos`, `alameda`, `zenea`, `bq`) confirmando cero errores de consola.
4. **No rompas lo que funciona:** conserva controles (`WASD`/flechas, `Espacio` claxon, `V` vehículo, `C` cámara incl. `Frente` y `Aérea` libre, `P` PS1/HD), los 3 modos de luz (`Día` / `Atardecer` / `Noche`), la pantalla de carga y el paso libre en el cruce/deprimido de Bernardo Quintana (`BQ_FLOOR_Y = -3.95 m`).
5. **Estética PS1 consistente:** usa texturas `64–128 px` con `NearestFilter` (`generateMipmaps = false`) y modelos `.glb` de Blender livianos (`< 300 KB`).
6. **Archivos que nunca se commitean:** `refs/`, `vista aerea/`, videos `*.mp4` locales ni borradores temporales.
7. **Al terminar cada etapa:** actualiza **`CONTEXTO_PROYECTO.md`**, haz commit y push a `main` (y despliega en Vercel si el usuario lo pide).

# AGENTS.md — Reglas de trabajo para agentes en Querétaro en 3D

Antes de editar cualquier archivo, lee **`ESTETICA.md`** (dirección visual **Realismo Estilizado HD-first → PS1 derivado** e histórico del arco PS1 legado) y **`CONTEXTO_PROYECTO.md`** (arquitectura, datasets y estado actual).

## Reglas obligatorias
1. **Un cambio = una etapa = un commit.** Nunca mezcles estética con física, datos o limpieza en el mismo commit.
2. **Verificación antes de entregar:** ejecuta `npm run build` (`tsc --noEmit && vite build`, exit `0`) y toma capturas visuales desde los puntos fijos de `ESTETICA.md` (`arcos`, `alameda`, `zenea`, `bq`, `universidad` — para **`universidad`**, en **ambos modos: HD y PS1**) confirmando cero errores de consola.
3. **No rompas lo que funciona:** conserva controles (`WASD`/flechas, `Espacio` claxon, `V` vehículo, `C` cámara incl. `Frente` y `Aérea` libre, `P` PS1/HD), los 3 modos de luz (`Día` / `Atardecer` / `Noche`), la pantalla de carga.
4. **Pipeline HD-first → PS1 derivado (y compatibilidad legada):**
   - **Activos nuevos (Etapa 8+ / Vertical Slice Realismo Estilizado):** autoría primero en **HD** con texturas PBR `512–1024 px` (en el slice, mapas `512 px` WebP/JPEG comprimidos en `public/textures/pbr/`: difuso/normal/rugosidad con `LinearMipmapLinearFilter` + anisotropía), IBL vía `PMREMGenerator` y modelos `.glb` *mid-poly* de Blender (`public/models/univ_*.glb`, meta liviana **`< 1.2 MB` c/u** para follaje/ensambles PBR con *alpha cards*). El modo **PS1** se deriva dinámicamente con la tecla `P` (`NearestFilter`, `generateMipmaps = false`, `anisotropy = 1`, `640×360`, Bayer 4×4, `RGB555`, *vertex snapping* opcional).
   - **Zonas y héroes PS1 legados (Centro, Alameda, Los Arcos — Etapas 0–7):** se conservan intactos con texturas `64–128 px` (`NearestFilter`, `generateMipmaps = false`) y modelos `.glb` livianos (`< 300 KB`).
5. **Archivos que nunca se commitean:** `refs/`, `vista aerea/`, videos `*.mp4` locales ni borradores temporales.
6. **Al terminar cada etapa:** actualiza **`CONTEXTO_PROYECTO.md`**, haz commit y push a `main` (y despliega en Vercel si el usuario lo pide).
7. **Nunca encimar construcciones:** ninguna huella nueva/generada (UrbanLab, scripts de datos, props) puede traslapar un edificio que permanezca —OSM conservado, especial/nombrado o ancla de negocio DENUE—. Al reemplazar cajas genéricas se suprime el genérico **completo** y las huellas nuevas se **recortan** alrededor de los conservados (`keepOsmIndices` en los pilotos UrbanLab); jamás dejar rebanadas ni fachadas cortadas. Valida solape = 0 en la auditoría posterior a generar. **Única excepción:** un héroe landmark de Blender **encargado explícitamente** sí reemplaza al genérico anterior (se elimina el genérico y se coloca el héroe en su lugar).

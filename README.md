# Querétaro 3D · El Ánimo

Recorrido interactivo en 3D por el Centro Histórico de Santiago de Querétaro, Calzada de los Arcos, Blvd. Bernardo Quintana y Av. Constituyentes a bordo de la camioneta amarilla de Pedro González Quiroz («El Ánimo»).

## Cómo correrlo en tu computadora

Requiere **Node.js 20+** (recomendado 22+).

```bash
npm install
npm run dev
```

Abre la URL que imprime Vite en tu terminal (por lo general `http://localhost:5173`).

Para compilar la versión de producción (por ejemplo, para GitHub Pages):

```bash
npm run build
npm run preview
```

## Controles

- **WASD / Flechas:** Manejar la camioneta amarilla
- **Espacio:** Freno de mano
- **H** o botón **`¡ÁNIMO!`**: Claxon + animación de saludo + globo flotante
- **C:** Cambiar cámara (`Auto`, `Cabina`, `Aérea`)
- **Arrastrar / Scroll:** Girar cámara y acercar/alejar en vista aérea
- **R:** Volver a Calzada de los Arcos

## Estructura

- `public/data/queretaro.json`: Datos geoespaciales compactos (trazo real de OpenStreetMap + relleno colonial en el Centro Histórico).
- `src/truck.ts`: Modelo procedural 3D de la camioneta amarilla de El Ánimo (`ÁNIMO`, `ECUÁNIMO`, compuerta `ANIMO`, placa `SU-1229-D`, grúa, torretas y conductor saludando).
- `src/city.ts`: Construcción de la ciudad, los 74 arcos del Acueducto, monumentos del Centro Histórico, árboles/jacarandas y colisiones.
- `src/main.ts`: Física de manejo, modos de cámara, hora del día (`Día`, `Atardecer`, `Noche`) y controles.
- `src/audio.ts`: Síntesis Web Audio del motor y claxon doble.
- `src/minimap.ts`: Minimapa 2D en tiempo real.
- `queretaro-el-animo.city.json`: Borrador de ficha lista para validar y enviar por PR a `CoyStan/mexico-3d`.

## Créditos

- Datos geoespaciales: © OpenStreetMap contributors (ODbL)
- Homenaje urbano a Pedro González Quiroz «El Ánimo»
- Preparado para el atlas comunitario [México 3D](https://coystan.github.io/mexico-3d/)

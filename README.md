# Querétaro 3D · El Ánimo

**[Abrir demo en vivo en Vercel ↗](https://queretaro-el-animo-3d.vercel.app/)**

Recorrido web interactivo en 3D por **Santiago de Querétaro** (Calzada de los Arcos, Blvd. Bernardo Quintana, Glorieta de El Tanque, Alameda Hidalgo, Centro Cultural Manuel Gómez Morín y el Centro Histórico) a bordo de la icónica camioneta amarilla de **Pedro González Quiroz («El Ánimo»)**, un **Nissan March 2013** o un autobús **QroBus**.

Construido con **Three.js + TypeScript + Vite** sobre datos abiertos reales de **OpenStreetMap**, 100% estático en el navegador y preparado para integrarse al atlas comunitario abierto **[México 3D](https://coystan.github.io/mexico-3d/)**.

![Stack](https://img.shields.io/badge/Three.js-0.174-black?logo=threedotjs)
![TypeScript](https://img.shields.io/badge/TypeScript-5.8-3178C6?logo=typescript&logoColor=white)
![Vite](https://img.shields.io/badge/Vite-6.2-646CFF?logo=vite&logoColor=white)
![OpenStreetMap](https://img.shields.io/badge/Datos-OpenStreetMap_ODbL-7EBC6F?logo=openstreetmap&logoColor=white)
![License: MIT](https://img.shields.io/badge/Licencia-MIT-f7c600)

---

## Características principales

- **Datos geoespaciales reales de Querétaro (`public/data/queretaro.json`):**
  - **6,712 edificios** (4,203 huellas reales de OpenStreetMap + 2,509 casonas coloniales de relleno en manzanas del Centro Histórico).
  - **1,158 segmentos viales** con **333 calles y avenidas nombradas** de OpenStreetMap consultadas en tiempo real con spatial hashing (incluyendo calles del Centro Histórico, andadores, avenidas y calzadas).
  - **66 parques y plazas** y **74 arcos** del Acueducto de Querétaro sobre su trazo real.
- **Tres vehículos manejables (tecla `V` o selector superior):**
  - **El Ánimo:** Pickup/grúa clásica amarilla con rótulos `ÁNIMO` / `ECUÁNIMO`, compuerta `ANIMO`, placa `SU-1229-D`, torretas ámbar, bandera mexicana y Pedro saludando al tocar el claxon.
  - **Nissan March '13 (gris claro):** Hatchback compacto modelado con carrocería lofted redondeada y placa queretana.
  - **QroBus (Urbanuss Pluss · C-21):** Autobús urbano de Querétaro con cromática oficial, letrero LED de ruta y rack frontal de bicicletas.
- **Zonas y monumentos detallados:**
  - **Acueducto y Calzada de los Arcos:** 74 arcos en mampostería oscura + cantera rosa, camellón ajardinado con colisiones reales en tramos sin cruce, negocios locales, ciclovías y semáforos queretanos.
  - **Explanada Bernardo Quintana × Los Arcos:** Paso deprimido bajo Los Arcos, plazoleta de cantera, arbolado y señalética vial.
  - **Alameda Hidalgo y Centro Cultural Manuel Gómez Morín:** Rejas perimetrales, pórtico de Zaragoza, fuentes, Monumento a Hidalgo, estación Qrobús Alameda, torres/hoteles y comercios de Constituyentes y Pasteur.
  - **Centro Histórico y Glorieta de El Tanque:** Templo de la Cruz, Mirador de los Arcos, Plaza de Armas, Jardín Zenea, Monumento a la Corregidora, Santa Rosa de Viterbo, Catedral y Mercado de la Cruz.
- **Vida urbana y atmósfera:** Tráfico IA con colisiones sólidas (Qrobús, taxis y autos), peatones en banquetas, aves, cielo procedural con nubes, iluminación dinámica (`Día`, `Atardecer`, `Noche` con Los Arcos iluminados) y audio sintetizado en Web Audio API.
- **Controles web y móviles:** Teclado (`WASD` / Flechas), cámara interactiva con mouse/scroll, panel de controles web con opción de botones en pantalla, minimapa 2D en tiempo real y selector desplegable de locaciones.

---

## Controles

| Acción | Teclado / Mouse |
| --- | --- |
| Manejar (acelerar, reversa, girar) | `WASD` o `↑ ↓ ← →` |
| Claxon + saludo `¡ÁNIMO!` | `Espacio` o `H` (o botón **`¡ÁNIMO!`**) |
| Freno de mano | `Shift` |
| Cambiar vehículo (`El Ánimo` / `March '13` / `QroBus`) | `V` |
| Cambiar cámara (`Auto` / `Cabina` / `Aérea`) | `C` |
| Girar cámara / Zoom en vista aérea | Arrastrar mouse / Scroll |
| Volver a Calzada de los Arcos | `R` |
| Botones en pantalla (mouse / táctil) | Botón de teclado en la esquina superior derecha |

---

## Arquitectura del proyecto

```text
├── index.html                  # HUD, desplegable de locaciones, panel de controles web y minimapa
├── public/data/queretaro.json  # Dataset geoespacial preprocesado de OpenStreetMap (ODbL)
├── queretaro-el-animo.city.json# Ficha validada para registro en el atlas CoyStan/mexico-3d
├── vercel.json                 # Configuración de despliegue estático en Vercel
└── src/
    ├── main.ts                 # Loop 3D, física, colisiones, cámaras, iluminación y HUD
    ├── city.ts                 # 6,712 edificios, 74 arcos, monumentos, colisiones 2D y búsqueda de calles OSM
    ├── living.ts               # Tráfico IA con colisiones OBB, peatones, negocios de Los Arcos, Alameda y Gómez Morín
    ├── truck.ts                # Modelo procedural 3D de la camioneta de El Ánimo
    ├── march.ts                # Modelo procedural 3D del Nissan March 2013
    ├── qrobus.ts               # Modelo procedural 3D del autobús QroBus
    ├── minimap.ts              # Minimapa 2D en canvas sincronizado con el perímetro construido
    ├── audio.ts                # Motor, claxon por vehículo, choques y ambiente urbano (Web Audio)
    ├── style.css               # Interfaz responsiva con paleta cantera rosa y modo nocturno
    └── types.ts                # Tipos TypeScript del mapa, vehículos y HUD
```

---

## Desarrollo local

Requiere **Node.js 20+** (recomendado 22+).

```bash
git clone https://github.com/isaaccapitanachi/queretaro-el-animo-3d.git
cd queretaro-el-animo-3d
npm install
npm run dev
```

Abre `http://localhost:5173` en tu navegador.

Para compilar y previsualizar la build de producción:

```bash
npm run build
npm run preview
```

---

## Integración con México 3D

Este proyecto está estructurado para sumarse al atlas federado abierto **[CoyStan/mexico-3d](https://github.com/CoyStan/mexico-3d)**.  
La ficha lista para Pull Request se encuentra en [`queretaro-el-animo.city.json`](./queretaro-el-animo.city.json) y cumple con `spec/city.schema.json`.

---

## Contribuciones (Pull Requests)

¡Las contribuciones de la comunidad son bienvenidas! Si deseas agregar monumentos, nuevas colonias de Querétaro, mejorar datos geoespaciales o sumar vehículos, consulta [`CONTRIBUTING.md`](./CONTRIBUTING.md) y abre un Pull Request hacia `main` para revisión y aprobación.

---

## Créditos y licencia

- **Autor:** Isaac Capitanachi ([@isaaccapitanachi](https://github.com/isaaccapitanachi))
- **Datos geoespaciales:** © OpenStreetMap contributors ([ODbL](https://www.openstreetmap.org/copyright))
- **Homenaje cultural:** Pedro González Quiroz («El Ánimo»), personaje entrañable de Santiago de Querétaro
- **Licencia:** [MIT](./LICENSE)

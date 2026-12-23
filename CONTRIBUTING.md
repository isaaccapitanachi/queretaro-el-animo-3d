# Cómo contribuir a Querétaro 3D · El Ánimo

¡Gracias por tu interés en mejorar este mapa interactivo en 3D de Santiago de Querétaro!  
El proyecto es de código abierto (licencia MIT) y está diseñado para recibir aportaciones de la comunidad mediante **Pull Requests** revisados y aprobados por el mantenedor (`@isaaccapitanachi`).

## ¿En qué puedes ayudar?

- **Más detalle arquitectónico y monumentos:** Teatro de la República, Fuente de Neptuno, Templo de Santa Clara, Cerro de las Campanas, Estadio Corregidora o fachadas icónicas del Centro Histórico (en código procedural o `.glb` livianos `< 300 KB`).
- **Expansión de colonias y vialidades:** Continuar Av. Zaragoza, Constituyentes, Universidad, Juriquilla o Bernardo Quintana manteniendo el sistema de coordenadas locales (`lat: 20.5930, lon: -100.3850`).
- **Datos abiertos y topografía:** Integrar curvas de nivel reales (INEGI CEM 3.0 / Copernicus GLO-30) o actualizar atributos de edificios y nomenclatura desde OpenStreetMap / Overture Maps.
- **Vehículos y vida urbana:** Nuevos vehículos típicos de Querétaro, señalética, mejoras de física, audio o accesibilidad.

## Flujo de trabajo para Pull Requests

1. Haz un **Fork** de este repositorio.
2. Crea una rama descriptiva desde `main`:
   ```bash
   git checkout -b feat/teatro-de-la-republica
   ```
3. Instala dependencias y levanta el entorno local:
   ```bash
   npm install
   npm run dev
   ```
4. Verifica que tu cambio compila sin errores de TypeScript ni de Vite:
   ```bash
   npm run build
   ```
5. Sube tu rama a tu fork y abre un **Pull Request** hacia `main` usando la plantilla incluida (si es un cambio visual, agrega una captura de pantalla).
6. Todo PR pasa por revisión y aprobación de `@isaaccapitanachi` antes de integrarse a `main` y desplegarse a producción en Vercel.

## Lineamientos técnicos

- Mantén el proyecto **100% estático** (sin backend ni secretos).
- Evita subir archivos pesados de referencia (videos, capturas crudas, modelos sin optimizar).
- Reutiliza materiales y geometrías instanciadas (`InstancedMesh`) para sostener 60 FPS en navegador web y móvil.
- Respeta la atribución de datos abiertos (**© OpenStreetMap contributors, ODbL**).

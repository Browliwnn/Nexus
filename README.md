# NEXUS: Núcleo — proyecto completo

Juego web de acción en Canvas 2D con controles de teclado, ratón y pantalla táctil, oleadas, jefes, mejoras, estadísticas, ajustes de rendimiento y ranking global mediante Cloudflare Workers + D1.

## Estructura

```text
nexus-nucleo/
├── public/                 # Juego y recursos que se publican
├── functions/worker.js     # API del TOP GLOBAL
├── migrations/             # Esquema SQL para D1
├── scripts/                # Comprobaciones y ayuda de despliegue
├── tests/                  # Pruebas automáticas y simulación
├── package.json
├── wrangler.toml
└── README.md
```

## Antes de desplegar: conserva tu Database ID

El archivo `wrangler.toml` contiene el binding D1 `DB`. En esta copia, el campo `database_id` lleva un marcador porque el ID pertenece a tu cuenta de Cloudflare y no se puede deducir desde el proyecto:

```toml
database_id = "PEGA_AQUI_EL_ID_DE_TU_D1"
```

Sustituye el marcador por el **Database ID real** de tu base `nexus-leaderboard`. Si ya habías puesto un ID real en tu `wrangler.toml` anterior, conserva ese valor al copiar este proyecto; no lo reemplaces por el marcador.

La base debe llamarse `nexus-leaderboard` y su esquema debe coincidir con `migrations/0001_init.sql`. Si ya ejecutaste esa migración o creaste la misma tabla con el SQL de ese archivo, no hace falta volver a crearla.

## Configuración de Cloudflare Workers Builds

- Root directory: `/`
- Build command: `npm run build`
- Deploy command: `npx wrangler deploy`
- Production branch: `main`

El Worker se llama `nexus`; si tu Worker real tiene otro nombre, mantén el nombre que ya tengas en Cloudflare en la línea `name` de `wrangler.toml`.

## Comandos locales

Requiere Node.js 20 o superior.

```bash
npm install
npm run build
npm run check
npm run balance
npm run dev
```

Para desplegar manualmente:

```bash
npx wrangler deploy
```

## Funciones incluidas

- Juego actualizado para escritorio y móvil.
- Reajuste del canvas y del viewport al girar el móvil o cambiar de pestaña.
- Controles táctiles con protección frente a toques secundarios y cancelaciones.
- Simulación con paso fijo para reducir saltos de tiempo.
- Perfiles de calidad, ajustes de FPS (incluido modo sin límite interno), sensibilidad, volumen, sacudida y contador de rendimiento.
- Pulso, Guardia y jefes cada cinco oleadas.
- TOP 10 global y envío de récords a través de `/api/leaderboard`.
- Récords locales y funcionamiento del juego aunque D1 no esté conectado.

## Límites importantes

El modo “Ilimitado” quita el límite interno del juego, pero un navegador no permite desactivar VSync ni superar el refresco real de la pantalla. Las puntuaciones se validan en el servidor con comprobaciones básicas; al ser un juego que se ejecuta en el navegador, esto no equivale a un sistema anti-trampas invulnerable.

# NEXUS: Núcleo

Juego web de acción en Canvas 2D: gira un escudo orbital, bloquea las amenazas, devuelve los disparos de los tiradores y aguanta oleadas cada vez más duras. Funciona en escritorio y móvil.

- Sin dependencias en el navegador ni base de datos.
- Récord y mejores partidas guardados en `localStorage`.
- Despliegue como Cloudflare Worker con assets estáticos.

## Subir a GitHub

Descomprime este ZIP y sube **todo su contenido** a la raíz del repositorio. Deben quedar `package.json`, `wrangler.toml` y la carpeta `public/` al mismo nivel. No subas una carpeta contenedora adicional.

## Cloudflare Workers Builds

En el Worker `nexus`, abre **Settings → Builds** y configura:

| Campo | Valor |
|---|---|
| Root directory | `/` |
| Build command | `npm run build` |
| Deploy command | `npx wrangler deploy` |
| Production branch | `main` |

El build comprueba la estructura y, si `public/` quedó dentro de una carpeta adicional del repositorio, intenta localizarla y copiarla a la raíz antes del despliegue. Si no encuentra los archivos del juego, se detiene con un mensaje claro.

El nombre del Worker en `wrangler.toml` está configurado como `nexus`. Si tu Worker tiene otro nombre, esa línea debe coincidir exactamente con el nombre que aparece en Cloudflare.

## Dominio propio

En Cloudflare: **Workers → nexus → Settings → Domains & Routes → Add → Custom Domain**.

## Desarrollo local

```bash
npm install
npm run build
npm run dev
```

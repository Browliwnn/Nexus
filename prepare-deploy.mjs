// Prepara los assets para Cloudflare Workers Builds.
// Si el repositorio tiene el proyecto dentro de una carpeta adicional,
// localiza public/ y la copia a la raíz desde la que se ejecuta Wrangler.
import { cpSync, existsSync, readdirSync, rmSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const target = join(root, 'public');
const required = ['index.html', 'main.js', 'engine.js', 'style.css'];
const isComplete = (dir) => required.every((file) => existsSync(join(dir, file)));

if (isComplete(target)) {
  console.log('NEXUS: carpeta public/ encontrada en la raíz.');
  process.exit(0);
}

const ignored = new Set(['.git', 'node_modules', '.wrangler', '.cache', 'dist', 'build']);
const candidates = [];
function walk(dir) {
  let entries;
  try { entries = readdirSync(dir, { withFileTypes: true }); }
  catch { return; }
  for (const entry of entries) {
    if (!entry.isDirectory() || ignored.has(entry.name)) continue;
    const full = join(dir, entry.name);
    if (entry.name.toLowerCase() === 'public' && isComplete(full)) candidates.push(full);
    else walk(full);
  }
}
walk(root);

const nested = candidates
  .filter((dir) => resolve(dir) !== resolve(target))
  .sort((a, b) => relative(root, a).length - relative(root, b).length);

if (nested.length === 0) {
  console.error('NEXUS: no encuentro public/index.html, public/main.js, public/engine.js y public/style.css.');
  console.error('Sube la carpeta public completa al repositorio y configura Root directory como /.');
  process.exit(1);
}

const source = nested[0];
if (existsSync(target)) rmSync(target, { recursive: true, force: true });
cpSync(source, target, { recursive: true });
console.log(`NEXUS: assets preparados desde ${relative(root, source)} → public/`);

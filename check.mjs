// Comprobaciones previas al deploy. Falla con un mensaje claro si algo está mal.
import { access, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const fail = (m) => errors.push(m);
const exists = async (p) => { try { await access(resolve(root, p)); return true; } catch { return false; } };

// 1) Estructura: la raíz debe contener wrangler.toml y public/
for (const f of ['wrangler.toml', 'package.json', 'public/index.html', 'public/main.js', 'public/engine.js', 'public/style.css', 'public/404.html', 'public/_headers']) {
  if (!(await exists(f))) fail(`Falta ${f}. La carpeta raíz del repo/Root directory debe ser la que contiene wrangler.toml.`);
}
if (errors.length) done();

// 2) wrangler.toml
const toml = await readFile(resolve(root, 'wrangler.toml'), 'utf8');
if (!/^name\s*=\s*"[a-z0-9-]+"/m.test(toml)) fail('wrangler.toml: falta `name` válido (minúsculas, números y guiones).');
if (!/^directory\s*=\s*"\.\/public"/m.test(toml)) fail('wrangler.toml: [assets] directory debe ser "./public".');
if (/^\s*database_id\s*=/m.test(toml) || /^\s*\[\[d1_databases\]\]/m.test(toml)) fail('wrangler.toml: este proyecto no usa D1; elimina el bloque d1_databases.');
if (/00000000-0000-0000-0000-000000000000/.test(toml)) fail('wrangler.toml: contiene un UUID de ejemplo.');
if (/^main\s*=/m.test(toml)) fail('wrangler.toml: `main` no debe existir (despliegue solo de assets); apuntaría a un archivo inexistente.');

// 3) HTML: recursos locales existentes y sin código inline (la CSP los bloquearía)
const html = await readFile(resolve(root, 'public/index.html'), 'utf8');
if (/<script(?![^>]*\ssrc=)[^>]*>/i.test(html)) fail('index.html: hay un <script> inline; la CSP lo bloquea.');
if (/<style[\s>]/i.test(html) || /\sstyle\s*=/i.test(html)) fail('index.html: hay estilos inline; la CSP los bloquea.');
if (/\son[a-z]+\s*=/i.test(html)) fail('index.html: hay manejadores on*= inline; la CSP los bloquea.');
for (const m of html.matchAll(/(?:src|href)="(\/[^"#?]*)"/g)) {
  const p = m[1] === '/' ? 'public/index.html' : 'public' + m[1];
  if (!(await exists(p))) fail(`index.html referencia ${m[1]} pero no existe ${p}.`);
}

// 4) Sintaxis JS
for (const f of ['public/engine.js', 'public/main.js', 'public/sw.js', 'tests/bot.mjs']) {
  try { execFileSync(process.execPath, ['--check', resolve(root, f)], { stdio: 'pipe' }); }
  catch (e) { fail(`Error de sintaxis en ${f}:\n${e.stderr?.toString() ?? e.message}`); }
}

// 5) _headers: líneas razonables (Cloudflare limita a 2000 caracteres por línea)
const headers = await readFile(resolve(root, 'public/_headers'), 'utf8');
if (headers.split('\n').some((l) => l.length > 2000)) fail('_headers: hay una línea de más de 2000 caracteres.');

done();

function done() {
  if (errors.length) {
    console.error('\nNEXUS: comprobaciones fallidas:\n' + errors.map((e) => ' - ' + e).join('\n') + '\n');
    process.exit(1);
  }
  console.log('NEXUS: estructura y configuración correctas.');
}

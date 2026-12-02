// Comprobaciones previas al despliegue de NEXUS (Worker + assets + D1).
import { access, readFile } from 'node:fs/promises';
import { execFileSync } from 'node:child_process';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const errors = [];
const warnings = [];
const fail = (message) => errors.push(message);
const warn = (message) => warnings.push(message);
const exists = async (path) => { try { await access(resolve(root, path)); return true; } catch { return false; } };

for (const file of [
  'wrangler.toml', 'package.json', 'functions/worker.js', 'migrations/0001_init.sql',
  'public/index.html', 'public/main.js', 'public/engine.js', 'public/style.css',
  'public/sw.js', 'public/404.html', 'public/_headers', 'tests/bot.mjs', 'tests/engine.test.js'
]) {
  if (!(await exists(file))) fail(`Falta ${file}. Comprueba que has copiado la actualización en la raíz correcta del repositorio.`);
}
if (errors.length) done();

const toml = await readFile(resolve(root, 'wrangler.toml'), 'utf8');
if (!/^name\s*=\s*"[a-z0-9-]+"/m.test(toml)) fail('wrangler.toml: falta un nombre válido para el Worker.');
if (!/^main\s*=\s*"functions\/worker\.js"/m.test(toml)) fail('wrangler.toml: main debe apuntar a functions/worker.js.');
if (!/^directory\s*=\s*"\.\/public"/m.test(toml)) fail('wrangler.toml: [assets] directory debe ser "./public".');
if (!/^binding\s*=\s*"ASSETS"/m.test(toml)) fail('wrangler.toml: la sección [assets] necesita binding = "ASSETS".');
if (!/run_worker_first\s*=\s*\[\s*"\/api\/\*"\s*\]/m.test(toml)) fail('wrangler.toml: las rutas /api/* deben pasar primero por el Worker.');
if (!/^\[\[d1_databases\]\]/m.test(toml) || !/^binding\s*=\s*"DB"/m.test(toml)) fail('wrangler.toml: falta el binding D1 llamado DB.');
if (/database_id\s*=\s*"PEGA_AQUI_EL_ID_DE_TU_D1"/m.test(toml)) warn('Pendiente: crea la D1 nexus-leaderboard y sustituye PEGA_AQUI_EL_ID_DE_TU_D1 en wrangler.toml antes de desplegar.');

const html = await readFile(resolve(root, 'public/index.html'), 'utf8');
if (/<script(?![^>]*\ssrc=)[^>]*>/i.test(html)) fail('index.html: hay un <script> inline; la CSP lo bloquearía.');
if (/<style[\s>]/i.test(html) || /\sstyle\s*=/i.test(html)) fail('index.html: hay estilos inline; la CSP lo bloquearía.');
if (/\son[a-z]+\s*=/i.test(html)) fail('index.html: hay manejadores on*= inline; la CSP lo bloquearía.');
for (const match of html.matchAll(/(?:src|href)="(\/[^"]+)"/g)) {
  const assetPath = match[1] === '/' ? 'public/index.html' : 'public' + match[1].split(/[?#]/)[0];
  if (!(await exists(assetPath))) fail(`index.html referencia ${match[1]} pero no existe ${assetPath}.`);
}

for (const file of ['public/engine.js', 'public/main.js', 'public/sw.js', 'functions/worker.js', 'tests/bot.mjs', 'tests/worker.test.js']) {
  if (!(await exists(file))) continue;
  try { execFileSync(process.execPath, ['--check', resolve(root, file)], { stdio: 'pipe' }); }
  catch (error) { fail(`Error de sintaxis en ${file}:\n${error.stderr?.toString() ?? error.message}`); }
}

const sql = await readFile(resolve(root, 'migrations/0001_init.sql'), 'utf8');
if (!/CREATE TABLE IF NOT EXISTS leaderboard/i.test(sql)) fail('La migración D1 no crea la tabla leaderboard.');
const headers = await readFile(resolve(root, 'public/_headers'), 'utf8');
if (headers.split('\n').some((line) => line.length > 2000)) fail('_headers: hay una línea de más de 2000 caracteres.');

done();

function done() {
  if (errors.length) {
    console.error('\nNEXUS: comprobaciones fallidas:\n' + errors.map((error) => ' - ' + error).join('\n') + '\n');
    process.exit(1);
  }
  console.log('NEXUS: estructura, Worker, API y migración correctos.');
  for (const warning of warnings) console.warn('AVISO: ' + warning);
}

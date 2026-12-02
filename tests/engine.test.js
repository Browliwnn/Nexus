import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, applyUpgrade, triggerPulse, triggerGuard, shieldHits, wrapAngle, CFG } from '../public/engine.js';
import { playBot } from './bot.mjs';

test('wrapAngle normaliza a (-π, π]', () => {
  assert.ok(Math.abs(wrapAngle(3 * Math.PI) - Math.PI) < 1e-9 || Math.abs(wrapAngle(3 * Math.PI) + Math.PI) < 1e-9);
  assert.ok(Math.abs(wrapAngle(0.5)) - 0.5 < 1e-9);
});

test('el escudo bloquea en su arco y no fuera de él', () => {
  const g = createGame(1);
  g.shield.ang = 0;
  assert.equal(shieldHits(g, 0, CFG.SHIELD_R, 10), true);
  assert.equal(shieldHits(g, Math.PI, CFG.SHIELD_R, 10), false);
  assert.equal(shieldHits(g, 0, CFG.SHIELD_R + 100, 10), false);
});

test('sin escudo orientado el núcleo pierde integridad y la partida termina', () => {
  const g = createGame(2);
  g.shield.rot = 0; // escudo inmóvil: no puede defender todo
  for (let i = 0; i < 60 * 240 && !g.over; i++) step(g, 1 / 60, { target: null });
  assert.equal(g.over, true);
  assert.equal(g.hp, 0);
});

test('el pulso solo se activa con carga completa', () => {
  const g = createGame(3);
  assert.equal(triggerPulse(g), false);
  g.charge = CFG.PULSE_MAX;
  assert.equal(triggerPulse(g), true);
  assert.equal(g.charge, 0);
});

test('mejoras: solo se aplican las ofrecidas', () => {
  const g = createGame(4);
  assert.equal(applyUpgrade(g, 'wide'), false);
  g.choices = ['wide', 'servo', 'repair'];
  const hw = g.shield.hw;
  assert.equal(applyUpgrade(g, 'wide'), true);
  assert.ok(g.shield.hw > hw);
  assert.equal(g.choices, null);
});

test('simulación determinista por semilla', () => {
  const a = playBot({ seed: 99, maxSeconds: 60 });
  const b = playBot({ seed: 99, maxSeconds: 60 });
  assert.equal(a.score, b.score);
  assert.equal(a.kills, b.kills);
});

test('equilibrio: un jugador torpe pierde, uno competente avanza', () => {
  const torpe = playBot({ seed: 5, think: 0.4, noise: 0.35 });
  const medio = playBot({ seed: 5, think: 0.2, noise: 0.18, maxSeconds: 120 });
  assert.equal(torpe.over, true);
  assert.ok(medio.wave >= 5, 'el bot competente debería superar 5 oleadas');
});


test('A/D giran a velocidad controlada y se detienen al soltar', () => {
  const g = createGame(12);
  const before = g.shield.ang;
  step(g, 0.1, { rotateDirection: 1, target: null });
  const after = g.shield.ang;
  assert.ok(Math.abs(wrapAngle(after - before)) > 0.1);
  assert.ok(Math.abs(wrapAngle(after - before)) < 0.25, 'el giro no debe dar vueltas completas por frame');
  step(g, 0.1, { rotateDirection: 0, target: null });
  assert.ok(Math.abs(wrapAngle(g.shield.ang - after)) < 1e-9, 'al soltar la tecla el escudo debe detenerse');
});

test('la guardia amplía el escudo y respeta su enfriamiento', () => {
  const g = createGame(13);
  g.shield.ang = 0;
  const angleOutsideBase = g.shield.hw + 0.22;
  assert.equal(shieldHits(g, angleOutsideBase, CFG.SHIELD_R, 0), false);
  assert.equal(triggerGuard(g), true);
  assert.equal(shieldHits(g, angleOutsideBase, CFG.SHIELD_R, 0), true);
  assert.equal(triggerGuard(g), false);
  for (let i = 0; i < Math.ceil((CFG.GUARD_COOLDOWN + 0.1) / 0.05); i++) step(g, 0.05, { target: null });
  assert.equal(g.guardTime, 0);
  assert.equal(g.guardCooldown, 0);
  assert.equal(triggerGuard(g), true);
});


test('aparece un jefe especial cada cinco oleadas con barra de vida propia', () => {
  const g = createGame(14);
  g.wave = 4;
  g.waveT = CFG.WAVE_TIME - 0.01;
  g.hp = 999;
  g.maxHp = 999;
  step(g, 0.05, { target: null });
  const boss = g.enemies.find((enemy) => enemy.type === 'boss');
  assert.ok(boss, 'debe aparecer un jefe al empezar la oleada 5');
  assert.equal(boss.hp, boss.maxHp);
  assert.ok(g.events.some((event) => event.t === 'boss'));
});


test('la sensibilidad configurable modifica el giro sin cambiar el límite de velocidad', () => {
  const slow = createGame(21);
  const fast = createGame(21);
  const start = slow.shield.ang;
  step(slow, 0.05, { rotateDirection: 1, rotateSpeed: 0.75, target: null });
  step(fast, 0.05, { rotateDirection: 1, rotateSpeed: 1.5, target: null });
  const slowDelta = Math.abs(wrapAngle(slow.shield.ang - start));
  const fastDelta = Math.abs(wrapAngle(fast.shield.ang - start));
  assert.ok(fastDelta > slowDelta * 1.9);
  assert.ok(fastDelta < 0.3, 'el giro rápido sigue limitado por frame');
});


test('la rotación por teclado sigue la dirección activa y se detiene al soltar', () => {
  const g = createGame(31);
  const before = g.shield.ang;
  step(g, 1 / 60, { rotateDirection: -1, target: null });
  const after = g.shield.ang;
  assert.ok(wrapAngle(after - before) < 0, 'A/flecha izquierda debe girar en sentido negativo');
  step(g, 1 / 60, { rotateDirection: 0, target: null });
  assert.ok(Math.abs(wrapAngle(g.shield.ang - after)) < 1e-9, 'al soltar la tecla no debe continuar el giro');
});

// Pruebas de contrato de la capa web: el navegador real se encarga de los eventos,
// pero estos checks evitan perder las protecciones de móvil en futuras ediciones.
import { readFile } from 'node:fs/promises';
const webRoot = new URL('../public/', import.meta.url);
const [mainSource, htmlSource, styleSource, swSource] = await Promise.all([
  readFile(new URL('main.js', webRoot), 'utf8'),
  readFile(new URL('index.html', webRoot), 'utf8'),
  readFile(new URL('style.css', webRoot), 'utf8'),
  readFile(new URL('sw.js', webRoot), 'utf8')
]);

test('la vista se recalcula con el viewport real y los cambios de orientación', () => {
  assert.match(mainSource, /canvas\.getBoundingClientRect\(\)/);
  assert.match(mainSource, /visualViewport\?\.addEventListener\('resize'/);
  assert.match(mainSource, /orientationchange/);
  assert.match(mainSource, /screen\?\.orientation/);
  assert.match(mainSource, /pause\('Has girado el móvil/);
});

test('los controles táctiles descartan toques secundarios y limpian punteros cancelados', () => {
  assert.match(mainSource, /e\.isPrimary === false/);
  assert.match(mainSource, /e\.pointerId !== activeAimPointerId/);
  assert.match(mainSource, /pointercancel/);
  assert.match(mainSource, /lostpointercapture/);
  assert.match(mainSource, /clearGameplayInput\(\)/);
});

test('la simulación usa pasos fijos y descarta grandes saltos de tiempo', () => {
  assert.match(mainSource, /const FIXED_STEP = 1 \/ 60/);
  assert.match(mainSource, /Math\.min\(elapsed, 0\.12\)/);
  assert.match(mainSource, /simulationAccumulator/);
});

test('la interfaz móvil respeta viewport dinámico, zonas seguras y modo apaisado', () => {
  assert.match(htmlSource, /viewport-fit=cover/);
  assert.match(htmlSource, /id="pauseReason"/);
  assert.match(styleSource, /100dvh/);
  assert.match(styleSource, /safe-area-inset-left/);
  assert.match(styleSource, /orientation: landscape/);
  assert.match(styleSource, /touch-action: none/);
  assert.match(swSource, /nexus-nucleo-v5/);
});

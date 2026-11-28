import test from 'node:test';
import assert from 'node:assert/strict';
import { createGame, step, applyUpgrade, triggerPulse, shieldHits, wrapAngle, CFG } from '../public/engine.js';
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

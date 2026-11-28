import { createGame, step, applyUpgrade, enemyPos, TYPES, CFG } from '../public/engine.js';

// Bot con reflejos limitados: elige la amenaza más inminente cada `think` segundos.
export function playBot({ seed, think = 0.14, maxSeconds = 600, noise = 0.12 }) {
  const g = createGame(seed);
  let target = g.shield.ang;
  let timer = 0;
  const dt = 1 / 60;
  while (!g.over && g.t < maxSeconds) {
    if (g.choices) applyUpgrade(g, g.choices[Math.floor(g.rng() * g.choices.length)]);
    timer -= dt;
    if (timer <= 0) {
      timer = think;
      let best = null, bt = Infinity;
      for (const e of g.enemies) {
        if (e.d < CFG.SHIELD_R - 4) continue;
        if (e.type === 'shooter' && e.hover) continue;
        const spd = TYPES[e.type].spd || 60;
        const t = (e.d - CFG.SHIELD_R) / spd;
        if (t < bt) { bt = t; best = e.a + (e.type === 'orbiter' ? e.dir * 0.25 : 0); }
      }
      for (const b of g.bullets) {
        if (b.friendly) continue;
        const d = Math.hypot(b.x, b.y);
        const t = (d - CFG.SHIELD_R) / Math.hypot(b.vx, b.vy);
        if (t < bt) { bt = t; best = Math.atan2(b.y, b.x); }
      }
      if (best !== null) target = best + (g.rng() - 0.5) * 2 * noise;
    }
    const near = g.enemies.filter((e) => e.d < 260).length;
    step(g, dt, { target, pulse: g.charge >= CFG.PULSE_MAX && near >= 4 });
    g.events.length = 0;
  }
  return g;
}

if (process.argv[1] && process.argv[1].endsWith('bot.mjs')) {
  const rows = [];
  for (const [label, opts] of [['experto', { think: 0.08, noise: 0.05 }], ['medio', { think: 0.2, noise: 0.18 }], ['torpe', { think: 0.4, noise: 0.35 }]]) {
    const waves = [], secs = [], scores = [];
    for (let s = 1; s <= 12; s++) {
      const g = playBot({ seed: s * 7919, ...opts });
      waves.push(g.wave); secs.push(Math.round(g.t)); scores.push(g.score);
    }
    const avg = (a) => Math.round(a.reduce((x, y) => x + y, 0) / a.length);
    rows.push(`${label.padEnd(8)} oleada media ${avg(waves)} (min ${Math.min(...waves)}, max ${Math.max(...waves)}) | ${avg(secs)} s | puntos ${avg(scores)}`);
  }
  console.log(rows.join('\n'));
}

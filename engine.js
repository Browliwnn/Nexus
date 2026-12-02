// NEXUS: NÚCLEO — motor de juego (lógica pura, sin DOM ni canvas).
// Se puede importar desde el navegador y desde Node (tests/bot de equilibrio).

export const CFG = Object.freeze({
  ARENA: 500,        // radio del anillo de aparición de enemigos
  CORE_R: 26,
  SHIELD_R: 80,
  SHIELD_T: 7,       // semigrosor de la banda del escudo
  WAVE_TIME: 18,
  PULSE_MAX: 100,
  PULSE_RANGE: 340,
  PULSE_SPEED: 720,
  BOMB_RADIUS: 118,
  INVULN: 0.7,
  GUARD_DURATION: 2.4,
  GUARD_COOLDOWN: 13,
  GUARD_EXTRA_ARC: 0.34
});

export const TYPES = Object.freeze({
  drone:   { hp: 1, r: 11, spd: 68,  pts: 10, dmg: 1, unlock: 1, weight: 10 },
  dart:    { hp: 1, r: 8,  spd: 150, pts: 15, dmg: 1, unlock: 2, weight: 6 },
  weaver:  { hp: 1, r: 11, spd: 80,  pts: 20, dmg: 1, unlock: 3, weight: 6 },
  orbiter: { hp: 1, r: 11, spd: 72,  pts: 25, dmg: 1, unlock: 4, weight: 5 },
  tank:    { hp: 3, r: 21, spd: 42,  pts: 40, dmg: 2, unlock: 5, weight: 3 },
  bomb:    { hp: 1, r: 13, spd: 58,  pts: 30, dmg: 2, unlock: 6, weight: 3 },
  shooter: { hp: 1, r: 14, spd: 62,  pts: 50, dmg: 1, unlock: 7, weight: 2 },
  boss:    { hp: 10, r: 31, spd: 27, pts: 350, dmg: 3, unlock: 5, weight: 0 }
});

export const UPGRADES = Object.freeze({
  wide:   { name: 'Escudo ancho',     desc: 'El arco del escudo cubre más ángulo.', max: 3 },
  servo:  { name: 'Servos rápidos',   desc: 'El escudo gira más deprisa.', max: 2 },
  repair: { name: 'Reparación',       desc: 'Recupera 2 de integridad y +1 máxima.', max: 3 },
  cap:    { name: 'Condensador',      desc: 'El pulso se carga un 50 % más rápido.', max: 3 },
  slow:   { name: 'Campo de lentitud', desc: 'Los enemigos van un 12 % más lentos.', max: 3 },
  twin:   { name: 'Escudo gemelo',    desc: 'Un segundo arco protege el lado opuesto.', max: 1 },
  nova:   { name: 'Nova de impacto',  desc: 'Cada bloqueo emite una onda que daña cerca.', max: 2 }
});

const TAU = Math.PI * 2;

export function wrapAngle(a) {
  a %= TAU;
  if (a > Math.PI) a -= TAU;
  if (a < -Math.PI) a += TAU;
  return a;
}

export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function createGame(seed = (Math.random() * 4294967296) >>> 0) {
  return {
    seed,
    rng: mulberry32(seed),
    t: 0,
    over: false,
    wave: 1,
    waveT: 0,
    score: 0,
    kills: 0,
    combo: 0,
    maxCombo: 0,
    hp: 5,
    maxHp: 5,
    inv: 0,
    shield: { ang: -Math.PI / 2, hw: 0.55, rot: 8, twin: false },
    guardTime: 0,
    guardCooldown: 0,
    blocks: 0,
    reflections: 0,
    damageTaken: 0,
    up: { wide: 0, servo: 0, repair: 0, cap: 0, slow: 0, twin: 0, nova: 0 },
    charge: 0,
    pulse: null,
    enemies: [],
    bullets: [],
    spawnT: 1.4,
    nextId: 1,
    choices: null,
    events: []
  };
}

export function comboMult(g) {
  return 1 + Math.min(4, Math.floor(g.combo / 8) * 0.5);
}

function speedMul(g) {
  const waveMul = Math.min(3.2, 1 + 0.06 * (g.wave - 1));
  return waveMul * (1 - 0.12 * g.up.slow);
}

function emit(g, t, data) {
  if (g.events.length < 200) g.events.push({ t, ...data });
}

export function enemyPos(e) {
  return { x: Math.cos(e.a) * e.d, y: Math.sin(e.a) * e.d };
}

// ¿Toca la banda del escudo una entidad en polar (a, d) con radio r?
export function shieldHits(g, a, d, r) {
  const inner = CFG.SHIELD_R - CFG.SHIELD_T;
  const outer = CFG.SHIELD_R + CFG.SHIELD_T;
  if (d - r > outer || d + r < inner) return false;
  const extra = Math.atan2(r, Math.max(d, 1));
  const s = g.shield;
  const guardArc = g.guardTime > 0 ? CFG.GUARD_EXTRA_ARC : 0;
  if (Math.abs(wrapAngle(a - s.ang)) <= s.hw + guardArc + extra) return true;
  if (s.twin && Math.abs(wrapAngle(a - (s.ang + Math.PI))) <= s.hw * 0.75 + guardArc * 0.65 + extra) return true;
  return false;
}

function addCharge(g, n) {
  g.charge = Math.min(CFG.PULSE_MAX, g.charge + n * (1 + 0.5 * g.up.cap));
}

function scoreKill(g, e, src) {
  const pts = Math.round(TYPES[e.type].pts * comboMult(g));
  g.score += pts;
  g.kills++;
  g.combo++;
  if (g.combo > g.maxCombo) g.maxCombo = g.combo;
  if (src === 'shield') addCharge(g, 5);
  else if (src === 'reflect') addCharge(g, 3);
  const p = enemyPos(e);
  emit(g, 'kill', { x: p.x, y: p.y, type: e.type, pts, src });
}

function damageEnemy(g, e, dmg, src) {
  if (e.dead) return;
  e.hp -= dmg;
  const p = enemyPos(e);
  if (e.hp > 0) {
    e.flash = 0.15;
    emit(g, 'tankhit', { x: p.x, y: p.y });
    return;
  }
  e.dead = true;
  scoreKill(g, e, src);
  if (e.type === 'bomb') {
    emit(g, 'bomb', { x: p.x, y: p.y, r: CFG.BOMB_RADIUS });
    aoe(g, p.x, p.y, CFG.BOMB_RADIUS, 2, 'bomb');
  }
}

function aoe(g, x, y, radius, dmg, src) {
  for (const o of g.enemies) {
    if (o.dead) continue;
    const p = enemyPos(o);
    if (Math.hypot(p.x - x, p.y - y) <= radius + o.r) damageEnemy(g, o, dmg, src);
  }
}

function hurtCore(g, dmg) {
  if (g.inv > 0 || g.over) return;
  g.hp -= dmg;
  g.damageTaken += dmg;
  g.inv = CFG.INVULN;
  g.combo = 0;
  emit(g, 'hit', { hp: g.hp });
  if (g.hp <= 0) {
    g.hp = 0;
    g.over = true;
    emit(g, 'over', {});
  }
}

function pickType(g) {
  const alive = {};
  for (const e of g.enemies) alive[e.type] = (alive[e.type] || 0) + 1;
  const caps = { tank: 2 + Math.floor(g.wave / 6), shooter: 1 + Math.floor(g.wave / 5), bomb: 2 + Math.floor(g.wave / 6) };
  let total = 0;
  const pool = [];
  for (const [type, def] of Object.entries(TYPES)) {
    if (type === 'boss' || g.wave < def.unlock) continue;
    if (caps[type] !== undefined && (alive[type] || 0) >= caps[type]) continue;
    total += def.weight;
    pool.push([type, def.weight]);
  }
  let roll = g.rng() * total;
  for (const [type, w] of pool) {
    roll -= w;
    if (roll <= 0) return type;
  }
  return 'drone';
}

function spawnGroup(g) {
  let n = 1;
  if (g.wave >= 4 && g.rng() < 0.30) n++;
  if (g.wave >= 8 && g.rng() < 0.35) n++;
  if (g.wave >= 12 && g.rng() < 0.35) n++;
  if (g.wave >= 16 && g.rng() < 0.30) n++;
  if (g.wave >= 20 && g.rng() < 0.30) n++;
  const base = g.rng() * TAU;
  for (let i = 0; i < n; i++) {
    const type = pickType(g);
    const def = TYPES[type];
    g.enemies.push({
      id: g.nextId++,
      type,
      a: base + (i - (n - 1) / 2) * 0.28 + (g.rng() - 0.5) * 0.12,
      d: CFG.ARENA,
      r: def.r,
      hp: def.hp,
      age: 0,
      ph: g.rng() * TAU,
      dir: g.rng() < 0.5 ? -1 : 1,
      stun: 0,
      flash: 0,
      shootT: 1.6 + g.rng(),
      hover: false,
      dead: false
    });
  }
}

function spawnBoss(g) {
  const hp = TYPES.boss.hp + Math.floor(g.wave / 5) * 2;
  g.enemies.push({
    id: g.nextId++,
    type: 'boss',
    a: g.rng() * TAU,
    d: CFG.ARENA + 35,
    r: TYPES.boss.r,
    hp,
    maxHp: hp,
    age: 0,
    ph: g.rng() * TAU,
    dir: g.rng() < 0.5 ? -1 : 1,
    stun: 0,
    flash: 0,
    shootT: 2.2,
    hover: false,
    dead: false
  });
  emit(g, 'boss', { wave: g.wave, hp });
}

function offerUpgrades(g) {
  const keys = Object.keys(UPGRADES).filter((k) => g.up[k] < UPGRADES[k].max);
  for (let i = keys.length - 1; i > 0; i--) {
    const j = Math.floor(g.rng() * (i + 1));
    [keys[i], keys[j]] = [keys[j], keys[i]];
  }
  g.choices = keys.slice(0, 3);
  if (!g.choices.length) g.choices = null;
}

export function applyUpgrade(g, key) {
  if (!g.choices || !g.choices.includes(key)) return false;
  g.up[key]++;
  const s = g.shield;
  if (key === 'wide') s.hw = Math.min(0.95, s.hw + 0.14);
  else if (key === 'servo') s.rot += 3;
  else if (key === 'repair') { g.maxHp++; g.hp = Math.min(g.maxHp, g.hp + 2); }
  else if (key === 'twin') s.twin = true;
  g.choices = null;
  emit(g, 'upgrade', { key });
  return true;
}

export function triggerPulse(g) {
  if (g.over || g.choices || g.pulse || g.charge < CFG.PULSE_MAX) return false;
  g.charge = 0;
  g.pulse = { r: CFG.CORE_R, hit: new Set() };
  emit(g, 'pulse', {});
  return true;
}

// Guardia: amplía temporalmente el arco del escudo. La recarga se mide en tiempo de juego.
export function triggerGuard(g) {
  if (g.over || g.choices || g.guardCooldown > 0 || g.guardTime > 0) return false;
  g.guardTime = CFG.GUARD_DURATION;
  g.guardCooldown = CFG.GUARD_COOLDOWN;
  emit(g, 'guard', { duration: CFG.GUARD_DURATION });
  return true;
}

function updateEnemy(g, e, dt, mul) {
  e.age += dt;
  if (e.flash > 0) e.flash -= dt;
  if (e.stun > 0) { e.stun -= dt; return; }
  const def = TYPES[e.type];
  const v = def.spd * mul;
  switch (e.type) {
    case 'weaver':
      e.d -= v * dt;
      e.a += 0.8 * Math.sin(e.age * 3 + e.ph) * dt;
      break;
    case 'orbiter':
      e.d -= v * 0.8 * dt;
      e.a += e.dir * 0.9 * dt;
      break;
    case 'boss':
      e.d -= v * dt;
      e.a += Math.sin(e.age * 1.15 + e.ph) * 0.13 * dt;
      break;
    case 'shooter':
      if (!e.hover) {
        e.d -= v * dt;
        if (e.d <= 240) e.hover = true;
      } else {
        e.a += e.dir * 0.22 * dt;
        e.shootT -= dt;
        if (e.shootT <= 0) {
          e.shootT = Math.max(1.3, 2.4 - g.wave * 0.05);
          const p = enemyPos(e);
          const len = Math.hypot(p.x, p.y) || 1;
          const sp = 185 * Math.min(1.5, mul);
          g.bullets.push({ x: p.x, y: p.y, vx: (-p.x / len) * sp, vy: (-p.y / len) * sp, r: 5, friendly: false, life: 6 });
          emit(g, 'shoot', { x: p.x, y: p.y });
        }
      }
      break;
    default:
      e.d -= v * dt;
  }
  if (e.a > Math.PI * 4 || e.a < -Math.PI * 4) e.a = wrapAngle(e.a);
}

function collideEnemy(g, e) {
  const def = TYPES[e.type];
  // Escudo (solo si el enemigo está fuera o sobre la banda)
  if (shieldHits(g, e.a, e.d, e.r)) {
    const p = enemyPos(e);
    g.blocks++;
    emit(g, 'block', { x: p.x, y: p.y, a: e.a });
    if (g.up.nova > 0) {
      const rad = 38 + 22 * g.up.nova;
      emit(g, 'nova', { x: p.x, y: p.y, r: rad });
      e.dead = true; // evitar que la nova lo dañe dos veces
      aoe(g, p.x, p.y, rad, 1, 'shield');
      e.dead = false;
    }
    if (e.type === 'tank' || e.type === 'boss') {
      damageEnemy(g, e, 1, 'shield');
      if (!e.dead) {
        e.d = Math.min(CFG.ARENA + 35, e.d + (e.type === 'boss' ? 54 : 80));
        e.stun = e.type === 'boss' ? 0.32 : 0.45;
        addCharge(g, e.type === 'boss' ? 3 : 2);
      }
    } else {
      damageEnemy(g, e, 99, 'shield');
    }
    return;
  }
  // Núcleo
  if (e.d - e.r <= CFG.CORE_R) {
    const p = enemyPos(e);
    e.dead = true;
    hurtCore(g, def.dmg);
    if (e.type === 'bomb') {
      emit(g, 'bomb', { x: p.x, y: p.y, r: CFG.BOMB_RADIUS });
      aoe(g, p.x, p.y, CFG.BOMB_RADIUS, 2, 'bomb');
    } else {
      emit(g, 'crash', { x: p.x, y: p.y });
    }
  }
}

function updateBullets(g, dt) {
  for (const b of g.bullets) {
    if (b.dead) continue;
    b.life -= dt;
    if (b.friendly) {
      // Pequeña búsqueda para que el rebote resulte satisfactorio
      let best = null, bd = 420;
      for (const e of g.enemies) {
        if (e.dead) continue;
        const p = enemyPos(e);
        const dd = Math.hypot(p.x - b.x, p.y - b.y);
        if (dd < bd) { bd = dd; best = p; }
      }
      if (best) {
        const sp = Math.hypot(b.vx, b.vy);
        const cur = Math.atan2(b.vy, b.vx);
        const want = Math.atan2(best.y - b.y, best.x - b.x);
        const turn = Math.max(-4.5 * dt, Math.min(4.5 * dt, wrapAngle(want - cur)));
        b.vx = Math.cos(cur + turn) * sp;
        b.vy = Math.sin(cur + turn) * sp;
      }
    }
    b.x += b.vx * dt;
    b.y += b.vy * dt;
    const d = Math.hypot(b.x, b.y);
    if (b.life <= 0 || d > CFG.ARENA + 200) { b.dead = true; continue; }
    if (b.friendly) {
      for (const e of g.enemies) {
        if (e.dead) continue;
        const p = enemyPos(e);
        if (Math.hypot(p.x - b.x, p.y - b.y) <= e.r + b.r) {
          b.dead = true;
          damageEnemy(g, e, 1, 'reflect');
          break;
        }
      }
    } else {
      const a = Math.atan2(b.y, b.x);
      if (shieldHits(g, a, d, b.r)) {
        b.friendly = true;
        g.reflections++;
        b.vx *= -1.15;
        b.vy *= -1.15;
        b.life = 4;
        g.score += 5;
        addCharge(g, 1);
        emit(g, 'reflect', { x: b.x, y: b.y });
      } else if (d - b.r <= CFG.CORE_R) {
        b.dead = true;
        hurtCore(g, 1);
        emit(g, 'crash', { x: b.x, y: b.y });
      }
    }
  }
}

function updatePulse(g, dt) {
  const p = g.pulse;
  if (!p) return;
  p.r += CFG.PULSE_SPEED * dt;
  for (const e of g.enemies) {
    if (e.dead || p.hit.has(e.id)) continue;
    if (e.d - e.r <= p.r) {
      p.hit.add(e.id);
      damageEnemy(g, e, e.type === 'tank' ? 2 : 99, 'pulse');
    }
  }
  for (const b of g.bullets) {
    if (!b.dead && !b.friendly && Math.hypot(b.x, b.y) - b.r <= p.r) {
      b.dead = true;
      g.score += 3;
      emit(g, 'zap', { x: b.x, y: b.y });
    }
  }
  if (p.r >= CFG.PULSE_RANGE) g.pulse = null;
}

// Avanza la simulación. input = { target: ángulo|null, pulse: boolean }
export function step(g, dt, input = {}) {
  if (g.over || g.choices) return;
  dt = Math.min(dt, 1 / 20);
  g.t += dt;
  if (g.inv > 0) g.inv = Math.max(0, g.inv - dt);
  if (g.guardTime > 0) g.guardTime = Math.max(0, g.guardTime - dt);
  if (g.guardCooldown > 0) g.guardCooldown = Math.max(0, g.guardCooldown - dt);

  // Escudo: ratón apunta a un ángulo; A/D y flechas aplican velocidad angular constante.
  const s = g.shield;
  const direction = Math.max(-1, Math.min(1, Number(input.rotateDirection) || 0));
  if (direction !== 0) {
    const keyboardSpeed = (3.2 + Math.max(0, s.rot - 8) * 0.45) * Math.max(0.5, Math.min(1.75, Number(input.rotateSpeed) || 1));
    s.ang = wrapAngle(s.ang + direction * keyboardSpeed * dt);
  } else if (input.target !== null && input.target !== undefined) {
    const diff = wrapAngle(input.target - s.ang);
    const maxStep = s.rot * dt;
    s.ang = wrapAngle(s.ang + Math.max(-maxStep, Math.min(maxStep, diff)));
  }
  if (input.guard) triggerGuard(g);
  if (input.pulse) triggerPulse(g);

  // Oleadas
  g.waveT += dt;
  if (g.waveT >= CFG.WAVE_TIME) {
    g.waveT = 0;
    g.wave++;
    g.score += 100 * (g.wave - 1);
    emit(g, 'wave', { wave: g.wave });
    if (g.wave % 5 === 0) spawnBoss(g);
    if (g.wave % 2 === 0) offerUpgrades(g);
  }

  // Generación
  g.spawnT -= dt;
  if (g.spawnT <= 0) {
    spawnGroup(g);
    g.spawnT = Math.max(0.12, 1.25 - 0.07 * g.wave) * (0.8 + g.rng() * 0.4);
  }

  // Subpasos para que los enemigos rápidos no atraviesen el escudo
  const sub = dt > 1 / 40 ? 2 : 1;
  const h = dt / sub;
  const mul = speedMul(g);
  for (let k = 0; k < sub; k++) {
    for (const e of g.enemies) {
      if (e.dead) continue;
      updateEnemy(g, e, h, mul);
      if (!e.dead) collideEnemy(g, e);
    }
    updateBullets(g, h);
    updatePulse(g, h);
  }

  g.enemies = g.enemies.filter((e) => !e.dead);
  g.bullets = g.bullets.filter((b) => !b.dead);
}

import { CFG, TYPES, UPGRADES, createGame, step, applyUpgrade, triggerPulse, enemyPos, comboMult, wrapAngle } from './engine.js';

const TAU = Math.PI * 2;
const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Persistencia (tolerante a localStorage bloqueado) ---------- */
const STORE_KEY = 'nexus-nucleo:v1';
function loadStore() {
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) || '{}');
    return {
      best: Number(o.best) || 0,
      runs: Array.isArray(o.runs) ? o.runs.slice(0, 5) : [],
      muted: !!o.muted,
      fx: o.fx === 'low' ? 'low' : 'high'
    };
  } catch {
    return { best: 0, runs: [], muted: false, fx: 'high' };
  }
}
const store = loadStore();
function saveStore() {
  try { localStorage.setItem(STORE_KEY, JSON.stringify(store)); } catch { /* sin almacenamiento */ }
}

/* ---------- Audio sintetizado (sin archivos) ---------- */
const sfx = {
  ac: null,
  master: null,
  last: {},
  init() {
    if (this.ac) return;
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    try {
      this.ac = new AC();
      this.master = this.ac.createGain();
      this.master.gain.value = store.muted ? 0 : 0.7;
      this.master.connect(this.ac.destination);
    } catch { this.ac = null; }
  },
  resume() { if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {}); },
  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : 0.7; },
  tone(name, freq, dur, type = 'sine', vol = 0.06, slide = 0, gap = 0.035) {
    if (!this.ac || store.muted) return;
    const now = this.ac.currentTime;
    if (this.last[name] && now - this.last[name] < gap) return;
    this.last[name] = now;
    const o = this.ac.createOscillator();
    const g = this.ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, now);
    if (slide) o.frequency.linearRampToValueAtTime(Math.max(30, freq + slide), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.0001, now + dur);
    o.connect(g); g.connect(this.master);
    o.start(now); o.stop(now + dur + 0.02);
  }
};

/* ---------- Estado de la aplicación ---------- */
let mode = 'title'; // title | play | pause | upgrade | dying | over
let game = createGame();
let aimTarget = null;
let kdir = 0;
let pulseQueued = false;
let overAt = 0;
let lastTs = 0;
let shake = 0;
let lowFx = store.fx === 'low';
const view = { w: 0, h: 0, dpr: 1, s: 1 };
const particles = [];
const floaters = [];
const rings = [];

const COLORS = {
  drone: '#ff5c8a', dart: '#ffd166', weaver: '#b388ff', orbiter: '#5cf2c1',
  tank: '#ff9a4d', bomb: '#ff4545', shooter: '#7fa2ff'
};
const CYAN = '#4de1ff';

const stars = Array.from({ length: 110 }, () => ({
  x: (Math.random() - 0.5) * 2200,
  y: (Math.random() - 0.5) * 2200,
  z: 0.3 + Math.random() * 0.9,
  p: Math.random() * TAU
}));

/* ---------- Tamaño ---------- */
function resize() {
  view.dpr = Math.min(window.devicePixelRatio || 1, lowFx ? 1.25 : 2);
  view.w = window.innerWidth;
  view.h = window.innerHeight;
  canvas.width = Math.round(view.w * view.dpr);
  canvas.height = Math.round(view.h * view.dpr);
  view.s = Math.min(view.w, view.h) / 860;
}
window.addEventListener('resize', resize);
window.addEventListener('orientationchange', resize);
resize();

/* ---------- Efectos ---------- */
function burst(x, y, color, n, speed, life, size = 2.4) {
  const count = lowFx ? Math.ceil(n * 0.5) : n;
  for (let i = 0; i < count && particles.length < (lowFx ? 160 : 420); i++) {
    const a = Math.random() * TAU;
    const v = speed * (0.35 + Math.random() * 0.8);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * (0.6 + Math.random() * 0.6), max: life, size, color });
  }
}
function ring(x, y, r, color, life = 0.4, w = 3) { if (rings.length < 30) rings.push({ x, y, r, color, life, max: life, w }); }
function floater(x, y, text, color) { if (floaters.length < 14) floaters.push({ x, y, text, color, life: 0.8 }); }
function addShake(v) { if (!reduceMotion) shake = Math.min(14, shake + v); }

function tickFx(dt) {
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt;
    p.vx *= 0.96; p.vy *= 0.96;
  }
  for (let i = rings.length - 1; i >= 0; i--) {
    const r = rings[i];
    r.life -= dt;
    if (r.life <= 0) { rings.splice(i, 1); continue; }
    r.r += 260 * dt;
  }
  for (let i = floaters.length - 1; i >= 0; i--) {
    const f = floaters[i];
    f.life -= dt;
    if (f.life <= 0) { floaters.splice(i, 1); continue; }
    f.y -= 34 * dt;
  }
  shake *= Math.pow(0.001, dt);
  if (shake < 0.05) shake = 0;
}

function handleEvents(g, audible) {
  for (const ev of g.events) {
    switch (ev.t) {
      case 'block':
        burst(ev.x, ev.y, CYAN, 7, 170, 0.35);
        if (audible) sfx.tone('block', 480 + Math.random() * 120, 0.07, 'triangle', 0.05, -160);
        break;
      case 'kill':
        burst(ev.x, ev.y, COLORS[ev.type] || '#fff', 12, 150, 0.5);
        if (ev.pts >= 25 || ev.src !== 'shield') floater(ev.x, ev.y, '+' + ev.pts, COLORS[ev.type] || '#fff');
        if (audible && ev.src !== 'shield') sfx.tone('kill', 260, 0.09, 'square', 0.03, -80);
        break;
      case 'tankhit':
        burst(ev.x, ev.y, '#ff9a4d', 8, 130, 0.35);
        if (audible) sfx.tone('tank', 120, 0.12, 'sawtooth', 0.06, -30);
        break;
      case 'reflect':
        burst(ev.x, ev.y, CYAN, 8, 140, 0.35);
        if (audible) sfx.tone('reflect', 760, 0.12, 'sine', 0.06, 380);
        break;
      case 'zap': burst(ev.x, ev.y, '#fff', 4, 90, 0.25); break;
      case 'nova': ring(ev.x, ev.y, 10, CYAN, 0.3, 2.5); break;
      case 'bomb':
        ring(ev.x, ev.y, 10, '#ff6b4a', 0.45, 4);
        burst(ev.x, ev.y, '#ffb347', 22, 240, 0.6, 3);
        addShake(5);
        if (audible) sfx.tone('bomb', 80, 0.34, 'square', 0.09, -45);
        break;
      case 'crash':
        burst(ev.x, ev.y, '#ff5c8a', 14, 200, 0.5);
        break;
      case 'hit':
        addShake(10);
        ring(0, 0, CFG.CORE_R, '#ff4d4d', 0.5, 5);
        if (audible) sfx.tone('hit', 110, 0.4, 'sawtooth', 0.13, -70, 0.1);
        break;
      case 'pulse':
        ring(0, 0, CFG.CORE_R, '#ffffff', 0.5, 6);
        addShake(4);
        if (audible) sfx.tone('pulse', 200, 0.5, 'sine', 0.1, 700, 0.2);
        break;
      case 'shoot':
        if (audible) sfx.tone('shoot', 320, 0.1, 'square', 0.025, -140);
        break;
      case 'wave':
        if (audible) { sfx.tone('wave', 440, 0.14, 'triangle', 0.07, 0, 0.3); setTimeout(() => sfx.tone('wave2', 660, 0.18, 'triangle', 0.07, 0, 0.3), 120); }
        if (audible) showBanner('OLEADA ' + ev.wave);
        break;
      case 'upgrade':
        if (audible) { sfx.tone('up', 660, 0.12, 'triangle', 0.07, 0, 0.2); setTimeout(() => sfx.tone('up2', 990, 0.18, 'triangle', 0.07, 0, 0.2), 110); }
        break;
      case 'over':
        addShake(14);
        burst(0, 0, '#ffffff', 50, 320, 0.9, 3);
        ring(0, 0, CFG.CORE_R, '#ff4d4d', 0.8, 6);
        if (audible) { sfx.tone('over', 220, 0.9, 'sawtooth', 0.12, -170, 0.3); }
        break;
      default: break;
    }
  }
  g.events.length = 0;
}

/* ---------- Entrada ---------- */
function aimFromPoint(clientX, clientY) {
  aimTarget = Math.atan2(clientY - view.h / 2, clientX - view.w / 2);
}
canvas.addEventListener('pointermove', (e) => { if (mode === 'play') aimFromPoint(e.clientX, e.clientY); });
canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'play') return;
  aimFromPoint(e.clientX, e.clientY);
  try { canvas.setPointerCapture(e.pointerId); } catch { /* no crítico */ }
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

const keyMap = { ArrowLeft: -1, KeyA: -1, ArrowRight: 1, KeyD: 1 };
window.addEventListener('keydown', (e) => {
  if (e.repeat && e.code !== 'ArrowLeft' && e.code !== 'ArrowRight' && e.code !== 'KeyA' && e.code !== 'KeyD') return;
  if (e.code in keyMap) {
    kdir = keyMap[e.code];
    if (mode === 'play') e.preventDefault();
    return;
  }
  if (e.code === 'Space') {
    if (mode === 'play') { pulseQueued = true; e.preventDefault(); }
    return;
  }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (mode === 'play') pause(); else if (mode === 'pause') resume();
    return;
  }
  if (e.code === 'KeyM') { toggleSound(); return; }
  if (mode === 'upgrade' && ['Digit1', 'Digit2', 'Digit3'].includes(e.code)) {
    const idx = Number(e.code.slice(-1)) - 1;
    if (game.choices && game.choices[idx]) pickUpgrade(game.choices[idx]);
    return;
  }
  if (e.code === 'Enter' && (mode === 'title' || mode === 'over') && document.activeElement === document.body) startGame();
});
window.addEventListener('keyup', (e) => {
  if (e.code in keyMap && keyMap[e.code] === kdir) kdir = 0;
});
window.addEventListener('blur', () => { kdir = 0; if (mode === 'play') pause(); });
document.addEventListener('visibilitychange', () => { if (document.hidden && mode === 'play') pause(); });

/* ---------- UI ---------- */
const hud = $('hud');
const screens = { title: $('screenTitle'), pause: $('screenPause'), upgrade: $('screenUpgrade'), over: $('screenOver') };
const el = {
  score: $('hudScore'), wave: $('hudWave'), combo: $('hudCombo'), mult: $('hudMult'), hp: $('hudHp'),
  pulse: $('btnPulse'), banner: $('banner'), best: $('titleBest'), fx: [$('btnFx'), $('btnFx2')], snd: [$('btnSound'), $('btnSound2')]
};
let hudCache = {};
let bannerTimer = 0;

function showScreen(name) {
  for (const [k, s] of Object.entries(screens)) s.hidden = k !== name;
}
function hideScreens() { for (const s of Object.values(screens)) s.hidden = true; }

function showBanner(text) {
  el.banner.textContent = text;
  el.banner.classList.remove('show');
  void el.banner.offsetWidth; // reinicia la animación
  el.banner.classList.add('show');
  clearTimeout(bannerTimer);
  bannerTimer = setTimeout(() => el.banner.classList.remove('show'), 1800);
}

function renderRuns(list, target) {
  target.textContent = '';
  const runs = list.filter((r) => r && Number.isFinite(r.score));
  if (!runs.length) { const li = document.createElement('li'); li.textContent = 'Aún no hay partidas.'; target.appendChild(li); return; }
  runs.forEach((r, i) => {
    const li = document.createElement('li');
    const a = document.createElement('span'); a.textContent = String(i + 1) + '.';
    const b = document.createElement('strong'); b.textContent = Number(r.score).toLocaleString('es-ES');
    const c = document.createElement('small'); c.textContent = 'Oleada ' + (Number(r.wave) || 1);
    li.append(a, b, c);
    target.appendChild(li);
  });
}

function refreshSettingsButtons() {
  for (const b of el.snd) if (b) { b.textContent = store.muted ? 'Sonido: NO' : 'Sonido: SÍ'; b.setAttribute('aria-pressed', String(!store.muted)); }
  for (const b of el.fx) if (b) { b.textContent = lowFx ? 'Efectos: BAJOS' : 'Efectos: ALTOS'; b.setAttribute('aria-pressed', String(!lowFx)); }
}
function toggleSound() {
  store.muted = !store.muted; saveStore(); sfx.init(); sfx.setMuted(store.muted); refreshSettingsButtons();
}
function toggleFx() {
  lowFx = !lowFx; store.fx = lowFx ? 'low' : 'high'; saveStore(); resize(); refreshSettingsButtons();
}

function updateHud() {
  const g = game;
  if (hudCache.score !== g.score) { el.score.textContent = g.score.toLocaleString('es-ES'); hudCache.score = g.score; }
  if (hudCache.wave !== g.wave) { el.wave.textContent = String(g.wave); hudCache.wave = g.wave; }
  if (hudCache.combo !== g.combo) { el.combo.textContent = String(g.combo); hudCache.combo = g.combo; }
  const m = comboMult(g);
  if (hudCache.mult !== m) { el.mult.textContent = '×' + m.toFixed(1).replace('.0', ''); hudCache.mult = m; }
  if (hudCache.hp !== g.hp || hudCache.maxHp !== g.maxHp) {
    el.hp.textContent = '';
    for (let i = 0; i < g.maxHp; i++) {
      const s = document.createElement('span');
      s.className = i < g.hp ? 'pip on' : 'pip';
      el.hp.appendChild(s);
    }
    el.hp.setAttribute('aria-label', 'Integridad ' + g.hp + ' de ' + g.maxHp);
    hudCache.hp = g.hp; hudCache.maxHp = g.maxHp;
  }
  const pct = Math.round((g.charge / CFG.PULSE_MAX) * 100);
  if (hudCache.pct !== pct) {
    el.pulse.style.setProperty('--p', String(pct));
    el.pulse.classList.toggle('ready', pct >= 100);
    el.pulse.disabled = false;
    hudCache.pct = pct;
  }
}

function startGame() {
  sfx.init(); sfx.resume();
  game = createGame();
  aimTarget = null; kdir = 0; pulseQueued = false;
  particles.length = 0; floaters.length = 0; rings.length = 0; shake = 0;
  hudCache = {};
  hideScreens();
  hud.hidden = false;
  mode = 'play';
  showBanner('OLEADA 1');
  canvas.focus({ preventScroll: true });
}
function pause() {
  if (mode !== 'play') return;
  mode = 'pause'; kdir = 0;
  showScreen('pause');
}
function resume() {
  if (mode !== 'pause') return;
  hideScreens(); mode = 'play'; sfx.resume();
}
function toTitle() {
  hideScreens(); hud.hidden = true;
  game = createGame();
  particles.length = 0; floaters.length = 0; rings.length = 0;
  el.best.textContent = store.best.toLocaleString('es-ES');
  renderRuns(store.runs, $('titleRuns'));
  mode = 'title';
  showScreen('title');
}
function openUpgrade() {
  mode = 'upgrade';
  const box = $('upgradeCards');
  box.textContent = '';
  game.choices.forEach((key, i) => {
    const def = UPGRADES[key];
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'card';
    const k = document.createElement('kbd'); k.textContent = String(i + 1);
    const h = document.createElement('strong'); h.textContent = def.name;
    const p = document.createElement('span'); p.textContent = def.desc;
    const l = document.createElement('small'); l.textContent = 'Nivel ' + (game.up[key] + 1) + ' / ' + def.max;
    b.append(k, h, p, l);
    b.addEventListener('click', () => pickUpgrade(key));
    box.appendChild(b);
  });
  showScreen('upgrade');
  const first = box.querySelector('button');
  if (first) first.focus({ preventScroll: true });
}
function pickUpgrade(key) {
  if (mode !== 'upgrade') return;
  if (applyUpgrade(game, key)) { handleEvents(game, true); hideScreens(); mode = 'play'; aimTarget = null; }
}
function showGameOver() {
  mode = 'over';
  const g = game;
  const record = g.score > store.best;
  if (record) store.best = g.score;
  store.runs = [{ score: g.score, wave: g.wave, kills: g.kills, date: Date.now() }, ...store.runs]
    .sort((a, b) => b.score - a.score).slice(0, 5);
  saveStore();
  $('overScore').textContent = g.score.toLocaleString('es-ES');
  $('overWave').textContent = String(g.wave);
  $('overKills').textContent = String(g.kills);
  $('overCombo').textContent = String(g.maxCombo);
  $('overRecord').hidden = !record;
  renderRuns(store.runs, $('overRuns'));
  hud.hidden = true;
  showScreen('over');
  const b = $('btnRetry'); if (b) b.focus({ preventScroll: true });
}

$('btnStart').addEventListener('click', startGame);
$('btnRetry').addEventListener('click', startGame);
$('btnTitle').addEventListener('click', toTitle);
$('btnTitle2').addEventListener('click', toTitle);
$('btnResume').addEventListener('click', resume);
$('btnRestart').addEventListener('click', startGame);
$('btnPause').addEventListener('click', pause);
for (const b of el.snd) if (b) b.addEventListener('click', toggleSound);
for (const b of el.fx) if (b) b.addEventListener('click', toggleFx);
el.pulse.addEventListener('pointerdown', (e) => { e.preventDefault(); if (mode === 'play') pulseQueued = true; });
el.pulse.addEventListener('keydown', (e) => { if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (mode === 'play') pulseQueued = true; } });

/* ---------- IA de la demo del título ---------- */
function demoTarget(g) {
  let best = null, bt = Infinity;
  for (const e of g.enemies) {
    if (e.d < CFG.SHIELD_R - 4 || (e.type === 'shooter' && e.hover)) continue;
    const t = (e.d - CFG.SHIELD_R) / (TYPES[e.type].spd || 60);
    if (t < bt) { bt = t; best = e.a; }
  }
  return best;
}

/* ---------- Simulación ---------- */
function simulate(dt) {
  const g = game;
  if (mode === 'title') {
    if (g.over || g.t > 70) { game = createGame(); return; }
    if (g.choices) applyUpgrade(g, g.choices[0]);
    const t = demoTarget(g);
    step(g, dt, { target: t === null ? g.shield.ang + 0.4 * dt : t, pulse: g.charge >= CFG.PULSE_MAX });
    handleEvents(g, false);
    return;
  }
  if (mode !== 'play') return;
  if (kdir !== 0) aimTarget = wrapAngle(g.shield.ang + kdir * 0.7);
  step(g, dt, { target: aimTarget, pulse: pulseQueued });
  pulseQueued = false;
  handleEvents(g, true);
  if (g.over) { mode = 'dying'; overAt = performance.now() + 1000; return; }
  if (g.choices) openUpgrade();
}

/* ---------- Render ---------- */
function poly(n, r, rot = 0) {
  ctx.beginPath();
  for (let i = 0; i < n; i++) {
    const a = rot + (i * TAU) / n;
    const x = Math.cos(a) * r, y = Math.sin(a) * r;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
}
function glow(x, y, r, color, alpha) {
  ctx.save();
  ctx.globalCompositeOperation = 'lighter';
  ctx.globalAlpha = alpha;
  ctx.fillStyle = color;
  ctx.beginPath(); ctx.arc(x, y, r, 0, TAU); ctx.fill();
  ctx.restore();
}
function arc(radius, ang, hw, width, color, alpha) {
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath(); ctx.arc(0, 0, radius, ang - hw, ang + hw); ctx.stroke();
}

function drawEnemy(e) {
  const p = enemyPos(e);
  const k = Math.min(1, e.age / 0.35);
  const col = e.flash > 0 ? '#ffffff' : COLORS[e.type];
  const r = e.r;
  ctx.save();
  ctx.translate(p.x, p.y);
  if (!lowFx) glow(0, 0, r * 2.3, COLORS[e.type], 0.14 * k);
  ctx.globalAlpha = k;
  ctx.strokeStyle = col; ctx.fillStyle = col; ctx.lineWidth = 2.6; ctx.lineJoin = 'round';
  const fill = () => { ctx.globalAlpha = 0.28 * k; ctx.fill(); ctx.globalAlpha = k; ctx.stroke(); };
  switch (e.type) {
    case 'drone':
      ctx.rotate(e.a + Math.PI);
      ctx.beginPath(); ctx.moveTo(r * 1.25, 0); ctx.lineTo(-r * 0.9, r * 0.95); ctx.lineTo(-r * 0.5, 0); ctx.lineTo(-r * 0.9, -r * 0.95); ctx.closePath();
      fill(); break;
    case 'dart':
      ctx.rotate(e.a + Math.PI);
      ctx.beginPath(); ctx.moveTo(r * 1.9, 0); ctx.lineTo(0, r * 0.65); ctx.lineTo(-r * 1.3, 0); ctx.lineTo(0, -r * 0.65); ctx.closePath();
      fill(); break;
    case 'weaver':
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); fill();
      ctx.rotate(e.age * 3);
      ctx.beginPath(); ctx.moveTo(-r * 0.55, 0); ctx.lineTo(r * 0.55, 0); ctx.moveTo(0, -r * 0.55); ctx.lineTo(0, r * 0.55); ctx.stroke();
      break;
    case 'orbiter':
      ctx.rotate(e.age * 2.2 * e.dir);
      poly(6, r, 0); fill();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.3, 0, TAU); ctx.fill();
      break;
    case 'tank': {
      ctx.rotate(e.age * 0.6);
      poly(8, r, 0); fill();
      ctx.globalAlpha = 0.85 * k;
      poly(8, r * 0.28 + r * 0.5 * (e.hp / TYPES.tank.hp), 0); ctx.fill();
      break;
    }
    case 'bomb': {
      const pulse = 0.5 + 0.5 * Math.sin(e.age * 9);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); fill();
      ctx.globalAlpha = (0.35 + 0.5 * pulse) * k;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.55, 0, TAU); ctx.fill();
      ctx.globalAlpha = k;
      ctx.rotate(e.age);
      for (let i = 0; i < 8; i++) {
        const a = (i * TAU) / 8;
        ctx.beginPath(); ctx.moveTo(Math.cos(a) * r, Math.sin(a) * r); ctx.lineTo(Math.cos(a) * (r + 5), Math.sin(a) * (r + 5)); ctx.stroke();
      }
      break;
    }
    case 'shooter': {
      ctx.rotate(Math.PI / 4 + e.age * 0.5);
      ctx.beginPath(); ctx.rect(-r * 0.8, -r * 0.8, r * 1.6, r * 1.6); fill();
      ctx.rotate(-(Math.PI / 4 + e.age * 0.5));
      const charging = e.hover && e.shootT < 0.55;
      ctx.globalAlpha = k * (charging ? 1 : 0.6);
      ctx.beginPath(); ctx.arc(0, 0, r * (charging ? 0.5 : 0.32), 0, TAU); ctx.fill();
      break;
    }
    default: break;
  }
  ctx.restore();
}

function render(now) {
  const g = game;
  const W = view.w, H = view.h, s = view.s;
  ctx.setTransform(view.dpr, 0, 0, view.dpr, 0, 0);
  ctx.globalAlpha = 1;
  ctx.fillStyle = '#070a12';
  ctx.fillRect(0, 0, W, H);

  ctx.save();
  const sx = shake ? (Math.random() - 0.5) * shake : 0;
  const sy = shake ? (Math.random() - 0.5) * shake : 0;
  ctx.translate(W / 2 + sx, H / 2 + sy);
  ctx.scale(s, s);

  // Estrellas
  const drift = now * 4;
  ctx.fillStyle = '#9fb7d6';
  for (const st of stars) {
    const tw = 0.35 + 0.35 * Math.sin(now * 1.3 + st.p);
    ctx.globalAlpha = tw * st.z;
    const x = ((st.x + drift * st.z + 1100) % 2200) - 1100;
    ctx.fillRect(x, st.y, 2.2 * st.z, 2.2 * st.z);
  }

  // Guías de la arena
  ctx.globalAlpha = 0.09;
  ctx.strokeStyle = CYAN; ctx.lineWidth = 2; ctx.setLineDash([6, 12]);
  ctx.beginPath(); ctx.arc(0, 0, CFG.ARENA, 0, TAU); ctx.stroke();
  ctx.setLineDash([]);
  ctx.globalAlpha = 0.07;
  ctx.beginPath(); ctx.arc(0, 0, CFG.SHIELD_R, 0, TAU); ctx.stroke();
  ctx.globalAlpha = 1;

  // Anillos de impacto
  for (const r of rings) {
    ctx.globalAlpha = Math.max(0, r.life / r.max);
    ctx.strokeStyle = r.color; ctx.lineWidth = r.w;
    ctx.beginPath(); ctx.arc(r.x, r.y, r.r, 0, TAU); ctx.stroke();
  }

  // Pulso
  if (g.pulse) {
    ctx.globalAlpha = Math.max(0.1, 1 - g.pulse.r / CFG.PULSE_RANGE);
    ctx.strokeStyle = '#ffffff'; ctx.lineWidth = 7;
    ctx.beginPath(); ctx.arc(0, 0, g.pulse.r, 0, TAU); ctx.stroke();
    glow(0, 0, g.pulse.r, CYAN, 0.08);
  }

  // Núcleo
  const hpRatio = g.maxHp ? g.hp / g.maxHp : 0;
  const coreCol = hpRatio > 0.5 ? CYAN : hpRatio > 0.25 ? '#ffd166' : '#ff5c5c';
  const blink = g.inv > 0 && Math.floor(now * 18) % 2 === 0;
  glow(0, 0, CFG.CORE_R * 2.8, coreCol, 0.16 + (g.charge >= CFG.PULSE_MAX ? 0.1 * (0.5 + 0.5 * Math.sin(now * 8)) : 0));
  ctx.save();
  ctx.rotate(now * 0.35);
  ctx.globalAlpha = blink ? 0.35 : 1;
  ctx.strokeStyle = coreCol; ctx.fillStyle = coreCol; ctx.lineWidth = 3;
  poly(6, CFG.CORE_R, 0); ctx.globalAlpha = (blink ? 0.35 : 1) * 0.25; ctx.fill(); ctx.globalAlpha = blink ? 0.35 : 1; ctx.stroke();
  poly(6, CFG.CORE_R * 0.5, Math.PI / 6); ctx.globalAlpha = blink ? 0.3 : 0.9; ctx.fill();
  ctx.restore();

  // Escudo
  const sh = g.shield;
  ctx.lineCap = 'round';
  if (!lowFx) arc(CFG.SHIELD_R, sh.ang, sh.hw, 26, CYAN, 0.12);
  arc(CFG.SHIELD_R, sh.ang, sh.hw, 9, CYAN, 0.95);
  arc(CFG.SHIELD_R, sh.ang, sh.hw, 3, '#ffffff', 0.9);
  if (sh.twin) {
    arc(CFG.SHIELD_R, sh.ang + Math.PI, sh.hw * 0.75, 8, '#7fa2ff', 0.9);
    arc(CFG.SHIELD_R, sh.ang + Math.PI, sh.hw * 0.75, 3, '#ffffff', 0.8);
  }
  ctx.lineCap = 'butt';
  ctx.globalAlpha = 1;

  // Enemigos y proyectiles
  for (const e of g.enemies) drawEnemy(e);
  for (const b of g.bullets) {
    const c = b.friendly ? CYAN : '#ff7a45';
    if (!lowFx) glow(b.x, b.y, b.r * 3, c, 0.25);
    ctx.globalAlpha = 1; ctx.fillStyle = c;
    ctx.beginPath(); ctx.arc(b.x, b.y, b.r, 0, TAU); ctx.fill();
  }

  // Partículas
  for (const p of particles) {
    ctx.globalAlpha = Math.max(0, p.life / p.max);
    ctx.fillStyle = p.color;
    ctx.fillRect(p.x - p.size / 2, p.y - p.size / 2, p.size, p.size);
  }

  // Textos flotantes
  ctx.font = '700 ' + Math.round(15 / s) + 'px ui-monospace, SFMono-Regular, Menlo, monospace';
  ctx.textAlign = 'center';
  for (const f of floaters) {
    ctx.globalAlpha = Math.min(1, f.life * 2);
    ctx.fillStyle = f.color;
    ctx.fillText(f.text, f.x, f.y);
  }
  ctx.restore();
  ctx.globalAlpha = 1;
}

/* ---------- Bucle principal y rendimiento ---------- */
let perfAcc = 0, perfN = 0, perfWarned = false;
function frame(ts) {
  requestAnimationFrame(frame);
  let dt = (ts - lastTs) / 1000;
  lastTs = ts;
  if (!(dt > 0) || dt > 0.25) dt = 1 / 60;

  if (!perfWarned && mode === 'play') {
    perfAcc += dt; perfN++;
    if (perfN >= 180) {
      if (perfAcc / perfN > 0.026 && !lowFx) { lowFx = true; store.fx = 'low'; saveStore(); resize(); refreshSettingsButtons(); }
      perfWarned = true;
    }
  }

  if (mode === 'play' || mode === 'title') simulate(Math.min(dt, 0.05));
  if (mode === 'play' || mode === 'title' || mode === 'dying') tickFx(Math.min(dt, 0.05));
  if (mode === 'dying') {
    game.events.length = 0;
    if (performance.now() >= overAt) showGameOver();
  }
  render(ts / 1000);
  if (mode === 'play') updateHud();
}

/* ---------- Arranque ---------- */
refreshSettingsButtons();
toTitle();
requestAnimationFrame((t) => { lastTs = t; requestAnimationFrame(frame); });

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

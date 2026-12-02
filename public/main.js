import { CFG, TYPES, UPGRADES, createGame, step, applyUpgrade, enemyPos, comboMult } from './engine.js';

const TAU = Math.PI * 2;
const $ = (id) => document.getElementById(id);
const canvas = $('game');
const ctx = canvas.getContext('2d', { alpha: false });
const reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

/* ---------- Persistencia (tolerante a localStorage bloqueado) ---------- */
const STORE_KEY = 'nexus-nucleo:v2';
const DEFAULT_PLAYER_NAME = 'Piloto-' + (1000 + Math.floor(Math.random() * 9000));
function loadStore() {
  try {
    const o = JSON.parse(localStorage.getItem(STORE_KEY) || localStorage.getItem('nexus-nucleo:v1') || '{}');
    const quality = ['auto', 'performance', 'balanced', 'quality'].includes(o.quality)
      ? o.quality
      : (o.fx === 'low' ? 'performance' : 'quality');
    return {
      best: Number(o.best) || 0,
      runs: Array.isArray(o.runs) ? o.runs.slice(0, 5) : [],
      muted: !!o.muted,
      volume: Number.isFinite(Number(o.volume)) ? Math.max(0, Math.min(100, Number(o.volume))) : 70,
      quality,
      fpsCap: ['auto', 'unlimited', '30', '60', '120'].includes(String(o.fpsCap)) ? String(o.fpsCap) : '60',
      shake: o.shake !== false,
      turnSpeed: ['0.75', '1', '1.25', '1.5'].includes(String(o.turnSpeed)) ? String(o.turnSpeed) : '1',
      showPerf: o.showPerf !== false,
      playerName: typeof o.playerName === 'string' && o.playerName.trim() ? o.playerName.trim().slice(0, 16) : DEFAULT_PLAYER_NAME
    };
  } catch {
    return { best: 0, runs: [], muted: false, volume: 70, quality: 'auto', fpsCap: '60', shake: true, turnSpeed: '1', showPerf: true, playerName: DEFAULT_PLAYER_NAME };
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
      this.master.gain.value = store.muted ? 0 : store.volume / 100;
      this.master.connect(this.ac.destination);
    } catch { this.ac = null; }
  },
  resume() { if (this.ac && this.ac.state === 'suspended') this.ac.resume().catch(() => {}); },
  setMuted(m) { if (this.master) this.master.gain.value = m ? 0 : store.volume / 100; },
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
// El último método de control elegido conserva prioridad: A/D no deben ser
// anuladas por los eventos pointermove del ratón hasta que el usuario haga clic.
let controlMode = 'pointer';
let activeAimPointerId = null;
const heldKeys = new Set();
const moveKeys = new Set(['ArrowLeft', 'KeyA', 'ArrowRight', 'KeyD']);
let pulseQueued = false;
let guardQueued = false;
let overAt = 0;
let lastTs = 0;
let fpsWindow = 0, fpsFrames = 0, lastRenderTs = 0;
let simulationAccumulator = 0;
const FIXED_STEP = 1 / 60;
let shake = 0;
let autoQuality = (navigator.hardwareConcurrency || 4) <= 4 ? 'performance' : (navigator.hardwareConcurrency || 4) >= 8 ? 'quality' : 'balanced';
let autoDprCap = autoQuality === 'performance' ? 1.05 : autoQuality === 'quality' ? 1.8 : 1.45;
let lowFx = store.quality === 'performance' || (store.quality === 'auto' && autoQuality === 'performance');
let mediumFx = store.quality === 'balanced' || (store.quality === 'auto' && autoQuality === 'balanced');
const particles = [];
const floaters = [];
const rings = [];

const COLORS = {
  drone: '#ff5c8a', dart: '#ffd166', weaver: '#b388ff', orbiter: '#5cf2c1',
  tank: '#ff9a4d', bomb: '#ff4545', shooter: '#7fa2ff', boss: '#ff4f91'
};
const CYAN = '#4de1ff';

const stars = Array.from({ length: 110 }, () => ({
  x: (Math.random() - 0.5) * 2200,
  y: (Math.random() - 0.5) * 2200,
  z: 0.3 + Math.random() * 0.9,
  p: Math.random() * TAU
}));

/* ---------- Tamaño y ciclo de vida ---------- */
const view = { w: 0, h: 0, dpr: 1, s: 1, left: 0, top: 0, orientation: null };
let resizeQueued = false;
const coarsePointer = !!(window.matchMedia && window.matchMedia('(pointer: coarse)').matches);

function clearGameplayInput() {
  heldKeys.clear();
  activeAimPointerId = null;
  aimTarget = null;
  controlMode = 'pointer';
  pulseQueued = false;
  guardQueued = false;
}

function resetFrameClock() {
  lastTs = 0;
  simulationAccumulator = 0;
  fpsWindow = 0;
  fpsFrames = 0;
  lastRenderTs = 0;
}

function resize() {
  const rect = canvas.getBoundingClientRect();
  const viewport = window.visualViewport;
  const width = Math.max(1, rect.width || viewport?.width || window.innerWidth || 1);
  const height = Math.max(1, rect.height || viewport?.height || window.innerHeight || 1);
  const orientation = width >= height ? 'landscape' : 'portrait';
  const orientationChanged = !!view.orientation && view.orientation !== orientation;
  const requestedCap = store.quality === 'auto' ? autoDprCap : store.quality === 'performance' ? 1 : store.quality === 'balanced' ? 1.45 : 2;
  const deviceCap = coarsePointer ? 1.6 : 2.25;
  const pixelBudget = coarsePointer ? 2_800_000 : 6_000_000;
  const pixelCap = Math.sqrt(pixelBudget / Math.max(1, width * height));
  const dpr = Math.max(0.75, Math.min(window.devicePixelRatio || 1, requestedCap, deviceCap, pixelCap));
  const pixelWidth = Math.max(1, Math.round(width * dpr));
  const pixelHeight = Math.max(1, Math.round(height * dpr));

  view.w = width;
  view.h = height;
  view.left = rect.left || 0;
  view.top = rect.top || 0;
  view.dpr = dpr;
  view.s = Math.min(width, height) / 860;
  view.orientation = orientation;

  // Evita reiniciar el canvas si el navegador emite varios resize seguidos.
  if (canvas.width !== pixelWidth) canvas.width = pixelWidth;
  if (canvas.height !== pixelHeight) canvas.height = pixelHeight;

  if (orientationChanged && mode === 'play') {
    pause('La orientación de la pantalla ha cambiado. Hemos pausado la partida para reajustar el juego; pulsa CONTINUAR cuando esté estable.');
  }
}

function queueResize() {
  if (resizeQueued) return;
  resizeQueued = true;
  requestAnimationFrame(() => {
    resizeQueued = false;
    resize();
  });
}

function handleOrientationChange() {
  if (mode === 'play') {
    clearGameplayInput();
    pause('Has girado el móvil. La partida está pausada para evitar saltos o controles descolocados. Pulsa CONTINUAR cuando la pantalla esté estable.');
  } else {
    clearGameplayInput();
    resetFrameClock();
  }
  queueResize();
}

window.addEventListener('resize', queueResize, { passive: true });
window.addEventListener('orientationchange', handleOrientationChange, { passive: true });
window.addEventListener('fullscreenchange', queueResize);
window.visualViewport?.addEventListener('resize', queueResize, { passive: true });
window.screen?.orientation?.addEventListener?.('change', handleOrientationChange);
window.addEventListener('pageshow', () => { resetFrameClock(); queueResize(); });
window.addEventListener('pagehide', () => {
  clearGameplayInput();
  if (mode === 'play') pause('La partida se ha pausado al salir de la página.');
  resetFrameClock();
});
resize();

/* ---------- Efectos ---------- */
function burst(x, y, color, n, speed, life, size = 2.4) {
  const count = lowFx ? Math.ceil(n * 0.45) : mediumFx ? Math.ceil(n * 0.75) : n;
  const particleCap = lowFx ? 150 : mediumFx ? 270 : 420;
  for (let i = 0; i < count && particles.length < particleCap; i++) {
    const a = Math.random() * TAU;
    const v = speed * (0.35 + Math.random() * 0.8);
    particles.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, life: life * (0.6 + Math.random() * 0.6), max: life, size, color });
  }
}
function ring(x, y, r, color, life = 0.4, w = 3) { const cap = lowFx ? 14 : mediumFx ? 23 : 30; if (rings.length < cap) rings.push({ x, y, r, color, life, max: life, w }); }
function floater(x, y, text, color) { if (floaters.length < 14) floaters.push({ x, y, text, color, life: 0.8 }); }
function addShake(v) { if (!reduceMotion && store.shake) shake = Math.min(14, shake + v); }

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
      case 'guard':
        ring(0, 0, CFG.SHIELD_R, '#ffd166', 0.55, 4);
        burst(0, 0, '#ffd166', 18, 110, 0.45, 2);
        if (audible) sfx.tone('guard', 540, 0.24, 'triangle', 0.07, 420, 0.15);
        break;
      case 'shoot':
        if (audible) sfx.tone('shoot', 320, 0.1, 'square', 0.025, -140);
        break;
      case 'wave':
        if (audible) { sfx.tone('wave', 440, 0.14, 'triangle', 0.07, 0, 0.3); setTimeout(() => sfx.tone('wave2', 660, 0.18, 'triangle', 0.07, 0, 0.3), 120); }
        if (audible) showBanner('OLEADA ' + ev.wave);
        break;
      case 'boss':
        ring(0, 0, CFG.ARENA * 0.72, '#ff4f91', 0.9, 3);
        addShake(5);
        if (audible) { sfx.tone('boss', 92, 0.65, 'sawtooth', 0.09, 180, 0.4); showBanner('JEFE · OLEADA ' + ev.wave); }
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

/* ---------- Entrada: ratón, táctil y teclado ---------- */
function aimFromPoint(clientX, clientY) {
  const x = clientX - view.left;
  const y = clientY - view.top;
  aimTarget = Math.atan2(y - view.h / 2, x - view.w / 2);
}

canvas.addEventListener('pointermove', (e) => {
  if (mode !== 'play' || controlMode !== 'pointer') return;
  // Solo el dedo principal controla el escudo; los toques secundarios no lo sacuden.
  if (e.pointerType !== 'mouse' && e.pointerId !== activeAimPointerId) return;
  aimFromPoint(e.clientX, e.clientY);
});

canvas.addEventListener('pointerdown', (e) => {
  if (mode !== 'play' || e.isPrimary === false) return;
  if (activeAimPointerId !== null && activeAimPointerId !== e.pointerId) return;
  if (e.cancelable) e.preventDefault();
  activeAimPointerId = e.pointerId;
  controlMode = 'pointer';
  aimFromPoint(e.clientX, e.clientY);
  try { canvas.setPointerCapture(e.pointerId); } catch { /* captura no disponible en todos los navegadores */ }
});

function releaseAimPointer(e) {
  if (activeAimPointerId !== e.pointerId) return;
  activeAimPointerId = null;
  if (e.type === 'pointercancel' || e.type === 'lostpointercapture') aimTarget = null;
}
canvas.addEventListener('pointerup', releaseAimPointer);
canvas.addEventListener('pointercancel', releaseAimPointer);
canvas.addEventListener('lostpointercapture', releaseAimPointer);
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

window.addEventListener('keydown', (e) => {
  if (moveKeys.has(e.code)) {
    if (mode === 'play') {
      controlMode = 'keyboard';
      activeAimPointerId = null;
      aimTarget = null;
      heldKeys.add(e.code);
      e.preventDefault();
    }
    return;
  }
  if (e.code === 'Space') {
    if (mode === 'play') { pulseQueued = true; e.preventDefault(); }
    return;
  }
  if (e.code === 'KeyQ') {
    if (mode === 'play') { guardQueued = true; e.preventDefault(); }
    return;
  }
  if (e.code === 'KeyP' || e.code === 'Escape') {
    if (mode === 'play') pause(); else if (mode === 'pause') resume(); else if (mode === 'settings') closeSettings();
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
  if (moveKeys.has(e.code)) {
    heldKeys.delete(e.code);
    if (![...heldKeys].some((code) => moveKeys.has(code))) aimTarget = null;
  }
});
window.addEventListener('blur', () => {
  clearGameplayInput();
  if (mode === 'play') pause('La partida se ha pausado al perder el foco de la ventana.');
  resetFrameClock();
});
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    clearGameplayInput();
    if (mode === 'play') pause('La partida se ha pausado al cambiar de pestaña o aplicación.');
  }
  resetFrameClock();
  if (!document.hidden) queueResize();
});

/* ---------- UI ---------- */
const hud = $('hud');
const screens = { title: $('screenTitle'), pause: $('screenPause'), upgrade: $('screenUpgrade'), over: $('screenOver'), settings: $('screenSettings') };
const el = {
  score: $('hudScore'), wave: $('hudWave'), combo: $('hudCombo'), mult: $('hudMult'), hp: $('hudHp'),
  kills: $('hudKills'), time: $('hudTime'), threats: $('hudThreats'), progress: $('waveProgressFill'), progressText: $('waveProgressText'),
  bossHealth: $('bossHealth'), bossFill: $('bossHealthFill'), bossText: $('bossHealthText'),
  pulse: $('btnPulse'), pulseState: $('hudPulseState'), guard: $('btnGuard'), guardState: $('hudGuardState'), fps: $('hudFps'), frame: $('hudFrame'),
  banner: $('banner'), best: $('titleBest'), perf: $('hudPerf'), fx: [$('btnFx'), $('btnFx2')], snd: [$('btnSound'), $('btnSound2')],
  globalStatus: $('globalStatus'), globalRuns: $('globalRuns'), overGlobalStatus: $('overGlobalStatus'), playerName: $('playerName')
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

function currentQuality() { return store.quality === 'auto' ? autoQuality : store.quality; }
function applyQuality() {
  const level = currentQuality();
  lowFx = level === 'performance';
  mediumFx = level === 'balanced';
  resize();
  refreshSettingsButtons();
}
function refreshSettingsButtons() {
  const qualityLabels = { auto: 'Calidad: AUTO', performance: 'Calidad: RENDIMIENTO', balanced: 'Calidad: EQUILIBRADA', quality: 'Calidad: ALTA' };
  for (const b of el.snd) if (b) { b.textContent = store.muted ? 'Sonido: NO' : 'Sonido: SÍ'; b.setAttribute('aria-pressed', String(!store.muted)); }
  for (const b of el.fx) if (b) { b.textContent = qualityLabels[store.quality] || qualityLabels.auto; b.setAttribute('aria-pressed', String(store.quality !== 'performance')); }
  if (el.perf) el.perf.hidden = !store.showPerf;
}
function toggleSound() {
  store.muted = !store.muted; saveStore(); sfx.init(); sfx.setMuted(store.muted); refreshSettingsButtons();
}
function toggleFx() {
  store.quality = store.quality === 'performance' ? 'quality' : 'performance';
  saveStore(); applyQuality(); syncSettingsForm();
}

function sanitizePlayerName(value) {
  return String(value || '').normalize('NFKC').replace(/[^\p{L}\p{N} _.-]/gu, '').replace(/\s+/g, ' ').trim().slice(0, 16);
}
function setBoardStatus(message, kind = '') {
  if (el.globalStatus) { el.globalStatus.textContent = message; el.globalStatus.dataset.state = kind; }
}
function renderGlobalRuns(entries) {
  if (!el.globalRuns) return;
  el.globalRuns.textContent = '';
  if (!entries.length) {
    const li = document.createElement('li'); li.className = 'board-empty'; li.textContent = 'Todavía no hay puntuaciones. ¡Sé el primero!';
    el.globalRuns.appendChild(li); return;
  }
  for (const entry of entries) {
    const li = document.createElement('li');
    const rank = document.createElement('span'); rank.className = 'board-rank'; rank.textContent = '#' + entry.rank;
    const name = document.createElement('strong'); name.className = 'board-name'; name.textContent = entry.name;
    const score = document.createElement('b'); score.className = 'board-score'; score.textContent = Number(entry.score).toLocaleString('es-ES');
    const details = document.createElement('small'); details.textContent = 'OLEADA ' + entry.wave;
    li.append(rank, name, score, details);
    el.globalRuns.appendChild(li);
  }
}
async function refreshLeaderboard() {
  if (!el.globalStatus) return;
  setBoardStatus('Conectando con el ranking global…');
  try {
    const response = await fetch('/api/leaderboard', { headers: { accept: 'application/json' }, cache: 'no-store' });
    const data = await response.json();
    if (!response.ok) {
      renderGlobalRuns([]);
      if (data.code === 'DATABASE_NOT_CONFIGURED') setBoardStatus('Falta conectar la base D1 en Cloudflare.', 'warning');
      else setBoardStatus(data.message || 'El ranking no está disponible.', 'warning');
      return;
    }
    renderGlobalRuns(Array.isArray(data.entries) ? data.entries : []);
    setBoardStatus('TOP 10 MUNDIAL · actualizado ahora', 'ok');
  } catch {
    setBoardStatus('Sin conexión: no se pudo cargar el ranking.', 'warning');
  }
}
async function submitGlobalScore(g) {
  if (el.overGlobalStatus) el.overGlobalStatus.textContent = 'Enviando puntuación al ranking mundial…';
  const name = sanitizePlayerName(store.playerName) || DEFAULT_PLAYER_NAME;
  try {
    const response = await fetch('/api/leaderboard', {
      method: 'POST',
      headers: { 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ name, score: g.score, wave: g.wave, kills: g.kills, seconds: Math.floor(g.t) })
    });
    const data = await response.json();
    if (!response.ok) {
      const message = data.code === 'DATABASE_NOT_CONFIGURED'
        ? 'El ranking global necesita terminar la configuración D1 en Cloudflare.'
        : (data.message || 'No se pudo enviar la puntuación.');
      if (el.overGlobalStatus) el.overGlobalStatus.textContent = message;
      return;
    }
    if (el.overGlobalStatus) el.overGlobalStatus.textContent = `¡Récord registrado! Puesto #${data.rank} · mejor puntuación: ${Number(data.personalBest).toLocaleString('es-ES')}`;
    await refreshLeaderboard();
  } catch {
    if (el.overGlobalStatus) el.overGlobalStatus.textContent = 'No se pudo conectar. Comprueba tu conexión e inténtalo desde el menú.';
  }
}

let settingsReturn = 'title';
function syncSettingsForm() {
  const quality = $('setQuality'), fps = $('setFpsLimit'), speed = $('setTurnSpeed');
  if (quality) quality.value = store.quality;
  if (fps) fps.value = store.fpsCap === 'auto' ? 'unlimited' : store.fpsCap;
  if (speed) speed.value = store.turnSpeed;
  if ($('setVolume')) $('setVolume').value = String(store.volume);
  if ($('setVolumeLabel')) $('setVolumeLabel').textContent = store.volume + '%';
  if ($('setShake')) $('setShake').checked = store.shake;
  if ($('setShowPerf')) $('setShowPerf').checked = store.showPerf;
}
function openSettings() {
  settingsReturn = mode === 'pause' ? 'pause' : 'title';
  mode = 'settings'; heldKeys.clear();
  syncSettingsForm(); showScreen('settings');
}
function closeSettings() {
  mode = settingsReturn;
  showScreen(settingsReturn);
}
function saveSettingsForm() {
  store.quality = $('setQuality')?.value || 'auto';
  store.fpsCap = $('setFpsLimit')?.value || '60';
  store.turnSpeed = $('setTurnSpeed')?.value || '1';
  store.volume = Math.max(0, Math.min(100, Number($('setVolume')?.value ?? 70)));
  store.shake = !!$('setShake')?.checked;
  store.showPerf = !!$('setShowPerf')?.checked;
  if (el.playerName) {
    store.playerName = sanitizePlayerName(el.playerName.value) || DEFAULT_PLAYER_NAME;
    el.playerName.value = store.playerName;
  }
  saveStore(); sfx.setMuted(store.muted); applyQuality(); closeSettings();
}
function resetSettings() {
  store.quality = 'auto'; store.fpsCap = '60'; store.turnSpeed = '1'; store.volume = 70; store.shake = true; store.showPerf = true;
  syncSettingsForm(); saveStore(); sfx.setMuted(store.muted); applyQuality();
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
    el.pulse.disabled = pct < 100;
    el.pulseState.textContent = pct >= 100 ? 'PULSO LISTO' : pct + '% CARGADO';
    hudCache.pct = pct;
  }
  const seconds = Math.floor(g.t);
  const timeText = formatTime(seconds);
  if (hudCache.time !== timeText) { el.time.textContent = timeText; hudCache.time = timeText; }
  if (hudCache.kills !== g.kills) { el.kills.textContent = String(g.kills); hudCache.kills = g.kills; }
  const threats = g.enemies.length + g.bullets.filter((b) => !b.friendly).length;
  if (hudCache.threats !== threats) { el.threats.textContent = String(threats); hudCache.threats = threats; }
  const progress = Math.min(100, Math.round((g.waveT / CFG.WAVE_TIME) * 100));
  if (hudCache.progress !== progress) {
    el.progress.style.width = progress + '%';
    el.progressText.textContent = 'OLEADA ' + g.wave + ' · ' + progress + '%';
    hudCache.progress = progress;
  }
  const boss = g.enemies.find((enemy) => enemy.type === 'boss');
  el.bossHealth.hidden = !boss;
  if (boss) {
    const bossPct = Math.max(0, Math.min(100, (boss.hp / boss.maxHp) * 100));
    el.bossFill.style.width = bossPct + '%';
    el.bossText.textContent = boss.hp + ' / ' + boss.maxHp;
  }
  const guardState = g.guardTime > 0 ? 'ACTIVA ' + g.guardTime.toFixed(1) + 's' : g.guardCooldown > 0 ? Math.ceil(g.guardCooldown) + 's' : 'Q · LISTA';
  if (hudCache.guardState !== guardState) {
    el.guardState.textContent = guardState;
    el.guard.style.setProperty('--cooldown', String(g.guardCooldown > 0 ? (1 - g.guardCooldown / CFG.GUARD_COOLDOWN) * 100 : 100));
    el.guard.classList.toggle('ready', g.guardCooldown <= 0);
    el.guard.classList.toggle('active', g.guardTime > 0);
    el.guard.disabled = g.guardCooldown > 0 || g.guardTime > 0;
    hudCache.guardState = guardState;
  }
}

function startGame() {
  if (el.playerName) { store.playerName = sanitizePlayerName(el.playerName.value) || DEFAULT_PLAYER_NAME; saveStore(); }
  sfx.init(); sfx.resume();
  game = createGame();
  clearGameplayInput();
  resetFrameClock();
  particles.length = 0; floaters.length = 0; rings.length = 0; shake = 0;
  hudCache = {};
  hideScreens();
  hud.hidden = false;
  mode = 'play';
  showBanner('OLEADA 1');
  canvas.focus({ preventScroll: true });
}
function pause(reason = 'La partida está detenida.') {
  if (mode !== 'play') return;
  mode = 'pause';
  clearGameplayInput();
  resetFrameClock();
  const reasonNode = $('pauseReason');
  if (reasonNode) reasonNode.textContent = reason;
  showScreen('pause');
  $('btnResume')?.focus({ preventScroll: true });
}
function resume() {
  if (mode !== 'pause') return;
  clearGameplayInput();
  resetFrameClock();
  hideScreens(); mode = 'play'; sfx.resume();
  canvas.focus({ preventScroll: true });
}
function toTitle() {
  hideScreens(); hud.hidden = true;
  game = createGame();
  particles.length = 0; floaters.length = 0; rings.length = 0;
  clearGameplayInput();
  resetFrameClock();
  el.best.textContent = store.best.toLocaleString('es-ES');
  renderRuns(store.runs, $('titleRuns'));
  if (el.playerName) el.playerName.value = store.playerName;
  mode = 'title';
  showScreen('title');
  refreshLeaderboard();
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
  $('overTime').textContent = formatTime(Math.floor(g.t));
  $('overBlocks').textContent = String(g.blocks);
  $('overReflections').textContent = String(g.reflections);
  $('overRecord').hidden = !record;
  renderRuns(store.runs, $('overRuns'));
  if (el.overGlobalStatus) el.overGlobalStatus.textContent = 'Enviando puntuación al ranking mundial…';
  submitGlobalScore(g);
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
for (const id of ['btnSettings', 'btnSettingsPause']) { const button = $(id); if (button) button.addEventListener('click', openSettings); }
$('btnSettingsSave')?.addEventListener('click', saveSettingsForm);
$('btnSettingsBack')?.addEventListener('click', closeSettings);
$('btnSettingsReset')?.addEventListener('click', resetSettings);
$('setVolume')?.addEventListener('input', () => { if ($('setVolumeLabel')) $('setVolumeLabel').textContent = $('setVolume').value + '%'; });
$('btnRefreshLeaderboard')?.addEventListener('click', refreshLeaderboard);
$('playerName')?.addEventListener('change', () => { store.playerName = sanitizePlayerName($('playerName').value) || DEFAULT_PLAYER_NAME; $('playerName').value = store.playerName; saveStore(); });
for (const b of el.snd) if (b) b.addEventListener('click', toggleSound);
for (const b of el.fx) if (b) b.addEventListener('click', toggleFx);
el.pulse.addEventListener('click', (e) => { e.preventDefault(); if (mode === 'play' && game.charge >= CFG.PULSE_MAX) pulseQueued = true; });
el.guard.addEventListener('click', (e) => { e.preventDefault(); if (mode === 'play' && game.guardCooldown <= 0) guardQueued = true; });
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
  const rotateDirection = (heldKeys.has('ArrowRight') || heldKeys.has('KeyD') ? 1 : 0) - (heldKeys.has('ArrowLeft') || heldKeys.has('KeyA') ? 1 : 0);
  step(g, dt, { target: rotateDirection === 0 ? aimTarget : null, rotateDirection, rotateSpeed: Number(store.turnSpeed) || 1, pulse: pulseQueued, guard: guardQueued });
  pulseQueued = false;
  guardQueued = false;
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
    case 'boss': {
      ctx.rotate(e.age * 0.42);
      poly(8, r, Math.PI / 8); fill();
      ctx.globalAlpha = 0.9 * k;
      poly(8, r * 0.66, 0); ctx.stroke();
      ctx.beginPath(); ctx.arc(0, 0, r * 0.38, 0, TAU); ctx.stroke();
      ctx.globalAlpha = 0.35 * k;
      ctx.beginPath(); ctx.arc(0, 0, r * 0.22 + Math.sin(e.age * 5) * 2, 0, TAU); ctx.fill();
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
  const visibleStars = lowFx ? 55 : mediumFx ? 82 : 110;
  for (let starIndex = 0; starIndex < visibleStars; starIndex++) {
    const st = stars[starIndex];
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
  const activeGuard = g.guardTime > 0;
  const shieldWidth = sh.hw + (activeGuard ? CFG.GUARD_EXTRA_ARC : 0);
  const shieldColor = activeGuard ? '#ffd166' : CYAN;
  arc(CFG.SHIELD_R, sh.ang, shieldWidth, activeGuard ? 32 : 26, shieldColor, activeGuard ? 0.2 : 0.12);
  arc(CFG.SHIELD_R, sh.ang, shieldWidth, 9, shieldColor, 0.98);
  arc(CFG.SHIELD_R, sh.ang, shieldWidth, 3, '#ffffff', 0.95);
  if (sh.twin) {
    arc(CFG.SHIELD_R, sh.ang + Math.PI, sh.hw * 0.75, 8, activeGuard ? '#ffd166' : '#7fa2ff', 0.9);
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
let autoRenderMs = 0, autoRenderSamples = 0, autoSlowWindows = 0, autoFastWindows = 0;
function formatTime(totalSeconds) {
  const minutes = Math.floor(totalSeconds / 60).toString().padStart(2, '0');
  const seconds = (totalSeconds % 60).toString().padStart(2, '0');
  return minutes + ':' + seconds;
}
function adaptQuality(renderMs) {
  if (store.quality !== 'auto') return;
  autoRenderMs += renderMs; autoRenderSamples++;
  if (autoRenderSamples < 90) return;
  const average = autoRenderMs / autoRenderSamples;
  autoRenderMs = 0; autoRenderSamples = 0;
  if (average > 12.5) { autoSlowWindows++; autoFastWindows = 0; }
  else if (average < 7.5) { autoFastWindows++; autoSlowWindows = 0; }
  else { autoSlowWindows = Math.max(0, autoSlowWindows - 1); autoFastWindows = Math.max(0, autoFastWindows - 1); }
  if (autoSlowWindows >= 2) {
    if (autoQuality === 'quality') autoQuality = 'balanced';
    else if (autoQuality === 'balanced') autoQuality = 'performance';
    autoDprCap = Math.max(0.9, autoDprCap - 0.15);
    autoSlowWindows = 0; applyQuality();
  } else if (autoFastWindows >= 4) {
    if (autoQuality === 'performance') autoQuality = 'balanced';
    else if (autoQuality === 'balanced') autoQuality = 'quality';
    autoDprCap = Math.min(2, autoDprCap + 0.1);
    autoFastWindows = 0; applyQuality();
  }
}
function frame(ts) {
  requestAnimationFrame(frame);
  const elapsed = lastTs > 0 ? Math.max(0, (ts - lastTs) / 1000) : FIXED_STEP;
  lastTs = ts;
  const safeElapsed = Math.min(elapsed, 0.12);
  fpsWindow += Math.min(elapsed, 0.25);

  // Simulación a 60 pasos fijos: móviles a 30 Hz y pantallas a 120 Hz
  // mantienen una velocidad de juego consistente. El exceso se descarta para
  // evitar saltos cuando el navegador se queda sin refrescar.
  if (mode === 'play' || mode === 'title' || mode === 'dying') {
    simulationAccumulator = Math.min(simulationAccumulator + safeElapsed, FIXED_STEP * 6);
    let steps = 0;
    while (simulationAccumulator >= FIXED_STEP && steps < 6) {
      if (mode === 'play' || mode === 'title') simulate(FIXED_STEP);
      if (mode === 'play' || mode === 'title' || mode === 'dying') tickFx(FIXED_STEP);
      simulationAccumulator -= FIXED_STEP;
      steps++;
    }
    if (steps === 6 && simulationAccumulator >= FIXED_STEP) simulationAccumulator = 0;
  } else {
    simulationAccumulator = 0;
  }

  if (mode === 'dying') {
    game.events.length = 0;
    if (performance.now() >= overAt) showGameOver();
  }

  // requestAnimationFrame sigue el refresco real. Ilimitado elimina el tope interno,
  // pero una página web no puede desactivar VSync ni forzar más Hz que la pantalla.
  const cap = (store.fpsCap === 'auto' || store.fpsCap === 'unlimited') ? 0 : Number(store.fpsCap);
  const renderDue = cap <= 0 || !lastRenderTs || ts - lastRenderTs >= (1000 / cap) - 0.75;
  if (renderDue) {
    const renderStart = performance.now();
    render(ts / 1000);
    const renderCost = performance.now() - renderStart;
    lastRenderTs = ts;
    fpsFrames++;
    adaptQuality(renderCost);
  }

  if (fpsWindow >= 0.5) {
    const frameMs = fpsFrames ? (fpsWindow * 1000) / fpsFrames : 0;
    const measuredFps = fpsFrames / fpsWindow;
    if (el.fps) el.fps.textContent = Math.round(measuredFps) + ' FPS';
    if (el.frame) el.frame.textContent = frameMs.toFixed(1).replace('.', ',') + ' ms';
    fpsWindow = 0; fpsFrames = 0;
  }
  if (mode === 'play') updateHud();
}

/* ---------- Arranque ---------- */
applyQuality();
refreshSettingsButtons();
syncSettingsForm();
toTitle();
requestAnimationFrame(frame);

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  window.addEventListener('load', () => { navigator.serviceWorker.register('/sw.js').catch(() => {}); });
}

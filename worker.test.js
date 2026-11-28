import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../functions/worker.js';

test('la API informa claramente si todavía no se ha conectado D1', async () => {
  const response = await worker.fetch(new Request('https://nexus.example/api/leaderboard'), { ASSETS: { fetch: () => new Response('asset') } });
  assert.equal(response.status, 503);
  const body = await response.json();
  assert.equal(body.code, 'DATABASE_NOT_CONFIGURED');
});

test('la API rechaza métodos no admitidos', async () => {
  const response = await worker.fetch(new Request('https://nexus.example/api/leaderboard', { method: 'PUT' }), {});
  assert.equal(response.status, 405);
});

test('las rutas que no son API se sirven como assets estáticos', async () => {
  const response = await worker.fetch(new Request('https://nexus.example/'), {
    ASSETS: { fetch: () => new Response('NEXUS index') }
  });
  assert.equal(await response.text(), 'NEXUS index');
});

test('una marca válida se guarda y aparece en el top global', async () => {
  let saved = null;
  const database = {
    prepare(sql) {
      let values = [];
      return {
        bind(...args) { values = args; return this; },
        async first() {
          if (sql.includes('julianday(last_submitted_at)')) return saved ? { recent: 0 } : null;
          if (sql.includes('WHERE player_name')) return saved ? { name: saved.name, score: saved.score, wave: saved.wave, kills: saved.kills, seconds: saved.seconds, updatedAt: saved.updatedAt } : null;
          if (sql.includes('COUNT(*)')) return { ahead: 0 };
          return null;
        },
        async run() {
          const [name, score, wave, kills, seconds] = values;
          if (!saved || score > saved.score) saved = { name, score, wave, kills, seconds, updatedAt: '2026-11-28T20:00:00Z' };
          return { success: true };
        },
        async all() {
          return { results: saved ? [{ name: saved.name, score: saved.score, wave: saved.wave, kills: saved.kills, seconds: saved.seconds, updatedAt: saved.updatedAt }] : [] };
        }
      };
    }
  };
  const env = { DB: database, ASSETS: { fetch: () => new Response('asset') } };
  const response = await worker.fetch(new Request('https://nexus.example/api/leaderboard', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ name: 'Piloto Ñ', score: 1250, wave: 2, kills: 12, seconds: 40 })
  }), env);
  assert.equal(response.status, 200);
  const body = await response.json();
  assert.equal(body.rank, 1);
  assert.equal(body.personalBest, 1250);
  const board = await worker.fetch(new Request('https://nexus.example/api/leaderboard'), env);
  assert.equal(board.status, 200);
  const entries = await board.json();
  assert.equal(entries.entries[0].name, 'Piloto Ñ');
});

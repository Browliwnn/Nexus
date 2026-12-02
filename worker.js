const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'no-store, max-age=0',
  'x-content-type-options': 'nosniff'
};

function json(data, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: JSON_HEADERS });
}

function cleanName(value) {
  return String(value ?? '')
    .normalize('NFKC')
    .replace(/[^\p{L}\p{N} _.-]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 16);
}

function asInt(value, min, max) {
  const n = Number(value);
  if (!Number.isSafeInteger(n) || n < min || n > max) return null;
  return n;
}

async function getLeaderboard(env) {
  if (!env.DB) return json({ ok: false, code: 'DATABASE_NOT_CONFIGURED', message: 'El ranking global todavía no está conectado a una base de datos.' }, 503);

  const { results = [] } = await env.DB.prepare(
    `SELECT player_name AS name, score, wave, kills, duration_seconds AS seconds, updated_at AS updatedAt
     FROM leaderboard
     ORDER BY score DESC, updated_at ASC
     LIMIT 10`
  ).all();

  return json({ ok: true, entries: results.map((entry, index) => ({ rank: index + 1, ...entry })) });
}

async function submitScore(request, env) {
  if (!env.DB) return json({ ok: false, code: 'DATABASE_NOT_CONFIGURED', message: 'El ranking global todavía no está conectado a una base de datos.' }, 503);

  const origin = request.headers.get('Origin');
  if (origin) {
    try {
      if (new URL(origin).origin !== new URL(request.url).origin) {
        return json({ ok: false, message: 'Origen no permitido.' }, 403);
      }
    } catch {
      return json({ ok: false, message: 'Origen no válido.' }, 403);
    }
  }

  const length = Number(request.headers.get('Content-Length') || 0);
  if (length > 2048) return json({ ok: false, message: 'Solicitud demasiado grande.' }, 413);

  let payload;
  try {
    const raw = await request.text();
    if (raw.length > 2048) return json({ ok: false, message: 'Solicitud demasiado grande.' }, 413);
    payload = JSON.parse(raw);
  } catch {
    return json({ ok: false, message: 'El envío no contiene datos válidos.' }, 400);
  }

  const name = cleanName(payload.name);
  const score = asInt(payload.score, 0, 5_000_000);
  const wave = asInt(payload.wave, 1, 500);
  const kills = asInt(payload.kills, 0, 100_000);
  const seconds = asInt(payload.seconds, 0, 21_600);

  if (!name || name.length < 2 || score === null || wave === null || kills === null || seconds === null) {
    return json({ ok: false, message: 'Revisa el alias y las estadísticas de la partida.' }, 400);
  }

  // Controles básicos de plausibilidad. El juego sigue ejecutándose en el navegador,
  // por lo que estos filtros reducen abusos, pero no sustituyen un anti-trampas completo.
  const plausibleScore = Math.max(5_000, kills * 2_200 + wave * 5_000 + seconds * 100);
  const plausibleWave = Math.floor(seconds / 16) + 2;
  if (score > plausibleScore || wave > plausibleWave) {
    return json({ ok: false, message: 'La puntuación no ha superado la validación básica.' }, 422);
  }

  const previous = await env.DB.prepare(
    `SELECT score, CASE WHEN julianday(last_submitted_at) >= julianday('now', '-15 seconds') THEN 1 ELSE 0 END AS recent
     FROM leaderboard WHERE player_name = ? COLLATE NOCASE`
  ).bind(name).first();

  if (previous?.recent) {
    return json({ ok: false, code: 'RATE_LIMITED', message: 'Espera unos segundos antes de volver a enviar una marca con este alias.' }, 429);
  }

  await env.DB.prepare(
    `INSERT INTO leaderboard (player_name, score, wave, kills, duration_seconds, updated_at, last_submitted_at)
     VALUES (?, ?, ?, ?, ?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
     ON CONFLICT(player_name) DO UPDATE SET
       score = CASE WHEN excluded.score > leaderboard.score THEN excluded.score ELSE leaderboard.score END,
       wave = CASE WHEN excluded.score > leaderboard.score THEN excluded.wave ELSE leaderboard.wave END,
       kills = CASE WHEN excluded.score > leaderboard.score THEN excluded.kills ELSE leaderboard.kills END,
       duration_seconds = CASE WHEN excluded.score > leaderboard.score THEN excluded.duration_seconds ELSE leaderboard.duration_seconds END,
       updated_at = CASE WHEN excluded.score > leaderboard.score THEN excluded.updated_at ELSE leaderboard.updated_at END,
       last_submitted_at = excluded.last_submitted_at`
  ).bind(name, score, wave, kills, seconds).run();

  const personal = await env.DB.prepare(
    `SELECT player_name AS name, score, wave, kills, duration_seconds AS seconds, updated_at AS updatedAt
     FROM leaderboard WHERE player_name = ? COLLATE NOCASE`
  ).bind(name).first();
  const position = await env.DB.prepare(
    `SELECT COUNT(*) AS ahead FROM leaderboard WHERE score > ?`
  ).bind(personal.score).first();

  return json({
    ok: true,
    improved: !previous || score > Number(previous.score),
    personalBest: personal.score,
    rank: Number(position?.ahead || 0) + 1,
    entry: personal
  });
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname === '/api/leaderboard') {
      try {
        if (request.method === 'GET') return await getLeaderboard(env);
        if (request.method === 'POST') return await submitScore(request, env);
        return json({ ok: false, message: 'Método no permitido.' }, 405);
      } catch (error) {
        console.error('Leaderboard API error:', error);
        return json({ ok: false, message: 'El ranking no está disponible en este momento.' }, 500);
      }
    }

    return env.ASSETS.fetch(request);
  }
};

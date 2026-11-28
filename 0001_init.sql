CREATE TABLE IF NOT EXISTS leaderboard (
  player_name TEXT PRIMARY KEY COLLATE NOCASE,
  score INTEGER NOT NULL CHECK (score >= 0),
  wave INTEGER NOT NULL CHECK (wave >= 1),
  kills INTEGER NOT NULL CHECK (kills >= 0),
  duration_seconds INTEGER NOT NULL CHECK (duration_seconds >= 0),
  updated_at TEXT NOT NULL,
  last_submitted_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS leaderboard_score_idx
  ON leaderboard (score DESC, updated_at ASC);

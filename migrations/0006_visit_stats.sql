-- Daily privacy-safe PV/UV tracking (salted SHA-256 IP hash only)
CREATE TABLE IF NOT EXISTS daily_visits (
  day TEXT PRIMARY KEY,
  pv INTEGER NOT NULL DEFAULT 0,
  uv INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS daily_visit_uniques (
  day TEXT NOT NULL,
  ip_hash TEXT NOT NULL,
  PRIMARY KEY (day, ip_hash)
);

CREATE INDEX IF NOT EXISTS idx_daily_visit_uniques_day ON daily_visit_uniques(day);

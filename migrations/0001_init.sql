-- Antigravity Resets Initial Schema Migration
-- Migration: 0001_init.sql
-- Note: Strict safety policy - NO DROP TABLE statements.

-- Table 1: resets (Core reset events master table)
CREATE TABLE IF NOT EXISTS resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  event_uid TEXT UNIQUE NOT NULL,
  reset_at TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'published',
  confidence TEXT NOT NULL DEFAULT 'high',
  scope TEXT NOT NULL DEFAULT 'global',
  source_type TEXT NOT NULL,
  source_url TEXT NOT NULL,
  source_author TEXT,
  summary_en TEXT NOT NULL,
  summary_zh TEXT NOT NULL,
  notified_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_resets_status_reset_at ON resets(status, reset_at DESC);
CREATE INDEX IF NOT EXISTS idx_resets_event_uid ON resets(event_uid);
CREATE INDEX IF NOT EXISTS idx_resets_created_at ON resets(created_at DESC);

-- Table 2: subscribers (Double opt-in email subscribers)
CREATE TABLE IF NOT EXISTS subscribers (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  status TEXT NOT NULL DEFAULT 'pending',
  verify_token_hash TEXT,
  unsub_token_hash TEXT NOT NULL,
  verify_expires_at TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_subscribers_status_email ON subscribers(status, email);
CREATE INDEX IF NOT EXISTS idx_subscribers_verify_token ON subscribers(verify_token_hash);
CREATE INDEX IF NOT EXISTS idx_subscribers_unsub_token ON subscribers(unsub_token_hash);

-- Table 3: tap_stats (Global tap aggregations: global_total + hour:YYYY-MM-DDTHH)
CREATE TABLE IF NOT EXISTS tap_stats (
  bucket TEXT PRIMARY KEY,
  count INTEGER NOT NULL DEFAULT 0
);

-- Table 4: tap_rate_limits (Per IP sliding minute rate limiting)
CREATE TABLE IF NOT EXISTS tap_rate_limits (
  ip_hash TEXT NOT NULL,
  minute_bucket TEXT NOT NULL,
  hits INTEGER NOT NULL DEFAULT 1,
  PRIMARY KEY (ip_hash, minute_bucket)
);

CREATE INDEX IF NOT EXISTS idx_tap_rate_limits_minute ON tap_rate_limits(minute_bucket);

-- Table 5: ingest_logs (Ingest & audit logs)
CREATE TABLE IF NOT EXISTS ingest_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  source TEXT NOT NULL,
  status TEXT NOT NULL,
  detail TEXT,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_ingest_logs_created_at ON ingest_logs(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_ingest_logs_source ON ingest_logs(source);

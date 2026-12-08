-- Key-value state store for runtime tokens (e.g., X OAuth 2.0 rotated refresh tokens)
CREATE TABLE IF NOT EXISTS system_kv (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TEXT NOT NULL DEFAULT (datetime('now'))
);

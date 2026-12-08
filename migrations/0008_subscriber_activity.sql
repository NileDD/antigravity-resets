-- Track subscriber activity: IP hash binding, visit counts, and last active timestamp
ALTER TABLE subscribers ADD COLUMN last_ip_hash TEXT DEFAULT '';
ALTER TABLE subscribers ADD COLUMN visit_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscribers ADD COLUMN last_active_at TEXT DEFAULT '';

CREATE INDEX IF NOT EXISTS idx_subscribers_ip_hash ON subscribers(last_ip_hash);

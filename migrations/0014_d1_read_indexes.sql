-- Migration 0014: Add missing indexes to prevent full table scans & slash D1 rows_read
CREATE INDEX IF NOT EXISTS idx_subscribers_last_ip_hash ON subscribers(last_ip_hash);
CREATE INDEX IF NOT EXISTS idx_ingest_logs_source_id ON ingest_logs(source, id DESC);

-- Add event_kind column to distinguish confirmed resets from planned official notices
ALTER TABLE resets ADD COLUMN event_kind TEXT NOT NULL DEFAULT 'confirmed';

CREATE INDEX IF NOT EXISTS idx_resets_kind_status
ON resets(event_kind, status, reset_at DESC);

-- Migration: Anti-spam single-resend tracking for pending double opt-in subscribers
ALTER TABLE subscribers ADD COLUMN resend_count INTEGER NOT NULL DEFAULT 0;
ALTER TABLE subscribers ADD COLUMN last_resent_at TEXT;

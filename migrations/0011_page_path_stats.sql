-- Migration: Per-page and per-locale daily PV aggregation (HKT day buckets, zero PII)
CREATE TABLE IF NOT EXISTS daily_page_views (
  day TEXT NOT NULL,
  page_path TEXT NOT NULL,
  locale TEXT NOT NULL DEFAULT 'en',
  pv INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (day, page_path)
);

CREATE INDEX IF NOT EXISTS idx_daily_page_views_day_locale ON daily_page_views(day, locale);

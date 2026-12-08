-- Track per-IP-hash visit counts, region, referer, and device in daily_visit_uniques
ALTER TABLE daily_visit_uniques ADD COLUMN hits INTEGER NOT NULL DEFAULT 1;
ALTER TABLE daily_visit_uniques ADD COLUMN country TEXT DEFAULT '';
ALTER TABLE daily_visit_uniques ADD COLUMN city TEXT DEFAULT '';
ALTER TABLE daily_visit_uniques ADD COLUMN referer TEXT DEFAULT '';
ALTER TABLE daily_visit_uniques ADD COLUMN device TEXT DEFAULT '';
ALTER TABLE daily_visit_uniques ADD COLUMN last_seen_at TEXT NOT NULL DEFAULT '';

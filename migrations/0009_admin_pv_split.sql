-- Separate admin self-visits from external visitor PV/UV
ALTER TABLE daily_visits ADD COLUMN admin_pv INTEGER NOT NULL DEFAULT 0;
ALTER TABLE daily_visit_uniques ADD COLUMN is_admin INTEGER NOT NULL DEFAULT 0;

-- Speed up all-time country/region aggregation for the homepage Visitor World Map
CREATE INDEX IF NOT EXISTS idx_dvu_country_admin ON daily_visit_uniques(is_admin, country, ip_hash);

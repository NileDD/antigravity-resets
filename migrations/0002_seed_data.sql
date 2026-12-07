-- 0002_seed_data.sql: Idempotent Seed Data for Historical Google Antigravity Resets
-- Generated automatically by scripts/import-feed.mjs
-- Total records: 8

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261021-01', '2026-10-21T21:05:00Z', 'published', 'high', 'pro_tier', 'x_rss', 'https://x.com/_mohansolo/status/2057331857755422922', '@_mohansolo', 'Permanent 3x rate limit increase rolled out for Gemini models across all paid tiers alongside a full weekly quota reset.', '全区付费层级 Gemini 速率上限永久提升至 3 倍，并同步下发本周全量配额提前刷新。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261022-01', '2026-10-22T17:00:00Z', 'published', 'high', 'global', 'x_rss', 'https://x.com/kevinhou22/status/2057680701374582790', '@kevinhou22', 'Antigravity team confirmed 3x weekly limit expansion accompanied by a full one-time quota reset across all active workspaces.', 'Antigravity 官方团队确认 3 倍周限额扩容，并伴随全网一次性配额清零重置。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261107-01', '2026-11-07T19:20:00Z', 'published', 'high', 'all_tiers', 'x_rss', 'https://x.com/_mohansolo/status/2118855362518675720', '@_mohansolo', 'Weekend building boost: resetting everyone''s Gemini and Argon quota on Antigravity across all tiers.', '周末算力充能：Antigravity 全体用户的 Gemini 与 Argon 额度同步全量重置完成。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261114-01', '2026-11-14T16:45:00Z', 'published', 'high', 'global', 'x_rss', 'https://x.com/_mohansolo/status/2121380918355234957', '@_mohansolo', 'Celebrating a week of relentless shipping by resetting everyone''s Gemini quota on Antigravity for swarm workflows.', '庆祝团队连续高频发版，Antigravity 全员 Gemini 额度完成全量刷新，加速开发者智能体工作流。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261117-01', '2026-11-17T23:38:00Z', 'published', 'high', 'all_tiers', 'x_rss', 'https://x.com/_mohansolo/status/2122836883877347836', '@_mohansolo', 'In honor of Antigravity turning 1, global quota reset deployed for everyone across all models.', 'Antigravity 一周年官方庆典：全模型、全用户配额同步全量重置！')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261121-01', '2026-11-21T20:15:00Z', 'published', 'high', 'global', 'x_rss', 'https://x.com/_mohansolo/status/2124070033534161407', '@_mohansolo', 'Reset everyone''s Gemini quota on Antigravity; caching improvements boost effective quota throughput by 22%.', '全员 Gemini 额度清零重置，结合上下文缓存大幅提升 22% 实际可用吞吐量。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261126-01', '2026-11-26T07:19:24Z', 'published', 'high', 'all_tiers', 'x_rss', 'https://x.com/_mohansolo/status/2125851902009311306', '@_mohansolo', 'Thanksgiving celebration: resetting Gemini quota for all Antigravity users worldwide.', '感恩节全员特别重置：全球所有 Antigravity 用户的 Gemini 配额已完全重置并恢复上限。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

INSERT INTO resets (event_uid, reset_at, status, confidence, scope, source_type, source_url, source_author, summary_en, summary_zh)
VALUES ('evt-20261201-01', '2026-12-01T06:19:00Z', 'published', 'high', 'all_tiers', 'x_rss', 'https://x.com/_mohansolo/status/2127648858826223888', '@_mohansolo', 'Resetting Gemini quota on Antigravity for all users as legacy models (Gemini 3.8 Flash, Argon) retire to consolidate capacity around Neon.', 'Varun Mohan 宣布面向全员重置 Antigravity Gemini 配额，同时下线 Gemini 3.8 Flash 与 Argon 等旧模型，将算力集中至 Neon 等主力模型。')
ON CONFLICT(event_uid) DO UPDATE SET
  reset_at = excluded.reset_at,
  status = excluded.status,
  confidence = excluded.confidence,
  scope = excluded.scope,
  source_type = excluded.source_type,
  source_url = excluded.source_url,
  source_author = excluded.source_author,
  summary_en = excluded.summary_en,
  summary_zh = excluded.summary_zh;

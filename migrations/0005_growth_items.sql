-- Growth & PR tracking table for /admin operations console
CREATE TABLE IF NOT EXISTS growth_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  kind TEXT NOT NULL, -- 'pr' | 'post'
  platform TEXT NOT NULL,
  title TEXT NOT NULL,
  url TEXT NOT NULL DEFAULT '',
  status TEXT NOT NULL DEFAULT 'pending', -- 'merged' | 'open' | 'closed' | 'published' | 'pending'
  notes TEXT DEFAULT '',
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);

CREATE INDEX IF NOT EXISTS idx_growth_kind_status ON growth_items(kind, status);

INSERT OR IGNORE INTO growth_items (id, kind, platform, title, url, status, notes) VALUES
  (1, 'pr', 'GitHub', 'MichaelZelbel/awesome-antigravity #74', 'https://github.com/MichaelZelbel/awesome-antigravity/pull/74', 'merged', '48 Stars'),
  (2, 'pr', 'GitHub', 'wllzhang/awesome-antigravity-tools #8', 'https://github.com/wllzhang/awesome-antigravity-tools/pull/8', 'merged', '6 Stars · 严格收录'),
  (3, 'pr', 'GitHub', 'ZhangYu-zjut/awesome-Antigravity #18', 'https://github.com/ZhangYu-zjut/awesome-Antigravity/pull/18', 'open', '161 Stars'),
  (4, 'pr', 'GitHub', 'ilyassbourass/awesome-antigravity #3', 'https://github.com/ilyassbourass/awesome-antigravity/pull/3', 'open', 'Essential Tools'),
  (5, 'post', 'V2EX', '分享创造 / 程序员：Antigravity 全球配额重置监测 + Saint Varun 祈愿', '', 'pending', '待发布'),
  (6, 'post', 'LINUX DO', '开发调优：开源监测站 + 邮件/RSS 提醒', '', 'pending', '待发布'),
  (7, 'post', 'Reddit', 'r/GoogleAntigravity：Open-source quota reset tracker', '', 'pending', '待发布'),
  (8, 'post', 'Hacker News', 'Show HN: Antigravity Resets', '', 'pending', '待发布');

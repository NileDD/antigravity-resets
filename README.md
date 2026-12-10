# Antigravity Resets

[![Antigravity Reset](https://reset-antigravity.com/api/badge.svg)](https://reset-antigravity.com)
[![CI Quality Gate](https://github.com/NileDD/antigravity-resets/actions/workflows/ci.yml/badge.svg)](https://github.com/NileDD/antigravity-resets/actions/workflows/ci.yml)
[![CD Production Deploy](https://github.com/NileDD/antigravity-resets/actions/workflows/deploy.yml/badge.svg)](https://github.com/NileDD/antigravity-resets/actions/workflows/deploy.yml)

Real-time **Google Antigravity** global quota reset observatory, verified evidence timeline, 90-day cadence pulse, and instant alert dispatcher.

- **Live Observatory**: [English (reset-antigravity.com)](https://reset-antigravity.com/) · [简体中文 (reset-antigravity.com/zh/)](https://reset-antigravity.com/zh/)
- **RSS Feed**: [`/feed.xml`](https://reset-antigravity.com/feed.xml) · [`/zh/feed.xml`](https://reset-antigravity.com/zh/feed.xml)
- **Public Telemetry JSON**: [`/api/resets`](https://reset-antigravity.com/api/resets?limit=20)

## Embed Live Reset Badge

Add the live reset status badge to your GitHub `README.md` or developer dashboard:

```markdown
[![Antigravity Reset](https://reset-antigravity.com/api/badge.svg)](https://reset-antigravity.com)
```

## Public Endpoints

| Endpoint | Description |
| --- | --- |
| `GET /api/resets?limit=50` | Published reset events, median interval, projected window & 26-week heatmap data |
| `GET /api/badge.svg` | Dynamic SVG status badge showing elapsed time since the latest confirmed reset |
| `GET /feed.xml` / `/zh/feed.xml` | Standard RSS 2.0 feed for Discord, Slack, Raycast, or RSS readers |
| `GET /api/tap` | Global "Tap for Reset" counter stats |

## Tech Stack

- **Frontend**: Astro + Tailwind CSS v4 (OpenStatus-inspired dual-theme UI)
- **Backend & Cron**: Cloudflare Workers + D1 (SQLite) + Workers AI
- **Notifications**: Resend (Double Opt-In Email), X (Twitter), Telegram

## License

- Source code: MIT
- Reset dataset & telemetry: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)

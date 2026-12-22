# AGY-reset Project Engineering Rules

## 1. Data Integrity & Timestamp Provenance (Zero-Fabrication)
- **Never use `new Date()` as a fallback event timestamp for auto-published records.** If a scraper cannot extract a verified timestamp from the source or decode it from an X Snowflake status ID (`(BigInt(tweetId) >> 22n) + 1288834974657n`), either discard the candidate or store it as `status = 'pending'` for manual review.
- **Never fabricate placeholder metrics or source URLs.** Use `—` / loading skeletons before API hydration, verify every seeded tweet URL/timestamp against Snowflake math, and deduplicate cross-source events by tweet status ID (`%status/<id>%`) before falling back to time-proximity checks.
- **Never fake API success.** If an external dispatch (e.g., Resend email) is unconfigured or returns non-2xx, return an explicit `502`/`503` error and surface it honestly in the UI.

## 2. Frontend-Backend Contract & Framework Invariants
- **Single source of truth for API payloads:** All client hydration in `src/components/` must consume `/api/resets` via `src/lib/telemetry-client.ts` (`data.items`, `data.latest`, `data.stats`), never ad-hoc field names like `data.history`.
- **Astro script rule:** Never combine `define:vars` with ES `import` inside the same `<script>` tag (triggers `SyntaxError: Cannot use import statement outside a module`). Pass server values via `data-*` attributes on the section root element instead.
- **Tailwind CSS v4 dark mode:** Keep `@custom-variant dark (&:where(.dark, .dark *));` in `src/styles/global.css` so `dark:` utilities follow `html.dark`/`html.light` rather than OS `prefers-color-scheme`.

## 3. Pre-Deploy & Post-Deploy Verification
- Before deploying, run `pnpm run build && npx tsc --noEmit`, `(cd workers/ingest && npx tsc --noEmit)`, and `node --test tests/*.test.mjs`.
- After deploying to Cloudflare Workers, verify live `/api/resets`, `/api/badge.svg`, `/zh/`, and `/` for 0 console errors, accurate latest timestamp, and both dark/light themes.

## 4. GitHub PR、CI/CD 与中英双语提交规范
- **走 GitHub PR 发布（人工把关合并 + 自动化新闻例外边界）**：涉及仓库代码的正式上线，不直接绕过流程手推生产环境。统一从 `main` 拉新分支 → 推送到 `origin` → 创建 PR → 等 `CI Quality Gate` 跑绿 → **由用户亲自在 GitHub 点击 Merge**（自动触发 `CD Production Deploy` 完成构建、D1 远程迁移、主站与采集器部署及冒烟校验）。
  - **唯一自动合并例外**：仅限无人值守官方热点自动运营分支（命名必须严格符合 `auto/news-*`），在本地 `qa-gatekeeper` 全检通过且 GitHub `CI Quality Gate` 100% 全绿后，允许自动化流程执行 `gh pr merge --squash` 完成上线并立即通过 `POST /api/admin/ops-notify` 发邮件通知站长；其他所有人工研发改动（`feat/*`、`fix/*`、`docs/*`、`ci/*` 等）仍严格维持人工点击 Merge，未经用户明确要求绝不代点 `gh pr merge`。
- **中英双语提交规范**：所有 Git Commit 信息以及 PR 标题、描述，必须使用**中英双语**编写，方便双方快速核对。
- **测试基线**：每次修改后确保 `pnpm run build`、`npx tsc --noEmit`、`(cd workers/ingest && npx tsc --noEmit)` 以及 `node --test tests/*.test.mjs` 全部通过。

## 5. 密钥隔离与隐私统计规范
- **本地密钥仅存 `.dev.vars`**：站点密码、Token（如 `ADMIN_TOKEN`）及资源 ID 备忘统一存放在本地 `.dev.vars`（权限 `600`，已被 `.gitignore` 忽略），**严禁将明文密钥提交到 Git**。
- **访客与订阅者隐私埋点约束**：
  - 严禁存储用户明文 IP，统一使用加盐 SHA-256 哈希（后台展示前 8 位作为匿名访客编号）。
  - 每日统计（`daily_visits`、`daily_visit_uniques`）按**香港时间（`Asia/Hong_Kong`, UTC+8）**分日，`/admin` 页面时间统一按 HKT 展示。
  - 仅统计真实浏览器页面访问（携带 `X-Agy-Pageview: 1`，过滤脚本与爬虫 UA），通过 `X-Agy-Ref` 保留真实 `document.referrer` / `utm_source`，并通过 `X-Agy-Admin` 将站长本人访问单独计入 `admin_pv` / `is_admin = 1`。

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

#!/usr/bin/env node
/**
 * Zero-Token Adaptive Varun Mohan (@_mohansolo) Reset Sentinel Gate
 *
 * Scheduled every 30 minutes (`CRON_TZ=Asia/Shanghai *\/30 * * * *`).
 * Uses pure Node.js + local standalone Chrome (`x-poster.mjs search`, $0 API cost, 0 LLM tokens)
 * to dynamically adjust scan frequency based on time since the last confirmed Antigravity reset:
 *   - 0 ~ 3.5 days (< 84h) since last reset: scan every 2 hours (even HKT hours at :00)
 *   - >= 3.5 days (reset window approaching):
 *       * Daytime (09:00 ~ 22:59 HKT): scan every 1 hour (top of hour :00)
 *       * Night sleep peak (23:00 ~ 08:59 HKT): scan every 30 minutes (:00 and :30)
 *
 * On silent no-trigger ticks -> appends 1-line heartbeat log and exits 0 (ZERO LLM tokens).
 * On verified new official reset tweet from @_mohansolo / @antigravity / @kevinhou22 / @_anshulr:
 *   1. Immediately updates live website D1 + broadcasts subscriber emails (Resend -> Brevo failover)
 *      via `scripts/ops-live-update.mjs reset --file ... --notify`
 *   2. Immediately wakes `agentapi new-conversation --model=flash` to finish the remaining combo:
 *      5-locale live banner + 2x Douyin cards & copy + X API v2 image post + URL self-reply + ops email.
 *
 * Usage:
 *   node scripts/varun-sentinel-gate.mjs [--dry-run] [--force] [--now <ISO>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const LEDGER_PATH = path.join(ROOT_DIR, 'ops', 'news-ledger.json');
const LOG_PATH = path.join(ROOT_DIR, 'ops', 'reports', 'varun-sentinel.log');
const STATE_PATH = path.join(ROOT_DIR, 'ops', 'reports', 'varun-sentinel-state.json');
const RESET_PAYLOAD_PATH = path.join(ROOT_DIR, 'ops', 'social-queue', '_varun-sentinel-reset.json');
const X_POSTER_BIN = '/Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs';
const OPS_NOTIFY_BIN = '/Users/dztb/.gemini/config/tools/x-chrome-poster/send-ops-notify.mjs';
const LIVE_UPDATE_BIN = path.join(ROOT_DIR, 'scripts', 'ops-live-update.mjs');

const RESETS_API_URL = process.env.AGY_RESETS_URL || 'https://reset-antigravity.com/api/resets?limit=3';
const AGY_BASE_URL = (process.env.AGY_BASE_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');
const DEV_VARS_PATH = path.join(ROOT_DIR, '.dev.vars');
const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
const TWITTER_EPOCH = 1288834974657n;
const TRIGGERED_RETENTION_MS = 72 * 3600000;

export const HIGH_ALERT_THRESHOLD_HOURS = 84; // 3.5 days
export const MAX_TWEET_AGE_HOURS = 48;
export const DEDUP_PROXIMITY_HOURS = 6;
export const OFFICIAL_RESET_HANDLES = new Set(['_mohansolo', 'antigravity', 'kevinhou22', '_anshulr']);
export const VARUN_SEARCH_QUERY = 'from:_mohansolo OR from:antigravity OR from:kevinhou22 OR from:_anshulr';

const NEGATIVE_PATTERNS = [
  /when\s+will.*reset/i,
  /did\s+it\s+reset\??/i,
  /waiting\s+for.*reset/i,
  /still\s+no\s+reset/i,
  /out\s+of\s+quota/i,
  /\bgit\s+reset\b/i,
  /\bpassword\s+reset\b/i,
  /\breset\s+(?:my\s+)?password\b/i,
  /\breset\s+zoom\b/i,
  /\bzoom\s+reset\b/i
];

const STRONG_RESET_PATTERNS = [
  /reset(?:ting|s|ted)?\s+[\w\s'’-]{0,36}(?:quota|limit)/i,
  /(?:quota|limit)s?\s+(?:have\s+been\s+|are\s+|is\s+)?(?:reset|restored|refilled|replenished)/i,
  /holiday\s+reset/i,
  /banked\s+reset/i,
  /resets?\s+(?:rolling\s+out|are\s+live|is\s+live|triggered|back)/i,
  /quota\s+reset/i
];

const PLANNED_PATTERNS = [
  /\b(will\s+reset|will\s+be\s+reset(?:ting)?|scheduled\s+(?:for|to)|planned\s+(?:reset|maintenance)|upcoming\s+(?:reset|maintenance)|starting\s+(?:soon|tomorrow|at)|next\s+week)\b/i
];

const GLOBAL_SCOPE_PATTERNS = [
  /\b(all\s+(?:users?|gemini|antigravity)|everyone(?:'s)?|global(?:ly)?|all\s+tiers?|free\s+and\s+pro)\b/i,
  /全员|全部用户|全球|所有用户/
];

const PRO_ONLY_SCOPE_PATTERNS = [
  /\b(pro\s+(?:tier|users?|subscribers?|plan|only)|only\s+(?:for\s+)?pro|ai\s+pro\b|banked\s+reset)\b/i
];

export function detectResetScope(text) {
  const input = String(text || '');
  if (GLOBAL_SCOPE_PATTERNS.some((re) => re.test(input))) return 'global';
  if (PRO_ONLY_SCOPE_PATTERNS.some((re) => re.test(input))) return 'pro_tier';
  return 'global';
}

/**
 * Build macOS caffeinate wrapper plan so Mac stays awake for the full async agentapi window.
 */
export function buildCaffeinatedAgentApiPlan(args, platform = process.platform) {
  if (platform === 'darwin') {
    return {
      keepAliveCmd: 'caffeinate',
      keepAliveArgs: ['-i', '-t', '600'],
      execCmd: 'caffeinate',
      execArgs: ['-i', '-t', '600', 'agentapi', ...args]
    };
  }
  return {
    keepAliveCmd: null,
    keepAliveArgs: [],
    execCmd: 'agentapi',
    execArgs: [...args]
  };
}

function spawnAgentApiWithCaffeinate(args, opts = {}) {
  const plan = buildCaffeinatedAgentApiPlan(args);
  if (plan.keepAliveCmd) {
    try {
      const keepAlive = spawn(plan.keepAliveCmd, plan.keepAliveArgs, {
        detached: true,
        stdio: 'ignore'
      });
      keepAlive.unref();
    } catch {
      // Non-fatal: still run wrapped execCmd
    }
  }
  return spawnSync(plan.execCmd, plan.execArgs, {
    encoding: 'utf8',
    timeout: 30000,
    ...opts
  });
}

function pruneTriggeredTweets(rawMap, nowMs = Date.now()) {
  const out = {};
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return out;
  for (const [id, entry] of Object.entries(rawMap)) {
    const atMs = entry?.at ? Date.parse(entry.at) : NaN;
    if (/^\d{15,22}$/.test(id) && Number.isFinite(atMs) && nowMs - atMs <= TRIGGERED_RETENTION_MS) {
      out[id] = entry;
    }
  }
  return out;
}

function loadAdminToken() {
  if (process.env.ADMIN_TOKEN && process.env.ADMIN_TOKEN.trim()) {
    return process.env.ADMIN_TOKEN.trim();
  }
  try {
    if (!fs.existsSync(DEV_VARS_PATH)) return '';
    const match = fs.readFileSync(DEV_VARS_PATH, 'utf8').match(/^ADMIN_TOKEN=(.+)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch {
    return '';
  }
}

export async function fetchCloudDispatch(
  eventUid,
  { baseUrl = AGY_BASE_URL, adminToken = loadAdminToken(), fetchImpl = fetch } = {}
) {
  if (!adminToken || !eventUid) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const url = `${baseUrl.replace(/\/+$/, '')}/api/admin/cloud-dispatch?event_uid=${encodeURIComponent(eventUid)}`;
    const res = await fetchImpl(url, {
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        Accept: 'application/json'
      }
    });
    if (!res.ok) return null;
    const data = await res.json();
    return data?.found && data?.dispatch ? data.dispatch : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function postCloudDispatchAction(
  eventUid,
  action,
  extra = {},
  { baseUrl = AGY_BASE_URL, adminToken = loadAdminToken(), fetchImpl = fetch } = {}
) {
  if (!adminToken || !eventUid || !action) return { ok: false, status: 0, data: null };
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const res = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/api/admin/cloud-dispatch/action`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify({ action, eventUid, ...extra })
    });
    const data = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data };
  } catch {
    return { ok: false, status: 0, data: null };
  } finally {
    clearTimeout(timer);
  }
}

export function buildSentinelAgentPrompt({ detected, hktIso, cloudDispatch = null, liveUpdateOut = '' }) {
  // 1. Mac online handoff claimed from Cloud (`awaiting_mac` -> `mac_claimed`)
  if (cloudDispatch && (cloudDispatch.status === 'awaiting_mac' || cloudDispatch.status === 'mac_claimed')) {
    return [
      `URGENT FLAGSHIP LOCAL BREAKING RESET (CLAIMED FROM ONLINE CLOUD HANDOFF: ${hktIso})!`,
      `Working directory: /Users/dztb/Desktop/AGY-reset.`,
      ``,
      `Cloud ALREADY inserted the D1 record (ID #${cloudDispatch.resetId ?? '?'}, scope=${cloudDispatch.scope || detected.scope}), broadcasted subscriber emails (${cloudDispatch.emailCount ?? 0}), and purged edge cache.`,
      `CRITICAL: NEVER pass --notify to ops-live-update.mjs (subscriber emails were ALREADY sent by Cloud).`,
      ``,
      `Verified Official Reset Tweet:`,
      `- Author: ${detected.authorHandle}`,
      `- URL: ${detected.url}`,
      `- Exact Snowflake UTC: ${detected.resetAt}`,
      `- Event Kind: ${detected.eventKind} | Scope: ${detected.scope}`,
      `- Verbatim Text: ${detected.text}`,
      ``,
      `Complete the flagship local 5-step combo immediately (NO PR / NO git edits / NO built-in browser):`,
      `1. Hot-update the 5-locale (en, zh, zh-Hant, ja, ko) top watch banner via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs banner --file /Users/dztb/Desktop/AGY-reset/ops/social-queue/_live-banner.json. ALSO refine summary_en and summary_zh in /Users/dztb/Desktop/AGY-reset/ops/social-queue/_varun-sentinel-reset.json and backfill D1 via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs reset --file /Users/dztb/Desktop/AGY-reset/ops/social-queue/_varun-sentinel-reset.json --update (NEVER pass --notify).`,
      `2. Render 2x Retina social & Douyin bundle (x-shot.png, douyin-01-cover.png, douyin-02-guide.png, copy.md; 0 URLs in Douyin caption; fan-group <= 200 chars; no TikTok) into /Users/dztb/Desktop/AGY-reset/ops/social-queue/YYYY-MM-DD-reset-${detected.tweetId.slice(-6)}/ via node /Users/dztb/Desktop/AGY-reset/scripts/ops-render-social.mjs.`,
      `3. Write <=280 char, 0-URL main tweet to <dir>/x-post.txt and publish WITH x-shot.png via official X API v2: node /Users/dztb/Desktop/AGY-reset/scripts/ops-x-api-post.mjs post --text-file <dir>/x-post.txt --image <dir>/x-shot.png (if X API fails, fall back cleanly to free text-only x-poster.mjs post). Immediately post the 1st FREE self-reply containing https://reset-antigravity.com and ${detected.url} via node /Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs reply --url <xUrl> --text "...".`,
      `4. Record fingerprint reset:x-status-${detected.tweetId} via node /Users/dztb/Desktop/AGY-reset/scripts/ops-news-check.mjs --record-post --channel breaking --slug reset-${detected.tweetId.slice(-6)} --title "..." --x-url <xUrl> --source-url ${detected.url} --douyin-path "ops/social-queue/..." --fingerprint "reset:x-status-${detected.tweetId}", then send the Chinese breaking war-room report email to zixiagdai@gmail.com via node /Users/dztb/.gemini/config/tools/x-chrome-poster/send-ops-notify.mjs.`,
      `5. Mark flagship completion in Cloud D1: node /Users/dztb/Desktop/AGY-reset/scripts/mac-ops-heartbeat.mjs --complete ${detected.eventUid} --x-url <xUrl> --douyin-path "ops/social-queue/..."`
    ].join('\n');
  }

  // 2. Cloud already took over while Mac was offline -> non-urgent catch-up only
  if (cloudDispatch) {
    const replyLine = cloudDispatch.xUrl
      ? `2. Post the 1st FREE URL self-reply to the cloud main tweet (${cloudDispatch.xUrl}) containing https://reset-antigravity.com and ${detected.url} via: node /Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs reply --url ${cloudDispatch.xUrl} --text "...".`
      : `2. Cloud did not record an xUrl (xError: ${cloudDispatch.xError || 'none'}). Skip self-reply (do NOT post a duplicate paid main tweet unless explicitly requested).`;

    return [
      `NON-URGENT CATCH-UP FOR CLOUD-CLOSED RESET (${hktIso})!`,
      `Working directory: /Users/dztb/Desktop/AGY-reset.`,
      ``,
      `Cloud workers/ingest ALREADY completed DB insert, scope=${cloudDispatch.scope || detected.scope}, subscriber emails (${cloudDispatch.emailCount ?? 0}), 5-locale watch banner (${cloudDispatch.bannerUpdated ? 'updated' : 'skipped'}), cache purge, X 0-URL main tweet (${cloudDispatch.xUrl || 'none'}), and Chinese breaking email.`,
      `DO NOT re-post an X main tweet, DO NOT re-blast subscriber emails, DO NOT overwrite the 5-locale banner, and DO NOT send a duplicate breaking war-room email.`,
      ``,
      `Verified Official Reset Tweet:`,
      `- Author: ${detected.authorHandle}`,
      `- URL: ${detected.url}`,
      `- Exact Snowflake UTC: ${detected.resetAt}`,
      `- Event Kind: ${detected.eventKind} | Scope: ${detected.scope}`,
      `- Verbatim Text: ${detected.text}`,
      ``,
      `Complete ONLY the local non-urgent catch-up steps (NO PR / NO git edits / NO built-in browser):`,
      `1. Render 2x Retina social & Douyin bundle (x-shot.png, douyin-01-cover.png, douyin-02-guide.png, copy.md; 0 URLs in Douyin caption; fan-group <= 200 chars; no TikTok) into /Users/dztb/Desktop/AGY-reset/ops/social-queue/YYYY-MM-DD-reset-${detected.tweetId.slice(-6)}/ via node /Users/dztb/Desktop/AGY-reset/scripts/ops-render-social.mjs.`,
      replyLine,
      `3. Record fingerprint reset:x-status-${detected.tweetId} via node /Users/dztb/Desktop/AGY-reset/scripts/ops-news-check.mjs --record-post --channel breaking --slug reset-${detected.tweetId.slice(-6)} --title "..." --x-url ${cloudDispatch.xUrl || detected.url} --source-url ${detected.url} --douyin-path "ops/social-queue/..." --fingerprint "reset:x-status-${detected.tweetId}".`,
      `4. Mark catch-up complete in Cloud D1: node /Users/dztb/Desktop/AGY-reset/scripts/mac-ops-heartbeat.mjs --catchup-done ${detected.eventUid} --douyin-path "ops/social-queue/..."`
    ].join('\n');
  }

  return [
    `URGENT BREAKING RESET TRIGGERED BY VARUN SENTINEL (${hktIso})!`,
    `Working directory: /Users/dztb/Desktop/AGY-reset.`,
    ``,
    `Verified Official Reset Tweet:`,
    `- Author: ${detected.authorHandle}`,
    `- URL: ${detected.url}`,
    `- Exact Snowflake UTC: ${detected.resetAt}`,
    `- Event Kind: ${detected.eventKind} | Scope: ${detected.scope}`,
    `- Verbatim Text: ${detected.text}`,
    ``,
    `Step A (Live Website Reset + Subscriber Email Blast) Result:`,
    liveUpdateOut,
    ``,
    `Complete the remaining breaking-news 4-step workflow immediately (NO PR / NO git edits / NO built-in browser):`,
    `1. Hot-update the 5-locale (en, zh, zh-Hant, ja, ko) top watch banner celebrating this live reset via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs banner --file /Users/dztb/Desktop/AGY-reset/ops/social-queue/_live-banner.json. ALSO refine summary_en and summary_zh (capturing key details like unchanged weekly timers / featured models, with zero relative words like "just now"/"刚刚") in /Users/dztb/Desktop/AGY-reset/ops/social-queue/_varun-sentinel-reset.json and backfill the live D1 record via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs reset --file /Users/dztb/Desktop/AGY-reset/ops/social-queue/_varun-sentinel-reset.json --update (NEVER pass --notify).`,
    `2. Render 2x Retina social & Douyin bundle (x-shot.png, douyin-01-cover.png, douyin-02-guide.png, copy.md; 0 URLs in Douyin caption; fan-group <= 200 chars; no TikTok) into /Users/dztb/Desktop/AGY-reset/ops/social-queue/YYYY-MM-DD-reset-${detected.tweetId.slice(-6)}/ via node /Users/dztb/Desktop/AGY-reset/scripts/ops-render-social.mjs.`,
    `3. Write <=280 char, 0-URL main tweet to <dir>/x-post.txt and publish WITH x-shot.png via official X API v2: node /Users/dztb/Desktop/AGY-reset/scripts/ops-x-api-post.mjs post --text-file <dir>/x-post.txt --image <dir>/x-shot.png (if X API fails, fall back cleanly to free text-only x-poster.mjs post). Immediately post the 1st self-reply containing https://reset-antigravity.com and ${detected.url} via FREE node /Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs reply --url <xUrl> --text "...".`,
    `4. Record fingerprint reset:x-status-${detected.tweetId} via node /Users/dztb/Desktop/AGY-reset/scripts/ops-news-check.mjs --record-post --channel breaking --slug reset-${detected.tweetId.slice(-6)} --title "..." --x-url <xUrl> --source-url ${detected.url} --douyin-path "ops/social-queue/..." --fingerprint "reset:x-status-${detected.tweetId}", then send the Chinese breaking war-room report email to zixiagdai@gmail.com via node /Users/dztb/.gemini/config/tools/x-chrome-poster/send-ops-notify.mjs.`
  ].join('\n');
}

export function resolveEffectiveLiveSnapshot(live, state) {
  if (live && !live.error && live.latestResetAt) {
    return {
      latestResetAt: live.latestResetAt,
      knownResetUrls: Array.isArray(live.knownResetUrls) ? live.knownResetUrls : [],
      usedCachedFallback: false
    };
  }
  return {
    latestResetAt: state?.lastKnownResetAt || null,
    knownResetUrls: Array.isArray(state?.lastKnownUrls) ? state.lastKnownUrls : [],
    usedCachedFallback: Boolean(state?.lastKnownResetAt)
  };
}

export function getHktClock(nowDate = new Date()) {
  const shifted = new Date(nowDate.getTime() + HKT_OFFSET_MS);
  return {
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    hktIso: shifted.toISOString().replace(/\.\d{3}Z$/, '+08:00')
  };
}

export function snowflakeToIso(tweetId) {
  const idStr = String(tweetId || '').trim();
  if (!/^\d{15,22}$/.test(idStr)) return null;
  const ms = Number((BigInt(idStr) >> 22n) + TWITTER_EPOCH);
  if (!Number.isFinite(ms) || ms < Date.parse('2020-01-01T00:00:00Z')) return null;
  return new Date(ms).toISOString();
}

/**
 * Strip X search card DOM header prefixes (e.g. "Varun Mohan @_mohansolo 4m ")
 * and trailing " Show more" suffixes from captured tweet text.
 */
export function cleanCapturedTweetText(rawText) {
  let cleaned = String(rawText || '').replace(/\s+/g, ' ').trim();
  cleaned = cleaned.replace(
    /^(?:[^@]{1,50}?\s+)?@[A-Za-z0-9_]{1,20}\s+(?:[·•-]\s*)?(?:\d+\s*[smhdw]\b|(?:Jan|Feb|Mar|Apr|May|Jun|Jul|Aug|Sep|Oct|Nov|Dec)[a-z]*\s+\d{1,2}(?:,\s*\d{4})?)\s*(?:[·•-]\s*)?/i,
    ''
  );
  cleaned = cleaned.replace(/\s+Show more$/i, '').trim();
  return cleaned;
}

/**
 * Clean tweet text and truncate on a clean word boundary with an ellipsis.
 */
export function formatResetQuoteSnippet(rawText, maxLen = 220) {
  const cleaned = cleanCapturedTweetText(rawText).replace(/"/g, "'");
  if (cleaned.length <= maxLen) return cleaned;
  const slice = cleaned.slice(0, maxLen);
  const lastSpace = slice.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(maxLen * 0.6) ? slice.slice(0, lastSpace) : slice;
  return `${cut.replace(/[,;:\-–—\s]+$/, '')}…`;
}

/**
 * Evaluate whether this 30-minute tick should actively scan X for Varun's reset tweets.
 */
export function evaluateSentinelCadence({
  nowDate = new Date(),
  latestResetAt = null,
  force = false
} = {}) {
  const clock = getHktClock(nowDate);
  const nowMs = nowDate.getTime();
  const latestMs = latestResetAt ? Date.parse(latestResetAt) : NaN;
  const hoursSinceReset = Number.isFinite(latestMs)
    ? Math.round(((nowMs - latestMs) / 3600000) * 100) / 100
    : null;

  const isTopOfHour = clock.minute < 15;
  const isEvenHour = clock.hour % 2 === 0;
  const isNightSleepWindow = clock.hour >= 23 || clock.hour < 9;
  const inHighAlertWindow = hoursSinceReset === null || hoursSinceReset >= HIGH_ALERT_THRESHOLD_HOURS;

  let mode;
  let shouldScan;
  let reason;

  if (force) {
    mode = inHighAlertWindow
      ? (isNightSleepWindow ? 'night_high_alert_30m' : 'day_alert_60m')
      : 'cooldown_2h';
    shouldScan = true;
    reason = 'forced_run';
  } else if (!inHighAlertWindow) {
    mode = 'cooldown_2h';
    shouldScan = isEvenHour && isTopOfHour;
    reason = shouldScan ? 'cooldown_even_hour_tick' : 'cooldown_skip_sub_2h_tick';
  } else if (isNightSleepWindow) {
    mode = 'night_high_alert_30m';
    shouldScan = true;
    reason = 'night_high_alert_30m_tick';
  } else {
    mode = 'day_alert_60m';
    shouldScan = isTopOfHour;
    reason = shouldScan ? 'day_alert_hourly_tick' : 'day_alert_skip_half_hour';
  }

  return {
    shouldScan,
    mode,
    reason,
    inHighAlertWindow,
    isNightSleepWindow,
    hoursSinceReset,
    hkt: clock
  };
}

/**
 * Inspect live X search results and return the highest-priority verified new official reset tweet,
 * or null if nothing new and confirmed/planned is present.
 */
export function detectOfficialResetTweet(items, {
  latestResetAt = null,
  seenFingerprints = [],
  knownResetUrls = [],
  nowMs = Date.now()
} = {}) {
  if (!Array.isArray(items) || items.length === 0) return null;

  const seenSet = new Set(seenFingerprints.map((s) => String(s || '').trim()));
  const knownStatusIds = new Set();
  for (const u of knownResetUrls) {
    const m = String(u || '').match(/status\/(\d{15,22})/);
    if (m) knownStatusIds.add(m[1]);
  }
  const latestResetMs = latestResetAt ? Date.parse(latestResetAt) : NaN;

  const matches = [];

  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const handle = String(raw.authorHandle || '').trim().replace(/^@+/, '').toLowerCase();
    if (!OFFICIAL_RESET_HANDLES.has(handle)) continue;

    const tweetId = String(raw.tweetId || '').trim()
      || (String(raw.url || '').match(/status\/(\d{15,22})/) || [])[1]
      || '';
    if (!/^\d{15,22}$/.test(tweetId)) continue;

    const iso = snowflakeToIso(tweetId);
    if (!iso) continue;
    const tweetMs = Date.parse(iso);

    // Hard recency guard: ignore archived tweets > 48h old
    const ageHours = (nowMs - tweetMs) / 3600000;
    if (!Number.isFinite(ageHours) || ageHours > MAX_TWEET_AGE_HOURS || ageHours < -0.5) continue;

    // Deduplication: skip already-recorded tweet IDs or tweets within 6h of latest live reset
    if (
      knownStatusIds.has(tweetId) ||
      seenSet.has(`reset:x-status-${tweetId}`) ||
      seenSet.has(`x-status-${tweetId}`)
    ) {
      continue;
    }
    if (Number.isFinite(latestResetMs) && tweetMs <= latestResetMs + DEDUP_PROXIMITY_HOURS * 3600000) {
      continue;
    }

    const text = cleanCapturedTweetText(raw.text);
    if (!text) continue;
    if (NEGATIVE_PATTERNS.some((re) => re.test(text))) continue;

    const isStrong = STRONG_RESET_PATTERNS.some((re) => re.test(text));
    const isLeadCombo =
      (handle === '_mohansolo' || handle === 'antigravity') &&
      /(?:reset|refill|restore|replenish)/i.test(text) &&
      /(?:quota|gemini|antigravity|holiday|gift|limit)/i.test(text);

    if (!isStrong && !isLeadCombo) continue;

    const eventKind = PLANNED_PATTERNS.some((re) => re.test(text)) ? 'planned' : 'confirmed';
    const scope = detectResetScope(text);

    matches.push({
      tweetId,
      eventUid: `x-status-${tweetId}`,
      authorHandle: `@${handle === '_mohansolo' ? '_mohansolo' : handle}`,
      isVarun: handle === '_mohansolo',
      url: `https://x.com/${handle}/status/${tweetId}`,
      resetAt: iso,
      eventKind,
      scope,
      text
    });
  }

  if (matches.length === 0) return null;

  // Prefer Varun Mohan (@_mohansolo) first, then newest Snowflake timestamp
  matches.sort((a, b) => {
    if (a.isVarun !== b.isVarun) return a.isVarun ? -1 : 1;
    return Date.parse(b.resetAt) - Date.parse(a.resetAt);
  });

  return matches[0];
}

function appendHeartbeat(entry) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    const prev = fs.existsSync(LOG_PATH)
      ? fs.readFileSync(LOG_PATH, 'utf8').trim().split('\n').filter(Boolean)
      : [];
    prev.push(JSON.stringify(entry));
    fs.writeFileSync(LOG_PATH, prev.slice(-200).join('\n') + '\n', 'utf8');
  } catch {
    // Non-fatal
  }
}

function loadJsonFile(filePath, fallback) {
  try {
    if (!fs.existsSync(filePath)) return fallback;
    return JSON.parse(fs.readFileSync(filePath, 'utf8'));
  } catch {
    return fallback;
  }
}

function saveJsonFile(filePath, data) {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2) + '\n', 'utf8');
}

async function fetchLatestResets() {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(RESETS_API_URL, {
      signal: controller.signal,
      headers: { 'User-Agent': 'VarunSentinelGate/1.0 (+https://reset-antigravity.com)' }
    });
    if (!res.ok) return { latestResetAt: null, knownResetUrls: [], error: `HTTP ${res.status}` };
    const data = await res.json();
    const items = Array.isArray(data?.items) ? data.items : [];
    const latestResetAt = data?.latest?.reset_at || items[0]?.reset_at || null;
    const knownResetUrls = items.map((i) => i?.source_url).filter(Boolean);
    if (data?.latest?.source_url) knownResetUrls.push(data.latest.source_url);
    return { latestResetAt, knownResetUrls, error: null };
  } catch (err) {
    return { latestResetAt: null, knownResetUrls: [], error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

function runXSearch() {
  const raw = execFileSync(
    process.execPath,
    [X_POSTER_BIN, 'search', '--query', VARUN_SEARCH_QUERY, '--limit', '8'],
    { encoding: 'utf8', timeout: 60000, stdio: ['ignore', 'pipe', 'pipe'] }
  );
  const lines = raw.trim().split('\n').filter(Boolean);
  for (let i = lines.length - 1; i >= 0; i--) {
    try {
      const parsed = JSON.parse(lines[i]);
      if (parsed && typeof parsed === 'object') return parsed;
    } catch {
      // keep scanning upward for JSON output line
    }
  }
  throw new Error('Could not parse JSON output from x-poster.mjs search');
}

function sendRateLimitedErrorAlert(reason) {
  const state = loadJsonFile(STATE_PATH, { lastAlertAt: null });
  const lastMs = state.lastAlertAt ? Date.parse(state.lastAlertAt) : 0;
  if (Date.now() - lastMs < 12 * 3600000) return;
  try {
    execFileSync(
      process.execPath,
      [
        OPS_NOTIFY_BIN,
        '--category', 'SENTINEL ALERT',
        '--subject', '⚠️ Varun 重置哨兵 X 登录态或巡检异常',
        '--summary', `Varun 智能变频哨兵直扫 X 失败：${reason}。请检查独立 Chrome 登录态（云端 2 分钟采集器仍在正常兜底）。`
      ],
      { timeout: 25000, stdio: 'ignore' }
    );
    state.lastAlertAt = new Date().toISOString();
    saveJsonFile(STATE_PATH, state);
  } catch {
    // non-fatal
  }
}

function parseCliArgs(argv) {
  const opts = { dryRun: false, force: false, nowIso: null };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--now' && argv[i + 1]) opts.nowIso = argv[++i];
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const nowDate = opts.nowIso ? new Date(opts.nowIso) : new Date();
  const ledger = loadJsonFile(LEDGER_PATH, { seenFingerprints: [] });
  const state = loadJsonFile(STATE_PATH, { lastAlertAt: null, lastKnownResetAt: null, lastKnownUrls: [], triggeredTweets: {} });
  state.triggeredTweets = pruneTriggeredTweets(state.triggeredTweets, nowDate.getTime());

  const live = await fetchLatestResets();
  const effectiveLive = resolveEffectiveLiveSnapshot(live, state);

  // Persist fresh live snapshot so transient offline fetches never reset cadence or dedup state
  if (!live.error && live.latestResetAt && !opts.dryRun) {
    state.lastKnownResetAt = live.latestResetAt;
    state.lastKnownUrls = Array.from(new Set(live.knownResetUrls)).slice(0, 20);
    saveJsonFile(STATE_PATH, state);
  }

  const cadence = evaluateSentinelCadence({
    nowDate,
    latestResetAt: effectiveLive.latestResetAt,
    force: opts.force
  });

  if (!cadence.shouldScan) {
    const record = {
      at: cadence.hkt.hktIso,
      action: 'skip',
      mode: cadence.mode,
      reason: cadence.reason,
      hoursSinceReset: cadence.hoursSinceReset,
      usedCachedFallback: effectiveLive.usedCachedFallback
    };
    appendHeartbeat(record);
    if (opts.dryRun) console.log(JSON.stringify(record, null, 2));
    return;
  }

  let searchRes;
  try {
    searchRes = runXSearch();
  } catch (err) {
    const msg = err?.message || String(err);
    const record = {
      at: cadence.hkt.hktIso,
      action: 'search_error',
      mode: cadence.mode,
      hoursSinceReset: cadence.hoursSinceReset,
      error: msg.slice(0, 240)
    };
    appendHeartbeat(record);
    if (/AUTH_REQUIRED|CHALLENGE_REQUIRED/i.test(msg) && !opts.dryRun) {
      sendRateLimitedErrorAlert(msg.slice(0, 200));
    }
    console.log(JSON.stringify(record, null, 2));
    return;
  }

  const items = Array.isArray(searchRes?.items) ? searchRes.items : [];
  const mergedSeenFingerprints = [
    ...(Array.isArray(ledger.seenFingerprints) ? ledger.seenFingerprints : []),
    ...Object.keys(state.triggeredTweets).map((id) => `x-status-${id}`)
  ];
  const detected = detectOfficialResetTweet(items, {
    latestResetAt: effectiveLive.latestResetAt,
    seenFingerprints: mergedSeenFingerprints,
    knownResetUrls: effectiveLive.knownResetUrls,
    nowMs: nowDate.getTime()
  });

  if (!detected) {
    const record = {
      at: cadence.hkt.hktIso,
      action: 'idle',
      mode: cadence.mode,
      hoursSinceReset: cadence.hoursSinceReset,
      scannedTweets: items.length,
      latestLiveResetAt: effectiveLive.latestResetAt,
      usedCachedFallback: effectiveLive.usedCachedFallback
    };
    appendHeartbeat(record);
    if (opts.dryRun) console.log(JSON.stringify(record, null, 2));
    return;
  }

  // Verified new official reset tweet detected!
  const resetPayload = {
    event_uid: detected.eventUid,
    reset_at: detected.resetAt,
    status: 'published',
    event_kind: detected.eventKind,
    scope: detected.scope,
    source_type: 'x_rss',
    source_url: detected.url,
    source_author: detected.authorHandle,
    summary_en:
      detected.eventKind === 'planned'
        ? `Upcoming Antigravity quota reset announced by ${detected.authorHandle}: "${formatResetQuoteSnippet(detected.text, 220)}"`
        : `Global Antigravity Gemini quota reset confirmed by ${detected.authorHandle}: "${formatResetQuoteSnippet(detected.text, 220)}"`,
    summary_zh:
      detected.eventKind === 'planned'
        ? `${detected.authorHandle} 发布 Google Antigravity 配额重置官方预告（详见官方原帖）。`
        : `${detected.authorHandle} 宣布 Google Antigravity 全球 Gemini 配额全量重置（详见官方原帖）。`
  };

  if (opts.dryRun) {
    const cloudDispatch = await fetchCloudDispatch(detected.eventUid);
    console.log(JSON.stringify({
      at: cadence.hkt.hktIso,
      action: 'dry_run_triggered',
      mode: cadence.mode,
      cloudClosedLoop: Boolean(cloudDispatch),
      detected,
      resetPayload
    }, null, 2));
    return;
  }

  // Check Cloud dispatch state machine (Mac-online-first handoff + offline/timeout takeover)
  let cloudDispatch = await fetchCloudDispatch(detected.eventUid);
  let liveUpdateOut = '';
  let triggerActionLabel = 'triggered';

  if (
    cloudDispatch &&
    (cloudDispatch.status === 'mac_completed' ||
      cloudDispatch.status === 'mac_claimed' ||
      (cloudDispatch.status === 'cloud_taken_over' && cloudDispatch.macCatchupDone))
  ) {
    state.triggeredTweets[detected.tweetId] = {
      at: nowDate.toISOString(),
      mode: `skipped_${cloudDispatch.status}`
    };
    saveJsonFile(STATE_PATH, state);
    appendHeartbeat({
      at: cadence.hkt.hktIso,
      action: 'skip_already_handled',
      mode: cadence.mode,
      tweetId: detected.tweetId,
      cloudStatus: cloudDispatch.status
    });
    return;
  }

  if (cloudDispatch && cloudDispatch.status === 'awaiting_mac') {
    const claimRes = await postCloudDispatchAction(detected.eventUid, 'claim');
    if (!claimRes.ok) {
      // Another runner (e.g. mac-ops-heartbeat) already claimed or cloud timed out
      appendHeartbeat({
        at: cadence.hkt.hktIso,
        action: 'skip_claim_race',
        tweetId: detected.tweetId,
        claimStatus: claimRes.status
      });
      return;
    }
    cloudDispatch = claimRes.data?.dispatch || { ...cloudDispatch, status: 'mac_claimed' };
    triggerActionLabel = 'triggered_flagship_handoff';
    liveUpdateOut = JSON.stringify({ ok: true, claimed: true, emailAlreadySentByCloud: true });
  } else if (cloudDispatch && cloudDispatch.status === 'cloud_taken_over') {
    const startRes = await postCloudDispatchAction(detected.eventUid, 'start_catchup');
    if (!startRes.ok) {
      appendHeartbeat({
        at: cadence.hkt.hktIso,
        action: 'skip_catchup_active',
        tweetId: detected.tweetId,
        startStatus: startRes.status
      });
      return;
    }
    cloudDispatch = startRes.data?.dispatch || cloudDispatch;
    triggerActionLabel = 'triggered_catchup';
    liveUpdateOut = JSON.stringify({ ok: true, skipped: true, reason: 'cloud_taken_over', cloudXUrl: cloudDispatch.xUrl || null });
  } else {
    // Cloud has not processed this tweet yet: run immediate website update + subscriber blast
    saveJsonFile(RESET_PAYLOAD_PATH, resetPayload);
    try {
      liveUpdateOut = execFileSync(
        process.execPath,
        [LIVE_UPDATE_BIN, 'reset', '--file', RESET_PAYLOAD_PATH, '--notify'],
        { encoding: 'utf8', timeout: 45000 }
      ).trim();
    } catch (err) {
      liveUpdateOut = `ERR: ${err?.message || String(err)}`;
    }
    if (/"deduplicated"\s*:\s*true/.test(liveUpdateOut)) {
      cloudDispatch = await fetchCloudDispatch(detected.eventUid);
      if (cloudDispatch?.status === 'mac_completed' || cloudDispatch?.status === 'mac_claimed') {
        state.triggeredTweets[detected.tweetId] = { at: nowDate.toISOString(), mode: `skipped_${cloudDispatch.status}` };
        saveJsonFile(STATE_PATH, state);
        return;
      }
      if (cloudDispatch?.status === 'awaiting_mac') {
        const claimRes = await postCloudDispatchAction(detected.eventUid, 'claim');
        if (claimRes.ok) {
          cloudDispatch = claimRes.data?.dispatch || cloudDispatch;
          triggerActionLabel = 'triggered_flagship_handoff';
        }
      } else if (cloudDispatch?.status === 'cloud_taken_over' && !cloudDispatch.macCatchupDone) {
        triggerActionLabel = 'triggered_catchup';
      }
    }
  }

  // Mark tweet triggered BEFORE waking agentapi so transient hiccups can never triple-trigger
  state.triggeredTweets[detected.tweetId] = {
    at: nowDate.toISOString(),
    mode: triggerActionLabel
  };
  saveJsonFile(STATE_PATH, state);

  appendHeartbeat({
    at: cadence.hkt.hktIso,
    action: triggerActionLabel,
    mode: cadence.mode,
    tweetId: detected.tweetId,
    author: detected.authorHandle,
    resetAt: detected.resetAt,
    cloudStatus: cloudDispatch?.status || null,
    cloudXUrl: cloudDispatch?.xUrl || null,
    liveUpdateOut: liveUpdateOut.slice(0, 260)
  });

  // Wake agentapi (flash) under detached macOS caffeinate -i -t 600 sleep guard
  const prompt = buildSentinelAgentPrompt({
    detected,
    hktIso: cadence.hkt.hktIso,
    cloudDispatch,
    liveUpdateOut
  });

  const agentRun = spawnAgentApiWithCaffeinate(
    ['new-conversation', '--model=flash', '--', prompt],
    { timeout: 30000 }
  );

  if (agentRun.status !== 0) {
    appendHeartbeat({
      at: cadence.hkt.hktIso,
      action: 'agentapi_error',
      status: agentRun.status,
      stderr: String(agentRun.stderr || '').slice(0, 240)
    });
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  main().catch((err) => {
    appendHeartbeat({ at: new Date().toISOString(), action: 'fatal', error: err?.message || String(err) });
    process.exitCode = 1;
  });
}

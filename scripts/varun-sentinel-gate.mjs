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
import { execFileSync, spawnSync } from 'node:child_process';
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
const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;
const TWITTER_EPOCH = 1288834974657n;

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
    const scope = /\bpro\b|banked/i.test(text) ? 'pro_tier' : 'global';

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
  const live = await fetchLatestResets();

  const cadence = evaluateSentinelCadence({
    nowDate,
    latestResetAt: live.latestResetAt,
    force: opts.force
  });

  if (!cadence.shouldScan) {
    const record = {
      at: cadence.hkt.hktIso,
      action: 'skip',
      mode: cadence.mode,
      reason: cadence.reason,
      hoursSinceReset: cadence.hoursSinceReset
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
  const detected = detectOfficialResetTweet(items, {
    latestResetAt: live.latestResetAt,
    seenFingerprints: ledger.seenFingerprints || [],
    knownResetUrls: live.knownResetUrls,
    nowMs: nowDate.getTime()
  });

  if (!detected) {
    const record = {
      at: cadence.hkt.hktIso,
      action: 'idle',
      mode: cadence.mode,
      hoursSinceReset: cadence.hoursSinceReset,
      scannedTweets: items.length,
      latestLiveResetAt: live.latestResetAt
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
    console.log(JSON.stringify({
      at: cadence.hkt.hktIso,
      action: 'dry_run_triggered',
      mode: cadence.mode,
      detected,
      resetPayload
    }, null, 2));
    return;
  }

  // Step A: Immediately update live website D1 + broadcast emails to all active subscribers (0-second delay)
  saveJsonFile(RESET_PAYLOAD_PATH, resetPayload);
  let liveUpdateOut = '';
  try {
    liveUpdateOut = execFileSync(
      process.execPath,
      [LIVE_UPDATE_BIN, 'reset', '--file', RESET_PAYLOAD_PATH, '--notify'],
      { encoding: 'utf8', timeout: 45000 }
    ).trim();
  } catch (err) {
    liveUpdateOut = `ERR: ${err?.message || String(err)}`;
  }

  appendHeartbeat({
    at: cadence.hkt.hktIso,
    action: 'triggered',
    mode: cadence.mode,
    tweetId: detected.tweetId,
    author: detected.authorHandle,
    resetAt: detected.resetAt,
    liveUpdateOut: liveUpdateOut.slice(0, 260)
  });

  // Step B: Immediately wake agentapi (flash) to finish 5-locale banner + Douyin 2x cards + X API v2 image post + URL self-reply + Chinese breaking email
  const prompt = [
    `URGENT BREAKING RESET TRIGGERED BY VARUN SENTINEL (${cadence.hkt.hktIso})!`,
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

  const agentRun = spawnSync(
    'agentapi',
    ['new-conversation', '--model=flash', '--', prompt],
    { encoding: 'utf8', timeout: 30000 }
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

#!/usr/bin/env node
/**
 * Deterministic 5-in-1 Autonomous Ops Hub Planner for reset-antigravity.com
 *
 * Unifies all 5 AGY-reset scheduled capabilities under one 2-hour even-hour cron
 * (`CRON_TZ=Asia/Shanghai 0 *\/2 * * *`), preventing duplicate runs, sleep catch-up
 * collisions, and breaking-news vs daily-post contradictions.
 *
 * Usage:
 *   node scripts/ops-hub-plan.mjs --plan [--cooldown-hours 2] [--now <ISO>] [--offline]
 *   node scripts/ops-hub-plan.mjs --mark-done <slot1,slot2,...> [--now <ISO>]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const LEDGER_PATH = path.join(ROOT_DIR, 'ops', 'news-ledger.json');
const WATCHLIST_PATH = path.join(ROOT_DIR, 'ops', 'watchlist.json');

const RELEASES_URL = 'https://antigravity.google/api/releases.json';
const RESETS_URL = 'https://reset-antigravity.com/api/resets?limit=1';
const INGEST_HEALTH_URL = 'https://antigravity-resets-ingest.zixiagdai.workers.dev/health';
const DEV_VARS_PATH = path.join(ROOT_DIR, '.dev.vars');
const AGY_BASE_URL = (process.env.AGY_BASE_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');

const HKT_OFFSET_MS = 8 * 60 * 60 * 1000;

export const WEEKLY_SLOTS = new Set(['weekly_ops', 'backlinks']);

export const SLOT_DEFINITIONS = {
  0: {
    slotId: 'pillar_5',
    kind: 'daily_x',
    label: 'Pillar 5: AI Coding Industry Take / Builder Debate',
    textOnly: true,
    includeSelfReply: false,
    replyText: null
  },
  6: {
    slotId: 'pillar_1',
    kind: 'daily_x',
    label: 'Pillar 1: Live Ecosystem & Release Pulse',
    textOnly: true,
    includeSelfReply: true,
    replyText: 'Live quota tracker & free reset alerts: https://reset-antigravity.com'
  },
  10: {
    slotId: 'pillar_2',
    kind: 'daily_x',
    label: 'Pillar 2: Real Quota / Debugging Pitfall',
    textOnly: true,
    includeSelfReply: false,
    replyText: null
  },
  12: {
    slotId: 'engage_1',
    kind: 'engage',
    label: 'X Auto-Engagement Round 1 (Inbound Mentions + Max 2 Outbound + Max 1 Follow)',
    textOnly: true
  },
  16: {
    slotId: 'pillar_3',
    kind: 'daily_x',
    label: 'Pillar 3: Power-User Workflow / Playbook (Save & Share)',
    textOnly: true,
    includeSelfReply: false,
    replyText: null
  },
  18: {
    slotId: 'engage_2',
    kind: 'engage',
    label: 'X Auto-Engagement Round 2 (Feeds 20:00 Daily Summary Audit)',
    textOnly: true
  },
  20: {
    slotId: 'pillar_4',
    kind: 'daily_x',
    label: 'Pillar 4: Flagship Deep Breakdown (X API v2 With Image + Free Self-Reply + Douyin Assets + Daily Email)',
    textOnly: false,
    mediaChannel: 'x_api_v2',
    includeSelfReply: true,
    replyText: 'Track live resets & updates: https://reset-antigravity.com',
    preDeliverables: ['douyin_bundle'],
    extraDeliverables: ['daily_email']
  }
};

export const DEFAULT_LEDGER = {
  schemaVersion: 1,
  updatedAt: null,
  lastPostAt: null,
  lastBreakingAt: null,
  lastReleasesHash: null,
  seenFingerprints: [],
  posts: [],
  slotHistory: {}
};

/**
 * Compute Asia/Shanghai (UTC+8, no DST) calendar components and ISO week key.
 */
export function getHktParts(nowDate = new Date()) {
  const shifted = new Date(nowDate.getTime() + HKT_OFFSET_MS);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const dayOfWeek = shifted.getUTCDay(); // 0=Sun, 1=Mon, 2=Tue ... 6=Sat

  const dateKey = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  // ISO-8601 week number calculation using UTC date of HKT calendar day
  const isoDate = new Date(Date.UTC(year, month - 1, day));
  const isoDow = isoDate.getUTCDay() || 7; // Mon=1 .. Sun=7
  isoDate.setUTCDate(isoDate.getUTCDate() + 4 - isoDow);
  const isoYear = isoDate.getUTCFullYear();
  const yearStart = new Date(Date.UTC(isoYear, 0, 1));
  const weekNo = Math.ceil((((isoDate - yearStart) / 86400000) + 1) / 7);
  const isoWeekKey = `${isoYear}-W${String(weekNo).padStart(2, '0')}`;

  return {
    dateKey,
    isoWeekKey,
    hour,
    minute,
    dayOfWeek,
    hktIso: `${dateKey}T${String(hour).padStart(2, '0')}:${String(minute).padStart(2, '0')}:00+08:00`
  };
}

/**
 * Map any HKT hour (0..23) to its active 2-hour even slot window (0,2,4,...,22).
 */
export function resolveSlotWindow(hour) {
  return Math.floor(hour / 2) * 2;
}

export function computeHoursSince(isoStr, nowMs = Date.now()) {
  if (!isoStr) return null;
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return null;
  return Math.round(((nowMs - ms) / 3600000) * 100) / 100;
}

export function normalizeLedger(raw) {
  const base = structuredClone(DEFAULT_LEDGER);
  if (!raw || typeof raw !== 'object') return base;
  return {
    ...base,
    ...raw,
    seenFingerprints: Array.isArray(raw.seenFingerprints) ? raw.seenFingerprints : [],
    posts: Array.isArray(raw.posts) ? raw.posts : [],
    slotHistory: raw.slotHistory && typeof raw.slotHistory === 'object' && !Array.isArray(raw.slotHistory)
      ? { ...raw.slotHistory }
      : {}
  };
}

export function isSlotDone(ledger, bucketKey, slotId) {
  const arr = ledger?.slotHistory?.[bucketKey];
  return Array.isArray(arr) && arr.includes(slotId);
}

/**
 * Mark one or more slots complete and prune old history buckets (>14 daily / >8 weekly).
 */
export function markSlotsDone(rawLedger, slotIds, nowDate = new Date()) {
  const ledger = normalizeLedger(rawLedger);
  const hkt = getHktParts(nowDate);
  const recorded = [];

  for (const rawId of slotIds) {
    const slotId = String(rawId || '').trim();
    if (!slotId) continue;
    const bucketKey = WEEKLY_SLOTS.has(slotId) ? hkt.isoWeekKey : hkt.dateKey;
    const existing = Array.isArray(ledger.slotHistory[bucketKey]) ? ledger.slotHistory[bucketKey] : [];
    if (!existing.includes(slotId)) {
      existing.push(slotId);
    }
    ledger.slotHistory[bucketKey] = existing;
    recorded.push({ bucketKey, slotId });
  }

  // Prune old daily keys (keep 14 most recent) and weekly keys (keep 8 most recent)
  const dailyKeys = Object.keys(ledger.slotHistory)
    .filter((k) => /^\d{4}-\d{2}-\d{2}$/.test(k))
    .sort();
  while (dailyKeys.length > 14) {
    const oldest = dailyKeys.shift();
    delete ledger.slotHistory[oldest];
  }

  const weeklyKeys = Object.keys(ledger.slotHistory)
    .filter((k) => /^\d{4}-W\d{2}$/.test(k))
    .sort();
  while (weeklyKeys.length > 8) {
    const oldest = weeklyKeys.shift();
    delete ledger.slotHistory[oldest];
  }

  ledger.updatedAt = nowDate.toISOString();
  return { ledger, recorded };
}

/**
 * Build deterministic execution plan for the current tick.
 */
export function buildExecutionPlan({
  nowDate = new Date(),
  ledger: rawLedger = DEFAULT_LEDGER,
  cooldownHours = 2,
  newsCheck = null
}) {
  const ledger = normalizeLedger(rawLedger);
  const hkt = getHktParts(nowDate);
  const slotHour = resolveSlotWindow(hkt.hour);
  const slotDef = SLOT_DEFINITIONS[slotHour] || null;
  const nowMs = nowDate.getTime();

  const hoursSinceLastPost = computeHoursSince(ledger.lastPostAt, nowMs);
  const hoursSinceLastBreaking = computeHoursSince(ledger.lastBreakingAt, nowMs);
  const withinBreakingCooldown =
    hoursSinceLastBreaking !== null && hoursSinceLastBreaking >= 0 && hoursSinceLastBreaking < cooldownHours;
  const withinPostCooldown =
    hoursSinceLastPost !== null && hoursSinceLastPost >= 0 && hoursSinceLastPost < cooldownHours;
  const withinXPostCooldown = withinBreakingCooldown || withinPostCooldown;

  const actions = [
    {
      id: 'check_breaking',
      priority: 1,
      kind: 'breaking',
      description: 'Check official Antigravity releases, resets, and high-signal breaking leaks. If breaking news is published, skip daily X posting in this run.'
    }
  ];
  const skipped = [];

  if (slotDef) {
    // Pre-deliverables (e.g. douyin_bundle at 20:00) MUST run BEFORE pillar_4 so x-shot.png exists for X API v2 upload,
    // and still run even when pillar_4 is skipped under X post cooldown.
    if (Array.isArray(slotDef.preDeliverables)) {
      for (const preId of slotDef.preDeliverables) {
        if (isSlotDone(ledger, hkt.dateKey, preId)) {
          skipped.push({ id: preId, reason: 'already_done_today' });
        } else {
          actions.push({
            id: preId,
            priority: 2,
            kind: 'deliverable',
            label:
              preId === 'douyin_bundle'
                ? 'Render x-shot.png + 2x editorial Douyin cards + copy.md to ops/social-queue/YYYY-MM-DD-daily/ (feeds 20:00 X API v2 image upload)'
                : preId
          });
        }
      }
    }

    const alreadyDone = isSlotDone(ledger, hkt.dateKey, slotDef.slotId);
    if (alreadyDone) {
      skipped.push({ id: slotDef.slotId, reason: 'already_done_today' });
    } else if (slotDef.kind === 'daily_x' && withinXPostCooldown) {
      skipped.push({
        id: slotDef.slotId,
        reason: 'within_cooldown',
        hoursSinceLastPost,
        hoursSinceLastBreaking,
        cooldownHours
      });
    } else {
      actions.push({
        id: slotDef.slotId,
        priority: Array.isArray(slotDef.preDeliverables) && slotDef.preDeliverables.length > 0 ? 3 : 2,
        kind: slotDef.kind,
        label: slotDef.label,
        textOnly: Boolean(slotDef.textOnly),
        mediaChannel: slotDef.mediaChannel || 'x_chrome_text_only',
        includeSelfReply: Boolean(slotDef.includeSelfReply),
        replyText: slotDef.replyText || null
      });
    }

    // Post-deliverables (e.g. daily_email at 20:00) MUST still run even under X post cooldown
    if (Array.isArray(slotDef.extraDeliverables)) {
      for (const extraId of slotDef.extraDeliverables) {
        if (isSlotDone(ledger, hkt.dateKey, extraId)) {
          skipped.push({ id: extraId, reason: 'already_done_today' });
        } else {
          actions.push({
            id: extraId,
            priority: 4,
            kind: 'deliverable',
            label:
              extraId === 'douyin_bundle'
                ? 'Render x-shot.png + 2x editorial Douyin cards + copy.md to ops/social-queue/YYYY-MM-DD-daily/'
                : 'Send 1 structured Chinese daily summary email via send-ops-notify.mjs (including published 20:00 X URL + Douyin bundle path)'
          });
        }
      }
    }
  }

  // Weekly Monday ops report (scheduled at 10:00, catches up safely during Monday 10:00..21:59 if laptop slept)
  if (hkt.dayOfWeek === 1 && slotHour >= 10 && slotHour <= 20) {
    if (isSlotDone(ledger, hkt.isoWeekKey, 'weekly_ops')) {
      if (slotHour === 10) {
        skipped.push({ id: 'weekly_ops', reason: 'already_done_this_week' });
      }
    } else {
      actions.push({
        id: 'weekly_ops',
        priority: 4,
        kind: 'weekly',
        label: 'Monday Weekly Site Ops Report -> ops/reports/YYYY-MM-DD.md + send-ops-notify.mjs'
      });
    }
  }

  // Weekly Tuesday backlink & community radar (scheduled at 10:00, catches up safely during Tuesday 10:00..21:59 if laptop slept)
  if (hkt.dayOfWeek === 2 && slotHour >= 10 && slotHour <= 20) {
    if (isSlotDone(ledger, hkt.isoWeekKey, 'backlinks')) {
      if (slotHour === 10) {
        skipped.push({ id: 'backlinks', reason: 'already_done_this_week' });
      }
    } else {
      actions.push({
        id: 'backlinks',
        priority: 4,
        kind: 'weekly',
        label: 'Tuesday Weekly Backlink & Community Radar -> ops/reports/backlinks-YYYY-MM-DD.md + send-ops-notify.mjs'
      });
    }
  }

  const idleIfNoBreaking = actions.length === 1 && actions[0].id === 'check_breaking';

  return {
    checkedAt: nowDate.toISOString(),
    hkt,
    slotHour,
    cooldownHours,
    hoursSinceLastPost,
    hoursSinceLastBreaking,
    withinXPostCooldown,
    idleIfNoBreaking,
    actions,
    skipped,
    todayDone: ledger.slotHistory[hkt.dateKey] || [],
    weekDone: ledger.slotHistory[hkt.isoWeekKey] || [],
    newsCheck
  };
}

function loadLedgerFromDisk() {
  try {
    if (!fs.existsSync(LEDGER_PATH)) return normalizeLedger(null);
    return normalizeLedger(JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8')));
  } catch {
    return normalizeLedger(null);
  }
}

function saveLedgerToDisk(ledger) {
  fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
  ledger.seenFingerprints = Array.from(new Set(ledger.seenFingerprints)).slice(-500);
  ledger.posts = ledger.posts.slice(-200);
  fs.writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
}

function loadWatchlistHandles() {
  try {
    if (!fs.existsSync(WATCHLIST_PATH)) return [];
    const parsed = JSON.parse(fs.readFileSync(WATCHLIST_PATH, 'utf8'));
    const tiers = parsed?.tiers || {};
    const handles = [];
    for (const key of ['official', 'coreTeam', 'ecosystem']) {
      const list = Array.isArray(tiers[key]) ? tiers[key] : [];
      for (const item of list) {
        if (item?.handle) handles.push(`@${String(item.handle).replace(/^@+/, '')}`);
      }
    }
    return Array.from(new Set(handles));
  } catch {
    return [];
  }
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AntigravityOpsHub/2.0 (+https://reset-antigravity.com)',
        Accept: 'application/json'
      }
    });
    if (!res.ok) return { ok: false, status: res.status, error: `HTTP ${res.status}`, data: null };
    return { ok: true, status: res.status, data: await res.json() };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err), data: null };
  } finally {
    clearTimeout(timer);
  }
}

function extractCandidates(releasesData, resetsData) {
  const candidates = [];
  if (releasesData?.latest && typeof releasesData.latest === 'object') {
    for (const [product, entry] of Object.entries(releasesData.latest)) {
      if (!entry || typeof entry !== 'object' || !entry.version) continue;
      const version = String(entry.version);
      const date = String(entry.date || 'unknown');
      const relUrl =
        typeof entry.url === 'string'
          ? entry.url.startsWith('http')
            ? entry.url
            : `https://antigravity.google${entry.url}`
          : 'https://antigravity.google/docs/changelog/';
      candidates.push({
        fingerprint: `release:${product}:${version}:${date}`,
        source: 'antigravity.google/api/releases.json',
        kind: 'release',
        product,
        version,
        date,
        url: relUrl,
        highlights: Array.isArray(entry.highlights) ? entry.highlights.slice(0, 4) : []
      });
    }
  }
  if (resetsData?.latest?.event_uid) {
    candidates.push({
      fingerprint: `reset:${resetsData.latest.event_uid}`,
      source: 'reset-antigravity.com/api/resets',
      kind: 'reset',
      eventUid: resetsData.latest.event_uid,
      resetAt: resetsData.latest.reset_at,
      url: resetsData.latest.source_url
    });
  }
  if (resetsData?.planned?.event_uid) {
    candidates.push({
      fingerprint: `planned:${resetsData.planned.event_uid}`,
      source: 'reset-antigravity.com/api/resets',
      kind: 'planned_reset',
      eventUid: resetsData.planned.event_uid,
      resetAt: resetsData.planned.reset_at,
      url: resetsData.planned.source_url
    });
  }
  return candidates;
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

async function fetchCloudDispatchReceipt(eventUid) {
  const adminToken = loadAdminToken();
  if (!adminToken || !eventUid) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 5000);
  try {
    const res = await fetch(
      `${AGY_BASE_URL}/api/admin/cloud-dispatch?event_uid=${encodeURIComponent(eventUid)}`,
      {
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${adminToken}`,
          Accept: 'application/json'
        }
      }
    );
    if (!res.ok) return null;
    const data = await res.json();
    return data?.found && data?.dispatch ? data.dispatch : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

async function runLiveNewsCheck(ledger) {
  const [releasesRes, resetsRes, ingestRes] = await Promise.all([
    fetchJson(RELEASES_URL),
    fetchJson(RESETS_URL),
    fetchJson(INGEST_HEALTH_URL)
  ]);

  const candidates = extractCandidates(releasesRes.data, resetsRes.data);
  const seenSet = new Set(ledger.seenFingerprints);
  const newEvents = candidates.filter((c) => !seenSet.has(c.fingerprint));

  for (const ev of newEvents) {
    if (ev.kind === 'reset' && ev.eventUid) {
      const dispatch = await fetchCloudDispatchReceipt(ev.eventUid);
      ev.cloudStatus = dispatch?.status || null;
      ev.cloudClosedLoop = dispatch?.status === 'cloud_taken_over' || dispatch?.status === 'mac_completed';
      ev.cloudXUrl = dispatch?.xUrl || null;
      ev.cloudBannerUpdated = Boolean(dispatch?.bannerUpdated);
      if (!dispatch) {
        ev.recommendedMacAction = 'full_breaking_flow';
      } else if (dispatch.status === 'mac_completed') {
        ev.recommendedMacAction = 'already_completed_skip';
      } else if (dispatch.status === 'mac_claimed') {
        ev.recommendedMacAction = 'mac_in_progress_skip';
      } else if (dispatch.status === 'awaiting_mac') {
        ev.recommendedMacAction = 'claim_and_run_flagship_local';
      } else if (dispatch.status === 'cloud_taken_over') {
        ev.recommendedMacAction = dispatch.macCatchupDone
          ? 'already_completed_skip'
          : 'catchup_douyin_and_free_x_reply_only';
      } else {
        ev.recommendedMacAction = 'catchup_douyin_and_free_x_reply_only';
      }
    }
  }

  return {
    hasNew: newEvents.length > 0,
    newEvents,
    baselineCount: candidates.length,
    latestResetAt: resetsRes.data?.latest?.reset_at || null,
    activeSubscribers: resetsRes.data?.stats?.activeSubscribers ?? null,
    watchBannerId: resetsRes.data?.watchBanner?.id || null,
    watchlistHandles: loadWatchlistHandles(),
    ingestHealth: ingestRes.ok
      ? {
          status: ingestRes.data?.status || 'unknown',
          errorsLast24h: ingestRes.data?.errorsLast24h ?? null
        }
      : {
          status: 'unreachable',
          error: ingestRes.error
        },
    sourceErrors: [
      !releasesRes.ok ? { source: 'releases', error: releasesRes.error } : null,
      !resetsRes.ok ? { source: 'resets', error: resetsRes.error } : null,
      !ingestRes.ok ? { source: 'ingestHealth', error: ingestRes.error } : null
    ].filter(Boolean)
  };
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'plan',
    cooldownHours: 2,
    offline: false,
    now: null,
    markDone: []
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--plan') opts.mode = 'plan';
    else if (a === '--offline') opts.offline = true;
    else if (a === '--cooldown-hours' && argv[i + 1]) opts.cooldownHours = Number(argv[++i]) || 2;
    else if (a === '--now' && argv[i + 1]) opts.now = argv[++i];
    else if (a === '--mark-done' && argv[i + 1]) {
      opts.mode = 'mark-done';
      opts.markDone = argv[++i]
        .split(',')
        .map((s) => s.trim())
        .filter(Boolean);
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const nowDate = opts.now ? new Date(opts.now) : new Date();
  if (Number.isNaN(nowDate.getTime())) {
    throw new Error(`Invalid --now timestamp: ${opts.now}`);
  }

  const ledger = loadLedgerFromDisk();

  if (opts.mode === 'mark-done') {
    if (opts.markDone.length === 0) {
      throw new Error('Usage: node scripts/ops-hub-plan.mjs --mark-done <slot1,slot2,...>');
    }
    const { ledger: updated, recorded } = markSlotsDone(ledger, opts.markDone, nowDate);
    saveLedgerToDisk(updated);
    console.log(JSON.stringify({ ok: true, ledgerPath: LEDGER_PATH, recorded }, null, 2));
    return;
  }

  const newsCheck = opts.offline ? null : await runLiveNewsCheck(ledger);
  const plan = buildExecutionPlan({
    nowDate,
    ledger,
    cooldownHours: opts.cooldownHours,
    newsCheck
  });
  console.log(JSON.stringify(plan, null, 2));
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exit(1);
  });
}

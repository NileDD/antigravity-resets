#!/usr/bin/env node
/**
 * Zero-Token Official News & Reset Sentinel Detector
 * Concurrently checks:
 *   1. https://antigravity.google/api/releases.json
 *   2. https://reset-antigravity.com/api/resets?limit=1
 *   3. https://antigravity-resets-ingest.zixiagdai.workers.dev/health
 * Compares fingerprints against ops/news-ledger.json and prints compact JSON.
 *
 * Usage:
 *   node scripts/ops-news-check.mjs
 *   node scripts/ops-news-check.mjs --seed
 *   node scripts/ops-news-check.mjs --record-post --slug <slug> --title <title> [--x-url <url>] [--source-url <url>] [--douyin-path <path>] [--channel breaking|daily] [--fingerprint <fp>]...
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

const DEFAULT_LEDGER = {
  schemaVersion: 1,
  updatedAt: null,
  lastPostAt: null,
  lastBreakingAt: null,
  lastReleasesHash: null,
  seenFingerprints: [],
  posts: []
};

function parseArgs(argv) {
  const opts = {
    seed: false,
    recordPost: false,
    cooldownHours: 4,
    slug: '',
    title: '',
    xUrl: '',
    sourceUrl: '',
    douyinPath: '',
    channel: 'breaking',
    fingerprints: []
  };

  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--seed') opts.seed = true;
    else if (a === '--record-post') opts.recordPost = true;
    else if (a === '--cooldown-hours' && argv[i + 1]) opts.cooldownHours = Number(argv[++i]) || 4;
    else if (a === '--slug' && argv[i + 1]) opts.slug = argv[++i];
    else if (a === '--title' && argv[i + 1]) opts.title = argv[++i];
    else if (a === '--x-url' && argv[i + 1]) opts.xUrl = argv[++i];
    else if (a === '--source-url' && argv[i + 1]) opts.sourceUrl = argv[++i];
    else if (a === '--douyin-path' && argv[i + 1]) opts.douyinPath = argv[++i];
    else if (a === '--channel' && argv[i + 1]) opts.channel = argv[++i];
    else if (a === '--fingerprint' && argv[i + 1]) {
      const raw = argv[++i];
      for (const fp of raw.split(',').map((s) => s.trim()).filter(Boolean)) {
        opts.fingerprints.push(fp);
      }
    }
  }
  return opts;
}

function loadLedger() {
  try {
    if (!fs.existsSync(LEDGER_PATH)) {
      return structuredClone(DEFAULT_LEDGER);
    }
    const parsed = JSON.parse(fs.readFileSync(LEDGER_PATH, 'utf8'));
    return {
      ...structuredClone(DEFAULT_LEDGER),
      ...parsed,
      seenFingerprints: Array.isArray(parsed.seenFingerprints) ? parsed.seenFingerprints : [],
      posts: Array.isArray(parsed.posts) ? parsed.posts : []
    };
  } catch {
    return structuredClone(DEFAULT_LEDGER);
  }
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

function saveLedger(ledger) {
  fs.mkdirSync(path.dirname(LEDGER_PATH), { recursive: true });
  ledger.updatedAt = new Date().toISOString();
  ledger.seenFingerprints = Array.from(new Set(ledger.seenFingerprints)).slice(-500);
  ledger.posts = ledger.posts.slice(-200);
  fs.writeFileSync(LEDGER_PATH, JSON.stringify(ledger, null, 2) + '\n', 'utf8');
}

async function fetchJson(url, timeoutMs = 10000) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'AntigravityOpsSentinel/1.0 (+https://reset-antigravity.com)',
        Accept: 'application/json'
      }
    });
    if (!res.ok) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}`, data: null };
    }
    const data = await res.json();
    return { ok: true, status: res.status, data };
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || String(err), data: null };
  } finally {
    clearTimeout(timer);
  }
}

function computeHoursSince(isoStr) {
  if (!isoStr) return null;
  const ms = Date.parse(isoStr);
  if (!Number.isFinite(ms)) return null;
  return Math.round(((Date.now() - ms) / 3600000) * 100) / 100;
}

function extractCandidates(releasesData, resetsData) {
  const candidates = [];

  if (releasesData && typeof releasesData === 'object' && releasesData.latest && typeof releasesData.latest === 'object') {
    for (const [product, entry] of Object.entries(releasesData.latest)) {
      if (!entry || typeof entry !== 'object' || !entry.version) continue;
      const version = String(entry.version);
      const date = String(entry.date || 'unknown');
      const relUrl = typeof entry.url === 'string'
        ? (entry.url.startsWith('http') ? entry.url : `https://antigravity.google${entry.url}`)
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

  if (resetsData && typeof resetsData === 'object') {
    if (resetsData.latest && resetsData.latest.event_uid) {
      candidates.push({
        fingerprint: `reset:${resetsData.latest.event_uid}`,
        source: 'reset-antigravity.com/api/resets',
        kind: 'reset',
        eventUid: resetsData.latest.event_uid,
        resetAt: resetsData.latest.reset_at,
        url: resetsData.latest.source_url,
        summaryEn: resetsData.latest.summary_en,
        summaryZh: resetsData.latest.summary_zh
      });
    }
    if (resetsData.planned && resetsData.planned.event_uid) {
      candidates.push({
        fingerprint: `planned:${resetsData.planned.event_uid}`,
        source: 'reset-antigravity.com/api/resets',
        kind: 'planned_reset',
        eventUid: resetsData.planned.event_uid,
        resetAt: resetsData.planned.reset_at,
        url: resetsData.planned.source_url,
        summaryEn: resetsData.planned.summary_en,
        summaryZh: resetsData.planned.summary_zh
      });
    }
  }

  return candidates;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const ledger = loadLedger();

  if (opts.recordPost) {
    const nowIso = new Date().toISOString();
    for (const fp of opts.fingerprints) {
      if (!ledger.seenFingerprints.includes(fp)) {
        ledger.seenFingerprints.push(fp);
      }
    }
    ledger.lastPostAt = nowIso;
    if (opts.channel === 'breaking') {
      ledger.lastBreakingAt = nowIso;
    }
    ledger.posts.push({
      at: nowIso,
      channel: opts.channel,
      slug: opts.slug || `post-${nowIso.slice(0, 10)}`,
      title: opts.title || '',
      xUrl: opts.xUrl || null,
      sourceUrl: opts.sourceUrl || null,
      douyinPath: opts.douyinPath || null,
      fingerprints: opts.fingerprints
    });
    saveLedger(ledger);
    console.log(JSON.stringify({
      recorded: true,
      ledgerPath: LEDGER_PATH,
      lastPostAt: ledger.lastPostAt,
      totalSeen: ledger.seenFingerprints.length,
      totalPosts: ledger.posts.length
    }));
    return;
  }

  const [releasesRes, resetsRes, ingestRes] = await Promise.all([
    fetchJson(RELEASES_URL),
    fetchJson(RESETS_URL),
    fetchJson(INGEST_HEALTH_URL)
  ]);

  const candidates = extractCandidates(releasesRes.data, resetsRes.data);
  const seenSet = new Set(ledger.seenFingerprints);
  const newEvents = candidates.filter((c) => !seenSet.has(c.fingerprint));

  if (opts.seed) {
    for (const c of candidates) {
      seenSet.add(c.fingerprint);
    }
    ledger.seenFingerprints = Array.from(seenSet);
    if (releasesRes.data?.contentHash) {
      ledger.lastReleasesHash = releasesRes.data.contentHash;
    }
    saveLedger(ledger);
  }

  const hoursSinceLastPost = computeHoursSince(ledger.lastPostAt);
  const hoursSinceLastBreaking = computeHoursSince(ledger.lastBreakingAt);
  const withinCooldown = hoursSinceLastBreaking !== null && hoursSinceLastBreaking < opts.cooldownHours;

  const output = {
    hasNew: opts.seed ? false : newEvents.length > 0,
    seeded: opts.seed || undefined,
    checkedAt: new Date().toISOString(),
    hoursSinceLastPost,
    hoursSinceLastBreaking,
    withinCooldown,
    newEvents: opts.seed ? [] : newEvents,
    baselineCount: candidates.length,
    latestResetAt: resetsRes.data?.latest?.reset_at || null,
    activeSubscribers: resetsRes.data?.stats?.activeSubscribers ?? null,
    watchBannerId: resetsRes.data?.watchBanner?.id || null,
    releasesContentHash: releasesRes.data?.contentHash || null,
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

  console.log(JSON.stringify(output, null, 2));
}

main().catch((err) => {
  console.error(JSON.stringify({ error: err?.message || String(err) }));
  process.exit(1);
});

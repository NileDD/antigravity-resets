#!/usr/bin/env node
/**
 * Zero-PR Live Admin API Updater for reset-antigravity.com
 *
 * Reads ADMIN_TOKEN from /Users/dztb/Desktop/AGY-reset/.dev.vars (or process.env.ADMIN_TOKEN)
 * without ever printing it, and directly hot-updates:
 *   1. `banner` -> PUT /api/admin/watch-banner (5-locale live top banner)
 *   2. `reset`  -> POST /api/admin/resets (verified official reset record with Snowflake math & dedupe)
 *                  + optional `--notify` -> POST /api/admin/resets/:id/notify
 *
 * Usage:
 *   node scripts/ops-live-update.mjs banner --file <payload.json> [--dry-run]
 *   node scripts/ops-live-update.mjs reset --file <payload.json> [--notify] [--update] [--dry-run]
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEV_VARS_PATH = path.join(ROOT_DIR, '.dev.vars');
const BASE_URL = process.env.AGY_BASE_URL || 'https://reset-antigravity.com';

const X_SNOWFLAKE_EPOCH = 1288834974657n;
const REQUIRED_LOCALES = ['en', 'zh', 'zh-Hant', 'ja', 'ko'];

/**
 * Extract X status ID from an x.com / twitter.com URL (or raw numeric ID)
 * and decode its exact UTC ISO timestamp via Snowflake math.
 */
export function extractSnowflakeInfo(sourceUrlOrId) {
  const str = String(sourceUrlOrId || '').trim();
  if (!str) return null;
  const match = str.match(/(?:status\/|^)(\d{15,22})(?:$|[/?#])/);
  if (!match) return null;
  const tweetId = match[1];
  const ms = Number((BigInt(tweetId) >> 22n) + X_SNOWFLAKE_EPOCH);
  if (!Number.isFinite(ms) || ms < Date.parse('2020-01-01T00:00:00Z')) return null;
  return {
    tweetId,
    eventUid: `x-status-${tweetId}`,
    iso: new Date(ms).toISOString()
  };
}

/**
 * Validate and normalize a reset record payload (enforces AGENTS.md §1: zero new Date() fallback).
 */
export function validateResetPayload(raw) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Reset payload must be a JSON object.');
  }

  const sourceUrl = typeof raw.source_url === 'string' ? raw.source_url.trim() : '';
  if (!sourceUrl || !/^https:\/\/.+/i.test(sourceUrl)) {
    throw new Error('Verified https:// source_url is required.');
  }

  const sf = extractSnowflakeInfo(sourceUrl);
  let resetAt = null;
  let eventUid = typeof raw.event_uid === 'string' ? raw.event_uid.trim() : '';

  if (sf) {
    resetAt = sf.iso;
    if (!eventUid) eventUid = sf.eventUid;
  } else if (typeof raw.reset_at === 'string' && raw.reset_at.trim()) {
    const parsed = Date.parse(raw.reset_at.trim());
    if (!Number.isFinite(parsed)) {
      throw new Error(`Invalid reset_at ISO timestamp: ${raw.reset_at}`);
    }
    resetAt = new Date(parsed).toISOString();
    if (!eventUid) {
      throw new Error('event_uid is required when source_url is not an X status URL.');
    }
  } else {
    throw new Error('Cannot determine verified reset_at timestamp (provide an X status URL or explicit verified ISO reset_at; never fabricate with current time).');
  }

  const sourceAuthor = typeof raw.source_author === 'string' ? raw.source_author.trim() : '';
  const summaryEn = typeof raw.summary_en === 'string' ? raw.summary_en.trim() : '';
  const summaryZh = typeof raw.summary_zh === 'string' ? raw.summary_zh.trim() : '';

  if (!sourceAuthor) throw new Error('source_author is required (e.g. "@_mohansolo" or "@antigravity").');
  if (!summaryEn || !summaryZh) throw new Error('Both summary_en and summary_zh are required.');

  return {
    event_uid: eventUid,
    reset_at: resetAt,
    status: raw.status === 'pending' ? 'pending' : 'published',
    event_kind: raw.event_kind === 'planned' ? 'planned' : 'confirmed',
    scope: typeof raw.scope === 'string' && raw.scope.trim() ? raw.scope.trim() : 'global',
    source_type: typeof raw.source_type === 'string' && raw.source_type.trim() ? raw.source_type.trim() : (sf ? 'x_rss' : 'official'),
    source_url: sourceUrl,
    source_author: sourceAuthor,
    summary_en: summaryEn,
    summary_zh: summaryZh,
    tweetId: sf ? sf.tweetId : null
  };
}

/**
 * Validate and normalize a 5-locale watch banner payload for PUT /api/admin/watch-banner.
 */
export function validateBannerPayload(raw, nowDate = new Date()) {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Banner payload must be a JSON object.');
  }
  if (raw.clear === true) {
    return { clear: true };
  }

  const id = typeof raw.id === 'string' ? raw.id.trim() : '';
  if (!/^[a-zA-Z0-9._-]{2,64}$/.test(id)) {
    throw new Error('Valid banner id (2-64 chars, alphanumeric/._-) is required.');
  }

  const checkItem = (item, idx) => {
    if (!item || typeof item !== 'object') {
      throw new Error(`Banner item #${idx + 1} must be an object.`);
    }
    const body = item.body;
    if (!body || typeof body !== 'object') {
      throw new Error(`Banner item #${idx + 1} requires a 5-locale body object.`);
    }
    for (const loc of REQUIRED_LOCALES) {
      if (typeof body[loc] !== 'string' || !body[loc].trim()) {
        throw new Error(`Banner item #${idx + 1} missing non-empty body.${loc}.`);
      }
    }
    return item;
  };

  let expiresAt = raw.expiresAt;
  if (!expiresAt) {
    expiresAt = new Date(nowDate.getTime() + 7 * 24 * 60 * 60 * 1000).toISOString();
  } else if (!Number.isFinite(Date.parse(expiresAt))) {
    throw new Error(`Invalid expiresAt ISO timestamp: ${expiresAt}`);
  }

  if (Array.isArray(raw.items)) {
    if (raw.items.length === 0 || raw.items.length > 5) {
      throw new Error('Banner items array must have 1 to 5 entries.');
    }
    raw.items.forEach(checkItem);
    return {
      ...raw,
      id,
      expiresAt
    };
  }

  checkItem(raw, 0);
  return {
    ...raw,
    id,
    expiresAt
  };
}

function loadAdminToken() {
  if (process.env.ADMIN_TOKEN && process.env.ADMIN_TOKEN.trim()) {
    return process.env.ADMIN_TOKEN.trim();
  }
  if (!fs.existsSync(DEV_VARS_PATH)) {
    throw new Error('ADMIN_TOKEN not found in env or .dev.vars');
  }
  const lines = fs.readFileSync(DEV_VARS_PATH, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const key = trimmed.slice(0, eq).trim();
    if (key === 'ADMIN_TOKEN') {
      let val = trimmed.slice(eq + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      if (val) return val;
    }
  }
  throw new Error('ADMIN_TOKEN key not found inside .dev.vars');
}

async function apiRequest(method, urlPath, token, body = null) {
  const res = await fetch(`${BASE_URL}${urlPath}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
      'User-Agent': 'AntigravityOpsLiveUpdate/1.0'
    },
    body: body ? JSON.stringify(body) : undefined
  });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = { raw: text.slice(0, 500) };
  }
  return { ok: res.ok, status: res.status, data: json };
}

function parseCliArgs(argv) {
  const cmd = argv[0] || '';
  const opts = { cmd, file: '', notify: false, update: false, dryRun: false };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--file' && argv[i + 1]) opts.file = argv[++i];
    else if (a === '--notify') opts.notify = true;
    else if (a === '--update') opts.update = true;
    else if (a === '--dry-run') opts.dryRun = true;
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (!['banner', 'reset'].includes(opts.cmd) || !opts.file) {
    throw new Error(
      'Usage: node scripts/ops-live-update.mjs <banner|reset> --file <payload.json> [--notify] [--update] [--dry-run]'
    );
  }

  const raw = JSON.parse(fs.readFileSync(path.resolve(opts.file), 'utf8'));

  if (opts.cmd === 'banner') {
    const payload = validateBannerPayload(raw);
    if (opts.dryRun) {
      console.log(JSON.stringify({ ok: true, dryRun: true, action: 'PUT /api/admin/watch-banner', payload }, null, 2));
      return;
    }
    const token = loadAdminToken();
    const res = await apiRequest('PUT', '/api/admin/watch-banner', token, payload);
    if (!res.ok) {
      throw new Error(`PUT /api/admin/watch-banner failed (HTTP ${res.status}): ${JSON.stringify(res.data)}`);
    }
    console.log(JSON.stringify({ ok: true, action: 'banner', status: res.status, bannerId: payload.id || null, result: res.data }, null, 2));
    return;
  }

  if (opts.cmd === 'reset') {
    const validated = validateResetPayload(raw);
    const { tweetId, ...apiPayload } = validated;

    if (opts.dryRun) {
      console.log(
        JSON.stringify(
          {
            ok: true,
            dryRun: true,
            action: 'POST /api/admin/resets',
            notify: opts.notify,
            update: opts.update,
            payload: apiPayload
          },
          null,
          2
        )
      );
      return;
    }

    const token = loadAdminToken();

    // Dedupe against existing live records before creating
    const existingRes = await apiRequest('GET', '/api/admin/resets', token);
    if (!existingRes.ok) {
      throw new Error(`GET /api/admin/resets failed (HTTP ${existingRes.status}): ${JSON.stringify(existingRes.data)}`);
    }
    const items = Array.isArray(existingRes.data?.items) ? existingRes.data.items : [];
    const duplicate = items.find((item) => {
      if (item.event_uid === apiPayload.event_uid) return true;
      if (tweetId && typeof item.source_url === 'string' && item.source_url.includes(`/status/${tweetId}`)) {
        return true;
      }
      return false;
    });

    if (duplicate) {
      if (opts.update) {
        const patchRes = await apiRequest('PATCH', `/api/admin/resets/${duplicate.id}`, token, {
          summary_en: apiPayload.summary_en,
          summary_zh: apiPayload.summary_zh,
          scope: apiPayload.scope,
          event_kind: apiPayload.event_kind
        });
        if (!patchRes.ok) {
          throw new Error(`PATCH /api/admin/resets/${duplicate.id} failed (HTTP ${patchRes.status}): ${JSON.stringify(patchRes.data)}`);
        }
        console.log(
          JSON.stringify(
            {
              ok: true,
              action: 'reset_updated',
              deduplicated: true,
              existingId: duplicate.id,
              item: patchRes.data?.item || null
            },
            null,
            2
          )
        );
        return;
      }
      console.log(
        JSON.stringify(
          {
            ok: true,
            action: 'reset',
            deduplicated: true,
            existingId: duplicate.id,
            eventUid: duplicate.event_uid,
            resetAt: duplicate.reset_at
          },
          null,
          2
        )
      );
      return;
    }

    const createRes = await apiRequest('POST', '/api/admin/resets', token, apiPayload);
    if (!createRes.ok) {
      throw new Error(`POST /api/admin/resets failed (HTTP ${createRes.status}): ${JSON.stringify(createRes.data)}`);
    }

    const createdItem = createRes.data?.item || null;
    let notifyResult = null;
    if (opts.notify && createdItem?.id && createdItem.status === 'published') {
      const notifyRes = await apiRequest('POST', `/api/admin/resets/${createdItem.id}/notify`, token, {});
      notifyResult = { ok: notifyRes.ok, status: notifyRes.status, data: notifyRes.data };
    }

    console.log(
      JSON.stringify(
        {
          ok: true,
          action: 'reset',
          deduplicated: false,
          item: createdItem,
          notifyResult
        },
        null,
        2
      )
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exit(1);
  });
}

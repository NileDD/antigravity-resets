import { jsonResponse, sha256Hex, type Env, type ResetItem, type WatchBannerItem, type WatchBannerLocale, type WatchBannerOverride } from './types.ts';
import { isSafeWatchBannerHref, parseActiveWatchBanner, purgeResetsEdgeCache, WATCH_BANNER_KV_KEY } from './resets.ts';
import { dispatchVerificationEmail } from './subscribe.ts';
import { hasEmailProvider, sendBatchResetEmails, sendTransactionalEmail } from './email.ts';
import {
  DEFAULT_CHAT_URL,
  NEW_YEAR_2027_SEND_AT_UTC,
  readNewYearEmailStatus,
  sendNewYearBroadcast,
  sendNewYearPreviewEmail
} from './newyear-email.ts';
import {
  findMatchingVisitorBlock,
  generateBlockId,
  loadVisitorBlocks,
  normalizeBlockId,
  normalizeBlockMessage,
  normalizeIpHash,
  saveVisitorBlocks,
  type VisitorBlockEntry
} from './visitor-blocks.ts';

const WATCH_BANNER_LOCALES: WatchBannerLocale[] = ['en', 'zh', 'zh-Hant', 'ja', 'ko'];
const DEFAULT_OPS_NOTIFY_EMAIL = 'zixiagdai@gmail.com';
const SIMPLE_EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function normalizeLocalizedField(
  input: unknown,
  localesInput: unknown,
  nestedKey: 'tag' | 'body' | 'ctaLabel',
  maxLen: number
): Record<WatchBannerLocale, string> | null {
  const map: Partial<Record<WatchBannerLocale, string>> = {};

  if (typeof input === 'string' && input.trim()) {
    map.en = input.trim().slice(0, maxLen);
  } else if (input && typeof input === 'object') {
    const obj = input as Record<string, unknown>;
    for (const loc of WATCH_BANNER_LOCALES) {
      const val = obj[loc] ?? (loc === 'zh-Hant' ? obj['zh-hant'] : undefined);
      if (typeof val === 'string' && val.trim()) {
        map[loc] = val.trim().slice(0, maxLen);
      }
    }
  }

  if (localesInput && typeof localesInput === 'object') {
    const locObj = localesInput as Record<string, Record<string, unknown> | undefined>;
    for (const loc of WATCH_BANNER_LOCALES) {
      const entry = locObj[loc] ?? (loc === 'zh-Hant' ? locObj['zh-hant'] : undefined);
      const val = entry?.[nestedKey];
      if (!map[loc] && typeof val === 'string' && val.trim()) {
        map[loc] = val.trim().slice(0, maxLen);
      }
    }
  }

  const fallback = map.en || map.zh || Object.values(map).find((v) => Boolean(v));
  if (!fallback) return null;

  const normalized = {} as Record<WatchBannerLocale, string>;
  for (const loc of WATCH_BANNER_LOCALES) {
    normalized[loc] = (map[loc] || fallback).slice(0, maxLen);
  }
  return normalized;
}

export function checkAdminAuth(request: Request, env: Env): boolean {
  if (!env.ADMIN_TOKEN) return false;
  const authHeader = request.headers.get('Authorization') || '';
  const token = authHeader.replace(/^Bearer\s+/i, '').trim();
  return token === env.ADMIN_TOKEN;
}

export async function handleAdminGetResets(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const statusFilter = url.searchParams.get('status');

  let query = 'SELECT * FROM resets';
  const params: string[] = [];

  if (statusFilter && ['published', 'pending', 'rejected'].includes(statusFilter)) {
    query += ' WHERE status = ?';
    params.push(statusFilter);
  }

  query += ' ORDER BY reset_at DESC LIMIT 100';

  const stmt = params.length > 0 ? env.DB.prepare(query).bind(...params) : env.DB.prepare(query);
  const { results } = await stmt.all<ResetItem>();

  return jsonResponse({ items: results || [] });
}

export async function handleAdminCreateReset(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const resetAt = body.reset_at ? new Date(body.reset_at).toISOString() : new Date().toISOString();
  const eventUid = body.event_uid || `manual-${Date.now()}`;
  const status = body.status === 'pending' ? 'pending' : 'published';
  const eventKind = body.event_kind === 'planned' ? 'planned' : 'confirmed';
  const scope = body.scope || 'global';
  const sourceType = body.source_type || 'manual';
  const sourceUrl = body.source_url || 'https://reset-antigravity.com';
  const sourceAuthor = body.source_author || 'Admin Manual Entry';
  const summaryEn = body.summary_en || 'Antigravity quota reset manually recorded by admin.';
  const summaryZh = body.summary_zh || '管理员手动录入 Antigravity 额度重置事件。';

  const res = await env.DB.prepare(
    `INSERT INTO resets (
      event_uid, reset_at, status, event_kind, confidence, scope,
      source_type, source_url, source_author,
      summary_en, summary_zh
    ) VALUES (?, ?, ?, ?, 'manual', ?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(
      eventUid,
      resetAt,
      status,
      eventKind,
      scope,
      sourceType,
      sourceUrl,
      sourceAuthor,
      summaryEn,
      summaryZh
    )
    .first<ResetItem>();

  await purgeResetsEdgeCache(new URL(request.url).origin);
  return jsonResponse({ success: true, item: res }, 201);
}

export async function handleAdminPatchReset(request: Request, env: Env, idStr: string): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const id = parseInt(idStr, 10);
  if (isNaN(id)) {
    return jsonResponse({ error: 'Invalid ID' }, 400);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const updates: string[] = [];
  const bindings: any[] = [];

  if (body.status && ['published', 'pending', 'rejected'].includes(body.status)) {
    updates.push('status = ?');
    bindings.push(body.status);
  }
  if (body.event_kind && ['confirmed', 'planned'].includes(body.event_kind)) {
    updates.push('event_kind = ?');
    bindings.push(body.event_kind);
  }
  if (body.reset_at) {
    updates.push('reset_at = ?');
    bindings.push(new Date(body.reset_at).toISOString());
  }
  if (body.summary_en) {
    updates.push('summary_en = ?');
    bindings.push(body.summary_en);
  }
  if (body.summary_zh) {
    updates.push('summary_zh = ?');
    bindings.push(body.summary_zh);
  }
  if (body.scope) {
    updates.push('scope = ?');
    bindings.push(body.scope);
  }

  if (updates.length === 0) {
    return jsonResponse({ error: 'No fields to update' }, 400);
  }

  bindings.push(id);
  const sql = `UPDATE resets SET ${updates.join(', ')} WHERE id = ? RETURNING *`;
  const updated = await env.DB.prepare(sql).bind(...bindings).first<ResetItem>();

  await purgeResetsEdgeCache(new URL(request.url).origin);
  return jsonResponse({ success: true, item: updated });
}

export async function handleAdminGetSubscribers(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const counts = await env.DB.prepare(
    `SELECT 
      COUNT(*) as total,
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending,
      SUM(CASE WHEN status = 'unsubscribed' THEN 1 ELSE 0 END) as unsubscribed,
      SUM(CASE WHEN status = 'active' AND locale = 'zh' THEN 1 ELSE 0 END) as active_zh,
      SUM(CASE WHEN status = 'active' AND locale = 'en' THEN 1 ELSE 0 END) as active_en
     FROM subscribers`
  ).first<{
    total: number;
    active: number;
    pending: number;
    unsubscribed: number;
    active_zh: number;
    active_en: number;
  }>();

  let subscribers: Array<{
    id: number;
    email: string;
    locale: string;
    status: string;
    visit_count: number;
    last_active_at: string;
    visitor_id: string;
    resend_count: number;
    last_resent_at: string | null;
    created_at: string;
  }> = [];

  try {
    const { results } = await env.DB.prepare(
      `SELECT id, email, locale, status, visit_count, last_active_at,
              substr(last_ip_hash, 1, 8) as visitor_id,
              COALESCE(resend_count, 0) as resend_count,
              last_resent_at,
              created_at
       FROM subscribers
       ORDER BY visit_count DESC, created_at DESC
       LIMIT 200`
    ).all<(typeof subscribers)[number]>();
    subscribers = results || [];
  } catch {
    const { results } = await env.DB.prepare(
      `SELECT id, email, locale, status, visit_count, last_active_at, substr(last_ip_hash, 1, 8) as visitor_id, created_at
       FROM subscribers
       ORDER BY visit_count DESC, created_at DESC
       LIMIT 200`
    ).all<any>();
    subscribers = (results || []).map((r: any) => ({ ...r, resend_count: 0, last_resent_at: null }));
  }

  return jsonResponse({ stats: counts, subscribers });
}

interface PendingResendCandidate {
  id: number;
  email: string;
  locale: string;
  status: string;
  resend_count: number;
}

async function resendSinglePendingRow(
  env: Env,
  row: PendingResendCandidate
): Promise<{ ok: boolean; status: number; error?: string }> {
  if (row.status !== 'pending') {
    return { ok: false, status: 400, error: 'Only pending subscribers can receive a confirmation resend.' };
  }
  if (Number(row.resend_count || 0) >= 1) {
    return { ok: false, status: 409, error: 'Confirmation email has already been resent once (1-resend limit).' };
  }

  const rawVerifyToken = crypto.randomUUID();
  const verifyTokenHash = await sha256Hex(rawVerifyToken);
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();

  await env.DB.prepare(
    `UPDATE subscribers
     SET verify_token_hash = ?,
         verify_expires_at = ?
     WHERE id = ? AND status = 'pending'`
  )
    .bind(verifyTokenHash, expiresAt, row.id)
    .run();

  const mailRes = await dispatchVerificationEmail(env, row.email, row.locale, rawVerifyToken);
  if (!mailRes.ok) {
    return mailRes;
  }

  await env.DB.prepare(
    `UPDATE subscribers
     SET resend_count = COALESCE(resend_count, 0) + 1,
         last_resent_at = datetime('now')
     WHERE id = ?`
  )
    .bind(row.id)
    .run();

  return { ok: true, status: 200 };
}

export async function handleAdminResendSubscriber(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: { id?: number; mode?: string };
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  if (body.mode === 'stale_pending') {
    const { results } = await env.DB.prepare(
      `SELECT id, email, locale, status, COALESCE(resend_count, 0) as resend_count
       FROM subscribers
       WHERE status = 'pending'
         AND COALESCE(resend_count, 0) = 0
         AND created_at <= datetime('now', '-1 hour')
       ORDER BY created_at ASC
       LIMIT 25`
    ).all<PendingResendCandidate>();

    const targets = results || [];
    let sent = 0;
    let failed = 0;
    for (const row of targets) {
      const r = await resendSinglePendingRow(env, row);
      if (r.ok) sent++;
      else failed++;
    }
    return jsonResponse({
      success: true,
      mode: 'stale_pending',
      eligible: targets.length,
      sent,
      failed
    });
  }

  const id = Number(body.id);
  if (!Number.isInteger(id) || id <= 0) {
    return jsonResponse({ error: 'Valid subscriber id or mode="stale_pending" is required' }, 400);
  }

  const row = await env.DB.prepare(
    `SELECT id, email, locale, status, COALESCE(resend_count, 0) as resend_count
     FROM subscribers
     WHERE id = ?
     LIMIT 1`
  )
    .bind(id)
    .first<PendingResendCandidate>();

  if (!row) {
    return jsonResponse({ error: 'Subscriber not found' }, 404);
  }

  const res = await resendSinglePendingRow(env, row);
  if (!res.ok) {
    return jsonResponse({ error: res.error || 'Failed to resend confirmation' }, res.status);
  }

  return jsonResponse({ success: true, id: row.id, sent: 1 });
}

export async function handleAdminGetLogs(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const { results } = await env.DB.prepare(
    'SELECT * FROM ingest_logs ORDER BY created_at DESC LIMIT 50'
  ).all();

  let ingestHealth: any = null;
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch('https://antigravity-resets-ingest.zixiagdai.workers.dev/health', {
      signal: controller.signal
    });
    clearTimeout(timer);
    if (res.ok) {
      ingestHealth = await res.json();
    }
  } catch {
    ingestHealth = null;
  }

  return jsonResponse({ logs: results || [], ingestHealth });
}

export async function handleAdminOverview(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const subCounts = await env.DB.prepare(
    `SELECT 
      SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active,
      SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) as pending
     FROM subscribers`
  ).first<{ active: number | null; pending: number | null }>();

  const resetCount = await env.DB.prepare(
    `SELECT COUNT(*) as cnt FROM resets WHERE status = 'published'`
  ).first<{ cnt: number }>();

  const tapTotalRow = await env.DB.prepare(
    `SELECT count FROM tap_stats WHERE bucket = 'global_total'`
  ).first<{ count: number }>();

  const now = new Date();
  const hktNow = new Date(now.getTime() + 8 * 3600 * 1000);
  const todayStr = hktNow.toISOString().slice(0, 10);
  const hourBucket = `hour:${now.toISOString().slice(0, 13)}`;
  const tapHourRow = await env.DB.prepare(
    `SELECT count FROM tap_stats WHERE bucket = ?`
  ).bind(hourBucket).first<{ count: number }>();

  let todayPv = 0;
  let todayUv = 0;
  let todayAdminPv = 0;
  let totalPv = 0;
  let recentVisits: Array<{ day: string; pv: number; uv: number; admin_pv: number }> = [];
  let recentVisitors: Array<{
    day: string;
    ip_hash: string;
    visitor_id: string;
    hits: number;
    country: string;
    city: string;
    referer: string;
    device: string;
    is_admin: number;
    last_seen_at: string;
    blocked: boolean;
    block_message: string;
  }> = [];
  let visitorBlocks: VisitorBlockEntry[] = [];
  let recentLocaleBreakdown: Array<{ locale: string; pv: number }> = [];
  let recentTopPages: Array<{ page_path: string; locale: string; pv: number }> = [];

  try {
    const todayVisitRow = await env.DB.prepare(
      `SELECT pv, uv, admin_pv FROM daily_visits WHERE day = ?`
    ).bind(todayStr).first<{ pv: number; uv: number; admin_pv: number }>();
    todayPv = Number(todayVisitRow?.pv || 0);
    todayUv = Number(todayVisitRow?.uv || 0);
    todayAdminPv = Number(todayVisitRow?.admin_pv || 0);

    const totalVisitRow = await env.DB.prepare(
      `SELECT SUM(pv) as total_pv FROM daily_visits`
    ).first<{ total_pv: number | null }>();
    totalPv = Number(totalVisitRow?.total_pv || 0);

    const { results: visitRows } = await env.DB.prepare(
      `SELECT day, pv, uv, admin_pv FROM daily_visits ORDER BY day DESC LIMIT 7`
    ).all<{ day: string; pv: number; uv: number; admin_pv: number }>();
    recentVisits = visitRows || [];

    visitorBlocks = await loadVisitorBlocks(env, { bypassCache: true });

    const { results: visitorRows } = await env.DB.prepare(
      `SELECT day, ip_hash, substr(ip_hash, 1, 8) as visitor_id, hits, country, city, referer, device, is_admin, last_seen_at
       FROM daily_visit_uniques
       ORDER BY day DESC, hits DESC, last_seen_at DESC
       LIMIT 100`
    ).all<{
      day: string;
      ip_hash: string;
      visitor_id: string;
      hits: number;
      country: string;
      city: string;
      referer: string;
      device: string;
      is_admin: number;
      last_seen_at: string;
    }>();
    recentVisitors = (visitorRows || []).map((row) => {
      const matchedBlock = findMatchingVisitorBlock(row.ip_hash || row.visitor_id || '', visitorBlocks);
      return {
        ...row,
        blocked: Boolean(matchedBlock),
        block_message: matchedBlock?.message || ''
      };
    });

    try {
      const sevenDaysAgo = new Date(hktNow.getTime() - 6 * 24 * 3600 * 1000).toISOString().slice(0, 10);
      const { results: locRows } = await env.DB.prepare(
        `SELECT locale, SUM(pv) as pv
         FROM daily_page_views
         WHERE day >= ?
         GROUP BY locale
         ORDER BY pv DESC`
      )
        .bind(sevenDaysAgo)
        .all<{ locale: string; pv: number }>();
      recentLocaleBreakdown = locRows || [];

      const { results: pageRows } = await env.DB.prepare(
        `SELECT page_path, locale, SUM(pv) as pv
         FROM daily_page_views
         WHERE day >= ?
         GROUP BY page_path, locale
         ORDER BY pv DESC
         LIMIT 12`
      )
        .bind(sevenDaysAgo)
        .all<{ page_path: string; locale: string; pv: number }>();
      recentTopPages = pageRows || [];
    } catch {
      // Graceful fallback before 0011 migration is applied
    }
  } catch {
    // Graceful fallback if table is not yet populated
  }

  return jsonResponse({
    activeSubscribers: Number(subCounts?.active || 0),
    pendingSubscribers: Number(subCounts?.pending || 0),
    publishedResets: Number(resetCount?.cnt || 0),
    totalTaps: Number(tapTotalRow?.count || 0),
    lastHourTaps: Number(tapHourRow?.count || 0),
    todayPv,
    todayUv,
    todayAdminPv,
    totalPv,
    recentVisits,
    recentVisitors,
    visitorBlocks,
    recentLocaleBreakdown,
    recentTopPages
  });
}

export async function handleAdminGetVisitorBlocks(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const blocks = await loadVisitorBlocks(env, { bypassCache: true });
  return jsonResponse({ blocks });
}

export async function handleAdminPutVisitorBlocks(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const ipHash = normalizeIpHash(body?.ipHash ?? body?.ip_hash);
  if (!ipHash) {
    return jsonResponse({ error: 'Valid ipHash (8-32 hex characters) is required' }, 400);
  }

  const message = normalizeBlockMessage(body?.message);
  const stickyCookie = body?.stickyCookie !== false;
  const cookieOnly = Boolean(body?.cookieOnly);
  const existing = await loadVisitorBlocks(env, { bypassCache: true });
  const prev = existing.find((item) => item.ipHash === ipHash);
  const next = existing.filter((item) => item.ipHash !== ipHash);
  const entry: VisitorBlockEntry = {
    id: prev?.id || generateBlockId(),
    ipHash,
    message,
    stickyCookie,
    cookieOnly,
    createdAt: prev?.createdAt || new Date().toISOString()
  };
  next.unshift(entry);

  await saveVisitorBlocks(env, next);
  return jsonResponse({ success: true, block: entry, blocks: next });
}

export async function handleAdminPatchVisitorBlocks(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const targetId = normalizeBlockId(body?.id);
  const targetHash = normalizeIpHash(body?.ipHash ?? body?.ip_hash);
  if (!targetId && !targetHash) {
    return jsonResponse({ error: 'Valid id or ipHash is required' }, 400);
  }

  const existing = await loadVisitorBlocks(env, { bypassCache: true });
  let updated: VisitorBlockEntry | null = null;
  const next = existing.map((item) => {
    const matched =
      (targetId && item.id === targetId) ||
      (targetHash && (item.ipHash === targetHash || item.ipHash.startsWith(targetHash)));
    if (!matched) return item;
    const nextItem: VisitorBlockEntry = {
      ...item,
      message: body?.message !== undefined ? normalizeBlockMessage(body.message) : item.message,
      stickyCookie: body?.stickyCookie !== undefined ? Boolean(body.stickyCookie) : item.stickyCookie,
      cookieOnly: body?.cookieOnly !== undefined ? Boolean(body.cookieOnly) : item.cookieOnly
    };
    updated = nextItem;
    return nextItem;
  });

  if (!updated) {
    return jsonResponse({ error: 'Visitor block rule not found' }, 404);
  }

  await saveVisitorBlocks(env, next);
  return jsonResponse({ success: true, block: updated, blocks: next });
}

export async function handleAdminDeleteVisitorBlocks(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any = {};
  try {
    const text = await request.text();
    if (text.trim()) {
      body = JSON.parse(text);
    }
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  if (body?.clearAll === true) {
    await saveVisitorBlocks(env, []);
    return jsonResponse({ success: true, cleared: true, blocks: [] });
  }

  const url = new URL(request.url);
  const targetId = normalizeBlockId(body?.id ?? url.searchParams.get('id'));
  const rawTarget = body?.ipHash ?? body?.ip_hash ?? url.searchParams.get('ipHash') ?? '';
  const targetHash = normalizeIpHash(rawTarget);
  if (!targetId && !targetHash) {
    return jsonResponse({ error: 'Valid id, ipHash (8-32 hex characters), or clearAll=true is required' }, 400);
  }

  const existing = await loadVisitorBlocks(env, { bypassCache: true });
  const next = existing.filter((item) => {
    if (targetId && item.id === targetId) return false;
    if (
      targetHash &&
      (item.ipHash === targetHash || item.ipHash.startsWith(targetHash) || targetHash.startsWith(item.ipHash))
    ) {
      return false;
    }
    return true;
  });
  await saveVisitorBlocks(env, next);
  return jsonResponse({ success: true, removed: targetId || targetHash, blocks: next });
}

interface GrowthItem {
  id: number;
  kind: 'pr' | 'post';
  platform: string;
  title: string;
  url: string;
  status: string;
  notes: string;
  created_at: string;
}

export async function handleAdminGetGrowth(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const shouldSync = url.searchParams.get('sync') === '1';

  const { results } = await env.DB.prepare(
    'SELECT * FROM growth_items ORDER BY kind ASC, id DESC'
  ).all<GrowthItem>();

  const items = results || [];

  if (shouldSync) {
    await Promise.all(
      items
        .filter((i) => i.kind === 'pr' && i.url)
        .map(async (item) => {
          const m = item.url.match(/github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/i);
          if (!m) return;
          try {
            const controller = new AbortController();
            const timer = setTimeout(() => controller.abort(), 3500);
            const res = await fetch(`https://api.github.com/repos/${m[1]}/${m[2]}/pulls/${m[3]}`, {
              signal: controller.signal,
              headers: {
                Accept: 'application/vnd.github+json',
                'User-Agent': 'AntigravityResetsAdmin/1.0'
              }
            });
            clearTimeout(timer);
            if (!res.ok) return;
            const pr = (await res.json()) as any;
            const newStatus = pr.merged ? 'merged' : pr.state === 'closed' ? 'closed' : 'open';
            if (newStatus !== item.status) {
              item.status = newStatus;
              await env.DB.prepare('UPDATE growth_items SET status = ? WHERE id = ?')
                .bind(newStatus, item.id)
                .run();
            }
          } catch {
            // Keep existing status if GitHub rate-limits or times out
          }
        })
    );
  }

  return jsonResponse({ items });
}

export async function handleAdminCreateGrowth(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const kind = body.kind === 'pr' ? 'pr' : 'post';
  const platform = String(body.platform || (kind === 'pr' ? 'GitHub' : 'Community')).slice(0, 40);
  const title = String(body.title || '').trim().slice(0, 160);
  const itemUrl = String(body.url || '').trim().slice(0, 300);
  const status = String(body.status || (kind === 'pr' ? 'open' : 'pending')).slice(0, 20);
  const notes = String(body.notes || '').trim().slice(0, 200);

  if (!title) {
    return jsonResponse({ error: 'Title is required' }, 400);
  }

  const row = await env.DB.prepare(
    `INSERT INTO growth_items (kind, platform, title, url, status, notes)
     VALUES (?, ?, ?, ?, ?, ?) RETURNING *`
  )
    .bind(kind, platform, title, itemUrl, status, notes)
    .first<GrowthItem>();

  return jsonResponse({ success: true, item: row }, 201);
}

export async function handleAdminPatchGrowth(request: Request, env: Env, idStr: string): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const id = parseInt(idStr, 10);
  if (isNaN(id)) return jsonResponse({ error: 'Invalid ID' }, 400);

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const updates: string[] = [];
  const bindings: any[] = [];
  if (typeof body.status === 'string') {
    updates.push('status = ?');
    bindings.push(body.status.slice(0, 20));
  }
  if (typeof body.url === 'string') {
    updates.push('url = ?');
    bindings.push(body.url.trim().slice(0, 300));
  }
  if (typeof body.notes === 'string') {
    updates.push('notes = ?');
    bindings.push(body.notes.trim().slice(0, 200));
  }
  if (typeof body.title === 'string' && body.title.trim()) {
    updates.push('title = ?');
    bindings.push(body.title.trim().slice(0, 160));
  }

  if (updates.length === 0) return jsonResponse({ error: 'No fields to update' }, 400);
  bindings.push(id);
  const updated = await env.DB.prepare(
    `UPDATE growth_items SET ${updates.join(', ')} WHERE id = ? RETURNING *`
  )
    .bind(...bindings)
    .first<GrowthItem>();

  await purgeResetsEdgeCache(new URL(request.url).origin);
  return jsonResponse({ success: true, item: updated });
}

export async function handleAdminDeleteGrowth(request: Request, env: Env, idStr: string): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }
  const id = parseInt(idStr, 10);
  if (isNaN(id)) return jsonResponse({ error: 'Invalid ID' }, 400);

  await env.DB.prepare('DELETE FROM growth_items WHERE id = ?').bind(id).run();
  return jsonResponse({ success: true });
}

export async function handleAdminGetWatchBanner(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const row = await env.DB.prepare('SELECT value, updated_at FROM system_kv WHERE key = ? LIMIT 1')
    .bind(WATCH_BANNER_KV_KEY)
    .first<{ value: string; updated_at: string }>();

  const active = parseActiveWatchBanner(row?.value);
  let stored: unknown = null;
  if (row?.value) {
    try {
      stored = JSON.parse(row.value);
    } catch {
      stored = null;
    }
  }

  return jsonResponse({
    watchBanner: active,
    stored,
    updatedAt: row?.updated_at || null
  });
}

export async function handleAdminPutWatchBanner(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const origin = new URL(request.url).origin;

  if (body?.clear === true) {
    await env.DB.prepare('DELETE FROM system_kv WHERE key = ?')
      .bind(WATCH_BANNER_KV_KEY)
      .run();
    await purgeResetsEdgeCache(origin);
    return jsonResponse({ success: true, cleared: true, watchBanner: null });
  }

  const id = typeof body?.id === 'string' ? body.id.trim() : '';
  if (!/^[a-zA-Z0-9._-]{2,64}$/.test(id)) {
    return jsonResponse({ error: 'Valid banner id (2-64 chars, alphanumeric/._-) is required' }, 400);
  }

  const buildItem = (raw: any, fallbackItemId: string): { item?: WatchBannerItem; error?: string } => {
    const localizedBody = normalizeLocalizedField(raw?.body, raw?.locales, 'body', 280);
    if (!localizedBody) {
      return { error: 'At least one non-empty body translation is required for each banner item' };
    }

    const localizedTag = normalizeLocalizedField(raw?.tag, raw?.locales, 'tag', 48) || {
      en: 'BREAKING',
      zh: '官方动态',
      'zh-Hant': '官方動態',
      ja: '公式速報',
      ko: '공식 속보'
    };

    const localizedCta = normalizeLocalizedField(raw?.ctaLabel, raw?.locales, 'ctaLabel', 64) || {
      en: 'Read details →',
      zh: '查看详情 →',
      'zh-Hant': '查看詳情 →',
      ja: '詳細を見る →',
      ko: '자세히 보기 →'
    };

    const ctaHref = typeof raw?.ctaHref === 'string' && raw.ctaHref.trim()
      ? raw.ctaHref.trim()
      : '#helium-guide';
    if (!isSafeWatchBannerHref(ctaHref)) {
      return { error: 'ctaHref must be a relative path/hash or http(s) URL' };
    }

    const rawItemId = typeof raw?.id === 'string' ? raw.id.trim() : '';
    const itemId = /^[a-zA-Z0-9._-]{2,64}$/.test(rawItemId) ? rawItemId : fallbackItemId;

    return {
      item: {
        id: itemId,
        tag: localizedTag,
        body: localizedBody,
        ctaLabel: localizedCta,
        ctaHref
      }
    };
  };

  const items: WatchBannerItem[] = [];
  if (Array.isArray(body?.items)) {
    if (body.items.length === 0 || body.items.length > 5) {
      return jsonResponse({ error: 'items must contain between 1 and 5 banner entries' }, 400);
    }
    for (let i = 0; i < body.items.length; i++) {
      const built = buildItem(body.items[i], `${id}-${i + 1}`);
      if (built.error || !built.item) {
        return jsonResponse({ error: built.error || 'Invalid banner item' }, 400);
      }
      items.push(built.item);
    }
  } else {
    const built = buildItem(body, id);
    if (built.error || !built.item) {
      return jsonResponse({ error: built.error || 'Invalid banner payload' }, 400);
    }
    items.push(built.item);
  }

  let rotateMs = 6000;
  if (body?.rotateMs !== undefined && body?.rotateMs !== null) {
    const parsedRotate = Number(body.rotateMs);
    if (!Number.isFinite(parsedRotate) || parsedRotate < 3000 || parsedRotate > 30000) {
      return jsonResponse({ error: 'rotateMs must be a number between 3000 and 30000' }, 400);
    }
    rotateMs = Math.round(parsedRotate);
  }

  let expiresAt: string | null = null;
  if (body?.expiresAt !== undefined && body?.expiresAt !== null && body?.expiresAt !== '') {
    const parsedExp = Date.parse(String(body.expiresAt));
    if (!Number.isFinite(parsedExp)) {
      return jsonResponse({ error: 'Invalid expiresAt ISO timestamp' }, 400);
    }
    expiresAt = new Date(parsedExp).toISOString();
  }

  const primary = items[0];
  const record: WatchBannerOverride = {
    id,
    tag: primary.tag,
    body: primary.body,
    ctaLabel: primary.ctaLabel,
    ctaHref: primary.ctaHref,
    items,
    rotateMs,
    expiresAt,
    updatedAt: new Date().toISOString()
  };

  await env.DB.prepare(
    `INSERT INTO system_kv (key, value, updated_at)
     VALUES (?, ?, datetime('now'))
     ON CONFLICT(key) DO UPDATE SET
       value = excluded.value,
       updated_at = datetime('now')`
  )
    .bind(WATCH_BANNER_KV_KEY, JSON.stringify(record))
    .run();

  await purgeResetsEdgeCache(origin);

  return jsonResponse({
    success: true,
    watchBanner: parseActiveWatchBanner(JSON.stringify(record)),
    stored: record
  });
}

export async function handleAdminOpsNotify(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: any;
  try {
    body = await request.json();
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const subject = typeof body?.subject === 'string' ? body.subject.trim().slice(0, 180) : '';
  if (!subject) {
    return jsonResponse({ error: 'Subject is required' }, 400);
  }

  const targetEmail = (
    (typeof body?.to === 'string' && body.to.trim()) ||
    (env.OPS_NOTIFY_EMAIL || '').trim() ||
    DEFAULT_OPS_NOTIFY_EMAIL
  ).toLowerCase();

  if (!SIMPLE_EMAIL_REGEX.test(targetEmail)) {
    return jsonResponse({ error: 'Invalid recipient email address' }, 400);
  }

  if (!hasEmailProvider(env)) {
    return jsonResponse({ ok: false, error: 'Email dispatch service (RESEND_API_KEY / BREVO_API_KEY) is not configured.' }, 503);
  }

  const category = typeof body?.category === 'string' && body.category.trim()
    ? body.category.trim().toUpperCase().slice(0, 24)
    : 'OPS REPORT';
  const summary = typeof body?.summary === 'string' ? body.summary.trim().slice(0, 4000) : '';
  const douyinPath = typeof body?.douyinPath === 'string' ? body.douyinPath.trim().slice(0, 300) : '';
  const highlights: string[] = Array.isArray(body?.highlights)
    ? body.highlights
        .filter((item: unknown): item is string => typeof item === 'string' && item.trim().length > 0)
        .slice(0, 20)
        .map((item: string) => item.trim().slice(0, 300))
    : [];

  const links: Array<{ label: string; url: string }> = [];
  const pushLink = (label: string, rawUrl: unknown) => {
    if (typeof rawUrl !== 'string') return;
    const trimmed = rawUrl.trim();
    if (!/^https?:\/\//i.test(trimmed)) return;
    links.push({ label: label.slice(0, 60), url: trimmed.slice(0, 500) });
  };

  pushLink('Live Website / 线上官网', body?.siteUrl);
  pushLink('X Post / 推文链接', body?.xUrl);
  pushLink('GitHub PR / 部署状态', body?.prUrl);

  if (Array.isArray(body?.links)) {
    for (const item of body.links.slice(0, 10)) {
      if (item && typeof item === 'object') {
        pushLink(String(item.label || 'Link'), item.url);
      }
    }
  }

  const nowHkt = new Date(Date.now() + 8 * 3600 * 1000).toISOString().replace('T', ' ').slice(0, 19) + ' HKT';

  const summaryHtml = summary
    ? `<div style="margin: 16px 0; padding: 14px 16px; background: #111827; border: 1px solid #1f2937; border-radius: 8px; white-space: pre-wrap; line-height: 1.65; color: #e5e7eb; font-size: 14px;">${escapeHtml(summary)}</div>`
    : '';

  const highlightsHtml = highlights.length > 0
    ? `<div style="margin: 16px 0;"><div style="font-size: 12px; font-weight: 600; color: #22d3ee; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 8px;">Key Highlights / 核心进展</div><ul style="margin: 0; padding-left: 18px; color: #d1d5db; font-size: 14px; line-height: 1.7;">${highlights
        .map((h) => `<li>${escapeHtml(h)}</li>`)
        .join('')}</ul></div>`
    : '';

  const linksHtml = links.length > 0
    ? `<div style="margin: 18px 0;"><div style="font-size: 12px; font-weight: 600; color: #22d3ee; letter-spacing: 0.06em; text-transform: uppercase; margin-bottom: 8px;">Quick Links / 直达链接</div>${links
        .map(
          (l) =>
            `<div style="margin: 6px 0; font-size: 14px;"><span style="color: #9ca3af;">${escapeHtml(l.label)}: </span><a href="${escapeHtml(l.url)}" style="color: #38bdf8; text-decoration: none; word-break: break-all;">${escapeHtml(l.url)}</a></div>`
        )
        .join('')}</div>`
    : '';

  const douyinHtml = douyinPath
    ? `<div style="margin: 16px 0; padding: 12px 14px; background: #0f172a; border-left: 3px solid #06b6d4; border-radius: 4px; font-size: 13px; color: #cbd5e1;"><strong style="color: #f8fafc;">抖音 & 粉丝群物料目录：</strong><code style="font-family: ui-monospace, SFMono-Regular, Menlo, monospace; color: #67e8f9;">${escapeHtml(douyinPath)}</code></div>`
    : '';

  const html = `
    <div style="background-color: #09090b; color: #fafafa; padding: 28px 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 640px; margin: 0 auto;">
      <div style="display: inline-block; padding: 4px 10px; border-radius: 999px; background: rgba(6, 182, 212, 0.14); border: 1px solid rgba(6, 182, 212, 0.35); color: #22d3ee; font-size: 11px; font-weight: 700; letter-spacing: 0.08em;">${escapeHtml(category)}</div>
      <h2 style="margin: 14px 0 6px; font-size: 20px; line-height: 1.35; color: #f8fafc;">${escapeHtml(subject)}</h2>
      <div style="font-size: 12px; color: #71717a; margin-bottom: 16px;">Antigravity Resets Autonomous Ops · ${escapeHtml(nowHkt)}</div>
      ${summaryHtml}
      ${highlightsHtml}
      ${linksHtml}
      ${douyinHtml}
      <hr style="border: none; border-top: 1px solid #27272a; margin: 22px 0 14px;" />
      <div style="font-size: 12px; color: #71717a;">Automated report dispatched via <code>POST /api/admin/ops-notify</code> · <a href="https://reset-antigravity.com/admin/" style="color: #94a3b8;">Open Admin Console</a></div>
    </div>
  `;

  const emailRes = await sendTransactionalEmail(env, {
    from: 'Antigravity Ops <alerts@reset-antigravity.com>',
    to: targetEmail,
    subject,
    html
  });

  if (!emailRes.ok) {
    return jsonResponse(
      {
        ok: false,
        error: 'Upstream email provider rejected ops notification email.',
        upstreamStatus: emailRes.upstreamStatus,
        detail: emailRes.detail || ''
      },
      emailRes.status
    );
  }

  return jsonResponse({
    success: true,
    id: emailRes.id || null,
    provider: emailRes.provider,
    fallbackFrom: emailRes.fallbackFrom,
    to: targetEmail,
    subject
  });
}

/**
 * POST /api/admin/resets/:id/notify
 * Broadcast a published reset alert email to all active subscribers via Resend Batch API
 * and stamp `notified_at` in D1. Prevents duplicate blasts unless `{ force: true }` is passed.
 */
export async function handleAdminNotifyReset(
  request: Request,
  env: Env,
  idStr: string
): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const id = parseInt(idStr, 10);
  if (isNaN(id)) {
    return jsonResponse({ error: 'Invalid ID' }, 400);
  }

  let force = false;
  try {
    const body = (await request.json().catch(() => ({}))) as { force?: boolean };
    force = Boolean(body?.force);
  } catch {
    force = false;
  }

  if (!hasEmailProvider(env)) {
    return jsonResponse(
      { ok: false, error: 'Email service (RESEND_API_KEY / BREVO_API_KEY) is not configured; cannot dispatch subscriber reset alerts.' },
      503
    );
  }

  const reset = await env.DB.prepare('SELECT * FROM resets WHERE id = ? LIMIT 1')
    .bind(id)
    .first<ResetItem>();

  if (!reset) {
    return jsonResponse({ error: 'Reset event not found' }, 404);
  }
  if (reset.status !== 'published') {
    return jsonResponse({ error: 'Only published reset events can be broadcast to subscribers.' }, 400);
  }
  if (reset.notified_at && !force) {
    return jsonResponse(
      {
        ok: false,
        error: 'This reset event has already been notified to subscribers.',
        notified_at: reset.notified_at
      },
      409
    );
  }

  const { results } = await env.DB.prepare(
    'SELECT email, locale, unsub_token_hash FROM subscribers WHERE status = "active"'
  ).all<{ email: string; locale: string; unsub_token_hash: string }>();

  const subscribers = results || [];
  if (subscribers.length === 0) {
    return jsonResponse({ success: true, resetId: id, totalActive: 0, sent: 0, failed: 0 });
  }

  const appUrl = env.APP_URL || 'https://reset-antigravity.com';
  const batchRes = await sendBatchResetEmails(env, reset, subscribers, appUrl);

  const logStatus = batchRes.failed === 0 ? 'ok' : batchRes.sent > 0 ? 'partial' : 'error';
  try {
    await env.DB.prepare('INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)')
      .bind(
        'reset_email',
        logStatus,
        JSON.stringify({
          trigger: 'admin_manual',
          resetId: id,
          eventUid: reset.event_uid,
          totalActive: subscribers.length,
          sent: batchRes.sent,
          failed: batchRes.failed,
          brevoSent: batchRes.brevoSent,
          resendSent: batchRes.resendSent,
          providersUsed: batchRes.providersUsed,
          lastErrorDetail: batchRes.lastErrorDetail || undefined
        })
      )
      .run();
  } catch {
    // Non-fatal in minimal mock DBs without ingest_logs
  }

  if (batchRes.sent === 0 && batchRes.failed > 0) {
    return jsonResponse(
      {
        ok: false,
        error: 'Upstream email batch API failed to dispatch reset alerts.',
        totalActive: subscribers.length,
        sent: batchRes.sent,
        failed: batchRes.failed,
        brevoSent: batchRes.brevoSent,
        resendSent: batchRes.resendSent,
        providersUsed: batchRes.providersUsed,
        detail: batchRes.lastErrorDetail
      },
      502
    );
  }

  const notifiedAt = new Date().toISOString();
  await env.DB.prepare('UPDATE resets SET notified_at = ? WHERE id = ?')
    .bind(notifiedAt, id)
    .run();
  await purgeResetsEdgeCache(new URL(request.url).origin);

  return jsonResponse({
    success: true,
    resetId: id,
    totalActive: subscribers.length,
    sent: batchRes.sent,
    failed: batchRes.failed,
    brevoSent: batchRes.brevoSent,
    resendSent: batchRes.resendSent,
    providersUsed: batchRes.providersUsed,
    ...(batchRes.lastErrorDetail ? { lastErrorDetail: batchRes.lastErrorDetail } : {}),
    notifiedAt
  });
}

function calcMomPct(current: number, previous: number | null): number | null {
  if (previous === null || previous <= 0) return null;
  return Math.round(((current - previous) / previous) * 1000) / 10;
}

/**
 * GET /api/admin/report?month=YYYY-MM|all
 * Returns comprehensive monthly & daily UV/PV traffic reports, MoM trends, peak day,
 * subscriber growth, and dimensional breakdowns (country, referer, device, locale, top pages).
 */
export async function handleAdminReport(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const url = new URL(request.url);
  const rawMonth = (url.searchParams.get('month') || '').trim();
  const hktNow = new Date(Date.now() + 8 * 3600 * 1000);
  const currentHktMonth = hktNow.toISOString().slice(0, 7);

  let requestedMonth: string = currentHktMonth;
  if (rawMonth === 'all') {
    requestedMonth = 'all';
  } else if (/^\d{4}-\d{2}$/.test(rawMonth)) {
    requestedMonth = rawMonth;
  }

  type MonthlyVisitAgg = { month: string; pv: number; uv_sum: number; admin_pv: number; days: number };
  type MonthlyUniqueAgg = { month: string; unique_uv: number };
  type MonthlySubAgg = { month: string; cnt: number };

  let monthlyVisitRows: MonthlyVisitAgg[] = [];
  let monthlyUniqueRows: MonthlyUniqueAgg[] = [];
  let monthlySubRows: MonthlySubAgg[] = [];
  let totalUniqueVisitors = 0;
  let peakDay: { day: string; pv: number; uv: number } | null = null;
  let activeSubscribers = 0;
  let totalSubscribers = 0;

  try {
    const { results: mv } = await env.DB.prepare(
      `SELECT substr(day, 1, 7) as month,
              SUM(pv) as pv,
              SUM(uv) as uv_sum,
              SUM(admin_pv) as admin_pv,
              COUNT(*) as days
       FROM daily_visits
       WHERE length(day) >= 7
       GROUP BY substr(day, 1, 7)
       ORDER BY month DESC
       LIMIT 24`
    ).all<MonthlyVisitAgg>();
    monthlyVisitRows = mv || [];
  } catch {
    // Graceful fallback
  }

  try {
    const { results: mu } = await env.DB.prepare(
      `SELECT substr(day, 1, 7) as month,
              COUNT(DISTINCT ip_hash) as unique_uv
       FROM daily_visit_uniques
       WHERE is_admin = 0 AND length(day) >= 7
       GROUP BY substr(day, 1, 7)
       ORDER BY month DESC
       LIMIT 24`
    ).all<MonthlyUniqueAgg>();
    monthlyUniqueRows = mu || [];

    const allUniqueRow = await env.DB.prepare(
      `SELECT COUNT(DISTINCT ip_hash) as cnt FROM daily_visit_uniques WHERE is_admin = 0`
    ).first<{ cnt: number | null }>();
    totalUniqueVisitors = Number(allUniqueRow?.cnt || 0);
  } catch {
    // Graceful fallback
  }

  try {
    const peakRow = await env.DB.prepare(
      `SELECT day, pv, uv FROM daily_visits ORDER BY pv DESC, uv DESC LIMIT 1`
    ).first<{ day: string; pv: number; uv: number }>();
    if (peakRow?.day) {
      peakDay = { day: peakRow.day, pv: Number(peakRow.pv || 0), uv: Number(peakRow.uv || 0) };
    }
  } catch {
    // Graceful fallback
  }

  try {
    const subSummary = await env.DB.prepare(
      `SELECT COUNT(*) as total,
              SUM(CASE WHEN status = 'active' THEN 1 ELSE 0 END) as active
       FROM subscribers`
    ).first<{ total: number | null; active: number | null }>();
    totalSubscribers = Number(subSummary?.total || 0);
    activeSubscribers = Number(subSummary?.active || 0);

    const { results: ms } = await env.DB.prepare(
      `SELECT strftime('%Y-%m', datetime(created_at, '+8 hours')) as month,
              COUNT(*) as cnt
       FROM subscribers
       WHERE created_at IS NOT NULL AND created_at != ''
       GROUP BY strftime('%Y-%m', datetime(created_at, '+8 hours'))
       ORDER BY month DESC
       LIMIT 24`
    ).all<MonthlySubAgg>();
    monthlySubRows = ms || [];
  } catch {
    // Graceful fallback
  }

  const uniqueMap = new Map<string, number>();
  for (const r of monthlyUniqueRows) {
    if (r.month) uniqueMap.set(r.month, Number(r.unique_uv || 0));
  }
  const subMap = new Map<string, number>();
  for (const r of monthlySubRows) {
    if (r.month) subMap.set(r.month, Number(r.cnt || 0));
  }
  const visitMap = new Map<string, MonthlyVisitAgg>();
  for (const r of monthlyVisitRows) {
    if (r.month) visitMap.set(r.month, r);
  }

  const monthSet = new Set<string>([
    ...visitMap.keys(),
    ...uniqueMap.keys(),
    ...subMap.keys()
  ]);
  const availableMonths = Array.from(monthSet).filter((m) => /^\d{4}-\d{2}$/.test(m)).sort((a, b) => (a < b ? 1 : -1));

  // Build chronological monthly metrics first to compute MoM accurately, then reverse to DESC
  const ascMonths = [...availableMonths].reverse();
  const monthlyAsc = ascMonths.map((month, idx) => {
    const v = visitMap.get(month);
    const pv = Number(v?.pv || 0);
    const uvSum = Number(v?.uv_sum || 0);
    const adminPv = Number(v?.admin_pv || 0);
    const days = Number(v?.days || 0);
    const uniqueUv = uniqueMap.has(month) ? Number(uniqueMap.get(month) || 0) : uvSum;
    const newSubscribers = Number(subMap.get(month) || 0);
    const avgDailyPv = days > 0 ? Math.round((pv / days) * 10) / 10 : 0;
    const avgDailyUv = days > 0 ? Math.round((uvSum / days) * 10) / 10 : 0;
    const pvPerUv = uniqueUv > 0 ? Math.round((pv / uniqueUv) * 100) / 100 : 0;
    return {
      month,
      pv,
      adminPv,
      uvSum,
      uniqueUv,
      days,
      avgDailyPv,
      avgDailyUv,
      pvPerUv,
      newSubscribers,
      pvMomPct: null as number | null,
      uvMomPct: null as number | null,
      _idx: idx
    };
  });

  for (let i = 1; i < monthlyAsc.length; i++) {
    monthlyAsc[i].pvMomPct = calcMomPct(monthlyAsc[i].pv, monthlyAsc[i - 1].pv);
    monthlyAsc[i].uvMomPct = calcMomPct(monthlyAsc[i].uniqueUv, monthlyAsc[i - 1].uniqueUv);
  }

  const monthly = monthlyAsc
    .map(({ _idx, ...rest }) => rest)
    .reverse();

  // Resolve active selectedMonth
  const selectedMonth =
    requestedMonth === 'all'
      ? 'all'
      : availableMonths.includes(requestedMonth)
        ? requestedMonth
        : availableMonths[0] || currentHktMonth;

  const totalPv = monthly.reduce((acc, m) => acc + m.pv, 0);
  const totalAdminPv = monthly.reduce((acc, m) => acc + m.adminPv, 0);
  const totalUvSum = monthly.reduce((acc, m) => acc + m.uvSum, 0);
  const totalDays = monthly.reduce((acc, m) => acc + m.days, 0);
  const effectiveAllUniqueUv = totalUniqueVisitors > 0 ? totalUniqueVisitors : totalUvSum;

  const totals = {
    totalPv,
    totalAdminPv,
    totalUniqueVisitors: effectiveAllUniqueUv,
    totalDays,
    avgDailyPv: totalDays > 0 ? Math.round((totalPv / totalDays) * 10) / 10 : 0,
    avgDailyUv: totalDays > 0 ? Math.round((totalUvSum / totalDays) * 10) / 10 : 0,
    avgPvPerUv: effectiveAllUniqueUv > 0 ? Math.round((totalPv / effectiveAllUniqueUv) * 100) / 100 : 0,
    peakDay,
    activeSubscribers,
    totalSubscribers
  };

  // Query selected-month (or all-time recent 30d) daily series & breakdowns
  let dailySeries: Array<{ day: string; pv: number; uv: number; adminPv: number }> = [];
  let topCountries: Array<{ country: string; uv: number; pv: number }> = [];
  let topReferers: Array<{ referer: string; uv: number; pv: number }> = [];
  let devices: Array<{ device: string; uv: number; pv: number }> = [];
  let locales: Array<{ locale: string; pv: number }> = [];
  let topPages: Array<{ page_path: string; locale: string; pv: number }> = [];
  let selectedPeakDay: { day: string; pv: number; uv: number } | null = peakDay;

  const isAll = selectedMonth === 'all';
  const monthPrefix = `${selectedMonth}-%`;

  try {
    if (isAll) {
      const { results: dRows } = await env.DB.prepare(
        `SELECT day, pv, uv, admin_pv FROM daily_visits ORDER BY day DESC LIMIT 31`
      ).all<{ day: string; pv: number; uv: number; admin_pv: number }>();
      dailySeries = (dRows || [])
        .map((r) => ({ day: r.day, pv: Number(r.pv || 0), uv: Number(r.uv || 0), adminPv: Number(r.admin_pv || 0) }))
        .reverse();
    } else {
      const { results: dRows } = await env.DB.prepare(
        `SELECT day, pv, uv, admin_pv FROM daily_visits WHERE day LIKE ? ORDER BY day ASC`
      )
        .bind(monthPrefix)
        .all<{ day: string; pv: number; uv: number; admin_pv: number }>();
      dailySeries = (dRows || []).map((r) => ({
        day: r.day,
        pv: Number(r.pv || 0),
        uv: Number(r.uv || 0),
        adminPv: Number(r.admin_pv || 0)
      }));
      if (dailySeries.length > 0) {
        const best = dailySeries.reduce((a, b) => (b.pv > a.pv || (b.pv === a.pv && b.uv > a.uv) ? b : a));
        selectedPeakDay = { day: best.day, pv: best.pv, uv: best.uv };
      } else {
        selectedPeakDay = null;
      }
    }
  } catch {
    // Graceful fallback
  }

  try {
    const countryQuery = isAll
      ? env.DB.prepare(
          `SELECT UPPER(TRIM(country)) as country,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0 AND country IS NOT NULL AND TRIM(country) != '' AND UPPER(TRIM(country)) NOT IN ('XX', 'T1')
           GROUP BY UPPER(TRIM(country))
           ORDER BY uv DESC, pv DESC
           LIMIT 12`
        )
      : env.DB.prepare(
          `SELECT UPPER(TRIM(country)) as country,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0 AND day LIKE ? AND country IS NOT NULL AND TRIM(country) != '' AND UPPER(TRIM(country)) NOT IN ('XX', 'T1')
           GROUP BY UPPER(TRIM(country))
           ORDER BY uv DESC, pv DESC
           LIMIT 12`
        ).bind(monthPrefix);
    const { results: cRows } = await countryQuery.all<{ country: string; uv: number; pv: number }>();
    topCountries = (cRows || []).map((r) => ({
      country: String(r.country || ''),
      uv: Number(r.uv || 0),
      pv: Number(r.pv || 0)
    }));

    const refQuery = isAll
      ? env.DB.prepare(
          `SELECT CASE WHEN referer IS NULL OR TRIM(referer) = '' THEN 'Direct' ELSE TRIM(referer) END as referer,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0
           GROUP BY CASE WHEN referer IS NULL OR TRIM(referer) = '' THEN 'Direct' ELSE TRIM(referer) END
           ORDER BY uv DESC, pv DESC
           LIMIT 10`
        )
      : env.DB.prepare(
          `SELECT CASE WHEN referer IS NULL OR TRIM(referer) = '' THEN 'Direct' ELSE TRIM(referer) END as referer,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0 AND day LIKE ?
           GROUP BY CASE WHEN referer IS NULL OR TRIM(referer) = '' THEN 'Direct' ELSE TRIM(referer) END
           ORDER BY uv DESC, pv DESC
           LIMIT 10`
        ).bind(monthPrefix);
    const { results: rRows } = await refQuery.all<{ referer: string; uv: number; pv: number }>();
    topReferers = (rRows || []).map((r) => ({
      referer: String(r.referer || 'Direct'),
      uv: Number(r.uv || 0),
      pv: Number(r.pv || 0)
    }));

    const devQuery = isAll
      ? env.DB.prepare(
          `SELECT CASE WHEN device IS NULL OR TRIM(device) = '' THEN 'Unknown' ELSE TRIM(device) END as device,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0
           GROUP BY CASE WHEN device IS NULL OR TRIM(device) = '' THEN 'Unknown' ELSE TRIM(device) END
           ORDER BY uv DESC, pv DESC
           LIMIT 8`
        )
      : env.DB.prepare(
          `SELECT CASE WHEN device IS NULL OR TRIM(device) = '' THEN 'Unknown' ELSE TRIM(device) END as device,
                  COUNT(DISTINCT ip_hash) as uv,
                  SUM(hits) as pv
           FROM daily_visit_uniques
           WHERE is_admin = 0 AND day LIKE ?
           GROUP BY CASE WHEN device IS NULL OR TRIM(device) = '' THEN 'Unknown' ELSE TRIM(device) END
           ORDER BY uv DESC, pv DESC
           LIMIT 8`
        ).bind(monthPrefix);
    const { results: dvRows } = await devQuery.all<{ device: string; uv: number; pv: number }>();
    devices = (dvRows || []).map((r) => ({
      device: String(r.device || 'Unknown'),
      uv: Number(r.uv || 0),
      pv: Number(r.pv || 0)
    }));
  } catch {
    // Graceful fallback
  }

  try {
    const locQuery = isAll
      ? env.DB.prepare(
          `SELECT locale, SUM(pv) as pv FROM daily_page_views GROUP BY locale ORDER BY pv DESC`
        )
      : env.DB.prepare(
          `SELECT locale, SUM(pv) as pv FROM daily_page_views WHERE day LIKE ? GROUP BY locale ORDER BY pv DESC`
        ).bind(monthPrefix);
    const { results: lRows } = await locQuery.all<{ locale: string; pv: number }>();
    locales = (lRows || []).map((r) => ({ locale: String(r.locale || 'en'), pv: Number(r.pv || 0) }));

    const pageQuery = isAll
      ? env.DB.prepare(
          `SELECT page_path, locale, SUM(pv) as pv FROM daily_page_views GROUP BY page_path, locale ORDER BY pv DESC LIMIT 10`
        )
      : env.DB.prepare(
          `SELECT page_path, locale, SUM(pv) as pv FROM daily_page_views WHERE day LIKE ? GROUP BY page_path, locale ORDER BY pv DESC LIMIT 10`
        ).bind(monthPrefix);
    const { results: pRows } = await pageQuery.all<{ page_path: string; locale: string; pv: number }>();
    topPages = (pRows || []).map((r) => ({
      page_path: String(r.page_path || '/'),
      locale: String(r.locale || 'en'),
      pv: Number(r.pv || 0)
    }));
  } catch {
    // Graceful fallback
  }

  const matchedMonthRow = !isAll ? monthly.find((m) => m.month === selectedMonth) || null : null;
  const selectedSummary = isAll
    ? {
        month: 'all',
        pv: totals.totalPv,
        adminPv: totals.totalAdminPv,
        uvSum: totalUvSum,
        uniqueUv: totals.totalUniqueVisitors,
        days: totals.totalDays,
        avgDailyPv: totals.avgDailyPv,
        avgDailyUv: totals.avgDailyUv,
        pvPerUv: totals.avgPvPerUv,
        newSubscribers: totalSubscribers,
        pvMomPct: null,
        uvMomPct: null,
        peakDay: totals.peakDay
      }
    : {
        month: selectedMonth,
        pv: matchedMonthRow?.pv || 0,
        adminPv: matchedMonthRow?.adminPv || 0,
        uvSum: matchedMonthRow?.uvSum || 0,
        uniqueUv: matchedMonthRow?.uniqueUv || 0,
        days: matchedMonthRow?.days || 0,
        avgDailyPv: matchedMonthRow?.avgDailyPv || 0,
        avgDailyUv: matchedMonthRow?.avgDailyUv || 0,
        pvPerUv: matchedMonthRow?.pvPerUv || 0,
        newSubscribers: matchedMonthRow?.newSubscribers || 0,
        pvMomPct: matchedMonthRow?.pvMomPct ?? null,
        uvMomPct: matchedMonthRow?.uvMomPct ?? null,
        peakDay: selectedPeakDay
      };

  return jsonResponse({
    currentMonth: currentHktMonth,
    selectedMonth,
    availableMonths,
    totals,
    selectedSummary,
    monthly,
    dailySeries,
    topCountries,
    topReferers,
    devices,
    locales,
    topPages
  });
}

export async function handleAdminGetNewYearEmailStatus(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const statusRecord = await readNewYearEmailStatus(env.DB);
  const { results } = await env.DB.prepare(
    'SELECT locale, COUNT(*) as cnt FROM subscribers WHERE status = "active" GROUP BY locale'
  ).all<{ locale: string; cnt: number }>();

  const byLocale: Record<string, number> = {};
  let totalActive = 0;
  for (const row of results || []) {
    const cnt = Number(row.cnt || 0);
    byLocale[row.locale || 'en'] = cnt;
    totalActive += cnt;
  }

  return jsonResponse({
    scheduledUtc: NEW_YEAR_2027_SEND_AT_UTC,
    chatUrl: DEFAULT_CHAT_URL,
    totalActive,
    activeByLocale: byLocale,
    status: statusRecord
  });
}

export async function handleAdminPostNewYearEmail(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  let body: {
    mode?: string;
    to?: string;
    locale?: string;
    chatUrl?: string;
    confirm?: boolean;
    force?: boolean;
  } = {};
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const mode = (body.mode || '').trim().toLowerCase();
  const appUrl = env.APP_URL || 'https://reset-antigravity.com';
  const rawChatUrl = typeof body.chatUrl === 'string' && /^https?:\/\//i.test(body.chatUrl.trim())
    ? body.chatUrl.trim()
    : DEFAULT_CHAT_URL;

  if (mode === 'test') {
    const toEmail = (body.to || env.OPS_NOTIFY_EMAIL || DEFAULT_OPS_NOTIFY_EMAIL).trim().toLowerCase();
    if (!SIMPLE_EMAIL_REGEX.test(toEmail)) {
      return jsonResponse({ error: 'Invalid recipient email address' }, 400);
    }
    const res = await sendNewYearPreviewEmail(env, toEmail, body.locale || 'zh', {
      appUrl,
      chatUrl: rawChatUrl,
      isPreview: true
    });
    if (!res.ok) {
      return jsonResponse(
        { ok: false, error: 'Upstream email provider rejected preview email.', detail: res.detail || '' },
        res.status
      );
    }
    return jsonResponse({
      success: true,
      mode: 'test',
      to: toEmail,
      locale: res.locale,
      subject: res.subject,
      chatUrl: res.chatUrl,
      provider: res.provider,
      fallbackFrom: res.fallbackFrom,
      id: res.id || null
    });
  }

  if (mode === 'broadcast') {
    if (body.confirm !== true) {
      return jsonResponse(
        { error: 'Explicit confirm: true is required to broadcast the New Year email.' },
        400
      );
    }
    const res = await sendNewYearBroadcast(env, {
      appUrl,
      chatUrl: rawChatUrl,
      force: Boolean(body.force),
      triggerSource: 'admin_manual_broadcast'
    });
    if (res.skipped) {
      return jsonResponse(
        { ok: false, skipped: true, reason: res.reason, existing: res.existing },
        409
      );
    }
    if (!res.ok) {
      return jsonResponse(
        {
          ok: false,
          error: 'New Year broadcast failed.',
          totalActive: res.totalActive,
          sent: res.sent,
          failed: res.failed,
          detail: res.lastErrorDetail
        },
        res.reason === 'unconfigured' ? 503 : 502
      );
    }
    return jsonResponse({ success: true, mode: 'broadcast', ...res });
  }

  return jsonResponse({ error: 'Invalid mode; expected "test" or "broadcast".' }, 400);
}

const NO_STORE_HEADERS = { 'Cache-Control': 'no-store' };
const X_OAUTH_KV_ACCESS_TOKEN = 'x_oauth2_access_token';
const X_OAUTH_KV_REFRESH_TOKEN = 'x_oauth2_refresh_token';
const X_OAUTH_KV_EXPIRES_AT = 'x_oauth2_expires_at';
const X_OAUTH_KV_USERNAME = 'x_oauth2_username';
const CLOUD_DISPATCH_KEY_PREFIX = 'cloud_dispatch:';
const CLOUD_DISPATCH_LATEST_KEY = 'cloud_dispatch_latest';
const MAC_HEARTBEAT_KV_KEY = 'mac_heartbeat_at';
const DISPATCH_COMPLETE_GRACE_MS = 10 * 60 * 1000;
const DISPATCH_CATCHUP_STALE_MS = 15 * 60 * 1000;
const EVENT_UID_SAFE_RE = /^[a-zA-Z0-9._:-]{2,100}$/;

async function upsertSystemKv(db: D1Database, key: string, value: string): Promise<void> {
  await db
    .prepare(
      `INSERT INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = datetime('now')`
    )
    .bind(key, value)
    .run();
}

async function readSystemKv(db: D1Database, key: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT value FROM system_kv WHERE key = ? LIMIT 1')
    .bind(key)
    .first<{ value: string }>();
  return row?.value ?? null;
}

/**
 * POST /api/admin/purge-cache
 * Immediately purges the 120s edge cache for /api/resets, feed.xml, and badge.svg.
 */
export async function handleAdminPurgeCache(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }
  await purgeResetsEdgeCache(new URL(request.url).origin);
  return jsonResponse({ success: true, purged: true }, 200, NO_STORE_HEADERS);
}

/**
 * GET /api/admin/x-oauth-token
 * Reads the canonical X OAuth 2.0 token bundle stored in D1 system_kv.
 */
export async function handleAdminGetXOAuthToken(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }

  const [accessToken, refreshToken, expiresAt, username] = await Promise.all([
    readSystemKv(env.DB, X_OAUTH_KV_ACCESS_TOKEN),
    readSystemKv(env.DB, X_OAUTH_KV_REFRESH_TOKEN),
    readSystemKv(env.DB, X_OAUTH_KV_EXPIRES_AT),
    readSystemKv(env.DB, X_OAUTH_KV_USERNAME)
  ]);

  return jsonResponse(
    {
      configured: Boolean(accessToken || refreshToken),
      accessToken: accessToken || null,
      refreshToken: refreshToken || null,
      expiresAt: expiresAt || null,
      username: username || null
    },
    200,
    NO_STORE_HEADERS
  );
}

/**
 * PUT /api/admin/x-oauth-token
 * Updates the canonical X OAuth 2.0 token bundle in D1 system_kv so cloud & Mac stay in sync.
 */
export async function handleAdminPutXOAuthToken(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }

  let body: {
    accessToken?: unknown;
    refreshToken?: unknown;
    expiresAt?: unknown;
    username?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400, NO_STORE_HEADERS);
  }

  const accessToken = typeof body?.accessToken === 'string' ? body.accessToken.trim() : '';
  const refreshToken = typeof body?.refreshToken === 'string' ? body.refreshToken.trim() : '';
  const expiresAtRaw = typeof body?.expiresAt === 'string' ? body.expiresAt.trim() : '';
  const usernameRaw = typeof body?.username === 'string' ? body.username.trim().replace(/^@+/, '') : '';

  if (!accessToken && !refreshToken) {
    return jsonResponse(
      { error: 'At least one of accessToken or refreshToken must be a non-empty string.' },
      400,
      NO_STORE_HEADERS
    );
  }

  if (expiresAtRaw && !Number.isFinite(Date.parse(expiresAtRaw))) {
    return jsonResponse({ error: 'Invalid expiresAt ISO timestamp.' }, 400, NO_STORE_HEADERS);
  }

  if (usernameRaw && !/^[A-Za-z0-9_]{1,30}$/.test(usernameRaw)) {
    return jsonResponse({ error: 'Invalid username format.' }, 400, NO_STORE_HEADERS);
  }

  const updates: Array<[string, string]> = [];
  if (accessToken) updates.push([X_OAUTH_KV_ACCESS_TOKEN, accessToken.slice(0, 2048)]);
  if (refreshToken) updates.push([X_OAUTH_KV_REFRESH_TOKEN, refreshToken.slice(0, 2048)]);
  if (expiresAtRaw) updates.push([X_OAUTH_KV_EXPIRES_AT, new Date(Date.parse(expiresAtRaw)).toISOString()]);
  if (usernameRaw) updates.push([X_OAUTH_KV_USERNAME, usernameRaw]);

  for (const [k, v] of updates) {
    await upsertSystemKv(env.DB, k, v);
  }

  return jsonResponse(
    {
      success: true,
      updatedKeys: updates.map(([k]) => k)
    },
    200,
    NO_STORE_HEADERS
  );
}

/**
 * GET /api/admin/cloud-dispatch?event_uid=<uid>
 * Returns the cloud closed-loop dispatch receipt stored by workers/ingest in system_kv.
 */
export async function handleAdminGetCloudDispatch(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }

  const url = new URL(request.url);
  const eventUid = (url.searchParams.get('event_uid') || '').trim();
  let kvKey = CLOUD_DISPATCH_LATEST_KEY;

  if (eventUid) {
    if (!/^[a-zA-Z0-9._:-]{2,100}$/.test(eventUid)) {
      return jsonResponse({ error: 'Invalid event_uid format.' }, 400, NO_STORE_HEADERS);
    }
    kvKey = `${CLOUD_DISPATCH_KEY_PREFIX}${eventUid}`;
  }

  const raw = await readSystemKv(env.DB, kvKey);
  if (!raw) {
    return jsonResponse({ found: false, dispatch: null }, 200, NO_STORE_HEADERS);
  }

  try {
    const parsed = JSON.parse(raw);
    return jsonResponse({ found: true, dispatch: parsed }, 200, NO_STORE_HEADERS);
  } catch {
    return jsonResponse({ found: false, dispatch: null }, 200, NO_STORE_HEADERS);
  }
}

/**
 * POST /api/admin/mac-heartbeat
 * Records Mac online liveness in D1 system_kv (3-min TTL checked by workers/ingest)
 * and returns any pending awaiting_mac / cloud_taken_over catch-up task.
 */
export async function handleAdminPostMacHeartbeat(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  await upsertSystemKv(env.DB, MAC_HEARTBEAT_KV_KEY, nowIso);

  let pendingTask: Record<string, any> | null = null;
  const rawLatest = await readSystemKv(env.DB, CLOUD_DISPATCH_LATEST_KEY);
  if (rawLatest) {
    try {
      const latest = JSON.parse(rawLatest) as Record<string, any>;
      if (latest && typeof latest === 'object') {
        if (latest.status === 'awaiting_mac') {
          pendingTask = latest;
        } else if (latest.status === 'cloud_taken_over' && !latest.macCatchupDone) {
          const startedMs = latest.macCatchupStartedAt ? Date.parse(String(latest.macCatchupStartedAt)) : NaN;
          if (!Number.isFinite(startedMs) || nowMs - startedMs > DISPATCH_CATCHUP_STALE_MS) {
            pendingTask = latest;
          }
        }
      }
    } catch {
      pendingTask = null;
    }
  }

  return jsonResponse(
    {
      ok: true,
      serverTime: nowIso,
      macHeartbeatAt: nowIso,
      pendingTask
    },
    200,
    NO_STORE_HEADERS
  );
}

/**
 * POST /api/admin/cloud-dispatch/action
 * Coordinates atomic handoff state transitions between Mac and Cloud workers/ingest
 * to prevent duplicate X main posts, banners, or war-room emails.
 */
export async function handleAdminPostCloudDispatchAction(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401, NO_STORE_HEADERS);
  }

  let body: {
    action?: unknown;
    eventUid?: unknown;
    xUrl?: unknown;
    douyinPath?: unknown;
  };
  try {
    body = (await request.json()) as typeof body;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400, NO_STORE_HEADERS);
  }

  const action = typeof body?.action === 'string' ? body.action.trim() : '';
  const eventUid = typeof body?.eventUid === 'string' ? body.eventUid.trim() : '';
  const xUrl = typeof body?.xUrl === 'string' && /^https:\/\/.+/i.test(body.xUrl.trim())
    ? body.xUrl.trim().slice(0, 500)
    : '';
  const douyinPath = typeof body?.douyinPath === 'string' ? body.douyinPath.trim().slice(0, 300) : '';

  if (!['claim', 'complete', 'start_catchup', 'catchup_done'].includes(action)) {
    return jsonResponse({ error: 'Invalid action.' }, 400, NO_STORE_HEADERS);
  }
  if (!EVENT_UID_SAFE_RE.test(eventUid)) {
    return jsonResponse({ error: 'Invalid eventUid format.' }, 400, NO_STORE_HEADERS);
  }

  const kvKey = `${CLOUD_DISPATCH_KEY_PREFIX}${eventUid}`;
  const raw = await readSystemKv(env.DB, kvKey);
  if (!raw) {
    return jsonResponse({ error: 'Cloud dispatch receipt not found.' }, 404, NO_STORE_HEADERS);
  }

  let receipt: Record<string, any>;
  try {
    receipt = JSON.parse(raw) as Record<string, any>;
  } catch {
    return jsonResponse({ error: 'Corrupt cloud dispatch receipt.' }, 500, NO_STORE_HEADERS);
  }

  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();

  if (action === 'claim') {
    if (receipt.status !== 'awaiting_mac') {
      return jsonResponse(
        { error: `Cannot claim dispatch in status "${receipt.status}".`, dispatch: receipt },
        409,
        NO_STORE_HEADERS
      );
    }
    receipt.status = 'mac_claimed';
    receipt.claimedAt = nowIso;
    receipt.completeDeadlineAt = new Date(nowMs + DISPATCH_COMPLETE_GRACE_MS).toISOString();
  } else if (action === 'complete') {
    if (receipt.status === 'cloud_taken_over') {
      return jsonResponse(
        { error: 'Cloud has already taken over this dispatch.', dispatch: receipt },
        409,
        NO_STORE_HEADERS
      );
    }
    receipt.status = 'mac_completed';
    receipt.completedAt = nowIso;
    receipt.handledBy = 'mac';
    if (xUrl) {
      receipt.xPosted = true;
      receipt.xUrl = xUrl;
    } else {
      receipt.xPosted = Boolean(receipt.xUrl);
    }
    receipt.bannerUpdated = true;
    receipt.opsEmailSent = true;
    receipt.macCatchupDone = true;
    if (douyinPath) receipt.douyinPath = douyinPath;
  } else if (action === 'start_catchup') {
    if (receipt.status !== 'cloud_taken_over' || receipt.macCatchupDone) {
      return jsonResponse(
        { error: `Cannot start catchup in status "${receipt.status}".`, dispatch: receipt },
        409,
        NO_STORE_HEADERS
      );
    }
    const prevStartMs = receipt.macCatchupStartedAt ? Date.parse(String(receipt.macCatchupStartedAt)) : NaN;
    if (Number.isFinite(prevStartMs) && nowMs - prevStartMs <= DISPATCH_CATCHUP_STALE_MS) {
      return jsonResponse(
        { error: 'Catch-up already started recently.', dispatch: receipt },
        409,
        NO_STORE_HEADERS
      );
    }
    receipt.macCatchupStartedAt = nowIso;
  } else if (action === 'catchup_done') {
    receipt.macCatchupDone = true;
    receipt.macCatchupAt = nowIso;
    if (douyinPath) receipt.douyinPath = douyinPath;
  }

  const serialized = JSON.stringify(receipt);
  await upsertSystemKv(env.DB, kvKey, serialized);

  // Mirror into cloud_dispatch_latest when it tracks the same eventUid
  const rawLatest = await readSystemKv(env.DB, CLOUD_DISPATCH_LATEST_KEY);
  if (rawLatest) {
    try {
      const latest = JSON.parse(rawLatest) as Record<string, any>;
      if (latest?.eventUid === eventUid) {
        await upsertSystemKv(env.DB, CLOUD_DISPATCH_LATEST_KEY, serialized);
      }
    } catch {
      // Ignore corrupt latest slot
    }
  }

  return jsonResponse({ ok: true, dispatch: receipt }, 200, NO_STORE_HEADERS);
}

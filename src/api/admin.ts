import { jsonResponse, sha256Hex, type Env, type ResetItem } from './types.ts';
import { purgeResetsEdgeCache } from './resets.ts';
import { dispatchVerificationEmail } from './subscribe.ts';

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
    visitor_id: string;
    hits: number;
    country: string;
    city: string;
    referer: string;
    device: string;
    is_admin: number;
    last_seen_at: string;
  }> = [];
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

    const { results: visitorRows } = await env.DB.prepare(
      `SELECT day, substr(ip_hash, 1, 8) as visitor_id, hits, country, city, referer, device, is_admin, last_seen_at
       FROM daily_visit_uniques
       ORDER BY day DESC, hits DESC, last_seen_at DESC
       LIMIT 100`
    ).all<{
      day: string;
      visitor_id: string;
      hits: number;
      country: string;
      city: string;
      referer: string;
      device: string;
      is_admin: number;
      last_seen_at: string;
    }>();
    recentVisitors = visitorRows || [];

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
    recentLocaleBreakdown,
    recentTopPages
  });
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

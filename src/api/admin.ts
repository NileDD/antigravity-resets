import { Env, ResetItem, jsonResponse } from './types';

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
      SUM(CASE WHEN status = 'unsubscribed' THEN 1 ELSE 0 END) as unsubscribed
     FROM subscribers`
  ).first<{ total: number; active: number; pending: number; unsubscribed: number }>();

  return jsonResponse({ stats: counts });
}

export async function handleAdminGetLogs(request: Request, env: Env): Promise<Response> {
  if (!checkAdminAuth(request, env)) {
    return jsonResponse({ error: 'Unauthorized' }, 401);
  }

  const { results } = await env.DB.prepare(
    'SELECT * FROM ingest_logs ORDER BY created_at DESC LIMIT 50'
  ).all();

  return jsonResponse({ logs: results || [] });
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
  const hourBucket = `hour:${now.toISOString().slice(0, 13)}`;
  const tapHourRow = await env.DB.prepare(
    `SELECT count FROM tap_stats WHERE bucket = ?`
  ).bind(hourBucket).first<{ count: number }>();

  return jsonResponse({
    activeSubscribers: Number(subCounts?.active || 0),
    pendingSubscribers: Number(subCounts?.pending || 0),
    publishedResets: Number(resetCount?.cnt || 0),
    totalTaps: Number(tapTotalRow?.count || 0),
    lastHourTaps: Number(tapHourRow?.count || 0)
  });
}

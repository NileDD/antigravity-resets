import { jsonResponse, type Env } from './types.ts';
import { computeClientIpHash } from './resets.ts';

export const VISITOR_BLOCKS_KV_KEY = 'visitor_blocks_v1';
export const VISITOR_BLOCK_COOKIE_NAME = 'agy_vb';
const VISITOR_BLOCK_COOKIE_MAX_AGE = 604_800; // 7 days
const BLOCKLIST_CACHE_TTL_MS = 60_000;

export interface VisitorBlockEntry {
  id: string;
  ipHash: string;
  message: string;
  stickyCookie: boolean;
  cookieOnly: boolean;
  createdAt: string;
}

export interface VisitorBlockCheckResult {
  response: Response | null;
  clearStaleCookie: boolean;
}

let cachedBlocks: { expiresAt: number; entries: VisitorBlockEntry[] } | null = null;

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function generateBlockId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function normalizeBlockId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().toLowerCase();
  if (!/^[a-f0-9]{8,32}$/.test(cleaned)) return null;
  return cleaned;
}

export function normalizeIpHash(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const cleaned = raw.trim().replace(/^#/, '').toLowerCase();
  if (!/^[a-f0-9]{8,32}$/.test(cleaned)) return null;
  return cleaned;
}

export function normalizeBlockMessage(raw: unknown): string {
  if (typeof raw !== 'string') return 'Access Denied';
  const trimmed = raw.trim().slice(0, 160);
  return trimmed || 'Access Denied';
}

export function parseVisitorBlocks(raw: string | null | undefined): VisitorBlockEntry[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    const seen = new Set<string>();
    const entries: VisitorBlockEntry[] = [];
    for (const item of parsed) {
      if (!item || typeof item !== 'object') continue;
      const ipHash = normalizeIpHash((item as any).ipHash);
      if (!ipHash) continue;
      const id = normalizeBlockId((item as any).id) || ipHash.slice(0, 16);
      const dedupeKey = `${id}:${ipHash}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      entries.push({
        id,
        ipHash,
        message: normalizeBlockMessage((item as any).message),
        stickyCookie: (item as any).stickyCookie !== false,
        cookieOnly: Boolean((item as any).cookieOnly),
        createdAt: typeof (item as any).createdAt === 'string' ? (item as any).createdAt : new Date().toISOString()
      });
    }
    return entries;
  } catch {
    return [];
  }
}

export function clearVisitorBlockCache(): void {
  cachedBlocks = null;
}

export async function loadVisitorBlocks(env: Env, options?: { bypassCache?: boolean }): Promise<VisitorBlockEntry[]> {
  if (!env.DB) return [];
  const useCache = !options?.bypassCache && env.ENVIRONMENT === 'production';
  const now = Date.now();
  if (useCache && cachedBlocks && cachedBlocks.expiresAt > now) {
    return cachedBlocks.entries;
  }

  try {
    const row = await env.DB.prepare('SELECT value FROM system_kv WHERE key = ? LIMIT 1')
      .bind(VISITOR_BLOCKS_KV_KEY)
      .first<{ value: string }>();
    const entries = parseVisitorBlocks(row?.value);
    if (useCache) {
      cachedBlocks = { expiresAt: now + BLOCKLIST_CACHE_TTL_MS, entries };
    }
    return entries;
  } catch {
    return [];
  }
}

export async function saveVisitorBlocks(env: Env, entries: VisitorBlockEntry[]): Promise<void> {
  if (entries.length === 0) {
    await env.DB.prepare('DELETE FROM system_kv WHERE key = ?')
      .bind(VISITOR_BLOCKS_KV_KEY)
      .run();
  } else {
    await env.DB.prepare(
      `INSERT INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = datetime('now')`
    )
      .bind(VISITOR_BLOCKS_KV_KEY, JSON.stringify(entries))
      .run();
  }
  clearVisitorBlockCache();
}

export function findMatchingVisitorBlock(
  ipHash: string,
  entries: VisitorBlockEntry[],
  options?: { skipCookieOnly?: boolean }
): VisitorBlockEntry | null {
  const normalized = ipHash.toLowerCase();
  for (const entry of entries) {
    if (options?.skipCookieOnly && entry.cookieOnly) continue;
    if (normalized === entry.ipHash || normalized.startsWith(entry.ipHash)) {
      return entry;
    }
  }
  return null;
}

export function parseVisitorBlockCookie(cookieHeader: string | null): string | null {
  if (!cookieHeader) return null;
  const parts = cookieHeader.split(';');
  for (const part of parts) {
    const eqIdx = part.indexOf('=');
    if (eqIdx <= 0) continue;
    const name = part.slice(0, eqIdx).trim();
    if (name !== VISITOR_BLOCK_COOKIE_NAME) continue;
    const rawVal = part.slice(eqIdx + 1).trim();
    return normalizeBlockId(rawVal);
  }
  return null;
}

export function buildVisitorBlockSetCookie(request: Request, value: string, maxAge: number): string {
  const isHttps = new URL(request.url).protocol === 'https:';
  return `${VISITOR_BLOCK_COOKIE_NAME}=${value}; Path=/; Max-Age=${maxAge}; HttpOnly; SameSite=Lax${isHttps ? '; Secure' : ''}`;
}

export function attachClearVisitorBlockCookie(request: Request, response: Response): Response {
  const headers = new Headers(response.headers);
  headers.append('Set-Cookie', buildVisitorBlockSetCookie(request, '', 0));
  headers.set('Cache-Control', 'private, no-store');
  headers.set('Vary', 'Cookie');
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers
  });
}

export function isVisitorBlockBypassPath(pathname: string): boolean {
  return (
    pathname === '/admin' ||
    pathname === '/admin/' ||
    pathname.startsWith('/api/admin/') ||
    pathname.startsWith('/_astro/') ||
    pathname === '/api/badge.svg' ||
    pathname === '/api/telegram/webhook' ||
    pathname === '/feed.xml' ||
    pathname === '/zh/feed.xml'
  );
}

export function isAdminBypassRequest(request: Request, env: Env): boolean {
  if (!env.ADMIN_TOKEN) return false;
  const auth = request.headers.get('Authorization');
  if (auth === `Bearer ${env.ADMIN_TOKEN}`) return true;
  if (request.headers.get('x-agy-admin') === env.ADMIN_TOKEN) return true;
  return false;
}

export function renderBlockedResponse(
  request: Request,
  entry: VisitorBlockEntry,
  displayHash: string
): Response {
  const pathname = new URL(request.url).pathname;
  const extraHeaders: Record<string, string> = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    Vary: 'Cookie',
    'X-Robots-Tag': 'noindex, nofollow'
  };

  if (entry.stickyCookie) {
    extraHeaders['Set-Cookie'] = buildVisitorBlockSetCookie(
      request,
      entry.id,
      VISITOR_BLOCK_COOKIE_MAX_AGE
    );
  }

  if (pathname.startsWith('/api/') || pathname.endsWith('/feed.xml')) {
    return jsonResponse(
      {
        error: entry.message,
        blocked: true
      },
      403,
      extraHeaders
    );
  }

  const safeMsg = escapeHtml(entry.message);
  const shortId = escapeHtml(displayHash.slice(0, 8));
  const html = `<!DOCTYPE html>
<html lang="zh-CN">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="robots" content="noindex, nofollow" />
  <title>${safeMsg}</title>
  <style>
    :root { color-scheme: dark; }
    * { box-sizing: border-box; margin: 0; padding: 0; }
    body {
      min-height: 100vh;
      display: flex;
      align-items: center;
      justify-content: center;
      padding: 24px;
      background: radial-gradient(circle at 50% 20%, #1c1917 0%, #09090b 70%);
      color: #fafafa;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif;
      text-align: center;
    }
    .card {
      max-width: 680px;
      width: 100%;
      padding: 56px 32px;
      border-radius: 24px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background: rgba(24, 24, 27, 0.85);
      box-shadow: 0 24px 80px rgba(0, 0, 0, 0.65);
    }
    .badge {
      display: inline-block;
      margin-bottom: 24px;
      padding: 6px 14px;
      border-radius: 999px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      letter-spacing: 0.08em;
      color: #fda4af;
      background: rgba(244, 63, 94, 0.14);
      border: 1px solid rgba(244, 63, 94, 0.35);
    }
    h1 {
      font-size: clamp(44px, 11vw, 96px);
      font-weight: 900;
      letter-spacing: 0.08em;
      line-height: 1.05;
      word-break: break-word;
      background: linear-gradient(135deg, #fde68a 0%, #fb7185 55%, #c084fc 100%);
      -webkit-background-clip: text;
      -webkit-text-fill-color: transparent;
    }
    .meta {
      margin-top: 28px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      font-size: 12px;
      color: #71717a;
    }
  </style>
</head>
<body>
  <main class="card">
    <div class="badge">403 · ACCESS PAUSED</div>
    <h1>${safeMsg}</h1>
    <p class="meta">Visitor #${shortId}</p>
  </main>
</body>
</html>`;

  return new Response(html, {
    status: 403,
    headers: {
      'Content-Type': 'text/html; charset=utf-8',
      ...extraHeaders
    }
  });
}

export async function checkVisitorBlock(request: Request, env: Env): Promise<VisitorBlockCheckResult> {
  const { pathname } = new URL(request.url);
  if (isVisitorBlockBypassPath(pathname) || isAdminBypassRequest(request, env)) {
    return { response: null, clearStaleCookie: false };
  }

  const cookieBlockId = parseVisitorBlockCookie(request.headers.get('Cookie'));
  const blocks = await loadVisitorBlocks(env);

  if (blocks.length === 0) {
    return { response: null, clearStaleCookie: Boolean(cookieBlockId) };
  }

  // 1. Sticky browser cookie match (persists across VPN/proxy node switches, zero hashing cost)
  if (cookieBlockId) {
    const cookieMatch = blocks.find((entry) => entry.stickyCookie && entry.id === cookieBlockId);
    if (cookieMatch) {
      return {
        response: renderBlockedResponse(request, cookieMatch, cookieMatch.ipHash),
        clearStaleCookie: false
      };
    }
  }

  // 2. IP hash match (only for rules that are not cookieOnly)
  if (blocks.some((entry) => !entry.cookieOnly)) {
    try {
      const ipHash = await computeClientIpHash(request, env);
      const ipMatch = findMatchingVisitorBlock(ipHash, blocks, { skipCookieOnly: true });
      if (ipMatch) {
        return {
          response: renderBlockedResponse(request, ipMatch, ipHash),
          clearStaleCookie: false
        };
      }
    } catch {
      // Fail open if salt is unavailable in a non-production test harness
    }
  }

  // 3. Not blocked; if visitor still carries an unblocked/expired agy_vb cookie, wipe it cleanly
  return { response: null, clearStaleCookie: Boolean(cookieBlockId) };
}

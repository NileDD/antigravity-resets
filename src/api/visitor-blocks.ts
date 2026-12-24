import { jsonResponse, type Env } from './types.ts';
import { computeClientIpHash } from './resets.ts';

export const VISITOR_BLOCKS_KV_KEY = 'visitor_blocks_v1';
const BLOCKLIST_CACHE_TTL_MS = 5_000;

export interface VisitorBlockEntry {
  ipHash: string;
  message: string;
  createdAt: string;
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
      if (!ipHash || seen.has(ipHash)) continue;
      seen.add(ipHash);
      entries.push({
        ipHash,
        message: normalizeBlockMessage((item as any).message),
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
  entries: VisitorBlockEntry[]
): VisitorBlockEntry | null {
  const normalized = ipHash.toLowerCase();
  for (const entry of entries) {
    if (normalized === entry.ipHash || normalized.startsWith(entry.ipHash)) {
      return entry;
    }
  }
  return null;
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
  ipHash: string
): Response {
  const pathname = new URL(request.url).pathname;
  const noStoreHeaders: Record<string, string> = {
    'Cache-Control': 'no-store, no-cache, must-revalidate',
    Pragma: 'no-cache',
    'X-Robots-Tag': 'noindex, nofollow'
  };

  if (pathname.startsWith('/api/') || pathname.endsWith('/feed.xml')) {
    return jsonResponse(
      {
        error: entry.message,
        blocked: true
      },
      403,
      noStoreHeaders
    );
  }

  const safeMsg = escapeHtml(entry.message);
  const shortId = escapeHtml(ipHash.slice(0, 8));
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
      ...noStoreHeaders
    }
  });
}

export async function checkVisitorBlock(request: Request, env: Env): Promise<Response | null> {
  const { pathname } = new URL(request.url);
  if (isVisitorBlockBypassPath(pathname) || isAdminBypassRequest(request, env)) {
    return null;
  }

  const blocks = await loadVisitorBlocks(env);
  if (blocks.length === 0) {
    return null;
  }

  let ipHash = '';
  try {
    ipHash = await computeClientIpHash(request, env);
  } catch {
    return null;
  }

  const matched = findMatchingVisitorBlock(ipHash, blocks);
  if (!matched) {
    return null;
  }

  return renderBlockedResponse(request, matched, ipHash);
}

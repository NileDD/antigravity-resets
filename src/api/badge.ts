import type { Env } from './types.ts';

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function formatElapsedBadge(resetAtIso: string | null): string {
  if (!resetAtIso) return 'monitoring';
  const ts = new Date(resetAtIso).getTime();
  if (isNaN(ts)) return 'monitoring';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return 'just now';
  const mins = Math.floor(diffSec / 60);
  if (mins < 60) return `${mins}m ago`;
  const hours = Math.floor(mins / 60);
  if (hours < 48) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  return `${days}d ago`;
}

const BADGE_EDGE_TTL_SECONDS = 60;

function getEdgeCache(): Cache | null {
  try {
    return typeof caches !== 'undefined' ? ((caches as unknown as { default: Cache }).default ?? null) : null;
  } catch {
    return null;
  }
}

export async function handleGetBadgeSvg(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const label = (url.searchParams.get('label') || 'Antigravity Reset').slice(0, 32);

  const headers: Record<string, string> = {
    'Content-Type': 'image/svg+xml; charset=utf-8',
    'Cache-Control': `public, max-age=60, s-maxage=${BADGE_EDGE_TTL_SECONDS}`,
    'Access-Control-Allow-Origin': '*'
  };

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`${url.origin}/__edge-cache/api/badge.svg?label=${encodeURIComponent(label)}`);
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        return new Response(await hit.text(), { status: 200, headers });
      }
    } catch {
      // Fall through to D1
    }
  }

  let latestResetAt: string | null = null;
  try {
    const row = await env.DB.prepare(
      `SELECT reset_at FROM resets WHERE status = 'published' AND event_kind = 'confirmed' ORDER BY reset_at DESC LIMIT 1`
    ).first<{ reset_at: string }>();
    latestResetAt = row?.reset_at || null;
  } catch {
    latestResetAt = null;
  }

  const value = formatElapsedBadge(latestResetAt);
  const labelWidth = Math.max(60, label.length * 6.8 + 16);
  const valueWidth = Math.max(54, value.length * 6.8 + 16);
  const totalWidth = Math.round(labelWidth + valueWidth);
  const labelCenter = Math.round(labelWidth / 2);
  const valueCenter = Math.round(labelWidth + valueWidth / 2);

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${totalWidth}" height="20" role="img" aria-label="${escapeXml(label)}: ${escapeXml(value)}">
  <title>${escapeXml(label)}: ${escapeXml(value)}</title>
  <linearGradient id="s" x2="0" y2="100%">
    <stop offset="0" stop-color="#bbb" stop-opacity=".1"/>
    <stop offset="1" stop-opacity=".1"/>
  </linearGradient>
  <clipPath id="r">
    <rect width="${totalWidth}" height="20" rx="3" fill="#fff"/>
  </clipPath>
  <g clip-path="url(#r)">
    <rect width="${Math.round(labelWidth)}" height="20" fill="#18181b"/>
    <rect x="${Math.round(labelWidth)}" width="${Math.round(valueWidth)}" height="20" fill="#10b981"/>
    <rect width="${totalWidth}" height="20" fill="url(#s)"/>
  </g>
  <g fill="#fff" text-anchor="middle" font-family="Verdana,Geneva,DejaVu Sans,sans-serif" text-rendering="geometricPrecision" font-size="11">
    <text x="${labelCenter}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(label)}</text>
    <text x="${labelCenter}" y="14" fill="#fafafa">${escapeXml(label)}</text>
    <text x="${valueCenter}" y="15" fill="#010101" fill-opacity=".3">${escapeXml(value)}</text>
    <text x="${valueCenter}" y="14" fill="#fff" font-weight="bold">${escapeXml(value)}</text>
  </g>
</svg>`;

  if (edgeCache) {
    try {
      await edgeCache.put(
        cacheKey,
        new Response(svg, { headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': `public, max-age=${BADGE_EDGE_TTL_SECONDS}` } })
      );
    } catch {
      // best-effort
    }
  }

  return new Response(svg, { status: 200, headers });
}

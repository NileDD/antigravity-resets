import type { Env, ResetItem } from './types.ts';

function escapeXml(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

const FEED_EDGE_TTL_SECONDS = 60;

function getEdgeCache(): Cache | null {
  try {
    return typeof caches !== 'undefined' ? ((caches as unknown as { default: Cache }).default ?? null) : null;
  } catch {
    return null;
  }
}

export async function handleGetRssFeed(request: Request, env: Env, forceLang?: 'en' | 'zh'): Promise<Response> {
  const url = new URL(request.url);
  const langParam = forceLang || (url.searchParams.get('lang') === 'zh' ? 'zh' : 'en');
  const isZh = langParam === 'zh';
  const feedSelf = isZh ? 'https://reset-antigravity.com/zh/feed.xml' : 'https://reset-antigravity.com/feed.xml';

  const headers: Record<string, string> = {
    'Content-Type': 'application/rss+xml; charset=utf-8',
    'Cache-Control': `public, max-age=120, s-maxage=${FEED_EDGE_TTL_SECONDS}`,
    'Access-Control-Allow-Origin': '*',
    'X-Robots-Tag': 'noindex, follow',
    'Link': `<${feedSelf}>; rel="canonical"`
  };

  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`${url.origin}/__edge-cache/feed.xml?lang=${langParam}`);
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

  const { results } = await env.DB.prepare(
    `SELECT * FROM resets WHERE status = 'published' ORDER BY reset_at DESC LIMIT 20`
  ).all<ResetItem>();

  const items = results || [];
  const siteLink = isZh ? 'https://reset-antigravity.com/zh/' : 'https://reset-antigravity.com/';
  const lastBuildDate = items.length > 0
    ? new Date(items[0].reset_at).toUTCString()
    : new Date().toUTCString();

  const itemsXml = items
    .map((item) => {
      const summary = isZh
        ? (item.summary_zh || item.summary_en)
        : (item.summary_en || item.summary_zh);
      const author = item.source_author || '@_mohansolo';
      const title = isZh
        ? `[Antigravity 配额重置] ${item.scope.toUpperCase()} · ${author}`
        : `[Antigravity Quota Reset] ${item.scope.toUpperCase()} · ${author}`;
      const pubDate = new Date(item.reset_at).toUTCString();
      const link = item.source_url || siteLink;

      return `    <item>
      <title>${escapeXml(title)}</title>
      <link>${escapeXml(link)}</link>
      <guid isPermaLink="false">${escapeXml(item.event_uid)}</guid>
      <pubDate>${escapeXml(pubDate)}</pubDate>
      <description>${escapeXml(summary)}</description>
    </item>`;
    })
    .join('\n');

  const xml = `<?xml version="1.0" encoding="UTF-8"?>
<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom">
  <channel>
    <title>${escapeXml(isZh ? 'Antigravity Resets · 全球配额重置实锤订阅' : 'Antigravity Resets · Verified Quota Reset Feed')}</title>
    <link>${siteLink}</link>
    <atom:link href="${feedSelf}" rel="self" type="application/rss+xml" />
    <description>${escapeXml(isZh ? '实时追踪 Google Antigravity 全球配额重置与官方推文证据链。' : 'Real-time verified Google Antigravity global quota reset events with official proof links.')}</description>
    <language>${isZh ? 'zh-cn' : 'en-us'}</language>
    <lastBuildDate>${escapeXml(lastBuildDate)}</lastBuildDate>
${itemsXml}
  </channel>
</rss>`;

  if (edgeCache) {
    try {
      await edgeCache.put(
        cacheKey,
        new Response(xml, { headers: { 'Content-Type': 'application/rss+xml; charset=utf-8', 'Cache-Control': `public, max-age=${FEED_EDGE_TTL_SECONDS}` } })
      );
    } catch {
      // best-effort
    }
  }

  return new Response(xml, { status: 200, headers });
}

import { jsonResponse, rawJsonResponse, resolveIpHashSalt, sha256Hex, type Env, type ResetItem, type WatchBannerItem, type WatchBannerLocale, type WatchBannerOverride } from './types.ts';

export const WATCH_BANNER_KV_KEY = 'watch_banner_override';
export const GEO_SUMMARY_KV_KEY = 'geo_summary_v1';
const WATCH_BANNER_LOCALES: WatchBannerLocale[] = ['en', 'zh', 'zh-Hant', 'ja', 'ko'];
const DEFAULT_ROTATE_MS = 6000;
const GEO_KV_TTL_MS = 15 * 60 * 1000; // 15m shared D1 KV cache (at most 96 scans/day globally)
const GEO_MEM_TTL_MS = 5 * 60 * 1000; // 5m isolate memory cache (0 D1 reads on hit)

type GeoSummaryPayload = {
  totalCountries: number;
  countries: Array<{ code: string; tier: 1 | 2 | 3 }>;
};

let cachedGeoMem: { expiresAt: number; payload: GeoSummaryPayload } | null = null;

export function isSafeWatchBannerHref(href: string): boolean {
  const trimmed = href.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('#') || (trimmed.startsWith('/') && !trimmed.startsWith('//'))) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

function normalizeParsedItem(rawItem: any, fallbackId: string): WatchBannerItem | null {
  if (!rawItem || typeof rawItem !== 'object') return null;
  if (!rawItem.body || typeof rawItem.body !== 'object') return null;

  const fallbackBody = String(rawItem.body.en || rawItem.body.zh || '').trim();
  if (!fallbackBody) return null;

  const itemId = typeof rawItem.id === 'string' && /^[a-zA-Z0-9._-]{2,64}$/.test(rawItem.id)
    ? rawItem.id
    : fallbackId;

  const ctaHref = typeof rawItem.ctaHref === 'string' && isSafeWatchBannerHref(rawItem.ctaHref)
    ? rawItem.ctaHref.trim()
    : '#helium-guide';

  const tag = {} as Record<WatchBannerLocale, string>;
  const body = {} as Record<WatchBannerLocale, string>;
  const ctaLabel = {} as Record<WatchBannerLocale, string>;

  const fallbackTag = String(rawItem.tag?.en || rawItem.tag?.zh || 'BREAKING').trim();
  const fallbackCta = String(rawItem.ctaLabel?.en || rawItem.ctaLabel?.zh || 'Learn more →').trim();

  for (const loc of WATCH_BANNER_LOCALES) {
    tag[loc] = String(rawItem.tag?.[loc] || fallbackTag).trim().slice(0, 48);
    body[loc] = String(rawItem.body?.[loc] || fallbackBody).trim().slice(0, 280);
    ctaLabel[loc] = String(rawItem.ctaLabel?.[loc] || fallbackCta).trim().slice(0, 64);
  }

  return { id: itemId, tag, body, ctaLabel, ctaHref };
}

export function parseActiveWatchBanner(raw: string | null | undefined, nowMs = Date.now()): WatchBannerOverride | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<WatchBannerOverride>;
    if (!parsed || typeof parsed !== 'object') return null;
    if (typeof parsed.id !== 'string' || !/^[a-zA-Z0-9._-]{2,64}$/.test(parsed.id)) return null;

    if (parsed.expiresAt) {
      const expMs = Date.parse(parsed.expiresAt);
      if (!Number.isFinite(expMs) || expMs <= nowMs) {
        return null;
      }
    }

    const items: WatchBannerItem[] = [];
    if (Array.isArray(parsed.items) && parsed.items.length > 0) {
      for (let i = 0; i < Math.min(parsed.items.length, 5); i++) {
        const normalized = normalizeParsedItem(parsed.items[i], `${parsed.id}-${i + 1}`);
        if (normalized) items.push(normalized);
      }
    }

    if (items.length === 0) {
      const single = normalizeParsedItem(parsed, parsed.id);
      if (!single) return null;
      items.push(single);
    }

    const primary = items[0];
    const rawRotate = Number(parsed.rotateMs);
    const rotateMs = Number.isFinite(rawRotate)
      ? Math.min(Math.max(Math.round(rawRotate), 3000), 30000)
      : DEFAULT_ROTATE_MS;

    return {
      id: parsed.id,
      tag: primary.tag,
      body: primary.body,
      ctaLabel: primary.ctaLabel,
      ctaHref: primary.ctaHref,
      items,
      rotateMs,
      expiresAt: parsed.expiresAt ? new Date(Date.parse(parsed.expiresAt)).toISOString() : null,
      updatedAt: typeof parsed.updatedAt === 'string' ? parsed.updatedAt : new Date(nowMs).toISOString()
    };
  } catch {
    return null;
  }
}

// Public reset telemetry changes only when an event is published (rare), so a 120s edge
// cache removes almost all D1 reads/writes from this hot, unauthenticated endpoint while
// max-age=0 keeps browser pageview telemetry accurate on every visit (and publish purges immediately).
const RESETS_EDGE_TTL_SECONDS = 120;
const RESETS_CACHE_HEADERS = {
  'Cache-Control': `public, max-age=0, s-maxage=${RESETS_EDGE_TTL_SECONDS}, must-revalidate`
};

function getEdgeCache(): Cache | null {
  try {
    return typeof caches !== 'undefined' ? ((caches as unknown as { default: Cache }).default ?? null) : null;
  } catch {
    return null;
  }
}

export async function purgeResetsEdgeCache(origin: string): Promise<void> {
  const edgeCache = getEdgeCache();
  if (!edgeCache) return;
  const limits = [1, 20, 50, 100];
  const keys = [
    ...limits.map((limit) => `${origin}/__edge-cache/api/resets?limit=${limit}&offset=0`),
    `${origin}/__edge-cache/feed.xml?lang=en`,
    `${origin}/__edge-cache/feed.xml?lang=zh`,
    `${origin}/__edge-cache/api/badge.svg?label=Antigravity%20Reset`,
  ];
  await Promise.allSettled(keys.map((url) => edgeCache.delete(new Request(url))));
}

export async function handleGetResets(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const limitParam = parseInt(url.searchParams.get('limit') || '50', 10);
  const offsetParam = parseInt(url.searchParams.get('offset') || '0', 10);
  const limit = Math.min(Math.max(Number.isNaN(limitParam) ? 50 : limitParam, 1), 100);
  const offset = Math.max(Number.isNaN(offsetParam) ? 0 : offsetParam, 0);

  // Edge cache hit: skip rate-limit bookkeeping and every D1 query.
  const edgeCache = getEdgeCache();
  const cacheKey = new Request(`${url.origin}/__edge-cache/api/resets?limit=${limit}&offset=${offset}`);
  if (edgeCache) {
    try {
      const hit = await edgeCache.match(cacheKey);
      if (hit) {
        return rawJsonResponse(await hit.text(), 200, RESETS_CACHE_HEADERS, request);
      }
    } catch {
      // Cache is best-effort; fall through to D1
    }
  }

  // 0. Anti-scraping sliding minute IP rate limiting (Max 15 requests / min per IP)
  const clientIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') ||
    '127.0.0.1';
  const salt = resolveIpHashSalt(env, 'resets');
  const ipHash = await sha256Hex(`resets:${clientIp}:${salt}`);

  const now = new Date();
  const minuteBucket = now.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM

  // Check rate limit: max 15 requests per minute per IP
  const rateLimitRow = await env.DB.prepare(
    'SELECT hits FROM tap_rate_limits WHERE ip_hash = ? AND minute_bucket = ?'
  )
    .bind(ipHash, minuteBucket)
    .first<{ hits: number }>();

  if (rateLimitRow && rateLimitRow.hits >= 15) {
    return jsonResponse(
      { error: 'Rate limit exceeded (max 15 requests per minute). Anti-scraping protection active.' },
      429,
      {},
      request
    );
  }

  // Atomically increment the IP hit counter for this minute
  try {
    await env.DB.prepare(
      `INSERT INTO tap_rate_limits (ip_hash, minute_bucket, hits)
       VALUES (?, ?, 1)
       ON CONFLICT(ip_hash, minute_bucket) DO UPDATE SET hits = hits + 1`
    )
      .bind(ipHash, minuteBucket)
      .run();
  } catch {
    // Fail-open on secondary logging issues to preserve performance
  }

  // 1. Fetch paginated published confirmed resets
  const { results: items } = await env.DB.prepare(
    `SELECT * FROM resets 
     WHERE status = 'published' AND event_kind = 'confirmed'
     ORDER BY reset_at DESC 
     LIMIT ? OFFSET ?`
  )
    .bind(limit, offset)
    .all<ResetItem>();

  // 2. Fetch all published confirmed reset timestamps for interval & median calculations
  const { results: allTimestamps } = await env.DB.prepare(
    `SELECT reset_at FROM resets 
     WHERE status = 'published' AND event_kind = 'confirmed'
     ORDER BY reset_at ASC`
  ).all<{ reset_at: string }>();

  let averageIntervalSeconds = 0;
  let medianIntervalSeconds = 0;
  let predictedNextWindow: { minResetAt: string; maxResetAt: string } | null = null;

  if (allTimestamps && allTimestamps.length >= 2) {
    const intervals: number[] = [];
    for (let i = 1; i < allTimestamps.length; i++) {
      const prev = new Date(allTimestamps[i - 1].reset_at).getTime();
      const curr = new Date(allTimestamps[i].reset_at).getTime();
      const diffSec = Math.floor((curr - prev) / 1000);
      if (diffSec > 0) {
        intervals.push(diffSec);
      }
    }

    if (intervals.length > 0) {
      const sum = intervals.reduce((acc, val) => acc + val, 0);
      averageIntervalSeconds = Math.round(sum / intervals.length);

      intervals.sort((a, b) => a - b);
      const mid = Math.floor(intervals.length / 2);
      medianIntervalSeconds = intervals.length % 2 !== 0
        ? intervals[mid]
        : Math.round((intervals[mid - 1] + intervals[mid]) / 2);

      // Latest reset time
      const latestReset = allTimestamps[allTimestamps.length - 1].reset_at;
      const latestMs = new Date(latestReset).getTime();

      // Estimate next window using median interval with +/- 15% tolerance window
      const baseSec = medianIntervalSeconds || averageIntervalSeconds;
      const minNext = new Date(latestMs + (baseSec * 0.85) * 1000).toISOString();
      const maxNext = new Date(latestMs + (baseSec * 1.15) * 1000).toISOString();

      predictedNextWindow = { minResetAt: minNext, maxResetAt: maxNext };
    }
  }

  // 3. Generate 26-week heatmap (past 182 days)
  const heatmapNow = new Date();
  const pastDate = new Date(heatmapNow.getTime() - 182 * 24 * 60 * 60 * 1000);
  const startDateStr = pastDate.toISOString().slice(0, 10);

  const { results: dailyCounts } = await env.DB.prepare(
    `SELECT substr(reset_at, 1, 10) as day, COUNT(*) as cnt 
     FROM resets 
     WHERE status = 'published' AND event_kind = 'confirmed' AND reset_at >= ?
     GROUP BY day`
  )
    .bind(startDateStr)
    .all<{ day: string; cnt: number }>();

  const dayMap = new Map<string, number>();
  if (dailyCounts) {
    for (const row of dailyCounts) {
      dayMap.set(row.day, row.cnt);
    }
  }

  const heatmap: Array<{ date: string; count: number }> = [];
  for (let d = 0; d < 182; d++) {
    const curDate = new Date(pastDate.getTime() + d * 24 * 60 * 60 * 1000);
    const dateKey = curDate.toISOString().slice(0, 10);
    heatmap.push({
      date: dateKey,
      count: dayMap.get(dateKey) || 0
    });
  }

  const latestItem = items && items.length > 0 ? items[0] : null;

  // 5. Fetch latest active official planned notice (within 48h and newer than latest confirmed reset)
  const plannedRow = await env.DB.prepare(
    `SELECT * FROM resets 
     WHERE status = 'published' AND event_kind = 'planned' 
     ORDER BY reset_at DESC 
     LIMIT 1`
  ).first<ResetItem>();

  let activePlanned: ResetItem | null = null;
  if (plannedRow) {
    const plannedMs = Date.parse(plannedRow.reset_at);
    const latestMs = latestItem ? Date.parse(latestItem.reset_at) : 0;
    const within48h = Number.isFinite(plannedMs) && Date.now() - plannedMs <= 48 * 3600 * 1000;
    const newerThanConfirmed = !latestItem || (Number.isFinite(plannedMs) && plannedMs > latestMs);
    if (within48h && newerThanConfirmed) {
      activePlanned = plannedRow;
    }
  }

  let activeSubscribers = 0;
  try {
    const subRow = await env.DB.prepare(
      `SELECT COUNT(*) as cnt FROM subscribers WHERE status = 'active'`
    ).first<{ cnt: number }>();
    activeSubscribers = Number(subRow?.cnt || 0);
  } catch {
    activeSubscribers = 0;
  }

  let watchBanner: WatchBannerOverride | null = null;
  try {
    const kvRow = await env.DB.prepare(
      `SELECT value FROM system_kv WHERE key = ? LIMIT 1`
    )
      .bind(WATCH_BANNER_KV_KEY)
      .first<{ value: string }>();
    watchBanner = parseActiveWatchBanner(kvRow?.value);
  } catch {
    watchBanner = null;
  }

  let geo: GeoSummaryPayload = {
    totalCountries: 0,
    countries: []
  };
  // Cron sentinels query ?limit=1..3 for latest.reset_at only; skip full world-map geo aggregation
  if (limit > 5) {
    const nowMs = Date.now();
    const useMemCache = env.ENVIRONMENT === 'production';

    if (useMemCache && cachedGeoMem && cachedGeoMem.expiresAt > nowMs) {
      geo = cachedGeoMem.payload;
    } else {
      let servedFromKv = false;
      try {
        const kvGeoRow = await env.DB.prepare(
          `SELECT value FROM system_kv WHERE key = ? LIMIT 1`
        )
          .bind(GEO_SUMMARY_KV_KEY)
          .first<{ value: string }>();

        if (kvGeoRow?.value) {
          const parsed = JSON.parse(kvGeoRow.value) as {
            updatedAt?: number;
            geo?: GeoSummaryPayload;
          };
          if (
            parsed?.geo &&
            Array.isArray(parsed.geo.countries) &&
            typeof parsed.updatedAt === 'number' &&
            nowMs - parsed.updatedAt < GEO_KV_TTL_MS
          ) {
            geo = parsed.geo;
            servedFromKv = true;
            if (useMemCache) {
              cachedGeoMem = { expiresAt: nowMs + GEO_MEM_TTL_MS, payload: geo };
            }
          }
        }
      } catch {
        // Fall through to live aggregation
      }

      if (!servedFromKv) {
        try {
          const { results: geoRows } = await env.DB.prepare(
            `SELECT UPPER(TRIM(country)) AS code,
                    COUNT(DISTINCT ip_hash) AS visitors,
                    COALESCE(SUM(hits), COUNT(*)) AS hits
             FROM daily_visit_uniques
             WHERE is_admin = 0
               AND country IS NOT NULL
               AND LENGTH(TRIM(country)) = 2
               AND UPPER(TRIM(country)) NOT IN ('XX', 'T1')
             GROUP BY UPPER(TRIM(country))
             ORDER BY visitors DESC, hits DESC`
          ).all<{ code: string; visitors: number; hits: number }>();

          if (geoRows && geoRows.length > 0) {
            const normalized = geoRows
              .map((r) => {
                const v = Number(r.visitors || 0);
                const tier: 1 | 2 | 3 = v >= 10 ? 3 : v >= 3 ? 2 : 1;
                return {
                  code: String(r.code || '').toUpperCase(),
                  tier,
                  visitors: v
                };
              })
              .filter((r) => /^[A-Z]{2}$/.test(r.code) && r.visitors > 0)
              .map(({ code, tier }) => ({ code, tier }));
            geo = {
              totalCountries: normalized.length,
              countries: normalized
            };
          }

          if (useMemCache) {
            cachedGeoMem = { expiresAt: nowMs + GEO_MEM_TTL_MS, payload: geo };
          }

          // Persist refreshed geo summary into system_kv (1-row lookup for all edge PoPs for next 15m)
          try {
            await env.DB.prepare(
              `INSERT INTO system_kv (key, value, updated_at)
               VALUES (?, ?, datetime('now'))
               ON CONFLICT(key) DO UPDATE SET
                 value = excluded.value,
                 updated_at = datetime('now')`
            )
              .bind(GEO_SUMMARY_KV_KEY, JSON.stringify({ updatedAt: nowMs, geo }))
              .run();
          } catch {
            // Non-fatal if system_kv is read-only or unavailable in mock tests
          }
        } catch {
          // Graceful empty fallback when daily_visit_uniques or country column is unavailable
        }
      }
    }
  }

  const body = JSON.stringify({
    items: items || [],
    latest: latestItem,
    planned: activePlanned,
    watchBanner,
    geo,
    stats: {
      totalCount: allTimestamps ? allTimestamps.length : 0,
      averageIntervalSeconds,
      medianIntervalSeconds,
      activeSubscribers,
      predictedNextWindow
    },
    heatmap
  });

  if (edgeCache) {
    try {
      await edgeCache.put(
        cacheKey,
        new Response(body, { headers: { 'Content-Type': 'application/json', 'Cache-Control': `public, max-age=${RESETS_EDGE_TTL_SECONDS}` } })
      );
    } catch {
      // best-effort
    }
  }

  return rawJsonResponse(body, 200, RESETS_CACHE_HEADERS, request);
}

/**
 * Parse compact OS / Browser label from User-Agent
 */
function parseCompactDevice(uaRaw: string): string {
  const ua = uaRaw.toLowerCase();
  const os = /iphone|ipad/.test(ua)
    ? 'iOS'
    : /android/.test(ua)
    ? 'Android'
    : /mac os|macintosh/.test(ua)
    ? 'macOS'
    : /windows/.test(ua)
    ? 'Windows'
    : /linux/.test(ua)
    ? 'Linux'
    : 'Other';
  const browser = /edg\//.test(ua)
    ? 'Edge'
    : /chrome\//.test(ua) && !/edg\//.test(ua)
    ? 'Chrome'
    : /safari\//.test(ua) && !/chrome\//.test(ua)
    ? 'Safari'
    : /firefox\//.test(ua)
    ? 'Firefox'
    : 'Web';
  return `${os} · ${browser}`;
}

/**
 * Compute stable salted SHA-256 hash of client IP (zero plaintext IP storage)
 */
export async function computeClientIpHash(request: Request, env: Env): Promise<string> {
  const clientIp =
    request.headers.get('cf-connecting-ip') ||
    request.headers.get('x-forwarded-for') ||
    '0.0.0.0';
  const salt = env.IP_HASH_SALT || (env.ADMIN_TOKEN ? env.ADMIN_TOKEN.slice(0, 8) : '');
  if (!salt && env.ENVIRONMENT === 'production') {
    throw new Error('Missing IP_HASH_SALT or ADMIN_TOKEN in production (visit)');
  }
  const effectiveSalt = salt || 'dev-visit-salt';
  const data = new TextEncoder().encode(`${clientIp}:${effectiveSalt}`);
  const digest = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(digest))
    .slice(0, 16)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Privacy-safe daily PV/UV & per-visitor-ID / subscriber activity tracker
 */
export async function recordPageVisit(request: Request, env: Env): Promise<void> {
  try {
    // Only count real browser pageviews triggered by the frontend telemetry client
    if (request.headers.get('x-agy-pageview') !== '1') {
      return;
    }
    const rawUa = request.headers.get('user-agent') || '';
    const ua = rawUa.toLowerCase();
    if (
      !ua ||
      /bot|crawler|spider|curl|wget|headless|pingdom|uptime|python|go-http|node-fetch|axios|postman|insomnia|scrapy|httpclient|okhttp|java\/|ruby|perl|php/i.test(
        ua
      )
    ) {
      return;
    }

    const day = new Date(Date.now() + 8 * 3600 * 1000).toISOString().slice(0, 10);
    const ipHash = await computeClientIpHash(request, env);
    const isAdmin = Boolean(
      env.ADMIN_TOKEN && request.headers.get('x-agy-admin') === env.ADMIN_TOKEN
    );
    const isAdminInt = isAdmin ? 1 : 0;

    const cf = (request as any).cf || {};
    const country = String(cf.country || '').slice(0, 8);
    const city = String(cf.city || '').slice(0, 40);
    const device = parseCompactDevice(rawUa);

    let refererHost = 'direct';
    const agyRef = (request.headers.get('x-agy-ref') || '').trim().toLowerCase();
    if (agyRef && /^[a-z0-9._:-]{1,60}$/.test(agyRef) && !agyRef.includes('reset-antigravity.com')) {
      refererHost = agyRef;
    } else {
      const refRaw = request.headers.get('referer') || '';
      if (refRaw) {
        try {
          const u = new URL(refRaw);
          if (!u.hostname.includes('reset-antigravity.com')) {
            refererHost = u.hostname.slice(0, 60);
          }
        } catch {
          refererHost = 'direct';
        }
      }
    }

    const existing = await env.DB.prepare(
      `SELECT 1 FROM daily_visit_uniques WHERE day = ? AND ip_hash = ? LIMIT 1`
    )
      .bind(day, ipHash)
      .first();

    const isNewExternalVisitor = !isAdmin && !existing ? 1 : 0;

    await env.DB.prepare(
      `INSERT INTO daily_visit_uniques (day, ip_hash, hits, country, city, referer, device, is_admin, last_seen_at)
       VALUES (?, ?, 1, ?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(day, ip_hash) DO UPDATE SET
         hits = daily_visit_uniques.hits + 1,
         is_admin = CASE WHEN excluded.is_admin = 1 THEN 1 ELSE daily_visit_uniques.is_admin END,
         referer = CASE WHEN daily_visit_uniques.referer = 'direct' AND excluded.referer != 'direct' THEN excluded.referer ELSE daily_visit_uniques.referer END,
         country = CASE WHEN daily_visit_uniques.country = '' THEN excluded.country ELSE daily_visit_uniques.country END,
         city = CASE WHEN daily_visit_uniques.city = '' THEN excluded.city ELSE daily_visit_uniques.city END,
         last_seen_at = datetime('now')`
    )
      .bind(day, ipHash, country, city, refererHost, device, isAdminInt)
      .run();

    if (isAdmin) {
      await env.DB.prepare(
        `INSERT INTO daily_visits (day, pv, uv, admin_pv) VALUES (?, 0, 0, 1)
         ON CONFLICT(day) DO UPDATE SET
           admin_pv = daily_visits.admin_pv + 1`
      )
        .bind(day)
        .run();
    } else {
      await env.DB.prepare(
        `INSERT INTO daily_visits (day, pv, uv, admin_pv) VALUES (?, 1, ?, 0)
         ON CONFLICT(day) DO UPDATE SET
           pv = daily_visits.pv + 1,
           uv = daily_visits.uv + excluded.uv`
      )
        .bind(day, isNewExternalVisitor)
        .run();

      // Record per-path / per-locale PV breakdown (non-blocking if migration not yet applied)
      try {
        const rawPath = (request.headers.get('x-agy-path') || '').trim().toLowerCase();
        let pagePath = '/';
        if (rawPath && /^\/[a-z0-9/_-]{0,79}$/.test(rawPath)) {
          pagePath = rawPath === '/' ? '/' : (rawPath.endsWith('/') ? rawPath : `${rawPath}/`);
        } else {
          const refHeader = request.headers.get('referer') || '';
          if (refHeader) {
            try {
              const refUrl = new URL(refHeader);
              if (refUrl.hostname.includes('reset-antigravity.com')) {
                const p = refUrl.pathname.toLowerCase();
                if (/^\/[a-z0-9/_-]{0,79}$/.test(p)) {
                  pagePath = p === '/' ? '/' : (p.endsWith('/') ? p : `${p}/`);
                }
              }
            } catch {}
          }
        }
        const pathLocale = pagePath.startsWith('/zh-hant/')
          ? 'zh-Hant'
          : pagePath.startsWith('/zh/')
          ? 'zh'
          : pagePath.startsWith('/ja/')
          ? 'ja'
          : pagePath.startsWith('/ko/')
          ? 'ko'
          : 'en';

        await env.DB.prepare(
          `INSERT INTO daily_page_views (day, page_path, locale, pv)
           VALUES (?, ?, ?, 1)
           ON CONFLICT(day, page_path) DO UPDATE SET pv = daily_page_views.pv + 1`
        )
          .bind(day, pagePath, pathLocale)
          .run();
      } catch {
        // Ignore if daily_page_views table does not exist yet
      }
    }

    // Associate visit with subscriber via sid (localStorage / email link) or bound IP hash
    const url = new URL(request.url);
    const rawSid = (request.headers.get('x-agy-sid') || url.searchParams.get('sid') || '').trim().toLowerCase();
    const validSid = /^[a-f0-9]{12,24}$/.test(rawSid) ? rawSid : '';

    if (validSid) {
      const sidRes = await env.DB.prepare(
        `UPDATE subscribers
         SET visit_count = visit_count + 1,
             last_active_at = datetime('now'),
             last_ip_hash = ?
         WHERE unsub_token_hash LIKE ? || '%'`
      )
        .bind(ipHash, validSid)
        .run();
      if ((sidRes.meta?.changes || 0) > 0) return;
    }

    await env.DB.prepare(
      `UPDATE subscribers
       SET visit_count = visit_count + 1,
           last_active_at = datetime('now')
       WHERE last_ip_hash = ? AND status = 'active'`
    )
      .bind(ipHash)
      .run();
  } catch {
    // Fail silently so telemetry never blocks API responses
  }
}

import type { IngestEnv, RawCandidate } from './types.ts';

// Target Twitter/X official Antigravity accounts & core team (synced with ops/watchlist.json)
export const TARGET_AUTHORS = [
  'antigravity',
  '_mohansolo',
  'kevinhou22',
  '_anshulr',
  'eliza_huang',
  'shengzheyao',
  'RohanPhadte',
  'rodydavis',
  'OfficialLoganK',
  'patloeber'
];

export interface SourceFetchResult {
  candidates: RawCandidate[];
  status: string; // 'ok' | 'unconfigured' | '401' | '403' | 'error' | etc.
  statusCode?: number;
  error?: string;
}

async function sha256Hex(message: string): Promise<string> {
  const msgUint8 = new TextEncoder().encode(message);
  const hashBuffer = await crypto.subtle.digest('SHA-256', msgUint8);
  const hashArray = Array.from(new Uint8Array(hashBuffer));
  return hashArray.map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * Decode exact UTC ISO timestamp from an X/Twitter Snowflake status ID.
 */
function tweetIdToIso(tweetId: string): string | null {
  try {
    if (!/^\d{15,22}$/.test(tweetId)) return null;
    const ms = Number((BigInt(tweetId) >> 22n) + 1288834974657n);
    if (!Number.isFinite(ms) || ms < 1700000000000 || ms > 2500000000000) return null;
    return new Date(ms).toISOString();
  } catch {
    return null;
  }
}

/**
 * Normalise any date-like value to an ISO string, or null when it is missing/invalid.
 * Never falls back to "now" (AGENTS.md: zero-fabrication timestamps).
 */
export function toValidIso(value: unknown): string | null {
  if (value === undefined || value === null || value === '') return null;
  const d = new Date(value as string | number);
  return Number.isNaN(d.getTime()) ? null : d.toISOString();
}

/**
 * Resolve the verified event time. A decodable X status ID (Snowflake) is the ground truth;
 * otherwise use the source-claimed timestamp if it is valid; otherwise return null so the
 * caller discards the candidate instead of inventing a time.
 */
export function resolveEventTime(claimed: unknown, tweetId?: string): string | null {
  const fromSnowflake = tweetId ? tweetIdToIso(tweetId) : null;
  return fromSnowflake || toValidIso(claimed);
}

/**
 * Priority 1 - Channel A: SocialData API (Direct primary source for official X tweets)
 * Queries user timelines for TARGET_AUTHORS (official Antigravity & core team accounts)
 */
export async function fetchSocialDataTweets(env: IngestEnv): Promise<SourceFetchResult> {
  if (!env.SOCIALDATA_API_KEY) {
    return { candidates: [], status: 'unconfigured' };
  }

  const candidates: RawCandidate[] = [];
  let worstErrorStatus: number | undefined;
  let lastErrorMessage: string | undefined;
  let successCount = 0;

  for (const author of TARGET_AUTHORS) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const url = `https://api.socialdata.tools/twitter/user/${encodeURIComponent(author)}/tweets`;

      const res = await fetch(url, {
        signal: controller.signal,
        headers: {
          'Authorization': `Bearer ${env.SOCIALDATA_API_KEY}`,
          'Accept': 'application/json',
          'User-Agent': 'AntigravityResetBot/1.0 (+https://reset-antigravity.com)'
        }
      });
      clearTimeout(timeoutId);

      if (!res.ok) {
        worstErrorStatus = res.status;
        lastErrorMessage = `SocialData returned HTTP ${res.status} for @${author}`;
        // If unauthorized or forbidden, break immediately so alert is surfaced
        if (res.status === 401 || res.status === 403) {
          break;
        }
        continue;
      }

      const data = await res.json() as any;
      const tweets = Array.isArray(data) ? data : (data.tweets || data.data || []);
      successCount++;

      for (const tweet of tweets) {
        if (!tweet) continue;
        const text: string = tweet.full_text || tweet.text || '';
        const tweetId: string = tweet.id_str || String(tweet.id || '');
        if (!text || !tweetId) continue;

        const resolvedAt = resolveEventTime(tweet.tweet_created_at || tweet.created_at, tweetId);
        if (!resolvedAt) continue;

        // Check if tweet mentions relevant keywords
        if (/(?:reset|quota|antigravity|restore|refill|rate\s*limit|AGY)/i.test(text)) {
          candidates.push({
            event_uid: `x-status-${tweetId}`,
            reset_at: resolvedAt,
            source_type: 'socialdata',
            source_url: `https://x.com/${author}/status/${tweetId}`,
            source_author: `@${author}`,
            raw_text: text
          });
        }
      }
    } catch (err: any) {
      lastErrorMessage = err.message || String(err);
    }
  }

  if (worstErrorStatus) {
    return {
      candidates,
      status: String(worstErrorStatus),
      statusCode: worstErrorStatus,
      error: lastErrorMessage
    };
  }

  if (successCount === 0 && lastErrorMessage) {
    return {
      candidates: [],
      status: 'error',
      error: lastErrorMessage
    };
  }

  return {
    candidates,
    status: 'ok'
  };
}

/**
 * Priority 1 - Channel B: User-configured RSS Feeds (RSS.app / private RSSHub)
 */
export async function fetchConfiguredRssFeeds(env: IngestEnv): Promise<SourceFetchResult> {
  if (!env.RSS_FEED_URLS) {
    return { candidates: [], status: 'unconfigured' };
  }

  const feedUrls = env.RSS_FEED_URLS.split(',').map((u) => u.trim()).filter(Boolean);
  if (feedUrls.length === 0) {
    return { candidates: [], status: 'unconfigured' };
  }

  const candidates: RawCandidate[] = [];
  let worstErrorStatus: number | undefined;
  let lastErrorMessage: string | undefined;
  let successCount = 0;

  for (const feedUrl of feedUrls) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const resp = await fetch(feedUrl, {
        signal: controller.signal,
        headers: {
          'User-Agent': 'Mozilla/5.0 (compatible; AntigravityResetBot/1.0; +https://reset-antigravity.com)'
        }
      });
      clearTimeout(timeoutId);

      if (!resp.ok) {
        worstErrorStatus = resp.status;
        lastErrorMessage = `RSS feed returned HTTP ${resp.status}`;
        if (resp.status === 401 || resp.status === 403) {
          break;
        }
        continue;
      }

      const xml = await resp.text();
      const items = extractRssItems(xml);
      candidates.push(...items);
      successCount++;
    } catch (err: any) {
      lastErrorMessage = err.message || String(err);
    }
  }

  if (worstErrorStatus && successCount === 0) {
    return {
      candidates,
      status: String(worstErrorStatus),
      statusCode: worstErrorStatus,
      error: lastErrorMessage
    };
  }

  if (successCount === 0 && lastErrorMessage) {
    return {
      candidates: [],
      status: 'error',
      error: lastErrorMessage
    };
  }

  return {
    candidates,
    status: 'ok'
  };
}

function extractItemText(item: any, fallback: string): string {
  const candidates = [
    item?.quote,
    typeof item?.summary === 'string' ? item.summary : null,
    typeof item?.summary === 'object' && item.summary ? item.summary.en : null,
    typeof item?.summary === 'object' && item.summary ? item.summary.zh : null,
    item?.summary_en,
    item?.text
  ];
  for (const val of candidates) {
    if (typeof val === 'string' && val.trim()) {
      return val.trim();
    }
  }
  return fallback;
}

/**
 * Priority 2 - Secondary Backup Source A: https://antigravityreset.org
 */
export async function fetchAntigravityResetOrg(): Promise<SourceFetchResult> {
  const candidates: RawCandidate[] = [];
  const orgUrl = 'https://antigravityreset.org';
  let isSuccessful = false;
  let lastError: string | undefined;

  // 1. Try public JSON API
  const apiEndpoints = ['/api/latest', '/api/resets', '/api/timeline'];
  for (const endpoint of apiEndpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 4000);
      const res = await fetch(`${orgUrl}${endpoint}`, {
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'AntigravityResetBot/1.0 (+https://reset-antigravity.com)'
        }
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        isSuccessful = true;
        const data = await res.json() as any;
        const list = Array.isArray(data) ? data : (data.items || data.resets || []);
        for (const item of list) {
          const tweetUrl = item.tweet_url || item.source_url || item.url || '';
          const match = tweetUrl.match(/(?:x|twitter)\.com\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
          const author = match ? `@${match[1]}` : (item.author || '@_mohansolo');
          const tweetId = match ? match[2] : '';
          const resetAt = resolveEventTime(item.reset_at || item.announced_at || item.timestamp, tweetId);
          if (!resetAt) continue;
          const uid = tweetId ? `x-status-${tweetId}` : await sha256Hex(`${orgUrl}:${resetAt}`);

          const isPlannedHint =
            item.event_kind === 'planned' ||
            item.status === 'planned' ||
            item.planned === true ||
            /\bplanned\b/i.test(String(item.badge || item.type || item.kind || ''));

          candidates.push({
            event_uid: uid,
            reset_at: resetAt,
            source_type: 'primary_tracker',
            source_url: tweetUrl || orgUrl,
            source_author: author,
            raw_text: extractItemText(item, 'Antigravity quota reset signal.'),
            hint_kind: isPlannedHint ? 'planned' : undefined
          });
        }
        if (candidates.length > 0) {
          return { candidates, status: 'ok' };
        }
      }
    } catch (err: any) {
      lastError = err.message || String(err);
    }
  }

  // 2. HTML Scraper fallback
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(orgUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36'
      }
    });
    clearTimeout(timeoutId);

    if (res.ok) {
      isSuccessful = true;
      const html = await res.text();
      const authorPattern = TARGET_AUTHORS.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
      const tweetRegex = new RegExp(`(?:https?:\\/\\/)?(?:x|twitter)\\.com\\/(${authorPattern})\\/status\\/(\\d+)`, 'gi');
      let match: RegExpExecArray | null;
      const seenIds = new Set<string>();

      while ((match = tweetRegex.exec(html)) !== null) {
        const author = match[1];
        const tweetId = match[2];
        if (seenIds.has(tweetId)) continue;
        seenIds.add(tweetId);

        const matchIdx = match.index;
        const start = Math.max(0, matchIdx - 500);
        const end = Math.min(html.length, matchIdx + match[0].length + 500);
        const context = html.slice(start, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();

        const dateMatch = context.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)/);
        const resetAt = resolveEventTime(dateMatch ? dateMatch[1] : null, tweetId);
        if (!resetAt) continue;

        candidates.push({
          event_uid: `x-status-${tweetId}`,
          reset_at: resetAt,
          source_type: 'primary_tracker',
          source_url: `https://x.com/${author}/status/${tweetId}`,
          source_author: `@${author}`,
          raw_text: context || `Resetting quota on Antigravity confirmed by @${author}`,
          hint_kind: /\bplanned\b/i.test(context) ? 'planned' : undefined
        });
      }
    } else {
      lastError = `HTML scraper returned status ${res.status}`;
    }
  } catch (err: any) {
    lastError = err.message || String(err);
  }

  return {
    candidates,
    status: isSuccessful ? 'ok' : 'error',
    error: isSuccessful ? undefined : lastError
  };
}

/**
 * Priority 2 - Secondary Backup Source B: https://antigravityreset.online
 */
export async function fetchAntigravityResetOnline(): Promise<SourceFetchResult> {
  const candidates: RawCandidate[] = [];
  const baseUrl = 'https://antigravityreset.online';
  const endpoints = ['/api/latest.json', '/api/timeline.json'];
  let isSuccessful = false;
  let lastError: string | undefined;

  for (const ep of endpoints) {
    try {
      const controller = new AbortController();
      const timeoutId = setTimeout(() => controller.abort(), 6000);
      const res = await fetch(`${baseUrl}${ep}`, {
        signal: controller.signal,
        headers: {
          'Accept': 'application/json',
          'User-Agent': 'AntigravityResetBot/1.0 (+https://reset-antigravity.com)'
        }
      });
      clearTimeout(timeoutId);

      if (res.ok) {
        isSuccessful = true;
        const data = await res.json() as any;
        const list = Array.isArray(data)
          ? data
          : (data.items || data.resets || data.events || (data.latest ? [data.latest] : [data]));

        for (const item of list) {
          if (!item) continue;
          const tweetUrl = item.tweet_url || item.source_url || item.post_url || item.url || '';
          const match = tweetUrl.match(/(?:x|twitter)\.com\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
          const author = match ? `@${match[1]}` : (item.author_handle || item.author || item.source_author || '@antigravity_ops');
          const tweetId = match ? match[2] : '';
          const resetAt = resolveEventTime(item.announced_at || item.reset_at || item.timestamp || item.at, tweetId);
          if (!resetAt) continue;

          const uid = tweetId ? `x-status-${tweetId}` : await sha256Hex(`${baseUrl}:${resetAt}`);

          candidates.push({
            event_uid: uid,
            reset_at: resetAt,
            source_type: 'primary_tracker',
            source_url: tweetUrl || baseUrl,
            source_author: author,
            raw_text: extractItemText(item, 'Antigravity quota reset signal from online tracker.')
          });
        }

        if (candidates.length > 0) {
          return { candidates, status: 'ok' };
        }
      }
    } catch (err: any) {
      lastError = err.message || String(err);
    }
  }

  // HTML fallback
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const resp = await fetch(baseUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AntigravityResetBot/1.0; +https://reset-antigravity.com)'
      }
    });
    clearTimeout(timeoutId);

    if (resp.ok) {
      isSuccessful = true;
      const html = await resp.text();
      const dateMatch = html.match(/(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z?)/);
      const textSnippetMatch = html.match(/(?:reset|quota|antigravity)[^<>{}\n]{10,200}/i);

      const htmlResetAt = dateMatch ? toValidIso(dateMatch[1]) : null;
      if (htmlResetAt) {
        const resetAt = htmlResetAt;
        const snippet = textSnippetMatch ? textSnippetMatch[0].trim() : 'Primary tracker indicated quota reset activity.';
        const uid = await sha256Hex(`${baseUrl}:${resetAt}`);

        candidates.push({
          event_uid: uid,
          reset_at: resetAt,
          source_type: 'primary_tracker',
          source_url: baseUrl,
          source_author: '@antigravity_ops',
          raw_text: snippet
        });
      }
    } else {
      lastError = `HTML fallback returned ${resp.status}`;
    }
  } catch (err: any) {
    lastError = err.message || String(err);
  }

  return {
    candidates,
    status: isSuccessful ? 'ok' : 'error',
    error: isSuccessful ? undefined : lastError
  };
}

function extractRssItems(xml: string): RawCandidate[] {
  const items: RawCandidate[] = [];
  const itemRegex = /<item>([\s\S]*?)<\/item>/g;
  let match: RegExpExecArray | null;

  while ((match = itemRegex.exec(xml)) !== null) {
    const itemBlock = match[1];

    const titleMatch = itemBlock.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || itemBlock.match(/<title>(.*?)<\/title>/);
    const descMatch = itemBlock.match(/<description><!\[CDATA\[(.*?)\]\]><\/description>/) || itemBlock.match(/<description>(.*?)<\/description>/);
    const linkMatch = itemBlock.match(/<link>(.*?)<\/link>/);
    const pubDateMatch = itemBlock.match(/<pubDate>(.*?)<\/pubDate>/);

    const title = titleMatch ? titleMatch[1] : '';
    const desc = descMatch ? descMatch[1].replace(/<[^>]*>?/gm, '') : '';
    const link = linkMatch ? linkMatch[1].trim() : '';
    const fullText = `${title} ${desc}`.trim();

    const tweetMatch = link.match(/(?:x|twitter)\.com\/([a-zA-Z0-9_]+)\/status\/(\d+)/i);
    const author = tweetMatch ? `@${tweetMatch[1]}` : '@community';
    const tweetId = tweetMatch ? tweetMatch[2] : '';
    const pubDate = resolveEventTime(pubDateMatch ? pubDateMatch[1] : null, tweetId);
    // Zero-fabrication: no verifiable timestamp -> discard instead of using "now"
    if (!pubDate) continue;
    const uid = tweetId ? `x-status-${tweetId}` : `rss-${new Date(pubDate).getTime()}`;

    if (/reset|quota|antigravity|refill|restore|AGY/i.test(fullText)) {
      items.push({
        event_uid: uid,
        reset_at: pubDate,
        source_type: 'x_rss',
        source_url: link,
        source_author: author,
        raw_text: fullText
      });
    }
  }

  return items;
}

const TARGET_AUTHOR_SET = new Set(TARGET_AUTHORS.map((a) => a.toLowerCase()));

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&mdash;/g, '—')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(Number(n)))
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)));
}

export const MAX_DISCOVERY_AGE_MS = 48 * 60 * 60 * 1000;

/**
 * Priority 2 - Secondary Discovery Source C: https://agyresets.com
 * Extracts official TARGET_AUTHORS tweet status URLs with verified Snowflake timestamps.
 * Only tweets within the last 48h are surfaced so historical archive rows can never be re-ingested.
 * Discovered tweets are still treated as `primary_tracker` until verified directly via X oEmbed.
 */
export async function fetchAgyResetsCom(nowMs = Date.now()): Promise<SourceFetchResult> {
  const candidates: RawCandidate[] = [];
  const baseUrl = 'https://agyresets.com';

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 6000);
    const res = await fetch(baseUrl, {
      signal: controller.signal,
      headers: {
        'User-Agent': 'Mozilla/5.0 (compatible; AntigravityResetBot/1.0; +https://reset-antigravity.com)'
      }
    });
    clearTimeout(timeoutId);

    if (!res.ok) {
      return { candidates: [], status: 'error', statusCode: res.status, error: `agyresets.com returned HTTP ${res.status}` };
    }

    const html = await res.text();
    const authorPattern = TARGET_AUTHORS.map((a) => a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|');
    const tweetRegex = new RegExp(`(?:https?:\\/\\/)?(?:x|twitter)\\.com\\/(${authorPattern})\\/status\\/(\\d{15,22})`, 'gi');
    const seenIds = new Set<string>();
    const discovered: Array<{ author: string; tweetId: string; resetAt: string; context: string }> = [];

    let match: RegExpExecArray | null;
    while ((match = tweetRegex.exec(html)) !== null) {
      const author = match[1];
      const tweetId = match[2];
      if (seenIds.has(tweetId)) continue;
      seenIds.add(tweetId);

      const resetAt = resolveEventTime(null, tweetId);
      if (!resetAt) continue;

      // Hard recency guard: ignore historical archive links older than 48h
      const ageMs = nowMs - new Date(resetAt).getTime();
      if (!Number.isFinite(ageMs) || ageMs > MAX_DISCOVERY_AGE_MS) continue;

      const start = Math.max(0, match.index - 240);
      const end = Math.min(html.length, match.index + match[0].length + 240);
      const context = html.slice(start, end).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      discovered.push({ author, tweetId, resetAt, context });
    }

    // Keep newest 8 recent discovered official tweets
    discovered.sort((a, b) => (a.resetAt < b.resetAt ? 1 : -1));
    for (const item of discovered.slice(0, 8)) {
      candidates.push({
        event_uid: `x-status-${item.tweetId}`,
        reset_at: item.resetAt,
        source_type: 'primary_tracker',
        source_url: `https://x.com/${item.author}/status/${item.tweetId}`,
        source_author: `@${item.author}`,
        raw_text: item.context || `Antigravity quota reset signal from @${item.author}`
      });
    }

    return { candidates, status: 'ok' };
  } catch (err: any) {
    return { candidates: [], status: 'error', error: err?.message || String(err) };
  }
}

export interface VerifiedOEmbedTweet {
  authorHandle: string;
  tweetId: string;
  canonicalUrl: string;
  resetAt: string;
  text: string;
}

/**
 * Free, zero-API-key first-hand corroboration via X/Twitter's official public oEmbed endpoint.
 * Confirms that a candidate status URL genuinely exists on X, belongs to a TARGET_AUTHORS handle,
 * and returns the exact verbatim tweet text plus its Snowflake UTC timestamp.
 */
export async function verifyTweetViaOEmbed(tweetUrl: string): Promise<VerifiedOEmbedTweet | null> {
  const urlMatch = String(tweetUrl || '').match(/(?:x|twitter)\.com\/([a-zA-Z0-9_]+)\/status\/(\d{15,22})/i);
  if (!urlMatch) return null;

  const requestedHandle = urlMatch[1];
  const tweetId = urlMatch[2];
  if (!TARGET_AUTHOR_SET.has(requestedHandle.toLowerCase())) return null;

  const resetAt = resolveEventTime(null, tweetId);
  if (!resetAt) return null;

  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    const canonicalUrl = `https://x.com/${requestedHandle}/status/${tweetId}`;
    const oembedUrl = `https://publish.twitter.com/oembed?omit_script=true&url=${encodeURIComponent(canonicalUrl)}`;
    const res = await fetch(oembedUrl, {
      signal: controller.signal,
      headers: {
        Accept: 'application/json',
        'User-Agent': 'AntigravityResetBot/1.0 (+https://reset-antigravity.com)'
      }
    });
    clearTimeout(timeoutId);

    if (!res.ok) return null;
    const data = (await res.json()) as { url?: string; author_url?: string; html?: string };
    const returnedUrl = String(data?.url || '');
    const returnedMatch = returnedUrl.match(/(?:x|twitter)\.com\/([a-zA-Z0-9_]+)\/status\/(\d{15,22})/i);
    if (!returnedMatch) return null;

    const verifiedHandle = returnedMatch[1];
    const verifiedId = returnedMatch[2];
    if (verifiedId !== tweetId || !TARGET_AUTHOR_SET.has(verifiedHandle.toLowerCase())) {
      return null;
    }

    const html = String(data?.html || '');
    const pMatch = html.match(/<p[^>]*>([\s\S]*?)<\/p>/i);
    const rawHtmlText = pMatch ? pMatch[1] : html;
    const text = decodeHtmlEntities(
      rawHtmlText
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ')
        .trim()
    );
    if (!text) return null;

    return {
      authorHandle: `@${verifiedHandle}`,
      tweetId: verifiedId,
      canonicalUrl: `https://x.com/${verifiedHandle}/status/${verifiedId}`,
      resetAt,
      text
    };
  } catch {
    return null;
  }
}

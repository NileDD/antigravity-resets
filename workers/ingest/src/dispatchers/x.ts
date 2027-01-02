import type { IngestEnv, ResetRecord } from '../types.ts';
import { formatResetTimes } from '../summarizer.ts';

const X_KV_ACCESS_TOKEN = 'x_oauth2_access_token';
const X_KV_REFRESH_TOKEN = 'x_oauth2_refresh_token';
const X_KV_EXPIRES_AT = 'x_oauth2_expires_at';
const X_KV_USERNAME = 'x_oauth2_username';

const BARE_DOMAIN_RE =
  /(^|[^@\w])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|ai|google|app|co|online|xyz|me)\b/i;

export interface XPostResult {
  ok: boolean;
  tweetId?: string;
  xUrl?: string;
  error?: string;
  skipped?: boolean;
}

export function computeXWeightedLength(text: string): number {
  const withoutUrls = String(text || '').replace(/https?:\/\/\S+/g, () => 'X'.repeat(23));
  let weight = 0;
  for (const ch of withoutUrls) {
    const cp = ch.codePointAt(0) || 0;
    if (
      cp > 0x10ff &&
      !(cp >= 0x2000 && cp <= 0x206f) &&
      !(cp >= 0x2190 && cp <= 0x21ff)
    ) {
      weight += 2;
    } else if (cp >= 0x2600 && cp <= 0x27bf) {
      weight += 2;
    } else {
      weight += 1;
    }
  }
  return weight;
}

/**
 * Hard $0.015 cost guard: rejects http(s) URLs, www. prefixes, AND bare domains
 * that X auto-wraps in t.co links ($0.20 surcharge per post), plus >280 weighted chars.
 */
export function assertZeroUrlCloudTweet(rawText: string): { text: string; weightedLength: number } {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('URL_COST_GUARD: Tweet text is empty.');
  }
  if (/https?:\/\/|www\./i.test(text) || BARE_DOMAIN_RE.test(text)) {
    throw new Error(
      'URL_COST_GUARD: Cloud main tweet contains a URL or bare domain (triggers $0.20 t.co surcharge).'
    );
  }
  const weightedLength = computeXWeightedLength(text);
  if (weightedLength > 280) {
    throw new Error(`Tweet exceeds 280 weighted characters (${weightedLength}/280).`);
  }
  return { text, weightedLength };
}

function stripUrlsAndDomains(input: string): string {
  return String(input || '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/\bwww\.\S+/gi, '')
    .replace(
      /\b[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|ai|google|app|co|online|xyz|me)(?:\/\S*)?/gi,
      ''
    )
    .replace(/\s+/g, ' ')
    .trim();
}

function truncateToWeightedBudget(text: string, maxWeight: number): string {
  if (maxWeight <= 0) return '';
  if (computeXWeightedLength(text) <= maxWeight) return text;
  let acc = '';
  let weight = 0;
  for (const ch of text) {
    const step = computeXWeightedLength(ch);
    if (weight + step + 2 > maxWeight) break;
    acc += ch;
    weight += step;
  }
  const lastSpace = acc.lastIndexOf(' ');
  const cut = lastSpace >= Math.floor(acc.length * 0.6) ? acc.slice(0, lastSpace) : acc;
  return `${cut.replace(/[,;:\-–—\s]+$/, '')}…`;
}

/**
 * Build a strictly 0-URL, 0-bare-domain breaking tweet for X API v2 ($0.015/post).
 * Links are posted separately in a free self-reply once Mac wakes up.
 */
export function buildCloudBreakingTweetText(reset: ResetRecord): string {
  const isPlanned = reset.event_kind === 'planned';
  const headline = isPlanned
    ? '📢 [PLANNED] Antigravity upcoming quota reset notice'
    : '⚡ Antigravity global quota reset confirmed!';
  const { utcShort, hktShort } = formatResetTimes(reset.reset_at);
  const author = stripUrlsAndDomains(reset.source_author || '@antigravity') || '@antigravity';
  const footerLines = [
    `🕒 ${hktShort} (${utcShort})`,
    `Source: ${author}`,
    `Live tracker & official link in replies.`,
    `#Antigravity #GoogleAntigravity #QuotaReset`
  ];

  const cleanSummary = stripUrlsAndDomains(reset.summary_en || '');
  const baseWithNoSummary = [headline, '', ...footerLines].join('\n');
  const remainingBudget = 280 - computeXWeightedLength(baseWithNoSummary) - 2; // blank line separator

  const summaryLine =
    cleanSummary && remainingBudget >= 24
      ? truncateToWeightedBudget(cleanSummary, remainingBudget)
      : '';

  const text = summaryLine
    ? [headline, '', summaryLine, '', ...footerLines].join('\n')
    : baseWithNoSummary;

  return assertZeroUrlCloudTweet(text).text;
}

function percentEncode(str: string): string {
  return encodeURIComponent(str).replace(/[!'()*]/g, (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);
}

async function hmacSha1Base64(keyStr: string, message: string): Promise<string> {
  const encoder = new TextEncoder();
  const key = await crypto.subtle.importKey(
    'raw',
    encoder.encode(keyStr),
    { name: 'HMAC', hash: 'SHA-1' },
    false,
    ['sign']
  );
  const signature = await crypto.subtle.sign('HMAC', key, encoder.encode(message));
  const bytes = new Uint8Array(signature);
  let binary = '';
  for (let i = 0; i < bytes.byteLength; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

/**
 * Generate OAuth 1.0a Authorization header for Twitter / X API v2
 */
async function generateOAuthHeader(
  method: string,
  url: string,
  consumerKey: string,
  consumerSecret: string,
  accessToken: string,
  accessSecret: string
): Promise<string> {
  const oauthParams: Record<string, string> = {
    oauth_consumer_key: consumerKey,
    oauth_nonce: crypto.randomUUID().replace(/-/g, ''),
    oauth_signature_method: 'HMAC-SHA1',
    oauth_timestamp: Math.floor(Date.now() / 1000).toString(),
    oauth_token: accessToken,
    oauth_version: '1.0'
  };

  const paramPairs = Object.entries(oauthParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${percentEncode(k)}=${percentEncode(v)}`);

  const paramString = paramPairs.join('&');
  const signatureBase = `${method.toUpperCase()}&${percentEncode(url)}&${percentEncode(paramString)}`;
  const signingKey = `${percentEncode(consumerSecret)}&${percentEncode(accessSecret)}`;

  const signature = await hmacSha1Base64(signingKey, signatureBase);
  oauthParams.oauth_signature = signature;

  const headerPairs = Object.entries(oauthParams)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${percentEncode(k)}="${percentEncode(v)}"`);

  return `OAuth ${headerPairs.join(', ')}`;
}

async function getKvValue(db: D1Database, key: string): Promise<string | null> {
  try {
    const row = await db
      .prepare('SELECT value FROM system_kv WHERE key = ? LIMIT 1')
      .bind(key)
      .first<{ value: string }>();
    return row?.value || null;
  } catch {
    return null;
  }
}

async function setKvValue(db: D1Database, key: string, value: string): Promise<void> {
  try {
    await db
      .prepare(
        `INSERT INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))
         ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
      )
      .bind(key, value)
      .run();
  } catch {
    // Ignore KV write failure
  }
}

async function refreshOAuth2Token(
  env: IngestEnv,
  refreshToken: string
): Promise<{ access_token: string; refresh_token?: string; expires_at: string } | null> {
  if (!env.X_CLIENT_ID) return null;

  const body = new URLSearchParams({
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
    client_id: env.X_CLIENT_ID
  });

  const headers: Record<string, string> = {
    'Content-Type': 'application/x-www-form-urlencoded'
  };
  if (env.X_CLIENT_SECRET) {
    headers['Authorization'] = `Basic ${btoa(`${env.X_CLIENT_ID}:${env.X_CLIENT_SECRET}`)}`;
  }

  try {
    const resp = await fetch('https://api.x.com/2/oauth2/token', {
      method: 'POST',
      headers,
      body: body.toString()
    });
    if (!resp.ok) return null;
    const data = (await resp.json()) as any;
    if (data?.access_token) {
      const expiresAt = new Date(Date.now() + (Number(data.expires_in) || 7200) * 1000).toISOString();
      await setKvValue(env.DB, X_KV_ACCESS_TOKEN, data.access_token);
      await setKvValue(env.DB, X_KV_EXPIRES_AT, expiresAt);
      if (data.refresh_token) {
        await setKvValue(env.DB, X_KV_REFRESH_TOKEN, data.refresh_token);
      }
      return {
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: expiresAt
      };
    }
  } catch {
    // Ignore refresh failure
  }
  return null;
}

function parseTweetSuccess(data: any, username: string): XPostResult {
  const tweetId = String(data?.data?.id || '').trim();
  if (!tweetId) {
    return { ok: false, error: 'X API response missing tweet ID' };
  }
  const cleanUser = (username || 'Antigravity_res').replace(/^@+/, '');
  return {
    ok: true,
    tweetId,
    xUrl: `https://x.com/${cleanUser}/status/${tweetId}`
  };
}

/**
 * Post strictly 0-URL breaking tweet via X API v2 (POST https://api.x.com/2/tweets).
 * Uses D1 system_kv as the canonical OAuth 2.0 token store shared with local Mac ops-x-api-post.mjs.
 */
export async function postTweetToX(
  env: IngestEnv,
  reset: ResetRecord
): Promise<XPostResult> {
  const endpoint = 'https://api.x.com/2/tweets';
  let tweetText: string;
  try {
    tweetText = buildCloudBreakingTweetText(reset);
  } catch (err: any) {
    return { ok: false, error: err?.message || 'URL_COST_GUARD' };
  }

  const kvAccessToken = await getKvValue(env.DB, X_KV_ACCESS_TOKEN);
  const kvRefreshToken = await getKvValue(env.DB, X_KV_REFRESH_TOKEN);
  const kvExpiresAt = await getKvValue(env.DB, X_KV_EXPIRES_AT);
  const username = (await getKvValue(env.DB, X_KV_USERNAME)) || 'Antigravity_res';

  const hasOAuth2 = Boolean(
    kvAccessToken || kvRefreshToken || env.X_OAUTH2_ACCESS_TOKEN || env.X_OAUTH2_REFRESH_TOKEN
  );

  // 1. Prefer OAuth 2.0 User Context (D1 system_kv is canonical single source of truth)
  if (hasOAuth2) {
    let accessToken = kvAccessToken || env.X_OAUTH2_ACCESS_TOKEN || '';
    const refreshToken = kvRefreshToken || env.X_OAUTH2_REFRESH_TOKEN || '';
    const expiresMs = kvExpiresAt ? Date.parse(kvExpiresAt) : NaN;
    const isNearExpiry = Number.isFinite(expiresMs) && Date.now() >= expiresMs - 120_000;

    try {
      if ((!accessToken || isNearExpiry) && refreshToken && env.X_CLIENT_ID) {
        const refreshed = await refreshOAuth2Token(env, refreshToken);
        if (refreshed?.access_token) {
          accessToken = refreshed.access_token;
        }
      }

      if (accessToken) {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ text: tweetText })
        });
        if (resp.ok) {
          const data = await resp.json().catch(() => ({}));
          return parseTweetSuccess(data, username);
        }
        if (resp.status !== 401) {
          const errText = await resp.text().catch(() => '');
          return { ok: false, error: `X API HTTP ${resp.status}: ${errText.slice(0, 200)}` };
        }
      }

      if (refreshToken && env.X_CLIENT_ID) {
        const refreshed = await refreshOAuth2Token(env, refreshToken);
        if (refreshed?.access_token) {
          const retryResp = await fetch(endpoint, {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${refreshed.access_token}`,
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({ text: tweetText })
          });
          if (retryResp.ok) {
            const data = await retryResp.json().catch(() => ({}));
            return parseTweetSuccess(data, username);
          }
          const errText = await retryResp.text().catch(() => '');
          return { ok: false, error: `X API retry HTTP ${retryResp.status}: ${errText.slice(0, 200)}` };
        }
        return { ok: false, error: 'X OAuth2 token refresh failed' };
      }
      return { ok: false, error: 'X OAuth2 access token unauthorized and refresh unavailable' };
    } catch (err: any) {
      return { ok: false, error: err?.message || String(err) };
    }
  }

  // 2. Fallback to OAuth 1.0a
  if (
    !env.X_API_KEY ||
    !env.X_API_SECRET ||
    !env.X_ACCESS_TOKEN ||
    !env.X_ACCESS_SECRET
  ) {
    return { ok: false, skipped: true, error: 'X API credentials unconfigured' };
  }

  try {
    const authHeader = await generateOAuthHeader(
      'POST',
      endpoint,
      env.X_API_KEY,
      env.X_API_SECRET,
      env.X_ACCESS_TOKEN,
      env.X_ACCESS_SECRET
    );

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: {
        Authorization: authHeader,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({ text: tweetText })
    });

    if (!resp.ok) {
      const errText = await resp.text().catch(() => '');
      return { ok: false, error: `X OAuth1 HTTP ${resp.status}: ${errText.slice(0, 200)}` };
    }
    const data = await resp.json().catch(() => ({}));
    return parseTweetSuccess(data, username);
  } catch (err: any) {
    return { ok: false, error: err?.message || String(err) };
  }
}

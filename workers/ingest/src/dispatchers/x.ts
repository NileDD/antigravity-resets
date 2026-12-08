import type { IngestEnv, ResetRecord } from '../types.ts';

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

  // Sort parameters alphabetically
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
    const row = await db.prepare('SELECT value FROM system_kv WHERE key = ? LIMIT 1').bind(key).first<{ value: string }>();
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
): Promise<{ access_token: string; refresh_token?: string } | null> {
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
      await setKvValue(env.DB, 'x_oauth2_access_token', data.access_token);
      if (data.refresh_token) {
        await setKvValue(env.DB, 'x_oauth2_refresh_token', data.refresh_token);
      }
      return {
        access_token: data.access_token,
        refresh_token: data.refresh_token
      };
    }
  } catch {
    // Ignore refresh failure
  }
  return null;
}

/**
 * Post tweet via X API v2 Free (POST https://api.x.com/2/tweets)
 * Supports OAuth 2.0 Bearer (with D1 refresh token rotation) and OAuth 1.0a.
 */
export async function postTweetToX(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  const endpoint = 'https://api.x.com/2/tweets';
  const appUrl = env.APP_URL || 'https://reset-antigravity.com';

  const isPlanned = reset.event_kind === 'planned';
  const tweetText = [
    isPlanned
      ? `📢 [PLANNED] Google Antigravity upcoming quota reset notice:`
      : `⚡ Google Antigravity global quota reset confirmed!`,
    ``,
    `🕒 Time: ${reset.reset_at} (UTC)`,
    `🔍 Source: ${reset.source_author || reset.source_type}`,
    ``,
    `Live telemetry & historical heatmaps:`,
    `${appUrl}`,
    ``,
    `#Antigravity #GoogleAntigravity #QuotaReset`
  ].join('\n');

  // 1. Prefer OAuth 2.0 User Context (with automatic refresh token rotation)
  if (env.X_OAUTH2_ACCESS_TOKEN || env.X_OAUTH2_REFRESH_TOKEN) {
    let accessToken = (await getKvValue(env.DB, 'x_oauth2_access_token')) || env.X_OAUTH2_ACCESS_TOKEN || '';
    const refreshToken = (await getKvValue(env.DB, 'x_oauth2_refresh_token')) || env.X_OAUTH2_REFRESH_TOKEN || '';

    try {
      if (accessToken) {
        const resp = await fetch(endpoint, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${accessToken}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify({ text: tweetText })
        });
        if (resp.ok) return true;
        if (resp.status !== 401) return false;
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
          return retryResp.ok;
        }
      }
    } catch {
      return false;
    }
    return false;
  }

  // 2. Fallback to OAuth 1.0a
  if (
    !env.X_API_KEY ||
    !env.X_API_SECRET ||
    !env.X_ACCESS_TOKEN ||
    !env.X_ACCESS_SECRET
  ) {
    return false;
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

    return resp.ok;
  } catch {
    return false;
  }
}

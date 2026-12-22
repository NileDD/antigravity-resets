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

export interface CustomXPostOptions {
  text?: string;
  imageBytes?: Uint8Array;
  mediaType?: string;
  mediaTestOnly?: boolean;
}

export interface CustomXPostResult {
  ok: boolean;
  status: number;
  id?: string;
  url?: string;
  mediaId?: string;
  expiresAfterSecs?: number;
  code?: string;
  error?: string;
  detail?: string;
}

async function resolveOAuth2Token(env: IngestEnv): Promise<{ accessToken: string; refreshToken: string } | null> {
  if (!env.X_OAUTH2_ACCESS_TOKEN && !env.X_OAUTH2_REFRESH_TOKEN) {
    return null;
  }
  const accessToken = (await getKvValue(env.DB, 'x_oauth2_access_token')) || env.X_OAUTH2_ACCESS_TOKEN || '';
  const refreshToken = (await getKvValue(env.DB, 'x_oauth2_refresh_token')) || env.X_OAUTH2_REFRESH_TOKEN || '';
  return { accessToken, refreshToken };
}

async function fetchWithOAuth2Retry(
  env: IngestEnv,
  buildRequest: (accessToken: string) => Promise<Response>
): Promise<{ resp: Response | null; error?: string }> {
  const tokens = await resolveOAuth2Token(env);
  if (!tokens) {
    return { resp: null, error: 'X OAuth 2.0 credentials are not configured.' };
  }

  let { accessToken, refreshToken } = tokens;

  if (!accessToken && refreshToken && env.X_CLIENT_ID) {
    const refreshed = await refreshOAuth2Token(env, refreshToken);
    if (refreshed?.access_token) {
      accessToken = refreshed.access_token;
    }
  }

  if (!accessToken) {
    return { resp: null, error: 'No usable X OAuth 2.0 access token available.' };
  }

  let resp = await buildRequest(accessToken);
  if (resp.status === 401 && refreshToken && env.X_CLIENT_ID) {
    const refreshed = await refreshOAuth2Token(env, refreshToken);
    if (refreshed?.access_token) {
      resp = await buildRequest(refreshed.access_token);
    }
  }

  return { resp };
}

/**
 * Upload an image to X API v2 (POST https://api.x.com/2/media/upload) using OAuth 2.0 User Context.
 * Requires `media.write` scope on the OAuth 2.0 token.
 */
export async function uploadMediaToX(
  env: IngestEnv,
  imageBytes: Uint8Array,
  mediaType = 'image/png'
): Promise<{
  ok: boolean;
  status: number;
  mediaId?: string;
  expiresAfterSecs?: number;
  code?: string;
  error?: string;
  detail?: string;
}> {
  const endpoint = 'https://api.x.com/2/media/upload';
  const ext = mediaType === 'image/jpeg' ? 'jpg' : mediaType === 'image/webp' ? 'webp' : 'png';

  try {
    const { resp, error } = await fetchWithOAuth2Retry(env, async (accessToken) => {
      const form = new FormData();
      const copy = new Uint8Array(imageBytes.byteLength);
      copy.set(imageBytes);
      form.append('media', new Blob([copy.buffer], { type: mediaType }), `upload.${ext}`);
      form.append('media_category', 'tweet_image');
      form.append('media_type', mediaType);

      return fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`
        },
        body: form
      });
    });

    if (!resp) {
      return { ok: false, status: 503, code: 'x_unconfigured', error: error || 'X API not configured' };
    }

    const rawText = await resp.text().catch(() => '');
    if (!resp.ok) {
      const missingScope =
        resp.status === 403 &&
        /scope|media\.write|not permitted|forbidden|oauth/i.test(rawText);
      return {
        ok: false,
        status: resp.status === 403 ? 403 : 502,
        code: missingScope ? 'missing_media_write_scope' : 'x_media_upload_failed',
        error: missingScope
          ? 'X OAuth 2.0 token lacks media.write scope. Re-authorize with tweet.read tweet.write users.read media.write offline.access.'
          : `X media upload failed (HTTP ${resp.status}).`,
        detail: rawText.slice(0, 400)
      };
    }

    const parsed = JSON.parse(rawText || '{}') as { data?: { id?: string; expires_after_secs?: number } };
    const mediaId = parsed?.data?.id;
    if (!mediaId) {
      return {
        ok: false,
        status: 502,
        code: 'x_media_missing_id',
        error: 'X media upload succeeded without returning data.id.',
        detail: rawText.slice(0, 400)
      };
    }

    return {
      ok: true,
      status: 200,
      mediaId,
      expiresAfterSecs: parsed?.data?.expires_after_secs
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 502,
      code: 'x_media_network_error',
      error: 'Network error uploading media to X.',
      detail: err?.message || String(err)
    };
  }
}

/**
 * Post a custom tweet (with optional image attachment) via X API v2 with zero browser interaction.
 */
export async function postCustomTweetToX(
  env: IngestEnv,
  opts: CustomXPostOptions
): Promise<CustomXPostResult> {
  const endpoint = 'https://api.x.com/2/tweets';
  const text = (opts.text || '').trim();

  if (!opts.mediaTestOnly && !text) {
    return { ok: false, status: 400, code: 'empty_text', error: 'Tweet text is required.' };
  }

  let mediaId: string | undefined;
  let expiresAfterSecs: number | undefined;

  if (opts.imageBytes && opts.imageBytes.byteLength > 0) {
    const uploadRes = await uploadMediaToX(env, opts.imageBytes, opts.mediaType || 'image/png');
    if (!uploadRes.ok) {
      return uploadRes;
    }
    mediaId = uploadRes.mediaId;
    expiresAfterSecs = uploadRes.expiresAfterSecs;

    if (opts.mediaTestOnly) {
      return {
        ok: true,
        status: 200,
        mediaId,
        expiresAfterSecs
      };
    }
  } else if (opts.mediaTestOnly) {
    return { ok: false, status: 400, code: 'missing_media', error: 'Image is required for mediaTestOnly.' };
  }

  const payload: Record<string, unknown> = { text };
  if (mediaId) {
    payload.media = { media_ids: [mediaId] };
  }

  try {
    const { resp, error } = await fetchWithOAuth2Retry(env, async (accessToken) =>
      fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(payload)
      })
    );

    if (!resp) {
      return { ok: false, status: 503, code: 'x_unconfigured', error: error || 'X API not configured' };
    }

    const rawText = await resp.text().catch(() => '');
    if (!resp.ok) {
      return {
        ok: false,
        status: resp.status === 403 ? 403 : 502,
        code: 'x_tweet_failed',
        error: `X API rejected tweet (HTTP ${resp.status}).`,
        detail: rawText.slice(0, 400)
      };
    }

    const parsed = JSON.parse(rawText || '{}') as { data?: { id?: string } };
    const id = parsed?.data?.id;
    return {
      ok: true,
      status: 200,
      id,
      url: id ? `https://x.com/Antigravity_res/status/${id}` : undefined,
      mediaId
    };
  } catch (err: any) {
    return {
      ok: false,
      status: 502,
      code: 'x_tweet_network_error',
      error: 'Network error posting tweet to X.',
      detail: err?.message || String(err)
    };
  }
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

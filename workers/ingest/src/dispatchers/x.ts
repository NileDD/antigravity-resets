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

/**
 * Post tweet via X API v2 Free (POST https://api.twitter.com/2/tweets)
 */
export async function postTweetToX(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  if (
    !env.X_API_KEY ||
    !env.X_API_SECRET ||
    !env.X_ACCESS_TOKEN ||
    !env.X_ACCESS_SECRET
  ) {
    return false;
  }

  const endpoint = 'https://api.twitter.com/2/tweets';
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

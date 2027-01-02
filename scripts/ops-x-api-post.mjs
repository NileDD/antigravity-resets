#!/usr/bin/env node
/**
 * Official X API v2 OAuth 2.0 Media Upload & Zero-URL Post CLI for reset-antigravity.com
 *
 * Designed specifically for breaking-news main tweets with original visuals ($0.015/post
 * via Pay-Per-Use credits on a dedicated X Developer App, while URL self-replies and daily
 * text-only slots remain $0 via local x-poster.mjs).
 *
 * Hard Cost Guard:
 *   Rejects ANY tweet text containing http:// or https:// to prevent accidentally triggering
 *   X API's $0.20 URL surcharge. Put external URLs in a separate free self-reply instead.
 *
 * Usage:
 *   node scripts/ops-x-api-post.mjs auth [--port 8789] [--timeout 300]
 *   node scripts/ops-x-api-post.mjs status
 *   node scripts/ops-x-api-post.mjs sync
 *   node scripts/ops-x-api-post.mjs post --text-file <txt> [--image <png|jpg|webp>] [--dry-run]
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEV_VARS_PATH = path.join(ROOT_DIR, '.dev.vars');

const X_API_BASE = 'https://api.x.com';
const AGY_BASE_URL = (process.env.AGY_BASE_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');
const OAUTH_SCOPES = ['tweet.read', 'tweet.write', 'users.read', 'media.write', 'offline.access'];
const BARE_DOMAIN_RE =
  /(^|[^@\w])[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.(?:com|org|net|io|dev|ai|google|app|co|online|xyz|me)\b/i;

export function computeXWeightedLength(text) {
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
 * Strictly enforce zero external URLs (cost guard against $0.20 URL surcharge)
 * and <= 280 weighted character limit.
 */
export function validateZeroUrlTweetText(rawText) {
  const text = String(rawText || '').trim();
  if (!text) {
    throw new Error('Tweet text is empty.');
  }
  if (/https?:\/\/|www\./i.test(text) || BARE_DOMAIN_RE.test(text)) {
    throw new Error(
      'URL_COST_GUARD: Main tweet contains a URL or bare domain. X API charges $0.20/post for URLs/t.co links vs $0.015 without URLs. Put URLs in a free self-reply via x-poster.mjs instead.'
    );
  }
  const weighted = computeXWeightedLength(text);
  if (weighted > 280) {
    throw new Error(`Tweet exceeds 280 weighted characters (${weighted}/280).`);
  }
  return { text, weightedLength: weighted };
}

export function detectImageMimeType(filePath) {
  const ext = path.extname(String(filePath || '')).toLowerCase();
  if (ext === '.png') return 'image/png';
  if (ext === '.jpg' || ext === '.jpeg') return 'image/jpeg';
  if (ext === '.webp') return 'image/webp';
  throw new Error(`Unsupported image extension "${ext}". Supported: .png, .jpg, .jpeg, .webp`);
}

export function parseEnvFile(content) {
  const map = {};
  const lines = String(content || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq === -1) continue;
    const k = trimmed.slice(0, eq).trim();
    let v = trimmed.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
      v = v.slice(1, -1);
    }
    map[k] = v;
  }
  return map;
}

export function upsertEnvFileContent(existingContent, updates) {
  const lines = String(existingContent || '').split(/\r?\n/);
  const seen = new Set();
  const out = [];

  for (const line of lines) {
    const trimmed = line.trim();
    if (trimmed && !trimmed.startsWith('#') && trimmed.includes('=')) {
      const key = trimmed.split('=', 1)[0].trim();
      if (Object.prototype.hasOwnProperty.call(updates, key)) {
        out.push(`${key}=${updates[key]}`);
        seen.add(key);
        continue;
      }
    }
    out.push(line);
  }

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) {
      out.push(`${k}=${v}`);
    }
  }

  return out.join('\n').replace(/\n+$/, '') + '\n';
}

function loadConfig() {
  const fileVars = fs.existsSync(DEV_VARS_PATH)
    ? parseEnvFile(fs.readFileSync(DEV_VARS_PATH, 'utf8'))
    : {};
  return {
    adminToken: process.env.ADMIN_TOKEN || fileVars.ADMIN_TOKEN || '',
    clientId: process.env.X_CLIENT_ID || fileVars.X_CLIENT_ID || '',
    clientSecret: process.env.X_CLIENT_SECRET || fileVars.X_CLIENT_SECRET || '',
    accessToken: process.env.X_OAUTH2_ACCESS_TOKEN || fileVars.X_OAUTH2_ACCESS_TOKEN || '',
    refreshToken: process.env.X_OAUTH2_REFRESH_TOKEN || fileVars.X_OAUTH2_REFRESH_TOKEN || '',
    expiresAt: process.env.X_OAUTH2_EXPIRES_AT || fileVars.X_OAUTH2_EXPIRES_AT || '',
    username: process.env.X_OAUTH2_USERNAME || fileVars.X_OAUTH2_USERNAME || 'Antigravity_res'
  };
}

export async function fetchCloudXOAuthToken({
  baseUrl = AGY_BASE_URL,
  adminToken = '',
  fetchImpl = fetch
} = {}) {
  if (!adminToken) return null;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/api/admin/x-oauth-token`, {
      method: 'GET',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        Accept: 'application/json'
      }
    });
    if (!resp.ok) return null;
    const data = await resp.json();
    return {
      configured: Boolean(data?.configured),
      accessToken: typeof data?.accessToken === 'string' ? data.accessToken : '',
      refreshToken: typeof data?.refreshToken === 'string' ? data.refreshToken : '',
      expiresAt: typeof data?.expiresAt === 'string' ? data.expiresAt : '',
      username: typeof data?.username === 'string' ? data.username : ''
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function pushCloudXOAuthToken({
  baseUrl = AGY_BASE_URL,
  adminToken = '',
  payload = {},
  fetchImpl = fetch
} = {}) {
  if (!adminToken) return { ok: false, skipped: true, reason: 'missing_admin_token' };
  const body = {};
  if (payload.accessToken) body.accessToken = payload.accessToken;
  if (payload.refreshToken) body.refreshToken = payload.refreshToken;
  if (payload.expiresAt) body.expiresAt = payload.expiresAt;
  if (payload.username) body.username = String(payload.username).replace(/^@+/, '');
  if (!body.accessToken && !body.refreshToken) {
    return { ok: false, skipped: true, reason: 'no_tokens_to_push' };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const resp = await fetchImpl(`${baseUrl.replace(/\/+$/, '')}/api/admin/x-oauth-token`, {
      method: 'PUT',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
    });
    return { ok: resp.ok, status: resp.status };
  } catch (err) {
    return { ok: false, error: err?.message || String(err) };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Keep local .dev.vars and Cloud D1 system_kv strictly synchronized so rotating
 * X OAuth 2.0 refresh tokens never invalidate either side.
 */
export async function syncLocalAndCloudXOAuthTokens(
  cfg,
  {
    baseUrl = AGY_BASE_URL,
    adminToken = cfg?.adminToken || '',
    fetchImpl = fetch,
    saveLocal = saveConfigUpdates
  } = {}
) {
  if (!adminToken) {
    return { ok: false, cloudSynced: false, direction: 'none', reason: 'missing_admin_token' };
  }

  const cloud = await fetchCloudXOAuthToken({ baseUrl, adminToken, fetchImpl });
  if (!cloud) {
    return { ok: false, cloudSynced: false, direction: 'none', reason: 'cloud_unreachable' };
  }

  const localHasToken = Boolean(cfg.accessToken || cfg.refreshToken);
  const cloudHasToken = Boolean(cloud.accessToken || cloud.refreshToken);
  const localExp = cfg.expiresAt ? Date.parse(cfg.expiresAt) : NaN;
  const cloudExp = cloud.expiresAt ? Date.parse(cloud.expiresAt) : NaN;

  if (!cloudHasToken && !localHasToken) {
    return { ok: false, cloudSynced: false, direction: 'none', reason: 'no_tokens_anywhere' };
  }

  // Bootstrap or push newer local tokens to cloud
  const localIsNewer =
    localHasToken &&
    (!cloudHasToken ||
      (Number.isFinite(localExp) && (!Number.isFinite(cloudExp) || localExp > cloudExp)));

  if (localIsNewer) {
    const pushRes = await pushCloudXOAuthToken({
      baseUrl,
      adminToken,
      payload: {
        accessToken: cfg.accessToken,
        refreshToken: cfg.refreshToken,
        expiresAt: cfg.expiresAt,
        username: cfg.username
      },
      fetchImpl
    });
    return {
      ok: pushRes.ok,
      cloudSynced: pushRes.ok,
      direction: cloudHasToken ? 'pushed_to_cloud' : 'bootstrapped_cloud',
      reason: pushRes.ok ? undefined : pushRes.reason || pushRes.error || `HTTP ${pushRes.status}`
    };
  }

  const tokensMatch =
    (cloud.accessToken || '') === (cfg.accessToken || '') &&
    (cloud.refreshToken || '') === (cfg.refreshToken || '');

  if (cloudHasToken && !tokensMatch) {
    const updates = {};
    if (cloud.accessToken) {
      cfg.accessToken = cloud.accessToken;
      updates.X_OAUTH2_ACCESS_TOKEN = cloud.accessToken;
    }
    if (cloud.refreshToken) {
      cfg.refreshToken = cloud.refreshToken;
      updates.X_OAUTH2_REFRESH_TOKEN = cloud.refreshToken;
    }
    if (cloud.expiresAt) {
      cfg.expiresAt = cloud.expiresAt;
      updates.X_OAUTH2_EXPIRES_AT = cloud.expiresAt;
    }
    if (cloud.username) {
      cfg.username = cloud.username;
      updates.X_OAUTH2_USERNAME = cloud.username;
    }
    if (Object.keys(updates).length > 0) {
      saveLocal(updates);
    }
    return { ok: true, cloudSynced: true, direction: 'pulled_from_cloud' };
  }

  // Mirror missing metadata if tokens match
  if (cloud.expiresAt && !cfg.expiresAt) {
    cfg.expiresAt = cloud.expiresAt;
    saveLocal({ X_OAUTH2_EXPIRES_AT: cloud.expiresAt });
  }
  return { ok: true, cloudSynced: true, direction: 'in_sync' };
}

function saveConfigUpdates(updates) {
  const existing = fs.existsSync(DEV_VARS_PATH) ? fs.readFileSync(DEV_VARS_PATH, 'utf8') : '';
  const next = upsertEnvFileContent(existing, updates);
  fs.writeFileSync(DEV_VARS_PATH, next, { encoding: 'utf8', mode: 0o600 });
  fs.chmodSync(DEV_VARS_PATH, 0o600);
}

function buildBasicAuthHeader(clientId, clientSecret) {
  return `Basic ${Buffer.from(`${clientId}:${clientSecret}`).toString('base64')}`;
}

export function generatePkcePair() {
  const verifier = crypto.randomBytes(32).toString('base64url');
  const challenge = crypto.createHash('sha256').update(verifier).digest('base64url');
  return { verifier, challenge };
}

export function buildAuthorizeUrl({ clientId, redirectUri, state, codeChallenge }) {
  const params = new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: redirectUri,
    scope: OAUTH_SCOPES.join(' '),
    state,
    code_challenge: codeChallenge,
    code_challenge_method: 'S256'
  });
  return `https://x.com/i/oauth2/authorize?${params.toString()}`;
}

async function exchangeToken(params, clientId, clientSecret) {
  const headers = {
    'Content-Type': 'application/x-www-form-urlencoded',
    Accept: 'application/json'
  };
  if (clientSecret) {
    headers.Authorization = buildBasicAuthHeader(clientId, clientSecret);
  }
  const resp = await fetch(`${X_API_BASE}/2/oauth2/token`, {
    method: 'POST',
    headers,
    body: new URLSearchParams(params).toString()
  });
  const text = await resp.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = { raw: text.slice(0, 400) };
  }
  if (!resp.ok || !data?.access_token) {
    throw new Error(`OAuth token exchange failed (HTTP ${resp.status}): ${JSON.stringify(data)}`);
  }
  return data;
}

async function fetchMe(accessToken) {
  const resp = await fetch(`${X_API_BASE}/2/users/me`, {
    headers: { Authorization: `Bearer ${accessToken}`, Accept: 'application/json' }
  });
  const data = await resp.json().catch(() => ({}));
  return { ok: resp.ok, status: resp.status, data };
}

async function ensureFreshAccessToken(cfg, forceRefresh = false) {
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('Missing X_CLIENT_ID / X_CLIENT_SECRET in .dev.vars');
  }

  // Always align with canonical cloud D1 system_kv before using or refreshing tokens
  if (cfg.adminToken) {
    await syncLocalAndCloudXOAuthTokens(cfg);
  }

  const expiresMs = cfg.expiresAt ? Date.parse(cfg.expiresAt) : 0;
  const needsRefresh =
    forceRefresh || !cfg.accessToken || (Number.isFinite(expiresMs) && expiresMs > 0 && Date.now() >= expiresMs - 120_000);

  if (!needsRefresh) {
    return cfg.accessToken;
  }
  if (!cfg.refreshToken) {
    throw new Error('AUTH_REQUIRED: No X_OAUTH2_REFRESH_TOKEN found. Run `node scripts/ops-x-api-post.mjs auth` first.');
  }

  const tokenData = await exchangeToken(
    {
      grant_type: 'refresh_token',
      refresh_token: cfg.refreshToken,
      client_id: cfg.clientId
    },
    cfg.clientId,
    cfg.clientSecret
  );

  const nextExpiresAt = new Date(Date.now() + (Number(tokenData.expires_in) || 7200) * 1000).toISOString();
  const updates = {
    X_OAUTH2_ACCESS_TOKEN: tokenData.access_token,
    X_OAUTH2_EXPIRES_AT: nextExpiresAt
  };
  if (tokenData.refresh_token) {
    updates.X_OAUTH2_REFRESH_TOKEN = tokenData.refresh_token;
  }
  saveConfigUpdates(updates);
  cfg.accessToken = tokenData.access_token;
  cfg.expiresAt = nextExpiresAt;
  if (tokenData.refresh_token) cfg.refreshToken = tokenData.refresh_token;

  if (cfg.adminToken) {
    await pushCloudXOAuthToken({
      adminToken: cfg.adminToken,
      payload: {
        accessToken: cfg.accessToken,
        refreshToken: cfg.refreshToken,
        expiresAt: cfg.expiresAt,
        username: cfg.username
      }
    });
  }
  return cfg.accessToken;
}

/**
 * Upload a static image (PNG/JPEG/WebP <= 5MB) using X API v2 media upload.
 * Attempts direct multipart POST /2/media/upload first; falls back to v2 chunked
 * initialize -> append -> finalize endpoints if required by X API.
 */
async function uploadImageV2(accessToken, imagePath) {
  const absPath = path.resolve(imagePath);
  if (!fs.existsSync(absPath)) {
    throw new Error(`Image file not found: ${absPath}`);
  }
  const mimeType = detectImageMimeType(absPath);
  const buffer = fs.readFileSync(absPath);
  if (buffer.length > 5 * 1024 * 1024) {
    throw new Error(`Image exceeds 5MB limit (${buffer.length} bytes).`);
  }

  // Attempt 1: direct v2 multipart POST /2/media/upload
  const directForm = new FormData();
  directForm.append('media', new Blob([buffer], { type: mimeType }), path.basename(absPath));
  directForm.append('media_category', 'tweet_image');
  directForm.append('media_type', mimeType);

  const directResp = await fetch(`${X_API_BASE}/2/media/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: directForm
  });

  if (directResp.ok) {
    const json = await directResp.json();
    const id = json?.data?.id || json?.media_id_string;
    if (id) return String(id);
  }

  if (directResp.status === 401) {
    const err = new Error('UNAUTHORIZED');
    err.status = 401;
    throw err;
  }

  // Attempt 2: v2 chunked initialize -> append -> finalize
  const initResp = await fetch(`${X_API_BASE}/2/media/upload/initialize`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify({
      media_type: mimeType,
      media_category: 'tweet_image',
      total_bytes: buffer.length
    })
  });
  const initJson = await initResp.json().catch(() => ({}));
  if (!initResp.ok) {
    const directText = await directResp.text().catch(() => '');
    throw new Error(
      `Media upload failed (direct HTTP ${directResp.status}: ${directText.slice(0, 200)}; init HTTP ${initResp.status}: ${JSON.stringify(initJson)})`
    );
  }
  const mediaId = String(initJson?.data?.id || '');
  if (!mediaId) {
    throw new Error(`Media initialize returned no media ID: ${JSON.stringify(initJson)}`);
  }

  const appendForm = new FormData();
  appendForm.append('segment_index', '0');
  appendForm.append('media', new Blob([buffer], { type: mimeType }), path.basename(absPath));

  const appendResp = await fetch(`${X_API_BASE}/2/media/upload/${encodeURIComponent(mediaId)}/append`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` },
    body: appendForm
  });
  if (!appendResp.ok) {
    const t = await appendResp.text().catch(() => '');
    throw new Error(`Media append failed (HTTP ${appendResp.status}): ${t.slice(0, 300)}`);
  }

  const finResp = await fetch(`${X_API_BASE}/2/media/upload/${encodeURIComponent(mediaId)}/finalize`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const finJson = await finResp.json().catch(() => ({}));
  if (!finResp.ok) {
    throw new Error(`Media finalize failed (HTTP ${finResp.status}): ${JSON.stringify(finJson)}`);
  }
  return String(finJson?.data?.id || mediaId);
}

async function createTweetV2(accessToken, text, mediaId = null) {
  const payload = { text };
  if (mediaId) {
    payload.media = { media_ids: [mediaId] };
  }
  const resp = await fetch(`${X_API_BASE}/2/tweets`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json'
    },
    body: JSON.stringify(payload)
  });
  const data = await resp.json().catch(() => ({}));
  if (resp.status === 401) {
    const err = new Error('UNAUTHORIZED');
    err.status = 401;
    throw err;
  }
  if (!resp.ok || !data?.data?.id) {
    throw new Error(`POST /2/tweets failed (HTTP ${resp.status}): ${JSON.stringify(data)}`);
  }
  return data.data;
}

async function runAuth(port = 8789, timeoutSec = 300) {
  const cfg = loadConfig();
  if (!cfg.clientId || !cfg.clientSecret) {
    throw new Error('Missing X_CLIENT_ID / X_CLIENT_SECRET in .dev.vars');
  }

  const redirectUri = `http://127.0.0.1:${port}/callback`;
  const state = crypto.randomBytes(16).toString('hex');
  const { verifier, challenge } = generatePkcePair();
  const authUrl = buildAuthorizeUrl({
    clientId: cfg.clientId,
    redirectUri,
    state,
    codeChallenge: challenge
  });

  return new Promise((resolve, reject) => {
    let settled = false;
    const server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url || '/', `http://127.0.0.1:${port}`);
        if (reqUrl.pathname !== '/callback') {
          res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
          res.end('Not found');
          return;
        }
        const errParam = reqUrl.searchParams.get('error');
        if (errParam) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end(`<h2>Authorization denied: ${errParam}</h2>`);
          cleanup();
          reject(new Error(`OAuth denied by user: ${errParam}`));
          return;
        }
        const returnedState = reqUrl.searchParams.get('state');
        const code = reqUrl.searchParams.get('code');
        if (!code || returnedState !== state) {
          res.writeHead(400, { 'Content-Type': 'text/html; charset=utf-8' });
          res.end('<h2>Invalid state or missing code</h2>');
          return;
        }

        const tokenData = await exchangeToken(
          {
            code,
            grant_type: 'authorization_code',
            client_id: cfg.clientId,
            redirect_uri: redirectUri,
            code_verifier: verifier
          },
          cfg.clientId,
          cfg.clientSecret
        );

        const meRes = await fetchMe(tokenData.access_token);
        const username = meRes?.data?.data?.username || 'Antigravity_res';
        const expiresAt = new Date(Date.now() + (Number(tokenData.expires_in) || 7200) * 1000).toISOString();

        const updates = {
          X_OAUTH2_ACCESS_TOKEN: tokenData.access_token,
          X_OAUTH2_EXPIRES_AT: expiresAt,
          X_OAUTH2_USERNAME: username
        };
        if (tokenData.refresh_token) {
          updates.X_OAUTH2_REFRESH_TOKEN = tokenData.refresh_token;
        }
        saveConfigUpdates(updates);
        let cloudSynced = false;
        if (cfg.adminToken) {
          const syncRes = await pushCloudXOAuthToken({
            adminToken: cfg.adminToken,
            payload: {
              accessToken: tokenData.access_token,
              refreshToken: tokenData.refresh_token || '',
              expiresAt,
              username
            }
          });
          cloudSynced = Boolean(syncRes.ok);
        }

        res.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
        res.end(
          `<!doctype html><meta charset="utf-8"><body style="font-family:system-ui;padding:40px;background:#0b1020;color:#e2e8f0"><h2>✅ 授权成功！已绑定 @${username}</h2><p>Token 已安全保存至本地 .dev.vars（权限 600）${cloudSynced ? '并已同步至云端 D1 凭证库' : ''}，现在可以关闭此页面回到 Antigravity。</p></body>`
        );
        cleanup();
        console.log(
          JSON.stringify(
            {
              ok: true,
              authorized: true,
              username: `@${username}`,
              scopes: String(tokenData.scope || '').split(/\s+/).filter(Boolean),
              hasRefreshToken: Boolean(tokenData.refresh_token),
              expiresAt,
              cloudSynced
            },
            null,
            2
          )
        );
        resolve();
      } catch (err) {
        res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
        res.end(`Token exchange failed: ${err?.message || String(err)}`);
        cleanup();
        reject(err);
      }
    });

    const timer = setTimeout(() => {
      cleanup();
      reject(new Error(`OAuth callback timed out after ${timeoutSec}s`));
    }, timeoutSec * 1000);

    function cleanup() {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      server.close();
    }

    server.on('error', (err) => {
      cleanup();
      reject(err);
    });

    server.listen(port, '127.0.0.1', () => {
      console.log(
        JSON.stringify(
          {
            waitingForCallback: true,
            redirectUri,
            authorizeUrl: authUrl
          },
          null,
          2
        )
      );
    });
  });
}

async function runSync() {
  const cfg = loadConfig();
  const res = await syncLocalAndCloudXOAuthTokens(cfg);
  console.log(
    JSON.stringify(
      {
        ok: res.ok,
        direction: res.direction,
        cloudSynced: res.cloudSynced,
        username: cfg.username ? `@${cfg.username.replace(/^@+/, '')}` : null,
        expiresAt: cfg.expiresAt || null,
        reason: res.reason
      },
      null,
      2
    )
  );
  if (!res.ok) {
    process.exitCode = 1;
  }
}

async function runStatus() {
  const cfg = loadConfig();
  if (cfg.adminToken) {
    await syncLocalAndCloudXOAuthTokens(cfg);
  }
  if (!cfg.clientId || !cfg.clientSecret) {
    console.log(JSON.stringify({ ok: false, configured: false, reason: 'missing_client_credentials' }, null, 2));
    return;
  }
  if (!cfg.accessToken && !cfg.refreshToken) {
    console.log(JSON.stringify({ ok: false, configured: true, authorized: false, reason: 'run_auth_first' }, null, 2));
    return;
  }
  const token = await ensureFreshAccessToken(cfg, false);
  let me = await fetchMe(token);
  if (me.status === 401 && cfg.refreshToken) {
    const refreshed = await ensureFreshAccessToken(cfg, true);
    me = await fetchMe(refreshed);
  }
  console.log(
    JSON.stringify(
      {
        ok: me.ok,
        configured: true,
        authorized: me.ok,
        username: me?.data?.data?.username ? `@${me.data.data.username}` : `@${cfg.username}`,
        expiresAt: cfg.expiresAt || null
      },
      null,
      2
    )
  );
}

async function runPost(opts) {
  if (!opts.textFile) {
    throw new Error('Usage: node scripts/ops-x-api-post.mjs post --text-file <path> [--image <imgPath>] [--dry-run]');
  }
  const rawText = fs.readFileSync(path.resolve(opts.textFile), 'utf8');
  const { text, weightedLength } = validateZeroUrlTweetText(rawText);

  let imageAbs = null;
  let imageMime = null;
  if (opts.image) {
    imageAbs = path.resolve(opts.image);
    if (!fs.existsSync(imageAbs)) {
      throw new Error(`Image not found: ${imageAbs}`);
    }
    imageMime = detectImageMimeType(imageAbs);
  }

  if (opts.dryRun) {
    console.log(
      JSON.stringify(
        {
          ok: true,
          dryRun: true,
          weightedLength,
          zeroUrlGuardPassed: true,
          imagePath: imageAbs,
          imageMime,
          estimatedCostUsd: 0.015
        },
        null,
        2
      )
    );
    return;
  }

  const cfg = loadConfig();
  let token = await ensureFreshAccessToken(cfg, false);

  const execute = async (tok) => {
    const mediaId = imageAbs ? await uploadImageV2(tok, imageAbs) : null;
    const tweet = await createTweetV2(tok, text, mediaId);
    return { mediaId, tweet };
  };

  let result;
  try {
    result = await execute(token);
  } catch (err) {
    if (err?.status === 401 && cfg.refreshToken) {
      token = await ensureFreshAccessToken(cfg, true);
      result = await execute(token);
    } else {
      throw err;
    }
  }

  const username = cfg.username || 'Antigravity_res';
  console.log(
    JSON.stringify(
      {
        ok: true,
        tweetId: result.tweet.id,
        mediaId: result.mediaId,
        imageAttached: Boolean(result.mediaId),
        xUrl: `https://x.com/${username}/status/${result.tweet.id}`
      },
      null,
      2
    )
  );
}

function parseCliArgs(argv) {
  const cmd = argv[0] || '';
  const opts = { cmd, textFile: '', image: '', dryRun: false, port: 8789, timeout: 300 };
  for (let i = 1; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--text-file' && argv[i + 1]) opts.textFile = argv[++i];
    else if (a === '--image' && argv[i + 1]) opts.image = argv[++i];
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--port' && argv[i + 1]) opts.port = Number(argv[++i]) || 8789;
    else if (a === '--timeout' && argv[i + 1]) opts.timeout = Number(argv[++i]) || 300;
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.cmd === 'auth') {
    await runAuth(opts.port, opts.timeout);
  } else if (opts.cmd === 'status') {
    await runStatus();
  } else if (opts.cmd === 'sync') {
    await runSync();
  } else if (opts.cmd === 'post') {
    await runPost(opts);
  } else {
    throw new Error('Usage: node scripts/ops-x-api-post.mjs <auth|status|sync|post> [options]');
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exit(1);
  });
}

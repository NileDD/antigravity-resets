export interface Env {
  DB: D1Database;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  APP_URL?: string;
  ENVIRONMENT?: string;
  ADMIN_TOKEN?: string;
  IP_HASH_SALT?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  OPS_NOTIFY_EMAIL?: string;
  TG_BOT_TOKEN?: string;
  TG_WEBHOOK_SECRET?: string;
  TG_ADMIN_CHAT_ID?: string;
  TG_CHANNEL_ID?: string;
}

export interface ResetItem {
  id: number;
  event_uid: string;
  reset_at: string;
  status: 'published' | 'pending' | 'rejected';
  event_kind?: 'confirmed' | 'planned';
  confidence: 'high' | 'low' | 'manual';
  scope: string;
  source_type: string;
  source_url: string;
  source_author: string | null;
  summary_en: string;
  summary_zh: string;
  notified_at: string | null;
  created_at: string;
}

export type WatchBannerLocale = 'en' | 'zh' | 'zh-Hant' | 'ja' | 'ko';

export interface WatchBannerItem {
  id: string;
  tag: Record<WatchBannerLocale, string>;
  body: Record<WatchBannerLocale, string>;
  ctaLabel: Record<WatchBannerLocale, string>;
  ctaHref: string;
}

export interface WatchBannerOverride {
  id: string;
  tag: Record<WatchBannerLocale, string>;
  body: Record<WatchBannerLocale, string>;
  ctaLabel: Record<WatchBannerLocale, string>;
  ctaHref: string;
  items?: WatchBannerItem[];
  rotateMs?: number;
  expiresAt: string | null;
  updatedAt: string;
}

export function getCorsOrigin(request?: Request): string {
  if (!request) return 'https://reset-antigravity.com';

  const origin = request.headers.get('Origin') || '';
  if (!origin) return 'https://reset-antigravity.com';

  // Allowed official domains and local development ports
  const isAllowed = 
    origin === 'https://reset-antigravity.com' ||
    origin === 'https://www.reset-antigravity.com' ||
    /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/.test(origin);

  return isAllowed ? origin : 'null';
}

export function jsonResponse(data: any, status = 200, headers: Record<string, string> = {}, request?: Request): Response {
  return rawJsonResponse(JSON.stringify(data), status, headers, request);
}

/** Same as jsonResponse but takes an already-serialised JSON body (used for edge-cached payloads). */
export function rawJsonResponse(body: string, status = 200, headers: Record<string, string> = {}, request?: Request): Response {
  const allowOrigin = getCorsOrigin(request);

  const corsHeaders: Record<string, string> = {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Telegram-Bot-Api-Secret-Token, X-Agy-Admin',
    'Vary': 'Origin'
  };

  if (allowOrigin !== 'null') {
    corsHeaders['Access-Control-Allow-Origin'] = allowOrigin;
  }

  return new Response(body, {
    status,
    headers: {
      ...corsHeaders,
      ...headers
    }
  });
}

export async function sha256Hex(str: string): Promise<string> {
  const enc = new TextEncoder().encode(str);
  const buf = await crypto.subtle.digest('SHA-256', enc);
  return Array.from(new Uint8Array(buf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

/**
 * Resolve IP hashing salt without silently degrading to a hardcoded public literal in production.
 */
export function resolveIpHashSalt(env: Env, scope: string): string {
  const secret = env.IP_HASH_SALT || env.ADMIN_TOKEN;
  if (secret) return `${scope}:${secret}`;
  if (env.ENVIRONMENT === 'production') {
    throw new Error(`Missing IP_HASH_SALT or ADMIN_TOKEN in production (${scope})`);
  }
  return `dev-${scope}-salt`;
}

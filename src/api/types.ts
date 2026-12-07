export interface Env {
  DB: D1Database;
  ASSETS?: { fetch: (request: Request) => Promise<Response> };
  APP_URL?: string;
  ENVIRONMENT?: string;
  ADMIN_TOKEN?: string;
  IP_HASH_SALT?: string;
  RESEND_API_KEY?: string;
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

export function jsonResponse(data: any, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      'Content-Type': 'application/json',
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-Telegram-Bot-Api-Secret-Token',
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

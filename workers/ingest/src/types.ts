export interface IngestEnv {
  DB: D1Database;
  AI?: any;
  APP_URL?: string;
  ENVIRONMENT?: string;
  ADMIN_TOKEN?: string;
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
  ADMIN_ALERT_EMAIL?: string;
  SOCIALDATA_API_KEY?: string;
  GEMINI_API_KEY?: string;
  RSS_FEED_URLS?: string;
  TG_BOT_TOKEN?: string;
  TG_ADMIN_CHAT_ID?: string;
  TG_CHANNEL_ID?: string;
  X_API_KEY?: string;
  X_API_SECRET?: string;
  X_ACCESS_TOKEN?: string;
  X_ACCESS_SECRET?: string;
  X_CLIENT_ID?: string;
  X_CLIENT_SECRET?: string;
  X_OAUTH2_ACCESS_TOKEN?: string;
  X_OAUTH2_REFRESH_TOKEN?: string;
}

export type ResetStatus = 'published' | 'pending' | 'rejected';
export type ResetEventKind = 'confirmed' | 'planned';
export type ResetConfidence = 'high' | 'low' | 'manual';
export type ResetSourceType = 'primary_tracker' | 'socialdata' | 'x_rss' | 'manual';

export interface RawCandidate {
  event_uid: string;
  reset_at: string; // ISO 8601 string
  source_type: ResetSourceType;
  source_url: string;
  source_author?: string;
  raw_text: string;
  hint_kind?: ResetEventKind;
}

export interface ClassifiedReset {
  event_uid: string;
  reset_at: string;
  status: ResetStatus;
  event_kind: ResetEventKind;
  confidence: ResetConfidence;
  scope: string;
  source_type: ResetSourceType;
  source_url: string;
  source_author?: string;
  summary_en: string;
  summary_zh: string;
}

export interface ResetRecord extends ClassifiedReset {
  id: number;
  notified_at?: string | null;
  created_at: string;
}

export interface SourceHealthStatus {
  socialdata: string; // 'ok' | '401' | 'err' | 'unconfigured' | ...
  rss: string;
  org: string;
  online: string;
  agyresets?: string;
}

export interface IngestHealthResponse {
  status: 'ok' | 'degraded' | 'error';
  service: string;
  sources: {
    socialdata: { configured: boolean; lastStatus: string; lastSuccessAt: string | null };
    rss: { configured: boolean; lastStatus: string; lastSuccessAt: string | null };
    org: { configured: boolean; lastStatus: string; lastSuccessAt: string | null };
    online: { configured: boolean; lastStatus: string; lastSuccessAt: string | null };
  };
  channels: {
    resendConfigured: boolean;
    telegramConfigured: boolean;
    xConfigured: boolean;
    adminAlertEmailConfigured: boolean;
    workersAiConfigured: boolean;
  };
  errorsLast24h: number;
}

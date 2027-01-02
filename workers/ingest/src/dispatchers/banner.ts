import type { IngestEnv, ResetRecord } from '../types.ts';
import { generateWatchBannerCopy } from '../summarizer.ts';

export const WATCH_BANNER_KV_KEY = 'watch_banner_override';
const SEVEN_DAYS_MS = 7 * 24 * 60 * 60 * 1000;

export interface BannerUpdateResult {
  ok: boolean;
  bannerId: string;
  via: 'admin_api' | 'd1_fallback' | 'error';
  cachePurged: boolean;
  aiSource: 'ai' | 'fallback';
  error?: string;
}

/**
 * Purge the main site's 120s edge cache so timers, countdowns, heatmaps, RSS, and badges
 * reflect the newly published reset within seconds.
 */
export async function purgeMainSiteEdgeCache(env: IngestEnv): Promise<boolean> {
  if (!env.ADMIN_TOKEN) return false;
  const appUrl = (env.APP_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), 5000);
  try {
    const resp = await fetch(`${appUrl}/api/admin/purge-cache`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${env.ADMIN_TOKEN}`,
        Accept: 'application/json'
      }
    });
    return resp.ok;
  } catch {
    return false;
  } finally {
    clearTimeout(timeoutId);
  }
}

function buildBannerId(reset: ResetRecord): string {
  const statusMatch = reset.source_url?.match(/status\/(\d{15,22})/);
  const suffix = statusMatch ? statusMatch[1].slice(-10) : String(reset.id);
  return `reset-live-${suffix}`;
}

/**
 * Hot-update the 5-locale top watch banner (single-slide replacement, 7-day expiry).
 * Primary path calls PUT /api/admin/watch-banner (writes D1 + purges edge cache atomically).
 * Falls back to writing D1 system_kv directly + best-effort cache purge if the HTTP call fails.
 */
export async function updateLiveWatchBanner(
  env: IngestEnv,
  reset: ResetRecord,
  rawText = ''
): Promise<BannerUpdateResult> {
  const bannerId = buildBannerId(reset);
  const { copy, source: aiSource } = await generateWatchBannerCopy(env, rawText, reset);

  const resetMs = Date.parse(reset.reset_at);
  const expiresAt = Number.isFinite(resetMs)
    ? new Date(resetMs + SEVEN_DAYS_MS).toISOString()
    : null;

  const ctaLabel = {
    en: 'View Official Post ↗',
    zh: '查看官宣原帖 ↗',
    'zh-Hant': '查看官宣原貼 ↗',
    ja: '公式投稿を見る ↗',
    ko: '공식 발표 보기 ↗'
  };

  const ctaHref = /^https?:\/\//i.test(reset.source_url || '')
    ? reset.source_url
    : 'https://reset-antigravity.com';

  const payload = {
    id: bannerId,
    tag: copy.tag,
    body: copy.body,
    ctaLabel,
    ctaHref,
    items: [
      {
        id: bannerId,
        tag: copy.tag,
        body: copy.body,
        ctaLabel,
        ctaHref
      }
    ],
    rotateMs: 6000,
    expiresAt,
    updatedAt: new Date().toISOString()
  };

  const appUrl = (env.APP_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');
  let apiError = '';

  if (env.ADMIN_TOKEN) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${appUrl}/api/admin/watch-banner`, {
        method: 'PUT',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${env.ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        return {
          ok: true,
          bannerId,
          via: 'admin_api',
          cachePurged: true,
          aiSource
        };
      }
      apiError = `HTTP ${resp.status}`;
    } catch (err: any) {
      apiError = err?.message || String(err);
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // Fallback: direct D1 system_kv write + best-effort edge cache purge
  try {
    await env.DB.prepare(
      `INSERT INTO system_kv (key, value, updated_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(key) DO UPDATE SET
         value = excluded.value,
         updated_at = datetime('now')`
    )
      .bind(WATCH_BANNER_KV_KEY, JSON.stringify(payload))
      .run();
    const cachePurged = await purgeMainSiteEdgeCache(env);
    return {
      ok: true,
      bannerId,
      via: 'd1_fallback',
      cachePurged,
      aiSource,
      error: apiError || undefined
    };
  } catch (err: any) {
    return {
      ok: false,
      bannerId,
      via: 'error',
      cachePurged: false,
      aiSource,
      error: err?.message || apiError || 'banner_write_failed'
    };
  }
}

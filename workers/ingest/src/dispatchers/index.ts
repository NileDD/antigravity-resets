import type { IngestEnv, ResetRecord } from '../types.ts';
import { dispatchEmailNotifications } from './resend.ts';
import { broadcastToTelegramChannel, sendPendingAlertToAdmin } from './telegram.ts';
import { postTweetToX, type XPostResult } from './x.ts';
import { updateLiveWatchBanner, purgeMainSiteEdgeCache, type BannerUpdateResult } from './banner.ts';
import { sendCloudBreakingOpsReport, type CloudTakeoverReason, type OpsReportResult } from './ops-report.ts';

export const CLOUD_DISPATCH_KEY_PREFIX = 'cloud_dispatch:';
export const CLOUD_DISPATCH_LATEST_KEY = 'cloud_dispatch_latest';
export const MAC_HEARTBEAT_KV_KEY = 'mac_heartbeat_at';
export const MAC_ONLINE_TTL_MS = 3 * 60 * 1000;
export const MAC_CLAIM_GRACE_MS = 5 * 60 * 1000;
export const MAC_COMPLETE_GRACE_MS = 10 * 60 * 1000;

export type CloudDispatchStatus =
  | 'awaiting_mac'
  | 'mac_claimed'
  | 'mac_completed'
  | 'cloud_taken_over';

export interface CloudDispatchReceipt {
  status: CloudDispatchStatus;
  handledBy: 'mac' | 'cloud' | 'pending';
  takeoverReason?: CloudTakeoverReason | null;
  macHeartbeatAt?: string | null;
  claimDeadlineAt?: string | null;
  completeDeadlineAt?: string | null;
  macCatchupDone: boolean;
  macCatchupStartedAt?: string | null;
  eventUid: string;
  resetId: number;
  resetAt: string;
  eventKind: 'confirmed' | 'planned';
  scope: string;
  sourceType?: ResetRecord['source_type'];
  sourceUrl: string;
  sourceAuthor: string | null;
  summaryEn: string;
  summaryZh: string;
  rawText?: string;
  dispatchedAt: string;
  emailCount: number;
  emailFailed?: number;
  emailBrevoSent?: number;
  emailResendSent?: number;
  emailProviders?: Array<'brevo' | 'resend'>;
  emailError?: string | null;
  telegramSent?: boolean;
  bannerUpdated: boolean;
  bannerId: string | null;
  cachePurged: boolean;
  xPosted: boolean;
  xTweetId: string | null;
  xUrl: string | null;
  xError: string | null;
  opsEmailSent: boolean;
}

export interface MacOnlineStatus {
  online: boolean;
  lastHeartbeatAt: string | null;
  ageMs: number | null;
}

async function readKvValue(db: D1Database, key: string): Promise<string | null> {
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

async function saveCloudDispatchReceipt(db: D1Database, receipt: CloudDispatchReceipt): Promise<void> {
  const serialized = JSON.stringify(receipt);
  const keys = [`${CLOUD_DISPATCH_KEY_PREFIX}${receipt.eventUid}`, CLOUD_DISPATCH_LATEST_KEY];
  for (const key of keys) {
    try {
      await db
        .prepare(
          `INSERT INTO system_kv (key, value, updated_at) VALUES (?, ?, datetime('now'))
           ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = datetime('now')`
        )
        .bind(key, serialized)
        .run();
    } catch {
      // Non-fatal in minimal mock DBs
    }
  }
}

/**
 * Determine whether the local Mac heartbeat is fresh (within MAC_ONLINE_TTL_MS = 3 minutes).
 */
export async function isMacOnline(
  db: D1Database,
  nowMs = Date.now(),
  ttlMs = MAC_ONLINE_TTL_MS
): Promise<MacOnlineStatus> {
  const raw = await readKvValue(db, MAC_HEARTBEAT_KV_KEY);
  if (!raw) {
    return { online: false, lastHeartbeatAt: null, ageMs: null };
  }
  const ts = Date.parse(raw);
  if (!Number.isFinite(ts)) {
    return { online: false, lastHeartbeatAt: raw, ageMs: null };
  }
  const ageMs = nowMs - ts;
  const online = ageMs >= -60_000 && ageMs <= ttlMs;
  return { online, lastHeartbeatAt: raw, ageMs };
}

async function executeCloudTakeover(
  env: IngestEnv,
  reset: ResetRecord,
  rawText: string,
  meta: {
    emailCount: number;
    emailFailed?: number;
    emailBrevoSent?: number;
    emailResendSent?: number;
    emailProviders?: Array<'brevo' | 'resend'>;
    emailError?: string | null;
    telegram: boolean;
    takeoverReason: CloudTakeoverReason;
    macHeartbeatAt?: string | null;
    priorReceipt?: Partial<CloudDispatchReceipt>;
  }
): Promise<{
  banner: BannerUpdateResult | null;
  cachePurged: boolean;
  xResult: XPostResult;
  opsReport: OpsReportResult;
  receipt: CloudDispatchReceipt;
}> {
  const isConfirmed = reset.event_kind === 'confirmed';

  const [bannerOrPurgeRes, xRes] = await Promise.allSettled([
    isConfirmed
      ? updateLiveWatchBanner(env, reset, rawText)
      : purgeMainSiteEdgeCache(env).then((purged) => ({ purged })),
    postTweetToX(env, reset)
  ]);

  const xResult: XPostResult =
    xRes.status === 'fulfilled'
      ? xRes.value
      : { ok: false, error: xRes.reason?.message || String(xRes.reason) };

  let banner: BannerUpdateResult | null = null;
  let cachePurged = Boolean(meta.priorReceipt?.cachePurged);
  if (isConfirmed) {
    if (bannerOrPurgeRes.status === 'fulfilled' && bannerOrPurgeRes.value && 'bannerId' in bannerOrPurgeRes.value) {
      banner = bannerOrPurgeRes.value;
      cachePurged = banner.cachePurged || cachePurged;
    } else {
      cachePurged = (await purgeMainSiteEdgeCache(env)) || cachePurged;
    }
  } else {
    cachePurged =
      (bannerOrPurgeRes.status === 'fulfilled' &&
        bannerOrPurgeRes.value &&
        'purged' in bannerOrPurgeRes.value
        ? Boolean(bannerOrPurgeRes.value.purged)
        : false) || cachePurged;
  }

  const opsReport = await sendCloudBreakingOpsReport(env, reset, {
    emailCount: meta.emailCount,
    emailFailed: meta.emailFailed,
    emailBrevoSent: meta.emailBrevoSent,
    emailResendSent: meta.emailResendSent,
    emailProviders: meta.emailProviders,
    emailError: meta.emailError,
    telegram: meta.telegram,
    banner,
    cachePurged,
    xResult,
    takeoverReason: meta.takeoverReason
  }).catch((err: any): OpsReportResult => ({
    ok: false,
    via: 'error',
    error: err?.message || String(err)
  }));

  const receipt: CloudDispatchReceipt = {
    status: 'cloud_taken_over',
    handledBy: 'cloud',
    takeoverReason: meta.takeoverReason,
    macHeartbeatAt: meta.macHeartbeatAt ?? meta.priorReceipt?.macHeartbeatAt ?? null,
    claimDeadlineAt: meta.priorReceipt?.claimDeadlineAt ?? null,
    completeDeadlineAt: meta.priorReceipt?.completeDeadlineAt ?? null,
    macCatchupDone: false,
    macCatchupStartedAt: null,
    eventUid: reset.event_uid,
    resetId: reset.id,
    resetAt: reset.reset_at,
    eventKind: reset.event_kind,
    scope: reset.scope,
    sourceType: reset.source_type,
    sourceUrl: reset.source_url,
    sourceAuthor: reset.source_author || null,
    summaryEn: reset.summary_en,
    summaryZh: reset.summary_zh,
    rawText: (rawText || meta.priorReceipt?.rawText || '').slice(0, 800),
    dispatchedAt: new Date().toISOString(),
    emailCount: meta.emailCount,
    emailFailed: meta.emailFailed,
    emailBrevoSent: meta.emailBrevoSent,
    emailResendSent: meta.emailResendSent,
    emailProviders: meta.emailProviders,
    emailError: meta.emailError ?? null,
    telegramSent: meta.telegram,
    bannerUpdated: Boolean(banner?.ok),
    bannerId: banner?.ok ? banner.bannerId : null,
    cachePurged,
    xPosted: xResult.ok,
    xTweetId: xResult.tweetId || null,
    xUrl: xResult.xUrl || null,
    xError: xResult.ok ? null : xResult.error || null,
    opsEmailSent: opsReport.ok
  };

  await saveCloudDispatchReceipt(env.DB, receipt);
  return { banner, cachePurged, xResult, opsReport, receipt };
}

/**
 * Mac-online-first dispatcher with immediate subscriber emails & edge cache purge:
 * - Always broadcasts subscriber emails + Telegram + stamps notified_at immediately.
 * - If Mac is ONLINE (heartbeat <= 3m): purges cache & defers banner/X/ops-email to Mac
 *   with status = "awaiting_mac" and a 5-minute claim deadline.
 * - If Mac is OFFLINE: immediately takes over in Cloud with 5-locale banner + 0-URL X post + war-room email.
 */
export async function dispatchPublishedReset(
  env: IngestEnv,
  reset: ResetRecord,
  rawText = '',
  nowMs = Date.now()
): Promise<{
  emailCount: number;
  telegram: boolean;
  x: boolean;
  deferredToMac: boolean;
  banner: BannerUpdateResult | null;
  cachePurged: boolean;
  xResult: XPostResult;
  opsReport: OpsReportResult;
  receipt: CloudDispatchReceipt;
}> {
  // 1. Always dispatch time-critical subscriber emails, Telegram, and check Mac online status in parallel
  const [emailRes, tgRes, macRes] = await Promise.allSettled([
    dispatchEmailNotifications(env, reset),
    broadcastToTelegramChannel(env, reset),
    isMacOnline(env.DB, nowMs)
  ]);

  const emailPayload = emailRes.status === 'fulfilled' ? emailRes.value : null;
  const emailCount = emailPayload ? emailPayload.count : 0;
  const emailFailed = emailPayload ? emailPayload.failed : undefined;
  const emailBrevoSent = emailPayload ? emailPayload.brevoSent : undefined;
  const emailResendSent = emailPayload ? emailPayload.resendSent : undefined;
  const emailProviders = emailPayload ? emailPayload.providersUsed : undefined;
  const emailError = emailPayload?.error ?? (emailRes.status === 'rejected' ? String(emailRes.reason) : null);
  const telegramOk = tgRes.status === 'fulfilled' ? tgRes.value : false;
  const macStatus: MacOnlineStatus =
    macRes.status === 'fulfilled'
      ? macRes.value
      : { online: false, lastHeartbeatAt: null, ageMs: null };

  // 2. Always stamp notified_at in database
  await env.DB.prepare(
    'UPDATE resets SET notified_at = datetime("now") WHERE id = ?'
  )
    .bind(reset.id)
    .run();

  // 3. Mac ONLINE -> purge cache right away and defer flagship image X post + banner + war-room email to Mac
  if (macStatus.online) {
    const cachePurged = await purgeMainSiteEdgeCache(env);
    const receipt: CloudDispatchReceipt = {
      status: 'awaiting_mac',
      handledBy: 'pending',
      takeoverReason: null,
      macHeartbeatAt: macStatus.lastHeartbeatAt,
      claimDeadlineAt: new Date(nowMs + MAC_CLAIM_GRACE_MS).toISOString(),
      completeDeadlineAt: null,
      macCatchupDone: false,
      macCatchupStartedAt: null,
      eventUid: reset.event_uid,
      resetId: reset.id,
      resetAt: reset.reset_at,
      eventKind: reset.event_kind,
      scope: reset.scope,
      sourceType: reset.source_type,
      sourceUrl: reset.source_url,
      sourceAuthor: reset.source_author || null,
      summaryEn: reset.summary_en,
      summaryZh: reset.summary_zh,
      rawText: rawText.slice(0, 800),
      dispatchedAt: new Date(nowMs).toISOString(),
      emailCount,
      emailFailed,
      emailBrevoSent,
      emailResendSent,
      emailProviders,
      emailError,
      telegramSent: telegramOk,
      bannerUpdated: false,
      bannerId: null,
      cachePurged,
      xPosted: false,
      xTweetId: null,
      xUrl: null,
      xError: null,
      opsEmailSent: false
    };
    await saveCloudDispatchReceipt(env.DB, receipt);

    return {
      emailCount,
      telegram: telegramOk,
      x: false,
      deferredToMac: true,
      banner: null,
      cachePurged,
      xResult: { ok: false, skipped: true, error: 'deferred_to_online_mac' },
      opsReport: { ok: false, via: 'skipped', error: 'deferred_to_online_mac' },
      receipt
    };
  }

  // 4. Mac OFFLINE -> Cloud immediately takes over the full 3-minute closed loop
  const takeover = await executeCloudTakeover(env, reset, rawText, {
    emailCount,
    emailFailed,
    emailBrevoSent,
    emailResendSent,
    emailProviders,
    emailError,
    telegram: telegramOk,
    takeoverReason: 'mac_offline',
    macHeartbeatAt: macStatus.lastHeartbeatAt
  });

  return {
    emailCount,
    telegram: telegramOk,
    x: takeover.xResult.ok,
    deferredToMac: false,
    banner: takeover.banner,
    cachePurged: takeover.cachePurged,
    xResult: takeover.xResult,
    opsReport: takeover.opsReport,
    receipt: takeover.receipt
  };
}

/**
 * Safety-net takeover executed on every 2-minute cron cycle:
 * If Mac was online when the event arrived but went to sleep/crashed before claiming (5m)
 * or completing (10m), Cloud automatically takes over so no breaking reset is ever dropped.
 */
export async function checkPendingCloudTakeover(
  env: IngestEnv,
  nowMs = Date.now()
): Promise<{ takenOver: boolean; reason?: CloudTakeoverReason; eventUid?: string }> {
  const rawLatest = await readKvValue(env.DB, CLOUD_DISPATCH_LATEST_KEY);
  if (!rawLatest) {
    return { takenOver: false };
  }

  let receipt: CloudDispatchReceipt;
  try {
    receipt = JSON.parse(rawLatest) as CloudDispatchReceipt;
  } catch {
    return { takenOver: false };
  }

  let reason: CloudTakeoverReason | null = null;
  if (receipt.status === 'awaiting_mac') {
    const claimDeadline = receipt.claimDeadlineAt ? Date.parse(receipt.claimDeadlineAt) : NaN;
    if (Number.isFinite(claimDeadline) && nowMs > claimDeadline) {
      reason = 'mac_claim_timeout';
    }
  } else if (receipt.status === 'mac_claimed') {
    const completeDeadline = receipt.completeDeadlineAt ? Date.parse(receipt.completeDeadlineAt) : NaN;
    if (Number.isFinite(completeDeadline) && nowMs > completeDeadline) {
      reason = 'mac_complete_timeout';
    }
  }

  if (!reason) {
    return { takenOver: false };
  }

  // Re-fetch authoritative reset row from D1 if available
  let resetRow: ResetRecord | null = null;
  try {
    resetRow = await env.DB.prepare('SELECT * FROM resets WHERE id = ? LIMIT 1')
      .bind(receipt.resetId)
      .first<ResetRecord>();
  } catch {
    resetRow = null;
  }

  const reset: ResetRecord = resetRow || {
    id: receipt.resetId,
    event_uid: receipt.eventUid,
    reset_at: receipt.resetAt,
    status: 'published',
    event_kind: receipt.eventKind === 'planned' ? 'planned' : 'confirmed',
    confidence: 'high',
    scope: receipt.scope || 'global',
    source_type: receipt.sourceType || 'x_rss',
    source_url: receipt.sourceUrl,
    source_author: receipt.sourceAuthor || undefined,
    summary_en: receipt.summaryEn || 'Google Antigravity global quota reset confirmed.',
    summary_zh: receipt.summaryZh || 'Google Antigravity 全球配额已重置。',
    created_at: receipt.dispatchedAt
  };

  await executeCloudTakeover(env, reset, receipt.rawText || '', {
    emailCount: Number(receipt.emailCount || 0),
    emailFailed: receipt.emailFailed,
    emailBrevoSent: receipt.emailBrevoSent,
    emailResendSent: receipt.emailResendSent,
    emailProviders: receipt.emailProviders,
    emailError: receipt.emailError ?? null,
    telegram: Boolean(receipt.telegramSent),
    takeoverReason: reason,
    macHeartbeatAt: receipt.macHeartbeatAt,
    priorReceipt: receipt
  });

  return { takenOver: true, reason, eventUid: receipt.eventUid };
}

export async function dispatchPendingAlert(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  return sendPendingAlertToAdmin(env, reset);
}

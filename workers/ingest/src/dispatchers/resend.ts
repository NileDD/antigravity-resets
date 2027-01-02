import type { IngestEnv, ResetRecord } from '../types.ts';

interface SubscriberRow {
  email: string;
  locale: string;
  unsub_token_hash: string;
}

export interface EmailDispatchResult {
  success: boolean;
  count: number;
  totalActive: number;
  failed: number;
  brevoSent: number;
  resendSent: number;
  providersUsed: Array<'brevo' | 'resend'>;
  error?: string;
}

async function recordResetEmailLog(
  db: D1Database,
  reset: ResetRecord,
  payload: {
    totalActive: number;
    sent: number;
    failed: number;
    brevoSent: number;
    resendSent: number;
    providersUsed: Array<'brevo' | 'resend'>;
    error?: string;
  }
): Promise<void> {
  const logStatus =
    payload.failed === 0 ? 'ok' : payload.sent > 0 ? 'partial' : 'error';
  try {
    await db
      .prepare('INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)')
      .bind(
        'reset_email',
        logStatus,
        JSON.stringify({
          trigger: 'ingest_auto',
          resetId: reset.id,
          eventUid: reset.event_uid,
          totalActive: payload.totalActive,
          sent: payload.sent,
          failed: payload.failed,
          brevoSent: payload.brevoSent,
          resendSent: payload.resendSent,
          providersUsed: payload.providersUsed,
          error: payload.error || undefined
        })
      )
      .run();
  } catch {
    // Non-fatal in minimal mock DBs without ingest_logs
  }
}

export async function dispatchEmailNotifications(
  env: IngestEnv,
  reset: ResetRecord
): Promise<EmailDispatchResult> {
  if (!env.BREVO_API_KEY && !env.RESEND_API_KEY) {
    return {
      success: true,
      count: 0,
      totalActive: 0,
      failed: 0,
      brevoSent: 0,
      resendSent: 0,
      providersUsed: [],
      error: 'BREVO_API_KEY and RESEND_API_KEY missing - skipping email dispatch'
    };
  }

  const appUrl = env.APP_URL || 'https://reset-antigravity.com';

  // Fetch active subscribers
  const { results } = await env.DB.prepare(
    'SELECT email, locale, unsub_token_hash FROM subscribers WHERE status = "active"'
  ).all<SubscriberRow>();

  if (!results || results.length === 0) {
    return {
      success: true,
      count: 0,
      totalActive: 0,
      failed: 0,
      brevoSent: 0,
      resendSent: 0,
      providersUsed: []
    };
  }

  const isPlanned = reset.event_kind === 'planned';
  const utcStr = new Date(reset.reset_at).toUTCString();
  const accentColor = isPlanned ? '#F59E0B' : '#00F5D4';

  const makeTemplate = (isZh: boolean) => {
    const subject = isPlanned
      ? (isZh
          ? `📢 【官方预告】[Antigravity] 即将进行配额重置 (${utcStr})`
          : `📢 [PLANNED] [Antigravity] Upcoming Quota Reset Notice (${utcStr})`)
      : (isZh
          ? `⚡ [Antigravity] 全球额度已重置 (${utcStr})`
          : `⚡ [Antigravity] Global Quota Reset Confirmed (${utcStr})`);

    const heading = isZh
      ? (isPlanned ? '📢 【官方预告】Antigravity 即将重置配额' : '⚡ Antigravity 额度已完成全球重置')
      : (isPlanned ? '📢 [PLANNED] Antigravity Upcoming Quota Reset Notice' : '⚡ Antigravity Global Quota Reset Confirmed');

    const htmlTpl = isZh
      ? `
        <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
          <h2 style="color: ${accentColor}; margin-top: 0;">${heading}</h2>
          <p style="font-size: 16px; line-height: 1.6;">${reset.summary_zh}</p>
          <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 4px 0; color: #94A3B8;">重置时间 (UTC): <strong style="color: #F8FAFC;">${reset.reset_at}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">范围: <strong style="color: #F8FAFC;">${reset.scope}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">证据源: <a href="${reset.source_url}" style="color: #38BDF8;" target="_blank">${reset.source_author || reset.source_type}</a></p>
          </div>
          <p><a href="{{params.DASH_URL}}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">查看实时遥测大盘</a></p>
          <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748B;">若您不想再收到此类通知，可随时 <a href="{{params.UNSUB_URL}}" style="color: #64748B;">点击一键退订</a>。</p>
        </div>
      `
      : `
        <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
          <h2 style="color: ${accentColor}; margin-top: 0;">${heading}</h2>
          <p style="font-size: 16px; line-height: 1.6;">${reset.summary_en}</p>
          <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 4px 0; color: #94A3B8;">Reset Time (UTC): <strong style="color: #F8FAFC;">${reset.reset_at}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">Scope: <strong style="color: #F8FAFC;">${reset.scope}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">Evidence Source: <a href="${reset.source_url}" style="color: #38BDF8;" target="_blank">${reset.source_author || reset.source_type}</a></p>
          </div>
          <p><a href="{{params.DASH_URL}}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">Open Telemetry Dashboard</a></p>
          <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748B;">No longer wish to receive these alerts? <a href="{{params.UNSUB_URL}}" style="color: #64748B;">Unsubscribe here</a>.</p>
        </div>
      `;

    return { subject, htmlTpl };
  };

  const zhTpl = makeTemplate(true);
  const enTpl = makeTemplate(false);

  const enriched = results.map((sub) => {
    const isZh = sub.locale === 'zh' || sub.locale === 'zh-Hant' || sub.locale === 'zh-hant';
    const tpl = isZh ? zhTpl : enTpl;
    const dashUrl = `${appUrl}${isZh ? '/zh/' : '/'}?sid=${encodeURIComponent(sub.unsub_token_hash.slice(0, 16))}`;
    const unsubUrl = `${appUrl}/api/unsubscribe?token=${encodeURIComponent(sub.unsub_token_hash)}`;
    return {
      email: sub.email,
      isZh,
      dashUrl,
      unsubUrl,
      resendPayload: {
        from: 'Antigravity Resets <alerts@reset-antigravity.com>',
        to: [sub.email],
        subject: tpl.subject,
        html: tpl.htmlTpl
          .replace(/\{\{params\.DASH_URL\}\}/g, dashUrl)
          .replace(/\{\{params\.UNSUB_URL\}\}/g, unsubUrl)
      }
    };
  });

  let sentCount = 0;
  let failedCount = 0;
  let brevoSent = 0;
  let resendSent = 0;
  let lastError = '';
  const providersSet = new Set<'brevo' | 'resend'>();
  const resendQueue: typeof enriched = [];
  const BATCH_SIZE = 50;

  // 1. Primary path: Brevo messageVersions (300 free emails/day)
  if (env.BREVO_API_KEY) {
    const sender = {
      name: (env.BREVO_SENDER_NAME || 'Antigravity Resets').trim(),
      email: (env.BREVO_SENDER_EMAIL || 'alerts@reset-antigravity.com').trim()
    };
    const groups: Array<{ tpl: { subject: string; htmlTpl: string }; items: typeof enriched }> = [
      { tpl: zhTpl, items: enriched.filter((r) => r.isZh) },
      { tpl: enTpl, items: enriched.filter((r) => !r.isZh) }
    ];
    let brevoExhausted = false;

    for (const grp of groups) {
      for (let i = 0; i < grp.items.length; i += BATCH_SIZE) {
        const chunk = grp.items.slice(i, i + BATCH_SIZE);
        if (brevoExhausted) {
          if (env.RESEND_API_KEY) resendQueue.push(...chunk);
          else failedCount += chunk.length;
          continue;
        }
        try {
          const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
            method: 'POST',
            headers: {
              'api-key': env.BREVO_API_KEY,
              accept: 'application/json',
              'Content-Type': 'application/json'
            },
            body: JSON.stringify({
              sender,
              subject: grp.tpl.subject,
              htmlContent: grp.tpl.htmlTpl,
              messageVersions: chunk.map((r) => ({
                to: [{ email: r.email }],
                params: { DASH_URL: r.dashUrl, UNSUB_URL: r.unsubUrl }
              }))
            })
          });
          if (resp.ok) {
            sentCount += chunk.length;
            brevoSent += chunk.length;
            providersSet.add('brevo');
          } else {
            const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
            lastError = `Brevo (${resp.status}): ${bodyText}`;
            if (resp.status === 429 || resp.status === 402) brevoExhausted = true;
            if (env.RESEND_API_KEY) resendQueue.push(...chunk);
            else failedCount += chunk.length;
          }
        } catch (err: any) {
          lastError = `Brevo: ${err?.message || String(err)}`;
          if (env.RESEND_API_KEY) resendQueue.push(...chunk);
          else failedCount += chunk.length;
        }
      }
    }
  } else if (env.RESEND_API_KEY) {
    resendQueue.push(...enriched);
  }

  // 2. Failover path: Resend Batch API (100 free emails/day)
  if (resendQueue.length > 0 && env.RESEND_API_KEY) {
    for (let i = 0; i < resendQueue.length; i += BATCH_SIZE) {
      const chunk = resendQueue.slice(i, i + BATCH_SIZE);
      try {
        const resp = await fetch('https://api.resend.com/emails/batch', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${env.RESEND_API_KEY}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(chunk.map((c) => c.resendPayload))
        });

        if (resp.ok) {
          sentCount += chunk.length;
          resendSent += chunk.length;
          providersSet.add('resend');
        } else {
          failedCount += chunk.length;
          const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
          const errStr = `Resend (${resp.status}): ${bodyText}`;
          lastError = lastError ? `${lastError} | ${errStr}` : errStr;
        }
      } catch (err: any) {
        failedCount += chunk.length;
        const errStr = `Resend: ${err?.message || String(err)}`;
        lastError = lastError ? `${lastError} | ${errStr}` : errStr;
      }
    }
  }

  const providersUsed = Array.from(providersSet);

  await recordResetEmailLog(env.DB, reset, {
    totalActive: results.length,
    sent: sentCount,
    failed: failedCount,
    brevoSent,
    resendSent,
    providersUsed,
    error: lastError || undefined
  });

  return {
    success: sentCount > 0 || results.length === 0,
    count: sentCount,
    totalActive: results.length,
    failed: failedCount,
    brevoSent,
    resendSent,
    providersUsed,
    error: lastError || undefined
  };
}

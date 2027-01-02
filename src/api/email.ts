import type { Env, ResetItem } from './types.ts';

export interface EmailProviderEnv {
  RESEND_API_KEY?: string;
  BREVO_API_KEY?: string;
  BREVO_SENDER_EMAIL?: string;
  BREVO_SENDER_NAME?: string;
}

export interface SingleEmailPayload {
  from: string;
  to: string;
  subject: string;
  html: string;
}

export interface SingleEmailResult {
  ok: boolean;
  status: number;
  provider?: 'resend' | 'brevo';
  fallbackFrom?: 'resend';
  id?: string | null;
  upstreamStatus?: number;
  detail?: string;
}

export interface SubscriberRecipient {
  email: string;
  locale: string;
  unsub_token_hash: string;
}

export interface BatchResetEmailResult {
  sent: number;
  failed: number;
  brevoSent: number;
  resendSent: number;
  providersUsed: Array<'brevo' | 'resend'>;
  lastErrorDetail: string;
}

export function hasEmailProvider(env: EmailProviderEnv): boolean {
  return Boolean(env.RESEND_API_KEY || env.BREVO_API_KEY);
}

export function escapeEmailHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function parseSender(from: string, env: EmailProviderEnv): { name: string; email: string } {
  const m = from.match(/^\s*([^<]+?)\s*<([^>]+)>\s*$/);
  const parsedName = m ? m[1].trim() : 'Antigravity Resets';
  const parsedEmail = m ? m[2].trim() : from.trim() || 'alerts@reset-antigravity.com';
  return {
    name: (env.BREVO_SENDER_NAME || parsedName).trim(),
    email: (env.BREVO_SENDER_EMAIL || parsedEmail).trim()
  };
}

/**
 * Send a single transactional email via Resend (primary) with automatic failover to Brevo
 * (300 free emails/day) when Resend returns non-2xx (e.g. 429 daily quota exceeded) or errors.
 */
export async function sendTransactionalEmail(
  env: EmailProviderEnv,
  msg: SingleEmailPayload
): Promise<SingleEmailResult> {
  if (!hasEmailProvider(env)) {
    return {
      ok: false,
      status: 503,
      detail: 'Neither RESEND_API_KEY nor BREVO_API_KEY is configured.'
    };
  }

  let resendFailure: { upstreamStatus?: number; detail: string } | null = null;

  if (env.RESEND_API_KEY) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: msg.from,
          to: [msg.to],
          subject: msg.subject,
          html: msg.html
        })
      });

      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { id?: string };
        return { ok: true, status: 200, provider: 'resend', id: data?.id || null };
      }

      const errText = (await resp.text().catch(() => '')).slice(0, 300);
      resendFailure = { upstreamStatus: resp.status, detail: errText || `HTTP ${resp.status}` };
    } catch (err: any) {
      resendFailure = { detail: err?.message || String(err) };
    }
  }

  if (env.BREVO_API_KEY) {
    try {
      const sender = parseSender(msg.from, env);
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY,
          accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender,
          to: [{ email: msg.to }],
          subject: msg.subject,
          htmlContent: msg.html
        })
      });

      if (resp.ok) {
        const data = (await resp.json().catch(() => ({}))) as { messageId?: string };
        return {
          ok: true,
          status: 200,
          provider: 'brevo',
          fallbackFrom: resendFailure ? 'resend' : undefined,
          id: data?.messageId || null
        };
      }

      const brevoErr = (await resp.text().catch(() => '')).slice(0, 300);
      return {
        ok: false,
        status: 502,
        upstreamStatus: resp.status,
        detail: resendFailure
          ? `Resend (${resendFailure.upstreamStatus || 'net'}): ${resendFailure.detail} | Brevo (${resp.status}): ${brevoErr}`
          : brevoErr || `HTTP ${resp.status}`
      };
    } catch (err: any) {
      const brevoDetail = err?.message || String(err);
      return {
        ok: false,
        status: 502,
        detail: resendFailure
          ? `Resend (${resendFailure.upstreamStatus || 'net'}): ${resendFailure.detail} | Brevo: ${brevoDetail}`
          : brevoDetail
      };
    }
  }

  return {
    ok: false,
    status: 502,
    upstreamStatus: resendFailure?.upstreamStatus,
    detail: resendFailure?.detail || 'Email dispatch failed'
  };
}

function isZhSubscriber(locale: string): boolean {
  return locale === 'zh' || locale === 'zh-Hant' || locale === 'zh-hant';
}

function buildResetTemplate(
  reset: Pick<ResetItem, 'reset_at' | 'scope' | 'source_url' | 'source_author' | 'source_type' | 'summary_en' | 'summary_zh' | 'event_kind'>,
  isZh: boolean,
  appUrl: string
): { subject: string; templateHtml: string } {
  const isPlanned = reset.event_kind === 'planned';
  const utcStr = new Date(reset.reset_at).toUTCString();
  const accentColor = isPlanned ? '#F59E0B' : '#00F5D4';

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

  const summary = escapeEmailHtml(isZh ? (reset.summary_zh || reset.summary_en) : (reset.summary_en || reset.summary_zh));
  const sourceLabel = escapeEmailHtml(reset.source_author || reset.source_type);
  const sourceUrl = escapeEmailHtml(reset.source_url || appUrl);

  const templateHtml = isZh
    ? `
      <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: ${accentColor}; margin-top: 0;">${heading}</h2>
        <p style="font-size: 16px; line-height: 1.6;">${summary}</p>
        <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
          <p style="margin: 4px 0; color: #94A3B8;">重置时间 (UTC): <strong style="color: #F8FAFC;">${escapeEmailHtml(reset.reset_at)}</strong></p>
          <p style="margin: 4px 0; color: #94A3B8;">范围: <strong style="color: #F8FAFC;">${escapeEmailHtml(reset.scope)}</strong></p>
          <p style="margin: 4px 0; color: #94A3B8;">证据源: <a href="${sourceUrl}" style="color: #38BDF8;" target="_blank">${sourceLabel}</a></p>
        </div>
        <p><a href="{{params.DASH_URL}}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">查看实时遥测大盘</a></p>
        <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 12px 14px; margin-top: 20px;">
          <p style="margin: 0; font-size: 13px; line-height: 1.6; color: #94A3B8;">☕ 本站无广告、由个人自费维护全球监控节点与邮件提醒。如果这条通知帮到了你，欢迎 <a href="{{params.SUPPORT_URL}}" style="color: #F59E0B; font-weight: 600; text-decoration: none;">请 D 喝杯咖啡 →</a></p>
        </div>
        <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
        <p style="font-size: 12px; color: #64748B;">若您不想再收到此类通知，可随时 <a href="{{params.UNSUB_URL}}" style="color: #64748B;">点击一键退订</a>。</p>
      </div>
    `
    : `
      <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 600px; margin: 0 auto;">
        <h2 style="color: ${accentColor}; margin-top: 0;">${heading}</h2>
        <p style="font-size: 16px; line-height: 1.6;">${summary}</p>
        <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
          <p style="margin: 4px 0; color: #94A3B8;">Reset Time (UTC): <strong style="color: #F8FAFC;">${escapeEmailHtml(reset.reset_at)}</strong></p>
          <p style="margin: 4px 0; color: #94A3B8;">Scope: <strong style="color: #F8FAFC;">${escapeEmailHtml(reset.scope)}</strong></p>
          <p style="margin: 4px 0; color: #94A3B8;">Evidence Source: <a href="${sourceUrl}" style="color: #38BDF8;" target="_blank">${sourceLabel}</a></p>
        </div>
        <p><a href="{{params.DASH_URL}}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">Open Telemetry Dashboard</a></p>
        <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 12px 14px; margin-top: 20px;">
          <p style="margin: 0; font-size: 13px; line-height: 1.6; color: #94A3B8;">☕ Zero pop-up ads — independently funded telemetry &amp; alert delivery. Found this ping helpful? <a href="{{params.SUPPORT_URL}}" style="color: #F59E0B; font-weight: 600; text-decoration: none;">Buy D a coffee →</a></p>
        </div>
        <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
        <p style="font-size: 12px; color: #64748B;">No longer wish to receive these alerts? <a href="{{params.UNSUB_URL}}" style="color: #64748B;">Unsubscribe here</a>.</p>
      </div>
    `;

  return { subject, templateHtml };
}

async function sendBrevoResetGroup<
  T extends { email: string; dashUrl: string; supportUrl: string; unsubUrl: string }
>(
  env: EmailProviderEnv,
  sender: { name: string; email: string },
  subject: string,
  templateHtml: string,
  recipients: T[]
): Promise<{
  sent: number;
  failedChunks: T[];
  error?: string;
}> {
  let sent = 0;
  let lastError: string | undefined;
  let brevoExhausted = false;
  const failedChunks: T[] = [];
  const BATCH_SIZE = 50;

  for (let i = 0; i < recipients.length; i += BATCH_SIZE) {
    const chunk = recipients.slice(i, i + BATCH_SIZE);
    if (brevoExhausted) {
      failedChunks.push(...chunk);
      continue;
    }
    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY!,
          accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender,
          subject,
          htmlContent: templateHtml,
          messageVersions: chunk.map((r) => ({
            to: [{ email: r.email }],
            params: {
              DASH_URL: r.dashUrl,
              SUPPORT_URL: r.supportUrl,
              UNSUB_URL: r.unsubUrl
            }
          }))
        })
      });

      if (resp.ok) {
        sent += chunk.length;
      } else {
        const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
        lastError = `Brevo (${resp.status}): ${bodyText}`;
        if (resp.status === 429 || resp.status === 402) {
          brevoExhausted = true;
        }
        failedChunks.push(...chunk);
      }
    } catch (err: any) {
      lastError = `Brevo: ${err?.message || String(err)}`;
      failedChunks.push(...chunk);
    }
  }

  return { sent, failedChunks, error: lastError };
}

/**
 * Broadcast reset alerts to subscribers in chunks of 50 via Brevo `messageVersions` (primary,
 * 300 free emails/day), automatically failing over failed or quota-limited chunks to Resend
 * Batch API (100 free emails/day) when RESEND_API_KEY is configured.
 */
export async function sendBatchResetEmails(
  env: EmailProviderEnv,
  reset: Pick<ResetItem, 'reset_at' | 'scope' | 'source_url' | 'source_author' | 'source_type' | 'summary_en' | 'summary_zh' | 'event_kind'>,
  subscribers: SubscriberRecipient[],
  appUrl: string
): Promise<BatchResetEmailResult> {
  const from = 'Antigravity Resets <alerts@reset-antigravity.com>';
  const zhTpl = buildResetTemplate(reset, true, appUrl);
  const enTpl = buildResetTemplate(reset, false, appUrl);

  const enriched = subscribers.map((sub) => {
    const isZh = isZhSubscriber(sub.locale);
    const tpl = isZh ? zhTpl : enTpl;
    const dashUrl = `${appUrl}${isZh ? '/zh/' : '/'}?sid=${encodeURIComponent(sub.unsub_token_hash.slice(0, 16))}`;
    const supportUrl = `${appUrl}${isZh ? '/zh/' : '/'}?support=1#support`;
    const unsubUrl = `${appUrl}/api/unsubscribe?token=${encodeURIComponent(sub.unsub_token_hash)}`;
    return {
      email: sub.email,
      isZh,
      dashUrl,
      supportUrl,
      unsubUrl,
      resendPayload: {
        from,
        to: [sub.email],
        subject: tpl.subject,
        html: tpl.templateHtml
          .replace(/\{\{params\.DASH_URL\}\}/g, dashUrl)
          .replace(/\{\{params\.SUPPORT_URL\}\}/g, supportUrl)
          .replace(/\{\{params\.UNSUB_URL\}\}/g, unsubUrl)
      }
    };
  });

  let sent = 0;
  let failed = 0;
  let brevoSent = 0;
  let resendSent = 0;
  let lastErrorDetail = '';
  const providersSet = new Set<'brevo' | 'resend'>();
  const resendQueue: typeof enriched = [];

  if (env.BREVO_API_KEY) {
    const sender = parseSender(from, env);
    const zhGroup = enriched.filter((r) => r.isZh);
    const enGroup = enriched.filter((r) => !r.isZh);
    const groups: Array<{ tpl: { subject: string; templateHtml: string }; items: typeof enriched }> = [
      { tpl: zhTpl, items: zhGroup },
      { tpl: enTpl, items: enGroup }
    ];

    let brevoExhaustedGlobal = false;
    for (const grp of groups) {
      if (grp.items.length === 0) continue;
      if (brevoExhaustedGlobal) {
        if (env.RESEND_API_KEY) {
          resendQueue.push(...grp.items);
        } else {
          failed += grp.items.length;
        }
        continue;
      }

      const res = await sendBrevoResetGroup(env, sender, grp.tpl.subject, grp.tpl.templateHtml, grp.items);
      sent += res.sent;
      brevoSent += res.sent;
      if (res.sent > 0) providersSet.add('brevo');
      if (res.error) {
        lastErrorDetail = res.error;
        if (/Brevo \((429|402)\)/.test(res.error)) {
          brevoExhaustedGlobal = true;
        }
      }
      if (res.failedChunks.length > 0) {
        if (env.RESEND_API_KEY) {
          resendQueue.push(...res.failedChunks);
        } else {
          failed += res.failedChunks.length;
        }
      }
    }
  } else if (env.RESEND_API_KEY) {
    resendQueue.push(...enriched);
  } else {
    failed = enriched.length;
    lastErrorDetail = 'Neither BREVO_API_KEY nor RESEND_API_KEY is configured.';
  }

  if (resendQueue.length > 0 && env.RESEND_API_KEY) {
    const BATCH_SIZE = 50;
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
          sent += chunk.length;
          resendSent += chunk.length;
          providersSet.add('resend');
        } else {
          failed += chunk.length;
          const bodyText = (await resp.text().catch(() => `HTTP ${resp.status}`)).slice(0, 300);
          const errStr = `Resend (${resp.status}): ${bodyText}`;
          lastErrorDetail = lastErrorDetail ? `${lastErrorDetail} | ${errStr}` : errStr;
        }
      } catch (err: any) {
        failed += chunk.length;
        const errStr = `Resend: ${err?.message || String(err)}`;
        lastErrorDetail = lastErrorDetail ? `${lastErrorDetail} | ${errStr}` : errStr;
      }
    }
  }

  return {
    sent,
    failed,
    brevoSent,
    resendSent,
    providersUsed: Array.from(providersSet),
    lastErrorDetail
  };
}

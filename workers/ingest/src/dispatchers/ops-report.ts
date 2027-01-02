import type { IngestEnv, ResetRecord } from '../types.ts';
import { formatResetTimes } from '../summarizer.ts';
import type { BannerUpdateResult } from './banner.ts';
import type { XPostResult } from './x.ts';

export type CloudTakeoverReason = 'mac_offline' | 'mac_claim_timeout' | 'mac_complete_timeout';

export interface CloudDispatchSummary {
  emailCount: number;
  emailFailed?: number;
  emailBrevoSent?: number;
  emailResendSent?: number;
  emailProviders?: Array<'brevo' | 'resend'>;
  emailError?: string | null;
  telegram: boolean;
  banner: BannerUpdateResult | null;
  cachePurged: boolean;
  xResult: XPostResult;
  takeoverReason?: CloudTakeoverReason | null;
}

function formatTakeoverReasonLabel(reason?: CloudTakeoverReason | null): string {
  if (reason === 'mac_claim_timeout') return 'Mac 5 分钟未认领超时，云端自动接管';
  if (reason === 'mac_complete_timeout') return 'Mac 10 分钟未完成超时，云端自动接管';
  if (reason === 'mac_offline') return 'Mac 离线，云端直接接管';
  return '云端自动接管';
}

export interface OpsReportResult {
  ok: boolean;
  via: 'admin_api' | 'direct_email' | 'skipped' | 'error';
  error?: string;
}

function escapeHtml(input: string): string {
  return String(input || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildOpsReportPayload(
  env: IngestEnv,
  reset: ResetRecord,
  summary: CloudDispatchSummary
) {
  const appUrl = (env.APP_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');
  const { utcShort, hktShort, fullHkt } = formatResetTimes(reset.reset_at);
  const isPlanned = reset.event_kind === 'planned';
  const category = isPlanned ? 'CLOUD PLANNED' : 'CLOUD BREAKING';
  const subject = isPlanned
    ? `📢 [云端战报] Antigravity 官方重置预告已上线 (${hktShort})`
    : `⚡ [云端战报] Antigravity 额度重置 3 分钟闭环已完成 (${hktShort})`;

  const summaryText = [
    `时间：${fullHkt}（${utcShort}）`,
    `来源：${reset.source_author || reset.source_type}（${reset.event_uid}）`,
    `范围：${reset.scope} ｜ 类型：${reset.event_kind}`,
    `执行路径：${formatTakeoverReasonLabel(summary.takeoverReason)}`,
    `中文摘要：${reset.summary_zh}`
  ].join('\n');

  const bannerStatus = isPlanned
    ? `预告横幅由 PlannedNoticeBanner 自动接管（缓存已清：${summary.cachePurged ? '是' : '否'}）`
    : summary.banner?.ok
      ? `已更新 5 语种顶部横幅 ${summary.banner.bannerId}（${summary.banner.aiSource === 'ai' ? 'Workers AI' : '兜底模板'} / ${summary.banner.via} / 缓存已清：${summary.cachePurged ? '是' : '否'}）`
      : `横幅更新失败（${summary.banner?.error || 'unknown'}）`;

  const xStatus = summary.xResult.ok
    ? `已发 0 链接主帖（0.015 美元档）：${summary.xResult.xUrl}`
    : summary.xResult.skipped
      ? `已跳过（${summary.xResult.error || 'unconfigured'}）`
      : `发帖失败：${summary.xResult.error || 'unknown'}`;

  const hasEmailMeta =
    summary.emailBrevoSent !== undefined ||
    summary.emailResendSent !== undefined ||
    (summary.emailProviders && summary.emailProviders.length > 0);
  const failedPart = summary.emailFailed && summary.emailFailed > 0 ? `，失败 ${summary.emailFailed}` : '';
  const errorPart = summary.emailError ? `（错误：${summary.emailError.slice(0, 120)}）` : '';
  const emailHighlight = hasEmailMeta
    ? `订阅者群发：已触达 ${summary.emailCount} 位活跃订阅者（通道：${summary.emailProviders?.join('+') || 'none'}｜Brevo ${summary.emailBrevoSent ?? 0} / Resend ${summary.emailResendSent ?? 0}${failedPart}）${errorPart}`
    : `订阅者群发：已触达 ${summary.emailCount} 位活跃订阅者（Brevo 主通道 → Resend 自动容灾）`;

  const highlights = [
    `D1 入库完成：ID #${reset.id}，scope=${reset.scope}，缓存清理=${summary.cachePurged ? '已秒清' : '未确认'}`,
    emailHighlight,
    `官网横幅：${bannerStatus}`,
    `X API v2：${xStatus}`,
    `Telegram 频道：${summary.telegram ? '已广播' : '未配置或跳过'}`,
    `待 Mac 唤醒后补产：抖音 9:16 2x 图包 + X 评论区免费贴链接自评（0 元）`
  ];

  const links: Array<{ label: string; url: string }> = [];
  if (reset.source_url && /^https?:\/\//i.test(reset.source_url)) {
    links.push({ label: '官宣原帖 / Official Source', url: reset.source_url });
  }

  return {
    to: (env.ADMIN_ALERT_EMAIL || 'zixiagdai@gmail.com').trim(),
    category,
    subject,
    summary: summaryText,
    highlights,
    siteUrl: appUrl,
    xUrl: summary.xResult.ok ? summary.xResult.xUrl : undefined,
    links
  };
}

function buildFallbackHtml(payload: ReturnType<typeof buildOpsReportPayload>): string {
  const highlightsHtml = payload.highlights
    .map((h) => `<li>${escapeHtml(h)}</li>`)
    .join('');
  const xLine = payload.xUrl
    ? `<p style="margin: 6px 0;"><strong>X 主帖：</strong><a href="${escapeHtml(payload.xUrl)}" style="color: #38bdf8;">${escapeHtml(payload.xUrl)}</a></p>`
    : '';
  const sourceLink = payload.links[0]
    ? `<p style="margin: 6px 0;"><strong>官宣原帖：</strong><a href="${escapeHtml(payload.links[0].url)}" style="color: #38bdf8;">${escapeHtml(payload.links[0].url)}</a></p>`
    : '';
  return `
    <div style="background-color: #09090b; color: #fafafa; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; max-width: 640px;">
      <div style="display:inline-block;padding:4px 10px;border-radius:999px;background:rgba(6,182,212,0.14);color:#22d3ee;font-size:11px;font-weight:700;">${escapeHtml(payload.category)}</div>
      <h2 style="margin: 12px 0;">${escapeHtml(payload.subject)}</h2>
      <div style="background:#111827;border:1px solid #1f2937;border-radius:8px;padding:14px;white-space:pre-wrap;line-height:1.6;">${escapeHtml(payload.summary)}</div>
      <ul style="line-height:1.7;color:#d1d5db;">${highlightsHtml}</ul>
      ${xLine}
      ${sourceLink}
      <p style="margin: 12px 0;"><a href="${escapeHtml(payload.siteUrl)}" style="color:#38bdf8;">打开官网大盘</a></p>
    </div>
  `;
}

/**
 * Send Chinese breaking-news war-room report via main site POST /api/admin/ops-notify,
 * falling back directly to Resend -> Brevo if the HTTP call fails.
 */
export async function sendCloudBreakingOpsReport(
  env: IngestEnv,
  reset: ResetRecord,
  summary: CloudDispatchSummary
): Promise<OpsReportResult> {
  const payload = buildOpsReportPayload(env, reset, summary);
  const appUrl = (env.APP_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');

  // 1. Primary path: unified /api/admin/ops-notify template
  if (env.ADMIN_TOKEN) {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 5000);
    try {
      const resp = await fetch(`${appUrl}/api/admin/ops-notify`, {
        method: 'POST',
        signal: controller.signal,
        headers: {
          Authorization: `Bearer ${env.ADMIN_TOKEN}`,
          'Content-Type': 'application/json',
          Accept: 'application/json'
        },
        body: JSON.stringify(payload)
      });
      if (resp.ok) {
        return { ok: true, via: 'admin_api' };
      }
    } catch {
      // Fall through to direct email fallback
    } finally {
      clearTimeout(timeoutId);
    }
  }

  // 2. Fallback: direct Resend -> Brevo
  if (!env.RESEND_API_KEY && !env.BREVO_API_KEY) {
    return { ok: false, via: 'skipped', error: 'No email provider configured' };
  }

  const html = buildFallbackHtml(payload);
  if (env.RESEND_API_KEY) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: 'Antigravity Ops <alerts@reset-antigravity.com>',
          to: [payload.to],
          subject: payload.subject,
          html
        })
      });
      if (resp.ok) {
        return { ok: true, via: 'direct_email' };
      }
    } catch {
      // Try Brevo
    }
  }

  if (env.BREVO_API_KEY) {
    try {
      const resp = await fetch('https://api.brevo.com/v3/smtp/email', {
        method: 'POST',
        headers: {
          'api-key': env.BREVO_API_KEY,
          accept: 'application/json',
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          sender: {
            name: (env.BREVO_SENDER_NAME || 'Antigravity Ops').trim(),
            email: (env.BREVO_SENDER_EMAIL || 'alerts@reset-antigravity.com').trim()
          },
          to: [{ email: payload.to }],
          subject: payload.subject,
          htmlContent: html
        })
      });
      if (resp.ok) {
        return { ok: true, via: 'direct_email' };
      }
      return { ok: false, via: 'error', error: `Brevo HTTP ${resp.status}` };
    } catch (err: any) {
      return { ok: false, via: 'error', error: err?.message || String(err) };
    }
  }

  return { ok: false, via: 'error', error: 'Direct email dispatch failed' };
}

import type { IngestEnv, SourceHealthStatus } from './types.ts';

export interface AlertEvaluationResult {
  shouldAlert: boolean;
  reason: string;
  isAuthFailure: boolean;
  alertSent: boolean;
  cooldownActive: boolean;
}

/**
 * Check if the recent consecutive cycles failed
 */
async function checkConsecutiveFailures(db: D1Database): Promise<boolean> {
  try {
    const { results } = await db
      .prepare(
        "SELECT status, detail FROM ingest_logs WHERE source = 'cron_cycle' ORDER BY id DESC LIMIT 2"
      )
      .all<{ status: string; detail: string }>();

    if (!results || results.length < 2) return false;

    // Both previous cycles had errors
    const previousFailed = results.every((r) => r.status === 'error');
    return previousFailed;
  } catch {
    return false;
  }
}

/**
 * Check if an alert was sent in the last 6 hours
 */
export async function isAlertInCooldown(db: D1Database): Promise<boolean> {
  try {
    const stmt = db.prepare(
      "SELECT id FROM ingest_logs WHERE source = 'admin_alert' AND status = 'alert_sent' AND created_at >= datetime('now', '-6 hours') LIMIT 1"
    );
    const row = typeof stmt.bind === 'function' 
      ? await stmt.bind().first<{ id: number }>() 
      : await stmt.first<{ id: number }>();

    return Boolean(row);
  } catch {
    return false;
  }
}

/**
 * Send alert email via Resend (primary) with automatic Brevo failover
 */
async function sendAlertEmail(
  env: IngestEnv,
  subject: string,
  contentHtml: string
): Promise<boolean> {
  if (!env.ADMIN_ALERT_EMAIL || (!env.RESEND_API_KEY && !env.BREVO_API_KEY)) {
    return false;
  }

  if (env.RESEND_API_KEY) {
    try {
      const resp = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify({
          from: 'Antigravity Alerts <alerts@reset-antigravity.com>',
          to: [env.ADMIN_ALERT_EMAIL],
          subject,
          html: contentHtml
        })
      });

      if (resp.ok) return true;
    } catch {
      // Fall through to Brevo backup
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
            name: (env.BREVO_SENDER_NAME || 'Antigravity Alerts').trim(),
            email: (env.BREVO_SENDER_EMAIL || 'alerts@reset-antigravity.com').trim()
          },
          to: [{ email: env.ADMIN_ALERT_EMAIL }],
          subject,
          htmlContent: contentHtml
        })
      });

      return resp.ok;
    } catch {
      return false;
    }
  }

  return false;
}

/**
 * Send alert message via Telegram
 */
async function sendAlertTelegram(env: IngestEnv, message: string): Promise<boolean> {
  if (!env.TG_BOT_TOKEN || !env.TG_ADMIN_CHAT_ID) {
    return false;
  }

  try {
    const url = `https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`;
    const resp = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TG_ADMIN_CHAT_ID,
        text: message,
        parse_mode: 'HTML'
      })
    });

    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * Evaluate ingest sources status and trigger alerts when failure thresholds are met
 */
export async function evaluateAndTriggerAlerts(
  env: IngestEnv,
  sourcesStatus: SourceHealthStatus,
  errors: string[]
): Promise<AlertEvaluationResult> {
  // 1. Check for primary source 401/403 authorization failures
  const isSocialDataAuthFail = sourcesStatus.socialdata === '401' || sourcesStatus.socialdata === '403';
  const isRssAuthFail = sourcesStatus.rss === '401' || sourcesStatus.rss === '403';
  const isAuthFailure = isSocialDataAuthFail || isRssAuthFail;

  let shouldAlert = false;
  let reason = '';

  if (isSocialDataAuthFail) {
    shouldAlert = true;
    reason = `SocialData API Key 鉴权失败 (HTTP ${sourcesStatus.socialdata})，请检查 SOCIALDATA_API_KEY。`;
  } else if (isRssAuthFail) {
    shouldAlert = true;
    reason = `一手 RSS 抓取源返回鉴权错误 (HTTP ${sourcesStatus.rss})，请检查 RSS_FEED_URLS 访问权限。`;
  } else {
    // 2. Check if all configured sources failed this cycle
    const activeSources = [
      sourcesStatus.socialdata !== 'unconfigured' ? sourcesStatus.socialdata : null,
      sourcesStatus.rss !== 'unconfigured' ? sourcesStatus.rss : null,
      sourcesStatus.org,
      sourcesStatus.online
    ].filter((s): s is string => s !== null);

    const allCurrentFailed = activeSources.length > 0 && activeSources.every((s) => s !== 'ok');

    if (allCurrentFailed) {
      const consecutiveFailed = await checkConsecutiveFailures(env.DB);
      if (consecutiveFailed) {
        shouldAlert = true;
        reason = `所有采集源连续 3 轮全部异常中断，请检查网络出口或上游接口状态。`;
      }
    }
  }

  if (!shouldAlert) {
    return {
      shouldAlert: false,
      reason: 'No alert triggered',
      isAuthFailure,
      alertSent: false,
      cooldownActive: false
    };
  }

  // Check 6-hour cooldown
  const inCooldown = await isAlertInCooldown(env.DB);
  if (inCooldown) {
    return {
      shouldAlert: true,
      reason,
      isAuthFailure,
      alertSent: false,
      cooldownActive: true
    };
  }

  // Compose and send alert
  const subject = `🚨 [Antigravity Resets 运维告警] 抓取源异常中断通知`;
  const html = `
    <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
      <h2 style="color: #EF4444; margin-top: 0;">🚨 Antigravity Resets 采集系统故障警报</h2>
      <p style="font-size: 15px; line-height: 1.6; color: #FCA5A5;"><strong>告警原因：</strong>${reason}</p>
      
      <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
        <h4 style="margin: 0 0 10px 0; color: #94A3B8;">当前采集源健康度状态</h4>
        <p style="margin: 4px 0; font-family: monospace; font-size: 13px;">SocialData: <strong style="color: ${sourcesStatus.socialdata === 'ok' ? '#10B981' : '#EF4444'};">${sourcesStatus.socialdata}</strong></p>
        <p style="margin: 4px 0; font-family: monospace; font-size: 13px;">RSS Feeds: <strong style="color: ${sourcesStatus.rss === 'ok' ? '#10B981' : sourcesStatus.rss === 'unconfigured' ? '#64748B' : '#EF4444'};">${sourcesStatus.rss}</strong></p>
        <p style="margin: 4px 0; font-family: monospace; font-size: 13px;">AntigravityReset.org: <strong style="color: ${sourcesStatus.org === 'ok' ? '#10B981' : '#EF4444'};">${sourcesStatus.org}</strong></p>
        <p style="margin: 4px 0; font-family: monospace; font-size: 13px;">AntigravityReset.online: <strong style="color: ${sourcesStatus.online === 'ok' ? '#10B981' : '#EF4444'};">${sourcesStatus.online}</strong></p>
      </div>

      ${errors.length > 0 ? `<p style="font-size: 12px; color: #94A3B8; font-family: monospace;">详细日志: ${errors.join(' | ')}</p>` : ''}
      <hr style="border: none; border-top: 1px solid #1E293B; margin: 20px 0;" />
      <p style="font-size: 12px; color: #64748B;">此告警已启用 6 小时静音冷却，避免重复刷屏。恢复后将自动重置监测窗口。</p>
    </div>
  `;

  const tgText = `🚨 <b>[Antigravity 采集系统故障警报]</b>\n\n原因: ${reason}\n\n状态汇总:\n• SocialData: ${sourcesStatus.socialdata}\n• RSS: ${sourcesStatus.rss}\n• Org: ${sourcesStatus.org}\n• Online: ${sourcesStatus.online}\n\n冷却期: 6小时内不重复报警`;

  const [emailOk, tgOk] = await Promise.all([
    sendAlertEmail(env, subject, html),
    sendAlertTelegram(env, tgText)
  ]);

  const alertSent = emailOk || tgOk;

  // Record alert event in ingest_logs to activate cooldown
  await env.DB.prepare(
    "INSERT INTO ingest_logs (source, status, detail) VALUES ('admin_alert', 'alert_sent', ?)"
  )
    .bind(
      JSON.stringify({
        reason,
        sourcesStatus,
        errors,
        emailOk,
        tgOk
      })
    )
    .run();

  return {
    shouldAlert: true,
    reason,
    isAuthFailure,
    alertSent,
    cooldownActive: false
  };
}

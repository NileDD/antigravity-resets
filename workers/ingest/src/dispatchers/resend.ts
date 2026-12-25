import type { IngestEnv, ResetRecord } from '../types.ts';

interface SubscriberRow {
  email: string;
  locale: string;
  unsub_token_hash: string;
}

export async function dispatchEmailNotifications(
  env: IngestEnv,
  reset: ResetRecord
): Promise<{ success: boolean; count: number; error?: string }> {
  if (!env.RESEND_API_KEY) {
    return { success: true, count: 0, error: 'RESEND_API_KEY missing - skipping email dispatch' };
  }

  const appUrl = env.APP_URL || 'https://reset-antigravity.com';

  // Fetch active subscribers
  const { results } = await env.DB.prepare(
    'SELECT email, locale, unsub_token_hash FROM subscribers WHERE status = "active"'
  ).all<SubscriberRow>();

  if (!results || results.length === 0) {
    return { success: true, count: 0 };
  }

  let sentCount = 0;

  // Build payloads and dispatch via Resend Batch API (up to 50 per request) to stay well within Worker subrequest limits
  const payloads = results.map((sub) => {
    const isZh = sub.locale === 'zh' || sub.locale === 'zh-Hant' || sub.locale === 'zh-hant';
    const unsubUrl = `${appUrl}/api/unsubscribe?token=${encodeURIComponent(sub.unsub_token_hash)}`;
    const isPlanned = reset.event_kind === 'planned';
    const subject = isPlanned
      ? (isZh
          ? `📢 【官方预告】[Antigravity] 即将进行配额重置 (${new Date(reset.reset_at).toUTCString()})`
          : `📢 [PLANNED] [Antigravity] Upcoming Quota Reset Notice (${new Date(reset.reset_at).toUTCString()})`)
      : (isZh
          ? `⚡ [Antigravity] 全球额度已重置 (${new Date(reset.reset_at).toUTCString()})`
          : `⚡ [Antigravity] Global Quota Reset Confirmed (${new Date(reset.reset_at).toUTCString()})`);

    const headingZh = isPlanned ? '📢 【官方预告】Antigravity 即将重置配额' : '⚡ Antigravity 额度已完成全球重置';
    const headingEn = isPlanned ? '📢 [PLANNED] Antigravity Upcoming Quota Reset Notice' : '⚡ Antigravity Global Quota Reset Confirmed';
    const accentColor = isPlanned ? '#F59E0B' : '#00F5D4';

    const htmlBody = isZh
      ? `
        <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
          <h2 style="color: ${accentColor}; margin-top: 0;">${headingZh}</h2>
          <p style="font-size: 16px; line-height: 1.6;">${reset.summary_zh}</p>
          <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 4px 0; color: #94A3B8;">重置时间 (UTC): <strong style="color: #F8FAFC;">${reset.reset_at}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">范围: <strong style="color: #F8FAFC;">${reset.scope}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">证据源: <a href="${reset.source_url}" style="color: #38BDF8;" target="_blank">${reset.source_author || reset.source_type}</a></p>
          </div>
          <p><a href="${appUrl}/zh/?sid=${encodeURIComponent(sub.unsub_token_hash.slice(0, 16))}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">查看实时遥测大盘</a></p>
          <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748B;">若您不想再收到此类通知，可随时 <a href="${unsubUrl}" style="color: #64748B;">点击一键退订</a>。</p>
        </div>
      `
      : `
        <div style="background-color: #07090E; color: #E2E8F0; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif;">
          <h2 style="color: ${accentColor}; margin-top: 0;">${headingEn}</h2>
          <p style="font-size: 16px; line-height: 1.6;">${reset.summary_en}</p>
          <div style="background: #0D131F; border: 1px solid #1E293B; border-radius: 8px; padding: 16px; margin: 16px 0;">
            <p style="margin: 4px 0; color: #94A3B8;">Reset Time (UTC): <strong style="color: #F8FAFC;">${reset.reset_at}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">Scope: <strong style="color: #F8FAFC;">${reset.scope}</strong></p>
            <p style="margin: 4px 0; color: #94A3B8;">Evidence Source: <a href="${reset.source_url}" style="color: #38BDF8;" target="_blank">${reset.source_author || reset.source_type}</a></p>
          </div>
          <p><a href="${appUrl}/?sid=${encodeURIComponent(sub.unsub_token_hash.slice(0, 16))}" style="display: inline-block; background: #00F5D4; color: #07090E; padding: 10px 20px; font-weight: bold; text-decoration: none; border-radius: 6px;">Open Telemetry Dashboard</a></p>
          <hr style="border: none; border-top: 1px solid #1E293B; margin: 24px 0;" />
          <p style="font-size: 12px; color: #64748B;">No longer wish to receive these alerts? <a href="${unsubUrl}" style="color: #64748B;">Unsubscribe here</a>.</p>
        </div>
      `;

    return {
      from: 'Antigravity Resets <alerts@reset-antigravity.com>',
      to: [sub.email],
      subject,
      html: htmlBody
    };
  });

  const BATCH_SIZE = 50;
  for (let i = 0; i < payloads.length; i += BATCH_SIZE) {
    const chunk = payloads.slice(i, i + BATCH_SIZE);
    try {
      const resp = await fetch('https://api.resend.com/emails/batch', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${env.RESEND_API_KEY}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(chunk)
      });

      if (resp.ok) {
        sentCount += chunk.length;
      }
    } catch {
      // Continue with remaining chunks
    }
  }

  return { success: true, count: sentCount };
}

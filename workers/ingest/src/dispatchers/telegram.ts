import type { IngestEnv, ResetRecord } from '../types.ts';

/**
 * Broadcast confirmed reset to the public Telegram channel
 */
export async function broadcastToTelegramChannel(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  if (!env.TG_BOT_TOKEN || !env.TG_CHANNEL_ID) {
    return false;
  }

  const appUrl = env.APP_URL || 'https://reset-antigravity.com';
  const isPlanned = reset.event_kind === 'planned';
  const header = isPlanned
    ? `📢 <b>[PLANNED / 官方预告] Google Antigravity Upcoming Reset Notice</b>`
    : `⚡ <b>Google Antigravity Quota Reset Confirmed!</b>`;
  const text = [
    header,
    ``,
    `🕒 <b>Time:</b> <code>${reset.reset_at} (UTC)</code>`,
    `🌐 <b>Scope:</b> <code>${reset.scope}</code>`,
    `🔍 <b>Source:</b> <a href="${reset.source_url}">${reset.source_author || reset.source_type}</a>`,
    ``,
    `📝 <b>Summary (EN):</b> ${reset.summary_en}`,
    `📝 <b>摘要 (ZH):</b> ${reset.summary_zh}`,
    ``,
    `📊 <b>Live Telemetry:</b> <a href="${appUrl}">${appUrl}</a>`
  ].join('\n');

  try {
    const resp = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TG_CHANNEL_ID,
        text,
        parse_mode: 'HTML',
        disable_web_page_preview: false
      })
    });
    return resp.ok;
  } catch {
    return false;
  }
}

/**
 * Send low-confidence pending alert to admin with inline approval buttons
 */
export async function sendPendingAlertToAdmin(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  if (!env.TG_BOT_TOKEN || !env.TG_ADMIN_CHAT_ID) {
    return false;
  }

  const text = [
    `⚠️ <b>[Pending Draft] Antigravity Quota Reset Signal</b>`,
    ``,
    `🆔 <b>ID:</b> <code>${reset.id}</code>`,
    `🕒 <b>Time:</b> <code>${reset.reset_at}</code>`,
    `👤 <b>Author/Source:</b> <a href="${reset.source_url}">${reset.source_author || reset.source_type}</a>`,
    `🔍 <b>Confidence:</b> <code>${reset.confidence}</code>`,
    ``,
    `📝 <b>Preview:</b> ${reset.summary_en}`,
    `📝 <b>中文:</b> ${reset.summary_zh}`
  ].join('\n');

  const keyboard = {
    inline_keyboard: [
      [
        { text: '✅ Approve & Publish', callback_data: `pub:${reset.id}` },
        { text: '❌ Reject / Ignore', callback_data: `rej:${reset.id}` }
      ]
    ]
  };

  try {
    const resp = await fetch(`https://api.telegram.org/bot${env.TG_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        chat_id: env.TG_ADMIN_CHAT_ID,
        text,
        parse_mode: 'HTML',
        reply_markup: keyboard
      })
    });
    return resp.ok;
  } catch {
    return false;
  }
}

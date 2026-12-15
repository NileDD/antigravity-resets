import { jsonResponse, type Env } from './types.ts';
import { purgeResetsEdgeCache } from './resets.ts';

interface TelegramUpdate {
  update_id: number;
  message?: {
    message_id: number;
    chat: { id: number | string };
    text?: string;
  };
  callback_query?: {
    id: string;
    from: { id: number | string; username?: string };
    message?: {
      message_id: number;
      chat: { id: number | string };
      text?: string;
    };
    data?: string;
  };
}

async function answerTgCallback(botToken: string, callbackId: string, text: string): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/answerCallbackQuery`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ callback_query_id: callbackId, text })
  });
}

async function editTgMessage(
  botToken: string,
  chatId: number | string,
  messageId: number,
  text: string
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/editMessageText`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      message_id: messageId,
      text,
      parse_mode: 'HTML'
    })
  });
}

async function sendTgMessage(
  botToken: string,
  chatId: number | string,
  text: string
): Promise<void> {
  await fetch(`https://api.telegram.org/bot${botToken}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: 'HTML'
    })
  });
}

export async function handleTelegramWebhook(request: Request, env: Env): Promise<Response> {
  // Validate Telegram webhook secret token
  const secretHeader = request.headers.get('X-Telegram-Bot-Api-Secret-Token');
  if (env.TG_WEBHOOK_SECRET && secretHeader !== env.TG_WEBHOOK_SECRET) {
    return jsonResponse({ error: 'Unauthorized webhook call' }, 401);
  }

  let update: TelegramUpdate;
  try {
    update = await request.json() as TelegramUpdate;
  } catch {
    return jsonResponse({ error: 'Invalid JSON' }, 400);
  }

  const botToken = env.TG_BOT_TOKEN;

  // 1. Handle Admin Inline Button Callbacks (Approve / Reject draft)
  if (update.callback_query && botToken) {
    const cb = update.callback_query;
    const data = cb.data || '';
    const chatId = cb.message?.chat.id;
    const messageId = cb.message?.message_id;

    if (data.startsWith('pub:')) {
      const resetId = parseInt(data.replace('pub:', ''), 10);
      await env.DB.prepare(
        "UPDATE resets SET status = 'published', confidence = 'manual' WHERE id = ?"
      )
        .bind(resetId)
        .run();

      await purgeResetsEdgeCache(new URL(request.url).origin);
      await answerTgCallback(botToken, cb.id, '✅ Draft Approved and Published!');
      if (chatId && messageId) {
        await editTgMessage(
          botToken,
          chatId,
          messageId,
          `✅ <b>[APPROVED & PUBLISHED]</b>\nReset Event #${resetId} has been confirmed by Admin.`
        );
      }
      return jsonResponse({ ok: true });
    }

    if (data.startsWith('rej:')) {
      const resetId = parseInt(data.replace('rej:', ''), 10);
      await env.DB.prepare("UPDATE resets SET status = 'rejected' WHERE id = ?")
        .bind(resetId)
        .run();

      await answerTgCallback(botToken, cb.id, '❌ Draft Rejected');
      if (chatId && messageId) {
        await editTgMessage(
          botToken,
          chatId,
          messageId,
          `❌ <b>[REJECTED & IGNORED]</b>\nReset Event #${resetId} was dismissed by Admin.`
        );
      }
      return jsonResponse({ ok: true });
    }
  }

  // 2. Handle Admin Commands (/status, /trigger)
  if (update.message && botToken && env.TG_ADMIN_CHAT_ID) {
    const msg = update.message;
    const fromChatId = String(msg.chat.id);
    const text = (msg.text || '').trim();

    if (fromChatId === String(env.TG_ADMIN_CHAT_ID)) {
      if (text === '/status') {
        const [resetsCount, subCount, latestReset] = await Promise.all([
          env.DB.prepare('SELECT COUNT(*) as cnt FROM resets WHERE status = "published"').first<{ cnt: number }>(),
          env.DB.prepare('SELECT COUNT(*) as cnt FROM subscribers WHERE status = "active"').first<{ cnt: number }>(),
          env.DB.prepare('SELECT reset_at FROM resets WHERE status = "published" ORDER BY reset_at DESC LIMIT 1').first<{ reset_at: string }>()
        ]);

        const statusMsg = [
          `📊 <b>Antigravity Resets System Status</b>`,
          ``,
          `• Published Resets: <b>${resetsCount?.cnt ?? 0}</b>`,
          `• Active Subscribers: <b>${subCount?.cnt ?? 0}</b>`,
          `• Latest Reset: <code>${latestReset?.reset_at ?? 'None'}</code>`
        ].join('\n');

        await sendTgMessage(botToken, fromChatId, statusMsg);
      } else if (text === '/trigger') {
        await sendTgMessage(
          botToken,
          fromChatId,
          `⚡ Manual ingest trigger requested. Executing scrape cycle...`
        );
      }
    }
  }

  return jsonResponse({ ok: true });
}

import type { IngestEnv, ResetRecord } from '../types.ts';
import { dispatchEmailNotifications } from './resend.ts';
import { broadcastToTelegramChannel, sendPendingAlertToAdmin } from './telegram.ts';
import { postTweetToX } from './x.ts';

export async function dispatchPublishedReset(
  env: IngestEnv,
  reset: ResetRecord
): Promise<{ emailCount: number; telegram: boolean; x: boolean }> {
  // Run all dispatchers in parallel
  const [emailRes, tgRes, xRes] = await Promise.allSettled([
    dispatchEmailNotifications(env, reset),
    broadcastToTelegramChannel(env, reset),
    postTweetToX(env, reset)
  ]);

  const emailCount = emailRes.status === 'fulfilled' ? emailRes.value.count : 0;
  const telegramOk = tgRes.status === 'fulfilled' ? tgRes.value : false;
  const xOk = xRes.status === 'fulfilled' ? xRes.value : false;

  // Mark notified_at in database
  await env.DB.prepare(
    'UPDATE resets SET notified_at = datetime("now") WHERE id = ?'
  )
    .bind(reset.id)
    .run();

  return { emailCount, telegram: telegramOk, x: xOk };
}

export async function dispatchPendingAlert(
  env: IngestEnv,
  reset: ResetRecord
): Promise<boolean> {
  return sendPendingAlertToAdmin(env, reset);
}

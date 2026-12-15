import { jsonResponse, sha256Hex, type Env } from './types.ts';
import { computeClientIpHash } from './resets.ts';

const EMAIL_REGEX = /^[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}$/;

export async function handleSubscribe(request: Request, env: Env): Promise<Response> {
  let email = '';
  let locale: 'en' | 'zh' = 'en';

  try {
    const body = await request.json() as { email?: string; locale?: string };
    email = (body.email || '').trim().toLowerCase();
    if (body.locale === 'zh') {
      locale = 'zh';
    }
  } catch {
    return jsonResponse({ error: 'Invalid JSON request body' }, 400);
  }

  if (!email || !EMAIL_REGEX.test(email)) {
    return jsonResponse({ error: 'Invalid email address' }, 400);
  }

  // Generate tokens
  const rawVerifyToken = crypto.randomUUID();
  const rawUnsubToken = crypto.randomUUID();

  const verifyTokenHash = await sha256Hex(rawVerifyToken);
  const unsubTokenHash = await sha256Hex(rawUnsubToken);

  // Expiration: 24 hours
  const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000).toISOString();
  const ipHash = await computeClientIpHash(request, env).catch(() => '');

  // Upsert subscriber
  await env.DB.prepare(
    `INSERT INTO subscribers (
      email, locale, status, verify_token_hash, unsub_token_hash, verify_expires_at, last_ip_hash
    ) VALUES (?, ?, 'pending', ?, ?, ?, ?)
    ON CONFLICT(email) DO UPDATE SET
      locale = excluded.locale,
      verify_token_hash = excluded.verify_token_hash,
      verify_expires_at = excluded.verify_expires_at,
      last_ip_hash = CASE WHEN excluded.last_ip_hash != '' THEN excluded.last_ip_hash ELSE subscribers.last_ip_hash END,
      status = CASE WHEN subscribers.status = 'active' THEN 'active' ELSE 'pending' END`
  )
    .bind(email, locale, verifyTokenHash, unsubTokenHash, expiresAt, ipHash)
    .run();

  const existingRow = await env.DB.prepare(
    `SELECT unsub_token_hash FROM subscribers WHERE email = ? LIMIT 1`
  )
    .bind(email)
    .first<{ unsub_token_hash: string }>();
  const sid = (existingRow?.unsub_token_hash || unsubTokenHash).slice(0, 16);

  // Send double opt-in email if Resend is configured
  const appUrl = env.APP_URL || 'https://reset-antigravity.com';
  const verifyUrl = `${appUrl}/api/verify?token=${encodeURIComponent(rawVerifyToken)}`;

  if (!env.RESEND_API_KEY) {
    return jsonResponse(
      {
        success: false,
        error: locale === 'zh' ? '邮件推送服务尚未配置完成，请稍后重试。' : 'Email dispatch service not configured. Please retry later.'
      },
      503
    );
  }

  const isZh = locale === 'zh';
  const subject = isZh
    ? '请确认订阅 Google Antigravity 额度重置提醒'
    : 'Confirm your subscription to Google Antigravity Reset Alerts';

  const htmlContent = isZh
    ? `
      <div style="background-color: #09090b; color: #fafafa; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, sans-serif;">
        <h2 style="color: #06b6d4;">确认您的订阅</h2>
        <p>您好！您正在订阅 Google Antigravity 配额重置秒级邮件告警。</p>
        <p>请点击下方按钮完成邮箱验证：</p>
        <p style="margin: 24px 0;">
          <a href="${verifyUrl}" style="background: #fafafa; color: #09090b; padding: 12px 24px; text-decoration: none; font-weight: bold; border-radius: 6px; display: inline-block;">确认订阅</a>
        </p>
        <p style="font-size: 12px; color: #71717a;">此链接 24 小时内有效。如非本人操作，请忽略此邮件。</p>
      </div>
    `
    : `
      <div style="background-color: #09090b; color: #fafafa; padding: 24px; font-family: -apple-system, BlinkMacSystemFont, sans-serif;">
        <h2 style="color: #06b6d4;">Confirm Your Subscription</h2>
        <p>You requested real-time email alerts for Google Antigravity global quota resets.</p>
        <p>Please click the button below to confirm your email:</p>
        <p style="margin: 24px 0;">
          <a href="${verifyUrl}" style="background: #fafafa; color: #09090b; padding: 12px 24px; text-decoration: none; font-weight: bold; border-radius: 6px; display: inline-block;">Confirm Subscription</a>
        </p>
        <p style="font-size: 12px; color: #71717a;">This link expires in 24 hours. If you did not request this, you can safely ignore this email.</p>
      </div>
    `;

  try {
    const resendResp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${env.RESEND_API_KEY}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify({
        from: 'Antigravity Resets <alerts@reset-antigravity.com>',
        to: [email],
        subject,
        html: htmlContent
      })
    });

    if (!resendResp.ok) {
      const errBody = await resendResp.text().catch(() => '');
      console.error('[Resend Error]', resendResp.status, errBody);
      return jsonResponse(
        {
          success: false,
          error: locale === 'zh' ? '验证邮件发送失败，请稍后重试。' : 'Failed to send verification email. Please try again later.'
        },
        502
      );
    }
  } catch (err: any) {
    return jsonResponse(
      {
        success: false,
        error: locale === 'zh' ? '网络连接异常，发送验证邮件失败。' : 'Network error dispatching verification email.'
      },
      502
    );
  }

  return jsonResponse({
    success: true,
    sid,
    message: locale === 'zh' ? '确认激活邮件已成功发送至您的邮箱。' : 'Verification link sent to your email.'
  });
}

export async function handleVerify(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const token = (url.searchParams.get('token') || '').trim();

  if (!token) {
    return new Response('Invalid or missing verification token.', { status: 400 });
  }

  const tokenHash = await sha256Hex(token);
  const nowIso = new Date().toISOString();

  // Find matching pending subscriber
  const subscriber = await env.DB.prepare(
    `SELECT id, locale, unsub_token_hash FROM subscribers 
     WHERE verify_token_hash = ? AND verify_expires_at > ?`
  )
    .bind(tokenHash, nowIso)
    .first<{ id: number; locale: string; unsub_token_hash: string }>();

  if (!subscriber) {
    return new Response('Verification token has expired or is invalid. Please subscribe again.', {
      status: 400,
      headers: { 'Content-Type': 'text/plain; charset=utf-8' }
    });
  }

  const ipHash = await computeClientIpHash(request, env).catch(() => '');

  // Activate subscriber & bind IP hash
  await env.DB.prepare(
    `UPDATE subscribers 
     SET status = 'active',
         verify_token_hash = NULL,
         last_ip_hash = CASE WHEN ? != '' THEN ? ELSE last_ip_hash END,
         last_active_at = datetime('now')
     WHERE id = ?`
  )
    .bind(ipHash, ipHash, subscriber.id)
    .run();

  const sid = (subscriber.unsub_token_hash || '').slice(0, 16);
  const redirectPath = subscriber.locale === 'zh' ? `/zh/?subscribed=1&sid=${sid}` : `/?subscribed=1&sid=${sid}`;
  return Response.redirect(new URL(redirectPath, url.origin).toString(), 302);
}

export async function handleUnsubscribe(request: Request, env: Env): Promise<Response> {
  const url = new URL(request.url);
  const token = (url.searchParams.get('token') || '').trim();

  if (!token) {
    return new Response('Missing unsubscribe token.', { status: 400 });
  }

  // Check both direct hash or raw token hash
  const tokenHash = await sha256Hex(token);

  await env.DB.prepare(
    `UPDATE subscribers 
     SET status = 'unsubscribed' 
     WHERE unsub_token_hash = ? OR unsub_token_hash = ?`
  )
    .bind(token, tokenHash)
    .run();

  const html = `
    <!DOCTYPE html>
    <html lang="en">
    <head>
      <meta charset="utf-8" />
      <meta name="viewport" content="width=device-width, initial-scale=1" />
      <title>Unsubscribed - Antigravity Resets</title>
      <style>
        body { background: #07090E; color: #E2E8F0; font-family: system-ui, sans-serif; display: flex; align-items: center; justify-content: center; height: 100vh; margin: 0; }
        .card { background: #0D131F; border: 1px solid #1E293B; border-radius: 12px; padding: 32px; max-width: 420px; text-align: center; }
        h1 { color: #00F5D4; font-size: 22px; margin-bottom: 12px; }
        p { color: #94A3B8; font-size: 14px; line-height: 1.6; }
        a { color: #38BDF8; text-decoration: none; }
      </style>
    </head>
    <body>
      <div class="card">
        <h1>Unsubscribed Successfully</h1>
        <p>You have been unsubscribed and will no longer receive Antigravity reset email notifications.</p>
        <p style="margin-top: 20px;"><a href="/">Return to Live Telemetry</a></p>
      </div>
    </body>
    </html>
  `;

  return new Response(html, {
    status: 200,
    headers: { 'Content-Type': 'text/html; charset=utf-8' }
  });
}

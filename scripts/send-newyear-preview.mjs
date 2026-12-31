#!/usr/bin/env node
import fs from 'node:fs';
import path from 'node:path';
import { sendNewYearPreviewEmail, DEFAULT_CHAT_URL, DEFAULT_APP_URL } from '../src/api/newyear-email.ts';

function loadDevVars(filePath) {
  const vars = {};
  if (!fs.existsSync(filePath)) return vars;
  const content = fs.readFileSync(filePath, 'utf8');
  for (const rawLine of content.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const eqIdx = line.indexOf('=');
    if (eqIdx === -1) continue;
    const key = line.slice(0, eqIdx).trim();
    let val = line.slice(eqIdx + 1).trim();
    if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
      val = val.slice(1, -1);
    }
    vars[key] = val;
  }
  return vars;
}

function getArg(flag, fallback) {
  const idx = process.argv.indexOf(flag);
  if (idx !== -1 && idx + 1 < process.argv.length) {
    return process.argv[idx + 1];
  }
  return fallback;
}

const repoRoot = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const devVars = loadDevVars(path.join(repoRoot, '.dev.vars'));

const toEmail = getArg('--to', 'zixiagdai@gmail.com');
const locale = getArg('--locale', 'zh');
const chatUrl = getArg('--chat-url', DEFAULT_CHAT_URL);
const appUrl = getArg('--app-url', DEFAULT_APP_URL);

const env = {
  RESEND_API_KEY: process.env.RESEND_API_KEY || devVars.RESEND_API_KEY || undefined,
  BREVO_API_KEY: process.env.BREVO_API_KEY || devVars.BREVO_API_KEY || undefined,
  BREVO_SENDER_EMAIL: process.env.BREVO_SENDER_EMAIL || devVars.BREVO_SENDER_EMAIL || undefined,
  BREVO_SENDER_NAME: process.env.BREVO_SENDER_NAME || devVars.BREVO_SENDER_NAME || undefined
};

const result = await sendNewYearPreviewEmail(env, toEmail, locale, {
  appUrl,
  chatUrl,
  isPreview: true
});

console.log(JSON.stringify({
  ok: result.ok,
  status: result.status,
  provider: result.provider || null,
  fallbackFrom: result.fallbackFrom || null,
  id: result.id || null,
  to: toEmail,
  locale: result.locale,
  subject: result.subject,
  chatUrl: result.chatUrl,
  detail: result.ok ? undefined : result.detail
}, null, 2));

if (!result.ok) {
  process.exitCode = 1;
}

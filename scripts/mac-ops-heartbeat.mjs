#!/usr/bin/env node
/**
 * Lightweight Mac Online Heartbeat & Cloud-Takeover Handoff Runner
 *
 * Runs every 60s via macOS LaunchAgent (`com.agy-reset.mac-heartbeat`, 0 LLM tokens, 0 Chrome).
 * - Reports Mac online liveness to `POST /api/admin/mac-heartbeat` (3-min TTL in D1 system_kv).
 * - When Mac is ONLINE and Cloud detects a breaking reset:
 *     Cloud immediately inserts D1 + blasts subscriber emails + purges edge cache, and leaves
 *     `status = "awaiting_mac"` for 5 minutes. Within <=60s this script claims it and wakes
 *     `agentapi` under detached `caffeinate -i -t 600` to run the flagship local Mac bundle
 *     (5-locale banner + 2x Retina Douyin & x-shot.png + X API v2 WITH image + free URL reply
 *      + ops email + `--complete`).
 * - When Mac wakes up after an overnight Cloud takeover (`status = "cloud_taken_over"` & `!macCatchupDone`):
 *     Starts non-urgent catch-up (`start_catchup`), wakes `agentapi` under `caffeinate -i -t 600`
 *     to render Douyin 9:16 bundle + post FREE URL self-reply to cloudXUrl + `--catchup-done`.
 *
 * Usage:
 *   node scripts/mac-ops-heartbeat.mjs --once [--dry-run]
 *   node scripts/mac-ops-heartbeat.mjs --complete <eventUid> [--x-url <url>] [--douyin-path <path>]
 *   node scripts/mac-ops-heartbeat.mjs --catchup-done <eventUid> [--douyin-path <path>]
 *   node scripts/mac-ops-heartbeat.mjs --install-launchd [--dry-run]
 */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');
const DEV_VARS_PATH = path.join(ROOT_DIR, '.dev.vars');
const LOG_PATH = path.join(ROOT_DIR, 'ops', 'reports', 'mac-heartbeat.log');
const RESET_PAYLOAD_PATH = path.join(ROOT_DIR, 'ops', 'social-queue', '_varun-sentinel-reset.json');
const LAUNCHD_LABEL = 'com.agy-reset.mac-heartbeat';
const LAUNCHD_PLIST_PATH = path.join(os.homedir(), 'Library', 'LaunchAgents', `${LAUNCHD_LABEL}.plist`);
const AGY_BASE_URL = (process.env.AGY_BASE_URL || 'https://reset-antigravity.com').replace(/\/+$/, '');

function loadAdminToken() {
  if (process.env.ADMIN_TOKEN && process.env.ADMIN_TOKEN.trim()) {
    return process.env.ADMIN_TOKEN.trim();
  }
  try {
    if (!fs.existsSync(DEV_VARS_PATH)) return '';
    const match = fs.readFileSync(DEV_VARS_PATH, 'utf8').match(/^ADMIN_TOKEN=(.+)$/m);
    return match ? match[1].trim().replace(/^["']|["']$/g, '') : '';
  } catch {
    return '';
  }
}

export function buildCaffeinatedAgentApiPlan(args, platform = process.platform) {
  if (platform === 'darwin') {
    return {
      keepAliveCmd: 'caffeinate',
      keepAliveArgs: ['-i', '-t', '600'],
      execCmd: 'caffeinate',
      execArgs: ['-i', '-t', '600', 'agentapi', ...args]
    };
  }
  return {
    keepAliveCmd: null,
    keepAliveArgs: [],
    execCmd: 'agentapi',
    execArgs: [...args]
  };
}

function spawnAgentApiWithCaffeinate(args, opts = {}) {
  const plan = buildCaffeinatedAgentApiPlan(args);
  if (plan.keepAliveCmd) {
    try {
      const keepAlive = spawn(plan.keepAliveCmd, plan.keepAliveArgs, {
        detached: true,
        stdio: 'ignore'
      });
      keepAlive.unref();
    } catch {
      // Non-fatal
    }
  }
  return spawnSync(plan.execCmd, plan.execArgs, {
    encoding: 'utf8',
    timeout: 30000,
    ...opts
  });
}

export function selectPendingAction(pendingTask) {
  if (!pendingTask || typeof pendingTask !== 'object' || !pendingTask.eventUid) {
    return null;
  }
  if (pendingTask.status === 'awaiting_mac') {
    return { mode: 'flagship', action: 'claim' };
  }
  if (pendingTask.status === 'cloud_taken_over' && !pendingTask.macCatchupDone) {
    return { mode: 'catchup', action: 'start_catchup' };
  }
  return null;
}

export function buildHeartbeatAgentPrompt(task, mode) {
  const eventUid = task.eventUid;
  const tweetIdMatch = String(task.sourceUrl || eventUid).match(/(\d{15,22})/);
  const shortId = tweetIdMatch ? tweetIdMatch[1].slice(-6) : String(task.resetId || 'latest');
  const author = task.sourceAuthor || '@antigravity';
  const sourceUrl = task.sourceUrl || 'https://reset-antigravity.com';
  const resetAt = task.resetAt || '';
  const eventKind = task.eventKind || 'confirmed';
  const scope = task.scope || 'global';
  const verbatimText = task.rawText || task.summaryEn || '';

  if (mode === 'catchup') {
    const replyLine = task.xUrl
      ? `2. Post the 1st FREE URL self-reply to the cloud main tweet (${task.xUrl}) containing https://reset-antigravity.com and ${sourceUrl} via: node /Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs reply --url ${task.xUrl} --text "...".`
      : `2. Cloud did not record an xUrl (xError: ${task.xError || 'none'}). Skip self-reply (do NOT post a duplicate paid main tweet).`;

    return [
      `NON-URGENT CATCH-UP AFTER CLOUD TAKEOVER (${eventUid})!`,
      `Working directory: /Users/dztb/Desktop/AGY-reset.`,
      ``,
      `Cloud workers/ingest ALREADY completed DB insert, scope=${scope}, subscriber emails (${task.emailCount ?? 0}), 5-locale watch banner (${task.bannerUpdated ? 'updated' : 'skipped'}), cache purge, X 0-URL main tweet (${task.xUrl || 'none'}), and Chinese breaking war-room email.`,
      `DO NOT re-post an X main tweet, DO NOT re-blast subscriber emails, DO NOT overwrite the 5-locale banner, and DO NOT send a duplicate breaking war-room email.`,
      ``,
      `Event Metadata:`,
      `- Event UID: ${eventUid}`,
      `- Author: ${author}`,
      `- Official URL: ${sourceUrl}`,
      `- Exact UTC: ${resetAt} | Kind: ${eventKind} | Scope: ${scope}`,
      `- Text: ${verbatimText}`,
      ``,
      `Complete ONLY the local non-urgent catch-up steps (NO PR / NO git edits / NO built-in browser):`,
      `1. Render 2x Retina social & Douyin bundle (x-shot.png, douyin-01-cover.png, douyin-02-guide.png, copy.md; 0 URLs in Douyin caption; fan-group <= 200 chars; no TikTok) into /Users/dztb/Desktop/AGY-reset/ops/social-queue/YYYY-MM-DD-reset-${shortId}/ via node /Users/dztb/Desktop/AGY-reset/scripts/ops-render-social.mjs.`,
      replyLine,
      `3. Record fingerprint reset:${eventUid} via node /Users/dztb/Desktop/AGY-reset/scripts/ops-news-check.mjs --record-post --channel breaking --slug reset-${shortId} --title "..." --x-url ${task.xUrl || sourceUrl} --source-url ${sourceUrl} --douyin-path "ops/social-queue/..." --fingerprint "reset:${eventUid}".`,
      `4. Mark catch-up complete in Cloud D1: node /Users/dztb/Desktop/AGY-reset/scripts/mac-ops-heartbeat.mjs --catchup-done ${eventUid} --douyin-path "ops/social-queue/..."`
    ].join('\n');
  }

  return [
    `URGENT FLAGSHIP LOCAL BREAKING RESET (CLAIMED FROM ONLINE CLOUD HANDOFF: ${eventUid})!`,
    `Working directory: /Users/dztb/Desktop/AGY-reset.`,
    ``,
    `Cloud ALREADY inserted the D1 record (ID #${task.resetId}, scope=${scope}), broadcasted subscriber emails (${task.emailCount ?? 0} sent), and purged edge cache so timers reset immediately.`,
    `CRITICAL: NEVER pass --notify to ops-live-update.mjs (subscriber emails were ALREADY sent by Cloud).`,
    ``,
    `Verified Official Reset Tweet:`,
    `- Event UID: ${eventUid}`,
    `- Author: ${author}`,
    `- Official URL: ${sourceUrl}`,
    `- Exact UTC: ${resetAt} | Kind: ${eventKind} | Scope: ${scope}`,
    `- Verbatim Text: ${verbatimText}`,
    ``,
    `Complete the flagship local 5-step combo immediately (NO PR / NO git edits / NO built-in browser):`,
    `1. Hot-update the 5-locale (en, zh, zh-Hant, ja, ko) top watch banner via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs banner --file /Users/dztb/Desktop/AGY-reset/ops/social-queue/_live-banner.json. ALSO refine summary_en and summary_zh (zero relative words like "just now"/"刚刚") in ${RESET_PAYLOAD_PATH} and backfill D1 via: node /Users/dztb/Desktop/AGY-reset/scripts/ops-live-update.mjs reset --file ${RESET_PAYLOAD_PATH} --update (NEVER pass --notify).`,
    `2. Render 2x Retina social & Douyin bundle (x-shot.png, douyin-01-cover.png, douyin-02-guide.png, copy.md; 0 URLs in Douyin caption; fan-group <= 200 chars; no TikTok) into /Users/dztb/Desktop/AGY-reset/ops/social-queue/YYYY-MM-DD-reset-${shortId}/ via node /Users/dztb/Desktop/AGY-reset/scripts/ops-render-social.mjs.`,
    `3. Write <=280 char, 0-URL main tweet to <dir>/x-post.txt and publish WITH x-shot.png via official X API v2: node /Users/dztb/Desktop/AGY-reset/scripts/ops-x-api-post.mjs post --text-file <dir>/x-post.txt --image <dir>/x-shot.png (if X API fails, fall back cleanly to free text-only x-poster.mjs post). Immediately post the 1st FREE self-reply containing https://reset-antigravity.com and ${sourceUrl} via node /Users/dztb/.gemini/config/tools/x-chrome-poster/x-poster.mjs reply --url <xUrl> --text "...".`,
    `4. Record fingerprint reset:${eventUid} via node /Users/dztb/Desktop/AGY-reset/scripts/ops-news-check.mjs --record-post --channel breaking --slug reset-${shortId} --title "..." --x-url <xUrl> --source-url ${sourceUrl} --douyin-path "ops/social-queue/..." --fingerprint "reset:${eventUid}", and send the Chinese breaking war-room report email to zixiagdai@gmail.com via node /Users/dztb/.gemini/config/tools/x-chrome-poster/send-ops-notify.mjs.`,
    `5. Mark flagship local completion in Cloud D1 (cancels 10-min safety takeover): node /Users/dztb/Desktop/AGY-reset/scripts/mac-ops-heartbeat.mjs --complete ${eventUid} --x-url <xUrl> --douyin-path "ops/social-queue/..."`
  ].join('\n');
}

function escapeXml(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function buildLaunchdPlistXml({
  nodeBin = process.execPath,
  scriptPath = __filename,
  workDir = ROOT_DIR,
  logPath = LOG_PATH
} = {}) {
  const pathEnv = '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${escapeXml(LAUNCHD_LABEL)}</string>
  <key>ProgramArguments</key>
  <array>
    <string>${escapeXml(nodeBin)}</string>
    <string>${escapeXml(scriptPath)}</string>
    <string>--once</string>
  </array>
  <key>WorkingDirectory</key>
  <string>${escapeXml(workDir)}</string>
  <key>EnvironmentVariables</key>
  <dict>
    <key>PATH</key>
    <string>${escapeXml(pathEnv)}</string>
  </dict>
  <key>StartInterval</key>
  <integer>60</integer>
  <key>RunAtLoad</key>
  <true/>
  <key>StandardOutPath</key>
  <string>${escapeXml(logPath)}</string>
  <key>StandardErrorPath</key>
  <string>${escapeXml(logPath)}</string>
</dict>
</plist>
`;
}

function appendLog(entry) {
  try {
    fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
    const prev = fs.existsSync(LOG_PATH)
      ? fs.readFileSync(LOG_PATH, 'utf8').trim().split('\n').filter(Boolean)
      : [];
    prev.push(JSON.stringify(entry));
    fs.writeFileSync(LOG_PATH, prev.slice(-300).join('\n') + '\n', 'utf8');
  } catch {
    // Non-fatal
  }
}

async function apiPost(urlPath, adminToken, body = {}) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 10000);
  try {
    const res = await fetch(`${AGY_BASE_URL}${urlPath}`, {
      method: 'POST',
      signal: controller.signal,
      headers: {
        Authorization: `Bearer ${adminToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json'
      },
      body: JSON.stringify(body)
    });
    const json = await res.json().catch(() => ({}));
    return { ok: res.ok, status: res.status, data: json };
  } finally {
    clearTimeout(timer);
  }
}

function parseCliArgs(argv) {
  const opts = {
    mode: 'once',
    dryRun: false,
    eventUid: '',
    xUrl: '',
    douyinPath: ''
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--once') opts.mode = 'once';
    else if (a === '--dry-run') opts.dryRun = true;
    else if (a === '--install-launchd') opts.mode = 'install-launchd';
    else if (a === '--complete' && argv[i + 1]) {
      opts.mode = 'complete';
      opts.eventUid = argv[++i];
    } else if (a === '--catchup-done' && argv[i + 1]) {
      opts.mode = 'catchup-done';
      opts.eventUid = argv[++i];
    } else if (a === '--x-url' && argv[i + 1]) {
      opts.xUrl = argv[++i];
    } else if (a === '--douyin-path' && argv[i + 1]) {
      opts.douyinPath = argv[++i];
    }
  }
  return opts;
}

async function runInstallLaunchd(dryRun) {
  const xml = buildLaunchdPlistXml();
  if (dryRun) {
    console.log(JSON.stringify({ ok: true, dryRun: true, plistPath: LAUNCHD_PLIST_PATH, xml }, null, 2));
    return;
  }
  fs.mkdirSync(path.dirname(LAUNCHD_PLIST_PATH), { recursive: true });
  fs.mkdirSync(path.dirname(LOG_PATH), { recursive: true });
  fs.writeFileSync(LAUNCHD_PLIST_PATH, xml, 'utf8');

  const uid = process.getuid ? process.getuid() : '';
  const target = uid !== '' ? `gui/${uid}` : '';
  let loaded = false;
  let loadError = null;
  if (process.platform === 'darwin' && target) {
    try {
      execFileSync('launchctl', ['bootout', `${target}/${LAUNCHD_LABEL}`], { stdio: 'ignore' });
    } catch {
      // Not loaded yet
    }
    try {
      execFileSync('launchctl', ['bootstrap', target, LAUNCHD_PLIST_PATH], { stdio: 'pipe' });
      loaded = true;
    } catch (err) {
      loadError = err?.message || String(err);
    }
  }
  console.log(JSON.stringify({
    ok: loaded || process.platform !== 'darwin',
    label: LAUNCHD_LABEL,
    plistPath: LAUNCHD_PLIST_PATH,
    loaded,
    loadError,
    manualCommand: target ? `launchctl bootstrap ${target} "${LAUNCHD_PLIST_PATH}"` : null
  }, null, 2));
}

async function runAction(opts) {
  const adminToken = loadAdminToken();
  if (!adminToken) {
    throw new Error('Missing ADMIN_TOKEN in env or .dev.vars');
  }
  const action = opts.mode === 'complete' ? 'complete' : 'catchup_done';
  const payload = {
    action,
    eventUid: opts.eventUid
  };
  if (opts.xUrl) payload.xUrl = opts.xUrl;
  if (opts.douyinPath) payload.douyinPath = opts.douyinPath;

  const res = await apiPost('/api/admin/cloud-dispatch/action', adminToken, payload);
  if (!res.ok) {
    throw new Error(`POST /api/admin/cloud-dispatch/action failed (HTTP ${res.status}): ${JSON.stringify(res.data)}`);
  }
  console.log(JSON.stringify({ ok: true, action, eventUid: opts.eventUid, status: res.data?.dispatch?.status }, null, 2));
}

async function runOnce(dryRun) {
  const nowIso = new Date().toISOString();
  const adminToken = loadAdminToken();
  if (!adminToken) {
    const out = { at: nowIso, ok: false, skipped: true, reason: 'missing_admin_token' };
    if (dryRun) console.log(JSON.stringify(out, null, 2));
    else appendLog(out);
    return;
  }

  if (dryRun) {
    console.log(JSON.stringify({
      at: nowIso,
      ok: true,
      dryRun: true,
      endpoint: `${AGY_BASE_URL}/api/admin/mac-heartbeat`,
      tokenConfigured: true,
      launchdPlistPath: LAUNCHD_PLIST_PATH
    }, null, 2));
    return;
  }

  let hbRes;
  try {
    hbRes = await apiPost('/api/admin/mac-heartbeat', adminToken, {});
  } catch (err) {
    appendLog({ at: nowIso, action: 'heartbeat_error', error: (err?.message || String(err)).slice(0, 200) });
    return;
  }

  if (!hbRes.ok) {
    appendLog({ at: nowIso, action: 'heartbeat_http_error', status: hbRes.status });
    return;
  }

  const pendingTask = hbRes.data?.pendingTask || null;
  const decision = selectPendingAction(pendingTask);
  if (!decision) {
    // Only log heartbeat once per 10 minutes while idle to keep log tiny
    if (new Date().getUTCMinutes() % 10 === 0) {
      appendLog({ at: nowIso, action: 'alive_idle' });
    }
    return;
  }

  // Atomically claim or start_catchup so concurrent heartbeat/sentinel runs never double-fire
  let actionRes;
  try {
    actionRes = await apiPost('/api/admin/cloud-dispatch/action', adminToken, {
      action: decision.action,
      eventUid: pendingTask.eventUid
    });
  } catch (err) {
    appendLog({
      at: nowIso,
      action: 'claim_error',
      eventUid: pendingTask.eventUid,
      error: (err?.message || String(err)).slice(0, 200)
    });
    return;
  }

  if (!actionRes.ok) {
    appendLog({
      at: nowIso,
      action: 'claim_skipped',
      eventUid: pendingTask.eventUid,
      status: actionRes.status
    });
    return;
  }

  const task = actionRes.data?.dispatch || pendingTask;
  const prompt = buildHeartbeatAgentPrompt(task, decision.mode);
  const agentRun = spawnAgentApiWithCaffeinate(
    ['new-conversation', '--model=flash', '--', prompt],
    { timeout: 30000 }
  );

  appendLog({
    at: nowIso,
    action: decision.mode === 'flagship' ? 'launched_flagship' : 'launched_catchup',
    eventUid: task.eventUid,
    exitStatus: agentRun.status,
    stderr: agentRun.status !== 0 ? String(agentRun.stderr || '').slice(0, 200) : undefined
  });
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.mode === 'install-launchd') {
    await runInstallLaunchd(opts.dryRun);
  } else if (opts.mode === 'complete' || opts.mode === 'catchup-done') {
    await runAction(opts);
  } else {
    await runOnce(opts.dryRun);
  }
}

const isDirectRun = process.argv[1] && path.resolve(process.argv[1]) === __filename;
if (isDirectRun) {
  main().catch((err) => {
    console.error(JSON.stringify({ ok: false, error: err?.message || String(err) }));
    process.exitCode = 1;
  });
}

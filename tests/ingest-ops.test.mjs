import test from 'node:test';
import assert from 'node:assert/strict';
import { generateResetSummary, getFallbackSummary, generateWatchBannerCopy, getFallbackWatchBannerCopy } from '../workers/ingest/src/summarizer.ts';
import { evaluateAndTriggerAlerts, isAlertInCooldown } from '../workers/ingest/src/alerts.ts';
import { fetchSocialDataTweets, fetchConfiguredRssFeeds } from '../workers/ingest/src/sources.ts';
import { updateLiveWatchBanner } from '../workers/ingest/src/dispatchers/banner.ts';
import { assertZeroUrlCloudTweet, buildCloudBreakingTweetText, postTweetToX } from '../workers/ingest/src/dispatchers/x.ts';
import { sendCloudBreakingOpsReport } from '../workers/ingest/src/dispatchers/ops-report.ts';
import { dispatchEmailNotifications } from '../workers/ingest/src/dispatchers/resend.ts';
import {
  isMacOnline,
  dispatchPublishedReset,
  checkPendingCloudTakeover,
  MAC_HEARTBEAT_KV_KEY,
  CLOUD_DISPATCH_LATEST_KEY,
  MAC_ONLINE_TTL_MS,
  MAC_CLAIM_GRACE_MS,
  MAC_COMPLETE_GRACE_MS
} from '../workers/ingest/src/dispatchers/index.ts';

test('Summarizer - Smooth fallback when AI is unavailable or unconfigured', async () => {
  const env = { DB: {} };
  const rawText = "Resetting Gemini quota on Antigravity for all users as legacy models retire.";
  const author = "@_mohansolo";

  const summary = await generateResetSummary(env, rawText, author);

  assert.ok(summary.summary_en, 'Should return English summary');
  assert.ok(summary.summary_zh, 'Should return Chinese summary');
  assert.match(summary.summary_en, /@_mohansolo/);
  assert.match(summary.summary_zh, /@_mohansolo/);
});

test('Summarizer - Graceful degradation on AI runtime error or timeout', async () => {
  // Mock AI binding that throws
  const env = {
    DB: {},
    AI: {
      run: async () => {
        throw new Error('AI inference service overloaded');
      }
    }
  };

  const rawText = "Celebrating a week of relentless shipping by resetting everyone's Gemini quota.";
  const summary = await generateResetSummary(env, rawText, '@_mohansolo');

  assert.ok(summary.summary_en.length > 0);
  assert.ok(summary.summary_zh.length > 0);
  assert.equal(summary.summary_en, 'Google Antigravity global quota reset confirmed via @_mohansolo.');
  assert.equal(summary.summary_zh, '通过 @_mohansolo 确认 Google Antigravity 全球配额已重置。');
});

test('Summarizer - Valid JSON parsing from Workers AI response', async () => {
  const mockAiResponse = JSON.stringify({
    summary_en: "Reset Gemini quota for all users and retired legacy models to focus capacity on Neon.",
    summary_zh: "面向全员重置 Gemini 配额，下线旧版模型并将算力集中于 Neon。"
  });

  const env = {
    DB: {},
    AI: {
      run: async () => {
        return { response: `\`\`\`json\n${mockAiResponse}\n\`\`\`` };
      }
    }
  };

  const rawText = "Resetting Gemini quota on Antigravity for all users as legacy models retire.";
  const summary = await generateResetSummary(env, rawText, '@_mohansolo');

  assert.equal(summary.summary_en, "Reset Gemini quota for all users and retired legacy models to focus capacity on Neon.");
  assert.equal(summary.summary_zh, "面向全员重置 Gemini 配额，下线旧版模型并将算力集中于 Neon。");
  assert.ok(summary.summary_en.length <= 140, 'English summary should be <= 140 chars');
  assert.ok(summary.summary_zh.length <= 40, 'Chinese summary should be <= 40 chars');
});

test('Sources - fetchSocialDataTweets returns unconfigured when key is missing', async () => {
  const env = { DB: {} };
  const res = await fetchSocialDataTweets(env);

  assert.equal(res.status, 'unconfigured');
  assert.equal(res.candidates.length, 0);
});

test('Sources - fetchConfiguredRssFeeds returns unconfigured when env var is missing', async () => {
  const env = { DB: {} };
  const res = await fetchConfiguredRssFeeds(env);

  assert.equal(res.status, 'unconfigured');
  assert.equal(res.candidates.length, 0);
});

test('Alerts - Triggers alert when SocialData returns 401 Unauthorized', async () => {
  const mockDbLogs = [];
  const handler = {
    first: async () => null, // not in cooldown
    run: async () => {
      mockDbLogs.push({ recorded: true });
      return { success: true };
    },
    all: async () => ({ results: [] }),
    bind: (...args) => {
      mockDbLogs.push({ boundArgs: args });
      return handler;
    }
  };
  const mockDb = {
    prepare: () => handler
  };

  const env = {
    DB: mockDb,
    ADMIN_ALERT_EMAIL: 'admin@reset-antigravity.com',
    RESEND_API_KEY: 'test_key'
  };

  const sourcesStatus = {
    socialdata: '401',
    rss: 'unconfigured',
    org: 'ok',
    online: 'ok'
  };

  const evalResult = await evaluateAndTriggerAlerts(env, sourcesStatus, ['SocialData 401']);

  assert.equal(evalResult.shouldAlert, true);
  assert.equal(evalResult.isAuthFailure, true);
  assert.equal(evalResult.cooldownActive, false);
  assert.match(evalResult.reason, /SocialData API Key 鉴权失败/);

  // Check alert was logged to DB
  assert.ok(mockDbLogs.length >= 1);
});

test('Alerts - 6-hour cooldown suppresses duplicate alarm emails', async () => {
  const handler = {
    first: async () => ({ id: 123 }), // active alert found in last 6 hours
    run: async () => ({ success: true }),
    all: async () => ({ results: [] }),
    bind: () => handler
  };
  const mockDb = {
    prepare: () => handler
  };

  const env = {
    DB: mockDb,
    ADMIN_ALERT_EMAIL: 'admin@reset-antigravity.com',
    RESEND_API_KEY: 'test_key'
  };

  const sourcesStatus = {
    socialdata: '401',
    rss: 'unconfigured',
    org: 'ok',
    online: 'ok'
  };

  const evalResult = await evaluateAndTriggerAlerts(env, sourcesStatus, ['SocialData 401 duplicate']);

  assert.equal(evalResult.shouldAlert, true);
  assert.equal(evalResult.cooldownActive, true, 'Cooldown must be active to suppress spam');
  assert.equal(evalResult.alertSent, false, 'No new email should be sent during cooldown');
});

test('Alerts - Normal cycle with healthy sources triggers no alert', async () => {
  const mockDb = {
    prepare: () => ({
      bind: () => ({
        first: async () => null,
        run: async () => ({ success: true }),
        all: async () => ({ results: [] })
      })
    })
  };

  const env = { DB: mockDb };
  const sourcesStatus = {
    socialdata: 'ok',
    rss: 'ok',
    org: 'ok',
    online: 'ok'
  };

  const evalResult = await evaluateAndTriggerAlerts(env, sourcesStatus, []);
  assert.equal(evalResult.shouldAlert, false);
});

function createKvMockDb(initial = {}) {
  const kv = new Map(Object.entries(initial));
  const resets = new Map();
  return {
    kv,
    resets,
    prepare(sql) {
      return {
        _args: [],
        bind(...args) {
          this._args = args;
          return this;
        },
        async first() {
          if (sql.includes('FROM system_kv WHERE key = ?')) {
            const val = kv.get(this._args[0]);
            return val !== undefined ? { value: val } : null;
          }
          if (sql.includes('FROM resets WHERE id = ?')) {
            return resets.get(this._args[0]) || null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO system_kv')) {
            kv.set(this._args[0], this._args[1]);
          }
          return { success: true, meta: { changes: 1 } };
        }
      };
    }
  };
}

const SAMPLE_RESET = {
  id: 71,
  event_uid: 'x-status-2139131737057951781',
  reset_at: '2027-01-01T22:48:43.917Z',
  status: 'published',
  event_kind: 'confirmed',
  confidence: 'high',
  scope: 'global',
  source_type: 'x_rss',
  source_url: 'https://x.com/_mohansolo/status/2139131737057951781',
  source_author: '@_mohansolo',
  summary_en: 'New Year 2027 Gemini quota reset confirmed with weekly refresh unchanged.',
  summary_zh: '确认开启 2027 年首轮全员 Gemini 配额重置，原有周刷新不变。',
  created_at: '2027-01-01 22:50:59'
};

test('Watch Banner - Workers AI 5-locale copy validates fields and falls back per locale on error/relative words', async () => {
  const fb = getFallbackWatchBannerCopy(SAMPLE_RESET);
  for (const loc of ['en', 'zh', 'zh-Hant', 'ja', 'ko']) {
    assert.ok(fb.tag[loc]?.length > 0);
    assert.ok(fb.body[loc]?.length > 0);
  }

  const envWithPartialAi = {
    DB: {},
    AI: {
      run: async () => ({
        response: JSON.stringify({
          tag: { en: '⚡ 2027 RESET LIVE', zh: '⚡ 2027 重置生效' },
          body: {
            en: 'Global reset just now via @_mohansolo!', // relative word -> must fallback
            zh: '@_mohansolo 于 01/02 06:48 HKT（22:48 UTC）官宣全量重置。'
          }
        })
      })
    }
  };
  const aiRes = await generateWatchBannerCopy(envWithPartialAi, 'Resetting Gemini quota', SAMPLE_RESET);
  assert.equal(aiRes.source, 'ai');
  assert.equal(aiRes.copy.body.en, fb.body.en, 'Relative word "just now" must trigger per-locale fallback');
  assert.equal(aiRes.copy.body.zh, '@_mohansolo 于 01/02 06:48 HKT（22:48 UTC）官宣全量重置。');
  assert.equal(aiRes.copy.body.ja, fb.body.ja);

  const envThrowing = { DB: {}, AI: { run: async () => { throw new Error('boom'); } } };
  const errRes = await generateWatchBannerCopy(envThrowing, 'Resetting quota', SAMPLE_RESET);
  assert.equal(errRes.source, 'fallback');
  assert.deepEqual(errRes.copy, fb);
});

test('Watch Banner - updateLiveWatchBanner calls admin API first and falls back to D1 system_kv', async () => {
  const origFetch = globalThis.fetch;
  try {
    // 1. Primary path: PUT /api/admin/watch-banner
    let capturedUrl = '';
    let capturedBody = null;
    globalThis.fetch = async (url, init) => {
      capturedUrl = String(url);
      capturedBody = JSON.parse(init.body);
      return new Response(JSON.stringify({ success: true }), { status: 200 });
    };
    const db1 = createKvMockDb();
    const r1 = await updateLiveWatchBanner(
      { DB: db1, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      SAMPLE_RESET,
      'Resetting Gemini quota'
    );
    assert.equal(r1.ok, true);
    assert.equal(r1.via, 'admin_api');
    assert.equal(r1.cachePurged, true);
    assert.equal(capturedUrl, 'https://reset-antigravity.com/api/admin/watch-banner');
    assert.equal(capturedBody.items.length, 1);
    assert.equal(capturedBody.ctaHref, SAMPLE_RESET.source_url);

    // 2. Fallback path: HTTP 500 -> direct D1 system_kv write
    globalThis.fetch = async () => new Response('fail', { status: 500 });
    const db2 = createKvMockDb();
    const r2 = await updateLiveWatchBanner(
      { DB: db2, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      SAMPLE_RESET,
      'Resetting Gemini quota'
    );
    assert.equal(r2.ok, true);
    assert.equal(r2.via, 'd1_fallback');
    assert.ok(db2.kv.has('watch_banner_override'));
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('X Dispatcher - strict zero-URL and bare-domain cost guard + D1 OAuth2 refresh rotation', async () => {
  const built = buildCloudBreakingTweetText({
    ...SAMPLE_RESET,
    summary_en: 'Reset live! Visit https://reset-antigravity.com or reset-antigravity.com for details.'
  });
  assert.ok(!built.includes('reset-antigravity.com'));
  assert.ok(!built.includes('https://'));
  assertZeroUrlCloudTweet(built);

  assert.throws(() => assertZeroUrlCloudTweet('Check reset-antigravity.com now'), /URL_COST_GUARD/);
  assert.throws(() => assertZeroUrlCloudTweet('Go to https://x.com/_mohansolo'), /URL_COST_GUARD/);

  const origFetch = globalThis.fetch;
  try {
    const calls = [];
    globalThis.fetch = async (url, init) => {
      calls.push({ url: String(url), auth: init?.headers?.Authorization });
      if (String(url).includes('/2/oauth2/token')) {
        return new Response(
          JSON.stringify({ access_token: 'new_acc', refresh_token: 'new_ref', expires_in: 7200 }),
          { status: 200 }
        );
      }
      return new Response(JSON.stringify({ data: { id: '2139999999999999999' } }), { status: 201 });
    };
    const db = createKvMockDb({
      x_oauth2_access_token: 'expired_acc',
      x_oauth2_refresh_token: 'old_ref',
      x_oauth2_expires_at: new Date(Date.now() - 60_000).toISOString(),
      x_oauth2_username: 'Antigravity_res'
    });
    const res = await postTweetToX(
      { DB: db, X_CLIENT_ID: 'cid', X_CLIENT_SECRET: 'csec' },
      SAMPLE_RESET
    );
    assert.equal(res.ok, true);
    assert.equal(res.tweetId, '2139999999999999999');
    assert.equal(res.xUrl, 'https://x.com/Antigravity_res/status/2139999999999999999');
    assert.equal(db.kv.get('x_oauth2_access_token'), 'new_acc');
    assert.equal(db.kv.get('x_oauth2_refresh_token'), 'new_ref');
    assert.ok(db.kv.get('x_oauth2_expires_at'));
    assert.equal(calls.filter((c) => c.url.includes('/2/oauth2/token')).length, 1);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Ops Report - uses /api/admin/ops-notify and falls back to direct email API', async () => {
  const origFetch = globalThis.fetch;
  try {
    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/admin/ops-notify')) {
        return new Response(JSON.stringify({ success: true }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    };
    const okApi = await sendCloudBreakingOpsReport(
      { DB: {}, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      SAMPLE_RESET,
      { emailCount: 42, telegram: false, banner: null, cachePurged: true, xResult: { ok: true, xUrl: 'https://x.com/Antigravity_res/status/123' }, takeoverReason: 'mac_offline' }
    );
    assert.equal(okApi.ok, true);
    assert.equal(okApi.via, 'admin_api');

    globalThis.fetch = async (url) => {
      if (String(url).includes('/api/admin/ops-notify')) return new Response('down', { status: 502 });
      if (String(url).includes('api.resend.com/emails')) return new Response(JSON.stringify({ id: 'em_1' }), { status: 200 });
      return new Response('no', { status: 500 });
    };
    const okFallback = await sendCloudBreakingOpsReport(
      { DB: {}, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok', RESEND_API_KEY: 're_test' },
      SAMPLE_RESET,
      { emailCount: 42, telegram: false, banner: null, cachePurged: true, xResult: { ok: false, error: 'err' }, takeoverReason: 'mac_claim_timeout' }
    );
    assert.equal(okFallback.ok, true);
    assert.equal(okFallback.via, 'direct_email');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Mac-Online-First - defers banner/X/ops-email when Mac heartbeat is fresh, takes over when offline or timed out', async () => {
  const origFetch = globalThis.fetch;
  const nowMs = Date.parse('2027-01-02T08:00:00.000Z');
  try {
    const calledUrls = [];
    globalThis.fetch = async (url) => {
      const u = String(url);
      calledUrls.push(u);
      if (u.includes('/api/admin/purge-cache')) return new Response(JSON.stringify({ purged: true }), { status: 200 });
      if (u.includes('/api/admin/watch-banner')) return new Response(JSON.stringify({ success: true }), { status: 200 });
      if (u.includes('/api/admin/ops-notify')) return new Response(JSON.stringify({ success: true }), { status: 200 });
      if (u.includes('/2/tweets')) return new Response(JSON.stringify({ data: { id: '2140000000000000001' } }), { status: 201 });
      return new Response('{}', { status: 200 });
    };

    // 1. Fresh heartbeat (60s old) -> ONLINE -> defer to Mac
    const onlineDb = createKvMockDb({
      [MAC_HEARTBEAT_KV_KEY]: new Date(nowMs - 60_000).toISOString(),
      x_oauth2_access_token: 'acc_tok',
      x_oauth2_expires_at: new Date(nowMs + 3600_000).toISOString()
    });
    const onlineStatus = await isMacOnline(onlineDb, nowMs, MAC_ONLINE_TTL_MS);
    assert.equal(onlineStatus.online, true);

    const deferred = await dispatchPublishedReset(
      { DB: onlineDb, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      SAMPLE_RESET,
      'Resetting Gemini quota',
      nowMs
    );
    assert.equal(deferred.deferredToMac, true);
    assert.equal(deferred.receipt.status, 'awaiting_mac');
    assert.equal(deferred.cachePurged, true);
    assert.ok(!calledUrls.some((u) => u.includes('/2/tweets')), 'Must NOT post X tweet while Mac is online');
    assert.ok(!calledUrls.some((u) => u.includes('/api/admin/watch-banner')), 'Must NOT overwrite banner while Mac is online');
    assert.ok(!calledUrls.some((u) => u.includes('/api/admin/ops-notify')), 'Must NOT send cloud ops email while Mac is online');

    // 2. Timeout safety net: before deadline -> no takeover
    const noTakeover = await checkPendingCloudTakeover(
      { DB: onlineDb, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      nowMs + MAC_CLAIM_GRACE_MS - 10_000
    );
    assert.equal(noTakeover.takenOver, false);

    // After 5m claim deadline -> Cloud automatically takes over!
    const timedOut = await checkPendingCloudTakeover(
      { DB: onlineDb, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      nowMs + MAC_CLAIM_GRACE_MS + 10_000
    );
    assert.equal(timedOut.takenOver, true);
    assert.equal(timedOut.reason, 'mac_claim_timeout');
    const afterReceipt = JSON.parse(onlineDb.kv.get(CLOUD_DISPATCH_LATEST_KEY));
    assert.equal(afterReceipt.status, 'cloud_taken_over');
    assert.equal(afterReceipt.xPosted, true);
    assert.equal(afterReceipt.bannerUpdated, true);
    assert.equal(afterReceipt.opsEmailSent, true);
    assert.equal(afterReceipt.macCatchupDone, false);

    // 3. Stale heartbeat (10m old) -> OFFLINE -> Cloud takes over immediately
    calledUrls.length = 0;
    const offlineDb = createKvMockDb({
      [MAC_HEARTBEAT_KV_KEY]: new Date(nowMs - 10 * 60_000).toISOString(),
      x_oauth2_access_token: 'acc_tok',
      x_oauth2_expires_at: new Date(nowMs + 3600_000).toISOString()
    });
    const immediate = await dispatchPublishedReset(
      { DB: offlineDb, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      SAMPLE_RESET,
      'Resetting Gemini quota',
      nowMs
    );
    assert.equal(immediate.deferredToMac, false);
    assert.equal(immediate.receipt.status, 'cloud_taken_over');
    assert.equal(immediate.receipt.takeoverReason, 'mac_offline');
    assert.equal(immediate.receipt.xPosted, true);
    assert.equal(immediate.receipt.bannerUpdated, true);
    assert.equal(immediate.receipt.opsEmailSent, true);

    // 4. Claimed timeout (10m after claim) -> Cloud automatically takes over!
    const claimedDb = createKvMockDb({
      x_oauth2_access_token: 'acc_tok',
      x_oauth2_expires_at: new Date(nowMs + 3600_000).toISOString(),
      [CLOUD_DISPATCH_LATEST_KEY]: JSON.stringify({
        ...immediate.receipt,
        status: 'mac_claimed',
        completeDeadlineAt: new Date(nowMs + MAC_COMPLETE_GRACE_MS).toISOString(),
        xPosted: false,
        xUrl: null
      })
    });
    const claimTimedOut = await checkPendingCloudTakeover(
      { DB: claimedDb, APP_URL: 'https://reset-antigravity.com', ADMIN_TOKEN: 'tok' },
      nowMs + MAC_COMPLETE_GRACE_MS + 5_000
    );
    assert.equal(claimTimedOut.takenOver, true);
    assert.equal(claimTimedOut.reason, 'mac_complete_timeout');
  } finally {
    globalThis.fetch = origFetch;
  }
});

function createEmailMockDb(subscribers) {
  const logs = [];
  return {
    logs,
    prepare(sql) {
      let args = [];
      return {
        bind(...vals) {
          args = vals;
          return this;
        },
        async all() {
          if (sql.includes('FROM subscribers WHERE status = "active"')) {
            return { results: subscribers };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO ingest_logs')) {
            logs.push({ source: args[0], status: args[1], detail: args[2] });
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  };
}

test('dispatchEmailNotifications - 115 subscribers route through Brevo primary and log ok receipt', async () => {
  const subs = Array.from({ length: 115 }, (_, i) => ({
    email: `sub${i}@example.com`,
    locale: i < 95 ? 'zh' : 'en',
    unsub_token_hash: `tok_${String(i).padStart(4, '0')}_abcdef`
  }));
  const db = createEmailMockDb(subs);
  const origFetch = globalThis.fetch;
  let brevoCalls = 0;
  let resendCalls = 0;

  globalThis.fetch = async (url) => {
    const u = String(url);
    if (u === 'https://api.brevo.com/v3/smtp/email') {
      brevoCalls++;
      return new Response(JSON.stringify({ messageId: 'ok' }), { status: 201 });
    }
    if (u.startsWith('https://api.resend.com/')) {
      resendCalls++;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const res = await dispatchEmailNotifications(
      { DB: db, BREVO_API_KEY: 'xkeysib_ok', RESEND_API_KEY: 're_ok' },
      SAMPLE_RESET
    );
    assert.equal(res.success, true);
    assert.equal(res.totalActive, 115);
    assert.equal(res.count, 115);
    assert.equal(res.brevoSent, 115);
    assert.equal(res.resendSent, 0);
    assert.equal(res.failed, 0);
    assert.deepEqual(res.providersUsed, ['brevo']);
    assert.equal(brevoCalls, 3); // 50 + 45 (zh) + 20 (en)
    assert.equal(resendCalls, 0);
    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].source, 'reset_email');
    assert.equal(db.logs[0].status, 'ok');
    const detail = JSON.parse(db.logs[0].detail);
    assert.equal(detail.brevoSent, 115);
    assert.equal(detail.resendSent, 0);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('dispatchEmailNotifications - Brevo 429 on 3rd batch fails over remaining recipients to Resend', async () => {
  const subs = Array.from({ length: 115 }, (_, i) => ({
    email: `sub${i}@example.com`,
    locale: 'zh',
    unsub_token_hash: `tok_${String(i).padStart(4, '0')}_abcdef`
  }));
  const db = createEmailMockDb(subs);
  const origFetch = globalThis.fetch;
  let brevoCalls = 0;
  let resendRecipients = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://api.brevo.com/v3/smtp/email') {
      brevoCalls++;
      if (brevoCalls <= 2) {
        return new Response(JSON.stringify({ messageId: 'ok' }), { status: 201 });
      }
      return new Response('quota exceeded', { status: 429 });
    }
    if (u === 'https://api.resend.com/emails/batch') {
      const payload = JSON.parse(String(init?.body || '[]'));
      resendRecipients += Array.isArray(payload) ? payload.length : 0;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const res = await dispatchEmailNotifications(
      { DB: db, BREVO_API_KEY: 'xkeysib_ok', RESEND_API_KEY: 're_ok' },
      SAMPLE_RESET
    );
    assert.equal(res.success, true);
    assert.equal(res.count, 115);
    assert.equal(res.brevoSent, 100);
    assert.equal(res.resendSent, 15);
    assert.equal(resendRecipients, 15);
    assert.equal(res.failed, 0);
    assert.deepEqual(res.providersUsed.sort(), ['brevo', 'resend']);
    assert.match(res.error || '', /Brevo \(429\)/);
    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].status, 'ok');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('dispatchEmailNotifications - surfaces Brevo 400 error without silently swallowing when Resend absent', async () => {
  const subs = [{ email: 'only@example.com', locale: 'en', unsub_token_hash: 'tok_only_abcdef' }];
  const db = createEmailMockDb(subs);
  const origFetch = globalThis.fetch;

  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://api.brevo.com/v3/smtp/email');
    return new Response('invalid sender payload', { status: 400 });
  };

  try {
    const res = await dispatchEmailNotifications(
      { DB: db, BREVO_API_KEY: 'xkeysib_bad' },
      SAMPLE_RESET
    );
    assert.equal(res.success, false);
    assert.equal(res.count, 0);
    assert.equal(res.failed, 1);
    assert.match(res.error || '', /Brevo \(400\)/);
    assert.match(res.error || '', /invalid sender payload/);
    assert.equal(db.logs.length, 1);
    assert.equal(db.logs[0].source, 'reset_email');
    assert.equal(db.logs[0].status, 'error');
  } finally {
    globalThis.fetch = origFetch;
  }
});

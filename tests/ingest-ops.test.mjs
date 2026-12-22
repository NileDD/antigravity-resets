import test from 'node:test';
import assert from 'node:assert/strict';
import { generateResetSummary, getFallbackSummary } from '../workers/ingest/src/summarizer.ts';
import { evaluateAndTriggerAlerts, isAlertInCooldown } from '../workers/ingest/src/alerts.ts';
import { fetchSocialDataTweets, fetchConfiguredRssFeeds } from '../workers/ingest/src/sources.ts';
import ingestWorker from '../workers/ingest/src/index.ts';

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

test('Ingest /post-x - enforces Bearer auth, uploads media via X API v2 with OAuth2 refresh retry, and surfaces missing media.write scope', async () => {
  const prevFetch = globalThis.fetch;
  const calls = [];
  let mediaFailWith403 = false;
  let firstUploadReturns401 = true;

  globalThis.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input.url;
    calls.push({ url: u, method: init?.method || 'GET', auth: init?.headers?.Authorization || init?.headers?.authorization });

    if (u === 'https://api.x.com/2/oauth2/token') {
      return new Response(
        JSON.stringify({ access_token: 'fresh_access_tok', refresh_token: 'fresh_refresh_tok' }),
        { status: 200 }
      );
    }
    if (u === 'https://api.x.com/2/media/upload') {
      if (mediaFailWith403) {
        return new Response(JSON.stringify({ title: 'Forbidden', detail: 'Missing media.write scope' }), { status: 403 });
      }
      if (firstUploadReturns401) {
        firstUploadReturns401 = false;
        return new Response('Unauthorized', { status: 401 });
      }
      return new Response(JSON.stringify({ data: { id: '9988776655', expires_after_secs: 86400 } }), { status: 200 });
    }
    if (u === 'https://api.x.com/2/tweets') {
      const payload = JSON.parse(String(init?.body || '{}'));
      assert.deepEqual(payload.media, { media_ids: ['9988776655'] });
      return new Response(JSON.stringify({ data: { id: '2135999999999999999' } }), { status: 201 });
    }
    return prevFetch(input, init);
  };

  try {
    const kv = new Map([
      ['x_oauth2_access_token', 'stale_access_tok'],
      ['x_oauth2_refresh_token', 'old_refresh_tok']
    ]);
    const mockDb = {
      prepare(sql) {
        let bound = [];
        return {
          bind(...args) {
            bound = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM system_kv')) {
              const v = kv.get(bound[0]);
              return v ? { value: v } : null;
            }
            return null;
          },
          async run() {
            if (sql.includes('INSERT INTO system_kv')) {
              kv.set(bound[0], bound[1]);
            }
            return { success: true };
          }
        };
      }
    };

    const env = {
      DB: mockDb,
      ADMIN_TOKEN: 'adm-secret',
      X_CLIENT_ID: 'cid_123',
      X_CLIENT_SECRET: 'csec_456',
      X_OAUTH2_ACCESS_TOKEN: 'stale_access_tok',
      X_OAUTH2_REFRESH_TOKEN: 'old_refresh_tok'
    };
    const ctx = { waitUntil() {}, passThroughOnException() {} };

    // 1. Unauthorized rejected
    const unauth = await ingestWorker.fetch(
      new Request('https://antigravity-resets-ingest.zixiagdai.workers.dev/post-x', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text: 'hello' })
      }),
      env,
      ctx
    );
    assert.equal(unauth.status, 401);

    // 2. Authorized multipart upload triggers 401 -> refresh -> media upload -> tweet with media_ids
    const form = new FormData();
    form.append('text', 'Intel update with custom card');
    form.append('media', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'x-card.png');

    const okRes = await ingestWorker.fetch(
      new Request('https://antigravity-resets-ingest.zixiagdai.workers.dev/post-x', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm-secret' },
        body: form
      }),
      env,
      ctx
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.success, true);
    assert.equal(okBody.mediaId, '9988776655');
    assert.equal(okBody.url, 'https://x.com/Antigravity_res/status/2135999999999999999');
    assert.equal(kv.get('x_oauth2_access_token'), 'fresh_access_tok');
    assert.equal(kv.get('x_oauth2_refresh_token'), 'fresh_refresh_tok');

    // 3. Missing media.write scope returns honest 403 + code
    mediaFailWith403 = true;
    const form2 = new FormData();
    form2.append('text', 'Should fail honestly');
    form2.append('media', new Blob([new Uint8Array([137, 80, 78, 71])], { type: 'image/png' }), 'x-card.png');
    const forbiddenRes = await ingestWorker.fetch(
      new Request('https://antigravity-resets-ingest.zixiagdai.workers.dev/post-x', {
        method: 'POST',
        headers: { Authorization: 'Bearer adm-secret' },
        body: form2
      }),
      env,
      ctx
    );
    assert.equal(forbiddenRes.status, 403);
    const forbiddenBody = await forbiddenRes.json();
    assert.equal(forbiddenBody.code, 'missing_media_write_scope');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

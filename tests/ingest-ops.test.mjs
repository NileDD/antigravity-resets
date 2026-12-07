import test from 'node:test';
import assert from 'node:assert/strict';
import { generateResetSummary, getFallbackSummary } from '../workers/ingest/src/summarizer.ts';
import { evaluateAndTriggerAlerts, isAlertInCooldown } from '../workers/ingest/src/alerts.ts';
import { fetchSocialDataTweets, fetchConfiguredRssFeeds } from '../workers/ingest/src/sources.ts';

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

import test from 'node:test';
import assert from 'node:assert/strict';
import {
  NEW_YEAR_2027_SEND_AT_UTC,
  NEW_YEAR_EMAIL_KV_KEY,
  DEFAULT_CHAT_URL,
  buildNewYearCareEmailTemplate,
  normalizeNewYearLocale,
  sendNewYearBroadcast,
  maybeDispatchScheduledNewYearEmail
} from '../src/api/newyear-email.ts';
import worker from '../src/api/index.ts';

function createMemoryD1(subscribers = []) {
  const kv = new Map();
  const logs = [];
  return {
    kv,
    logs,
    prepare(sql) {
      let args = [];
      const stmt = {
        bind(...values) {
          args = values;
          return stmt;
        },
        async first() {
          if (sql.includes('FROM system_kv WHERE key = ?')) {
            const val = kv.get(args[0]);
            return val !== undefined ? { value: val } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes('GROUP BY locale')) {
            const counts = new Map();
            for (const s of subscribers) {
              if (s.status !== 'active') continue;
              const loc = s.locale || 'en';
              counts.set(loc, (counts.get(loc) || 0) + 1);
            }
            return {
              results: Array.from(counts.entries()).map(([locale, cnt]) => ({ locale, cnt }))
            };
          }
          if (sql.includes('FROM subscribers WHERE status = "active"')) {
            return {
              results: subscribers.filter((s) => s.status === 'active')
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT OR IGNORE INTO system_kv')) {
            const [key, value] = args;
            if (kv.has(key)) {
              return { meta: { changes: 0 } };
            }
            kv.set(key, value);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO system_kv') && sql.includes('ON CONFLICT')) {
            const [key, value] = args;
            kv.set(key, value);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('UPDATE system_kv SET value = ?')) {
            const [value, key] = args;
            kv.set(key, value);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('DELETE FROM system_kv WHERE key = ?')) {
            kv.delete(args[0]);
            return { meta: { changes: 1 } };
          }
          if (sql.includes('INSERT INTO ingest_logs')) {
            logs.push({ source: args[0], status: args[1], detail: args[2] });
            return { meta: { changes: 1 } };
          }
          return { meta: { changes: 0 } };
        }
      };
      return stmt;
    }
  };
}

test('New Year email templates render all 5 locales with Starlight palette and required links', () => {
  const locales = ['zh', 'zh-Hant', 'en', 'ja', 'ko'];
  for (const loc of locales) {
    assert.equal(normalizeNewYearLocale(loc), loc);
    const tpl = buildNewYearCareEmailTemplate(loc, {
      appUrl: 'https://reset-antigravity.com',
      chatUrl: DEFAULT_CHAT_URL
    });
    assert.ok(tpl.subject.length > 8, `subject present for ${loc}`);
    assert.ok(tpl.templateHtml.includes('#131024'), `starlight violet card bg for ${loc}`);
    assert.ok(tpl.templateHtml.includes('#8b5cf6'), `violet gradient for ${loc}`);
    assert.ok(tpl.templateHtml.includes('#fbbf24'), `champagne gold accent for ${loc}`);
    assert.ok(tpl.templateHtml.includes('chat.whersmyfeature.com'), `chat domain label for ${loc}`);
    assert.ok(tpl.templateHtml.includes('{{params.CHAT_URL}}'), `CHAT_URL placeholder for ${loc}`);
    assert.ok(tpl.templateHtml.includes('{{params.UNSUB_URL}}'), `UNSUB_URL placeholder for ${loc}`);
    assert.ok(tpl.templateHtml.includes('{{params.DASH_URL}}'), `DASH_URL placeholder for ${loc}`);
    assert.ok(tpl.templateHtml.includes('{{params.SUPPORT_URL}}'), `SUPPORT_URL placeholder for ${loc}`);
  }
});

test('105-subscriber broadcast uses Brevo primary and fails over from Brevo 429 to Resend with 100% delivery', async () => {
  const locales = ['zh', 'zh-Hant', 'en', 'ja', 'ko'];
  const subs = Array.from({ length: 105 }, (_, i) => ({
    email: `user${i}@example.com`,
    locale: locales[i % locales.length],
    unsub_token_hash: `tok_${String(i).padStart(4, '0')}_abcdef123456`,
    status: 'active'
  }));
  const db = createMemoryD1(subs);
  const prevFetch = globalThis.fetch;
  let brevoCalls = 0;
  let brevoSentTotal = 0;
  let resendSentTotal = 0;

  globalThis.fetch = async (url, init) => {
    const u = String(url);
    if (u === 'https://api.brevo.com/v3/smtp/email') {
      brevoCalls++;
      if (brevoCalls <= 2) {
        const payload = JSON.parse(String(init?.body || '{}'));
        if (Array.isArray(payload.messageVersions)) {
          brevoSentTotal += payload.messageVersions.length;
        }
        return new Response(JSON.stringify({ messageId: 'brevo-ok' }), { status: 201 });
      }
      return new Response('Daily email sending quota exceeded', { status: 429 });
    }
    if (u === 'https://api.resend.com/emails/batch') {
      const payload = JSON.parse(String(init?.body || '[]'));
      resendSentTotal += Array.isArray(payload) ? payload.length : 0;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    if (u === 'https://api.resend.com/emails') {
      return new Response(JSON.stringify({ id: 'ops-confirm-ok' }), { status: 200 });
    }
    throw new Error(`Unexpected fetch: ${u}`);
  };

  try {
    const res = await sendNewYearBroadcast(
      {
        DB: db,
        APP_URL: 'https://reset-antigravity.com',
        RESEND_API_KEY: 're_test_key',
        BREVO_API_KEY: 'xkeysib_test_key'
      },
      { chatUrl: DEFAULT_CHAT_URL, triggerSource: 'unit_test' }
    );
    assert.equal(res.ok, true);
    assert.equal(res.totalActive, 105);
    assert.equal(res.sent, 105);
    assert.equal(res.failed, 0);
    assert.equal(brevoCalls, 3);
    assert.equal(brevoSentTotal, 42);
    assert.equal(resendSentTotal, 63);
    assert.equal(res.brevoSent, 42);
    assert.equal(res.resendSent, 63);
    assert.deepEqual(res.providersUsed.sort(), ['brevo', 'resend']);

    // Second call without force must be blocked by atomic D1 system_kv lock
    const dup = await sendNewYearBroadcast(
      { DB: db, RESEND_API_KEY: 're_test_key', BREVO_API_KEY: 'xkeysib_test_key' },
      { chatUrl: DEFAULT_CHAT_URL }
    );
    assert.equal(dup.ok, false);
    assert.equal(dup.skipped, true);
    assert.equal(dup.reason, 'already_dispatched');

    // Status stored in system_kv
    const stored = JSON.parse(db.kv.get(NEW_YEAR_EMAIL_KV_KEY));
    assert.equal(stored.status, 'sent');
    assert.equal(stored.sent, 105);
    assert.equal(stored.brevoSent, 42);
    assert.equal(stored.resendSent, 63);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('maybeDispatchScheduledNewYearEmail triggers strictly once at 2026-12-31T16:00:00Z', async () => {
  const subs = [{ email: 'a@example.com', locale: 'zh', unsub_token_hash: 'tok_1_abcdef123456', status: 'active' }];
  const db = createMemoryD1(subs);
  const prevFetch = globalThis.fetch;
  let sendCount = 0;

  globalThis.fetch = async (url) => {
    if (String(url) === 'https://api.resend.com/emails/batch') {
      sendCount++;
      return new Response(JSON.stringify({ data: [] }), { status: 200 });
    }
    return new Response(JSON.stringify({ id: 'ok' }), { status: 200 });
  };

  try {
    const env = { DB: db, RESEND_API_KEY: 're_test_key' };
    const midnightMs = Date.parse(NEW_YEAR_2027_SEND_AT_UTC);

    const before = await maybeDispatchScheduledNewYearEmail(env, midnightMs - 60_000);
    assert.equal(before.triggered, false);
    assert.equal(before.reason, 'outside_window');
    assert.equal(sendCount, 0);

    const atMidnight = await maybeDispatchScheduledNewYearEmail(env, midnightMs);
    assert.equal(atMidnight.triggered, true);
    assert.equal(atMidnight.result?.sent, 1);
    assert.equal(sendCount, 1);

    const twoMinsLater = await maybeDispatchScheduledNewYearEmail(env, midnightMs + 120_000);
    assert.equal(twoMinsLater.triggered, false);
    assert.equal(twoMinsLater.reason, 'already_sent');
    assert.equal(sendCount, 1);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Admin /api/admin/newyear-email enforces auth, confirm guard, and supports test mode', async () => {
  const subs = [{ email: 'z@example.com', locale: 'zh', unsub_token_hash: 'tok_z_abcdef123456', status: 'active' }];
  const db = createMemoryD1(subs);
  const env = { DB: db, ADMIN_TOKEN: 'secret-tok', BREVO_API_KEY: 'xkeysib_test' };
  const ctx = { waitUntil() {} };

  // 401 without token
  const unauthRes = await worker.fetch(new Request('https://reset-antigravity.com/api/admin/newyear-email'), env, ctx);
  assert.equal(unauthRes.status, 401);

  // GET status with token
  const statusRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/newyear-email', {
      headers: { Authorization: 'Bearer secret-tok' }
    }),
    env,
    ctx
  );
  assert.equal(statusRes.status, 200);
  const statusJson = await statusRes.json();
  assert.equal(statusJson.scheduledUtc, NEW_YEAR_2027_SEND_AT_UTC);
  assert.equal(statusJson.chatUrl, DEFAULT_CHAT_URL);
  assert.equal(statusJson.totalActive, 1);

  // POST broadcast without confirm: true must fail with 400
  const guardRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/newyear-email', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret-tok', 'Content-Type': 'application/json' },
      body: JSON.stringify({ mode: 'broadcast' })
    }),
    env,
    ctx
  );
  assert.equal(guardRes.status, 400);

  // POST test mode dispatches via mocked Brevo
  const prevFetch = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.equal(String(url), 'https://api.brevo.com/v3/smtp/email');
    return new Response(JSON.stringify({ messageId: 'preview-123' }), { status: 201 });
  };
  try {
    const testRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/newyear-email', {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ mode: 'test', to: 'zixiagdai@gmail.com', locale: 'zh' })
      }),
      env,
      ctx
    );
    assert.equal(testRes.status, 200);
    const json = await testRes.json();
    assert.equal(json.success, true);
    assert.equal(json.provider, 'brevo');
    assert.equal(json.id, 'preview-123');
  } finally {
    globalThis.fetch = prevFetch;
  }
});

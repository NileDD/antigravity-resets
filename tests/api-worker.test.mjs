import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import worker from '../src/api/index.ts';
import { handleGetResets, purgeResetsEdgeCache } from '../src/api/resets.ts';
import { resolveIpHashSalt } from '../src/api/types.ts';

function createFakeCache() {
  const store = new Map();
  return {
    store,
    async match(req) {
      const key = typeof req === 'string' ? req : req.url;
      const val = store.get(key);
      return val ? val.clone() : undefined;
    },
    async put(req, res) {
      const key = typeof req === 'string' ? req : req.url;
      store.set(key, res.clone());
    },
    async delete(req) {
      const key = typeof req === 'string' ? req : req.url;
      return store.delete(key);
    }
  };
}

function createFakeDb(queries = []) {
  return {
    prepare(sql) {
      queries.push(sql);
      return {
        bind() {
          return this;
        },
        async first() {
          if (sql.includes('FROM tap_rate_limits')) return { hits: 0 };
          return null;
        },
        async all() {
          if (sql.includes('ORDER BY reset_at DESC')) {
            return {
              results: [
                {
                  id: 1,
                  event_uid: 'x-status-2129336314948681895',
                  reset_at: '2026-12-05T22:05:13Z',
                  status: 'published',
                  event_kind: 'confirmed',
                  confidence: 'high',
                  scope: 'global',
                  source_type: 'x_rss',
                  source_url: 'https://x.com/_mohansolo/status/2129336314948681895',
                  source_author: '@_mohansolo',
                  summary_en: 'Reset confirmed.',
                  summary_zh: '重置已确认。',
                  notified_at: null,
                  created_at: '2026-12-05 22:05:13'
                }
              ]
            };
          }
          if (sql.includes('ORDER BY reset_at ASC')) {
            return {
              results: [
                { reset_at: '2026-12-01T06:19:52Z' },
                { reset_at: '2026-12-05T22:05:13Z' }
              ]
            };
          }
          return { results: [] };
        },
        async run() {
          return { meta: { changes: 0 } };
        }
      };
    }
  };
}

test('API Worker - handleGetResets caches in edge cache and skips D1 on cache hit', async () => {
  const prevCaches = globalThis.caches;
  const fakeCache = createFakeCache();
  globalThis.caches = { default: fakeCache };

  try {
    const queries = [];
    const env = { DB: createFakeDb(queries), IP_HASH_SALT: 'test-salt' };
    const req1 = new Request('https://reset-antigravity.com/api/resets?limit=50');
    const res1 = await handleGetResets(req1, env);
    assert.equal(res1.status, 200);
    assert.match(res1.headers.get('Cache-Control') || '', /s-maxage=120/);
    const body1 = await res1.json();
    assert.equal(body1.items.length, 1);
    assert.ok(queries.length >= 4, 'first request queries D1');

    // Second request must serve from edge cache with zero D1 queries
    const hitQueries = [];
    const envHit = { DB: createFakeDb(hitQueries), IP_HASH_SALT: 'test-salt' };
    const req2 = new Request('https://reset-antigravity.com/api/resets?limit=50');
    const res2 = await handleGetResets(req2, envHit);
    assert.equal(res2.status, 200);
    const body2 = await res2.json();
    assert.equal(body2.items[0].event_uid, 'x-status-2129336314948681895');
    assert.equal(hitQueries.length, 0, 'edge cache hit must not touch D1');

    // Purge clears cached key
    await purgeResetsEdgeCache('https://reset-antigravity.com');
    const afterPurgeQueries = [];
    await handleGetResets(
      new Request('https://reset-antigravity.com/api/resets?limit=50'),
      { DB: createFakeDb(afterPurgeQueries), IP_HASH_SALT: 'test-salt' }
    );
    assert.ok(afterPurgeQueries.length > 0, 'purged cache should re-query D1');
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('API Worker - HEAD /api/resets and HEAD /feed.xml return 200 with empty body and do not log pageviews', async () => {
  const queries = [];
  const env = { DB: createFakeDb(queries), IP_HASH_SALT: 'test-salt' };
  const waitUntilPromises = [];
  const ctx = {
    waitUntil(p) {
      waitUntilPromises.push(p);
    },
    passThroughOnException() {}
  };

  const headResets = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets?limit=1', {
      method: 'HEAD',
      headers: { 'X-Agy-Pageview': '1', 'User-Agent': 'Mozilla/5.0' }
    }),
    env,
    ctx
  );
  await Promise.all(waitUntilPromises);

  assert.equal(headResets.status, 200);
  assert.equal(await headResets.text(), '');
  assert.equal(headResets.headers.get('Content-Type'), 'application/json');
  assert.ok(
    !queries.some((sql) => sql.includes('daily_visits')),
    'HEAD request must not record a pageview'
  );

  const headFeed = await worker.fetch(
    new Request('https://reset-antigravity.com/feed.xml', { method: 'HEAD' }),
    env,
    ctx
  );
  assert.equal(headFeed.status, 200);
  assert.equal(await headFeed.text(), '');
  assert.match(headFeed.headers.get('Content-Type') || '', /xml/);
});

test('Security - resolveIpHashSalt fails closed in production if no secret is set', () => {
  assert.throws(
    () => resolveIpHashSalt({ DB: {}, ENVIRONMENT: 'production' }, 'tap'),
    /Missing IP_HASH_SALT or ADMIN_TOKEN/
  );
  assert.equal(
    resolveIpHashSalt({ DB: {}, ENVIRONMENT: 'production', IP_HASH_SALT: 'abc' }, 'tap'),
    'tap:abc'
  );
  assert.equal(
    resolveIpHashSalt({ DB: {}, ENVIRONMENT: 'production', ADMIN_TOKEN: 'adm' }, 'tap'),
    'tap:adm'
  );
  assert.equal(resolveIpHashSalt({ DB: {} }, 'tap'), 'dev-tap-salt');
});

test('API Worker - POST /api/pageview returns 204 and records real browser subpage visits', async () => {
  const queries = [];
  const env = { DB: createFakeDb(queries), IP_HASH_SALT: 'test-salt' };
  const waitUntilPromises = [];
  const ctx = {
    waitUntil(p) {
      waitUntilPromises.push(p);
    },
    passThroughOnException() {}
  };

  const res = await worker.fetch(
    new Request('https://reset-antigravity.com/api/pageview', {
      method: 'POST',
      headers: {
        'X-Agy-Pageview': '1',
        'X-Agy-Ref': 'www.google.com',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/125.0.0.0 Safari/537.36'
      }
    }),
    env,
    ctx
  );
  await Promise.all(waitUntilPromises);

  assert.equal(res.status, 204);
  assert.ok(queries.some((sql) => sql.includes('daily_visits')), 'subpage POST /api/pageview should update daily_visits');
});

test('API Worker - /zh-Hant/ normalizes via 301 redirect to lowercase /zh-hant/ with trailing slash', async () => {
  const env = { DB: createFakeDb([]), IP_HASH_SALT: 'test-salt' };
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const res = await worker.fetch(new Request('https://reset-antigravity.com/zh-Hant/guide'), env, ctx);
  assert.equal(res.status, 301);
  assert.equal(res.headers.get('Location'), 'https://reset-antigravity.com/zh-hant/guide/');
});

test('API Worker - non-trailing-slash pages and workers.dev host permanently 301 redirect to canonical URLs', async () => {
  const env = { DB: createFakeDb([]), IP_HASH_SALT: 'test-salt' };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const noSlashGuide = await worker.fetch(new Request('https://reset-antigravity.com/guide'), env, ctx);
  assert.equal(noSlashGuide.status, 301);
  assert.equal(noSlashGuide.headers.get('Location'), 'https://reset-antigravity.com/guide/');

  const noSlashZh = await worker.fetch(new Request('https://reset-antigravity.com/zh'), env, ctx);
  assert.equal(noSlashZh.status, 301);
  assert.equal(noSlashZh.headers.get('Location'), 'https://reset-antigravity.com/zh/');

  const workersDev = await worker.fetch(new Request('https://antigravity-resets-web.demo.workers.dev/ja/'), env, ctx);
  assert.equal(workersDev.status, 301);
  assert.equal(workersDev.headers.get('Location'), 'https://reset-antigravity.com/ja/');

  const httpApex = await worker.fetch(new Request('http://reset-antigravity.com/'), env, ctx);
  assert.equal(httpApex.status, 301);
  assert.equal(httpApex.headers.get('Location'), 'https://reset-antigravity.com/');

  // Single-hop combined redirect: http + www + missing trailing slash -> canonical https apex with slash
  const singleHop = await worker.fetch(new Request('http://www.reset-antigravity.com/zh/terms'), env, ctx);
  assert.equal(singleHop.status, 301);
  assert.equal(singleHop.headers.get('Location'), 'https://reset-antigravity.com/zh/terms/');

  const wwwHome = await worker.fetch(new Request('https://www.reset-antigravity.com/zh/'), env, ctx);
  assert.equal(wwwHome.status, 301);
  assert.equal(wwwHome.headers.get('Location'), 'https://reset-antigravity.com/zh/');

  const httpFeed = await worker.fetch(new Request('http://reset-antigravity.com/zh/feed.xml'), env, ctx);
  assert.equal(httpFeed.status, 301);
  assert.equal(httpFeed.headers.get('Location'), 'https://reset-antigravity.com/zh/feed.xml');

  // Local dev http://localhost should never redirect to https
  const localDev = await worker.fetch(new Request('http://localhost:8787/'), env, ctx);
  assert.equal(localDev.status, 200);

  // Unknown paths should not receive a wasted trailing-slash 301 redirect
  const fakeAssets = {
    async fetch() {
      return new Response('Not Found', { status: 404 });
    }
  };
  const unknownRes = await worker.fetch(
    new Request('https://reset-antigravity.com/does-not-exist'),
    { ...env, ASSETS: fakeAssets },
    ctx
  );
  assert.equal(unknownRes.status, 404);
});

test('SEO - RSS feeds send X-Robots-Tag noindex and canonical Link header, and wrangler.toml runs Worker first', async () => {
  const env = { DB: createFakeDb([]), IP_HASH_SALT: 'test-salt' };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const feedRes = await worker.fetch(new Request('https://reset-antigravity.com/feed.xml'), env, ctx);
  assert.equal(feedRes.status, 200);
  assert.equal(feedRes.headers.get('X-Robots-Tag'), 'noindex, follow');
  assert.equal(feedRes.headers.get('Link'), '<https://reset-antigravity.com/feed.xml>; rel="canonical"');

  const zhFeedRes = await worker.fetch(new Request('https://reset-antigravity.com/zh/feed.xml'), env, ctx);
  assert.equal(zhFeedRes.status, 200);
  assert.equal(zhFeedRes.headers.get('X-Robots-Tag'), 'noindex, follow');
  assert.equal(zhFeedRes.headers.get('Link'), '<https://reset-antigravity.com/zh/feed.xml>; rel="canonical"');

  const wranglerToml = fs.readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  assert.match(wranglerToml, /^\s*run_worker_first\s*=\s*true\s*$/m);
});

test('Cache - static assets receive long Cache-Control while HTML stays revalidated', async () => {
  const env = {
    DB: createFakeDb([]),
    IP_HASH_SALT: 'test-salt',
    ASSETS: {
      async fetch(req) {
        return new Response('asset-body', {
          status: 200,
          headers: { 'Cache-Control': 'public, max-age=0, must-revalidate' }
        });
      }
    }
  };
  const ctx = { waitUntil() {}, passThroughOnException() {} };

  const astroJs = await worker.fetch(new Request('https://reset-antigravity.com/_astro/index.abc123.js'), env, ctx);
  assert.equal(astroJs.headers.get('Cache-Control'), 'public, max-age=31536000, immutable');

  const img = await worker.fetch(new Request('https://reset-antigravity.com/saint-varun.jpg'), env, ctx);
  assert.equal(img.headers.get('Cache-Control'), 'public, max-age=604800, stale-while-revalidate=86400');

  const html = await worker.fetch(new Request('https://reset-antigravity.com/zh/'), env, ctx);
  assert.equal(html.headers.get('Cache-Control'), 'public, max-age=0, must-revalidate');
});

test('Cache - /feed.xml and /api/badge.svg cache in edge cache and skip D1 on hit', async () => {
  const prevCaches = globalThis.caches;
  const fakeCache = createFakeCache();
  globalThis.caches = { default: fakeCache };

  try {
    const ctx = { waitUntil() {}, passThroughOnException() {} };
    const q1 = [];
    const res1 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/badge.svg'),
      { DB: createFakeDb(q1), IP_HASH_SALT: 'test-salt' },
      ctx
    );
    assert.equal(res1.status, 200);
    assert.ok(q1.length > 0, 'first badge call queries D1');

    const q2 = [];
    const res2 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/badge.svg'),
      { DB: createFakeDb(q2), IP_HASH_SALT: 'test-salt' },
      ctx
    );
    assert.equal(res2.status, 200);
    assert.equal(q2.length, 0, 'cached badge call skips D1');

    const f1 = [];
    await worker.fetch(
      new Request('https://reset-antigravity.com/feed.xml'),
      { DB: createFakeDb(f1), IP_HASH_SALT: 'test-salt' },
      ctx
    );
    assert.ok(f1.length > 0, 'first feed call queries D1');

    const f2 = [];
    await worker.fetch(
      new Request('https://reset-antigravity.com/feed.xml'),
      { DB: createFakeDb(f2), IP_HASH_SALT: 'test-salt' },
      ctx
    );
    assert.equal(f2.length, 0, 'cached feed call skips D1');
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('Subscribe & Analytics - active subscriber dedupes without email & X-Agy-Path writes daily_page_views', async () => {
  const queries = [];
  const bindings = [];
  const db = {
    prepare(sql) {
      queries.push(sql);
      return {
        bind(...args) {
          bindings.push({ sql, args });
          return this;
        },
        async first() {
          if (sql.includes('FROM subscribers WHERE email = ?')) {
            return { status: 'active', unsub_token_hash: 'abcdef1234567890abcd' };
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          return { meta: { changes: 1 } };
        }
      };
    }
  };

  const waitUntilPromises = [];
  const ctx = {
    waitUntil(p) {
      waitUntilPromises.push(p);
    },
    passThroughOnException() {}
  };

  // Already-active subscriber returns alreadyActive=true even without RESEND_API_KEY
  const subRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/subscribe', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: 'active@example.com', locale: 'zh' })
    }),
    { DB: db, IP_HASH_SALT: 'test-salt' },
    ctx
  );
  assert.equal(subRes.status, 200);
  const subBody = await subRes.json();
  assert.equal(subBody.alreadyActive, true);
  assert.equal(subBody.sid, 'abcdef1234567890');

  // X-Agy-Path writes normalized path + locale into daily_page_views
  const pvRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/pageview', {
      method: 'POST',
      headers: {
        'X-Agy-Pageview': '1',
        'X-Agy-Path': '/ja/guide',
        'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/125.0.0.0 Safari/537.36'
      }
    }),
    { DB: db, IP_HASH_SALT: 'test-salt' },
    ctx
  );
  await Promise.all(waitUntilPromises);
  assert.equal(pvRes.status, 204);
  const pathInsert = bindings.find((b) => b.sql.includes('INSERT INTO daily_page_views'));
  assert.ok(pathInsert, 'daily_page_views should be updated');
  assert.equal(pathInsert.args[1], '/ja/guide/');
  assert.equal(pathInsert.args[2], 'ja');
});

test('Admin Resend - enforces Bearer auth, single-resend limit (409), pending-only guard (400), and stale_pending batch', async () => {
  const prevFetch = globalThis.fetch;
  let resendCalls = 0;
  globalThis.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u === 'https://api.resend.com/emails') {
      resendCalls++;
      return new Response(JSON.stringify({ id: `re_${resendCalls}` }), { status: 200 });
    }
    return prevFetch(input, init);
  };

  try {
    const rows = new Map([
      [1, { id: 1, email: 'p1@example.com', locale: 'zh', status: 'pending', resend_count: 0 }],
      [2, { id: 2, email: 'p2@example.com', locale: 'ja', status: 'pending', resend_count: 1 }],
      [3, { id: 3, email: 'act@example.com', locale: 'en', status: 'active', resend_count: 0 }],
      [4, { id: 4, email: 'stale@example.com', locale: 'ko', status: 'pending', resend_count: 0 }],
    ]);

    const db = {
      prepare(sql) {
        let bound = [];
        return {
          bind(...args) {
            bound = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM subscribers') && sql.includes('WHERE id = ?')) {
              return rows.get(Number(bound[0])) || null;
            }
            return null;
          },
          async all() {
            if (sql.includes("created_at <= datetime('now', '-1 hour')")) {
              const eligible = [...rows.values()].filter((r) => r.status === 'pending' && r.resend_count === 0);
              return { results: eligible };
            }
            return { results: [] };
          },
          async run() {
            if (sql.includes('SET resend_count = COALESCE(resend_count, 0) + 1')) {
              const id = Number(bound[0]);
              const r = rows.get(id);
              if (r) r.resend_count += 1;
            }
            return { meta: { changes: 1 } };
          }
        };
      }
    };

    const env = { DB: db, ADMIN_TOKEN: 'secret-adm', RESEND_API_KEY: 're_test_key', IP_HASH_SALT: 'salt' };
    const ctx = { waitUntil() {}, passThroughOnException() {} };

    // 1. Unauthorized rejected
    const unauth = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/subscribers/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 1 })
      }),
      env,
      ctx
    );
    assert.equal(unauth.status, 401);

    // 2. Single resend succeeds once, then second attempt returns 409
    const ok1 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/subscribers/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ id: 1 })
      }),
      env,
      ctx
    );
    assert.equal(ok1.status, 200);
    assert.equal(resendCalls, 1);

    const dup1 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/subscribers/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ id: 1 })
      }),
      env,
      ctx
    );
    assert.equal(dup1.status, 409);
    assert.equal(resendCalls, 1);

    // 3. Active subscriber rejected with 400
    const actRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/subscribers/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ id: 3 })
      }),
      env,
      ctx
    );
    assert.equal(actRes.status, 400);

    // 4. stale_pending batch sends only to remaining un-resent pending row (#4)
    const batchRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/subscribers/resend', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ mode: 'stale_pending' })
      }),
      env,
      ctx
    );
    assert.equal(batchRes.status, 200);
    const batchBody = await batchRes.json();
    assert.equal(batchBody.sent, 1);
    assert.equal(resendCalls, 2);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('Admin Watch Banner - enforces Bearer auth, validates inputs, updates system_kv + purges cache, filters expired, and clears', async () => {
  const prevCaches = globalThis.caches;
  const fakeCache = createFakeCache();
  globalThis.caches = { default: fakeCache };

  try {
    const kv = new Map();
    const db = {
      prepare(sql) {
        let bound = [];
        return {
          bind(...args) {
            bound = args;
            return this;
          },
          async first() {
            if (sql.includes('FROM tap_rate_limits')) return { hits: 0 };
            if (sql.includes('FROM system_kv WHERE key = ?')) {
              const val = kv.get(bound[0]);
              return val ? { value: val, updated_at: '2026-12-22 10:00:00' } : null;
            }
            return null;
          },
          async all() {
            if (sql.includes('ORDER BY reset_at DESC')) return { results: [] };
            if (sql.includes('ORDER BY reset_at ASC')) return { results: [] };
            return { results: [] };
          },
          async run() {
            if (sql.includes('INSERT INTO system_kv')) {
              kv.set(bound[0], bound[1]);
              return { meta: { changes: 1 } };
            }
            if (sql.includes('DELETE FROM system_kv WHERE key = ?')) {
              kv.delete(bound[0]);
              return { meta: { changes: 1 } };
            }
            return { meta: { changes: 0 } };
          }
        };
      }
    };

    const env = { DB: db, ADMIN_TOKEN: 'secret-adm', IP_HASH_SALT: 'salt' };
    const ctx = { waitUntil() {}, passThroughOnException() {} };

    // 1. Unauthorized rejected
    const unauth = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: 'test-1', body: { en: 'Hello' } })
      }),
      env,
      ctx
    );
    assert.equal(unauth.status, 401);

    // 2. Rejects unsafe javascript: href
    const badHref = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ id: 'bad-href', body: { en: 'Hello' }, ctaHref: 'javascript:alert(1)' })
      }),
      env,
      ctx
    );
    assert.equal(badHref.status, 400);

    // Warm edge cache first (watchBanner should be null initially)
    const beforeRes = await worker.fetch(new Request('https://reset-antigravity.com/api/resets?limit=50'), env, ctx);
    const beforeBody = await beforeRes.json();
    assert.equal(beforeBody.watchBanner, null);
    assert.ok(fakeCache.store.size > 0, 'edge cache should be populated');

    // 3. Valid PUT stores 5-locale watchBanner and purges edge cache
    const futureIso = new Date(Date.now() + 7 * 24 * 3600 * 1000).toISOString();
    const putRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({
          id: 'mobile-app-2026-12-22',
          tag: { en: 'OFFICIAL LAUNCH', zh: '官方重磅发布', 'zh-Hant': '官方重磅發布', ja: '公式リリース', ko: '공식 출시' },
          body: {
            en: 'Antigravity Mobile App is now live on Android & iOS.',
            zh: 'Antigravity 手机 App 正式登陆 Android & iOS！',
            'zh-Hant': 'Antigravity 手機 App 正式登陸 Android & iOS！',
            ja: 'Antigravity モバイルアプリが Android・iOS で公式リリース！',
            ko: 'Antigravity 모바일 앱이 Android 및 iOS에 공식 출시되었습니다!'
          },
          ctaLabel: { en: 'Announcement →', zh: '查看官宣 →', 'zh-Hant': '查看官宣 →', ja: '公式発表 →', ko: '공식 발표 →' },
          ctaHref: 'https://x.com/_mohansolo/status/2135072489416048738',
          expiresAt: futureIso
        })
      }),
      env,
      ctx
    );
    assert.equal(putRes.status, 200);
    const putBody = await putRes.json();
    assert.equal(putBody.success, true);
    assert.equal(putBody.watchBanner.id, 'mobile-app-2026-12-22');
    assert.equal(putBody.watchBanner.body.zh, 'Antigravity 手机 App 正式登陆 Android & iOS！');

    // Public /api/resets immediately sees the new watchBanner (cache was purged)
    const afterRes = await worker.fetch(new Request('https://reset-antigravity.com/api/resets?limit=50'), env, ctx);
    const afterBody = await afterRes.json();
    assert.equal(afterBody.watchBanner.id, 'mobile-app-2026-12-22');
    assert.equal(afterBody.watchBanner.ctaHref, 'https://x.com/_mohansolo/status/2135072489416048738');

    // 4. Expired banner is automatically filtered out from /api/resets
    const expiredIso = new Date(Date.now() - 60 * 1000).toISOString();
    const expPut = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({
          id: 'expired-banner',
          body: { en: 'Old news' },
          expiresAt: expiredIso
        })
      }),
      env,
      ctx
    );
    assert.equal(expPut.status, 200);
    const expPutBody = await expPut.json();
    assert.equal(expPutBody.watchBanner, null);

    const expRes = await worker.fetch(new Request('https://reset-antigravity.com/api/resets?limit=50'), env, ctx);
    const expBody = await expRes.json();
    assert.equal(expBody.watchBanner, null);

    // 5. Multi-item carousel payload stores all items, mirrors primary item, and validates every item's href
    const badItemHref = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({
          id: 'carousel-bad',
          items: [
            { body: { en: 'Valid item 1' }, ctaHref: '#subscribe' },
            { body: { en: 'Bad item 2' }, ctaHref: 'javascript:evil()' }
          ]
        })
      }),
      env,
      ctx
    );
    assert.equal(badItemHref.status, 400);

    const carouselPut = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({
          id: 'holiday-and-neon2-2026-12-24',
          rotateMs: 6500,
          expiresAt: futureIso,
          items: [
            {
              id: 'holiday-243',
              tag: { en: '2.43.0 WATCH', zh: '2.43.0 实测拆包' },
              body: { en: 'Holiday reset UI verified in 2.43.0.', zh: '2.43.0 客户端实锤圣诞重置彩蛋。' },
              ctaLabel: { en: 'Get Alert →', zh: '订阅提醒 →' },
              ctaHref: '#subscribe'
            },
            {
              id: 'gcp-neon2',
              tag: { en: 'GCP LEAK', zh: 'GCP 配额曝光' },
              body: { en: 'gemini-4-neon-2-qcd spotted in Google Cloud quotas.', zh: 'Google Cloud 配额表曝光 gemini-4-neon-2-qcd。' },
              ctaLabel: { en: 'Track Updates →', zh: '关注动态 →' },
              ctaHref: '#subscribe'
            }
          ]
        })
      }),
      env,
      ctx
    );
    assert.equal(carouselPut.status, 200);
    const carouselPutBody = await carouselPut.json();
    assert.equal(carouselPutBody.watchBanner.items.length, 2);
    assert.equal(carouselPutBody.watchBanner.rotateMs, 6500);
    assert.equal(carouselPutBody.watchBanner.items[1].tag.zh, 'GCP 配额曝光');
    assert.equal(carouselPutBody.watchBanner.body.en, 'Holiday reset UI verified in 2.43.0.');

    const carouselPublicRes = await worker.fetch(new Request('https://reset-antigravity.com/api/resets?limit=50'), env, ctx);
    const carouselPublicBody = await carouselPublicRes.json();
    assert.equal(carouselPublicBody.watchBanner.items.length, 2);
    assert.equal(carouselPublicBody.watchBanner.items[1].id, 'gcp-neon2');

    // 6. { clear: true } removes KV entry and purges cache
    const clearRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/watch-banner', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ clear: true })
      }),
      env,
      ctx
    );
    assert.equal(clearRes.status, 200);
    const clearBody = await clearRes.json();
    assert.equal(clearBody.cleared, true);
    assert.equal(kv.has('watch_banner_override'), false);
  } finally {
    globalThis.caches = prevCaches;
  }
});

test('Admin Ops Notify - enforces Bearer auth, honest 503/502 errors, default recipient, and HTML escaping', async () => {
  const prevFetch = globalThis.fetch;
  let lastMailPayload = null;
  let nextStatus = 200;

  globalThis.fetch = async (input, init) => {
    const u = typeof input === 'string' ? input : input.url;
    if (u === 'https://api.resend.com/emails') {
      lastMailPayload = JSON.parse(String(init?.body || '{}'));
      if (nextStatus >= 400) {
        return new Response('rate limited', { status: nextStatus });
      }
      return new Response(JSON.stringify({ id: 're_ops_123' }), { status: 200 });
    }
    return prevFetch(input, init);
  };

  try {
    const ctx = { waitUntil() {}, passThroughOnException() {} };
    const baseEnv = { DB: createFakeDb([]), ADMIN_TOKEN: 'secret-adm', IP_HASH_SALT: 'salt' };

    // 1. Unauthorized rejected
    const unauth = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/ops-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: 'Test' })
      }),
      baseEnv,
      ctx
    );
    assert.equal(unauth.status, 401);

    // 2. Missing RESEND_API_KEY returns honest 503
    const noKey = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/ops-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ subject: 'Ops Drill' })
      }),
      baseEnv,
      ctx
    );
    assert.equal(noKey.status, 503);

    // 3. Valid dispatch sends to default zixiagdai@gmail.com and escapes HTML
    const okRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/ops-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({
          subject: '[AGY Ops] <script>alert(1)</script> Mobile App Launch',
          category: 'breaking',
          summary: 'Banner updated & X post published.',
          siteUrl: 'https://reset-antigravity.com',
          xUrl: 'https://x.com/Antigravity_res/status/123',
          douyinPath: 'ops/social-queue/2026-12-22-mobile-app/',
          highlights: ['Banner hot-updated in 5 locales', '2x Douyin cards generated']
        })
      }),
      { ...baseEnv, RESEND_API_KEY: 're_test_key' },
      ctx
    );
    assert.equal(okRes.status, 200);
    const okBody = await okRes.json();
    assert.equal(okBody.success, true);
    assert.equal(okBody.id, 're_ops_123');
    assert.equal(okBody.to, 'zixiagdai@gmail.com');
    assert.deepEqual(lastMailPayload.to, ['zixiagdai@gmail.com']);
    assert.ok(!lastMailPayload.html.includes('<script>'), 'HTML payload must escape script tags');
    assert.ok(lastMailPayload.html.includes('ops/social-queue/2026-12-22-mobile-app/'));
    assert.ok(lastMailPayload.html.includes('https://x.com/Antigravity_res/status/123'));

    // 4. Upstream Resend error returns honest 502
    nextStatus = 429;
    const errRes = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/ops-notify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
        body: JSON.stringify({ subject: 'Rate limit test' })
      }),
      { ...baseEnv, RESEND_API_KEY: 're_test_key' },
      ctx
    );
    assert.equal(errRes.status, 502);
  } finally {
    globalThis.fetch = prevFetch;
  }
});

test('API Worker - visitor ip_hash blocklist renders custom HTML/JSON, exempts admin, and supports PUT/GET/DELETE', async () => {
  const { computeClientIpHash } = await import('../src/api/resets.ts');
  const { clearVisitorBlockCache } = await import('../src/api/visitor-blocks.ts');

  const kvStore = new Map();
  const fakeDb = {
    prepare(sql) {
      let args = [];
      return {
        bind(...params) {
          args = params;
          return this;
        },
        async first() {
          if (sql.includes('FROM system_kv')) {
            const val = kvStore.get(args[0]);
            return val !== undefined ? { value: val, updated_at: '2026-12-24 10:00:00' } : null;
          }
          return null;
        },
        async all() {
          return { results: [] };
        },
        async run() {
          if (sql.includes('INSERT INTO system_kv')) {
            kvStore.set(args[0], args[1]);
          } else if (sql.includes('DELETE FROM system_kv')) {
            kvStore.delete(args[0]);
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  };

  const env = {
    DB: fakeDb,
    ADMIN_TOKEN: 'secret-adm',
    IP_HASH_SALT: 'block-test-salt',
    ASSETS: {
      async fetch() {
        return new Response('<html>normal page</html>', {
          status: 200,
          headers: { 'Content-Type': 'text/html; charset=utf-8' }
        });
      }
    }
  };
  const ctx = { waitUntil() {} };

  const friendReq = new Request('https://reset-antigravity.com/', {
    headers: { 'cf-connecting-ip': '203.0.113.77' }
  });
  const friendHash = await computeClientIpHash(friendReq, env);

  // 1. Add block rule via admin API
  const putRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/visitor-blocks', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
      body: JSON.stringify({ ipHash: friendHash, message: 'HSYPIG' })
    }),
    env,
    ctx
  );
  assert.equal(putRes.status, 200);
  const putBody = await putRes.json();
  assert.equal(putBody.success, true);
  assert.equal(putBody.blocks.length, 1);

  // 2. Blocked visitor gets 403 HTML with HSYPIG, no-store cache headers, and sticky HttpOnly cookie
  clearVisitorBlockCache();
  const blockedPageRes = await worker.fetch(friendReq, env, ctx);
  assert.equal(blockedPageRes.status, 403);
  assert.match(blockedPageRes.headers.get('Cache-Control') || '', /no-store/);
  assert.equal(blockedPageRes.headers.get('Vary'), 'Cookie');
  const setCookie = blockedPageRes.headers.get('Set-Cookie') || '';
  assert.match(setCookie, /^agy_vb=[a-f0-9]{16};/);
  assert.match(setCookie, /HttpOnly/);
  assert.match(setCookie, /Secure/);
  const blockCookiePair = setCookie.split(';')[0];
  const blockedHtml = await blockedPageRes.text();
  assert.ok(blockedHtml.includes('HSYPIG'));

  // 2b. Visitor switches VPN/proxy node (brand new IP) but carries sticky cookie -> STILL blocked!
  const switchedNodeRes = await worker.fetch(
    new Request('https://reset-antigravity.com/zh/', {
      headers: {
        'cf-connecting-ip': '198.51.100.200',
        Cookie: blockCookiePair
      }
    }),
    env,
    ctx
  );
  assert.equal(switchedNodeRes.status, 403);
  assert.ok((await switchedNodeRes.text()).includes('HSYPIG'));

  // 2c. Admin toggles cookieOnly=true to release shared airport IP while keeping tagged browser blocked
  const patchRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/visitor-blocks', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
      body: JSON.stringify({ id: putBody.block.id, cookieOnly: true })
    }),
    env,
    ctx
  );
  assert.equal(patchRes.status, 200);
  // Another clean user on the same shared IP (without cookie) is now allowed
  const sharedIpCleanUserRes = await worker.fetch(friendReq, env, ctx);
  assert.equal(sharedIpCleanUserRes.status, 200);
  // The tagged friend on a different IP is STILL blocked
  const stillTaggedRes = await worker.fetch(
    new Request('https://reset-antigravity.com/', {
      headers: { 'cf-connecting-ip': '198.51.100.200', Cookie: blockCookiePair }
    }),
    env,
    ctx
  );
  assert.equal(stillTaggedRes.status, 403);

  // Restore cookieOnly=false for remaining IP-based assertions
  const restoreModeRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/visitor-blocks', {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
      body: JSON.stringify({ id: putBody.block.id, cookieOnly: false })
    }),
    env,
    ctx
  );
  assert.equal(restoreModeRes.status, 200);

  // 3. Blocked visitor hitting /api/resets gets 403 JSON
  const blockedApiRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets', {
      headers: { 'cf-connecting-ip': '203.0.113.77' }
    }),
    env,
    ctx
  );
  assert.equal(blockedApiRes.status, 403);
  const blockedJson = await blockedApiRes.json();
  assert.equal(blockedJson.blocked, true);
  assert.equal(blockedJson.error, 'HSYPIG');

  // 4. Other visitor is NOT blocked and gets NO visitor-block Set-Cookie
  const otherRes = await worker.fetch(
    new Request('https://reset-antigravity.com/', {
      headers: { 'cf-connecting-ip': '198.51.100.9' }
    }),
    env,
    ctx
  );
  assert.equal(otherRes.status, 200);
  assert.equal(otherRes.headers.get('Set-Cookie'), null);
  assert.ok((await otherRes.text()).includes('normal page'));

  // 5. Admin paths & admin token always bypass block even from blocked IP or with sticky cookie
  const adminPageRes = await worker.fetch(
    new Request('https://reset-antigravity.com/admin/', {
      headers: { 'cf-connecting-ip': '203.0.113.77', Cookie: blockCookiePair }
    }),
    env,
    ctx
  );
  assert.equal(adminPageRes.status, 200);

  const adminTokenRes = await worker.fetch(
    new Request('https://reset-antigravity.com/', {
      headers: { 'cf-connecting-ip': '203.0.113.77', Cookie: blockCookiePair, 'X-Agy-Admin': 'secret-adm' }
    }),
    env,
    ctx
  );
  assert.equal(adminTokenRes.status, 200);

  // 6. Unblock via DELETE restores normal access immediately AND auto-clears stale agy_vb cookie
  const delRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/visitor-blocks', {
      method: 'DELETE',
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer secret-adm' },
      body: JSON.stringify({ id: putBody.block.id })
    }),
    env,
    ctx
  );
  assert.equal(delRes.status, 200);
  const restoredRes = await worker.fetch(
    new Request('https://reset-antigravity.com/', {
      headers: { 'cf-connecting-ip': '198.51.100.200', Cookie: blockCookiePair }
    }),
    env,
    ctx
  );
  assert.equal(restoredRes.status, 200);
  assert.match(restoredRes.headers.get('Set-Cookie') || '', /^agy_vb=;.*Max-Age=0/);
  assert.match(restoredRes.headers.get('Cache-Control') || '', /no-store/);
});

test('API Worker - handleGetResets aggregates all-time geo countries, excludes admin/invalid codes, and degrades gracefully', async () => {
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const rawRows = [
    { day: '2026-12-20', ip_hash: 'u1', country: 'CN', hits: 3, is_admin: 0 },
    { day: '2026-12-21', ip_hash: 'u1', country: 'cn', hits: 2, is_admin: 0 }, // same user across 2 days -> 1 UV, 5 hits
    { day: '2026-12-21', ip_hash: 'u2', country: 'CN', hits: 1, is_admin: 0 },
    { day: '2026-12-21', ip_hash: 'u3', country: 'HK', hits: 4, is_admin: 0 },
    { day: '2026-12-21', ip_hash: 'adm', country: 'JP', hits: 9, is_admin: 1 }, // admin excluded
    { day: '2026-12-21', ip_hash: 'u4', country: 'XX', hits: 2, is_admin: 0 }, // unknown excluded
    { day: '2026-12-21', ip_hash: 'u5', country: 'T1', hits: 1, is_admin: 0 }, // Tor excluded
    { day: '2026-12-21', ip_hash: 'u6', country: '', hits: 1, is_admin: 0 },   // empty excluded
  ];

  const db = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() {
          if (sql.includes('FROM tap_rate_limits')) return null;
          if (sql.includes('COUNT(*) as cnt FROM subscribers')) return { cnt: 12 };
          return null;
        },
        async all() {
          if (sql.includes('FROM daily_visit_uniques')) {
            const agg = new Map();
            for (const r of rawRows) {
              const code = String(r.country || '').trim().toUpperCase();
              if (r.is_admin !== 0 || code.length !== 2 || code === 'XX' || code === 'T1') continue;
              const entry = agg.get(code) || { ips: new Set(), hits: 0 };
              entry.ips.add(r.ip_hash);
              entry.hits += r.hits;
              agg.set(code, entry);
            }
            const results = Array.from(agg.entries())
              .map(([code, v]) => ({ code, visitors: v.ips.size, hits: v.hits }))
              .sort((a, b) => b.visitors - a.visitors || b.hits - a.hits);
            return { results };
          }
          if (sql.includes('FROM resets')) return { results: [] };
          return { results: [] };
        },
        async run() { return { meta: { changes: 1 } }; }
      };
    }
  };

  const res = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets?limit=10'),
    { DB: db, IP_HASH_SALT: 'geo-test-salt' },
    ctx
  );
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.geo.totalCountries, 2);
  assert.equal(body.geo.totalVisitors, undefined);
  assert.deepEqual(body.geo.countries, [
    { code: 'CN', tier: 1 },
    { code: 'HK', tier: 1 },
  ]);

  // Graceful degradation if daily_visit_uniques throws
  const brokenGeoDb = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return null; },
        async all() {
          if (sql.includes('FROM daily_visit_uniques')) throw new Error('no such table');
          return { results: [] };
        },
        async run() { return { meta: { changes: 1 } }; }
      };
    }
  };
  const res2 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets?limit=10'),
    { DB: brokenGeoDb, IP_HASH_SALT: 'geo-test-salt' },
    ctx
  );
  assert.equal(res2.status, 200);
  const body2 = await res2.json();
  assert.deepEqual(body2.geo, { totalCountries: 0, countries: [] });
});

test('Admin Notify Reset - enforces auth, 404/409/503 guards, and dispatches Resend batch email + notified_at', async () => {
  const ctx = { waitUntil() {} };
  const sampleReset = {
    id: 67,
    event_uid: 'x-status-2136233307503525904',
    reset_at: '2026-12-24T22:51:24.000Z',
    status: 'published',
    event_kind: 'confirmed',
    confidence: 'manual',
    scope: 'global',
    source_type: 'x_rss',
    source_url: 'https://x.com/_mohansolo/status/2136233307503525904',
    source_author: '@_mohansolo',
    summary_en: 'Holiday Gemini quota reset confirmed.',
    summary_zh: '圣诞惊喜 Gemini 配额全量重置。',
    notified_at: null
  };

  let notifiedAtWritten = null;
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          this._args = args;
          return this;
        },
        async first() {
          if (sql.includes('FROM resets WHERE id = ?')) {
            return this._args?.[0] === 67 ? { ...sampleReset, notified_at: notifiedAtWritten } : null;
          }
          return null;
        },
        async all() {
          if (sql.includes('FROM subscribers WHERE status = "active"')) {
            return {
              results: [
                { email: 'en@example.com', locale: 'en', unsub_token_hash: 'hash_en_1234567890' },
                { email: 'zh@example.com', locale: 'zh', unsub_token_hash: 'hash_zh_1234567890' }
              ]
            };
          }
          return { results: [] };
        },
        async run() {
          if (sql.includes('UPDATE resets SET notified_at = ?')) {
            notifiedAtWritten = this._args?.[0] || 'now';
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  };

  // 1. Unauthorized -> 401
  const r401 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/resets/67/notify', { method: 'POST' }),
    { DB: db, ADMIN_TOKEN: 'secret-token', RESEND_API_KEY: 're_test' },
    ctx
  );
  assert.equal(r401.status, 401);

  // 2. Unconfigured RESEND_API_KEY -> honest 503
  const r503 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/resets/67/notify', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret-token' }
    }),
    { DB: db, ADMIN_TOKEN: 'secret-token' },
    ctx
  );
  assert.equal(r503.status, 503);

  // 3. Missing reset -> 404
  const r404 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/resets/999/notify', {
      method: 'POST',
      headers: { Authorization: 'Bearer secret-token' }
    }),
    { DB: db, ADMIN_TOKEN: 'secret-token', RESEND_API_KEY: 're_test' },
    ctx
  );
  assert.equal(r404.status, 404);

  // 4. Successful Resend Batch API dispatch
  const origFetch = globalThis.fetch;
  let capturedBatch = null;
  globalThis.fetch = async (url, opts) => {
    assert.equal(String(url), 'https://api.resend.com/emails/batch');
    capturedBatch = JSON.parse(opts.body);
    return new Response(JSON.stringify({ data: [{ id: 'e1' }, { id: 'e2' }] }), { status: 200 });
  };
  try {
    const r200 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/resets/67/notify', {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-token' }
      }),
      { DB: db, ADMIN_TOKEN: 'secret-token', RESEND_API_KEY: 're_test' },
      ctx
    );
    assert.equal(r200.status, 200);
    const body = await r200.json();
    assert.equal(body.success, true);
    assert.equal(body.sent, 2);
    assert.equal(body.failed, 0);
    assert.equal(capturedBatch.length, 2);
    assert.ok(notifiedAtWritten);

    // 5. Duplicate notification without force -> 409 Conflict
    const r409 = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/resets/67/notify', {
        method: 'POST',
        headers: { Authorization: 'Bearer secret-token' }
      }),
      { DB: db, ADMIN_TOKEN: 'secret-token', RESEND_API_KEY: 're_test' },
      ctx
    );
    assert.equal(r409.status, 409);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Email Failover - single emails stay Resend-first -> Brevo, while batch resets use Brevo-first -> Resend failover', async () => {
  const ctx = { waitUntil() {} };
  const calls = [];
  const loggedRows = [];
  const origFetch = globalThis.fetch;

  const makeMockDb = () => ({
    prepare(sql) {
      let args = [];
      return {
        bind(...vals) {
          args = vals;
          return this;
        },
        async first() {
          if (sql.includes('FROM resets WHERE id = ?')) {
            return {
              id: 67,
              event_uid: 'x-status-2136233307503525904',
              reset_at: '2026-12-24T22:51:24.000Z',
              status: 'published',
              event_kind: 'confirmed',
              scope: 'global',
              source_type: 'x_rss',
              source_url: 'https://x.com/_mohansolo/status/2136233307503525904',
              source_author: '@_mohansolo',
              summary_en: 'Holiday reset',
              summary_zh: '圣诞重置',
              notified_at: null
            };
          }
          return null;
        },
        async all() {
          return {
            results: [
              { email: 'en@example.com', locale: 'en', unsub_token_hash: 'hash_en_1234567890' },
              { email: 'zh@example.com', locale: 'zh', unsub_token_hash: 'hash_zh_1234567890' }
            ]
          };
        },
        async run() {
          if (sql.includes('INSERT INTO ingest_logs')) {
            loggedRows.push({ source: args[0], status: args[1], detail: args[2] });
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  });

  try {
    // 1. Single email failover via POST /api/admin/ops-notify (Resend 429 -> Brevo)
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      calls.push({ url: u, headers: opts?.headers, body: JSON.parse(opts?.body || '{}') });
      if (u.startsWith('https://api.resend.com/')) {
        return new Response(JSON.stringify({ name: 'daily_quota_exceeded', message: 'Daily limit reached' }), { status: 429 });
      }
      if (u === 'https://api.brevo.com/v3/smtp/email') {
        return new Response(JSON.stringify({ messageId: '<brevo-ok-1>' }), { status: 201 });
      }
      return new Response('unexpected', { status: 500 });
    };

    const rSingle = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/ops-notify', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok', 'Content-Type': 'application/json' },
        body: JSON.stringify({ subject: 'Failover Test', summary: 'Resend 429 -> Brevo' })
      }),
      { DB: {}, ADMIN_TOKEN: 'tok', RESEND_API_KEY: 're_full', BREVO_API_KEY: 'xkeysib-test' },
      ctx
    );
    assert.equal(rSingle.status, 200);
    const singleBody = await rSingle.json();
    assert.equal(singleBody.success, true);
    assert.equal(singleBody.provider, 'brevo');
    assert.equal(singleBody.fallbackFrom, 'resend');
    assert.equal(calls[0].url, 'https://api.resend.com/emails');
    assert.equal(calls[1].url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(calls[1].headers['api-key'], 'xkeysib-test');

    // 2a. Batch reset email normal path: Brevo primary with messageVersions
    calls.length = 0;
    loggedRows.length = 0;
    const rBatchPrimary = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/resets/67/notify', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok' }
      }),
      { DB: makeMockDb(), ADMIN_TOKEN: 'tok', RESEND_API_KEY: 're_full', BREVO_API_KEY: 'xkeysib-test' },
      ctx
    );
    assert.equal(rBatchPrimary.status, 200);
    const batchPrimaryBody = await rBatchPrimary.json();
    assert.equal(batchPrimaryBody.success, true);
    assert.equal(batchPrimaryBody.sent, 2);
    assert.equal(batchPrimaryBody.brevoSent, 2);
    assert.equal(batchPrimaryBody.resendSent, 0);
    assert.deepEqual(batchPrimaryBody.providersUsed, ['brevo']);
    assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
    assert.ok(Array.isArray(calls[0].body.messageVersions));
    assert.equal(loggedRows.length, 1);
    assert.equal(loggedRows[0].source, 'reset_email');
    assert.equal(loggedRows[0].status, 'ok');

    // 2b. Batch reset email failover: Brevo 429 -> automatic Resend /emails/batch
    calls.length = 0;
    loggedRows.length = 0;
    globalThis.fetch = async (url, opts) => {
      const u = String(url);
      calls.push({ url: u, headers: opts?.headers, body: JSON.parse(opts?.body || '{}') });
      if (u === 'https://api.brevo.com/v3/smtp/email') {
        return new Response('Daily quota reached', { status: 429 });
      }
      if (u === 'https://api.resend.com/emails/batch') {
        return new Response(JSON.stringify({ data: [] }), { status: 200 });
      }
      return new Response('unexpected', { status: 500 });
    };

    const rBatchFailover = await worker.fetch(
      new Request('https://reset-antigravity.com/api/admin/resets/67/notify', {
        method: 'POST',
        headers: { Authorization: 'Bearer tok' }
      }),
      { DB: makeMockDb(), ADMIN_TOKEN: 'tok', RESEND_API_KEY: 're_ok', BREVO_API_KEY: 'xkeysib-full' },
      ctx
    );
    assert.equal(rBatchFailover.status, 200);
    const batchFailoverBody = await rBatchFailover.json();
    assert.equal(batchFailoverBody.success, true);
    assert.equal(batchFailoverBody.sent, 2);
    assert.equal(batchFailoverBody.brevoSent, 0);
    assert.equal(batchFailoverBody.resendSent, 2);
    assert.deepEqual(batchFailoverBody.providersUsed, ['resend']);
    assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
    assert.equal(calls[1].url, 'https://api.resend.com/emails/batch');
    assert.equal(loggedRows.length, 1);
    assert.equal(loggedRows[0].source, 'reset_email');
    assert.equal(loggedRows[0].status, 'ok');
  } finally {
    globalThis.fetch = origFetch;
  }
});

test('Admin Report - enforces auth and returns accurate monthly deduplicated UV/PV, MoM, daily series, and breakdowns', async () => {
  const ctx = { waitUntil() {} };

  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          this._args = args;
          return this;
        },
        async first() {
          if (sql.includes('COUNT(DISTINCT ip_hash) as cnt FROM daily_visit_uniques')) {
            return { cnt: 145 };
          }
          if (sql.includes('SELECT day, pv, uv FROM daily_visits ORDER BY pv DESC')) {
            return { day: '2026-12-24', pv: 180, uv: 92 };
          }
          if (sql.includes('COUNT(*) as total') && sql.includes('FROM subscribers')) {
            return { total: 72, active: 67 };
          }
          return null;
        },
        async all() {
          if (sql.includes('FROM daily_visits') && sql.includes('GROUP BY substr(day, 1, 7)')) {
            return {
              results: [
                { month: '2026-12', pv: 1200, uv_sum: 600, admin_pv: 40, days: 25 },
                { month: '2026-11', pv: 800, uv_sum: 400, admin_pv: 20, days: 20 }
              ]
            };
          }
          if (sql.includes('FROM daily_visit_uniques') && sql.includes('GROUP BY substr(day, 1, 7)')) {
            return {
              results: [
                { month: '2026-12', unique_uv: 420 },
                { month: '2026-11', unique_uv: 280 }
              ]
            };
          }
          if (sql.includes('FROM subscribers') && sql.includes('GROUP BY')) {
            return {
              results: [
                { month: '2026-12', cnt: 50 },
                { month: '2026-11', cnt: 22 }
              ]
            };
          }
          if (sql.includes('FROM daily_visits WHERE day LIKE ?')) {
            return {
              results: [
                { day: '2026-12-23', pv: 110, uv: 55, admin_pv: 4 },
                { day: '2026-12-24', pv: 180, uv: 92, admin_pv: 6 }
              ]
            };
          }
          if (sql.includes('GROUP BY UPPER(TRIM(country))')) {
            return { results: [{ country: 'CN', uv: 180, pv: 520 }, { country: 'US', uv: 90, pv: 210 }] };
          }
          if (sql.includes('GROUP BY CASE WHEN referer')) {
            return { results: [{ referer: 'Direct', uv: 250, pv: 700 }, { referer: 'x.com', uv: 120, pv: 310 }] };
          }
          if (sql.includes('GROUP BY CASE WHEN device')) {
            return { results: [{ device: 'Desktop', uv: 310, pv: 920 }, { device: 'Mobile', uv: 110, pv: 280 }] };
          }
          if (sql.includes('FROM daily_page_views') && sql.includes('GROUP BY locale')) {
            return { results: [{ locale: 'zh', pv: 780 }, { locale: 'en', pv: 420 }] };
          }
          if (sql.includes('FROM daily_page_views') && sql.includes('GROUP BY page_path, locale')) {
            return { results: [{ page_path: '/zh/', locale: 'zh', pv: 680 }, { page_path: '/', locale: 'en', pv: 380 }] };
          }
          return { results: [] };
        },
        async run() { return { meta: { changes: 1 } }; }
      };
    }
  };

  // 1. Unauthorized -> 401
  const r401 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/report'),
    { DB: db, ADMIN_TOKEN: 'secret-token' },
    ctx
  );
  assert.equal(r401.status, 401);

  // 2. Authorized request for 2026-12
  const r200 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/report?month=2026-12', {
      headers: { Authorization: 'Bearer secret-token' }
    }),
    { DB: db, ADMIN_TOKEN: 'secret-token' },
    ctx
  );
  assert.equal(r200.status, 200);
  const body = await r200.json();
  assert.equal(body.selectedMonth, '2026-12');
  assert.deepEqual(body.availableMonths, ['2026-12', '2026-11']);
  assert.equal(body.totals.totalPv, 2000);
  assert.equal(body.totals.totalUniqueVisitors, 145);
  assert.equal(body.selectedSummary.pv, 1200);
  assert.equal(body.selectedSummary.uniqueUv, 420);
  assert.equal(body.selectedSummary.pvMomPct, 50); // (1200-800)/800 = +50%
  assert.equal(body.selectedSummary.uvMomPct, 50); // (420-280)/280 = +50%
  assert.equal(body.selectedSummary.newSubscribers, 50);
  assert.deepEqual(body.selectedSummary.peakDay, { day: '2026-12-24', pv: 180, uv: 92 });
  assert.equal(body.dailySeries.length, 2);
  assert.equal(body.topCountries[0].country, 'CN');
  assert.equal(body.topReferers[0].referer, 'Direct');
  assert.equal(body.devices[0].device, 'Desktop');
  assert.equal(body.locales[0].locale, 'zh');
  assert.equal(body.topPages[0].page_path, '/zh/');
});

test('D1 Cost Guard - /api/resets serves geo from system_kv cache without scanning daily_visit_uniques & skips geo for limit<=5', async () => {
  const ctx = { waitUntil() {} };
  let scannedDailyVisitUniques = 0;

  const kvPayload = JSON.stringify({
    updatedAt: Date.now(),
    geo: { totalCountries: 2, countries: [{ code: 'CN', tier: 3 }, { code: 'US', tier: 2 }] }
  });

  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          this._args = args;
          return this;
        },
        async first() {
          if (sql.includes('FROM system_kv') && this._args?.[0] === 'geo_summary_v1') {
            return { value: kvPayload };
          }
          if (sql.includes('COUNT(*) as cnt FROM subscribers')) return { cnt: 67 };
          return null;
        },
        async all() {
          if (sql.includes('FROM daily_visit_uniques')) {
            scannedDailyVisitUniques++;
          }
          return { results: [] };
        },
        async run() { return { meta: { changes: 1 } }; }
      };
    }
  };

  // 1. Standard request hits system_kv geo_summary_v1 -> 0 scans of daily_visit_uniques
  const r50 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets?limit=50'),
    { DB: db, IP_HASH_SALT: 'cost-guard-salt' },
    ctx
  );
  assert.equal(r50.status, 200);
  const b50 = await r50.json();
  assert.equal(b50.geo.totalCountries, 2);
  assert.equal(scannedDailyVisitUniques, 0);

  // 2. Cron sentinel ?limit=1 skips geo completely even when system_kv is empty
  const emptyKvDb = {
    prepare(sql) {
      return {
        bind() { return this; },
        async first() { return null; },
        async all() {
          if (sql.includes('FROM daily_visit_uniques')) {
            scannedDailyVisitUniques++;
          }
          return { results: [] };
        },
        async run() { return { meta: { changes: 1 } }; }
      };
    }
  };
  const r1 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/resets?limit=1'),
    { DB: emptyKvDb, IP_HASH_SALT: 'cost-guard-salt' },
    ctx
  );
  assert.equal(r1.status, 200);
  const b1 = await r1.json();
  assert.equal(b1.geo.totalCountries, 0);
  assert.equal(scannedDailyVisitUniques, 0);
});

test('Admin Synergy Endpoints - purge-cache, x-oauth-token, cloud-dispatch, mac-heartbeat, and action race guards', async () => {
  const ctx = { waitUntil() {} };
  const kv = new Map();
  const db = {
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
          return null;
        },
        async all() { return { results: [] }; },
        async run() {
          if (sql.includes('INSERT INTO system_kv')) {
            kv.set(this._args[0], this._args[1]);
          }
          return { meta: { changes: 1 } };
        }
      };
    }
  };
  const env = { DB: db, ADMIN_TOKEN: 'secret-admin', IP_HASH_SALT: 'salt' };
  const authHeaders = {
    Authorization: 'Bearer secret-admin',
    'Content-Type': 'application/json'
  };

  // Unauthorized guards (401)
  for (const [method, path] of [
    ['POST', '/api/admin/purge-cache'],
    ['GET', '/api/admin/x-oauth-token'],
    ['PUT', '/api/admin/x-oauth-token'],
    ['GET', '/api/admin/cloud-dispatch'],
    ['POST', '/api/admin/mac-heartbeat'],
    ['POST', '/api/admin/cloud-dispatch/action']
  ]) {
    const r = await worker.fetch(new Request(`https://reset-antigravity.com${path}`, { method }), env, ctx);
    assert.equal(r.status, 401, `${method} ${path} must require ADMIN_TOKEN`);
  }

  // POST /api/admin/purge-cache
  const purgeRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/purge-cache', { method: 'POST', headers: authHeaders }),
    env,
    ctx
  );
  assert.equal(purgeRes.status, 200);
  assert.equal(purgeRes.headers.get('Cache-Control'), 'no-store');
  assert.equal((await purgeRes.json()).purged, true);

  // PUT & GET /api/admin/x-oauth-token
  const putTokRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/x-oauth-token', {
      method: 'PUT',
      headers: authHeaders,
      body: JSON.stringify({
        accessToken: 'acc_123',
        refreshToken: 'ref_456',
        expiresAt: '2027-01-02T12:00:00Z',
        username: '@Antigravity_res'
      })
    }),
    env,
    ctx
  );
  assert.equal(putTokRes.status, 200);
  const getTokRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/x-oauth-token', { method: 'GET', headers: authHeaders }),
    env,
    ctx
  );
  assert.equal(getTokRes.status, 200);
  assert.equal(getTokRes.headers.get('Cache-Control'), 'no-store');
  const tokBody = await getTokRes.json();
  assert.equal(tokBody.configured, true);
  assert.equal(tokBody.accessToken, 'acc_123');
  assert.equal(tokBody.refreshToken, 'ref_456');
  assert.equal(tokBody.username, 'Antigravity_res');

  // Seed awaiting_mac receipt and test heartbeat + claim + race 409 + complete
  const uid = 'x-status-2140000000000000099';
  const receipt = JSON.stringify({
    eventUid: uid,
    status: 'awaiting_mac',
    handledBy: 'pending',
    macCatchupDone: false
  });
  kv.set(`cloud_dispatch:${uid}`, receipt);
  kv.set('cloud_dispatch_latest', receipt);

  const hbRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/mac-heartbeat', { method: 'POST', headers: authHeaders }),
    env,
    ctx
  );
  assert.equal(hbRes.status, 200);
  const hbBody = await hbRes.json();
  assert.equal(hbBody.ok, true);
  assert.equal(hbBody.pendingTask?.eventUid, uid);
  assert.ok(kv.get('mac_heartbeat_at'));

  const claim1 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/cloud-dispatch/action', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'claim', eventUid: uid })
    }),
    env,
    ctx
  );
  assert.equal(claim1.status, 200);
  assert.equal((await claim1.json()).dispatch.status, 'mac_claimed');

  // Second claim must fail with 409 Conflict
  const claim2 = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/cloud-dispatch/action', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'claim', eventUid: uid })
    }),
    env,
    ctx
  );
  assert.equal(claim2.status, 409);

  // Complete succeeds and GET /api/admin/cloud-dispatch reflects it
  const completeRes = await worker.fetch(
    new Request('https://reset-antigravity.com/api/admin/cloud-dispatch/action', {
      method: 'POST',
      headers: authHeaders,
      body: JSON.stringify({ action: 'complete', eventUid: uid, xUrl: 'https://x.com/Antigravity_res/status/999', douyinPath: 'ops/social-queue/test/' })
    }),
    env,
    ctx
  );
  assert.equal(completeRes.status, 200);
  const getDispatch = await worker.fetch(
    new Request(`https://reset-antigravity.com/api/admin/cloud-dispatch?event_uid=${uid}`, { method: 'GET', headers: authHeaders }),
    env,
    ctx
  );
  const gdBody = await getDispatch.json();
  assert.equal(gdBody.found, true);
  assert.equal(gdBody.dispatch.status, 'mac_completed');
  assert.equal(gdBody.dispatch.xUrl, 'https://x.com/Antigravity_res/status/999');
  assert.equal(gdBody.dispatch.macCatchupDone, true);
});

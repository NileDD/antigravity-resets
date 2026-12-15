import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyCandidate, findPendingTrackerRow } from '../workers/ingest/src/classifier.ts';
import { resolveEventTime, toValidIso, fetchConfiguredRssFeeds } from '../workers/ingest/src/sources.ts';

const base = {
  event_uid: 'x-status-2129336314948681895',
  reset_at: '2026-12-05T22:05:13Z',
  source_url: 'https://x.com/_mohansolo/status/2129336314948681895',
  raw_text: 'Resetting Gemini quota on Antigravity for everyone'
};

test('Trust - official author first-hand post is auto-published as high confidence', () => {
  const r = classifyCandidate({ ...base, source_type: 'socialdata', source_author: '@_mohansolo' });
  assert.equal(r?.status, 'published');
  assert.equal(r?.confidence, 'high');
});

test('Trust - third-party tracker site can never auto-publish, even with strong keywords', () => {
  const r = classifyCandidate({ ...base, source_type: 'primary_tracker', source_author: '@_mohansolo' });
  assert.equal(r?.status, 'pending');
  assert.equal(r?.confidence, 'low');
  const generic = classifyCandidate({ ...base, source_type: 'primary_tracker', source_author: '@antigravity_ops', raw_text: 'quota reset' });
  assert.equal(generic?.status, 'pending');
});

test('Trust - strong keywords from a non-official author are queued, not published', () => {
  const r = classifyCandidate({ ...base, source_type: 'x_rss', source_author: '@community', raw_text: 'quota reset is live!' });
  assert.equal(r?.status, 'pending');
});

test('Trust - findPendingTrackerRow matches tracker-queued rows by uid or tweet status id', async () => {
  const calls = [];
  const db = {
    prepare(sql) {
      return {
        bind(...args) {
          calls.push({ sql, args });
          return { first: async () => (sql.includes('event_uid = ?') ? null : { id: 7 }) };
        }
      };
    }
  };
  const row = await findPendingTrackerRow(db, { event_uid: 'x-status-1', source_url: 'https://x.com/a/status/2129336314948681895' });
  assert.deepEqual(row, { id: 7 });
  assert.match(calls[1].args[0], /status\/2129336314948681895/);
  assert.equal(await findPendingTrackerRow({ prepare: () => ({ bind: () => ({ first: async () => null }) }) }, { event_uid: 'u', source_url: 'https://example.com' }), null);
});

test('Timestamps - never fabricate "now"; Snowflake wins, invalid/missing becomes null', () => {
  assert.equal(resolveEventTime('2026-01-01T00:00:00Z', '2129336314948681895'), '2026-12-05T22:05:13.296Z');
  assert.equal(resolveEventTime('2026-12-05T22:05:13Z', undefined), '2026-12-05T22:05:13.000Z');
  assert.equal(resolveEventTime(undefined, undefined), null);
  assert.equal(resolveEventTime('not-a-date', 'abc'), null);
  assert.equal(toValidIso(''), null);
  assert.equal(toValidIso(null), null);
});

test('Timestamps - RSS item without a pubDate or tweet link is discarded', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response('<rss><channel><item><title>Antigravity quota reset live</title><link>https://example.com/post</link></item></channel></rss>', { status: 200 });
  try {
    const res = await fetchConfiguredRssFeeds({ RSS_FEED_URLS: 'https://feed.example/rss' });
    assert.equal(res.candidates.length, 0);
  } finally {
    globalThis.fetch = orig;
  }
});

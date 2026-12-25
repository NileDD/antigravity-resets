import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { classifyCandidate, findPendingTrackerRow, isStaleForAutoPublish } from '../workers/ingest/src/classifier.ts';
import {
  TARGET_AUTHORS,
  resolveEventTime,
  toValidIso,
  fetchConfiguredRssFeeds,
  fetchAgyResetsCom,
  fetchAntigravityResetOnline,
  verifyTweetViaOEmbed
} from '../workers/ingest/src/sources.ts';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const WATCHLIST_PATH = path.resolve(__dirname, '..', 'ops', 'watchlist.json');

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

test('Trust - expanded Antigravity core team & official handles match case-insensitively', () => {
  for (const author of [
    '@antigravity',
    '@Antigravity',
    '@kevinhou22',
    '@_anshulr',
    '@eliza_huang',
    '@shengzheyao',
    '@RohanPhadte',
    '@rohanphadte',
    '@rodydavis',
    '@OfficialLoganK',
    '@patloeber'
  ]) {
    const r = classifyCandidate({ ...base, source_type: 'socialdata', source_author: author });
    assert.equal(r?.status, 'published', `${author} should auto-publish first-hand quota reset`);
    assert.equal(r?.confidence, 'high');
  }

  // Legacy misspelled handle without leading underscore must NOT auto-publish
  const typo = classifyCandidate({ ...base, source_type: 'socialdata', source_author: '@anshulr' });
  assert.equal(typo?.status, 'pending');
});

test('Watchlist - ops/watchlist.json coreTeam & ecosystem handles stay synced with ingest TARGET_AUTHORS', () => {
  const watchlist = JSON.parse(fs.readFileSync(WATCHLIST_PATH, 'utf8'));
  const targetSet = new Set(TARGET_AUTHORS.map((h) => h.toLowerCase()));
  assert.ok(targetSet.has('antigravity'), 'official @antigravity must be in TARGET_AUTHORS');
  for (const tier of ['coreTeam', 'ecosystem']) {
    for (const member of watchlist.tiers[tier]) {
      assert.ok(
        targetSet.has(member.handle.toLowerCase()),
        `watchlist ${tier} member @${member.handle} must be included in TARGET_AUTHORS`
      );
    }
  }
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

test('oEmbed Corroboration - verifies official tweet verbatim text and rejects non-official handles', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async (url) => {
    assert.match(String(url), /publish\.twitter\.com\/oembed/);
    return new Response(
      JSON.stringify({
        url: 'https://x.com/_mohansolo/status/2136233307503525904',
        html: '<blockquote class="twitter-tweet"><p lang="en">Santa is in town with gifts, resetting Gemini quota on Antigravity&#x1F385;<br><br>Resets should only be positive</p></blockquote>'
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  };
  try {
    const verified = await verifyTweetViaOEmbed('https://x.com/_mohansolo/status/2136233307503525904');
    assert.ok(verified);
    assert.equal(verified.authorHandle, '@_mohansolo');
    assert.equal(verified.tweetId, '2136233307503525904');
    assert.equal(verified.resetAt, '2026-12-24T22:51:24.461Z');
    assert.match(verified.text, /resetting Gemini quota on Antigravity/i);

    const classified = classifyCandidate({
      event_uid: `x-status-${verified.tweetId}`,
      reset_at: verified.resetAt,
      source_type: 'x_rss',
      source_url: verified.canonicalUrl,
      source_author: verified.authorHandle,
      raw_text: verified.text
    });
    assert.equal(classified?.status, 'published');
    assert.equal(classified?.confidence, 'high');
    assert.equal(classified?.event_kind, 'confirmed');

    // Non-official author URL must be rejected without calling oEmbed
    const rejected = await verifyTweetViaOEmbed('https://x.com/randomuser/status/2136233307503525904');
    assert.equal(rejected, null);
  } finally {
    globalThis.fetch = orig;
  }
});

test('Discovery - fetchAgyResetsCom extracts recent official tweets and drops stale archive links (>48h)', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      '<html><body>' +
        '<a href="https://x.com/_mohansolo/status/2136233307503525904">Holiday reset</a>' +
        '<a href="https://x.com/kevinhou22/status/2124994672682733856">Old Nov 23 archive tweet</a>' +
        '<a href="https://x.com/random/status/2136233307503525999">Ignored</a>' +
      '</body></html>',
      { status: 200 }
    );
  try {
    // Reference time: 12 hours after Dec 24 holiday reset -> keeps Dec 24, drops Nov 23 archive tweet
    const refNow = new Date('2026-12-25T10:00:00Z').getTime();
    const res = await fetchAgyResetsCom(refNow);
    assert.equal(res.status, 'ok');
    assert.equal(res.candidates.length, 1);
    assert.equal(res.candidates[0].event_uid, 'x-status-2136233307503525904');
    assert.equal(res.candidates[0].source_type, 'primary_tracker');
    assert.equal(res.candidates[0].reset_at, '2026-12-24T22:51:24.461Z');

    // Recency guard blocks 1-month-old archive tweets from ever auto-publishing/emailing
    assert.equal(isStaleForAutoPublish('2026-11-23T22:33:05.116Z', refNow), true);
    assert.equal(isStaleForAutoPublish('2026-12-24T22:51:24.461Z', refNow), false);
  } finally {
    globalThis.fetch = orig;
  }
});

test('Discovery - fetchAntigravityResetOnline parses nested { en, zh } summary & quote instead of [object Object]', async () => {
  const orig = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({
        schema_version: '1.0',
        latest: {
          announced_at: '2026-12-24T22:51:24Z',
          author_handle: '@_mohansolo',
          source_url: 'https://x.com/_mohansolo/status/2136233307503525904',
          quote: 'Santa is in town with gifts, resetting Gemini quota on Antigravity',
          summary: {
            en: 'Holiday global Gemini quota reset.',
            zh: '圣诞节日全员 Gemini 配额重置。'
          }
        }
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  try {
    const res = await fetchAntigravityResetOnline();
    assert.equal(res.status, 'ok');
    assert.equal(res.candidates.length, 1);
    assert.equal(typeof res.candidates[0].raw_text, 'string');
    assert.match(res.candidates[0].raw_text, /resetting Gemini quota on Antigravity/i);
    const cls = classifyCandidate(res.candidates[0]);
    assert.ok(cls, 'candidate must not be silently dropped as [object Object]');
    assert.equal(cls.status, 'pending');
  } finally {
    globalThis.fetch = orig;
  }
});

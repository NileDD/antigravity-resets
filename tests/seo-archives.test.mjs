import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import worker from '../src/api/index.ts';
import {
  buildResetArchives,
  decodeSnowflakeUtc,
  extractTweetStatusId,
  getNearbyArchives,
  RESET_ARCHIVES,
} from '../src/lib/reset-archives.ts';
import { pickEventSummary } from '../src/lib/telemetry-client.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('SEO Archives - buildResetArchives generates unique chronological slugs, intervals & prev/next links', () => {
  assert.ok(RESET_ARCHIVES.length >= 12, 'expected at least 12 verified historical resets');
  const slugs = new Set(RESET_ARCHIVES.map((e) => e.slug));
  assert.equal(slugs.size, RESET_ARCHIVES.length, 'all archive slugs must be unique');

  const dec24 = RESET_ARCHIVES.find((e) => e.slug === '2026-12-24');
  assert.ok(dec24);
  assert.equal(dec24.prevSlug, '2026-12-05');
  assert.equal(dec24.nextSlug, '2026-12-28');
  assert.equal(dec24.gapFromPrevDays, '19.0');

  const latest = RESET_ARCHIVES[RESET_ARCHIVES.length - 1];
  assert.equal(latest.slug, '2026-12-28');
  assert.equal(latest.nextSlug, null);
  assert.equal(latest.prevSlug, '2026-12-24');
  assert.equal(latest.snowflakeId, '2137657618319728735');
  assert.equal(latest.gapFromPrevDays, '3.9');

  // Same-day collision guard
  const sameDay = buildResetArchives([
    {
      event_uid: 'a',
      reset_at: '2026-12-25T01:00:00Z',
      status: 'published',
      confidence: 'high',
      scope: 'global',
      source_type: 'x_rss',
      source_url: 'https://x.com/_mohansolo/status/2136233307503525904',
      source_author: '@_mohansolo',
      summary_en: 'First',
      summary_zh: '首次',
    },
    {
      event_uid: 'b',
      reset_at: '2026-12-25T13:00:00Z',
      status: 'published',
      confidence: 'high',
      scope: 'global',
      source_type: 'x_rss',
      source_url: 'https://x.com/_mohansolo/status/2136233307503525905',
      source_author: '@_mohansolo',
      summary_en: 'Second',
      summary_zh: '二次',
    },
  ]);
  assert.deepEqual(sameDay.map((e) => e.slug), ['2026-12-25', '2026-12-25-2']);
  assert.equal(sameDay[1].gapFromPrevDays, '0.5');
  assert.equal(extractTweetStatusId('https://x.com/_mohansolo/status/2136233307503525904'), '2136233307503525904');
  assert.equal(decodeSnowflakeUtc('2137657618319728735'), '2026-12-28T21:11:06Z');
  assert.equal(decodeSnowflakeUtc(null), null);
});

test('SEO Archives - 5-locale native summaries, cadence metadata & nearby window helper', () => {
  const rawEvents = JSON.parse(
    fs.readFileSync(path.join(rootDir, 'data', 'historical-resets.json'), 'utf8')
  );
  assert.ok(rawEvents.length >= 12);

  for (const evt of rawEvents) {
    for (const field of ['summary_en', 'summary_zh', 'summary_zh_hant', 'summary_ja', 'summary_ko']) {
      assert.ok(
        typeof evt[field] === 'string' && evt[field].trim().length > 0,
        `${evt.event_uid} missing non-empty ${field}`
      );
    }
    assert.equal(pickEventSummary(evt, 'en'), evt.summary_en);
    assert.equal(pickEventSummary(evt, 'zh'), evt.summary_zh);
    assert.equal(pickEventSummary(evt, 'zh-Hant'), evt.summary_zh_hant);
    assert.equal(pickEventSummary(evt, 'ja'), evt.summary_ja);
    assert.equal(pickEventSummary(evt, 'ko'), evt.summary_ko);
    assert.notEqual(evt.summary_ja, evt.summary_en, `${evt.event_uid} ja must not fall back to en`);
    assert.notEqual(evt.summary_ko, evt.summary_en, `${evt.event_uid} ko must not fall back to en`);
  }

  // Backward compatibility when live D1 returns only summary_en & summary_zh
  const minimalEvt = { summary_en: 'English text', summary_zh: '中文摘要' };
  assert.equal(pickEventSummary(minimalEvt, 'zh-Hant'), '中文摘要');
  assert.equal(pickEventSummary(minimalEvt, 'ja'), 'English text');
  assert.equal(pickEventSummary(minimalEvt, 'ko'), 'English text');

  // Cadence & Snowflake fields
  for (const entry of RESET_ARCHIVES) {
    assert.equal(entry.totalArchiveCount, RESET_ARCHIVES.length);
    assert.ok(entry.medianIntervalDays !== null);
    assert.ok(['baseline', 'faster', 'typical', 'slower'].includes(entry.gapPace));
    if (entry.snowflakeId) {
      assert.equal(entry.snowflakeDecodedUtc, entry.event.reset_at);
    }
    const nearby = getNearbyArchives(RESET_ARCHIVES, entry.slug, 5);
    assert.equal(nearby.length, 5);
    assert.equal(new Set(nearby.map((n) => n.slug)).size, 5);
    assert.ok(nearby.some((n) => n.slug === entry.slug), `nearby list must include ${entry.slug}`);
  }
  assert.equal(RESET_ARCHIVES[0].gapPace, 'baseline');
});

test('SEO Worker Redirects - /banked-reset and /resets/YYYY-MM-DD canonicalize with single-hop 301', async () => {
  const ctx = { waitUntil() {}, passThroughOnException() {} };
  const env = { IP_HASH_SALT: 'test-salt' };

  const res1 = await worker.fetch(new Request('https://reset-antigravity.com/banked-reset'), env, ctx);
  assert.equal(res1.status, 301);
  assert.equal(res1.headers.get('location'), 'https://reset-antigravity.com/banked-reset/');

  const res2 = await worker.fetch(new Request('http://reset-antigravity.com/zh-Hant/resets/2026-12-24'), env, ctx);
  assert.equal(res2.status, 301);
  assert.equal(res2.headers.get('location'), 'https://reset-antigravity.com/zh-hant/resets/2026-12-24/');

  const res3 = await worker.fetch(new Request('https://reset-antigravity.com/ja/banked-reset'), env, ctx);
  assert.equal(res3.status, 301);
  assert.equal(res3.headers.get('location'), 'https://reset-antigravity.com/ja/banked-reset/');
});

test('SEO Built Output - EN title leads with Antigravity Reset, heatmap has zero empty-day bloat, and new pages exist', () => {
  const distDir = path.join(rootDir, 'dist');
  if (!fs.existsSync(path.join(distDir, 'index.html'))) {
    // Allow running tests standalone without prior astro build
    return;
  }

  const enHome = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
  assert.match(enHome, /<title>Antigravity Reset Tracker — Live Quota Status &amp; History<\/title>/);

  const emptyDayMatches = enHome.match(/No verified reset events on this date/g) || [];
  assert.ok(
    emptyDayMatches.length <= 2,
    `expected <=2 occurrences of empty-day string in static HTML, found ${emptyDayMatches.length}`
  );

  // Verify new Banked Reset & per-reset archive routes built for all locales
  assert.ok(fs.existsSync(path.join(distDir, 'banked-reset/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'zh/banked-reset/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'zh-hant/banked-reset/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'ja/banked-reset/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'ko/banked-reset/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'resets/2026-12-24/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'zh/resets/2026-12-24/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'ko/resets/2026-12-24/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'resets/2026-12-28/index.html')));
  assert.ok(fs.existsSync(path.join(distDir, 'zh/resets/2026-12-28/index.html')));

  // Verify sitemap includes new pages with honest lastmod
  const sitemapXml = fs.readFileSync(path.join(distDir, 'sitemap-0.xml'), 'utf8');
  assert.match(sitemapXml, /https:\/\/reset-antigravity\.com\/banked-reset\//);
  assert.match(sitemapXml, /https:\/\/reset-antigravity\.com\/resets\/2026-12-24\//);
  assert.match(sitemapXml, /<lastmod>2026-12-24T22:51:24\.000Z<\/lastmod>/);
  assert.match(sitemapXml, /https:\/\/reset-antigravity\.com\/resets\/2026-12-28\//);
  assert.match(sitemapXml, /<lastmod>2026-12-28T21:11:06\.000Z<\/lastmod>/);

  // Verify enriched 5-locale archive pages (native summaries, NewsArticle metadata, nearby links, content length)
  const dec28 = RESET_ARCHIVES.find((e) => e.slug === '2026-12-28').event;
  const archiveChecks = [
    { file: 'resets/2026-12-28/index.html', expectedSummary: dec28.summary_en, minChars: 1400, lang: 'en', linkPrefix: '/resets/' },
    { file: 'zh/resets/2026-12-28/index.html', expectedSummary: dec28.summary_zh, minChars: 750, lang: 'zh-Hans', linkPrefix: '/zh/resets/' },
    { file: 'zh-hant/resets/2026-12-28/index.html', expectedSummary: dec28.summary_zh_hant, minChars: 750, lang: 'zh-Hant', linkPrefix: '/zh-hant/resets/' },
    { file: 'ja/resets/2026-12-28/index.html', expectedSummary: dec28.summary_ja, minChars: 750, lang: 'ja', linkPrefix: '/ja/resets/' },
    { file: 'ko/resets/2026-12-28/index.html', expectedSummary: dec28.summary_ko, minChars: 750, lang: 'ko', linkPrefix: '/ko/resets/' },
  ];

  for (const check of archiveChecks) {
    const htmlStr = fs.readFileSync(path.join(distDir, check.file), 'utf8');
    assert.ok(htmlStr.includes(check.expectedSummary), `${check.file} missing native localized summary`);
    if (check.lang === 'ja' || check.lang === 'ko') {
      assert.ok(!htmlStr.includes(dec28.summary_en), `${check.file} must not fall back to English summary`);
    }
    if (check.lang === 'zh-Hant') {
      assert.ok(!htmlStr.includes(dec28.summary_zh), `${check.file} must not fall back to Simplified Chinese summary`);
    }
    assert.match(htmlStr, /"@type":"NewsArticle"/);
    assert.match(htmlStr, /"image":"https:\/\/reset-antigravity\.com\/og-[^"]+\.png\?v=20261225"/);
    assert.ok(htmlStr.includes(`"inLanguage":"${check.lang}"`), `${check.file} missing NewsArticle inLanguage=${check.lang}`);
    assert.ok(htmlStr.includes(`href="${check.linkPrefix}2026-12-24/"`), `${check.file} missing nearby archive link`);

    const mainMatch = htmlStr.match(/<main[^>]*>([\s\S]*?)<\/main>/);
    assert.ok(mainMatch, `${check.file} missing <main>`);
    const plain = mainMatch[1]
      .replace(/<script[\s\S]*?<\/script>/g, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/&amp;/g, '&')
      .replace(/&lt;/g, '<')
      .replace(/&gt;/g, '>')
      .replace(/&quot;/g, '"')
      .replace(/&#39;/g, "'")
      .replace(/\s+/g, ' ')
      .trim();
    assert.ok(
      plain.length >= check.minChars,
      `${check.file} <main> text too short: ${plain.length} < ${check.minChars}`
    );
  }
});

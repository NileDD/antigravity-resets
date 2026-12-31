import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import {
  NEW_YEAR_TIMEZONES,
  formatCountdownHms,
  getTimezoneWaveState,
  resolveGreetingPhase,
  parseSimTimeOffset,
} from '../src/lib/newyear-timezones.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function evalHolidayFromBaseLayout(isoDate, search = '') {
  const layout = fs.readFileSync(path.join(rootDir, 'src/layouts/BaseLayout.astro'), 'utf8');
  const scriptMatch = layout.match(/<script is:inline>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'BaseLayout.astro must contain inline anti-FOUC script');

  const attrs = new Map();
  const classes = new Set();
  const RealDate = Date;
  const fixedMs = RealDate.parse(isoDate);

  class MockDate extends RealDate {
    constructor(...args) {
      super(args.length === 0 ? fixedMs : args[0]);
    }
    static now() {
      return fixedMs;
    }
  }

  const sandbox = {
    Date: MockDate,
    URLSearchParams,
    window: { location: { search } },
    localStorage: { removeItem() {} },
    sessionStorage: { getItem() { return null; } },
    document: {
      documentElement: {
        classList: {
          add(c) { classes.add(c); },
          remove(c) { classes.delete(c); }
        },
        setAttribute(k, v) { attrs.set(k, v); }
      }
    }
  };

  vm.runInNewContext(scriptMatch[1], sandbox);
  return attrs.get('data-holiday') || '';
}

test('Holiday Theme - CSS preserves dark variant and defines both christmas and newyear dual-theme rules', () => {
  const css = fs.readFileSync(path.join(rootDir, 'src/styles/global.css'), 'utf8');
  assert.match(css, /@custom-variant dark \(&:where\(\.dark, \.dark \*\)\);/);
  assert.match(css, /html\[data-holiday="christmas"\]\.dark #holiday-ambient-aurora/);
  assert.match(css, /html\[data-holiday="christmas"\]\.light #holiday-ambient-aurora/);
  assert.match(css, /html\[data-holiday="newyear"\]\.dark #holiday-ambient-aurora/);
  assert.match(css, /html\[data-holiday="newyear"\]\.light #holiday-ambient-aurora/);
  assert.match(css, /\.ny-title-gradient/);
});

test('Holiday Theme - inline date resolver switches cleanly between christmas, newyear, off, and query overrides', () => {
  // Automatic window boundaries (local clock — use noon UTC on unambiguous dates)
  assert.equal(evalHolidayFromBaseLayout('2026-12-19T12:00:00'), '');
  assert.equal(evalHolidayFromBaseLayout('2026-12-20T12:00:00'), 'christmas');
  assert.equal(evalHolidayFromBaseLayout('2026-12-29T12:00:00'), 'christmas');
  assert.equal(evalHolidayFromBaseLayout('2026-12-30T12:00:00'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2026-12-31T23:55:00'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2027-01-01T00:05:00'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2027-01-05T12:00:00'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2027-01-06T12:00:00'), '');

  // Query overrides
  assert.equal(evalHolidayFromBaseLayout('2026-12-30T12:00:00', '?holiday=christmas'), 'christmas');
  assert.equal(evalHolidayFromBaseLayout('2026-12-30T12:00:00', '?holiday=xmas'), 'christmas');
  assert.equal(evalHolidayFromBaseLayout('2026-12-24T12:00:00', '?holiday=newyear'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2026-06-15T12:00:00', '?holiday=2027'), 'newyear');
  assert.equal(evalHolidayFromBaseLayout('2026-12-30T12:00:00', '?holiday=0'), '');
  assert.equal(evalHolidayFromBaseLayout('2026-12-30T12:00:00', '?holiday=off'), '');
  assert.equal(evalHolidayFromBaseLayout('2026-12-25T12:00:00', '?holiday=1'), 'christmas');
  assert.equal(evalHolidayFromBaseLayout('2026-12-31T12:00:00', '?holiday=1'), 'newyear');
});

test('Holiday Theme - built HTML includes both seasonal layers and New Year 2027 crest/countdown/fireworks hooks', () => {
  const layoutSrc = fs.readFileSync(path.join(rootDir, 'src/layouts/BaseLayout.astro'), 'utf8');
  const mapSrc = fs.readFileSync(path.join(rootDir, 'src/components/VisitorWorldMap.astro'), 'utf8');
  assert.match(layoutSrc, /agy-holiday-effects-change/);
  assert.match(mapSrc, /agy-holiday-effects-change/);

  const enPath = path.join(rootDir, 'dist/index.html');
  const zhPath = path.join(rootDir, 'dist/zh/index.html');
  if (!fs.existsSync(enPath) || !fs.existsSync(zhPath)) return;

  for (const file of [enPath, zhPath]) {
    const html = fs.readFileSync(file, 'utf8');
    assert.match(html, /id="ny-crest-title"/);
    assert.match(html, /id="ny-crest-countdown"/);
    assert.match(html, /id="ny-midnight-plaque"/);
    assert.match(html, /id="ny-plaque-digit"/);
    assert.match(html, /id="world-ny-fireworks-canvas"/);
    assert.match(html, /id="world-ny-tz-console"/);
    assert.match(html, /id="world-ny-tz-ribbon"/);
    assert.match(html, /id="btn-map-salvo"/);
    assert.match(html, /id="ny-care-modal"/);
    assert.match(html, /id="ny-care-open-btn"/);
    assert.match(html, /Happy New Year 2027/);
    assert.match(html, /Midnight Wave/);
    assert.match(html, /data-holiday/);
    assert.match(html, /'newyear'/);
    assert.match(html, /'christmas'/);
  }
});

test('New Year 2027 - 12 timezone ordering, wave state progression, and countdown formatter', () => {
  assert.equal(NEW_YEAR_TIMEZONES.length, 12);
  assert.equal(NEW_YEAR_TIMEZONES[0].id, 'akl');
  assert.equal(NEW_YEAR_TIMEZONES[0].offsetLabel, 'UTC+13');
  assert.equal(NEW_YEAR_TIMEZONES[11].id, 'sfo');
  assert.equal(NEW_YEAR_TIMEZONES[11].offsetLabel, 'UTC-8');

  for (let i = 0; i < NEW_YEAR_TIMEZONES.length; i++) {
    const tz = NEW_YEAR_TIMEZONES[i];
    assert.ok(tz.x >= 0 && tz.x <= 1, `${tz.id} x out of [0,1]`);
    assert.ok(tz.y >= 0 && tz.y <= 1, `${tz.id} y out of [0,1]`);
    if (i > 0) {
      assert.ok(
        tz.midnightUtcMs > NEW_YEAR_TIMEZONES[i - 1].midnightUtcMs,
        `${tz.id} midnightUtcMs must strictly ascend`,
      );
    }
  }

  // 1) Before Auckland midnight (UTC+13 = 2026-12-31T11:00:00Z)
  const beforeAkl = getTimezoneWaveState(Date.parse('2026-12-31T10:59:00Z'));
  assert.equal(beforeAkl.progressCount, 0);
  assert.equal(beforeAkl.justCrossed, null);
  assert.equal(beforeAkl.nextZone?.id, 'akl');
  assert.equal(beforeAkl.allCelebrated, false);

  // 2) Between Tokyo (15:00Z) and Beijing (16:00Z) — 30 min after Tokyo so past 10 min window
  const midAsia = getTimezoneWaveState(Date.parse('2026-12-31T15:30:00Z'));
  assert.equal(midAsia.progressCount, 3);
  assert.equal(midAsia.justCrossed, null);
  assert.equal(midAsia.nextZone?.id, 'bjs');
  assert.deepEqual(midAsia.celebratedIds, ['akl', 'syd', 'tyo']);

  // 3) 2 seconds after Beijing midnight (16:00:02Z)
  const justBjs = getTimezoneWaveState(Date.parse('2026-12-31T16:00:02Z'));
  assert.equal(justBjs.progressCount, 4);
  assert.equal(justBjs.justCrossed?.id, 'bjs');
  assert.equal(justBjs.nextZone?.id, 'bkk');
  assert.equal(justBjs.allCelebrated, false);

  // 4) After San Francisco midnight (2027-01-01T08:00:00Z)
  const allDone = getTimezoneWaveState(Date.parse('2027-01-01T08:20:00Z'));
  assert.equal(allDone.progressCount, 12);
  assert.equal(allDone.nextZone, null);
  assert.equal(allDone.allCelebrated, true);

  assert.equal(formatCountdownHms(0), '00:00:00');
  assert.equal(formatCountdownHms(-5000), '00:00:00');
  assert.equal(formatCountdownHms(3_661_000), '01:01:01');
  assert.equal(formatCountdownHms(90_000_000), '1d 01:00:00');
  assert.equal(parseSimTimeOffset('?simTime=2026-12-31T16:00:00Z', Date.parse('2026-12-31T15:59:50Z')), 10_000);
  assert.equal(parseSimTimeOffset('?simTime=not-a-date', 1000), 0);
});

test('New Year 2027 - greeting phase resolves Dec 31 NYE, Jan 1-5 2027, off windows, and overrides', () => {
  assert.equal(resolveGreetingPhase(new Date(2026, 11, 30, 12, 0, 0)), '');
  assert.equal(resolveGreetingPhase(new Date(2026, 11, 31, 18, 0, 0)), 'nye');
  assert.equal(resolveGreetingPhase(new Date(2027, 0, 1, 0, 1, 0)), '2027');
  assert.equal(resolveGreetingPhase(new Date(2027, 0, 5, 23, 59, 0)), '2027');
  assert.equal(resolveGreetingPhase(new Date(2027, 0, 6, 0, 0, 0)), '');

  assert.equal(resolveGreetingPhase(new Date(2026, 11, 30, 12, 0, 0), '?greet=nye'), 'nye');
  assert.equal(resolveGreetingPhase(new Date(2026, 11, 31, 12, 0, 0), '?greet=2027'), '2027');
  assert.equal(resolveGreetingPhase(new Date(2026, 11, 31, 12, 0, 0), '?greet=0'), '');
  assert.equal(resolveGreetingPhase(new Date(2027, 0, 1, 12, 0, 0), '?greet=off'), '');
});

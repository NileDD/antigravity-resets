import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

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
    assert.match(html, /id="world-ny-fireworks-canvas"/);
    assert.match(html, /Happy New Year 2027/);
    assert.match(html, /Midnight Wave/);
    assert.match(html, /data-holiday/);
    assert.match(html, /'newyear'/);
    assert.match(html, /'christmas'/);
  }
});

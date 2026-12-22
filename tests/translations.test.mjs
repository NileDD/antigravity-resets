import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  translations,
  SUPPORTED_LOCALES,
  LOCALE_META,
  localePath,
  stripLocalePrefix,
} from '../src/i18n/translations.ts';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function collectKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const p = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, p));
    } else {
      keys.push({ path: p, value: v });
    }
  }
  return keys;
}

test('i18n - all 5 locales (en, zh, zh-Hant, ja, ko) have identical keys and non-empty values', () => {
  assert.deepEqual([...SUPPORTED_LOCALES], ['en', 'zh', 'zh-Hant', 'ja', 'ko']);
  const baseEntries = collectKeys(translations.en);
  const baseMap = new Map(baseEntries.map((e) => [e.path, e.value]));

  for (const loc of SUPPORTED_LOCALES) {
    const entries = collectKeys(translations[loc]);
    const map = new Map(entries.map((e) => [e.path, e.value]));

    for (const [k, baseVal] of baseMap) {
      assert.ok(map.has(k), `${loc} missing key: ${k}`);
      const val = map.get(k);
      if (Array.isArray(baseVal)) {
        assert.ok(Array.isArray(val) && val.length === baseVal.length, `${loc} array length mismatch on ${k}`);
      } else {
        assert.ok(typeof val === 'string' && val.trim().length > 0, `${loc} key empty: ${k}`);
      }
    }
    for (const k of map.keys()) {
      assert.ok(baseMap.has(k), `${loc} has extra key not in en: ${k}`);
    }
  }
});

test('i18n - Traditional Chinese uses BCP 47 zh-Hant strictly (zero zh-TW / zh_TW)', () => {
  assert.equal(LOCALE_META['zh-Hant'].hreflang, 'zh-Hant');
  assert.equal(LOCALE_META['zh-Hant'].htmlLang, 'zh-Hant');
  assert.equal(localePath('zh-Hant', '/'), '/zh-hant/');
  assert.equal(localePath('zh-Hant', '/guide'), '/zh-hant/guide/');
  assert.equal(localePath('en', '/guide#badge'), '/guide/#badge');
  assert.equal(localePath('ja', '/faq'), '/ja/faq/');
  assert.equal(stripLocalePrefix('/zh-hant/guide'), '/guide');
  assert.equal(stripLocalePrefix('/zh-hant/'), '/');
  assert.equal(stripLocalePrefix('/zh/faq'), '/faq');
  assert.equal(stripLocalePrefix('/ja/'), '/');
  assert.equal(stripLocalePrefix('/ko/terms'), '/terms');

  const filesToCheck = [
    path.join(rootDir, 'astro.config.mjs'),
    path.join(rootDir, 'src/i18n/locales.ts'),
    path.join(rootDir, 'src/i18n/zh-hant.ts'),
    path.join(rootDir, 'src/layouts/BaseLayout.astro'),
  ];
  for (const f of filesToCheck) {
    const text = fs.readFileSync(f, 'utf8');
    assert.ok(!/zh[-_]tw/i.test(text), `${f} must use zh-Hant, never zh-TW`);
  }
});

test('i18n - each of the 5 locales maps to its own dedicated 1200x630 OG PNG in public/', () => {
  const seen = new Set();
  for (const loc of SUPPORTED_LOCALES) {
    const ogRel = LOCALE_META[loc].ogImage;
    assert.ok(ogRel && ogRel.startsWith('/og-') && ogRel.endsWith('.png'), `${loc} invalid ogImage: ${ogRel}`);
    assert.ok(!seen.has(ogRel), `${loc} shares ogImage ${ogRel}; expected dedicated localized card`);
    seen.add(ogRel);
    const full = path.join(rootDir, 'public', ogRel.slice(1));
    assert.ok(fs.existsSync(full), `missing OG image file for ${loc}: ${full}`);
    assert.ok(fs.statSync(full).size > 20_000, `OG image suspiciously small: ${full}`);
  }
});

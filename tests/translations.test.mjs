import test from 'node:test';
import assert from 'node:assert/strict';
import { translations } from '../src/i18n/translations.ts';

function collectKeys(obj, prefix = '') {
  const keys = [];
  for (const [k, v] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${k}` : k;
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      keys.push(...collectKeys(v, path));
    } else {
      keys.push({ path, value: v });
    }
  }
  return keys;
}

test('i18n - en and zh translation dictionaries have identical keys and non-empty values', () => {
  const enEntries = collectKeys(translations.en);
  const zhEntries = collectKeys(translations.zh);

  const enMap = new Map(enEntries.map((e) => [e.path, e.value]));
  const zhMap = new Map(zhEntries.map((e) => [e.path, e.value]));

  for (const [k, v] of enMap) {
    assert.ok(zhMap.has(k), `zh missing key: ${k}`);
    assert.ok(typeof v === 'string' ? v.trim().length > 0 : Boolean(v), `en key empty: ${k}`);
  }
  for (const [k, v] of zhMap) {
    assert.ok(enMap.has(k), `en missing key: ${k}`);
    assert.ok(typeof v === 'string' ? v.trim().length > 0 : Boolean(v), `zh key empty: ${k}`);
  }
});

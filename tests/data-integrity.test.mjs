import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const events = JSON.parse(fs.readFileSync(path.join(rootDir, 'data', 'historical-resets.json'), 'utf8'));

function snowflakeIso(statusId) {
  const ms = Number((BigInt(statusId) >> 22n) + 1288834974657n);
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

test('Data integrity - every seeded event timestamp equals its X Snowflake time', () => {
  for (const e of events) {
    const m = e.source_url.match(/status\/(\d+)/);
    if (!m) continue;
    assert.equal(e.reset_at, snowflakeIso(m[1]), `${e.event_uid}: reset_at must match Snowflake of ${e.source_url}`);
  }
});

test('Data integrity - migrations replay to the same reset_at values as data/historical-resets.json', () => {
  const seed = fs.readFileSync(path.join(rootDir, 'migrations', '0002_seed_data.sql'), 'utf8');
  const fix = fs.readFileSync(path.join(rootDir, 'migrations', '0010_fix_seed_timestamps.sql'), 'utf8');

  // Final state per event_uid after replaying 0002 (INSERT) then 0010 (UPDATE)
  const state = new Map();
  for (const m of seed.matchAll(/VALUES \('([^']+)', '([^']+)'/g)) state.set(m[1], m[2]);
  for (const m of fix.matchAll(/SET reset_at = '([^']+)' WHERE event_uid = '([^']+)'/g)) state.set(m[2], m[1]);

  for (const e of events) {
    if (!state.has(e.event_uid)) continue; // later rows were ingested live, not seeded
    assert.equal(state.get(e.event_uid), e.reset_at, `${e.event_uid}: migrated reset_at must equal JSON value`);
  }
  assert.ok(state.size >= 8, 'seed state should include the original seeded events');
});

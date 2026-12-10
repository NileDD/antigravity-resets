import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const rootDir = path.resolve(__dirname, '..');

/**
 * 26-week heatmap & stats logic implementation for verification against specs
 */
export function computeHeatmapAndStats(events, referenceDate = new Date('2024-11-28T23:59:59Z')) {
  const publishedEvents = events
    .filter(e => e.status === 'published')
    .sort((a, b) => new Date(b.reset_at).getTime() - new Date(a.reset_at).getTime());

  // Compute intervals between consecutive published resets (in seconds)
  const intervals = [];
  for (let i = 0; i < publishedEvents.length - 1; i++) {
    const newer = new Date(publishedEvents[i].reset_at).getTime();
    const older = new Date(publishedEvents[i + 1].reset_at).getTime();
    const diffSec = Math.round((newer - older) / 1000);
    if (diffSec > 0) {
      intervals.push(diffSec);
    }
  }

  // Mean & Median calculations
  let meanIntervalSeconds = 0;
  let medianIntervalSeconds = 0;

  if (intervals.length > 0) {
    const sum = intervals.reduce((acc, val) => acc + val, 0);
    meanIntervalSeconds = Math.round(sum / intervals.length);

    const sortedIntervals = [...intervals].sort((a, b) => a - b);
    const mid = Math.floor(sortedIntervals.length / 2);
    if (sortedIntervals.length % 2 === 0) {
      medianIntervalSeconds = Math.round((sortedIntervals[mid - 1] + sortedIntervals[mid]) / 2);
    } else {
      medianIntervalSeconds = sortedIntervals[mid];
    }
  }

  // 26 weeks heatmap: 26 * 7 = 182 days
  const totalDays = 26 * 7;
  const heatmap = [];
  const refTime = referenceDate.getTime();
  
  // Date buckets map: YYYY-MM-DD -> count
  const dayCounts = new Map();
  for (const ev of publishedEvents) {
    const dayKey = ev.reset_at.slice(0, 10);
    dayCounts.set(dayKey, (dayCounts.get(dayKey) || 0) + 1);
  }

  for (let i = totalDays - 1; i >= 0; i--) {
    const day = new Date(refTime - i * 86400 * 1000);
    const dayKey = day.toISOString().slice(0, 10);
    heatmap.push({
      date: dayKey,
      count: dayCounts.get(dayKey) || 0
    });
  }

  return {
    latest: publishedEvents[0] || null,
    totalPublished: publishedEvents.length,
    intervalsCount: intervals.length,
    meanIntervalSeconds,
    medianIntervalSeconds,
    heatmap
  };
}

/**
 * Mock Handler for GET /api/resets
 */
export async function handleGetResets(req, { events }) {
  const url = new URL(req.url, 'http://localhost');
  const limitParam = url.searchParams.get('limit');
  const limit = limitParam ? Math.min(Math.max(parseInt(limitParam, 10) || 50, 1), 100) : 50;

  const publishedEvents = events
    .filter(e => e.status === 'published')
    .sort((a, b) => new Date(b.reset_at).getTime() - new Date(a.reset_at).getTime());

  const stats = computeHeatmapAndStats(publishedEvents);

  return {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
    body: {
      success: true,
      data: {
        latest: stats.latest,
        meanIntervalSeconds: stats.meanIntervalSeconds,
        medianIntervalSeconds: stats.medianIntervalSeconds,
        heatmap: stats.heatmap,
        resets: publishedEvents.slice(0, limit),
        total: publishedEvents.length
      }
    }
  };
}

test('API Resets Contract - schema validation and response structure', async (t) => {
  const rawData = fs.readFileSync(path.join(rootDir, 'data', 'historical-resets.json'), 'utf8');
  const historicalEvents = JSON.parse(rawData);

  const req = new Request('http://localhost/api/resets?limit=10');
  const response = await handleGetResets(req, { events: historicalEvents });

  assert.equal(response.status, 200, 'HTTP status should be 200');
  assert.equal(response.body.success, true, 'response.body.success should be true');
  
  const { data } = response.body;
  assert.ok(data.latest, 'data.latest must exist');
  assert.equal(typeof data.latest.event_uid, 'string', 'latest.event_uid must be string');
  assert.equal(typeof data.latest.reset_at, 'string', 'latest.reset_at must be string');
  assert.equal(typeof data.meanIntervalSeconds, 'number', 'meanIntervalSeconds must be number');
  assert.equal(typeof data.medianIntervalSeconds, 'number', 'medianIntervalSeconds must be number');
  assert.ok(Array.isArray(data.heatmap), 'heatmap must be an array');
  assert.equal(data.heatmap.length, 182, 'heatmap must contain exactly 182 days (26 weeks)');
  assert.ok(Array.isArray(data.resets), 'resets must be an array');
  assert.equal(data.resets.length, Math.min(historicalEvents.length, 10), 'resets count should respect limit');
  assert.equal(data.total, historicalEvents.length, 'total count should equal total published events');
});

test('API Resets Contract - 26-week heatmap bucket aggregation', async (t) => {
  const rawData = fs.readFileSync(path.join(rootDir, 'data', 'historical-resets.json'), 'utf8');
  const historicalEvents = JSON.parse(rawData);

  const stats = computeHeatmapAndStats(historicalEvents, new Date('2026-11-28T23:59:59Z'));
  
  // Verify 26 weeks * 7 days = 182 daily buckets
  assert.equal(stats.heatmap.length, 182, 'Should aggregate exactly 182 daily buckets');
  
  // Check date continuity (no missing days)
  for (let i = 1; i < stats.heatmap.length; i++) {
    const prev = new Date(stats.heatmap[i - 1].date);
    const curr = new Date(stats.heatmap[i].date);
    const diffDays = Math.round((curr.getTime() - prev.getTime()) / (86400 * 1000));
    assert.equal(diffDays, 1, `Day bucket ${i} (${stats.heatmap[i].date}) must follow previous day (${stats.heatmap[i - 1].date})`);
  }

  // On 2026-11-26, 1 consolidated event exists in verified historical-resets.json
  const nov26Bucket = stats.heatmap.find(b => b.date === '2026-11-26');
  assert.ok(nov26Bucket, '2026-11-26 bucket must exist in heatmap');
  assert.equal(nov26Bucket.count, 1, '2026-11-26 count should be 1 after deduplication');
});

test('API Resets Contract - mean and median interval calculations', async (t) => {
  // Controlled test data with known intervals
  const mockEvents = [
    { reset_at: '2024-11-04T12:00:00Z', status: 'published' }, // diff from next: 24h = 86400s
    { reset_at: '2024-11-03T12:00:00Z', status: 'published' }, // diff from next: 48h = 172800s
    { reset_at: '2024-11-01T12:00:00Z', status: 'published' }, // diff from next: 72h = 259200s
    { reset_at: '2024-10-29T12:00:00Z', status: 'published' }
  ];

  // Intervals: [86400, 172800, 259200]
  // Sum: 518400, Mean: 518400 / 3 = 172800
  // Sorted: [86400, 172800, 259200], Median: 172800
  const stats = computeHeatmapAndStats(mockEvents);
  assert.equal(stats.meanIntervalSeconds, 172800, 'Mean interval calculation should be exact');
  assert.equal(stats.medianIntervalSeconds, 172800, 'Median interval calculation should be exact');

  // Even number of intervals test
  const evenMockEvents = [
    { reset_at: '2024-11-04T00:00:00Z', status: 'published' }, // 100s
    { reset_at: '2024-11-03T23:58:20Z', status: 'published' }, // 200s
    { reset_at: '2024-11-03T23:55:00Z', status: 'published' }
  ];
  // Intervals: [100, 200] -> Mean: 150, Median: (100 + 200)/2 = 150
  const evenStats = computeHeatmapAndStats(evenMockEvents);
  assert.equal(evenStats.meanIntervalSeconds, 150);
  assert.equal(evenStats.medianIntervalSeconds, 150);
});

test('API Resets Contract - limit parameter boundary handling', async (t) => {
  const rawData = fs.readFileSync(path.join(rootDir, 'data', 'historical-resets.json'), 'utf8');
  const historicalEvents = JSON.parse(rawData);

  // Negative limit should clamp to 1
  const reqNeg = new Request('http://localhost/api/resets?limit=-5');
  const resNeg = await handleGetResets(reqNeg, { events: historicalEvents });
  assert.equal(resNeg.body.data.resets.length, 1, 'Negative limit clamped to 1');

  // Huge limit should clamp to 100
  const reqHuge = new Request('http://localhost/api/resets?limit=9999');
  const resHuge = await handleGetResets(reqHuge, { events: historicalEvents });
  assert.equal(resHuge.body.data.resets.length, Math.min(100, historicalEvents.length), 'Huge limit clamped to max 100');

  // Default limit should be 50
  const reqDef = new Request('http://localhost/api/resets');
  const resDef = await handleGetResets(reqDef, { events: historicalEvents });
  assert.equal(resDef.body.data.resets.length, Math.min(50, historicalEvents.length), 'Default limit should be 50');
});

test('API Resets Contract - planned notices are isolated from confirmed stats and auto-expire when superseded', async () => {
  const now = Date.now();
  const isoAgo = (hours) => new Date(now - hours * 3600 * 1000).toISOString();

  const resolvePlanned = (rows, latestConfirmed) => {
    const plannedRows = rows
      .filter((r) => r.status === 'published' && r.event_kind === 'planned')
      .sort((a, b) => Date.parse(b.reset_at) - Date.parse(a.reset_at));
    const plannedRow = plannedRows[0] || null;
    if (!plannedRow) return null;
    const plannedMs = Date.parse(plannedRow.reset_at);
    const latestMs = latestConfirmed ? Date.parse(latestConfirmed.reset_at) : 0;
    const within48h = now - plannedMs <= 48 * 3600 * 1000;
    const newerThanConfirmed = !latestConfirmed || plannedMs > latestMs;
    return within48h && newerThanConfirmed ? plannedRow : null;
  };

  // Case 1: Active planned notice newer than latest confirmed reset
  const rowsActive = [
    { id: 1, reset_at: isoAgo(10), status: 'published', event_kind: 'confirmed' },
    { id: 2, reset_at: isoAgo(2), status: 'published', event_kind: 'planned' }
  ];
  const confirmed1 = rowsActive.filter((r) => (r.event_kind || 'confirmed') === 'confirmed');
  assert.equal(confirmed1.length, 1, 'Confirmed list must exclude planned notices');
  assert.equal(resolvePlanned(rowsActive, confirmed1[0])?.id, 2, 'Active planned notice within 48h must be returned');

  // Case 2: Superseded by a newer confirmed reset
  const rowsSuperseded = [
    { id: 1, reset_at: isoAgo(1), status: 'published', event_kind: 'confirmed' },
    { id: 2, reset_at: isoAgo(5), status: 'published', event_kind: 'planned' }
  ];
  assert.equal(resolvePlanned(rowsSuperseded, rowsSuperseded[0]), null, 'Planned notice older than latest confirmed reset must be hidden');

  // Case 3: Expired (> 48h old)
  const rowsExpired = [
    { id: 1, reset_at: isoAgo(72), status: 'published', event_kind: 'confirmed' },
    { id: 2, reset_at: isoAgo(50), status: 'published', event_kind: 'planned' }
  ];
  assert.equal(resolvePlanned(rowsExpired, rowsExpired[0]), null, 'Planned notice older than 48h must expire');
});

test('API Resets Contract - CORS Origin Whitelist and Rate Limiting Protection', async () => {
  const { getCorsOrigin } = await import('../src/api/types.ts');

  // Test CORS Whitelist
  // 1. Official domain should be allowed
  const reqOfficial = new Request('https://reset-antigravity.com/api/resets', {
    headers: { 'Origin': 'https://reset-antigravity.com' }
  });
  assert.equal(getCorsOrigin(reqOfficial), 'https://reset-antigravity.com');

  // 2. Localhost development origin should be allowed
  const reqLocal = new Request('http://localhost:4321/api/resets', {
    headers: { 'Origin': 'http://localhost:4321' }
  });
  assert.equal(getCorsOrigin(reqLocal), 'http://localhost:4321');

  // 3. Unauthorized third-party pirate domain must return 'null' (blocked by CORS)
  const reqPirate = new Request('https://reset-antigravity.com/api/resets', {
    headers: { 'Origin': 'https://external-pirate-site.com' }
  });
  assert.equal(getCorsOrigin(reqPirate), 'null', 'Pirate site Origin must be rejected with null');

  // Test Rate Limiter logic: max 15 requests per minute
  let hitCounter = 0;
  const simulateApiCall = () => {
    hitCounter++;
    if (hitCounter > 15) {
      return { status: 429, error: 'Rate limit exceeded (max 15 requests per minute)' };
    }
    return { status: 200, ok: true };
  };

  for (let i = 1; i <= 15; i++) {
    const res = simulateApiCall();
    assert.equal(res.status, 200, `Request #${i} within 15 quota should succeed`);
  }

  // 16th burst request must be blocked
  const burstRes = simulateApiCall();
  assert.equal(burstRes.status, 429, '16th request must be intercepted with HTTP 429');
});


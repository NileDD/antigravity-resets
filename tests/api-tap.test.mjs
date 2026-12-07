import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';

/**
 * Slide Window Rate Limiter & Counter implementation for /api/tap
 */
export class TapService {
  constructor(options = {}) {
    this.maxHitsPerMinute = options.maxHitsPerMinute || 20;
    this.salt = options.salt || 'test-salt-secret-xyz';
    // Storage mock (in production, D1 tap_rate_limits and tap_stats)
    this.rateLimits = new Map(); // key: `${ipHash}:${minuteBucket}` -> count
    this.globalTotal = 0;
    this.hourlyStats = new Map(); // key: `hour:YYYY-MM-DDTHH` -> count
  }

  hashIp(ip) {
    return crypto.createHmac('sha256', this.salt).update(ip).digest('hex');
  }

  getMinuteBucket(date = new Date()) {
    return date.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
  }

  getHourBucket(date = new Date()) {
    return `hour:${date.toISOString().slice(0, 13)}`; // hour:YYYY-MM-DDTHH
  }

  checkRateLimit(ip, date = new Date()) {
    const ipHash = this.hashIp(ip);
    const bucket = this.getMinuteBucket(date);
    const key = `${ipHash}:${bucket}`;
    const currentHits = this.rateLimits.get(key) || 0;
    return {
      allowed: currentHits < this.maxHitsPerMinute,
      currentHits,
      remaining: Math.max(0, this.maxHitsPerMinute - currentHits),
      limit: this.maxHitsPerMinute,
      key
    };
  }

  recordTap(ip, count = 1, date = new Date()) {
    // Validate count range 1..10
    const parsedCount = parseInt(count, 10);
    if (isNaN(parsedCount) || parsedCount < 1 || parsedCount > 10) {
      throw new Error('INVALID_COUNT: Count must be an integer between 1 and 10');
    }

    const { allowed, currentHits, key } = this.checkRateLimit(ip, date);
    if (!allowed) {
      return {
        status: 429,
        body: {
          success: false,
          error: 'RATE_LIMIT_EXCEEDED',
          message: 'Rate limit exceeded: maximum 20 taps per minute per IP'
        }
      };
    }

    // Atomic update simulation
    this.rateLimits.set(key, currentHits + 1);
    this.globalTotal += parsedCount;

    const hourBucket = this.getHourBucket(date);
    this.hourlyStats.set(hourBucket, (this.hourlyStats.get(hourBucket) || 0) + parsedCount);

    return {
      status: 200,
      body: {
        success: true,
        data: {
          tapped: parsedCount,
          total: this.globalTotal,
          lastHour: this.hourlyStats.get(hourBucket) || 0
        }
      }
    };
  }

  getStats(date = new Date()) {
    const hourBucket = this.getHourBucket(date);
    return {
      status: 200,
      body: {
        success: true,
        data: {
          total: this.globalTotal,
          lastHour: this.hourlyStats.get(hourBucket) || 0
        }
      }
    };
  }
}

/**
 * Mock Handler for /api/tap
 */
export async function handleTap(req, tapService) {
  const url = new URL(req.url, 'http://localhost');
  const ip = req.headers.get('cf-connecting-ip') || req.headers.get('x-forwarded-for') || '127.0.0.1';

  if (req.method === 'GET') {
    return tapService.getStats();
  }

  if (req.method === 'POST') {
    let body = {};
    try {
      body = await req.json();
    } catch {
      body = { count: 1 };
    }
    const count = body.count !== undefined ? body.count : 1;
    try {
      return tapService.recordTap(ip, count);
    } catch (err) {
      return {
        status: 400,
        body: { success: false, error: err.message }
      };
    }
  }

  return {
    status: 405,
    body: { success: false, error: 'METHOD_NOT_ALLOWED' }
  };
}

test('API Tap Contract - GET /api/tap returns initial zero stats', async () => {
  const service = new TapService();
  const req = new Request('http://localhost/api/tap', { method: 'GET' });
  const res = await handleTap(req, service);

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.total, 0);
  assert.equal(res.body.data.lastHour, 0);
});

test('API Tap Contract - POST /api/tap increments total and lastHour counts', async () => {
  const service = new TapService();
  const req = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ count: 5 })
  });

  const res = await handleTap(req, service);
  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.tapped, 5);
  assert.equal(res.body.data.total, 5);
  assert.equal(res.body.data.lastHour, 5);
});

test('API Tap Contract - Batch count boundary validation (1..10)', async () => {
  const service = new TapService();

  // count = 0 should be rejected
  const reqZero = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ count: 0 })
  });
  const resZero = await handleTap(reqZero, service);
  assert.equal(resZero.status, 400);

  // count = 11 should be rejected
  const reqExcess = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ count: 11 })
  });
  const resExcess = await handleTap(reqExcess, service);
  assert.equal(resExcess.status, 400);

  // count = 10 should succeed
  const reqMax = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'cf-connecting-ip': '1.2.3.4' },
    body: JSON.stringify({ count: 10 })
  });
  const resMax = await handleTap(reqMax, service);
  assert.equal(resMax.status, 200);
  assert.equal(resMax.body.data.tapped, 10);
});

test('API Tap Rate Limit - Strict 20 hits per minute per IP limit enforces 429', async () => {
  const service = new TapService({ maxHitsPerMinute: 20 });
  const clientIp = '198.51.100.42';

  // 1 to 20 requests within the same minute should all succeed
  for (let i = 1; i <= 20; i++) {
    const req = new Request('http://localhost/api/tap', {
      method: 'POST',
      headers: { 'cf-connecting-ip': clientIp },
      body: JSON.stringify({ count: 1 })
    });
    const res = await handleTap(req, service);
    assert.equal(res.status, 200, `Request ${i} should be allowed`);
  }

  // 21st request in the same minute MUST strictly return 429
  const reqOverLimit = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'cf-connecting-ip': clientIp },
    body: JSON.stringify({ count: 1 })
  });
  const resOverLimit = await handleTap(reqOverLimit, service);
  assert.equal(resOverLimit.status, 429, '21st request must return HTTP 429');
  assert.equal(resOverLimit.body.error, 'RATE_LIMIT_EXCEEDED');

  // Different IP should still have its own 20 slots unaffected
  const differentIp = '203.0.113.88';
  const reqDiffIp = new Request('http://localhost/api/tap', {
    method: 'POST',
    headers: { 'cf-connecting-ip': differentIp },
    body: JSON.stringify({ count: 1 })
  });
  const resDiffIp = await handleTap(reqDiffIp, service);
  assert.equal(resDiffIp.status, 200, 'Different IP should not be affected by clientIp rate limit');
});

test('API Tap Rate Limit - Window slides properly in next minute bucket', async () => {
  const service = new TapService({ maxHitsPerMinute: 20 });
  const clientIp = '198.51.100.55';

  const minute1 = new Date('2024-11-28T12:00:15Z');
  const minute2 = new Date('2024-11-28T12:01:05Z');

  // Fill up minute 1 bucket
  for (let i = 0; i < 20; i++) {
    const res = service.recordTap(clientIp, 1, minute1);
    assert.equal(res.status, 200);
  }
  // Minute 1 is now rate limited
  const blockedRes = service.recordTap(clientIp, 1, minute1);
  assert.equal(blockedRes.status, 429);

  // In minute 2, requests should succeed again
  const nextMinuteRes = service.recordTap(clientIp, 1, minute2);
  assert.equal(nextMinuteRes.status, 200, 'Next minute bucket should allow new requests');
});

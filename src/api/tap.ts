import { jsonResponse, resolveIpHashSalt, sha256Hex, type Env } from './types.ts';

export async function handleGetTap(request: Request, env: Env): Promise<Response> {
  const currentHourBucket = `hour:${new Date().toISOString().slice(0, 13)}`;

  const [totalRow, hourRow] = await Promise.all([
    env.DB.prepare('SELECT count FROM tap_stats WHERE bucket = "global_total"').first<{ count: number }>(),
    env.DB.prepare('SELECT count FROM tap_stats WHERE bucket = ?').bind(currentHourBucket).first<{ count: number }>()
  ]);

  return jsonResponse({
    total: totalRow ? totalRow.count : 0,
    lastHour: hourRow ? hourRow.count : 0
  });
}

export async function handlePostTap(request: Request, env: Env): Promise<Response> {
  let addCount = 1;

  try {
    const body = await request.json() as { count?: number };
    if (typeof body.count === 'number' && Number.isInteger(body.count)) {
      addCount = Math.min(Math.max(body.count, 1), 10);
    }
  } catch {
    // Default to 1 if no valid JSON body
    addCount = 1;
  }

  // 1. Sliding minute IP rate limiting
  const clientIp = request.headers.get('CF-Connecting-IP') || request.headers.get('X-Forwarded-For') || '127.0.0.1';
  const salt = resolveIpHashSalt(env, 'tap');
  const ipHash = await sha256Hex(`${clientIp}:${salt}`);

  const now = new Date();
  const minuteBucket = now.toISOString().slice(0, 16); // YYYY-MM-DDTHH:MM
  const hourBucket = `hour:${now.toISOString().slice(0, 13)}`; // hour:YYYY-MM-DDTHH

  // Check rate limit: max 20 hits per minute per IP
  const rateLimitRow = await env.DB.prepare(
    'SELECT hits FROM tap_rate_limits WHERE ip_hash = ? AND minute_bucket = ?'
  )
    .bind(ipHash, minuteBucket)
    .first<{ hits: number }>();

  if (rateLimitRow && rateLimitRow.hits >= 20) {
    return jsonResponse({ error: 'Rate limit exceeded (max 20 hits per minute)' }, 429);
  }

  // Atomically update rate limits and tap counts in batch
  const batchStatements = [
    env.DB.prepare(
      `INSERT INTO tap_rate_limits (ip_hash, minute_bucket, hits) 
       VALUES (?, ?, 1) 
       ON CONFLICT(ip_hash, minute_bucket) DO UPDATE SET hits = hits + 1`
    ).bind(ipHash, minuteBucket),

    env.DB.prepare(
      `INSERT INTO tap_stats (bucket, count) 
       VALUES ('global_total', ?) 
       ON CONFLICT(bucket) DO UPDATE SET count = count + ?`
    ).bind(addCount, addCount),

    env.DB.prepare(
      `INSERT INTO tap_stats (bucket, count) 
       VALUES (?, ?) 
       ON CONFLICT(bucket) DO UPDATE SET count = count + ?`
    ).bind(hourBucket, addCount, addCount)
  ];

  await env.DB.batch(batchStatements);

  // Return updated counts
  const [updatedTotal, updatedHour] = await Promise.all([
    env.DB.prepare('SELECT count FROM tap_stats WHERE bucket = "global_total"').first<{ count: number }>(),
    env.DB.prepare('SELECT count FROM tap_stats WHERE bucket = ?').bind(hourBucket).first<{ count: number }>()
  ]);

  return jsonResponse({
    success: true,
    total: updatedTotal ? updatedTotal.count : addCount,
    lastHour: updatedHour ? updatedHour.count : addCount
  });
}

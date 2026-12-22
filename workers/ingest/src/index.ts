import type { IngestEnv, ResetRecord, RawCandidate, SourceHealthStatus } from './types.ts';
import {
  fetchSocialDataTweets,
  fetchConfiguredRssFeeds,
  fetchAntigravityResetOrg,
  fetchAntigravityResetOnline
} from './sources.ts';
import { isDuplicateEvent, classifyCandidate, findPendingTrackerRow } from './classifier.ts';
import { generateResetSummary } from './summarizer.ts';
import { evaluateAndTriggerAlerts } from './alerts.ts';
import { getIngestHealthStatus } from './health.ts';
import { dispatchPublishedReset, dispatchPendingAlert } from './dispatchers/index.ts';
import { postCustomTweetToX } from './dispatchers/x.ts';

export interface IngestCycleResult {
  processed: number;
  published: number;
  pending: number;
  skipped: number;
  sources: {
    socialdata_count: number;
    rss_count: number;
    org_count: number;
    online_count: number;
  };
  sources_status: SourceHealthStatus;
  errors: string[];
}

export async function runIngestCycle(env: IngestEnv): Promise<IngestCycleResult> {
  const result: IngestCycleResult = {
    processed: 0,
    published: 0,
    pending: 0,
    skipped: 0,
    sources: {
      socialdata_count: 0,
      rss_count: 0,
      org_count: 0,
      online_count: 0
    },
    sources_status: {
      socialdata: 'unconfigured',
      rss: 'unconfigured',
      org: 'unknown',
      online: 'unknown'
    },
    errors: []
  };

  try {
    // 1. Gather candidates from primary sources (SocialData, RSS) & secondary backups in parallel
    const [socialDataRes, rssRes, orgRes, onlineRes] = await Promise.all([
      fetchSocialDataTweets(env).catch((err) => {
        result.errors.push(`socialdata error: ${err.message || String(err)}`);
        return { candidates: [] as RawCandidate[], status: 'error', error: String(err) };
      }),
      fetchConfiguredRssFeeds(env).catch((err) => {
        result.errors.push(`rss error: ${err.message || String(err)}`);
        return { candidates: [] as RawCandidate[], status: 'error', error: String(err) };
      }),
      fetchAntigravityResetOrg().catch((err) => {
        result.errors.push(`org error: ${err.message || String(err)}`);
        return { candidates: [] as RawCandidate[], status: 'error', error: String(err) };
      }),
      fetchAntigravityResetOnline().catch((err) => {
        result.errors.push(`online error: ${err.message || String(err)}`);
        return { candidates: [] as RawCandidate[], status: 'error', error: String(err) };
      })
    ]);

    result.sources.socialdata_count = socialDataRes.candidates.length;
    result.sources.rss_count = rssRes.candidates.length;
    result.sources.org_count = orgRes.candidates.length;
    result.sources.online_count = onlineRes.candidates.length;

    result.sources_status.socialdata = socialDataRes.status;
    result.sources_status.rss = rssRes.status;
    result.sources_status.org = orgRes.status;
    result.sources_status.online = onlineRes.status;

    if (socialDataRes.error) result.errors.push(`socialdata: ${socialDataRes.error}`);
    if (rssRes.error) result.errors.push(`rss: ${rssRes.error}`);
    if (orgRes.error) result.errors.push(`org: ${orgRes.error}`);
    if (onlineRes.error) result.errors.push(`online: ${onlineRes.error}`);

    // Priority ordering: Primary sources first, then backups
    const candidates = [
      ...socialDataRes.candidates,
      ...rssRes.candidates,
      ...orgRes.candidates,
      ...onlineRes.candidates
    ];
    result.processed = candidates.length;

    for (const candidate of candidates) {
      try {
        // Corroboration: an official first-hand post may promote a tracker-sourced pending row
        const preClassified =
          candidate.source_type !== 'primary_tracker' ? classifyCandidate(candidate) : null;
        const promotable =
          preClassified?.status === 'published'
            ? await findPendingTrackerRow(env.DB, candidate)
            : null;

        // Deduplication against DB with tweet status ID & 2hr proximity
        if (!promotable) {
          const isDup = await isDuplicateEvent(
            env.DB,
            candidate.event_uid,
            candidate.reset_at,
            candidate.source_url
          );
          if (isDup) {
            result.skipped++;
            continue;
          }
        }

        // Classify candidate
        const classified = preClassified ?? classifyCandidate(candidate);
        if (!classified) {
          result.skipped++;
          continue;
        }

        // Generate high-fidelity AI summaries & semantic tense check if published event
        if (classified.status === 'published') {
          const aiSummary = await generateResetSummary(
            env,
            candidate.raw_text,
            candidate.source_author,
            classified.event_kind
          );
          if (aiSummary?.event_kind === 'noise') {
            continue;
          }
          if (aiSummary?.event_kind === 'planned' || aiSummary?.event_kind === 'confirmed') {
            classified.event_kind = aiSummary.event_kind;
          }
          if (aiSummary && aiSummary.summary_en && aiSummary.summary_zh) {
            classified.summary_en = aiSummary.summary_en;
            classified.summary_zh = aiSummary.summary_zh;
          }
        }

        if (promotable) {
          const promoted = await env.DB.prepare(
            `UPDATE resets SET status = 'published', confidence = 'high', event_kind = ?, reset_at = ?,
               source_type = ?, source_url = ?, source_author = ?, summary_en = ?, summary_zh = ?
             WHERE id = ? AND status = 'pending'
             RETURNING id, created_at`
          )
            .bind(
              classified.event_kind,
              classified.reset_at,
              classified.source_type,
              classified.source_url,
              classified.source_author || null,
              classified.summary_en,
              classified.summary_zh,
              promotable.id
            )
            .first<{ id: number; created_at: string }>();
          if (promoted) {
            result.published++;
            await dispatchPublishedReset(env, { id: promoted.id, ...classified, created_at: promoted.created_at });
          } else {
            result.skipped++;
          }
          continue;
        }

        // Insert into D1 database
        const insertRes = await env.DB.prepare(
          `INSERT INTO resets (
            event_uid, reset_at, status, event_kind, confidence, scope,
            source_type, source_url, source_author,
            summary_en, summary_zh
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING id, created_at`
        )
          .bind(
            classified.event_uid,
            classified.reset_at,
            classified.status,
            classified.event_kind,
            classified.confidence,
            classified.scope,
            classified.source_type,
            classified.source_url,
            classified.source_author || null,
            classified.summary_en,
            classified.summary_zh
          )
          .first<{ id: number; created_at: string }>();

        if (!insertRes) {
          result.skipped++;
          continue;
        }

        const record: ResetRecord = {
          id: insertRes.id,
          ...classified,
          created_at: insertRes.created_at
        };

        if (classified.status === 'published') {
          result.published++;
          await dispatchPublishedReset(env, record);
        } else if (classified.status === 'pending') {
          result.pending++;
          await dispatchPendingAlert(env, record);
        }
      } catch (err: any) {
        result.errors.push(`Candidate error (${candidate.event_uid}): ${err.message || String(err)}`);
      }
    }

    // 2. Log ingest cycle summary into D1
    const logStatus = result.errors.length > 0 ? 'error' : result.published > 0 || result.pending > 0 ? 'ok' : 'no_change';
    const detail = JSON.stringify(result);

    await env.DB.prepare(
      'INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)'
    )
      .bind('cron_cycle', logStatus, detail)
      .run();

    // 3. Health check evaluation & failure alert dispatch
    await evaluateAndTriggerAlerts(env, result.sources_status, result.errors);

  } catch (globalErr: any) {
    result.errors.push(`Global ingest cycle failure: ${globalErr.message || String(globalErr)}`);
    try {
      await env.DB.prepare(
        'INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)'
      )
        .bind('cron_cycle', 'error', globalErr.message || String(globalErr))
        .run();
    } catch {
      // Ignore secondary DB error
    }
  }

  return result;
}

export default {
  // Cron handler triggered every 2 minutes
  async scheduled(_event: ScheduledEvent, env: IngestEnv, ctx: ExecutionContext): Promise<void> {
    ctx.waitUntil(runIngestCycle(env));
  },

  // HTTP Fetch handler supporting /health and manual /trigger
  async fetch(request: Request, env: IngestEnv, ctx: ExecutionContext): Promise<Response> {
    const url = new URL(request.url);

    // Enhanced /health endpoint with rich inspection data
    if (request.method === 'GET' && url.pathname === '/health') {
      const healthData = await getIngestHealthStatus(env);
      return new Response(JSON.stringify(healthData), {
        status: healthData.status === 'error' ? 503 : 200,
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Manual /trigger for authorized admin execution
    if (request.method === 'POST' && url.pathname === '/trigger') {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '');

      if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const cycleResult = await runIngestCycle(env);
      return new Response(JSON.stringify({ success: true, result: cycleResult }), {
        headers: { 'Content-Type': 'application/json' }
      });
    }

    // Autonomous zero-browser X publisher (supports multipart/form-data or JSON + base64 image)
    if (request.method === 'POST' && url.pathname === '/post-x') {
      const authHeader = request.headers.get('Authorization') || '';
      const token = authHeader.replace(/^Bearer\s+/i, '').trim();

      if (!env.ADMIN_TOKEN || token !== env.ADMIN_TOKEN) {
        return new Response(JSON.stringify({ error: 'Unauthorized' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
      const contentType = (request.headers.get('Content-Type') || '').toLowerCase();

      let text = '';
      let imageBytes: Uint8Array | undefined;
      let mediaType = 'image/png';
      let mediaTestOnly = false;

      try {
        if (contentType.includes('multipart/form-data')) {
          const form = await request.formData();
          text = String(form.get('text') || '').trim();
          mediaTestOnly = String(form.get('mediaTestOnly') || '') === 'true';
          const mediaEntry = form.get('media') as unknown as (string | { arrayBuffer: () => Promise<ArrayBuffer>; type?: string } | null);
          if (mediaEntry && typeof mediaEntry !== 'string' && typeof mediaEntry.arrayBuffer === 'function') {
            const buf = await mediaEntry.arrayBuffer();
            if (buf.byteLength > MAX_IMAGE_BYTES) {
              return new Response(JSON.stringify({ error: 'Image exceeds 5MB limit' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' }
              });
            }
            if (buf.byteLength > 0) {
              imageBytes = new Uint8Array(buf);
              mediaType = mediaEntry.type || String(form.get('mediaType') || 'image/png');
            }
          }
        } else {
          const body = (await request.json()) as {
            text?: string;
            imageBase64?: string;
            mediaType?: string;
            mediaTestOnly?: boolean;
          };
          text = String(body?.text || '').trim();
          mediaTestOnly = Boolean(body?.mediaTestOnly);
          if (body?.mediaType) mediaType = String(body.mediaType);
          if (body?.imageBase64) {
            const cleaned = body.imageBase64.replace(/^data:[^;]+;base64,/, '').trim();
            const binStr = atob(cleaned);
            if (binStr.length > MAX_IMAGE_BYTES) {
              return new Response(JSON.stringify({ error: 'Image exceeds 5MB limit' }), {
                status: 400,
                headers: { 'Content-Type': 'application/json' }
              });
            }
            const bytes = new Uint8Array(binStr.length);
            for (let i = 0; i < binStr.length; i++) {
              bytes[i] = binStr.charCodeAt(i);
            }
            imageBytes = bytes;
          }
        }
      } catch {
        return new Response(JSON.stringify({ error: 'Invalid request payload' }), {
          status: 400,
          headers: { 'Content-Type': 'application/json' }
        });
      }

      const res = await postCustomTweetToX(env, { text, imageBytes, mediaType, mediaTestOnly });
      return new Response(
        JSON.stringify({
          success: res.ok,
          id: res.id,
          url: res.url,
          mediaId: res.mediaId,
          expiresAfterSecs: res.expiresAfterSecs,
          code: res.code,
          error: res.error,
          detail: res.detail
        }),
        {
          status: res.status,
          headers: { 'Content-Type': 'application/json' }
        }
      );
    }

    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

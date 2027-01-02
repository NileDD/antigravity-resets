import type { IngestEnv, ResetRecord, RawCandidate, SourceHealthStatus } from './types.ts';
import {
  fetchSocialDataTweets,
  fetchConfiguredRssFeeds,
  fetchAntigravityResetOrg,
  fetchAntigravityResetOnline,
  fetchAgyResetsCom,
  verifyTweetViaOEmbed
} from './sources.ts';
import { isDuplicateEvent, isStaleForAutoPublish, classifyCandidate, findPendingTrackerRow } from './classifier.ts';
import { generateResetSummary } from './summarizer.ts';
import { evaluateAndTriggerAlerts } from './alerts.ts';
import { getIngestHealthStatus } from './health.ts';
import { dispatchPublishedReset, dispatchPendingAlert, checkPendingCloudTakeover } from './dispatchers/index.ts';
import { maybeDispatchScheduledNewYearEmail } from '../../../src/api/newyear-email.ts';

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
    agyresets_count?: number;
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
      online_count: 0,
      agyresets_count: 0
    },
    sources_status: {
      socialdata: 'unconfigured',
      rss: 'unconfigured',
      org: 'unknown',
      online: 'unknown',
      agyresets: 'unknown'
    },
    errors: []
  };

  try {
    // 1. Gather candidates from primary sources (SocialData, RSS) & secondary backups in parallel
    const [socialDataRes, rssRes, orgRes, onlineRes, agyRes] = await Promise.all([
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
      }),
      fetchAgyResetsCom().catch((err) => {
        result.errors.push(`agyresets error: ${err.message || String(err)}`);
        return { candidates: [] as RawCandidate[], status: 'error', error: String(err) };
      })
    ]);

    result.sources.socialdata_count = socialDataRes.candidates.length;
    result.sources.rss_count = rssRes.candidates.length;
    result.sources.org_count = orgRes.candidates.length;
    result.sources.online_count = onlineRes.candidates.length;
    result.sources.agyresets_count = agyRes.candidates.length;

    result.sources_status.socialdata = socialDataRes.status;
    result.sources_status.rss = rssRes.status;
    result.sources_status.org = orgRes.status;
    result.sources_status.online = onlineRes.status;
    result.sources_status.agyresets = agyRes.status;

    if (socialDataRes.error) result.errors.push(`socialdata: ${socialDataRes.error}`);
    if (rssRes.error) result.errors.push(`rss: ${rssRes.error}`);
    if (orgRes.error) result.errors.push(`org: ${orgRes.error}`);
    if (onlineRes.error) result.errors.push(`online: ${onlineRes.error}`);
    if (agyRes.error) result.errors.push(`agyresets: ${agyRes.error}`);

    // Priority ordering: Primary sources first, then backups
    const candidates = [
      ...socialDataRes.candidates,
      ...rssRes.candidates,
      ...agyRes.candidates,
      ...orgRes.candidates,
      ...onlineRes.candidates
    ];
    result.processed = candidates.length;

    for (const rawCandidate of candidates) {
      let candidate = rawCandidate;
      try {
        // Hard recency guard: never auto-publish or blast emails for stale historical tweets (>72h old)
        if (isStaleForAutoPublish(candidate.reset_at)) {
          result.skipped++;
          continue;
        }

        // Skip already-known duplicates BEFORE calling external X oEmbed verification
        const earlyDup =
          candidate.source_type === 'primary_tracker'
            ? await isDuplicateEvent(env.DB, candidate.event_uid, candidate.reset_at, candidate.source_url)
            : false;
        if (earlyDup) {
          result.skipped++;
          continue;
        }

        // Zero-API-key first-hand corroboration: verify newly discovered tracker tweet URLs
        // directly against X's official public oEmbed endpoint for verbatim official text
        if (candidate.source_type === 'primary_tracker' && /status\/\d{15,22}/.test(candidate.source_url)) {
          const verified = await verifyTweetViaOEmbed(candidate.source_url);
          if (verified) {
            candidate = {
              event_uid: `x-status-${verified.tweetId}`,
              reset_at: verified.resetAt,
              source_type: 'x_rss',
              source_url: verified.canonicalUrl,
              source_author: verified.authorHandle,
              raw_text: verified.text
            };
          }
        }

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
            await dispatchPublishedReset(
              env,
              { id: promoted.id, ...classified, created_at: promoted.created_at },
              candidate.raw_text
            );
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
          await dispatchPublishedReset(env, record, candidate.raw_text);
        } else if (classified.status === 'pending') {
          result.pending++;
          await dispatchPendingAlert(env, record);
        }
      } catch (err: any) {
        result.errors.push(`Candidate error (${candidate.event_uid}): ${err.message || String(err)}`);
      }
    }

    // 2. Safety-net: take over any awaiting_mac / mac_claimed dispatch that timed out
    try {
      await checkPendingCloudTakeover(env);
    } catch (takeoverErr: any) {
      result.errors.push(`takeover error: ${takeoverErr?.message || String(takeoverErr)}`);
    }

    // 3. Log ingest cycle summary into D1 (throttle silent `no_change` rows to 1/hour to prevent table bloat & excess rows_read)
    const logStatus = result.errors.length > 0 ? 'error' : result.published > 0 || result.pending > 0 ? 'ok' : 'no_change';
    const isHourlyHeartbeat = new Date().getUTCMinutes() < 2;

    if (logStatus !== 'no_change' || isHourlyHeartbeat) {
      const detail = JSON.stringify(result);
      await env.DB.prepare(
        'INSERT INTO ingest_logs (source, status, detail) VALUES (?, ?, ?)'
      )
        .bind('cron_cycle', logStatus, detail)
        .run();
    }

    // Opportunistic hourly housekeeping: prune stale no_change logs (>7d) and expired rate-limit buckets (>2h)
    if (isHourlyHeartbeat) {
      await Promise.allSettled([
        env.DB.prepare(
          "DELETE FROM ingest_logs WHERE status = 'no_change' AND created_at < datetime('now', '-7 days')"
        ).run(),
        env.DB.prepare(
          "DELETE FROM tap_rate_limits WHERE minute_bucket < strftime('%Y-%m-%dT%H:%M', datetime('now', '-2 hours'))"
        ).run()
      ]);
    }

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
    ctx.waitUntil(
      Promise.allSettled([
        runIngestCycle(env),
        maybeDispatchScheduledNewYearEmail(env)
      ])
    );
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

    return new Response(JSON.stringify({ error: 'Not Found' }), {
      status: 404,
      headers: { 'Content-Type': 'application/json' }
    });
  }
};

import type { IngestEnv, IngestHealthResponse } from './types.ts';

export async function getIngestHealthStatus(env: IngestEnv): Promise<IngestHealthResponse> {
  let errorsLast24h = 0;
  let lastSocialDataSuccess: string | null = null;
  let lastRssSuccess: string | null = null;
  let lastOrgSuccess: string | null = null;
  let lastOnlineSuccess: string | null = null;

  let lastSocialDataStatus = env.SOCIALDATA_API_KEY ? 'unknown' : 'unconfigured';
  let lastRssStatus = env.RSS_FEED_URLS ? 'unknown' : 'unconfigured';
  let lastOrgStatus = 'unknown';
  let lastOnlineStatus = 'unknown';

  try {
    // 1. Errors in last 24h
    const errCountRow = await env.DB.prepare(
      "SELECT count(*) as count FROM ingest_logs WHERE status = 'error' AND created_at >= datetime('now', '-24 hours')"
    ).first<{ count: number }>();
    if (errCountRow) {
      errorsLast24h = Number(errCountRow.count || 0);
    }

    // 2. Query recent cron_cycle logs to inspect source health & last successes
    const { results } = await env.DB.prepare(
      "SELECT detail, created_at FROM ingest_logs WHERE source = 'cron_cycle' ORDER BY id DESC LIMIT 50"
    ).all<{ detail: string; created_at: string }>();

    if (results && results.length > 0) {
      // First cycle sets latest status
      try {
        const latestDetail = JSON.parse(results[0].detail);
        if (latestDetail.sources_status) {
          lastSocialDataStatus = latestDetail.sources_status.socialdata || lastSocialDataStatus;
          lastRssStatus = latestDetail.sources_status.rss || lastRssStatus;
          lastOrgStatus = latestDetail.sources_status.org || lastOrgStatus;
          lastOnlineStatus = latestDetail.sources_status.online || lastOnlineStatus;
        }
      } catch {
        // Fail soft
      }

      // Scan for last successful timestamps
      for (const row of results) {
        try {
          const detail = JSON.parse(row.detail);
          const st = detail.sources_status;
          if (st) {
            if (!lastSocialDataSuccess && st.socialdata === 'ok') {
              lastSocialDataSuccess = row.created_at;
            }
            if (!lastRssSuccess && st.rss === 'ok') {
              lastRssSuccess = row.created_at;
            }
            if (!lastOrgSuccess && st.org === 'ok') {
              lastOrgSuccess = row.created_at;
            }
            if (!lastOnlineSuccess && st.online === 'ok') {
              lastOnlineSuccess = row.created_at;
            }
          }
        } catch {
          // ignore corrupted row
        }
      }
    }
  } catch {
    // Fail soft
  }

  // Determine overall status
  const isAnyHealthy = lastSocialDataStatus === 'ok' || lastRssStatus === 'ok' || lastOrgStatus === 'ok' || lastOnlineStatus === 'ok';
  const isAnyBroken = lastSocialDataStatus === '401' || lastSocialDataStatus === '403' || lastOrgStatus === 'error' || lastOnlineStatus === 'error';
  
  let overallStatus: 'ok' | 'degraded' | 'error' = 'ok';
  if (!isAnyHealthy) {
    overallStatus = 'error';
  } else if (isAnyBroken) {
    overallStatus = 'degraded';
  }

  return {
    status: overallStatus,
    service: 'antigravity-resets-ingest',
    sources: {
      socialdata: {
        configured: Boolean(env.SOCIALDATA_API_KEY),
        lastStatus: lastSocialDataStatus,
        lastSuccessAt: lastSocialDataSuccess
      },
      rss: {
        configured: Boolean(env.RSS_FEED_URLS),
        lastStatus: lastRssStatus,
        lastSuccessAt: lastRssSuccess
      },
      org: {
        configured: true,
        lastStatus: lastOrgStatus,
        lastSuccessAt: lastOrgSuccess
      },
      online: {
        configured: true,
        lastStatus: lastOnlineStatus,
        lastSuccessAt: lastOnlineSuccess
      }
    },
    channels: {
      resendConfigured: Boolean(env.RESEND_API_KEY || env.BREVO_API_KEY),
      telegramConfigured: Boolean(env.TG_BOT_TOKEN && env.TG_CHANNEL_ID),
      xConfigured: Boolean(
        (env.X_API_KEY && env.X_ACCESS_TOKEN) ||
        env.X_OAUTH2_ACCESS_TOKEN ||
        env.X_OAUTH2_REFRESH_TOKEN
      ),
      adminAlertEmailConfigured: Boolean(env.ADMIN_ALERT_EMAIL),
      workersAiConfigured: Boolean(env.AI)
    },
    errorsLast24h
  };
}

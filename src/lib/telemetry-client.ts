/**
 * Unified Telemetry Client Layer
 * Coordinates real-time D1 API queries across the site.
 * Ensures exactly 1 request to /api/resets and 1 request to /api/tap on page load.
 */

export interface ResetItem {
  id: number;
  event_uid: string;
  reset_at: string;
  status: string;
  event_kind?: 'confirmed' | 'planned';
  confidence: string;
  scope: string;
  source_type: string;
  source_url: string;
  source_author?: string;
  summary_en: string;
  summary_zh: string;
  notified_at?: string | null;
  created_at?: string;
}

export interface TelemetryResponse {
  items: ResetItem[];
  latest?: ResetItem | null;
  planned?: ResetItem | null;
  stats?: {
    totalCount: number;
    averageIntervalSeconds: number;
    medianIntervalSeconds: number;
    predictedNextWindow?: {
      minResetAt: string;
      maxResetAt: string;
    } | null;
  };
  heatmap?: Array<{ date: string; count: number }>;
}

export interface ScopePresentation {
  labelEn: string;
  labelZh: string;
  badgeClass: string;
}

export function formatScope(scope: string, isZh = true): ScopePresentation {
  const s = (scope || '').toLowerCase();
  if (s === 'all_tiers' || s === 'all') {
    return {
      labelEn: 'ALL TIERS FULL RESET',
      labelZh: '全层级全量重置',
      badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
    };
  }
  if (s === 'pro_tier' || s === 'pro') {
    return {
      labelEn: 'PRO TIER BANKED',
      labelZh: 'Pro 专属存量配额',
      badgeClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-400 border-purple-500/30'
    };
  }
  return {
    labelEn: 'GLOBAL QUOTA RESET',
    labelZh: '全球通用配额重置',
    badgeClass: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-400 border-cyan-500/30'
  };
}

export function formatConfidence(confidence: string, isZh = true): string {
  const c = (confidence || '').toLowerCase();
  if (c === 'high') {
    return isZh ? '官方实锤认证' : 'VERIFIED OFFICIAL';
  }
  if (c === 'manual') {
    return isZh ? '人工实测确认' : 'MANUAL VERIFIED';
  }
  return isZh ? '社区待核实' : 'UNCONFIRMED SIGNAL';
}

export function formatSourceType(sourceType: string, isZh = true): string {
  return formatSourceBadge(sourceType, isZh).label;
}

export function formatSourceBadge(
  sourceType: string,
  isZh = true
): { label: string; badgeClass: string } {
  const s = (sourceType || '').toLowerCase();
  if (s === 'x_rss' || s === 'x' || s === 'twitter' || s === 'socialdata') {
    return {
      label: isZh ? 'X 官方直证' : 'OFFICIAL X POST',
      badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
    };
  }
  if (s === 'primary_tracker') {
    return {
      label: isZh ? '第三方追踪转述' : 'TRACKER RELAY',
      badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
    };
  }
  return {
    label: isZh ? '人工核验录入' : 'MANUAL VERIFIED',
    badgeClass: 'bg-zinc-500/10 text-[var(--text-secondary)] border-[var(--border-subtle)]'
  };
}

// Global cached telemetry promise to prevent duplicated network calls
let telemetryPromise: Promise<TelemetryResponse | null> | null = null;

export function fetchTelemetry(): Promise<TelemetryResponse | null> {
  if (telemetryPromise) return telemetryPromise;

  let sid = '';
  let adminToken = '';
  let refSource = '';
  try {
    const params = new URLSearchParams(window.location.search);
    const urlSid = (params.get('sid') || '').trim().toLowerCase();
    if (/^[a-f0-9]{12,24}$/.test(urlSid)) {
      localStorage.setItem('agy_sid', urlSid);
      sid = urlSid;
    } else {
      const saved = (localStorage.getItem('agy_sid') || '').trim().toLowerCase();
      if (/^[a-f0-9]{12,24}$/.test(saved)) sid = saved;
    }
    adminToken = (localStorage.getItem('agy_admin_token') || '').trim();

    const utmSource = (params.get('utm_source') || params.get('ref') || '').trim().toLowerCase();
    if (utmSource && /^[a-z0-9._-]{1,40}$/.test(utmSource)) {
      refSource = `utm:${utmSource}`;
    } else if (document.referrer) {
      const refUrl = new URL(document.referrer);
      if (refUrl.hostname && !refUrl.hostname.includes('reset-antigravity.com')) {
        refSource = refUrl.hostname.slice(0, 60);
      }
    }
  } catch {}

  const headers: Record<string, string> = {
    'X-Agy-Pageview': '1'
  };
  if (sid) headers['X-Agy-Sid'] = sid;
  if (adminToken) headers['X-Agy-Admin'] = adminToken;
  if (refSource) headers['X-Agy-Ref'] = refSource;

  telemetryPromise = fetch('/api/resets?limit=100', {
    headers
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch((err) => {
      console.warn('[Telemetry] API request failed:', err);
      return null;
    });

  return telemetryPromise;
}

// Global cached tap stats promise
let tapPromise: Promise<{ total: number; lastHour: number } | null> | null = null;

export function fetchTapStats(): Promise<{ total: number; lastHour: number } | null> {
  if (tapPromise) return tapPromise;

  tapPromise = fetch('/api/tap')
    .then((res) => (res.ok ? res.json() : null))
    .catch((err) => {
      console.warn('[Tap] API request failed:', err);
      return null;
    });

  return tapPromise;
}

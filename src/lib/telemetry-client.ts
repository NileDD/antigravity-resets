/**
 * Unified Telemetry Client Layer
 * Coordinates real-time D1 API queries across the site.
 * Ensures exactly 1 request to /api/resets and 1 request to /api/tap on homepage load,
 * and 1 lightweight POST /api/pageview on public subpages (/guide, /faq, /privacy, /terms).
 */

export type ClientLocale = 'en' | 'zh' | 'zh-Hant' | 'ja' | 'ko';

export function normalizeClientLocale(input?: string | boolean | null): ClientLocale {
  if (input === true) return 'zh';
  if (input === false || !input) return 'en';
  const low = input.trim().toLowerCase();
  if (low === 'zh' || low === 'zh-cn' || low === 'zh-hans') return 'zh';
  if (low === 'zh-hant') return 'zh-Hant';
  if (low === 'ja' || low === 'ja-jp') return 'ja';
  if (low === 'ko' || low === 'ko-kr') return 'ko';
  return 'en';
}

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
  summary_zh_hant?: string;
  summary_ja?: string;
  summary_ko?: string;
  notified_at?: string | null;
  created_at?: string;
}

export interface WatchBannerItem {
  id: string;
  tag: Record<ClientLocale, string>;
  body: Record<ClientLocale, string>;
  ctaLabel: Record<ClientLocale, string>;
  ctaHref: string;
}

export interface WatchBannerOverride {
  id: string;
  tag: Record<ClientLocale, string>;
  body: Record<ClientLocale, string>;
  ctaLabel: Record<ClientLocale, string>;
  ctaHref: string;
  items?: WatchBannerItem[];
  rotateMs?: number;
  expiresAt: string | null;
  updatedAt?: string;
}

export interface GeoCountryStat {
  code: string;
  tier: 1 | 2 | 3;
}

export interface GeoTelemetry {
  totalCountries: number;
  countries: GeoCountryStat[];
}

export interface TelemetryResponse {
  items: ResetItem[];
  latest?: ResetItem | null;
  planned?: ResetItem | null;
  watchBanner?: WatchBannerOverride | null;
  geo?: GeoTelemetry;
  stats?: {
    totalCount: number;
    averageIntervalSeconds: number;
    medianIntervalSeconds: number;
    activeSubscribers?: number;
    predictedNextWindow?: {
      minResetAt: string;
      maxResetAt: string;
    } | null;
  };
  heatmap?: Array<{ date: string; count: number }>;
}

export interface ScopePresentation {
  label: string;
  labelEn: string;
  labelZh: string;
  badgeClass: string;
}

const SCOPE_LABELS: Record<'all' | 'pro' | 'global', Record<ClientLocale, string>> = {
  all: {
    en: 'ALL TIERS FULL RESET',
    zh: '全层级全量重置',
    'zh-Hant': '全層級全量重置',
    ja: '全プラン一斉リセット',
    ko: '전체 플랜 일괄 리셋'
  },
  pro: {
    en: 'PRO TIER BANKED',
    zh: 'Pro 专属存量配额',
    'zh-Hant': 'Pro 專屬存量配額',
    ja: 'Pro プラン限定リセット',
    ko: 'Pro 플랜 전용 리셋'
  },
  global: {
    en: 'GLOBAL QUOTA RESET',
    zh: '全球通用配额重置',
    'zh-Hant': '全球通用配額重置',
    ja: 'グローバルクォータリセット',
    ko: '글로벌 쿼터 리셋'
  }
};

export function formatScope(scope: string, localeOrIsZh: ClientLocale | boolean = 'zh'): ScopePresentation {
  const loc = normalizeClientLocale(localeOrIsZh);
  const s = (scope || '').toLowerCase();
  if (s === 'all_tiers' || s === 'all') {
    return {
      label: SCOPE_LABELS.all[loc],
      labelEn: SCOPE_LABELS.all.en,
      labelZh: SCOPE_LABELS.all.zh,
      badgeClass: 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-400 border-emerald-500/30'
    };
  }
  if (s === 'pro_tier' || s === 'pro') {
    return {
      label: SCOPE_LABELS.pro[loc],
      labelEn: SCOPE_LABELS.pro.en,
      labelZh: SCOPE_LABELS.pro.zh,
      badgeClass: 'bg-purple-500/12 text-purple-700 dark:text-purple-400 border-purple-500/30'
    };
  }
  return {
    label: SCOPE_LABELS.global[loc],
    labelEn: SCOPE_LABELS.global.en,
    labelZh: SCOPE_LABELS.global.zh,
    badgeClass: 'bg-cyan-500/12 text-cyan-700 dark:text-cyan-400 border-cyan-500/30'
  };
}

const CONFIDENCE_LABELS: Record<'high' | 'manual' | 'low', Record<ClientLocale, string>> = {
  high: {
    en: 'VERIFIED OFFICIAL',
    zh: '官方实锤认证',
    'zh-Hant': '官方實證確認',
    ja: '公式確認済み',
    ko: '공식 확인됨'
  },
  manual: {
    en: 'MANUAL VERIFIED',
    zh: '人工实测确认',
    'zh-Hant': '人工實測確認',
    ja: '手動確認済み',
    ko: '수동 확인됨'
  },
  low: {
    en: 'UNCONFIRMED SIGNAL',
    zh: '社区待核实',
    'zh-Hant': '社群待核實',
    ja: '未確認シグナル',
    ko: '미확인 신호'
  }
};

export function formatConfidence(confidence: string, localeOrIsZh: ClientLocale | boolean = 'zh'): string {
  const loc = normalizeClientLocale(localeOrIsZh);
  const c = (confidence || '').toLowerCase();
  if (c === 'high') return CONFIDENCE_LABELS.high[loc];
  if (c === 'manual') return CONFIDENCE_LABELS.manual[loc];
  return CONFIDENCE_LABELS.low[loc];
}

const SOURCE_LABELS: Record<'x' | 'tracker' | 'manual', Record<ClientLocale, string>> = {
  x: {
    en: 'OFFICIAL X POST',
    zh: 'X 官方直证',
    'zh-Hant': 'X 官方直證',
    ja: '公式 X 投稿',
    ko: '공식 X 게시물'
  },
  tracker: {
    en: 'TRACKER RELAY',
    zh: '第三方追踪转述',
    'zh-Hant': '第三方追蹤轉述',
    ja: '外部トラッカー経由',
    ko: '외부 트래커 경유'
  },
  manual: {
    en: 'MANUAL VERIFIED',
    zh: '人工核验录入',
    'zh-Hant': '人工核驗登錄',
    ja: '手動検証済み',
    ko: '수동 검증됨'
  }
};

export function formatSourceType(sourceType: string, localeOrIsZh: ClientLocale | boolean = 'zh'): string {
  return formatSourceBadge(sourceType, localeOrIsZh).label;
}

export function formatSourceBadge(
  sourceType: string,
  localeOrIsZh: ClientLocale | boolean = 'zh'
): { label: string; badgeClass: string } {
  const loc = normalizeClientLocale(localeOrIsZh);
  const s = (sourceType || '').toLowerCase();
  if (s === 'x_rss' || s === 'x' || s === 'twitter' || s === 'socialdata') {
    return {
      label: SOURCE_LABELS.x[loc],
      badgeClass: 'bg-sky-500/10 text-sky-700 dark:text-sky-300 border-sky-500/25'
    };
  }
  if (s === 'primary_tracker') {
    return {
      label: SOURCE_LABELS.tracker[loc],
      badgeClass: 'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25'
    };
  }
  return {
    label: SOURCE_LABELS.manual[loc],
    badgeClass: 'bg-zinc-500/10 text-[var(--text-secondary)] border-[var(--border-subtle)]'
  };
}

export function pickEventSummary(
  evt: Pick<ResetItem, 'summary_en' | 'summary_zh'> &
    Partial<Pick<ResetItem, 'summary_zh_hant' | 'summary_ja' | 'summary_ko'>>,
  localeOrIsZh: ClientLocale | boolean
): string {
  const loc = normalizeClientLocale(localeOrIsZh);
  if (loc === 'zh-Hant') {
    return evt.summary_zh_hant || evt.summary_zh || evt.summary_en || '';
  }
  if (loc === 'zh') {
    return evt.summary_zh || evt.summary_en || '';
  }
  if (loc === 'ja') {
    return evt.summary_ja || evt.summary_en || evt.summary_zh || '';
  }
  if (loc === 'ko') {
    return evt.summary_ko || evt.summary_en || evt.summary_zh || '';
  }
  return evt.summary_en || evt.summary_zh || '';
}

function buildPageviewHeaders(): Record<string, string> {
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
  try {
    const rawPath = (window.location.pathname || '/').trim().toLowerCase();
    if (/^\/[a-z0-9/_-]{0,79}$/.test(rawPath)) {
      headers['X-Agy-Path'] = rawPath;
    }
  } catch {}
  if (sid) headers['X-Agy-Sid'] = sid;
  if (adminToken) headers['X-Agy-Admin'] = adminToken;
  if (refSource) headers['X-Agy-Ref'] = refSource;
  return headers;
}

// Global cached telemetry promise to prevent duplicated network calls
let telemetryPromise: Promise<TelemetryResponse | null> | null = null;

export function fetchTelemetry(): Promise<TelemetryResponse | null> {
  if (telemetryPromise) return telemetryPromise;

  telemetryPromise = fetch('/api/resets?limit=100', {
    headers: buildPageviewHeaders()
  })
    .then((res) => (res.ok ? res.json() : null))
    .catch((err) => {
      console.warn('[Telemetry] API request failed:', err);
      return null;
    });

  return telemetryPromise;
}

// Lightweight subpage pageview ping for /guide, /faq, /privacy, /terms (and localized routes)
let subpageTracked = false;

export function trackSubpageVisit(): void {
  if (subpageTracked) return;
  subpageTracked = true;

  fetch('/api/pageview', {
    method: 'POST',
    headers: buildPageviewHeaders(),
    keepalive: true
  }).catch(() => {
    // Non-blocking telemetry
  });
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

export type Locale = 'en' | 'zh' | 'zh-Hant' | 'ja' | 'ko';

export const SUPPORTED_LOCALES: readonly Locale[] = ['en', 'zh', 'zh-Hant', 'ja', 'ko'] as const;

export interface LocaleMeta {
  locale: Locale;
  urlSlug: string; // '' for default en, else 'zh' | 'zh-hant' | 'ja' | 'ko'
  pathPrefix: string; // '' | '/zh' | '/zh-hant' | '/ja' | '/ko'
  htmlLang: string; // BCP 47 tag for <html lang>
  hreflang: string; // BCP 47 tag for <link rel="alternate" hreflang>
  ogLocale: string;
  shortLabel: string;
  nativeLabel: string;
  dateLocale: string;
  rssPath: string;
  ogImage: string;
}

export const LOCALE_META: Record<Locale, LocaleMeta> = {
  en: {
    locale: 'en',
    urlSlug: '',
    pathPrefix: '',
    htmlLang: 'en',
    hreflang: 'en',
    ogLocale: 'en_US',
    shortLabel: 'EN',
    nativeLabel: 'English',
    dateLocale: 'en-US',
    rssPath: '/feed.xml',
    ogImage: '/og-en.png',
  },
  zh: {
    locale: 'zh',
    urlSlug: 'zh',
    pathPrefix: '/zh',
    htmlLang: 'zh-Hans',
    hreflang: 'zh-Hans',
    ogLocale: 'zh_CN',
    shortLabel: '简中',
    nativeLabel: '简体中文',
    dateLocale: 'zh-CN',
    rssPath: '/zh/feed.xml',
    ogImage: '/og-zh.png',
  },
  'zh-Hant': {
    locale: 'zh-Hant',
    urlSlug: 'zh-hant',
    pathPrefix: '/zh-hant',
    htmlLang: 'zh-Hant',
    hreflang: 'zh-Hant',
    ogLocale: 'zh_Hant',
    shortLabel: '繁中',
    nativeLabel: '繁體中文',
    dateLocale: 'zh-Hant',
    rssPath: '/zh/feed.xml',
    ogImage: '/og-zh-hant.png',
  },
  ja: {
    locale: 'ja',
    urlSlug: 'ja',
    pathPrefix: '/ja',
    htmlLang: 'ja',
    hreflang: 'ja',
    ogLocale: 'ja_JP',
    shortLabel: '日本語',
    nativeLabel: '日本語',
    dateLocale: 'ja-JP',
    rssPath: '/feed.xml',
    ogImage: '/og-ja.png',
  },
  ko: {
    locale: 'ko',
    urlSlug: 'ko',
    pathPrefix: '/ko',
    htmlLang: 'ko',
    hreflang: 'ko',
    ogLocale: 'ko_KR',
    shortLabel: '한국어',
    nativeLabel: '한국어',
    dateLocale: 'ko-KR',
    rssPath: '/feed.xml',
    ogImage: '/og-ko.png',
  },
};

export const PREFIXED_LOCALE_PATHS: Array<{ slug: string; locale: Locale }> = [
  { slug: 'zh', locale: 'zh' },
  { slug: 'zh-hant', locale: 'zh-Hant' },
  { slug: 'ja', locale: 'ja' },
  { slug: 'ko', locale: 'ko' },
];

export function normalizeLocale(input?: string | null): Locale {
  const low = (input || '').trim().toLowerCase();
  if (low === 'zh' || low === 'zh-cn' || low === 'zh-hans') return 'zh';
  if (low === 'zh-hant') return 'zh-Hant';
  if (low === 'ja' || low === 'ja-jp') return 'ja';
  if (low === 'ko' || low === 'ko-kr') return 'ko';
  return 'en';
}

/**
 * Strip any locale prefix (/zh-hant, /zh, /ja, /ko) from a pathname, returning '/' or '/guide' etc.
 */
export function stripLocalePrefix(pathname: string): string {
  const clean = pathname || '/';
  // Check /zh-hant before /zh so prefix matching never truncates /zh-hant to -hant
  for (const prefix of ['/zh-hant', '/zh-Hant', '/zh', '/ja', '/ko']) {
    if (clean === prefix || clean === `${prefix}/`) {
      return '/';
    }
    if (clean.startsWith(`${prefix}/`)) {
      return clean.slice(prefix.length) || '/';
    }
  }
  return clean;
}

/**
 * Build a canonical localized URL path with trailing slash for page routes
 * (matches Astro static directory output, sitemap, and <link rel="canonical"> so
 * internal links never trigger 307 redirects).
 */
export function localePath(locale: Locale, subPath = '/'): string {
  const prefix = LOCALE_META[locale].pathPrefix;
  if (!subPath || subPath === '/') {
    return prefix ? `${prefix}/` : '/';
  }
  if (subPath.startsWith('#')) {
    return prefix ? `${prefix}/${subPath}` : `/${subPath}`;
  }
  const hashIdx = subPath.indexOf('#');
  const rawPath = hashIdx >= 0 ? subPath.slice(0, hashIdx) : subPath;
  const hash = hashIdx >= 0 ? subPath.slice(hashIdx) : '';
  const normalized = rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
  const withSlash = normalized.endsWith('/') || /\.[a-z0-9]+$/i.test(normalized)
    ? normalized
    : `${normalized}/`;
  return `${prefix}${withSlash}${hash}`;
}

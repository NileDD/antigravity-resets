/**
 * Antigravity Resets (reset-antigravity.com)
 * 5-Locale Dictionary (en, zh, zh-Hant, ja, ko) & Localization Helpers
 */

import { en } from './en.ts';
import { zh } from './zh.ts';
import { zhHant } from './zh-hant.ts';
import { ja } from './ja.ts';
import { ko } from './ko.ts';
import type { Locale } from './locales.ts';
import type { Translations } from './types.ts';

export type { Locale, LocaleMeta } from './locales.ts';
export {
  SUPPORTED_LOCALES,
  LOCALE_META,
  PREFIXED_LOCALE_PATHS,
  normalizeLocale,
  stripLocalePrefix,
  localePath,
} from './locales.ts';
export type { Translations, FaqEntry, GuideSectionText } from './types.ts';

export const translations: Record<Locale, Translations> = {
  en,
  zh,
  'zh-Hant': zhHant,
  ja,
  ko,
};

/**
 * Interpolation helper for string templates containing `{var}`
 */
export function formatString(template: string, values: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (_, key) => {
    return values[key] !== undefined ? String(values[key]) : `{${key}}`;
  });
}

/**
 * Format relative time in a human-friendly format for a given locale
 */
export function formatRelativeTime(secondsAgo: number, locale: Locale): string {
  const sec = Math.floor(secondsAgo);
  if (sec < 60) {
    if (locale === 'zh' || locale === 'zh-Hant') return `${sec} 秒前`;
    if (locale === 'ja') return `${sec}秒前`;
    if (locale === 'ko') return `${sec}초 전`;
    return `${sec}s ago`;
  }
  const minutes = Math.floor(sec / 60);
  if (minutes < 60) {
    if (locale === 'zh') return `${minutes} 分钟前`;
    if (locale === 'zh-Hant') return `${minutes} 分鐘前`;
    if (locale === 'ja') return `${minutes}分前`;
    if (locale === 'ko') return `${minutes}분 전`;
    return `${minutes}m ago`;
  }
  const hours = Math.floor(minutes / 60);
  if (hours < 24) {
    if (locale === 'zh') return `${hours} 小时前`;
    if (locale === 'zh-Hant') return `${hours} 小時前`;
    if (locale === 'ja') return `${hours}時間前`;
    if (locale === 'ko') return `${hours}시간 전`;
    return `${hours}h ago`;
  }
  const days = Math.floor(hours / 24);
  if (locale === 'zh' || locale === 'zh-Hant') return `${days} 天前`;
  if (locale === 'ja') return `${days}日前`;
  if (locale === 'ko') return `${days}일 전`;
  return `${days}d ago`;
}

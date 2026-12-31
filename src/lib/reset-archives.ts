import rawEvents from '../../data/historical-resets.json' with { type: 'json' };
import type { ResetItem } from './telemetry-client.ts';

export type GapPace = 'baseline' | 'faster' | 'typical' | 'slower';

export interface ResetArchiveEntry {
  slug: string;
  dateStr: string;
  sequenceNumber: number; // 1-based chronological order
  totalArchiveCount: number;
  event: ResetItem;
  gapFromPrevDays: string | null;
  medianIntervalDays: string | null;
  gapPace: GapPace;
  snowflakeId: string | null;
  snowflakeDecodedUtc: string | null;
  prevSlug: string | null;
  prevDate: string | null;
  nextSlug: string | null;
  nextDate: string | null;
}

export function extractTweetStatusId(url?: string | null): string | null {
  if (!url) return null;
  const match = String(url).match(/(?:x|twitter)\.com\/[^/]+\/status\/(\d{10,25})/i);
  return match ? match[1] : null;
}

export function decodeSnowflakeUtc(statusId: string | null): string | null {
  if (!statusId || !/^\d{10,25}$/.test(statusId)) return null;
  try {
    const ms = Number((BigInt(statusId) >> 22n) + 1288834974657n);
    if (!Number.isFinite(ms)) return null;
    return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
  } catch {
    return null;
  }
}

export function getNearbyArchives(
  archives: ResetArchiveEntry[],
  currentSlug: string,
  windowSize = 5
): ResetArchiveEntry[] {
  if (archives.length === 0 || windowSize <= 0) return [];
  const idx = archives.findIndex((e) => e.slug === currentSlug);
  const clampedSize = Math.min(windowSize, archives.length);
  if (idx === -1) {
    return archives.slice(-clampedSize).reverse();
  }
  const half = Math.floor(clampedSize / 2);
  let start = idx - half;
  let end = start + clampedSize;
  if (start < 0) {
    start = 0;
    end = clampedSize;
  } else if (end > archives.length) {
    end = archives.length;
    start = Math.max(0, end - clampedSize);
  }
  return archives.slice(start, end).reverse();
}

export function buildResetArchives(events: ResetItem[]): ResetArchiveEntry[] {
  const chronological = [...events]
    .filter((e) => e && typeof e.reset_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.reset_at))
    .sort((a, b) => Date.parse(a.reset_at) - Date.parse(b.reset_at));

  const diffDaysList: number[] = [];
  for (let i = 1; i < chronological.length; i++) {
    const diffMs = Date.parse(chronological[i].reset_at) - Date.parse(chronological[i - 1].reset_at);
    if (diffMs > 0) diffDaysList.push(diffMs / 86400000);
  }
  diffDaysList.sort((a, b) => a - b);
  let medianDaysNum: number | null = null;
  if (diffDaysList.length > 0) {
    const mid = Math.floor(diffDaysList.length / 2);
    medianDaysNum =
      diffDaysList.length % 2 !== 0
        ? diffDaysList[mid]
        : (diffDaysList[mid - 1] + diffDaysList[mid]) / 2;
  }
  const medianIntervalDays = medianDaysNum !== null ? medianDaysNum.toFixed(1) : null;
  const totalArchiveCount = chronological.length;

  const seenDateCounts = new Map<string, number>();
  const baseEntries: ResetArchiveEntry[] = chronological.map((event, idx) => {
    const dateStr = event.reset_at.slice(0, 10);
    const seen = (seenDateCounts.get(dateStr) || 0) + 1;
    seenDateCounts.set(dateStr, seen);
    const slug = seen === 1 ? dateStr : `${dateStr}-${seen}`;

    const prevEvent = idx > 0 ? chronological[idx - 1] : null;
    const diffMs = prevEvent ? Date.parse(event.reset_at) - Date.parse(prevEvent.reset_at) : 0;
    const gapDaysNum = prevEvent && diffMs > 0 ? diffMs / 86400000 : null;
    const gapFromPrevDays = gapDaysNum !== null ? gapDaysNum.toFixed(1) : null;

    let gapPace: GapPace = 'baseline';
    if (gapDaysNum !== null && medianDaysNum !== null) {
      if (gapDaysNum < medianDaysNum - 0.5) gapPace = 'faster';
      else if (gapDaysNum > medianDaysNum + 0.5) gapPace = 'slower';
      else gapPace = 'typical';
    }

    const snowflakeId = extractTweetStatusId(event.source_url);

    return {
      slug,
      dateStr,
      sequenceNumber: idx + 1,
      totalArchiveCount,
      event,
      gapFromPrevDays,
      medianIntervalDays,
      gapPace,
      snowflakeId,
      snowflakeDecodedUtc: decodeSnowflakeUtc(snowflakeId),
      prevSlug: null,
      prevDate: null,
      nextSlug: null,
      nextDate: null,
    };
  });

  for (let i = 0; i < baseEntries.length; i++) {
    if (i > 0) {
      baseEntries[i].prevSlug = baseEntries[i - 1].slug;
      baseEntries[i].prevDate = baseEntries[i - 1].dateStr;
    }
    if (i < baseEntries.length - 1) {
      baseEntries[i].nextSlug = baseEntries[i + 1].slug;
      baseEntries[i].nextDate = baseEntries[i + 1].dateStr;
    }
  }

  return baseEntries;
}

export const RESET_ARCHIVES: ResetArchiveEntry[] = buildResetArchives(rawEvents as ResetItem[]);

export const RESET_SLUG_BY_UID: Map<string, string> = new Map(
  RESET_ARCHIVES.map((entry) => [entry.event.event_uid, entry.slug])
);

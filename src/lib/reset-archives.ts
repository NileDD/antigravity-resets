import rawEvents from '../../data/historical-resets.json' with { type: 'json' };
import type { ResetItem } from './telemetry-client.ts';

export interface ResetArchiveEntry {
  slug: string;
  dateStr: string;
  sequenceNumber: number; // 1-based chronological order
  event: ResetItem;
  gapFromPrevDays: string | null;
  snowflakeId: string | null;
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

export function buildResetArchives(events: ResetItem[]): ResetArchiveEntry[] {
  const chronological = [...events]
    .filter((e) => e && typeof e.reset_at === 'string' && /^\d{4}-\d{2}-\d{2}/.test(e.reset_at))
    .sort((a, b) => Date.parse(a.reset_at) - Date.parse(b.reset_at));

  const seenDateCounts = new Map<string, number>();
  const baseEntries = chronological.map((event, idx) => {
    const dateStr = event.reset_at.slice(0, 10);
    const seen = (seenDateCounts.get(dateStr) || 0) + 1;
    seenDateCounts.set(dateStr, seen);
    const slug = seen === 1 ? dateStr : `${dateStr}-${seen}`;

    const prevEvent = idx > 0 ? chronological[idx - 1] : null;
    const diffMs = prevEvent ? Date.parse(event.reset_at) - Date.parse(prevEvent.reset_at) : 0;
    const gapFromPrevDays = prevEvent && diffMs > 0 ? (diffMs / 86400000).toFixed(1) : null;

    return {
      slug,
      dateStr,
      sequenceNumber: idx + 1,
      event,
      gapFromPrevDays,
      snowflakeId: extractTweetStatusId(event.source_url),
      prevSlug: null as string | null,
      prevDate: null as string | null,
      nextSlug: null as string | null,
      nextDate: null as string | null,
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

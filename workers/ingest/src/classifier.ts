import type { RawCandidate, ClassifiedReset } from './types.ts';
import { TARGET_AUTHORS } from './sources.ts';

// High-confidence confirmation keywords (strong indicators)
const STRONG_KEYWORDS = [
  /quota\s+reset/i,
  /antigravity\s+quota.*reset/i,
  /resets?\s+(?:are|is)\s+(?:live|back|active|here)/i,
  /quotas?\s+(?:have\s+been\s+)?restored/i,
  /refilled\s+(?:our|the)?\s*quota/i,
  /all\s+resets?\s+(?:triggered|occurred)/i,
  /gemini\s+and\s+argon\s+quota/i,
  /banked\s+reset/i,
  /reset\s+everyone(?:'s)?\s+quota/i,
  /resetting\s+[\w\s]{0,30}quota/i,
  /\bAGY\b.*reset/i,
  /reset.*\bAGY\b/i
];

// Target Antigravity official team authors whose affirmative reset statements are verified
// Stored lowercased without leading '@' for case-insensitive matching
export const OFFICIAL_AUTHORS = new Set([
  ...TARGET_AUTHORS.map((handle) => handle.toLowerCase()),
  'antigravity_ops'
]);

function normalizeAuthor(author?: string | null): string {
  return (author || '').trim().toLowerCase().replace(/^@+/, '');
}

// Negative filters (false positives, inquiries, complaints without reset)
const NEGATIVE_PATTERNS = [
  /when\s+will.*reset/i,
  /did\s+it\s+reset\??/i,
  /waiting\s+for.*reset/i,
  /still\s+no\s+reset/i,
  /out\s+of\s+quota/i,
  /\bgit\s+reset\b/i,
  /\bpassword\s+reset\b/i,
  /\breset\s+(?:my\s+)?password\b/i,
  /\breset\s+zoom\b/i,
  /\bzoom\s+reset\b/i
];

/**
 * Check if the raw candidate is a duplicate in D1 database
 */
export async function isDuplicateEvent(
  db: D1Database,
  eventUid: string,
  resetAt: string,
  sourceUrl?: string
): Promise<boolean> {
  // 1. Direct UID match
  const exact = await db
    .prepare('SELECT id FROM resets WHERE event_uid = ? LIMIT 1')
    .bind(eventUid)
    .first();
  if (exact) return true;

  // 2. Extracted Tweet Status ID match from source_url
  if (sourceUrl) {
    const statusMatch = sourceUrl.match(/status\/(\d+)/);
    if (statusMatch) {
      const tweetId = statusMatch[1];
      const matchStatus = await db
        .prepare("SELECT id FROM resets WHERE source_url LIKE ? LIMIT 1")
        .bind(`%status/${tweetId}%`)
        .first();
      if (matchStatus) return true;
    }
  }

  // 3. Proximity check: ignore if an event already exists within 6 hours (21600 seconds)
  // so secondary team confirmation tweets (e.g. 2-3h after lead announcement) never duplicate or re-email
  const targetEpoch = Math.floor(new Date(resetAt).getTime() / 1000);
  const minEpoch = new Date((targetEpoch - 21600) * 1000).toISOString();
  const maxEpoch = new Date((targetEpoch + 21600) * 1000).toISOString();

  const nearby = await db
    .prepare('SELECT id FROM resets WHERE reset_at BETWEEN ? AND ? AND status != "rejected" LIMIT 1')
    .bind(minEpoch, maxEpoch)
    .first();

  return Boolean(nearby);
}

export const MAX_AUTO_PUBLISH_AGE_MS = 72 * 60 * 60 * 1000;

/**
 * Guard against re-publishing or emailing subscribers for stale historical events
 * scraped from archive lists (older than 72 hours).
 */
export function isStaleForAutoPublish(
  resetAt: string,
  nowMs = Date.now(),
  maxAgeMs = MAX_AUTO_PUBLISH_AGE_MS
): boolean {
  const ts = new Date(resetAt).getTime();
  if (!Number.isFinite(ts)) return true;
  return nowMs - ts > maxAgeMs;
}

const PLANNED_PATTERNS = [
  /\b(will\s+reset|will\s+be\s+reset(?:ting)?|scheduled\s+(?:for|to)|planned\s+(?:reset|maintenance)|upcoming\s+(?:reset|maintenance)|rolling\s+out\s+soon|starting\s+(?:soon|tomorrow|at)|next\s+week)\b/i,
  /即将重置|计划重置|预计将于|预告/
];

export function detectEventKind(candidate: Pick<RawCandidate, 'raw_text' | 'hint_kind'>): 'confirmed' | 'planned' {
  if (candidate.hint_kind === 'planned') return 'planned';
  const text = candidate.raw_text || '';
  if (PLANNED_PATTERNS.some((re) => re.test(text))) {
    return 'planned';
  }
  return 'confirmed';
}

const GLOBAL_SCOPE_PATTERNS = [
  /\b(all\s+(?:users?|gemini|antigravity)|everyone(?:'s)?|global(?:ly)?|all\s+tiers?|free\s+and\s+pro)\b/i,
  /全员|全部用户|全球|所有用户/
];

const PRO_ONLY_SCOPE_PATTERNS = [
  /\b(pro\s+(?:tier|users?|subscribers?|plan|only)|only\s+(?:for\s+)?pro|ai\s+pro\b|banked\s+reset)\b/i
];

/**
 * Determine reset scope conservatively without substring false positives (e.g. "product").
 * Defaults to "global"; only returns "pro_tier" for explicit Pro-only / banked resets
 * when no global/all-user wording is present.
 */
export function detectResetScope(text: string): 'global' | 'pro_tier' {
  const input = String(text || '');
  if (GLOBAL_SCOPE_PATTERNS.some((re) => re.test(input))) {
    return 'global';
  }
  if (PRO_ONLY_SCOPE_PATTERNS.some((re) => re.test(input))) {
    return 'pro_tier';
  }
  return 'global';
}

/**
 * Classify raw text and metadata into high confidence (published) or low confidence (pending)
 */
export function classifyCandidate(candidate: RawCandidate): ClassifiedReset | null {
  const text = candidate.raw_text;

  // Filter out pure inquiries / complaints
  for (const neg of NEGATIVE_PATTERNS) {
    if (neg.test(text)) {
      return null;
    }
  }

  const eventKind = detectEventKind(candidate);
  const isStrong = STRONG_KEYWORDS.some((re) => re.test(text));
  const isTrackerBackup = candidate.source_type === 'primary_tracker';
  const isOfficialAuthor = candidate.source_author ? OFFICIAL_AUTHORS.has(normalizeAuthor(candidate.source_author)) : false;

  // Trust rule: only first-hand posts by official team accounts are auto-published.
  // Third-party tracker sites (backup sources) and non-official authors can never
  // self-certify as "VERIFIED OFFICIAL"; they go to the admin review queue instead.
  if (!isTrackerBackup && isOfficialAuthor && (isStrong || /reset|quota/i.test(text))) {
    // High confidence
    const authorStr = candidate.source_author || 'Tracker Signal';
    return {
      event_uid: candidate.event_uid,
      reset_at: candidate.reset_at,
      status: 'published',
      event_kind: eventKind,
      confidence: 'high',
      scope: detectResetScope(text),
      source_type: candidate.source_type,
      source_url: candidate.source_url,
      source_author: candidate.source_author,
      summary_en:
        eventKind === 'planned'
          ? `Google Antigravity upcoming quota reset notice via ${authorStr}.`
          : `Google Antigravity global quota reset confirmed via ${authorStr}.`,
      summary_zh:
        eventKind === 'planned'
          ? `通过 ${authorStr} 发布 Google Antigravity 即将重置配额预告。`
          : `通过 ${authorStr} 确认 Google Antigravity 全球配额已重置。`
    };
  }

  // Moderate mention - flag as low confidence pending draft
  if (isStrong || /quota|reset|antigravity/i.test(text)) {
    return {
      event_uid: candidate.event_uid,
      reset_at: candidate.reset_at,
      status: 'pending',
      event_kind: eventKind,
      confidence: 'low',
      scope: 'global',
      source_type: candidate.source_type,
      source_url: candidate.source_url,
      source_author: candidate.source_author,
      summary_en: `Potential Antigravity quota reset signal detected from ${candidate.source_author || 'source'}. Awaiting confirmation.`,
      summary_zh: `检测到疑似 Antigravity 额度重置信号（来源：${candidate.source_author || '外部监测'}），待管理员审核。`
    };
  }

  return null;
}

interface PendingTrackerRow {
  id: number;
}

/**
 * Corroboration: when an official first-hand candidate arrives for an event that a
 * third-party tracker already queued as `pending`, return that pending row so the caller
 * can promote it to `published` instead of treating the official post as a duplicate.
 */
export async function findPendingTrackerRow(
  db: D1Database,
  candidate: Pick<RawCandidate, 'event_uid' | 'source_url'>
): Promise<PendingTrackerRow | null> {
  const byUid = await db
    .prepare("SELECT id FROM resets WHERE event_uid = ? AND status = 'pending' AND source_type = 'primary_tracker' LIMIT 1")
    .bind(candidate.event_uid)
    .first<PendingTrackerRow>();
  if (byUid) return byUid;

  const statusMatch = candidate.source_url?.match(/status\/(\d+)/);
  if (!statusMatch) return null;
  const byStatus = await db
    .prepare("SELECT id FROM resets WHERE status = 'pending' AND source_type = 'primary_tracker' AND source_url LIKE ? LIMIT 1")
    .bind(`%status/${statusMatch[1]}%`)
    .first<PendingTrackerRow>();
  return byStatus || null;
}

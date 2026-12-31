export interface NewYearTimezone {
  id:
    | 'akl'
    | 'syd'
    | 'tyo'
    | 'bjs'
    | 'bkk'
    | 'del'
    | 'dxb'
    | 'par'
    | 'lon'
    | 'rio'
    | 'nyc'
    | 'sfo';
  offsetLabel: string;
  midnightUtcMs: number;
  x: number;
  y: number;
}

/**
 * 12 East -> West global New Year timezones mapped to normalized coordinates
 * matching the world map SVG viewBox="0 0 960 450".
 */
export const NEW_YEAR_TIMEZONES: readonly NewYearTimezone[] = [
  { id: 'akl', offsetLabel: 'UTC+13', midnightUtcMs: Date.UTC(2026, 11, 31, 11, 0, 0), x: 0.942, y: 0.785 },
  { id: 'syd', offsetLabel: 'UTC+11', midnightUtcMs: Date.UTC(2026, 11, 31, 13, 0, 0), x: 0.877, y: 0.74 },
  { id: 'tyo', offsetLabel: 'UTC+9', midnightUtcMs: Date.UTC(2026, 11, 31, 15, 0, 0), x: 0.867, y: 0.34 },
  { id: 'bjs', offsetLabel: 'UTC+8', midnightUtcMs: Date.UTC(2026, 11, 31, 16, 0, 0), x: 0.804, y: 0.42 },
  { id: 'bkk', offsetLabel: 'UTC+7', midnightUtcMs: Date.UTC(2026, 11, 31, 17, 0, 0), x: 0.768, y: 0.495 },
  { id: 'del', offsetLabel: 'UTC+5:30', midnightUtcMs: Date.UTC(2026, 11, 31, 18, 30, 0), x: 0.706, y: 0.405 },
  { id: 'dxb', offsetLabel: 'UTC+4', midnightUtcMs: Date.UTC(2026, 11, 31, 20, 0, 0), x: 0.645, y: 0.4 },
  { id: 'par', offsetLabel: 'UTC+1', midnightUtcMs: Date.UTC(2026, 11, 31, 23, 0, 0), x: 0.514, y: 0.255 },
  { id: 'lon', offsetLabel: 'UTC+0', midnightUtcMs: Date.UTC(2027, 0, 1, 0, 0, 0), x: 0.494, y: 0.228 },
  { id: 'rio', offsetLabel: 'UTC-3', midnightUtcMs: Date.UTC(2027, 0, 1, 3, 0, 0), x: 0.38, y: 0.7 },
  { id: 'nyc', offsetLabel: 'UTC-5', midnightUtcMs: Date.UTC(2027, 0, 1, 5, 0, 0), x: 0.298, y: 0.3 },
  { id: 'sfo', offsetLabel: 'UTC-8', midnightUtcMs: Date.UTC(2027, 0, 1, 8, 0, 0), x: 0.179, y: 0.32 },
] as const;

export interface TimezoneWaveState {
  celebratedIds: string[];
  justCrossed: NewYearTimezone | null;
  nextZone: NewYearTimezone | null;
  allCelebrated: boolean;
  progressCount: number;
}

export function formatCountdownHms(remainingMs: number): string {
  if (remainingMs <= 0) return '00:00:00';
  const totalSec = Math.ceil(remainingMs / 1000);
  const days = Math.floor(totalSec / 86400);
  const hours = Math.floor((totalSec % 86400) / 3600);
  const mins = Math.floor((totalSec % 3600) / 60);
  const secs = totalSec % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  const hms = `${pad(hours)}:${pad(mins)}:${pad(secs)}`;
  return days > 0 ? `${days}d ${hms}` : hms;
}

export function getTimezoneWaveState(
  nowMs: number,
  celebrationWindowMs = 600_000,
): TimezoneWaveState {
  const celebratedIds: string[] = [];
  let justCrossed: NewYearTimezone | null = null;
  let nextZone: NewYearTimezone | null = null;

  for (const tz of NEW_YEAR_TIMEZONES) {
    if (nowMs >= tz.midnightUtcMs) {
      celebratedIds.push(tz.id);
      const elapsed = nowMs - tz.midnightUtcMs;
      if (elapsed >= 0 && elapsed < celebrationWindowMs) {
        justCrossed = tz;
      }
    } else if (!nextZone) {
      nextZone = tz;
    }
  }

  return {
    celebratedIds,
    justCrossed,
    nextZone,
    allCelebrated: nextZone === null,
    progressCount: celebratedIds.length,
  };
}

export function parseSimTimeOffset(search: string, realNowMs = Date.now()): number {
  if (!search) return 0;
  try {
    const params = new URLSearchParams(search);
    const raw = params.get('simTime');
    if (!raw) return 0;
    const parsed = Date.parse(raw);
    if (!Number.isFinite(parsed)) return 0;
    return parsed - realNowMs;
  } catch {
    return 0;
  }
}

export type GreetingPhase = 'nye' | '2027' | '';

export function resolveGreetingPhase(localDate: Date, search = ''): GreetingPhase {
  if (search) {
    try {
      const params = new URLSearchParams(search);
      const force = (params.get('greet') || '').toLowerCase();
      if (force === '0' || force === 'off') return '';
      if (force === 'nye' || force === '2026') return 'nye';
      if (force === '2027' || force === 'ny') return '2027';
    } catch {
      // ignore malformed query string
    }
  }

  const y = localDate.getFullYear();
  const m = localDate.getMonth();
  const d = localDate.getDate();

  if (y === 2026 && m === 11 && d === 31) return 'nye';
  if (y === 2027 && m === 0 && d >= 1 && d <= 5) return '2027';
  return '';
}

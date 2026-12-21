const MS_PER_DAY = 86_400_000;

/** Format a local Date object as YYYY-MM-DD without UTC drift. */
export function toISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Today's local date as YYYY-MM-DD. */
export function getTodayISO(): string {
  return toISODate(new Date());
}

/** Parse YYYY-MM-DD into a local Date at noon to avoid DST edge cases. */
export function parseISODate(iso: string): Date {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) {
    return new Date();
  }
  const year = Number(match[1]);
  const month = Number(match[2]) - 1;
  const day = Number(match[3]);
  return new Date(year, month, day, 12, 0, 0, 0);
}

/** Check if a string is a valid YYYY-MM-DD calendar date. */
export function isValidISODate(iso: string): boolean {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const date = new Date(year, month - 1, day, 12, 0, 0, 0);
  return (
    date.getFullYear() === year &&
    date.getMonth() === month - 1 &&
    date.getDate() === day
  );
}

/** Add signed integer days to a YYYY-MM-DD date string. */
export function addDays(iso: string, days: number): string {
  const date = parseISODate(iso);
  date.setDate(date.getDate() + days);
  return toISODate(date);
}

/** Whole-day difference (a - b) between two YYYY-MM-DD dates. */
export function diffDays(aISO: string, bISO: string): number {
  const a = parseISODate(aISO);
  const b = parseISODate(bISO);
  return Math.round((a.getTime() - b.getTime()) / MS_PER_DAY);
}

/** Format YYYY-MM-DD as "21 Dec 2026" or "21 Dec" (if omitYear). */
export function formatDisplayDate(iso: string, options?: { omitYear?: boolean }): string {
  if (!isValidISODate(iso)) return iso || '—';
  const date = parseISODate(iso);
  const fmt = new Intl.DateTimeFormat('en-IN', {
    day: '2-digit',
    month: 'short',
    ...(options?.omitYear ? {} : { year: 'numeric' }),
  });
  return fmt.format(date);
}

/** Format weekday short name, e.g. "Mon", "Tue". */
export function formatWeekday(iso: string): string {
  if (!isValidISODate(iso)) return '';
  return new Intl.DateTimeFormat('en-IN', { weekday: 'short' }).format(parseISODate(iso));
}

/** Return true if both YYYY-MM-DD strings fall in the same year-month. */
export function isSameMonth(aISO: string, bISO: string): boolean {
  return aISO.slice(0, 7) === bISO.slice(0, 7);
}

export interface CutoffOption {
  value: string;
  label: string;
  shortLabel: string;
}

export const DEFAULT_CUTOFF_TIME = 'same_24';

export const CUTOFF_OPTIONS: CutoffOption[] = [
  { value: 'same_22', label: '10:00 PM · Same day', shortLabel: '10 PM same day' },
  { value: 'same_23', label: '11:00 PM · Same day', shortLabel: '11 PM same day' },
  { value: 'same_24', label: '12:00 AM · Midnight (Calendar date)', shortLabel: '12 AM midnight' },
  { value: 'next_6', label: '6:00 AM · Next day', shortLabel: '6 AM next day' },
  { value: 'next_7', label: '7:00 AM · Next day', shortLabel: '7 AM next day' },
  { value: 'next_8', label: '8:00 AM · Next day', shortLabel: '8 AM next day' },
  { value: 'next_9', label: '9:00 AM · Next day', shortLabel: '9 AM next day' },
  { value: 'next_10', label: '10:00 AM · Next day', shortLabel: '10 AM next day' },
  { value: 'next_12', label: '12:00 PM · Next day', shortLabel: '12 PM next day' },
  { value: 'next_15', label: '3:00 PM · Next day', shortLabel: '3 PM next day' },
  { value: 'next_16', label: '4:00 PM · Next day', shortLabel: '4 PM next day' },
  { value: 'next_17', label: '5:00 PM · Next day', shortLabel: '5 PM next day' },
  { value: 'next_18', label: '6:00 PM · Next day (6 PM → 6 PM)', shortLabel: '6 PM next day' },
];

export function resolveCutoffTime(
  loanCutoff: string | undefined,
  globalCutoff: string | undefined,
): string {
  if (loanCutoff && /^(same_(2[0-4])|next_([1-9]|1[0-9]|2[0-3]))$/.test(loanCutoff)) {
    return loanCutoff;
  }
  if (globalCutoff && /^(same_(2[0-4])|next_([1-9]|1[0-9]|2[0-3]))$/.test(globalCutoff)) {
    return globalCutoff;
  }
  return DEFAULT_CUTOFF_TIME;
}

/**
 * Given a payment's actual calendar date (YYYY-MM-DD) and local hour (0..23),
 * return the effective installment date according to the cutoff rule.
 * - `next_18` (6 PM next day): payments received 6 PM today .. 5:59 PM tomorrow -> today.
 *   So if hour < 18, attribute to previous calendar day (date - 1).
 * - `same_22` (10 PM same day): payments received >= 22:00 -> next calendar day (date + 1).
 * - `same_24` (12 AM midnight): no shift.
 */
export function applyCutoffToDate(
  calendarDateISO: string,
  hour24: number,
  cutoffCode: string,
): string {
  const nextMatch = /^next_(\d{1,2})$/.exec(cutoffCode);
  if (nextMatch) {
    const cutoffHour = Number(nextMatch[1]);
    return hour24 < cutoffHour ? addDays(calendarDateISO, -1) : calendarDateISO;
  }
  const sameMatch = /^same_(\d{1,2})$/.exec(cutoffCode);
  if (sameMatch) {
    const cutoffHour = Number(sameMatch[1]);
    if (cutoffHour >= 24) return calendarDateISO;
    return hour24 >= cutoffHour ? addDays(calendarDateISO, 1) : calendarDateISO;
  }
  return calendarDateISO;
}

/** Current effective business/installment "today" using the global cutoff rule. */
export function getEffectiveTodayISO(cutoffCode: string = DEFAULT_CUTOFF_TIME): string {
  const now = new Date();
  return applyCutoffToDate(toISODate(now), now.getHours(), cutoffCode);
}

export function formatCutoffLabel(cutoffCode: string | undefined): string {
  const opt = CUTOFF_OPTIONS.find((o) => o.value === cutoffCode);
  return opt?.shortLabel ?? '12 AM midnight';
}

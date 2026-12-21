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

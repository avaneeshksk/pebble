import { useMemo, useState } from 'react';
import {
  AlertCircle,
  ArrowLeft,
  Calendar,
  Check,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  Plus,
} from 'lucide-react';
import { DayLedgerEntry, Loan, LoanWithMetrics } from '../types';
import { addDays, formatDisplayDate, formatWeekday } from '../lib/date';
import { formatCurrency, round2, splitPrincipalInterest } from '../lib/loanMath';

interface TodayCollectionViewProps {
  items: LoanWithMetrics[];
  todayISO: string;
  currencySymbol: string;
  onBack: () => void;
  onQuickMarkPaid: (loan: Loan, dateISO: string) => void;
  onOpenPaymentModal: (loan: Loan, dateISO: string) => void;
  onOpenLoan: (loanId: string) => void;
}

type DayFilter = 'all' | 'paid' | 'pending' | 'catchup';

interface LoanDayRow {
  loan: Loan;
  metrics: LoanWithMetrics['metrics'];
  entry: DayLedgerEntry | null;
  dayIndex: number;
  expectedAmount: number;
  collectedAmount: number;
  principalCollected: number;
  interestCollected: number;
  status: DayLedgerEntry['status'];
  hasSms: boolean;
  hasCash: boolean;
}

export function TodayCollectionView({
  items,
  todayISO,
  currencySymbol,
  onBack,
  onQuickMarkPaid,
  onOpenPaymentModal,
  onOpenLoan,
}: TodayCollectionViewProps) {
  const [selectedDate, setSelectedDate] = useState(todayISO);
  const [filter, setFilter] = useState<DayFilter>('all');

  const rows = useMemo<LoanDayRow[]>(() => {
    const out: LoanDayRow[] = [];

    for (const { loan, metrics } of items) {
      if (loan.status === 'archived') continue;
      const dayEntry = metrics.ledger.find((r) => r.date === selectedDate) ?? null;

      // Include loans that have a ledger entry for this date and are either:
      // - active/due on this date (startDate <= selectedDate and not settled prior to this date), OR
      // - received a direct payment/waiver on this date
      const hasActivity = Boolean(dayEntry && dayEntry.entries.length > 0);
      const isDueThatDay = Boolean(
        dayEntry &&
          loan.startDate <= selectedDate &&
          (loan.status === 'active' ||
            (metrics.lastPaymentDate && selectedDate <= metrics.lastPaymentDate)),
      );

      if (!hasActivity && !isDueThatDay) continue;
      if (!dayEntry) continue;

      const collectedAmount = dayEntry.directPaidAmount;
      const split = splitPrincipalInterest(collectedAmount, metrics.principalRatio);

      out.push({
        loan,
        metrics,
        entry: dayEntry,
        dayIndex: dayEntry.dayIndex,
        expectedAmount: dayEntry.expectedAmount,
        collectedAmount,
        principalCollected: split.principal,
        interestCollected: split.interest,
        status: dayEntry.status,
        hasSms: dayEntry.entries.some((e) => e.status === 'paid' && e.source === 'sms'),
        hasCash: dayEntry.entries.some((e) => e.status === 'paid' && e.source === 'manual'),
      });
    }

    // Sort: collected/paid first or pending first? Pending/partial/missed first on today, collected below
    const rank = (r: LoanDayRow): number => {
      if (r.status === 'pending' || r.status === 'partial' || r.status === 'missed') return 0;
      if (r.entry?.isCatchup || r.status === 'overpaid') return 1;
      if (r.status === 'paid') return 2;
      return 3;
    };

    return out.sort((a, b) => {
      const ra = rank(a);
      const rb = rank(b);
      if (ra !== rb) return ra - rb;
      return a.loan.borrowerName.localeCompare(b.loan.borrowerName);
    });
  }, [items, selectedDate]);

  const stats = useMemo(() => {
    let expected = 0;
    let collected = 0;
    let collectedTowardDue = 0;
    let principal = 0;
    let interest = 0;
    let paidCount = 0;
    let dueCount = 0;
    let pendingCount = 0;
    let partialCount = 0;
    let missedCount = 0;
    let catchupCount = 0;
    let extraCount = 0;

    for (const r of rows) {
      if (r.expectedAmount > 0 && r.status !== 'waived') {
        expected += r.expectedAmount;
        dueCount += 1;
      }
      collected += r.collectedAmount;
      collectedTowardDue += Math.min(r.collectedAmount, r.expectedAmount);
      principal += r.principalCollected;
      interest += r.interestCollected;

      if (r.status === 'paid' || r.status === 'overpaid') paidCount += 1;
      else if (r.status === 'partial') partialCount += 1;
      else if (r.status === 'pending') pendingCount += 1;
      else if (r.status === 'missed') missedCount += 1;

      if (r.entry?.isCatchup) catchupCount += 1;
      if ((r.entry?.extraAmount ?? 0) > 0.01) extraCount += 1;
    }

    const pct =
      expected > 0 ? Math.min(100, Math.round((collectedTowardDue / expected) * 100)) : 0;

    return {
      expected: round2(expected),
      collected: round2(collected),
      collectedTowardDue: round2(collectedTowardDue),
      principal: round2(principal),
      interest: round2(interest),
      paidCount,
      dueCount,
      pendingCount,
      partialCount,
      missedCount,
      catchupCount,
      extraCount,
      pct,
    };
  }, [rows]);

  const visibleRows = useMemo(() => {
    if (filter === 'all') return rows;
    if (filter === 'paid') {
      return rows.filter((r) => r.status === 'paid' || r.status === 'overpaid' || r.collectedAmount > 0);
    }
    if (filter === 'pending') {
      return rows.filter(
        (r) => r.status === 'pending' || r.status === 'partial' || r.status === 'missed',
      );
    }
    if (filter === 'catchup') {
      return rows.filter((r) => Boolean(r.entry?.isCatchup) || (r.entry?.extraAmount ?? 0) > 0.01);
    }
    return rows;
  }, [rows, filter]);

  const isToday = selectedDate === todayISO;
  const dateHeading = isToday
    ? `Today · ${formatDisplayDate(selectedDate, { omitYear: true })}`
    : `${formatWeekday(selectedDate)} · ${formatDisplayDate(selectedDate, { omitYear: true })}`;

  return (
    <div className="space-y-3.5 pb-10">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-border-subtle bg-surface text-ink-secondary transition hover:border-border-strong hover:text-ink"
            aria-label="Back to home"
          >
            <ArrowLeft className="h-4 w-4" />
          </button>
          <div>
            <h1 className="text-base font-extrabold tracking-tight text-ink">
              {isToday ? "Today's Collection" : 'Daily Collection'}
            </h1>
            <p className="text-[11px] text-ink-muted">{dateHeading}</p>
          </div>
        </div>

        {/* Date stepper */}
        <div className="flex items-center gap-1 rounded-xl border border-border-subtle bg-surface p-1">
          <button
            type="button"
            onClick={() => setSelectedDate((d) => addDays(d, -1))}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-muted hover:text-ink"
            aria-label="Previous day"
          >
            <ChevronLeft className="h-3.5 w-3.5" />
          </button>
          <label className="relative flex cursor-pointer items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted">
            <Calendar className="h-3 w-3 text-ink-muted" />
            <span>{formatDisplayDate(selectedDate, { omitYear: true })}</span>
            <input
              type="date"
              value={selectedDate}
              max={todayISO}
              onChange={(e) => {
                if (e.target.value) setSelectedDate(e.target.value);
              }}
              className="sr-only"
            />
          </label>
          <button
            type="button"
            onClick={() => setSelectedDate((d) => (d < todayISO ? addDays(d, 1) : d))}
            disabled={isToday}
            className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-muted hover:text-ink disabled:opacity-35"
            aria-label="Next day"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </button>
          {!isToday && (
            <button
              type="button"
              onClick={() => setSelectedDate(todayISO)}
              className="rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade hover:bg-jade hover:text-white"
            >
              Today
            </button>
          )}
        </div>
      </div>

      {/* Summary Strip */}
      <section className="rounded-2xl border border-border-subtle bg-surface p-3.5 shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex flex-wrap items-end justify-between gap-2 tabular-nums">
          <div>
            <div className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
              Collected on {formatDisplayDate(selectedDate, { omitYear: true })}
            </div>
            <div className="mt-1 flex items-baseline gap-1.5">
              <span className="text-2xl font-extrabold tracking-tight text-ink">
                {formatCurrency(stats.collected, currencySymbol)}
              </span>
              <span className="text-xs font-medium text-ink-muted">
                / {formatCurrency(stats.expected, currencySymbol)} due
              </span>
            </div>
          </div>

          <div className="text-right text-[11px] text-ink-secondary">
            <div>
              <strong className="font-bold text-ink">{stats.paidCount}</strong>/{stats.dueCount}{' '}
              loans settled ({stats.pct}%)
            </div>
            <div className="text-[10px] text-ink-muted">
              P {formatCurrency(stats.principal, currencySymbol)} · I{' '}
              <span className="font-semibold text-jade">
                {formatCurrency(stats.interest, currencySymbol)}
              </span>
            </div>
          </div>
        </div>

        <div className="mt-2.5 h-2 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-jade transition-all duration-500"
            style={{ width: `${stats.pct}%` }}
          />
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5 text-[10px] font-semibold tabular-nums">
          <span className="rounded-full bg-jade-soft px-2 py-0.5 text-jade">
            {stats.paidCount} Paid
          </span>
          {stats.pendingCount > 0 && (
            <span className="rounded-full bg-amber-soft px-2 py-0.5 text-amber-accent">
              {stats.pendingCount} Due
            </span>
          )}
          {stats.partialCount > 0 && (
            <span className="rounded-full bg-amber-soft px-2 py-0.5 text-amber-accent">
              {stats.partialCount} Partial
            </span>
          )}
          {stats.missedCount > 0 && (
            <span className="rounded-full bg-rose-soft px-2 py-0.5 text-rose-accent">
              {stats.missedCount} Missed
            </span>
          )}
          {stats.catchupCount > 0 && (
            <span className="rounded-full bg-indigo-soft px-2 py-0.5 text-indigo-accent">
              {stats.catchupCount} Catch-up
            </span>
          )}
          {stats.extraCount > 0 && (
            <span className="rounded-full bg-indigo-soft px-2 py-0.5 text-indigo-accent">
              {stats.extraCount} Extra
            </span>
          )}
        </div>
      </section>

      {/* Filter Pills */}
      <div className="flex items-center gap-1 overflow-x-auto pb-0.5 soft-scroll">
        {(
          [
            ['all', `All (${rows.length})`],
            ['paid', `Paid (${rows.filter((r) => r.status === 'paid' || r.status === 'overpaid' || r.collectedAmount > 0).length})`],
            ['pending', `Due / Missed (${stats.pendingCount + stats.partialCount + stats.missedCount})`],
            ['catchup', `Catch-up / Extra (${stats.catchupCount + stats.extraCount})`],
          ] as Array<[DayFilter, string]>
        ).map(([key, label]) => (
          <button
            key={key}
            type="button"
            onClick={() => setFilter(key)}
            className={`shrink-0 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
              filter === key
                ? 'bg-ink text-white'
                : 'border border-border-subtle bg-surface text-ink-secondary hover:text-ink'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {/* Loan Rows */}
      {visibleRows.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border-strong bg-surface/80 px-5 py-10 text-center">
          <p className="text-xs font-medium text-ink-muted">
            No loan installments match this filter for {formatDisplayDate(selectedDate, { omitYear: true })}.
          </p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-2xl border border-border-subtle bg-surface">
          <ul className="divide-y divide-border-subtle">
            {visibleRows.map((row) => {
              const canQuickPay =
                row.status === 'pending' || row.status === 'partial' || row.status === 'missed';
              const shortfall = Math.max(0, round2(row.expectedAmount - row.collectedAmount));

              return (
                <li
                  key={row.loan.id}
                  className={`px-3.5 py-3 ${
                    row.status === 'missed'
                      ? 'bg-rose-soft/15'
                      : isToday && row.status === 'pending'
                        ? 'bg-amber-soft/15'
                        : ''
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => onOpenLoan(row.loan.id)}
                          className="inline-flex items-center gap-1 truncate text-sm font-bold text-ink hover:text-jade"
                        >
                          <span className="truncate">{row.loan.borrowerName}</span>
                          <ExternalLink className="h-3 w-3 shrink-0 text-ink-muted" />
                        </button>
                        <span className="rounded bg-surface-muted px-1.5 py-px text-[10px] font-semibold text-ink-secondary tabular-nums">
                          {row.dayIndex > 0
                            ? `Day ${row.dayIndex}/${row.loan.tenureDays}`
                            : 'Pre-start'}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-1">
                        {row.status === 'paid' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-jade-soft px-1.5 py-0.5 text-[10px] font-semibold text-jade">
                            <Check className="h-2.5 w-2.5" /> Paid
                          </span>
                        )}
                        {row.status === 'overpaid' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-soft px-1.5 py-0.5 text-[10px] font-semibold text-indigo-accent">
                            <Check className="h-2.5 w-2.5" /> Extra
                          </span>
                        )}
                        {row.status === 'partial' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
                            <Clock className="h-2.5 w-2.5" /> Partial
                          </span>
                        )}
                        {row.status === 'missed' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-soft px-1.5 py-0.5 text-[10px] font-semibold text-rose-accent">
                            <AlertCircle className="h-2.5 w-2.5" /> Missed
                          </span>
                        )}
                        {row.status === 'pending' && (
                          <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-soft/75 px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
                            <Clock className="h-2.5 w-2.5" /> Due
                          </span>
                        )}
                        {row.status === 'waived' && (
                          <span className="rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
                            Waived off
                          </span>
                        )}
                        {row.entry?.isLate && (
                          <span className="rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
                            Late
                          </span>
                        )}
                        {row.entry?.isCatchup && (
                          <span className="rounded-full bg-indigo-soft px-1.5 py-0.5 text-[10px] font-semibold text-indigo-accent">
                            Catch-up
                          </span>
                        )}
                        {row.hasSms && (
                          <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                            SMS
                          </span>
                        )}
                        {row.hasCash && (
                          <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                            CASH
                          </span>
                        )}
                      </div>

                      {/* Subtle detail line */}
                      <div className="mt-1 space-y-0.5 text-[10px] text-ink-muted tabular-nums">
                        {row.collectedAmount > 0 && (
                          <div>
                            P {formatCurrency(row.principalCollected, currencySymbol)} · I{' '}
                            <span className="font-semibold text-jade">
                              {formatCurrency(row.interestCollected, currencySymbol)}
                            </span>
                            {row.loan.businessName ? ` · ${row.loan.businessName}` : ''}
                          </div>
                        )}
                        {row.entry?.isCatchup &&
                          row.entry.coveredDays &&
                          row.entry.coveredDays.length > 0 && (
                            <div className="text-indigo-accent">
                              Covers{' '}
                              {row.entry.coveredDays
                                .map(
                                  (c) =>
                                    `${formatDisplayDate(c.date, { omitYear: true })} (${formatCurrency(c.amount, currencySymbol)}, Late)`,
                                )
                                .join(' + ')}
                              {row.expectedAmount > 0
                                ? ` + ${formatDisplayDate(selectedDate, { omitYear: true })} (${formatCurrency(Math.min(row.collectedAmount, row.expectedAmount), currencySymbol)})`
                                : ''}
                              {(row.entry.extraAmount ?? 0) > 0.01
                                ? ` + Extra ${formatCurrency(row.entry.extraAmount ?? 0, currencySymbol)}`
                                : ''}
                            </div>
                          )}
                        {row.entry?.isLate &&
                          row.entry.settledBy &&
                          row.entry.settledBy.length > 0 && (
                            <div className="text-amber-accent">
                              Settled on{' '}
                              {row.entry.settledBy
                                .map(
                                  (s) =>
                                    `${formatDisplayDate(s.date, { omitYear: true })} (${formatCurrency(s.amount, currencySymbol)})`,
                                )
                                .join(', ')}
                            </div>
                          )}
                      </div>
                    </div>

                    <div className="flex shrink-0 flex-col items-end gap-1.5 tabular-nums">
                      <div className="text-right">
                        <div
                          className={`text-sm font-extrabold ${
                            row.collectedAmount > 0
                              ? 'text-ink'
                              : row.status === 'missed'
                                ? 'text-rose-accent'
                                : 'text-ink-muted'
                          }`}
                        >
                          {formatCurrency(row.collectedAmount, currencySymbol)}
                        </div>
                        <div className="text-[10px] text-ink-muted">
                          of {formatCurrency(row.expectedAmount, currencySymbol)}
                        </div>
                      </div>

                      <div className="flex items-center gap-1">
                        {canQuickPay && shortfall > 0 && (
                          <button
                            type="button"
                            onClick={() => onQuickMarkPaid(row.loan, selectedDate)}
                            className="rounded-lg bg-jade px-2 py-1 text-[10px] font-semibold text-white hover:bg-jade-hover"
                          >
                            Mark {formatCurrency(shortfall, currencySymbol)}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => onOpenPaymentModal(row.loan, selectedDate)}
                          className="inline-flex h-6 w-6 items-center justify-center rounded-lg border border-border-subtle bg-surface text-ink-secondary hover:border-jade hover:text-jade"
                          title="Record custom payment"
                          aria-label={`Record payment for ${row.loan.borrowerName}`}
                        >
                          <Plus className="h-3 w-3" />
                        </button>
                      </div>
                    </div>
                  </div>
                </li>
              );
            })}
          </ul>
        </div>
      )}
    </div>
  );
}

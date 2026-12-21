import { AlertTriangle, IndianRupee, TrendingUp, Wallet } from 'lucide-react';
import { PortfolioSummary } from '../types';
import { formatCurrency } from '../lib/loanMath';

interface PortfolioStatsProps {
  summary: PortfolioSummary;
  currencySymbol: string;
}

export function PortfolioStats({ summary, currencySymbol }: PortfolioStatsProps) {
  const todayPct =
    summary.todayExpected > 0
      ? Math.min(100, Math.round((summary.todayCollected / summary.todayExpected) * 100))
      : summary.todayActiveDueCount === 0
        ? 0
        : 100;

  const principalPct =
    summary.totalPrincipalLent > 0
      ? Math.min(100, Math.round((summary.principalReceived / summary.totalPrincipalLent) * 100))
      : 0;

  const interestPct =
    summary.totalInterestExpected > 0
      ? Math.min(100, Math.round((summary.interestReceived / summary.totalInterestExpected) * 100))
      : 0;

  return (
    <section
      aria-label="Portfolio summary"
      className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4"
    >
      {/* Today's Collection */}
      <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Today's Collection
          </span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-jade-soft text-jade">
            <IndianRupee className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-2xl font-bold tracking-tight text-ink">
            {formatCurrency(summary.todayCollected, currencySymbol)}
          </span>
          <span className="text-xs font-medium text-ink-muted">
            / {formatCurrency(summary.todayExpected, currencySymbol)}
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-jade transition-all duration-500"
            style={{ width: `${todayPct}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-ink-secondary tabular-nums">
          {summary.todayActiveDueCount > 0 ? (
            <>
              <strong className="font-semibold text-ink">
                {summary.todayPaidCount}/{summary.todayActiveDueCount}
              </strong>{' '}
              loans paid today
              {summary.todayExpected > summary.todayCollected && (
                <span className="text-ink-muted">
                  {' '}
                  · {formatCurrency(summary.todayExpected - summary.todayCollected, currencySymbol)} left
                </span>
              )}
            </>
          ) : (
            'No active installments due today'
          )}
        </p>
      </div>

      {/* Principal Outstanding */}
      <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Principal Left
          </span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-indigo-soft text-indigo-accent">
            <Wallet className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-2xl font-bold tracking-tight text-ink">
            {formatCurrency(summary.principalRemaining, currencySymbol)}
          </span>
          <span className="text-xs font-medium text-ink-muted">
            of {formatCurrency(summary.totalPrincipalLent, currencySymbol)}
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-indigo-accent transition-all duration-500"
            style={{ width: `${principalPct}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-ink-secondary tabular-nums">
          <strong className="font-semibold text-ink">
            {formatCurrency(summary.principalReceived, currencySymbol)}
          </strong>{' '}
          principal recovered ({principalPct}%)
        </p>
      </div>

      {/* Interest Earned vs Left */}
      <div className="rounded-2xl border border-border-subtle bg-surface p-4 shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Interest Earned
          </span>
          <span className="flex h-7 w-7 items-center justify-center rounded-lg bg-jade-soft text-jade">
            <TrendingUp className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
          <span className="text-2xl font-bold tracking-tight text-jade">
            {formatCurrency(summary.interestReceived, currencySymbol)}
          </span>
          <span className="text-xs font-medium text-ink-muted">
            of {formatCurrency(summary.totalInterestExpected, currencySymbol)}
          </span>
        </div>
        <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-jade-mid transition-all duration-500"
            style={{ width: `${interestPct}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-ink-secondary tabular-nums">
          <strong className="font-semibold text-ink">
            {formatCurrency(summary.interestRemaining, currencySymbol)}
          </strong>{' '}
          interest yet to receive
        </p>
      </div>

      {/* Grace / Missed Attention */}
      <div
        className={`rounded-2xl border p-4 shadow-[0_1px_2px_rgba(20,32,27,0.04)] ${
          summary.graceExceededCount > 0
            ? 'border-rose-200 bg-rose-soft/35'
            : 'border-border-subtle bg-surface'
        }`}
      >
        <div className="flex items-center justify-between">
          <span className="text-xs font-semibold uppercase tracking-wide text-ink-muted">
            Grace & Missed
          </span>
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              summary.graceExceededCount > 0
                ? 'bg-rose-soft text-rose-accent'
                : 'bg-amber-soft text-amber-accent'
            }`}
          >
            <AlertTriangle className="h-3.5 w-3.5" />
          </span>
        </div>
        <div className="mt-2.5 flex items-baseline gap-1.5 tabular-nums">
          <span
            className={`text-2xl font-bold tracking-tight ${
              summary.graceExceededCount > 0 ? 'text-rose-accent' : 'text-ink'
            }`}
          >
            {summary.graceExceededCount}
          </span>
          <span className="text-xs font-medium text-ink-muted">
            {summary.graceExceededCount === 1 ? 'loan' : 'loans'} over grace
          </span>
        </div>
        <p className="mt-4 text-xs text-ink-secondary tabular-nums">
          <strong className="font-semibold text-ink">{summary.totalMissedCount}</strong> total missed{' '}
          {summary.totalMissedCount === 1 ? 'day' : 'days'} ·{' '}
          <strong className="font-semibold text-ink">{summary.activeLoans}</strong> active,{' '}
          {summary.completedLoans} closed
        </p>
      </div>
    </section>
  );
}

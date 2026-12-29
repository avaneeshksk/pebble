import { ChevronRight } from 'lucide-react';
import { PortfolioSummary } from '../types';
import { formatCurrency } from '../lib/loanMath';

interface PortfolioStatsProps {
  summary: PortfolioSummary;
  currencySymbol: string;
  onOpenToday: () => void;
  onOpenCapital: () => void;
}

export function PortfolioStats({
  summary,
  currencySymbol,
  onOpenToday,
  onOpenCapital,
}: PortfolioStatsProps) {
  const todayPct =
    summary.todayExpected > 0
      ? Math.min(100, Math.round((summary.todayCollected / summary.todayExpected) * 100))
      : 0;

  return (
    <section aria-label="Portfolio summary" className="grid grid-cols-2 gap-2.5 sm:gap-3">
      {/* Card 1: Today's Collection */}
      <button
        type="button"
        onClick={onOpenToday}
        className="group flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface px-3 py-3 text-left shadow-[0_1px_2px_rgba(20,32,27,0.04)] transition hover:border-border-strong hover:shadow-[0_4px_14px_-8px_rgba(20,32,27,0.16)] active:scale-[0.99]"
      >
        <div className="flex w-full items-start justify-between gap-1.5">
          <div className="flex min-w-0 flex-wrap items-center gap-1">
            <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
              Today's Collection
            </span>
            {summary.graceExceededCount > 0 && (
              <span className="rounded-full bg-rose-soft px-1.5 py-px text-[9px] font-bold text-rose-accent tabular-nums">
                {summary.graceExceededCount} late
              </span>
            )}
          </div>
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-muted/80 text-ink-muted transition group-hover:bg-jade-soft group-hover:text-jade"
            aria-hidden="true"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </div>

        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1 tabular-nums">
          <span className="text-lg font-extrabold tracking-tight text-ink sm:text-xl">
            {formatCurrency(summary.todayCollected, currencySymbol)}
          </span>
          <span className="text-[11px] font-medium text-ink-muted">
            / {formatCurrency(summary.todayExpected, currencySymbol)}
          </span>
        </div>

        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
          <div
            className="h-full rounded-full bg-jade transition-all duration-500"
            style={{ width: `${todayPct}%` }}
          />
        </div>

        <div className="mt-1.5 flex w-full items-center justify-between text-[10px] text-ink-muted tabular-nums">
          <span>
            <strong className="font-semibold text-ink">
              {summary.todayPaidCount}/{summary.todayActiveDueCount}
            </strong>{' '}
            paid
          </span>
          <span>{summary.activeLoans} active</span>
        </div>
      </button>

      {/* Card 2: Capital Pool */}
      <button
        type="button"
        onClick={onOpenCapital}
        className="group flex flex-col justify-between rounded-2xl border border-border-subtle bg-surface px-3 py-3 text-left shadow-[0_1px_2px_rgba(20,32,27,0.04)] transition hover:border-border-strong hover:shadow-[0_4px_14px_-8px_rgba(20,32,27,0.16)] active:scale-[0.99]"
      >
        <div className="flex w-full items-center justify-between gap-1.5">
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            Total Collections
          </span>
          <span
            className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-surface-muted/80 text-ink-muted transition group-hover:bg-jade-soft group-hover:text-jade"
            aria-hidden="true"
          >
            <ChevronRight className="h-3.5 w-3.5" />
          </span>
        </div>

        <div className="mt-1.5 w-full space-y-0.5 text-[11px] tabular-nums">
          <div className="flex items-center justify-between gap-1.5">
            <span className="font-semibold text-ink-secondary">Total</span>
            <span className="text-right font-bold text-ink">
              {formatCurrency(summary.totalReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalRepayable, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-1.5">
            <span className="font-medium text-ink-secondary">Principal</span>
            <span className="text-right font-semibold text-ink">
              {formatCurrency(summary.principalReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalPrincipalLent, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-1.5">
            <span className="font-medium text-ink-secondary">Interest</span>
            <span className="text-right font-semibold text-jade">
              {formatCurrency(summary.interestReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalInterestExpected, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="border-t border-border-subtle/70 pt-0.5">
            <div className="flex items-center justify-between gap-1.5">
              <span className="font-medium text-ink-muted">Waived</span>
              <span
                className={`text-right font-semibold ${
                  summary.totalWaived > 0 ? 'text-amber-accent' : 'text-ink-muted'
                }`}
              >
                {formatCurrency(summary.totalWaived, currencySymbol)}
              </span>
            </div>
            <div className="flex justify-end gap-1.5 text-[9px] text-ink-muted">
              <span>P {formatCurrency(summary.principalWaived, currencySymbol)}</span>
              <span>·</span>
              <span>I {formatCurrency(summary.interestWaived, currencySymbol)}</span>
            </div>
          </div>
        </div>
      </button>
    </section>
  );
}

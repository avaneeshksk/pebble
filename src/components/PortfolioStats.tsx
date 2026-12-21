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
      : 0;

  return (
    <section aria-label="Portfolio summary" className="grid grid-cols-2 gap-2.5 sm:gap-3">
      {/* Card 1: Today's Collection */}
      <div className="rounded-2xl border border-border-subtle bg-surface px-3.5 py-3 shadow-[0_1px_2px_rgba(20,32,27,0.04)] flex flex-col justify-between">
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
            Today's Collection
          </span>
          {summary.graceExceededCount > 0 && (
            <span className="rounded-full bg-rose-soft px-1.5 py-px text-[9px] font-bold text-rose-accent tabular-nums">
              {summary.graceExceededCount} late
            </span>
          )}
        </div>

        <div className="mt-1.5 flex flex-wrap items-baseline gap-x-1 tabular-nums">
          <span className="text-lg sm:text-xl font-extrabold tracking-tight text-ink">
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

        <div className="mt-1.5 flex items-center justify-between text-[10px] text-ink-muted tabular-nums">
          <span>
            <strong className="font-semibold text-ink">
              {summary.todayPaidCount}/{summary.todayActiveDueCount}
            </strong>{' '}
            paid
          </span>
          <span>{summary.activeLoans} active</span>
        </div>
      </div>

      {/* Card 2: Total / Principal / Interest / Waived off */}
      <div className="rounded-2xl border border-border-subtle bg-surface px-3.5 py-3 shadow-[0_1px_2px_rgba(20,32,27,0.04)] flex flex-col justify-between">
        <div className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
          Received / Total
        </div>

        <div className="mt-1.5 space-y-0.5 text-[11px] tabular-nums">
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-semibold text-ink-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-ink" />
              Total
            </span>
            <span className="font-bold text-ink text-right">
              {formatCurrency(summary.totalReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalRepayable, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-ink-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-indigo-accent" />
              Principal
            </span>
            <span className="font-semibold text-ink text-right">
              {formatCurrency(summary.principalReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalPrincipalLent, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1 font-medium text-ink-secondary">
              <span className="h-1.5 w-1.5 rounded-full bg-jade-mid" />
              Interest
            </span>
            <span className="font-semibold text-jade text-right">
              {formatCurrency(summary.interestReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(summary.totalInterestExpected, currencySymbol)}
              </span>
            </span>
          </div>

          <div className="pt-0.5 border-t border-border-subtle/70">
            <div className="flex items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1 font-medium text-ink-muted">
                <span className="h-1.5 w-1.5 rounded-full bg-amber-accent" />
                Waived off
              </span>
              <span
                className={`font-semibold text-right ${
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
      </div>
    </section>
  );
}

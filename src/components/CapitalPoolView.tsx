import { FormEvent, ReactElement, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  ChevronDown,
  Edit3,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import {
  CapitalExpense,
  CapitalExpenseCategory,
  CapitalPoolData,
  CapitalSource,
  LoanWithMetrics,
} from '../types';
import {
  computeCapitalPoolAnalytics,
  getSourceRepaidAmount,
} from '../lib/capitalMath';
import { formatDisplayDate, formatWeekday } from '../lib/date';
import { formatCurrency, formatPercent, generateId } from '../lib/loanMath';

interface CapitalPoolViewProps {
  items: LoanWithMetrics[];
  capital: CapitalPoolData;
  todayISO: string;
  currencySymbol: string;
  onUpdateCapital: (next: CapitalPoolData) => void;
}

const RATE_PRESETS = [0, 1, 1.5, 2, 2.5, 3];

export function CapitalPoolView({
  items,
  capital,
  todayISO,
  currencySymbol,
  onUpdateCapital,
}: CapitalPoolViewProps) {
  const [raisedExpanded, setRaisedExpanded] = useState(false);
  const [poolExpanded, setPoolExpanded] = useState(false);
  const [pnlExpanded, setPnlExpanded] = useState(false);
  const [spreadExpanded, setSpreadExpanded] = useState(false);
  const [expandedMonth, setExpandedMonth] = useState<string | null>(null);
  const [expandedWeek, setExpandedWeek] = useState<string | null>(null);
  const [expandedPnLMonth, setExpandedPnLMonth] = useState<string | null>(null);

  const [sourceModalOpen, setSourceModalOpen] = useState(false);
  const [editingSource, setEditingSource] = useState<CapitalSource | null>(null);
  const [repaySource, setRepaySource] = useState<CapitalSource | null>(null);
  const [expenseModalOpen, setExpenseModalOpen] = useState(false);
  const [confirmDeleteSourceId, setConfirmDeleteSourceId] = useState<string | null>(null);

  const analytics = useMemo(
    () => computeCapitalPoolAnalytics(items, capital, todayISO),
    [items, capital, todayISO],
  );

  function handleSaveSource(source: CapitalSource) {
    const exists = capital.sources.some((s) => s.id === source.id);
    const nextSources = exists
      ? capital.sources.map((s) => (s.id === source.id ? source : s))
      : [source, ...capital.sources];
    onUpdateCapital({
      ...capital,
      sources: nextSources,
      updatedAt: new Date().toISOString(),
    });
    setSourceModalOpen(false);
    setEditingSource(null);
    setRaisedExpanded(true);
  }

  function handleDeleteSource(sourceId: string) {
    onUpdateCapital({
      ...capital,
      sources: capital.sources.filter((s) => s.id !== sourceId),
      updatedAt: new Date().toISOString(),
    });
    setConfirmDeleteSourceId(null);
  }

  function handleAddRepayment(sourceId: string, date: string, amount: number, note: string) {
    const nextSources = capital.sources.map((s) =>
      s.id === sourceId
        ? {
            ...s,
            repayments: [
              ...s.repayments,
              { id: generateId('rep'), date, amount, note },
            ].sort((a, b) => b.date.localeCompare(a.date)),
          }
        : s,
    );
    onUpdateCapital({
      ...capital,
      sources: nextSources,
      updatedAt: new Date().toISOString(),
    });
    setRepaySource(null);
  }

  function handleDeleteRepayment(sourceId: string, repaymentId: string) {
    const nextSources = capital.sources.map((s) =>
      s.id === sourceId
        ? { ...s, repayments: s.repayments.filter((r) => r.id !== repaymentId) }
        : s,
    );
    onUpdateCapital({
      ...capital,
      sources: nextSources,
      updatedAt: new Date().toISOString(),
    });
  }

  function handleAddExpense(expense: CapitalExpense) {
    onUpdateCapital({
      ...capital,
      expenses: [expense, ...capital.expenses].sort((a, b) => b.date.localeCompare(a.date)),
      updatedAt: new Date().toISOString(),
    });
    setExpenseModalOpen(false);
  }

  function handleDeleteExpense(expenseId: string) {
    onUpdateCapital({
      ...capital,
      expenses: capital.expenses.filter((e) => e.id !== expenseId),
      updatedAt: new Date().toISOString(),
    });
  }

  const spreadPct = analytics.avgLendingMonthlyRate - analytics.avgBorrowingMonthlyRate;
  const currentMonthKey = todayISO.slice(0, 7);

  return (
    <div className="space-y-3.5 pb-12">
      {/* BLOCK 1: CAPITAL (Capital Raised + Capital Pool) */}
      <section className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle bg-canvas/40 px-3.5 py-2">
          <div className="flex items-center gap-2">
            <h2 className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
              Capital
            </h2>
            {analytics.activeRaised > 0 && (
              <span className="hidden text-[10px] font-medium text-ink-muted tabular-nums sm:inline">
                {Math.round(analytics.capitalUtilizationPct)}% deployed ·{' '}
                <strong className={spreadPct >= 0 ? 'text-jade' : 'text-rose-accent'}>
                  {formatPercent(analytics.avgLendingMonthlyRate)}
                </strong>
                /{formatPercent(analytics.avgBorrowingMonthlyRate)}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => {
              setEditingSource(null);
              setSourceModalOpen(true);
            }}
            className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-jade hover:text-jade"
          >
            <Plus className="h-2.5 w-2.5" /> Capital
          </button>
        </div>

        {/* 1a. Capital Raised (expandable -> all sources, compact/narrow rows) */}
        <div>
          <button
            type="button"
            onClick={() => setRaisedExpanded((prev) => !prev)}
            aria-expanded={raisedExpanded}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-surface-muted/40"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5">
                <span className="text-xs font-bold text-ink">Capital Raised</span>
                <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-secondary tabular-nums">
                  {capital.sources.length}{' '}
                  {capital.sources.length === 1 ? 'source' : 'sources'}
                </span>
              </div>
              <div className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                {capital.sources.length === 0 ? (
                  'Tap + Capital to add where you raised funds'
                ) : (
                  <>
                    {analytics.monthlyInterestObligation > 0 && (
                      <span className="font-medium text-rose-accent">
                        {formatCurrency(analytics.monthlyInterestObligation, currencySymbol)}/mo int
                      </span>
                    )}
                    {analytics.monthlyInterestObligation > 0 && analytics.totalRepaid > 0 && ' · '}
                    {analytics.totalRepaid > 0 && (
                      <span>Repaid {formatCurrency(analytics.totalRepaid, currencySymbol)}</span>
                    )}
                    {analytics.monthlyInterestObligation <= 0 && analytics.totalRepaid <= 0 && (
                      <span>0% own capital</span>
                    )}
                  </>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 tabular-nums">
              <div className="text-right">
                <div className="text-lg font-extrabold tracking-tight text-ink">
                  {formatCurrency(analytics.activeRaised, currencySymbol)}
                </div>
                {analytics.totalRepaid > 0 && (
                  <div className="text-[9px] text-ink-muted">
                    of {formatCurrency(analytics.totalRaised, currencySymbol)}
                  </div>
                )}
              </div>
              <ChevronDown
                className={`h-4 w-4 text-ink-muted transition-transform duration-200 ${
                  raisedExpanded ? 'rotate-180 text-ink' : ''
                }`}
              />
            </div>
          </button>

          {raisedExpanded && (
            <div className="border-t border-border-subtle bg-canvas/45 px-3 py-2.5">
              {capital.sources.length === 0 ? (
                <div className="py-3 text-center">
                  <p className="text-[11px] text-ink-muted">
                    No capital sources recorded yet.
                  </p>
                  <button
                    type="button"
                    onClick={() => {
                      setEditingSource(null);
                      setSourceModalOpen(true);
                    }}
                    className="mt-2 inline-flex items-center gap-1 rounded-lg bg-jade px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-jade-hover"
                  >
                    <Plus className="h-3 w-3" /> Add Capital Source
                  </button>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {capital.sources.map((src) => {
                    const repaid = getSourceRepaidAmount(src);
                    const remaining = Math.max(0, src.amount - repaid);
                    const repaidPct = src.amount > 0 ? Math.min(100, (repaid / src.amount) * 100) : 0;
                    const monthlyInt = remaining * (src.monthlyRate / 100);
                    const isFullyRepaid = remaining <= 0.01;

                    return (
                      <div
                        key={src.id}
                        className="rounded-xl border border-border-subtle bg-surface px-2.5 py-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1">
                              <span className="truncate text-xs font-bold text-ink">
                                {src.name}
                              </span>
                              <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-secondary tabular-nums">
                                {src.monthlyRate > 0
                                  ? `${formatPercent(src.monthlyRate)}/mo`
                                  : '0%'}
                              </span>
                              {isFullyRepaid && (
                                <span className="rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-semibold text-jade">
                                  Repaid
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                              {formatDisplayDate(src.dateRaised, { omitYear: true })}
                              {src.dueDate &&
                                ` → Due ${formatDisplayDate(src.dueDate, { omitYear: true })}`}
                              {!isFullyRepaid && monthlyInt > 0 && (
                                <span className="text-rose-accent">
                                  {' '}
                                  · {formatCurrency(monthlyInt, currencySymbol)}/mo
                                </span>
                              )}
                            </div>
                          </div>

                          <div className="shrink-0 text-right tabular-nums">
                            <div className="text-xs font-extrabold text-ink">
                              {formatCurrency(remaining, currencySymbol)}
                            </div>
                            {repaid > 0 && (
                              <div className="text-[9px] text-ink-muted">
                                of {formatCurrency(src.amount, currencySymbol)}
                              </div>
                            )}
                          </div>
                        </div>

                        {repaid > 0 && (
                          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-surface-muted">
                            <div
                              className="h-full rounded-full bg-jade"
                              style={{ width: `${repaidPct}%` }}
                            />
                          </div>
                        )}

                        {src.notes && (
                          <p className="mt-1 text-[10px] italic text-ink-muted">{src.notes}</p>
                        )}

                        {src.repayments.length > 0 && (
                          <ul className="mt-1.5 space-y-1 border-t border-border-subtle/60 pt-1.5">
                            {src.repayments.map((rep) => (
                              <li
                                key={rep.id}
                                className="flex items-center justify-between gap-2 text-[10px] text-ink-secondary tabular-nums"
                              >
                                <span className="truncate">
                                  Repaid{' '}
                                  <strong className="text-ink">
                                    {formatCurrency(rep.amount, currencySymbol)}
                                  </strong>{' '}
                                  · {formatDisplayDate(rep.date, { omitYear: true })}
                                  {rep.note ? ` · ${rep.note}` : ''}
                                </span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteRepayment(src.id, rep.id)}
                                  className="rounded p-0.5 text-ink-muted hover:bg-rose-soft hover:text-rose-accent"
                                  title="Delete repayment"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              </li>
                            ))}
                          </ul>
                        )}

                        <div className="mt-1.5 flex items-center justify-between gap-1 border-t border-border-subtle/60 pt-1.5">
                          <div className="flex items-center gap-1">
                            {!isFullyRepaid && (
                              <button
                                type="button"
                                onClick={() => setRepaySource(src)}
                                className="rounded-md bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade hover:bg-jade hover:text-white"
                              >
                                + Repay
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => {
                                setEditingSource(src);
                                setSourceModalOpen(true);
                              }}
                              className="inline-flex items-center gap-0.5 rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-medium text-ink-secondary hover:text-ink"
                            >
                              <Edit3 className="h-2.5 w-2.5" /> Edit
                            </button>
                          </div>

                          {confirmDeleteSourceId === src.id ? (
                            <div className="flex items-center gap-1">
                              <button
                                type="button"
                                onClick={() => handleDeleteSource(src.id)}
                                className="rounded-md bg-rose-accent px-1.5 py-0.5 text-[9px] font-semibold text-white"
                              >
                                Delete?
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteSourceId(null)}
                                className="rounded-md border border-border-subtle px-1.5 py-0.5 text-[9px] text-ink-secondary"
                              >
                                No
                              </button>
                            </div>
                          ) : (
                            <button
                              type="button"
                              onClick={() => setConfirmDeleteSourceId(src.id)}
                              className="rounded-md p-1 text-ink-muted hover:bg-rose-soft hover:text-rose-accent"
                              title="Delete capital source"
                            >
                              <Trash2 className="h-3 w-3" />
                            </button>
                          )}
                        </div>
                      </div>
                    );
                  })}

                  <div className="pt-1 text-center">
                    <button
                      type="button"
                      onClick={() => {
                        setEditingSource(null);
                        setSourceModalOpen(true);
                      }}
                      className="inline-flex items-center gap-1 text-[10px] font-semibold text-jade hover:underline"
                    >
                      <Plus className="h-3 w-3" /> Add capital source
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* 1b. Capital Pool (expandable M/W/D timeline through last active loan end) */}
        <div className="border-t border-border-subtle">
          <button
            type="button"
            onClick={() => {
              setPoolExpanded((prev) => {
                if (prev) {
                  setExpandedMonth(null);
                  setExpandedWeek(null);
                }
                return !prev;
              });
            }}
            aria-expanded={poolExpanded}
            className="flex w-full items-center justify-between gap-2 px-3.5 py-3 text-left transition hover:bg-surface-muted/40"
          >
            <div className="min-w-0">
              <div className="text-xs font-bold text-ink">Capital Pool</div>
              <div className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                Lent {formatCurrency(analytics.totalLent, currencySymbol)} · Collected{' '}
                {formatCurrency(analytics.totalCollected, currencySymbol)}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2 tabular-nums">
              <div
                className={`text-lg font-extrabold tracking-tight ${
                  analytics.availableCash < 0 ? 'text-rose-accent' : 'text-ink'
                }`}
              >
                {formatCurrency(analytics.availableCash, currencySymbol)}
              </div>
              <ChevronDown
                className={`h-4 w-4 text-ink-muted transition-transform duration-200 ${
                  poolExpanded ? 'rotate-180 text-ink' : ''
                }`}
              />
            </div>
          </button>

          {poolExpanded && (
            <div className="divide-y divide-border-subtle border-t border-border-subtle bg-surface">
              {analytics.forecastMonths.length === 0 ? (
                <div className="px-4 py-6 text-center text-[11px] text-ink-muted">
                  No capital events or installments recorded yet.
                </div>
              ) : (
                analytics.forecastMonths.map((month) => {
                  const isMOpen = expandedMonth === month.month;
                  const monthSubParts: ReactElement[] = [];
                  if (month.capitalRaisedIn > 0) {
                    monthSubParts.push(
                      <span key="cap">
                        Cap{' '}
                        <span className="font-semibold text-ink-secondary">
                          +{formatCurrency(month.capitalRaisedIn, currencySymbol)}
                        </span>
                      </span>,
                    );
                  }
                  if (month.expectedCollection > 0) {
                    monthSubParts.push(
                      <span key="col">
                        Col{' '}
                        <span className="font-semibold text-jade">
                          +{formatCurrency(month.expectedCollection, currencySymbol)}
                        </span>
                      </span>,
                    );
                  }
                  if (month.capitalOutflow > 0) {
                    monthSubParts.push(
                      <span key="out">
                        Out{' '}
                        <span className="font-semibold text-rose-accent">
                          −{formatCurrency(month.capitalOutflow, currencySymbol)}
                        </span>
                      </span>,
                    );
                  }
                  if (month.capitalInterestOut > 0) {
                    monthSubParts.push(
                      <span key="int">
                        Int{' '}
                        <span className="font-semibold text-rose-accent">
                          −{formatCurrency(month.capitalInterestOut, currencySymbol)}
                        </span>
                      </span>,
                    );
                  }

                  return (
                    <div key={month.month}>
                      {/* Month Row (aligned with Monthly P&L card rows) */}
                      <button
                        type="button"
                        onClick={() => {
                          setExpandedMonth(isMOpen ? null : month.month);
                          setExpandedWeek(null);
                        }}
                        aria-expanded={isMOpen}
                        className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface-muted/40"
                      >
                        <div className="flex min-w-0 items-center gap-2">
                          <ChevronDown
                            className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-200 ${
                              isMOpen ? 'rotate-180 text-ink' : '-rotate-90'
                            }`}
                          />
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-xs font-bold text-ink">
                              <span>{month.label}</span>
                              {month.periodKind === 'past' && (
                                <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-muted">
                                  Actual
                                </span>
                              )}
                              {month.periodKind === 'current' && (
                                <span className="rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-bold text-jade">
                                  Current
                                </span>
                              )}
                              {month.periodKind === 'future' && (
                                <span className="rounded-full bg-indigo-soft px-1.5 py-px text-[9px] font-semibold text-indigo-accent">
                                  Est.
                                </span>
                              )}
                              {month.hasMaturity && (
                                <span className="rounded-full bg-amber-soft px-1.5 py-px text-[9px] font-bold text-amber-accent">
                                  Maturity
                                </span>
                              )}
                            </div>
                            {monthSubParts.length > 0 && (
                              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] text-ink-muted tabular-nums">
                                {monthSubParts.map((el, i) => (
                                  <span key={el.key} className="inline-flex items-center gap-1.5">
                                    {i > 0 && <span aria-hidden="true">·</span>}
                                    {el}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        </div>

                        <div className="shrink-0 text-right tabular-nums">
                          <div
                            className={`text-sm font-extrabold ${
                              month.endingPool < 0 ? 'text-rose-accent' : 'text-ink'
                            }`}
                          >
                            {formatCurrency(month.endingPool, currencySymbol)}
                          </div>
                          <div
                            className={`text-[9px] font-semibold ${
                              month.netChange >= 0 ? 'text-jade' : 'text-rose-accent'
                            }`}
                          >
                            {month.netChange >= 0 ? '+' : ''}
                            {formatCurrency(month.netChange, currencySymbol)} net
                          </div>
                        </div>
                      </button>

                      {/* Expanded Month Body (Weeks inside a single rounded white card) */}
                      {isMOpen && (
                        <div className="border-t border-border-subtle/70 bg-canvas/55 px-3 py-2.5">
                          <div className="divide-y divide-border-subtle/60 overflow-hidden rounded-xl border border-border-subtle/70 bg-surface">
                            {month.weeks.map((wk) => {
                              const isWOpen = expandedWeek === wk.key;
                              const wkSubParts: ReactElement[] = [];
                              if (wk.capitalRaisedIn > 0) {
                                wkSubParts.push(
                                  <span key="cap">
                                    Cap{' '}
                                    <span className="font-semibold text-ink-secondary">
                                      +{formatCurrency(wk.capitalRaisedIn, currencySymbol)}
                                    </span>
                                  </span>,
                                );
                              }
                              if (wk.expectedCollection > 0) {
                                wkSubParts.push(
                                  <span key="col">
                                    Col{' '}
                                    <span className="font-semibold text-jade">
                                      +{formatCurrency(wk.expectedCollection, currencySymbol)}
                                    </span>
                                  </span>,
                                );
                              }
                              if (wk.capitalOutflow > 0) {
                                wkSubParts.push(
                                  <span key="out">
                                    Out{' '}
                                    <span className="font-semibold text-rose-accent">
                                      −{formatCurrency(wk.capitalOutflow, currencySymbol)}
                                    </span>
                                  </span>,
                                );
                              }
                              if (wk.capitalInterestOut > 0) {
                                wkSubParts.push(
                                  <span key="int">
                                    Int{' '}
                                    <span className="font-semibold text-rose-accent">
                                      −{formatCurrency(wk.capitalInterestOut, currencySymbol)}
                                    </span>
                                  </span>,
                                );
                              }

                              return (
                                <div key={wk.key}>
                                  <button
                                    type="button"
                                    onClick={() => setExpandedWeek(isWOpen ? null : wk.key)}
                                    aria-expanded={isWOpen}
                                    className="flex w-full items-center justify-between gap-2 px-3 py-2 text-left transition hover:bg-surface-muted/40"
                                  >
                                    <div className="flex min-w-0 items-center gap-1.5">
                                      <ChevronDown
                                        className={`h-3 w-3 shrink-0 text-ink-muted transition-transform duration-200 ${
                                          isWOpen ? 'rotate-180 text-ink' : '-rotate-90'
                                        }`}
                                      />
                                      <div className="min-w-0">
                                        <div className="flex items-center gap-1.5 text-[11px] font-bold text-ink">
                                          <span className="truncate">{wk.label}</span>
                                          {wk.hasMaturity && (
                                            <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-amber-accent" />
                                          )}
                                        </div>
                                        {wkSubParts.length > 0 && (
                                          <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 text-[10px] text-ink-muted tabular-nums">
                                            {wkSubParts.map((el, i) => (
                                              <span
                                                key={el.key}
                                                className="inline-flex items-center gap-1.5"
                                              >
                                                {i > 0 && <span aria-hidden="true">·</span>}
                                                {el}
                                              </span>
                                            ))}
                                          </div>
                                        )}
                                      </div>
                                    </div>

                                    <div className="shrink-0 text-right tabular-nums">
                                      <div
                                        className={`text-xs font-extrabold ${
                                          wk.endingPool < 0 ? 'text-rose-accent' : 'text-ink'
                                        }`}
                                      >
                                        {formatCurrency(wk.endingPool, currencySymbol)}
                                      </div>
                                      <div
                                        className={`text-[9px] font-semibold ${
                                          wk.netChange >= 0 ? 'text-jade' : 'text-rose-accent'
                                        }`}
                                      >
                                        {wk.netChange >= 0 ? '+' : ''}
                                        {formatCurrency(wk.netChange, currencySymbol)}
                                      </div>
                                    </div>
                                  </button>

                                  {/* Days inside Week (aligned with LoanCard Day-wise Ledger) */}
                                  {isWOpen && (
                                    <ul className="divide-y divide-border-subtle/60 border-t border-border-subtle/70 bg-canvas/45">
                                      {wk.days.map((day) => {
                                        const flowDeltas: ReactElement[] = [];
                                        if (day.capitalRaisedIn > 0) {
                                          flowDeltas.push(
                                            <span key="cap" className="text-ink-secondary">
                                              +{formatCurrency(day.capitalRaisedIn, currencySymbol)}{' '}
                                              cap
                                            </span>,
                                          );
                                        }
                                        if (day.expectedCollection > 0) {
                                          flowDeltas.push(
                                            <span key="col" className="text-jade">
                                              +{formatCurrency(day.expectedCollection, currencySymbol)}
                                            </span>,
                                          );
                                        }
                                        if (day.capitalOutflow > 0) {
                                          flowDeltas.push(
                                            <span key="out" className="text-rose-accent">
                                              −{formatCurrency(day.capitalOutflow, currencySymbol)}
                                            </span>,
                                          );
                                        }
                                        if (day.capitalInterestOut > 0) {
                                          flowDeltas.push(
                                            <span key="int" className="text-rose-accent">
                                              −{formatCurrency(day.capitalInterestOut, currencySymbol)}{' '}
                                              int
                                            </span>,
                                          );
                                        }

                                        return (
                                          <li
                                            key={day.date}
                                            className="flex items-start justify-between gap-2 px-3 py-2 text-[10px] tabular-nums"
                                          >
                                            <div className="min-w-0 flex-1">
                                              <div className="flex flex-wrap items-center gap-1.5">
                                                <span className="font-bold text-ink">
                                                  {formatDisplayDate(day.date, { omitYear: true })}
                                                </span>
                                                <span className="text-ink-muted">
                                                  {day.date === todayISO
                                                    ? 'Today'
                                                    : formatWeekday(day.date)}
                                                </span>
                                                {day.loanCount > 0 && (
                                                  <span className="rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-semibold text-jade">
                                                    {day.loanCount}{' '}
                                                    {day.loanCount === 1 ? 'loan' : 'loans'}
                                                  </span>
                                                )}
                                              </div>
                                              {day.eventNotes.length > 0 && (
                                                <div className="mt-0.5 text-[10px] text-ink-secondary">
                                                  {day.eventNotes.join(' · ')}
                                                </div>
                                              )}
                                              {day.loanBreakdown.length > 0 && (
                                                <div className="mt-0.5 truncate text-[10px] text-ink-muted">
                                                  {day.loanBreakdown
                                                    .slice(0, 4)
                                                    .map(
                                                      (b) =>
                                                        `${b.borrowerName.split(' ')[0]} ${formatCurrency(b.amount, currencySymbol)}`,
                                                    )
                                                    .join(' · ')}
                                                  {day.loanBreakdown.length > 4 &&
                                                    ` +${day.loanBreakdown.length - 4} more`}
                                                </div>
                                              )}
                                              {day.interestBreakdown.map((it) => (
                                                <div
                                                  key={`${it.sourceId}-${it.date}`}
                                                  className="mt-0.5 text-[10px] font-medium text-rose-accent"
                                                >
                                                  Interest: {it.sourceName} (−
                                                  {formatCurrency(it.amount, currencySymbol)})
                                                </div>
                                              ))}
                                              {day.maturingSources.map((ms) => (
                                                <div
                                                  key={`mat-${ms.sourceId}`}
                                                  className="mt-0.5 text-[10px] font-semibold text-amber-accent"
                                                >
                                                  Maturity: {ms.name} (
                                                  {formatCurrency(ms.remaining, currencySymbol)})
                                                </div>
                                              ))}
                                            </div>

                                            <div className="shrink-0 text-right">
                                              <div
                                                className={`text-[11px] font-bold ${
                                                  day.projectedPool < 0
                                                    ? 'text-rose-accent'
                                                    : 'text-ink'
                                                }`}
                                              >
                                                {formatCurrency(day.projectedPool, currencySymbol)}
                                              </div>
                                              {flowDeltas.length > 0 && (
                                                <div className="mt-0.5 flex flex-wrap justify-end gap-x-1 text-[9px] font-semibold">
                                                  {flowDeltas.map((el, i) => (
                                                    <span
                                                      key={el.key}
                                                      className="inline-flex items-center gap-1"
                                                    >
                                                      {i > 0 && (
                                                        <span className="text-ink-muted" aria-hidden="true">
                                                          ·
                                                        </span>
                                                      )}
                                                      {el}
                                                    </span>
                                                  ))}
                                                </div>
                                              )}
                                            </div>
                                          </li>
                                        );
                                      })}
                                    </ul>
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          )}
        </div>

        {/* Upcoming Reminders Strip */}
        {(analytics.upcomingMaturities.length > 0 || analytics.upcomingInterest.length > 0) && (
          <div className="flex flex-wrap gap-1.5 border-t border-border-subtle bg-canvas/50 px-3.5 py-2 text-[10px] tabular-nums">
            {analytics.upcomingMaturities.slice(0, 3).map((m) => (
              <span
                key={`mat-${m.sourceId}`}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${
                  m.daysAway <= 15
                    ? 'bg-rose-soft text-rose-accent'
                    : 'bg-amber-soft text-amber-accent'
                }`}
              >
                <AlertTriangle className="h-3 w-3" />
                Repay {m.sourceName}: {formatCurrency(m.amount, currencySymbol)} ·{' '}
                {m.daysAway < 0
                  ? `${Math.abs(m.daysAway)}d overdue`
                  : m.daysAway === 0
                    ? 'Due today'
                    : `${formatDisplayDate(m.date, { omitYear: true })} (${m.daysAway}d)`}
              </span>
            ))}
            {analytics.upcomingInterest.slice(0, 3).map((it) => (
              <span
                key={`int-${it.sourceId}`}
                className="inline-flex items-center gap-1 rounded-full border border-border-subtle bg-surface px-2 py-0.5 font-medium text-ink-secondary"
              >
                <CalendarClock className="h-3 w-3 text-ink-muted" />
                {it.sourceName} int: {formatCurrency(it.amount, currencySymbol)} on{' '}
                {formatDisplayDate(it.date, { omitYear: true })}
              </span>
            ))}
          </div>
        )}
      </section>

      {/* BLOCK 2: P&L (Defined-loan totals + Monthly cards across full timeline) */}
      <section className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex items-center justify-between border-b border-border-subtle bg-canvas/40 px-3.5 py-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
            P&amp;L
          </h2>
          <button
            type="button"
            onClick={() => setExpenseModalOpen(true)}
            className="inline-flex items-center gap-1 rounded-md border border-border-subtle bg-surface px-2 py-0.5 text-[10px] font-semibold text-ink-secondary hover:border-jade hover:text-jade"
          >
            <Plus className="h-2.5 w-2.5" /> Expense
          </button>
        </div>

        {/* Overall P&L 2x2 Hero Grid */}
        <div className="grid grid-cols-2 gap-2 border-b border-border-subtle p-3 tabular-nums">
          <div className="rounded-xl border border-border-subtle/70 bg-canvas/55 px-3 py-2.5">
            <div className="text-[9px] font-bold uppercase tracking-wide text-ink-muted">
              Gross Collections
            </div>
            <div className="mt-0.5 text-base font-extrabold tracking-tight text-ink sm:text-lg">
              {formatCurrency(analytics.totalExpectedGrossCollections, currencySymbol)}
            </div>
            <div className="text-[10px] text-ink-muted">
              P {formatCurrency(analytics.totalLent, currencySymbol)} · I{' '}
              {formatCurrency(analytics.totalExpectedGrossProfit, currencySymbol)}
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle/70 bg-canvas/55 px-3 py-2.5">
            <div className="text-[9px] font-bold uppercase tracking-wide text-ink-muted">
              Gross Profit
            </div>
            <div className="mt-0.5 text-base font-extrabold tracking-tight text-jade sm:text-lg">
              {formatCurrency(analytics.totalExpectedGrossProfit, currencySymbol)}
            </div>
            <div className="text-[10px] text-ink-muted">
              Total interest
            </div>
          </div>

          <div className="rounded-xl border border-border-subtle/70 bg-canvas/55 px-3 py-2.5">
            <div className="text-[9px] font-bold uppercase tracking-wide text-ink-muted">
              Expenses &amp; Waived
            </div>
            <div className="mt-0.5 text-base font-extrabold tracking-tight text-rose-accent sm:text-lg">
              {formatCurrency(
                analytics.totalExpectedExpenses + analytics.totalWaived,
                currencySymbol,
              )}
            </div>
            <div className="text-[10px] text-ink-muted">
              Exp {formatCurrency(analytics.totalExpectedExpenses, currencySymbol)}
              {analytics.totalWaived > 0 &&
                ` · Waived ${formatCurrency(analytics.totalWaived, currencySymbol)}`}
            </div>
          </div>

          <div
            className={`rounded-xl border px-3 py-2.5 ${
              analytics.totalExpectedNetEarnings >= 0
                ? 'border-jade/25 bg-jade-soft/50'
                : 'border-rose-200 bg-rose-soft/50'
            }`}
          >
            <div className="text-[9px] font-bold uppercase tracking-wide text-ink-secondary">
              Net Earnings
            </div>
            <div
              className={`mt-0.5 text-base font-extrabold tracking-tight sm:text-lg ${
                analytics.totalExpectedNetEarnings >= 0 ? 'text-jade' : 'text-rose-accent'
              }`}
            >
              {analytics.totalExpectedNetEarnings >= 0 ? '+' : ''}
              {formatCurrency(analytics.totalExpectedNetEarnings, currencySymbol)}
            </div>
            <div className="text-[10px] text-ink-secondary">
              {analytics.totalExpectedGrossProfit > 0
                ? `${Math.round(
                    (analytics.totalExpectedNetEarnings / analytics.totalExpectedGrossProfit) * 100,
                  )}% retained margin`
                : 'After capital int & exp'}
            </div>
          </div>
        </div>

        {/* Expandable Monthly P&L Toggle */}
        <button
          type="button"
          onClick={() => {
            setPnlExpanded((prev) => {
              if (prev) setExpandedPnLMonth(null);
              return !prev;
            });
          }}
          aria-expanded={pnlExpanded}
          className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface-muted/40"
        >
          <div className="flex items-center gap-1.5">
            <span className="text-xs font-bold text-ink">Monthly P&amp;L</span>
            <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-secondary tabular-nums">
              {analytics.expectedMonthlyPnL.length}{' '}
              {analytics.expectedMonthlyPnL.length === 1 ? 'month' : 'months'}
            </span>
          </div>
          <ChevronDown
            className={`h-4 w-4 text-ink-muted transition-transform duration-200 ${
              pnlExpanded ? 'rotate-180 text-ink' : ''
            }`}
          />
        </button>

        {/* Monthly P&L Rows (compact collapsed row; unified breakdown inside expanded panel) */}
        {pnlExpanded && (
        <div className="divide-y divide-border-subtle border-t border-border-subtle">
          {analytics.expectedMonthlyPnL.map((row) => {
            const isOpen = expandedPnLMonth === row.month;
            const totalDeductions = row.totalExpenses + row.waivedLoss;
            const barBase = Math.max(row.grossProfit, totalDeductions, 1);
            const netPct =
              row.netEarnings > 0 ? Math.min(100, (row.netEarnings / barBase) * 100) : 0;
            const dedPct =
              totalDeductions > 0 ? Math.min(100, (totalDeductions / barBase) * 100) : 0;

            return (
              <div key={row.month}>
                <button
                  type="button"
                  onClick={() => setExpandedPnLMonth(isOpen ? null : row.month)}
                  aria-expanded={isOpen}
                  className="flex w-full items-center justify-between gap-2 px-3.5 py-2.5 text-left transition hover:bg-surface-muted/40"
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <ChevronDown
                      className={`h-3.5 w-3.5 shrink-0 text-ink-muted transition-transform duration-200 ${
                        isOpen ? 'rotate-180 text-ink' : '-rotate-90'
                      }`}
                    />
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5 text-xs font-bold text-ink">
                        <span>{row.label}</span>
                        {row.periodKind === 'past' && (
                          <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-muted">
                            Actual
                          </span>
                        )}
                        {row.month === currentMonthKey && (
                          <span className="rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-bold text-jade">
                            Current
                          </span>
                        )}
                        {row.periodKind === 'future' && (
                          <span className="rounded-full bg-indigo-soft px-1.5 py-px text-[9px] font-semibold text-indigo-accent">
                            Est.
                          </span>
                        )}
                      </div>
                      <div className="mt-0.5 text-[10px] text-ink-muted tabular-nums">
                        Gross{' '}
                        <span className="font-semibold text-jade">
                          {formatCurrency(row.grossProfit, currencySymbol)}
                        </span>
                        {' · '}
                        Exp{' '}
                        <span className="font-semibold text-rose-accent">
                          {formatCurrency(row.totalExpenses, currencySymbol)}
                        </span>
                        {row.waivedLoss > 0 && (
                          <>
                            {' · '}
                            <span className="text-amber-accent">
                              Waived {formatCurrency(row.waivedLoss, currencySymbol)}
                            </span>
                          </>
                        )}
                      </div>
                    </div>
                  </div>

                  <div className="shrink-0 text-right tabular-nums">
                    <div
                      className={`text-sm font-extrabold ${
                        row.netEarnings >= 0 ? 'text-jade' : 'text-rose-accent'
                      }`}
                    >
                      {row.netEarnings >= 0 ? '+' : ''}
                      {formatCurrency(row.netEarnings, currencySymbol)}
                    </div>
                    <div className="text-[9px] text-ink-muted">net</div>
                  </div>
                </button>

                {isOpen && (
                  <div className="space-y-2 border-t border-border-subtle/70 bg-canvas/55 px-3.5 py-2.5 text-[11px] text-ink-secondary tabular-nums">
                    {/* Compact Profit vs Expense Retention Bar */}
                    {(row.grossProfit > 0 || totalDeductions > 0) && (
                      <div>
                        <div className="flex h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
                          {netPct > 0 && (
                            <div
                              className="h-full bg-jade transition-all duration-300"
                              style={{ width: `${netPct}%` }}
                            />
                          )}
                          {dedPct > 0 && (
                            <div
                              className="h-full bg-rose-accent/80 transition-all duration-300"
                              style={{ width: `${Math.min(100 - netPct, dedPct)}%` }}
                            />
                          )}
                        </div>
                        <div className="mt-1 flex justify-between text-[9px] text-ink-muted">
                          <span>
                            {row.grossProfit > 0
                              ? `${Math.round((row.netEarnings / row.grossProfit) * 100)}% retained`
                              : 'No gross profit'}
                          </span>
                          <span>
                            Exp{' '}
                            <strong className={row.totalExpenses > 0 ? 'text-rose-accent' : ''}>
                              {row.totalExpenses > 0
                                ? `−${formatCurrency(row.totalExpenses, currencySymbol)}`
                                : formatCurrency(0, currencySymbol)}
                            </strong>
                          </span>
                        </div>
                      </div>
                    )}

                    {/* Single Unified Breakdown (no duplicate metric cards) */}
                    <div className="divide-y divide-border-subtle/60 rounded-xl border border-border-subtle/70 bg-surface px-3 py-0.5">
                      <div className="py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span>Gross collections</span>
                          <span className="font-bold text-ink">
                            {formatCurrency(row.grossCollections, currencySymbol)}
                          </span>
                        </div>
                        {(row.collectedTotal > 0 || row.scheduledTotal > 0) && (
                          <div className="text-[10px] text-ink-muted">
                            Collected {formatCurrency(row.collectedTotal, currencySymbol)} · Scheduled{' '}
                            {formatCurrency(row.scheduledTotal, currencySymbol)}
                          </div>
                        )}
                      </div>

                      <div className="py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span>Gross profit (interest)</span>
                          <span className="font-bold text-jade">
                            +{formatCurrency(row.grossProfit, currencySymbol)}
                          </span>
                        </div>
                        {(row.collectedInterest > 0 || row.scheduledInterest > 0) && (
                          <div className="text-[10px] text-ink-muted">
                            Collected {formatCurrency(row.collectedInterest, currencySymbol)} ·
                            Scheduled {formatCurrency(row.scheduledInterest, currencySymbol)}
                          </div>
                        )}
                      </div>

                      <div className="py-1.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span>Capital interest</span>
                          <span
                            className={`font-bold ${
                              row.capitalInterestExpense > 0 ? 'text-rose-accent' : 'text-ink-muted'
                            }`}
                          >
                            {row.capitalInterestExpense > 0
                              ? `−${formatCurrency(row.capitalInterestExpense, currencySymbol)}`
                              : formatCurrency(0, currencySymbol)}
                          </span>
                        </div>
                        {row.interestItems.map((it) => (
                          <div
                            key={`${it.sourceId}-${it.date}`}
                            className="flex justify-between gap-2 pl-2 text-[10px] text-ink-muted"
                          >
                            <span className="truncate">
                              {it.sourceName} ({formatPercent(it.rate)} on{' '}
                              {formatCurrency(it.principalBase, currencySymbol)} ·{' '}
                              {formatDisplayDate(it.date, { omitYear: true })})
                            </span>
                            <span className="shrink-0">
                              {formatCurrency(it.amount, currencySymbol)}
                            </span>
                          </div>
                        ))}
                      </div>

                      {(row.otherExpense > 0 || row.manualExpenseItems.length > 0) && (
                        <div className="py-1.5">
                          <div className="flex items-baseline justify-between gap-2">
                            <span>Other expenses</span>
                            <span className="font-bold text-ink">
                              −{formatCurrency(row.otherExpense, currencySymbol)}
                            </span>
                          </div>
                          {row.manualExpenseItems.map((exp) => (
                            <div
                              key={exp.id}
                              className="flex items-center justify-between gap-2 pl-2 text-[10px] text-ink-muted"
                            >
                              <span className="truncate">
                                <span className="uppercase">{exp.category}</span> ·{' '}
                                {formatDisplayDate(exp.date, { omitYear: true })}
                                {exp.note ? ` · ${exp.note}` : ''}
                              </span>
                              <div className="flex shrink-0 items-center gap-1">
                                <span>{formatCurrency(exp.amount, currencySymbol)}</span>
                                <button
                                  type="button"
                                  onClick={() => handleDeleteExpense(exp.id)}
                                  className="rounded p-0.5 text-ink-muted hover:bg-rose-soft hover:text-rose-accent"
                                  title="Delete expense"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}

                      <div className="flex items-baseline justify-between gap-2 py-1.5">
                        <span>Waived off</span>
                        <span
                          className={`font-bold ${
                            row.waivedLoss > 0 ? 'text-amber-accent' : 'text-ink-muted'
                          }`}
                        >
                          {row.waivedLoss > 0
                            ? `−${formatCurrency(row.waivedLoss, currencySymbol)}`
                            : formatCurrency(0, currencySymbol)}
                        </span>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            );
          })}
        </div>
        )}
      </section>

      {/* BLOCK 3: INTEREST SPREAD (Loan book yield vs Base capital return) */}
      <section className="overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-[0_1px_2px_rgba(20,32,27,0.04)]">
        <div className="flex items-center justify-between gap-2 border-b border-border-subtle bg-canvas/40 px-3.5 py-2">
          <h2 className="text-[11px] font-bold uppercase tracking-wide text-ink-muted">
            Interest Spread
          </h2>
          {analytics.interestSpread.baseCapital > 0 && analytics.interestSpread.recyclingFactor > 0 && (
            <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-secondary tabular-nums">
              {analytics.interestSpread.recyclingFactor.toFixed(2)}× capital spun
            </span>
          )}
        </div>

        <button
          type="button"
          onClick={() => setSpreadExpanded((prev) => !prev)}
          aria-expanded={spreadExpanded}
          className="flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition hover:bg-surface-muted/40"
        >
          <div className="grid min-w-0 flex-1 grid-cols-2 gap-3 tabular-nums">
            <div className="min-w-0">
              <div className="text-[9px] font-bold uppercase tracking-wide text-ink-muted">
                Total Loans
              </div>
              <div className="mt-0.5 text-sm font-extrabold text-ink">
                {formatPercent(analytics.interestSpread.grossLoanMonthlyRate)}/mo
              </div>
              <div className="text-[10px] text-ink-muted">
                Eff{' '}
                <span
                  className={`font-semibold ${
                    analytics.interestSpread.effectiveLoanMonthlyRate >= 0
                      ? 'text-jade'
                      : 'text-rose-accent'
                  }`}
                >
                  {formatPercent(analytics.interestSpread.effectiveLoanMonthlyRate)}/mo
                </span>
              </div>
            </div>

            <div className="min-w-0">
              <div className="text-[9px] font-bold uppercase tracking-wide text-ink-muted">
                Base Capital
              </div>
              {analytics.interestSpread.baseCapital > 0 ? (
                <>
                  <div className="mt-0.5 text-sm font-extrabold text-ink">
                    {formatPercent(analytics.interestSpread.baseCapitalGrossMonthlyRate)}/mo
                  </div>
                  <div className="text-[10px] text-ink-muted">
                    Eff{' '}
                    <span
                      className={`font-semibold ${
                        analytics.interestSpread.baseCapitalEffectiveMonthlyRate >= 0
                          ? 'text-jade'
                          : 'text-rose-accent'
                      }`}
                    >
                      {formatPercent(analytics.interestSpread.baseCapitalEffectiveMonthlyRate)}/mo
                    </span>
                  </div>
                </>
              ) : (
                <div className="mt-0.5 text-[11px] font-medium text-ink-muted">
                  Add capital to track
                </div>
              )}
            </div>
          </div>

          <ChevronDown
            className={`h-4 w-4 shrink-0 text-ink-muted transition-transform duration-200 ${
              spreadExpanded ? 'rotate-180 text-ink' : ''
            }`}
          />
        </button>

        {spreadExpanded && (
          <div className="space-y-2 border-t border-border-subtle/70 bg-canvas/55 px-3.5 py-2.5 text-[11px] text-ink-secondary tabular-nums">
            {/* Total Loan Book Breakdown */}
            <div className="divide-y divide-border-subtle/60 rounded-xl border border-border-subtle/70 bg-surface px-3 py-0.5">
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                  Loan Book ({formatCurrency(analytics.totalLent, currencySymbol)})
                </span>
                <span className="text-[10px] font-medium text-ink-muted">
                  {formatCurrency(analytics.interestSpread.monthlyGrossInterestEarned, currencySymbol)}
                  /mo int
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <span>Gross interest rate</span>
                <span className="font-bold text-ink">
                  {formatPercent(analytics.interestSpread.grossLoanMonthlyRate)}/mo
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <span>
                  Capital interest drag
                  {analytics.interestSpread.borrowingMonthlyRate > 0 && (
                    <span className="ml-1 text-[10px] text-ink-muted">
                      ({formatPercent(analytics.interestSpread.borrowingMonthlyRate)}/mo borrowed)
                    </span>
                  )}
                </span>
                <span
                  className={`font-bold ${
                    analytics.interestSpread.capitalCostOnLoansMonthly > 0
                      ? 'text-rose-accent'
                      : 'text-ink-muted'
                  }`}
                >
                  {analytics.interestSpread.capitalCostOnLoansMonthly > 0
                    ? `−${formatPercent(analytics.interestSpread.capitalCostOnLoansMonthly)}/mo`
                    : '0%/mo'}
                </span>
              </div>
              <div className="flex items-baseline justify-between gap-2 py-1.5">
                <span className="font-semibold text-ink">Effective rate (loans)</span>
                <span
                  className={`font-extrabold ${
                    analytics.interestSpread.effectiveLoanMonthlyRate >= 0
                      ? 'text-jade'
                      : 'text-rose-accent'
                  }`}
                >
                  {formatPercent(analytics.interestSpread.effectiveLoanMonthlyRate)}/mo
                </span>
              </div>
            </div>

            {/* Base Capital Return Breakdown */}
            {analytics.interestSpread.baseCapital > 0 && (
              <div className="divide-y divide-border-subtle/60 rounded-xl border border-border-subtle/70 bg-surface px-3 py-0.5">
                <div className="flex items-baseline justify-between gap-2 py-1.5">
                  <span className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Base Capital ({formatCurrency(analytics.interestSpread.baseCapital, currencySymbol)})
                  </span>
                  <span className="text-[10px] font-medium text-ink-muted">
                    {analytics.interestSpread.baseCapitalLabel === 'active'
                      ? analytics.totalRepaid > 0
                        ? `of ${formatCurrency(analytics.totalRaised, currencySymbol)} raised`
                        : 'Active raised'
                      : 'Original raised'}
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 py-1.5">
                  <span>Gross return (on base)</span>
                  <span className="font-bold text-ink">
                    {formatPercent(analytics.interestSpread.baseCapitalGrossMonthlyRate)}/mo
                    <span className="ml-1 text-[10px] font-normal text-ink-muted">
                      ({formatPercent(analytics.interestSpread.baseCapitalGrossTotalPct)} total)
                    </span>
                  </span>
                </div>
                <div className="flex items-baseline justify-between gap-2 py-1.5">
                  <span>Effective return (on base)</span>
                  <span
                    className={`font-extrabold ${
                      analytics.interestSpread.baseCapitalEffectiveMonthlyRate >= 0
                        ? 'text-jade'
                        : 'text-rose-accent'
                    }`}
                  >
                    {formatPercent(analytics.interestSpread.baseCapitalEffectiveMonthlyRate)}/mo
                    <span className="ml-1 text-[10px] font-normal text-ink-muted">
                      ({formatPercent(analytics.interestSpread.baseCapitalEffectiveTotalPct)} total)
                    </span>
                  </span>
                </div>
              </div>
            )}

            {analytics.interestSpread.recyclingFactor > 1.01 && (
              <p className="text-[10px] text-ink-muted">
                Re-lent collections lift base capital yield above the loan book rate (
                {analytics.interestSpread.recyclingFactor.toFixed(2)}× total lent vs base capital).
              </p>
            )}
          </div>
        )}
      </section>

      {/* Modals */}
      {sourceModalOpen && (
        <CapitalSourceModal
          existing={editingSource}
          todayISO={todayISO}
          currencySymbol={currencySymbol}
          onClose={() => {
            setSourceModalOpen(false);
            setEditingSource(null);
          }}
          onSave={handleSaveSource}
        />
      )}

      {repaySource && (
        <CapitalRepaymentModal
          source={repaySource}
          todayISO={todayISO}
          currencySymbol={currencySymbol}
          onClose={() => setRepaySource(null)}
          onSave={(date, amount, note) =>
            handleAddRepayment(repaySource.id, date, amount, note)
          }
        />
      )}

      {expenseModalOpen && (
        <CapitalExpenseModal
          sources={capital.sources}
          todayISO={todayISO}
          currencySymbol={currencySymbol}
          onClose={() => setExpenseModalOpen(false)}
          onSave={handleAddExpense}
        />
      )}
    </div>
  );
}

function CapitalSourceModal({
  existing,
  todayISO,
  currencySymbol,
  onClose,
  onSave,
}: {
  existing: CapitalSource | null;
  todayISO: string;
  currencySymbol: string;
  onClose: () => void;
  onSave: (src: CapitalSource) => void;
}) {
  const [name, setName] = useState(existing?.name ?? '');
  const [amount, setAmount] = useState(existing ? String(existing.amount) : '');
  const [dateRaised, setDateRaised] = useState(existing?.dateRaised ?? todayISO);
  const [monthlyRate, setMonthlyRate] = useState(
    existing ? String(existing.monthlyRate) : '2',
  );
  const [dueDate, setDueDate] = useState(existing?.dueDate ?? '');
  const [notes, setNotes] = useState(existing?.notes ?? '');
  const [error, setError] = useState('');

  const parsedAmount = Number.parseFloat(amount) || 0;
  const parsedRate = Math.max(0, Number.parseFloat(monthlyRate) || 0);
  const monthlyIntPreview = parsedAmount * (parsedRate / 100);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!name.trim()) {
      setError('Enter a source name.');
      return;
    }
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    onSave({
      id: existing?.id ?? generateId('cap'),
      name: name.trim().slice(0, 80),
      amount: Math.round(parsedAmount * 100) / 100,
      dateRaised,
      monthlyRate: Math.min(100, parsedRate),
      dueDate: dueDate || '',
      repayments: existing?.repayments ?? [],
      notes: notes.trim().slice(0, 300),
      createdAt: existing?.createdAt ?? new Date().toISOString(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-md rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <h2 className="text-base font-bold text-ink">
            {existing ? 'Edit Capital Source' : 'Add Capital Source'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Source Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => {
                setName(e.target.value);
                setError('');
              }}
              placeholder="e.g. Friend - Raj, Own Savings, OD"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Amount ({currencySymbol})
              </label>
              <input
                type="number"
                step="any"
                min="1"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError('');
                }}
                placeholder="100000"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Date Raised
              </label>
              <input
                type="date"
                value={dateRaised}
                onChange={(e) => setDateRaised(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between">
              <label className="block text-xs font-semibold text-ink-secondary">
                Monthly Interest Rate (%)
              </label>
              <div className="flex gap-1">
                {RATE_PRESETS.map((r) => (
                  <button
                    key={r}
                    type="button"
                    onClick={() => setMonthlyRate(String(r))}
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      parsedRate === r
                        ? 'bg-ink text-white'
                        : 'bg-surface-muted text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {r}%
                  </button>
                ))}
              </div>
            </div>
            <input
              type="number"
              step="any"
              min="0"
              max="100"
              value={monthlyRate}
              onChange={(e) => setMonthlyRate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
            {parsedAmount > 0 && parsedRate > 0 && (
              <p className="mt-1 text-[11px] text-ink-muted tabular-nums">
                Auto-expense:{' '}
                <strong className="text-rose-accent">
                  {formatCurrency(monthlyIntPreview, currencySymbol)}/month
                </strong>{' '}
                starting next month on day {Number(dateRaised.slice(8, 10))}.
              </p>
            )}
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Repayment / Maturity Date (optional)
            </label>
            <input
              type="date"
              value={dueDate}
              onChange={(e) => setDueDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Notes (optional)
            </label>
            <input
              type="text"
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="e.g. Monthly interest via UPI"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {error && <p className="text-xs font-medium text-rose-accent">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
            >
              {existing ? 'Save Changes' : 'Add Capital'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CapitalRepaymentModal({
  source,
  todayISO,
  currencySymbol,
  onClose,
  onSave,
}: {
  source: CapitalSource;
  todayISO: string;
  currencySymbol: string;
  onClose: () => void;
  onSave: (date: string, amount: number, note: string) => void;
}) {
  const remaining = Math.max(0, source.amount - getSourceRepaidAmount(source));
  const [date, setDate] = useState(todayISO);
  const [amount, setAmount] = useState(String(remaining));
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const val = Number.parseFloat(amount) || 0;
    if (val <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    onSave(date, Math.round(val * 100) / 100, note.trim().slice(0, 200));
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-sm rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 className="text-base font-bold text-ink">Repay Principal</h2>
            <p className="text-xs text-ink-muted">
              {source.name} · Remaining {formatCurrency(remaining, currencySymbol)}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Amount ({currencySymbol})
            </label>
            <input
              type="number"
              step="any"
              min="1"
              value={amount}
              onChange={(e) => {
                setAmount(e.target.value);
                setError('');
              }}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none focus:border-jade"
            />
          </div>
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Partial principal returned"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
            />
          </div>
          {error && <p className="text-xs font-medium text-rose-accent">{error}</p>}
          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-semibold text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
            >
              Save Repayment
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function CapitalExpenseModal({
  sources,
  todayISO,
  currencySymbol,
  onClose,
  onSave,
}: {
  sources: CapitalSource[];
  todayISO: string;
  currencySymbol: string;
  onClose: () => void;
  onSave: (exp: CapitalExpense) => void;
}) {
  const [date, setDate] = useState(todayISO);
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<CapitalExpenseCategory>('ops');
  const [sourceId, setSourceId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    const val = Number.parseFloat(amount) || 0;
    if (val <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }
    onSave({
      id: generateId('exp'),
      date,
      amount: Math.round(val * 100) / 100,
      category,
      sourceId,
      note: note.trim().slice(0, 200),
      createdAt: new Date().toISOString(),
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-sm rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <h2 className="text-base font-bold text-ink">Add Expense</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="space-y-3.5 p-5">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Amount ({currencySymbol})
              </label>
              <input
                type="number"
                step="any"
                min="1"
                value={amount}
                onChange={(e) => {
                  setAmount(e.target.value);
                  setError('');
                }}
                placeholder="500"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none focus:border-jade"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">Category</label>
              <select
                value={category}
                onChange={(e) => setCategory(e.target.value as CapitalExpenseCategory)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
              >
                <option value="ops">Ops / Travel</option>
                <option value="interest">Interest adj.</option>
                <option value="other">Other</option>
              </select>
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Source (opt.)
              </label>
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
              >
                <option value="">None</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Fuel, bank charge, adjustment"
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
            />
          </div>

          {error && <p className="text-xs font-medium text-rose-accent">{error}</p>}

          <div className="flex justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-semibold text-ink-secondary"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
            >
              Save Expense
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

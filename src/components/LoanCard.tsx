import { useState } from 'react';
import {
  AlertCircle,
  Archive,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  Clock,
  Edit3,
  MessageSquareText,
  MoreHorizontal,
  Phone,
  Plus,
  RotateCcw,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { DayLedgerEntry, DayRowStatus, Loan, LoanWithMetrics } from '../types';
import { formatDisplayDate, formatWeekday } from '../lib/date';
import {
  formatCurrency,
  formatInstallmentCount,
  formatPercent,
} from '../lib/loanMath';

interface LoanCardProps {
  item: LoanWithMetrics;
  currencySymbol: string;
  expanded: boolean;
  onToggleExpand: () => void;
  onQuickMarkPaid: (loan: Loan, dateISO: string) => void;
  onOpenPaymentModal: (loan: Loan, dateISO: string, mode?: 'paid' | 'excused') => void;
  onDeletePaymentEntry: (loan: Loan, paymentId: string) => void;
  onEditLoan: (loan: Loan) => void;
  onOpenSmsForLoan: (loan: Loan) => void;
  onAddBonusGrace: (loan: Loan, delta: number) => void;
  onToggleLoanStatus: (loan: Loan, nextStatus: Loan['status']) => void;
  onDeleteLoan: (loan: Loan) => void;
}

type LedgerFilter = 'all' | 'missed' | 'paid' | 'excused';

const AVATAR_STYLES = [
  'bg-emerald-100 text-emerald-800',
  'bg-sky-100 text-sky-800',
  'bg-amber-100 text-amber-800',
  'bg-indigo-100 text-indigo-800',
  'bg-teal-100 text-teal-800',
  'bg-rose-100 text-rose-800',
];

function getAvatarClass(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i += 1) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_STYLES[Math.abs(hash) % AVATAR_STYLES.length];
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function DayStatusBadge({ status }: { status: DayRowStatus }) {
  switch (status) {
    case 'paid':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-jade-soft px-2 py-0.5 text-[11px] font-semibold text-jade">
          <Check className="h-3 w-3" /> Paid
        </span>
      );
    case 'overpaid':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-indigo-soft px-2 py-0.5 text-[11px] font-semibold text-indigo-accent">
          <Check className="h-3 w-3" /> Extra Paid
        </span>
      );
    case 'partial':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-0.5 text-[11px] font-semibold text-amber-accent">
          <Clock className="h-3 w-3" /> Partial
        </span>
      );
    case 'missed':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-rose-soft px-2 py-0.5 text-[11px] font-semibold text-rose-accent">
          <AlertCircle className="h-3 w-3" /> Missed
        </span>
      );
    case 'excused':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-semibold text-ink-secondary">
          <ShieldCheck className="h-3 w-3" /> Excused
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-amber-soft/75 px-2 py-0.5 text-[11px] font-semibold text-amber-accent">
          <Clock className="h-3 w-3" /> Due Today
        </span>
      );
    case 'prestart':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-surface-muted px-2 py-0.5 text-[11px] font-medium text-ink-muted">
          Before start
        </span>
      );
  }
}

export function LoanCard({
  item,
  currencySymbol,
  expanded,
  onToggleExpand,
  onQuickMarkPaid,
  onOpenPaymentModal,
  onDeletePaymentEntry,
  onEditLoan,
  onOpenSmsForLoan,
  onAddBonusGrace,
  onToggleLoanStatus,
  onDeleteLoan,
}: LoanCardProps) {
  const { loan, metrics } = item;
  const [showAllDays, setShowAllDays] = useState(false);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isDone = loan.status === 'completed' || metrics.isCompletedByPayment;
  const isArchived = loan.status === 'archived';

  // Filter ledger rows when expanded to all days
  const filteredLedger =
    showAllDays && ledgerFilter !== 'all'
      ? metrics.ledger.filter((row) => {
          if (ledgerFilter === 'missed') return row.status === 'missed';
          if (ledgerFilter === 'paid') {
            return row.status === 'paid' || row.status === 'overpaid' || row.status === 'partial';
          }
          if (ledgerFilter === 'excused') return row.status === 'excused';
          return true;
        })
      : metrics.ledger;

  // By default show strictly up to the last 3 days (latest on top!)
  const visibleRows: DayLedgerEntry[] = showAllDays
    ? filteredLedger
    : metrics.ledger.slice(0, 3);

  const hiddenDaysCount = Math.max(0, metrics.ledger.length - 3);

  const principalReceivedPct =
    loan.totalRepayable > 0 ? (metrics.principalReceived / loan.totalRepayable) * 100 : 0;
  const interestReceivedPct =
    loan.totalRepayable > 0 ? (metrics.interestReceived / loan.totalRepayable) * 100 : 0;

  const shiftBadge =
    metrics.tenureShiftDays > 0
      ? `+${metrics.tenureShiftDays}d`
      : metrics.tenureShiftDays < 0
        ? `${metrics.tenureShiftDays}d`
        : null;

  const canQuickPayToday =
    !isDone &&
    !isArchived &&
    (metrics.todayStatus === 'pending' || metrics.todayStatus === 'partial');

  const todayDateISO = metrics.ledger.find((r) => r.isToday)?.date ?? new Date().toISOString().slice(0, 10);

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-surface transition-all duration-200 ${
        expanded
          ? 'border-border-strong shadow-[0_10px_30px_-14px_rgba(20,32,27,0.16)]'
          : 'border-border-subtle shadow-[0_1px_3px_rgba(20,32,27,0.04)] hover:border-border-strong hover:shadow-[0_4px_14px_-6px_rgba(20,32,27,0.1)]'
      } ${isArchived ? 'opacity-70' : ''}`}
    >
      {/* Collapsed / Header Row */}
      <div
        role="button"
        tabIndex={0}
        aria-expanded={expanded}
        onClick={onToggleExpand}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            onToggleExpand();
          }
        }}
        className="flex flex-col gap-3.5 p-4 sm:p-5 md:flex-row md:items-center md:justify-between md:gap-5"
      >
        {/* Left: Avatar + Name + Badges */}
        <div className="flex min-w-0 items-start gap-3.5 md:w-[36%]">
          <div
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl text-sm font-bold tracking-tight ${getAvatarClass(
              loan.borrowerName,
            )}`}
          >
            {getInitials(loan.borrowerName)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="truncate text-[15px] font-bold text-ink">{loan.borrowerName}</h3>
              {isArchived ? (
                <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-ink-muted">
                  Archived
                </span>
              ) : isDone ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-jade-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-jade">
                  <CheckCircle2 className="h-3 w-3" /> Completed
                </span>
              ) : metrics.graceExceeded ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-rose-soft px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-rose-accent">
                  <AlertCircle className="h-3 w-3" /> Grace Exceeded
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 truncate text-xs text-ink-secondary">
              {loan.businessName || 'Micro business loan'}
            </p>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-2.5 gap-y-1 text-[11px] font-medium text-ink-muted tabular-nums">
              <span>{formatCurrency(loan.principal, currencySymbol)} lent</span>
              <span aria-hidden="true">·</span>
              <span>{formatCurrency(loan.dailyInstallment, currencySymbol)}/day</span>
              {!isDone && (
                <>
                  <span aria-hidden="true">·</span>
                  <span
                    className={
                      metrics.graceExceededThisMonth
                        ? 'font-semibold text-rose-accent'
                        : metrics.missedThisMonth > 0
                          ? 'font-semibold text-amber-accent'
                          : ''
                    }
                  >
                    {metrics.missedThisMonth}/{loan.allowedMissedPerMonth} grace mo
                  </span>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Middle: Progress & Totals */}
        <div className="flex-1 md:max-w-[300px]">
          <div className="flex items-baseline justify-between gap-2 text-xs tabular-nums">
            <span className="font-semibold text-ink">
              {formatInstallmentCount(metrics.installmentsPaid)}/{loan.tenureDays}{' '}
              <span className="font-normal text-ink-muted">paid</span>
            </span>
            <span className="font-semibold text-ink">
              {formatCurrency(metrics.totalReceived, currencySymbol)}{' '}
              <span className="font-normal text-ink-muted">
                / {formatCurrency(loan.totalRepayable, currencySymbol)}
              </span>
            </span>
          </div>
          <div className="mt-1.5 flex h-2 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full bg-indigo-accent transition-all duration-500"
              style={{ width: `${Math.min(100, principalReceivedPct)}%` }}
              title={`Principal received: ${formatCurrency(metrics.principalReceived, currencySymbol)}`}
            />
            <div
              className="h-full bg-jade-mid transition-all duration-500"
              style={{
                width: `${Math.min(100 - principalReceivedPct, interestReceivedPct)}%`,
              }}
              title={`Interest received: ${formatCurrency(metrics.interestReceived, currencySymbol)}`}
            />
          </div>
          <div className="mt-1.5 flex items-center justify-between text-[11px] text-ink-muted tabular-nums">
            <span>
              Left: <strong className="font-semibold text-ink-secondary">{formatCurrency(metrics.totalRemaining, currencySymbol)}</strong>
            </span>
            <span className="inline-flex items-center gap-1">
              <Calendar className="h-3 w-3" />
              {formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}
              {shiftBadge && (
                <span
                  className={`rounded px-1 py-px text-[10px] font-semibold ${
                    metrics.tenureShiftDays > 0
                      ? 'bg-rose-soft text-rose-accent'
                      : 'bg-jade-soft text-jade'
                  }`}
                >
                  {shiftBadge}
                </span>
              )}
            </span>
          </div>
        </div>

        {/* Right: Quick action + Chevron */}
        <div className="flex items-center justify-between gap-2.5 md:justify-end">
          <div className="flex items-center gap-2">
            {isDone ? (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-jade-soft px-3 py-1.5 text-xs font-semibold text-jade">
                <Check className="h-3.5 w-3.5" /> Settled
              </span>
            ) : metrics.todayStatus === 'paid' || metrics.todayStatus === 'overpaid' ? (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-jade-soft px-3 py-1.5 text-xs font-semibold text-jade tabular-nums">
                <Check className="h-3.5 w-3.5" /> Today {formatCurrency(metrics.todayPaidAmount, currencySymbol)}
              </span>
            ) : canQuickPayToday ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickMarkPaid(loan, todayDateISO);
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-3 py-1.5 text-xs font-semibold text-white shadow-xs transition hover:bg-jade-hover active:scale-[0.98] tabular-nums"
              >
                <Check className="h-3.5 w-3.5" />
                {metrics.todayStatus === 'partial'
                  ? `Pay ${formatCurrency(loan.dailyInstallment - metrics.todayPaidAmount, currencySymbol)}`
                  : `Mark ${formatCurrency(loan.dailyInstallment, currencySymbol)}`}
              </button>
            ) : metrics.todayStatus === 'excused' ? (
              <span className="inline-flex items-center gap-1.5 rounded-xl bg-surface-muted px-3 py-1.5 text-xs font-semibold text-ink-secondary">
                <ShieldCheck className="h-3.5 w-3.5" /> Excused Today
              </span>
            ) : null}
          </div>

          <span
            className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-muted/70 text-ink-secondary transition-transform duration-200 ${
              expanded ? 'rotate-180 border-border-strong text-ink' : ''
            }`}
            aria-hidden="true"
          >
            <ChevronDown className="h-4 w-4" />
          </span>
        </div>
      </div>

      {/* Smooth Downward Expanding Body */}
      <div className="accordion-content" data-open={expanded}>
        <div className="accordion-inner">
          <div className="border-t border-border-subtle bg-canvas/55 px-4 pb-5 pt-4 sm:px-5">
            {/* 1. Received vs Yet to Receive split cards */}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              {/* Received So Far */}
              <div className="rounded-xl border border-jade/20 bg-surface p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-jade">
                    Money Received
                  </span>
                  <span className="text-[11px] font-medium text-ink-muted tabular-nums">
                    {formatInstallmentCount(metrics.installmentsPaid)} installments paid
                  </span>
                </div>
                <div className="mt-1.5 text-xl font-bold text-ink tabular-nums">
                  {formatCurrency(metrics.totalReceived, currencySymbol)}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-border-subtle pt-2.5 text-xs tabular-nums">
                  <div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                      <span className="h-2 w-2 rounded-full bg-indigo-accent" />
                      Principal received
                    </span>
                    <div className="mt-0.5 font-semibold text-ink">
                      {formatCurrency(metrics.principalReceived, currencySymbol)}
                    </div>
                  </div>
                  <div>
                    <span className="inline-flex items-center gap-1.5 text-[11px] text-ink-muted">
                      <span className="h-2 w-2 rounded-full bg-jade-mid" />
                      Interest received
                    </span>
                    <div className="mt-0.5 font-semibold text-jade">
                      {formatCurrency(metrics.interestReceived, currencySymbol)}
                    </div>
                  </div>
                </div>
              </div>

              {/* Yet to Receive */}
              <div className="rounded-xl border border-border-subtle bg-surface p-3.5">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-ink-secondary">
                    Yet to Receive
                  </span>
                  <span className="text-[11px] font-medium text-ink-muted tabular-nums">
                    {formatInstallmentCount(metrics.installmentsLeft)} installments left
                  </span>
                </div>
                <div className="mt-1.5 text-xl font-bold text-ink tabular-nums">
                  {formatCurrency(metrics.totalRemaining, currencySymbol)}
                </div>
                <div className="mt-2.5 grid grid-cols-2 gap-2 border-t border-border-subtle pt-2.5 text-xs tabular-nums">
                  <div>
                    <span className="text-[11px] text-ink-muted">Principal left</span>
                    <div className="mt-0.5 font-semibold text-ink">
                      {formatCurrency(metrics.principalRemaining, currencySymbol)}
                    </div>
                  </div>
                  <div>
                    <span className="text-[11px] text-ink-muted">Interest left</span>
                    <div className="mt-0.5 font-semibold text-ink">
                      {formatCurrency(metrics.interestRemaining, currencySymbol)}
                    </div>
                  </div>
                </div>
              </div>
            </div>

            {/* 2. Complete Loan Terms Grid */}
            <div className="mt-3 grid grid-cols-2 gap-2.5 sm:grid-cols-4">
              <div className="rounded-xl border border-border-subtle bg-surface p-3">
                <div className="text-[11px] font-medium text-ink-muted">Principal</div>
                <div className="mt-1 text-sm font-bold text-ink tabular-nums">
                  {formatCurrency(loan.principal, currencySymbol)}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {formatCurrency(loan.dailyInstallment, currencySymbol)}/day
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3">
                <div className="text-[11px] font-medium text-ink-muted">Total Repayable</div>
                <div className="mt-1 text-sm font-bold text-ink tabular-nums">
                  {formatCurrency(loan.totalRepayable, currencySymbol)}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {loan.tenureDays} daily installments
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3">
                <div className="text-[11px] font-medium text-ink-muted">Total Interest</div>
                <div className="mt-1 text-sm font-bold text-jade tabular-nums">
                  {formatCurrency(metrics.interest, currencySymbol)}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  ~{formatCurrency(metrics.interest / loan.tenureDays, currencySymbol)}/day
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3">
                <div className="text-[11px] font-medium text-ink-muted">Interest Rate</div>
                <div className="mt-1 text-sm font-bold text-ink tabular-nums">
                  {formatPercent(metrics.flatInterestRate)}{' '}
                  <span className="text-[11px] font-normal text-ink-muted">flat</span>
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {formatPercent(metrics.monthlyInterestRate)}/mo · {formatPercent(metrics.annualizedInterestRate)} p.a.
                </div>
              </div>

              <div className="rounded-xl border border-border-subtle bg-surface p-3 col-span-2">
                <div className="text-[11px] font-medium text-ink-muted">Original Tenure</div>
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-sm font-bold text-ink tabular-nums">
                  <span>{formatDisplayDate(loan.startDate)}</span>
                  <span className="font-normal text-ink-muted">→</span>
                  <span>{formatDisplayDate(metrics.originalEndDate)}</span>
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {loan.tenureDays} days (~{(loan.tenureDays / 30).toFixed(1).replace(/\.0$/, '')} months)
                </div>
              </div>

              <div
                className={`rounded-xl border p-3 ${
                  metrics.tenureShiftDays > 0
                    ? 'border-amber-200 bg-amber-soft/35'
                    : 'border-border-subtle bg-surface'
                }`}
              >
                <div className="text-[11px] font-medium text-ink-muted">New Effective To</div>
                <div className="mt-1 flex items-center gap-1.5 text-sm font-bold text-ink tabular-nums">
                  <span>{formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}</span>
                  {shiftBadge && (
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        metrics.tenureShiftDays > 0
                          ? 'bg-rose-soft text-rose-accent'
                          : 'bg-jade-soft text-jade'
                      }`}
                    >
                      {shiftBadge}
                    </span>
                  )}
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted">
                  {isDone
                    ? 'Loan closed'
                    : metrics.tenureShiftDays > 0
                      ? `Extended ${metrics.tenureShiftDays} ${metrics.tenureShiftDays === 1 ? 'day' : 'days'}`
                      : metrics.tenureShiftDays < 0
                        ? `Ahead by ${Math.abs(metrics.tenureShiftDays)}d`
                        : 'On original schedule'}
                </div>
              </div>

              <div
                className={`rounded-xl border p-3 ${
                  metrics.graceExceeded
                    ? 'border-rose-200 bg-rose-soft/35'
                    : 'border-border-subtle bg-surface'
                }`}
              >
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[11px] font-medium text-ink-muted">Missed Days</span>
                  <button
                    type="button"
                    onClick={() => onAddBonusGrace(loan, 1)}
                    title="Grant 1 flexible extra grace day"
                    className="inline-flex items-center gap-0.5 rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary transition hover:border-jade hover:text-jade"
                  >
                    <Plus className="h-2.5 w-2.5" />1 grace
                  </button>
                </div>
                <div
                  className={`mt-1 text-sm font-bold tabular-nums ${
                    metrics.graceExceeded ? 'text-rose-accent' : 'text-ink'
                  }`}
                >
                  {metrics.missedDaysCount}{' '}
                  <span className="text-[11px] font-normal text-ink-muted">
                    / {metrics.totalGraceAllowed} allowed
                  </span>
                </div>
                <div className="mt-0.5 text-[11px] text-ink-muted tabular-nums">
                  {loan.allowedMissedPerMonth}/mo
                  {loan.graceBonusDays > 0 ? ` +${loan.graceBonusDays} flex` : ''}
                  {metrics.excusedDaysCount > 0 ? ` · ${metrics.excusedDaysCount} excused` : ''}
                </div>
              </div>
            </div>

            {/* Optional contact / keywords / notes strip */}
            {(loan.phone || loan.matchKeywords.length > 0 || loan.notes) && (
              <div className="mt-3 flex flex-wrap items-center gap-x-4 gap-y-1.5 rounded-xl border border-border-subtle bg-surface/80 px-3.5 py-2.5 text-xs text-ink-secondary">
                {loan.phone && (
                  <a
                    href={`tel:${loan.phone}`}
                    className="inline-flex items-center gap-1.5 font-medium text-ink hover:text-jade"
                  >
                    <Phone className="h-3.5 w-3.5 text-ink-muted" />
                    {loan.phone}
                  </a>
                )}
                {loan.matchKeywords.length > 0 && (
                  <div className="flex flex-wrap items-center gap-1">
                    <span className="text-[11px] text-ink-muted">SMS keys:</span>
                    {loan.matchKeywords.slice(0, 4).map((kw) => (
                      <span
                        key={kw}
                        className="rounded-md bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary"
                      >
                        {kw}
                      </span>
                    ))}
                    {loan.matchKeywords.length > 4 && (
                      <span className="text-[10px] text-ink-muted">
                        +{loan.matchKeywords.length - 4}
                      </span>
                    )}
                  </div>
                )}
                {loan.notes && (
                  <p className="w-full text-[11px] text-ink-muted italic">{loan.notes}</p>
                )}
              </div>
            )}

            {/* 3. Day-wise Ledger (Last 3 days by default, latest on top!) */}
            <div className="mt-4 overflow-hidden rounded-xl border border-border-subtle bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3.5 py-2.5">
                <div className="flex items-center gap-2">
                  <h4 className="text-xs font-bold uppercase tracking-wide text-ink">
                    Day-wise Ledger
                  </h4>
                  <span className="rounded-full bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-secondary">
                    {showAllDays
                      ? `All ${filteredLedger.length} days`
                      : `Last ${Math.min(3, metrics.ledger.length)} days`}
                  </span>
                </div>

                {showAllDays && (
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['missed', `Missed (${metrics.missedDaysCount})`],
                        ['paid', 'Paid'],
                        ['excused', `Excused (${metrics.excusedDaysCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setLedgerFilter(key)}
                        className={`rounded-lg px-2 py-1 text-[11px] font-semibold transition ${
                          ledgerFilter === key
                            ? 'bg-ink text-white'
                            : 'bg-surface-muted text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                )}
              </div>

              {visibleRows.length === 0 ? (
                <div className="px-4 py-6 text-center text-xs text-ink-muted">
                  {metrics.ledger.length === 0
                    ? `First installment scheduled for ${formatDisplayDate(loan.startDate)}.`
                    : 'No days match this filter.'}
                </div>
              ) : (
                <div className={showAllDays ? 'max-h-[420px] overflow-y-auto soft-scroll' : ''}>
                  <ul className="divide-y divide-border-subtle">
                    {visibleRows.map((row) => (
                      <li
                        key={row.date}
                        className={`flex flex-col gap-2 px-3.5 py-3 transition hover:bg-canvas/60 sm:flex-row sm:items-center sm:justify-between ${
                          row.status === 'missed'
                            ? 'bg-rose-soft/18'
                            : row.isToday && row.status === 'pending'
                              ? 'bg-amber-soft/18'
                              : ''
                        }`}
                      >
                        <div className="flex min-w-0 items-center gap-3">
                          <div className="w-[88px] shrink-0">
                            <div className="text-xs font-bold text-ink tabular-nums">
                              {formatDisplayDate(row.date, { omitYear: true })}
                            </div>
                            <div className="text-[11px] text-ink-muted">
                              {row.isToday
                                ? 'Today'
                                : row.isYesterday
                                  ? 'Yesterday'
                                  : row.daysAgo > 0
                                    ? `${row.daysAgo}d ago · ${formatWeekday(row.date)}`
                                    : formatWeekday(row.date)}
                            </div>
                          </div>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <DayStatusBadge status={row.status} />
                              {row.entries.some((e) => e.source === 'sms') && (
                                <span className="inline-flex items-center gap-1 rounded bg-surface-muted px-1.5 py-0.5 font-mono text-[10px] text-ink-secondary">
                                  <MessageSquareText className="h-2.5 w-2.5" />
                                  SMS
                                  {row.entries.find((e) => e.ref)?.ref
                                    ? ` · ${row.entries.find((e) => e.ref)?.ref.slice(-6)}`
                                    : ''}
                                </span>
                              )}
                              {row.entries.some((e) => e.note) && (
                                <span className="truncate text-[11px] text-ink-muted">
                                  {row.entries.find((e) => e.note)?.note}
                                </span>
                              )}
                            </div>

                            {row.paidAmount > 0 && (
                              <div className="mt-1 text-[11px] text-ink-muted tabular-nums">
                                P: {formatCurrency(row.principalComponent, currencySymbol)} · I:{' '}
                                {formatCurrency(row.interestComponent, currencySymbol)}
                                {row.status === 'partial' && (
                                  <span className="ml-1.5 font-semibold text-amber-accent">
                                    (Short {formatCurrency(row.shortfall, currencySymbol)})
                                  </span>
                                )}
                              </div>
                            )}
                          </div>
                        </div>

                        {/* Right: amount + inline actions */}
                        <div className="flex items-center justify-between gap-2 sm:justify-end">
                          <div className="text-right tabular-nums">
                            {row.paidAmount > 0 ? (
                              <span className="text-sm font-bold text-ink">
                                {formatCurrency(row.paidAmount, currencySymbol)}
                              </span>
                            ) : row.status === 'missed' ? (
                              <span className="text-sm font-semibold text-rose-accent">
                                {formatCurrency(0, currencySymbol)}
                              </span>
                            ) : row.status === 'prestart' ? (
                              <span className="text-xs text-ink-muted">—</span>
                            ) : (
                              <span className="text-xs font-medium text-ink-muted">
                                {formatCurrency(row.expectedAmount, currencySymbol)} due
                              </span>
                            )}
                          </div>

                          <div className="flex items-center gap-1">
                            {(row.status === 'missed' ||
                              row.status === 'pending' ||
                              row.status === 'partial' ||
                              row.status === 'prestart') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => onQuickMarkPaid(loan, row.date)}
                                  className="rounded-lg bg-jade-soft px-2.5 py-1 text-[11px] font-semibold text-jade transition hover:bg-jade hover:text-white"
                                >
                                  Paid
                                </button>
                                <button
                                  type="button"
                                  onClick={() => onOpenPaymentModal(loan, row.date, 'paid')}
                                  className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink"
                                  title="Record custom/partial amount or excuse day"
                                >
                                  <MoreHorizontal className="h-3.5 w-3.5" />
                                </button>
                              </>
                            )}

                            {(row.status === 'paid' ||
                              row.status === 'overpaid' ||
                              row.status === 'excused') && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    onOpenPaymentModal(
                                      loan,
                                      row.date,
                                      row.status === 'excused' ? 'excused' : 'paid',
                                    )
                                  }
                                  className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink"
                                  title="Edit or add payment on this day"
                                >
                                  <Edit3 className="h-3 w-3" />
                                </button>
                                {row.entries.length === 1 && (
                                  <button
                                    type="button"
                                    onClick={() => onDeletePaymentEntry(loan, row.entries[0].id)}
                                    className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-ink-muted transition hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                                    title="Remove entry"
                                  >
                                    <Trash2 className="h-3 w-3" />
                                  </button>
                                )}
                              </>
                            )}
                          </div>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {/* Expand / Collapse all days button */}
              {(hiddenDaysCount > 0 || showAllDays) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAllDays((prev) => !prev);
                    setLedgerFilter('all');
                  }}
                  className="flex w-full items-center justify-center gap-1.5 border-t border-border-subtle bg-surface-muted/45 py-2.5 text-xs font-semibold text-jade transition hover:bg-jade-soft/50"
                >
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform duration-200 ${
                      showAllDays ? 'rotate-180' : ''
                    }`}
                  />
                  {showAllDays
                    ? 'Show last 3 days only'
                    : `Show all ${metrics.ledger.length} days (${hiddenDaysCount} older)`}
                </button>
              )}
            </div>

            {/* 4. Card Footer Actions */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onOpenPaymentModal(loan, todayDateISO, 'paid')}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-jade-hover"
                >
                  <Plus className="h-3.5 w-3.5" /> Record Payment
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSmsForLoan(loan)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                >
                  <MessageSquareText className="h-3.5 w-3.5 text-jade" />
                  {loan.matchKeywords.length === 0 ? 'Add 1st SMS' : 'Paste SMS'}
                </button>
                <button
                  type="button"
                  onClick={() => onEditLoan(loan)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-ink-secondary transition hover:border-border-strong hover:text-ink"
                >
                  <Edit3 className="h-3.5 w-3.5" /> Edit Loan
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {loan.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => onToggleLoanStatus(loan, 'completed')}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-jade hover:text-jade"
                  >
                    <CheckCircle2 className="h-3.5 w-3.5" /> Close
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleLoanStatus(loan, 'active')}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-jade hover:text-jade"
                  >
                    <RotateCcw className="h-3.5 w-3.5" /> Reopen
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onToggleLoanStatus(loan, isArchived ? 'active' : 'archived')}
                  className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-secondary transition hover:border-border-strong hover:text-ink"
                >
                  <Archive className="h-3.5 w-3.5" /> {isArchived ? 'Restore' : 'Archive'}
                </button>

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="inline-flex items-center gap-1 rounded-xl border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink-muted transition hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Delete
                  </button>
                ) : (
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onDeleteLoan(loan)}
                      className="rounded-xl bg-rose-accent px-2.5 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
                    >
                      Confirm Delete
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-xl border border-border-subtle bg-surface px-2 py-1.5 text-xs font-medium text-ink-secondary"
                    >
                      Cancel
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </article>
  );
}

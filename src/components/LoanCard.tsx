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
  MoreHorizontal,
  Phone,
  Plus,
  RotateCcw,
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
  onOpenPaymentModal: (loan: Loan, dateISO: string) => void;
  onDeletePaymentEntry: (loan: Loan, paymentId: string) => void;
  onUndoCashConversion?: (loan: Loan, paymentId: string) => void;
  onEditLoan: (loan: Loan) => void;
  onAddBonusGrace: (loan: Loan, delta: number) => void;
  onToggleLoanStatus: (loan: Loan, nextStatus: Loan['status']) => void;
  onOpenCloseModal: (loan: Loan) => void;
  onDeleteLoan: (loan: Loan) => void;
}

type LedgerFilter = 'all' | 'missed' | 'paid';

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
        <span className="inline-flex items-center gap-0.5 rounded-full bg-jade-soft px-1.5 py-0.5 text-[10px] font-semibold text-jade">
          <Check className="h-2.5 w-2.5" /> Paid
        </span>
      );
    case 'overpaid':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-indigo-soft px-1.5 py-0.5 text-[10px] font-semibold text-indigo-accent">
          <Check className="h-2.5 w-2.5" /> Extra
        </span>
      );
    case 'partial':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
          <Clock className="h-2.5 w-2.5" /> Partial
        </span>
      );
    case 'missed':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-soft px-1.5 py-0.5 text-[10px] font-semibold text-rose-accent">
          <AlertCircle className="h-2.5 w-2.5" /> Missed
        </span>
      );
    case 'waived':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
          Waived off
        </span>
      );
    case 'pending':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-soft/75 px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
          <Clock className="h-2.5 w-2.5" /> Due
        </span>
      );
    case 'prestart':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-medium text-ink-muted">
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
  onUndoCashConversion,
  onEditLoan,
  onAddBonusGrace,
  onToggleLoanStatus,
  onOpenCloseModal,
  onDeleteLoan,
}: LoanCardProps) {
  const { loan, metrics } = item;
  // Default to last 3 entries; each "Show more" click adds 5 more entries
  const [visibleCount, setVisibleCount] = useState(3);
  const [ledgerFilter, setLedgerFilter] = useState<LedgerFilter>('all');
  const [expandedDayISO, setExpandedDayISO] = useState<string | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const isDone = loan.status === 'completed' || metrics.isCompletedByPayment;
  const isArchived = loan.status === 'archived';

  const isExpandedBeyond3 = visibleCount > 3;

  const filteredLedger =
    isExpandedBeyond3 && ledgerFilter !== 'all'
      ? metrics.ledger.filter((row) => {
          if (ledgerFilter === 'missed') return row.status === 'missed';
          if (ledgerFilter === 'paid') {
            return row.status === 'paid' || row.status === 'overpaid' || row.status === 'partial';
          }
          return true;
        })
      : metrics.ledger;

  const visibleRows: DayLedgerEntry[] = filteredLedger.slice(0, visibleCount);
  const remainingCount = Math.max(0, filteredLedger.length - visibleRows.length);
  const nextBatch = Math.min(5, remainingCount);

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

  const todayDateISO =
    metrics.ledger.find((r) => r.isToday)?.date ?? new Date().toISOString().slice(0, 10);

  return (
    <article
      className={`overflow-hidden rounded-2xl border bg-surface transition-all duration-200 ${
        expanded
          ? 'border-border-strong shadow-[0_8px_24px_-12px_rgba(20,32,27,0.16)]'
          : 'border-border-subtle shadow-[0_1px_3px_rgba(20,32,27,0.04)] hover:border-border-strong'
      } ${isArchived ? 'opacity-70' : ''}`}
    >
      {/* Collapsed Header Row (compact, slim layout) */}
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
        className="flex flex-col gap-1.5 px-3 py-2 sm:px-3.5 sm:py-2.5 md:flex-row md:items-center md:justify-between md:gap-4"
      >
        {/* Top Row on mobile / Left on desktop: Avatar + Name + Dates (+ Action/Chevron on mobile) */}
        <div className="flex min-w-0 items-center justify-between gap-2 md:w-[39%]">
          <div className="flex min-w-0 flex-1 items-center gap-2.5">
            <div
              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-[11px] font-bold ${getAvatarClass(
                loan.borrowerName,
              )}`}
            >
              {getInitials(loan.borrowerName)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1">
                <h3 className="truncate text-[13px] font-bold leading-tight text-ink">
                  {loan.borrowerName}
                </h3>
                {isArchived ? (
                  <span className="rounded-full bg-surface-muted px-1.5 py-px text-[8px] font-semibold uppercase text-ink-muted">
                    Archived
                  </span>
                ) : isDone ? (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-jade-soft px-1.5 py-px text-[8px] font-semibold uppercase text-jade">
                    <CheckCircle2 className="h-2.5 w-2.5" /> Done
                  </span>
                ) : metrics.graceExceeded ? (
                  <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-soft px-1.5 py-px text-[8px] font-semibold uppercase text-rose-accent">
                    <AlertCircle className="h-2.5 w-2.5" /> Over Grace
                  </span>
                ) : null}
              </div>
              <div className="mt-0.5 flex flex-wrap items-center gap-x-1.5 gap-y-0 text-[10px] text-ink-muted tabular-nums">
                <span className="inline-flex items-center gap-0.5 font-medium text-ink-secondary">
                  <Calendar className="h-2.5 w-2.5 text-ink-muted" />
                  {formatDisplayDate(loan.startDate, { omitYear: true })} →{' '}
                  {formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}
                </span>
                {shiftBadge && (
                  <span
                    className={`rounded px-1 py-px text-[8px] font-bold ${
                      metrics.tenureShiftDays > 0
                        ? 'bg-rose-soft text-rose-accent'
                        : 'bg-jade-soft text-jade'
                    }`}
                  >
                    {shiftBadge}
                  </span>
                )}
                {loan.businessName && (
                  <span className="hidden truncate sm:inline">· {loan.businessName}</span>
                )}
              </div>
            </div>
          </div>

          {/* Mobile inline Quick Action + Chevron */}
          <div className="flex shrink-0 items-center gap-1.5 md:hidden">
            {isDone ? (
              <span className="inline-flex items-center gap-0.5 rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade">
                <Check className="h-2.5 w-2.5" /> Settled
              </span>
            ) : metrics.todayStatus === 'paid' || metrics.todayStatus === 'overpaid' ? (
              <span className="inline-flex items-center gap-0.5 rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade tabular-nums">
                <Check className="h-2.5 w-2.5" />{' '}
                {formatCurrency(metrics.todayPaidAmount, currencySymbol)}
              </span>
            ) : canQuickPayToday ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickMarkPaid(loan, todayDateISO);
                }}
                className="inline-flex items-center gap-0.5 rounded-lg bg-jade px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-jade-hover active:scale-[0.98] tabular-nums"
              >
                <Check className="h-2.5 w-2.5" />
                {metrics.todayStatus === 'partial'
                  ? `Pay ${formatCurrency(loan.dailyInstallment - metrics.todayPaidAmount, currencySymbol)}`
                  : `Mark ${formatCurrency(loan.dailyInstallment, currencySymbol)}`}
              </button>
            ) : null}

            <span
              className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface-muted/70 text-ink-secondary transition-transform duration-200 ${
                expanded ? 'rotate-180 border-border-strong text-ink' : ''
              }`}
              aria-hidden="true"
            >
              <ChevronDown className="h-3 w-3" />
            </span>
          </div>
        </div>

        {/* Bottom Row on mobile / Middle on desktop: Compact Progress Bar + Plan */}
        <div className="flex-1 md:max-w-[320px]">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 gap-y-0.5 text-[10px] tabular-nums">
            <span className="min-w-0 font-semibold text-ink">
              {formatInstallmentCount(metrics.installmentsPaid)}/{loan.tenureDays}{' '}
              <span className="font-normal text-ink-muted">
                · {formatCurrency(loan.dailyInstallment, currencySymbol)}/d
              </span>
              <span className="font-normal text-ink-muted">
                {' '}
                · P {formatCurrency(loan.principal, currencySymbol)} ·{' '}
                {formatPercent(metrics.monthlyInterestRate)}/mo
              </span>
            </span>
            <span className="shrink-0 font-semibold text-ink">
              {formatCurrency(metrics.totalReceived, currencySymbol)}
              <span className="font-normal text-ink-muted">
                /{formatCurrency(loan.totalRepayable, currencySymbol)}
              </span>
            </span>
          </div>
          <div className="mt-1 flex h-1.5 w-full overflow-hidden rounded-full bg-surface-muted">
            <div
              className="h-full bg-indigo-accent transition-all duration-500"
              style={{ width: `${Math.min(100, principalReceivedPct)}%` }}
            />
            <div
              className="h-full bg-jade-mid transition-all duration-500"
              style={{
                width: `${Math.min(100 - principalReceivedPct, interestReceivedPct)}%`,
              }}
            />
          </div>
        </div>

        {/* Desktop Right: Quick Action + Chevron */}
        <div className="hidden items-center justify-end gap-2 md:flex">
          <div className="flex items-center gap-2">
            {isDone ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade">
                <Check className="h-3 w-3" /> Settled
              </span>
            ) : metrics.todayStatus === 'paid' || metrics.todayStatus === 'overpaid' ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade tabular-nums">
                <Check className="h-3 w-3" />{' '}
                {formatCurrency(metrics.todayPaidAmount, currencySymbol)}
              </span>
            ) : canQuickPayToday ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickMarkPaid(loan, todayDateISO);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-jade px-2 py-1 text-[10px] font-semibold text-white transition hover:bg-jade-hover active:scale-[0.98] tabular-nums"
              >
                <Check className="h-3 w-3" />
                {metrics.todayStatus === 'partial'
                  ? `Pay ${formatCurrency(loan.dailyInstallment - metrics.todayPaidAmount, currencySymbol)}`
                  : `Mark ${formatCurrency(loan.dailyInstallment, currencySymbol)}`}
              </button>
            ) : null}
          </div>

          <span
            className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-md border border-border-subtle bg-surface-muted/70 text-ink-secondary transition-transform duration-200 ${
              expanded ? 'rotate-180 border-border-strong text-ink' : ''
            }`}
            aria-hidden="true"
          >
            <ChevronDown className="h-3 w-3" />
          </span>
        </div>
      </div>

      {/* Smooth Downward Expanding Body */}
      <div className="accordion-content" data-open={expanded}>
        <div className="accordion-inner">
          <div className="space-y-2.5 border-t border-border-subtle bg-canvas/50 px-3.5 pb-3.5 pt-3 sm:px-4">
            {/* Two Vertical Blocks: Left = Loan Details, Right = Current Status */}
            <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
              <div className="grid grid-cols-2 divide-x divide-border-subtle text-[11px] tabular-nums">
                {/* Block 1: Loan Details */}
                <div className="space-y-1.5 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Loan Details
                  </div>

                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-ink-secondary">Total</span>
                    <span className="font-bold text-ink">
                      {formatCurrency(loan.totalRepayable, currencySymbol)}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-ink-secondary">Principal</span>
                    <span className="font-semibold text-ink">
                      {formatCurrency(loan.principal, currencySymbol)}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-ink-secondary">Interest</span>
                    <span className="font-semibold text-jade">
                      {formatCurrency(metrics.interest, currencySymbol)}
                    </span>
                  </div>

                  <div className="flex items-baseline justify-between gap-1">
                    <span className="text-ink-secondary">Rate</span>
                    <span className="font-semibold text-ink text-right">
                      {formatPercent(metrics.monthlyInterestRate)}/mo
                      <span className="font-normal text-ink-muted">
                        {' '}
                        ({formatPercent(metrics.flatInterestRate)} total)
                      </span>
                    </span>
                  </div>

                  <div className="border-t border-border-subtle/70 pt-1">
                    <div className="text-[9px] font-semibold uppercase text-ink-muted">
                      Tenure (From → To{metrics.tenureShiftDays !== 0 ? ' / Eff' : ''})
                    </div>
                    <div className="mt-0.5 font-bold text-ink leading-tight">
                      {formatDisplayDate(loan.startDate, { omitYear: true })}
                      <span className="font-normal text-ink-muted">→</span>
                      {formatDisplayDate(metrics.originalEndDate, { omitYear: true })}
                      {metrics.tenureShiftDays !== 0 && (
                        <>
                          <span className="font-normal text-ink-muted">/</span>
                          <span
                            className={
                              metrics.tenureShiftDays > 0 ? 'text-rose-accent' : 'text-jade'
                            }
                          >
                            {formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}
                          </span>
                        </>
                      )}
                    </div>
                  </div>
                </div>

                {/* Block 2: Current Status */}
                <div className="space-y-2 px-3 py-2.5">
                  <div className="text-[10px] font-bold uppercase tracking-wide text-ink-muted">
                    Current Status
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-ink-secondary">Received</span>
                      <span className="font-bold text-ink">
                        {formatCurrency(metrics.totalReceived, currencySymbol)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-1 text-[10px] text-ink-muted">
                      <span>{formatInstallmentCount(metrics.installmentsPaid)} paid</span>
                      <span>
                        P {formatCurrency(metrics.principalReceived, currencySymbol)} · I{' '}
                        <span className="text-jade font-semibold">
                          {formatCurrency(metrics.interestReceived, currencySymbol)}
                        </span>
                      </span>
                    </div>
                  </div>

                  <div>
                    <div className="flex items-baseline justify-between gap-1">
                      <span className="text-ink-secondary">Remaining</span>
                      <span className="font-bold text-ink">
                        {formatCurrency(metrics.totalRemaining, currencySymbol)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-1 text-[10px] text-ink-muted">
                      <span>{formatInstallmentCount(metrics.installmentsLeft)} left</span>
                      <span>
                        P {formatCurrency(metrics.principalRemaining, currencySymbol)} · I{' '}
                        {formatCurrency(metrics.interestRemaining, currencySymbol)}
                      </span>
                    </div>
                    {metrics.totalWaived > 0 && (
                      <div className="mt-0.5 text-[10px] font-semibold text-amber-accent">
                        Waived {formatCurrency(metrics.totalWaived, currencySymbol)} (P{' '}
                        {formatCurrency(metrics.principalWaived, currencySymbol)} · I{' '}
                        {formatCurrency(metrics.interestWaived, currencySymbol)})
                      </div>
                    )}
                  </div>

                  <div className="border-t border-border-subtle/70 pt-1.5">
                    <div className="flex items-center justify-between gap-1">
                      <div>
                        <div className="text-[9px] font-semibold uppercase text-ink-muted">
                          Missed Days
                        </div>
                        <div
                          className={`mt-0.5 font-bold ${
                            metrics.graceExceeded ? 'text-rose-accent' : 'text-ink'
                          }`}
                        >
                          {metrics.missedDaysCount}
                          <span className="font-normal text-ink-muted">
                            /{metrics.totalGraceAllowed}
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => onAddBonusGrace(loan, 1)}
                        title="Grant +1 flexible grace day"
                        className="rounded-md border border-border-subtle bg-canvas px-1.5 py-0.5 text-[9px] font-semibold text-ink-secondary hover:border-jade hover:text-jade"
                      >
                        +1 grace
                      </button>
                    </div>
                  </div>
                </div>
              </div>

              {/* Optional phone / learned SMS keys / notes on one compact line */}
              {(loan.phone || loan.matchKeywords.length > 0 || loan.notes) && (
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-border-subtle bg-canvas/35 px-3 py-1.5 text-[10px] text-ink-muted">
                  {loan.phone && (
                    <a
                      href={`tel:${loan.phone}`}
                      className="inline-flex items-center gap-1 font-medium text-ink-secondary hover:text-jade"
                    >
                      <Phone className="h-3 w-3" /> {loan.phone}
                    </a>
                  )}
                  {loan.matchKeywords.length > 0 && (
                    <span className="inline-flex flex-wrap items-center gap-1">
                      Keys:
                      {loan.matchKeywords.slice(0, 3).map((kw) => (
                        <code
                          key={kw}
                          className="rounded bg-surface-muted px-1 py-px text-[9px] text-ink-secondary"
                        >
                          {kw}
                        </code>
                      ))}
                      {loan.matchKeywords.length > 3 && `+${loan.matchKeywords.length - 3}`}
                    </span>
                  )}
                  {loan.notes && <span className="italic">{loan.notes}</span>}
                </div>
              )}
            </div>

            {/* Day-Wise Ledger (Last 3 by default; centered Show more adds +5 each click) */}
            <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-[11px] font-bold uppercase tracking-wide text-ink">
                    Day-wise Ledger
                  </h4>
                  <span className="rounded-full bg-surface-muted px-1.5 py-px text-[10px] font-semibold text-ink-secondary tabular-nums">
                    {visibleRows.length}/{filteredLedger.length}
                  </span>
                </div>

                {isExpandedBeyond3 && (
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['missed', `Missed (${metrics.missedDaysCount})`],
                        ['paid', 'Paid'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => {
                          setLedgerFilter(key);
                          setVisibleCount((prev) => Math.max(8, prev));
                        }}
                        className={`rounded-md px-2 py-0.5 text-[10px] font-semibold transition ${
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

              <ul className="divide-y divide-border-subtle">
                {visibleRows.map((row) => {
                  const isRowExpanded = expandedDayISO === row.date;
                  const hasSms = row.entries.some(
                    (e) => e.status === 'paid' && e.source === 'sms',
                  );
                  const hasCash = row.entries.some(
                    (e) => e.status === 'paid' && e.source === 'manual',
                  );
                  const displayAmount =
                    row.directPaidAmount > 0 ? row.directPaidAmount : row.paidAmount;
                  const ownCoveredAmount = Math.min(
                    row.directPaidAmount,
                    row.expectedAmount,
                  );

                  return (
                    <li
                      key={row.date}
                      className={
                        row.status === 'missed'
                          ? 'bg-rose-soft/18'
                          : row.isToday && row.status === 'pending'
                            ? 'bg-amber-soft/18'
                            : ''
                      }
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isRowExpanded}
                        onClick={() =>
                          setExpandedDayISO((prev) =>
                            prev === row.date ? null : row.date,
                          )
                        }
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            setExpandedDayISO((prev) =>
                              prev === row.date ? null : row.date,
                            );
                          }
                        }}
                        className="flex cursor-pointer items-center justify-between gap-2 px-3 py-2 transition hover:bg-surface-muted/40"
                      >
                        <div className="flex min-w-0 items-center gap-2.5">
                          <div className="w-[70px] shrink-0">
                            <div className="text-[11px] font-bold text-ink tabular-nums">
                              {formatDisplayDate(row.date, { omitYear: true })}
                            </div>
                            <div className="text-[10px] text-ink-muted">
                              {row.isToday
                                ? 'Today'
                                : row.isYesterday
                                  ? 'Yesterday'
                                  : formatWeekday(row.date)}
                            </div>
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-1">
                              <DayStatusBadge status={row.status} />
                              {row.isLate && (
                                <span className="rounded-full bg-amber-soft px-1.5 py-0.5 text-[10px] font-semibold text-amber-accent">
                                  Late
                                </span>
                              )}
                              {row.isCatchup && (
                                <span className="rounded-full bg-indigo-soft px-1.5 py-0.5 text-[10px] font-semibold text-indigo-accent">
                                  Catch-up
                                </span>
                              )}
                              {hasSms && (
                                <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                                  UPI
                                </span>
                              )}
                              {hasCash && (
                                <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                                  CASH
                                </span>
                              )}
                              {row.entries.some(
                                (e) => e.status === 'paid' && e.source === 'manual' && e.convertedTag === 'C',
                              ) && (
                                <span
                                  className="rounded bg-indigo-soft px-1 py-px text-[9px] font-bold text-indigo-accent"
                                  title="Converted to UPI"
                                >
                                  C
                                </span>
                              )}
                              {row.entries.some(
                                (e) => e.status === 'paid' && e.source === 'manual' && e.convertedTag === 'L',
                              ) && (
                                <span
                                  className="rounded bg-amber-soft px-1 py-px text-[9px] font-bold text-amber-accent"
                                  title="Converted to Loaned"
                                >
                                  L
                                </span>
                              )}
                              {!row.isCatchup && row.paidAmount > 0 && (
                                <span className="text-[10px] text-ink-muted tabular-nums">
                                  P {formatCurrency(row.principalComponent, currencySymbol)} · I{' '}
                                  {formatCurrency(row.interestComponent, currencySymbol)}
                                </span>
                              )}
                            </div>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <span
                            className={`text-xs font-bold tabular-nums ${
                              row.status === 'missed'
                                ? 'text-rose-accent'
                                : row.status === 'waived'
                                  ? 'text-amber-accent'
                                  : displayAmount > 0
                                    ? 'text-ink'
                                    : 'text-ink-muted font-medium'
                            }`}
                          >
                            {displayAmount > 0
                              ? formatCurrency(displayAmount, currencySymbol)
                              : row.status === 'waived'
                                ? formatCurrency(
                                    row.entries
                                      .filter((e) => e.status === 'waived')
                                      .reduce((s, e) => s + e.amount, 0),
                                    currencySymbol,
                                  )
                                : row.status === 'missed'
                                  ? formatCurrency(0, currencySymbol)
                                  : row.status === 'prestart'
                                    ? '—'
                                    : formatCurrency(row.expectedAmount, currencySymbol)}
                          </span>

                          {(row.status === 'missed' ||
                            row.status === 'pending' ||
                            row.status === 'partial' ||
                            row.status === 'prestart') && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onQuickMarkPaid(loan, row.date);
                                }}
                                className="rounded-md bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade hover:bg-jade hover:text-white"
                              >
                                Paid
                              </button>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPaymentModal(loan, row.date);
                                }}
                                className="rounded-md border border-border-subtle px-1 py-0.5 text-ink-secondary hover:text-ink"
                                title="Record custom amount"
                              >
                                <MoreHorizontal className="h-3 w-3" />
                              </button>
                            </>
                          )}

                          {(row.status === 'paid' ||
                            row.status === 'overpaid' ||
                            row.status === 'waived') && (
                            <>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPaymentModal(loan, row.date);
                                }}
                                className="rounded-md border border-border-subtle p-1 text-ink-secondary hover:text-ink"
                                title="Edit entry"
                              >
                                <Edit3 className="h-2.5 w-2.5" />
                              </button>
                              {row.entries.length === 1 && (
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    onDeletePaymentEntry(loan, row.entries[0].id);
                                  }}
                                  className="rounded-md border border-border-subtle p-1 text-ink-muted hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                                  title="Delete entry"
                                >
                                  <Trash2 className="h-2.5 w-2.5" />
                                </button>
                              )}
                            </>
                          )}
                        </div>
                      </div>

                      {isRowExpanded && (
                        <div className="space-y-1.5 border-t border-border-subtle/70 bg-canvas/60 px-3 py-2 text-[11px] text-ink-secondary tabular-nums">
                          {row.isLate && row.settledBy && row.settledBy.length > 0 && (
                            <div>
                              <span className="font-semibold text-amber-accent">Late</span> ·{' '}
                              Received on{' '}
                              {row.settledBy.map((s, idx) => (
                                <span key={`${s.date}-${idx}`}>
                                  {idx > 0 ? ', ' : ''}
                                  <span className="font-semibold text-ink">
                                    {formatDisplayDate(s.date, { omitYear: true })}
                                  </span>{' '}
                                  ({formatCurrency(s.amount, currencySymbol)} ·{' '}
                                  {s.source === 'manual'
                                    ? 'CASH'
                                    : s.source === 'sms'
                                      ? 'UPI'
                                      : s.source.toUpperCase()})
                                </span>
                              ))}
                            </div>
                          )}

                          {row.isCatchup && row.coveredDays && row.coveredDays.length > 0 && (
                            <div>
                              <span className="font-semibold text-ink">
                                {formatCurrency(row.directPaidAmount, currencySymbol)}
                              </span>{' '}
                              received · covers{' '}
                              {row.coveredDays.map((c, idx) => (
                                <span key={c.date}>
                                  {idx > 0 ? ' + ' : ''}
                                  <span className="font-semibold text-ink">
                                    {formatDisplayDate(c.date, { omitYear: true })}
                                  </span>{' '}
                                  ({formatCurrency(c.amount, currencySymbol)}, Late)
                                </span>
                              ))}
                              {ownCoveredAmount > 0 && (
                                <>
                                  {' + '}
                                  <span className="font-semibold text-ink">
                                    {formatDisplayDate(row.date, { omitYear: true })}
                                  </span>{' '}
                                  ({formatCurrency(ownCoveredAmount, currencySymbol)})
                                </>
                              )}
                              {(row.extraAmount ?? 0) > 0.01 && (
                                <>
                                  {' + '}
                                  <span className="font-semibold text-indigo-accent">
                                    Extra {formatCurrency(row.extraAmount ?? 0, currencySymbol)}
                                  </span>
                                </>
                              )}
                            </div>
                          )}

                          {!row.isCatchup && (row.extraAmount ?? 0) > 0.01 && (
                            <div>
                              <span className="font-semibold text-ink">
                                {formatCurrency(row.directPaidAmount, currencySymbol)}
                              </span>{' '}
                              received · {formatCurrency(row.expectedAmount, currencySymbol)} due
                              {' + '}
                              <span className="font-semibold text-indigo-accent">
                                Extra {formatCurrency(row.extraAmount ?? 0, currencySymbol)}
                              </span>
                            </div>
                          )}

                          {row.entries.length > 0 && (
                            <ul className="space-y-1">
                              {row.entries.map((entry) => {
                                const srcLabel =
                                  entry.source === 'manual'
                                    ? 'CASH'
                                    : entry.source === 'sms'
                                      ? 'UPI'
                                      : entry.source.toUpperCase();
                                const isPaid = entry.status === 'paid';
                                const isWaived = entry.status === 'waived';
                                return (
                                  <li
                                    key={entry.id}
                                    className="flex items-center justify-between gap-2 rounded-lg bg-surface px-2 py-1 text-[10px]"
                                  >
                                    <div className="min-w-0">
                                      <div className="flex flex-wrap items-center gap-1">
                                        <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                                          {srcLabel}
                                        </span>
                                        {entry.convertedTag && (
                                          <span
                                            className={`rounded px-1 py-px text-[9px] font-bold ${
                                              entry.convertedTag === 'C'
                                                ? 'bg-indigo-soft text-indigo-accent'
                                                : 'bg-amber-soft text-amber-accent'
                                            }`}
                                            title={
                                              entry.convertedTag === 'C'
                                                ? 'Converted to UPI'
                                                : 'Converted to Loaned'
                                            }
                                          >
                                            {entry.convertedTag}
                                          </span>
                                        )}
                                        <span className="font-semibold text-ink">
                                          {isWaived
                                            ? `Waived ${formatCurrency(entry.amount, currencySymbol)}`
                                            : isPaid
                                              ? formatCurrency(entry.amount, currencySymbol)
                                              : 'Legacy entry'}
                                        </span>
                                        {entry.note && (
                                          <span className="text-ink-muted">{entry.note}</span>
                                        )}
                                      </div>
                                      {entry.convertedTag && (
                                        <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[9px] text-ink-muted">
                                          <span>
                                            {entry.convertedTag === 'C'
                                              ? 'Converted to UPI'
                                              : 'Converted to Loaned'}
                                            {entry.convertedInfo ? ` · ${entry.convertedInfo}` : ''}
                                          </span>
                                          {onUndoCashConversion && (
                                            <button
                                              type="button"
                                              onClick={(e) => {
                                                e.stopPropagation();
                                                onUndoCashConversion(loan, entry.id);
                                              }}
                                              className="font-semibold text-jade hover:underline"
                                            >
                                              Undo
                                            </button>
                                          )}
                                        </div>
                                      )}
                                    </div>
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        onDeletePaymentEntry(loan, entry.id);
                                      }}
                                      className="rounded p-0.5 text-ink-muted hover:bg-rose-soft hover:text-rose-accent"
                                      title="Delete entry"
                                    >
                                      <Trash2 className="h-3 w-3" />
                                    </button>
                                  </li>
                                );
                              })}
                            </ul>
                          )}

                          {row.shortfall > 0 && row.status !== 'prestart' && (
                            <div className="flex items-center justify-between gap-2">
                              <span>
                                Shortfall{' '}
                                <span className="font-semibold text-rose-accent">
                                  {formatCurrency(row.shortfall, currencySymbol)}
                                </span>
                              </span>
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  onOpenPaymentModal(loan, row.date);
                                }}
                                className="text-[10px] font-semibold text-jade hover:underline"
                              >
                                Record payment
                              </button>
                            </div>
                          )}

                          {!row.isLate &&
                            !row.isCatchup &&
                            (row.extraAmount ?? 0) <= 0.01 &&
                            row.entries.length === 0 &&
                            row.shortfall <= 0 && (
                              <div className="text-[10px] text-ink-muted">No entries for this day.</div>
                            )}
                        </div>
                      )}
                    </li>
                  );
                })}
              </ul>

              {/* Compact centered Show more (+5 per click) / Show less bar */}
              <div className="flex items-center justify-center gap-2 border-t border-border-subtle bg-surface-muted/40 px-3 py-1">
                {remainingCount > 0 ? (
                  <button
                    type="button"
                    onClick={() => setVisibleCount((prev) => prev + 5)}
                    className="inline-flex items-center gap-1 py-0.5 text-[10px] font-semibold text-jade transition hover:underline"
                  >
                    <ChevronDown className="h-3 w-3" />
                    Show more ({nextBatch})
                  </button>
                ) : (
                  <span className="py-0.5 text-[10px] text-ink-muted">
                    All {filteredLedger.length} {filteredLedger.length === 1 ? 'day' : 'days'} shown
                  </span>
                )}
                {isExpandedBeyond3 && (
                  <button
                    type="button"
                    onClick={() => {
                      setVisibleCount(3);
                      setLedgerFilter('all');
                    }}
                    className="py-0.5 text-[10px] font-medium text-ink-muted hover:text-ink"
                  >
                    · Less
                  </button>
                )}
              </div>
            </div>

            {/* Single-row Compact Footer Actions */}
            <div className="flex flex-nowrap items-center justify-between gap-1 overflow-x-auto soft-scroll">
              <div className="flex shrink-0 items-center gap-1">
                <button
                  type="button"
                  onClick={() => onOpenPaymentModal(loan, todayDateISO)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-jade px-2 py-1.5 text-[11px] font-semibold text-white hover:bg-jade-hover"
                >
                  <Plus className="h-3 w-3" /> Payment
                </button>
                <button
                  type="button"
                  onClick={() => onEditLoan(loan)}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-semibold text-ink-secondary hover:text-ink"
                >
                  <Edit3 className="h-3 w-3" /> Edit
                </button>
              </div>

              <div className="flex shrink-0 items-center gap-1">
                {loan.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => onOpenCloseModal(loan)}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-jade"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Close
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleLoanStatus(loan, 'active')}
                    className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-jade"
                  >
                    <RotateCcw className="h-3 w-3" /> Reopen
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onToggleLoanStatus(loan, isArchived ? 'active' : 'archived')}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-ink"
                >
                  <Archive className="h-3 w-3" /> {isArchived ? 'Restore' : 'Archive'}
                </button>

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="shrink-0 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-muted hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                ) : (
                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      onClick={() => onDeleteLoan(loan)}
                      className="rounded-lg bg-rose-accent px-2 py-1 text-[10px] font-semibold text-white"
                    >
                      Delete?
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDelete(false)}
                      className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[10px] text-ink-secondary"
                    >
                      No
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

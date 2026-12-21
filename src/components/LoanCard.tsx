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
    case 'excused':
      return (
        <span className="inline-flex items-center gap-0.5 rounded-full bg-surface-muted px-1.5 py-0.5 text-[10px] font-semibold text-ink-secondary">
          <ShieldCheck className="h-2.5 w-2.5" /> Excused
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
      {/* Collapsed Header Row */}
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
        className="flex flex-col gap-2.5 px-3.5 py-3 sm:px-4 sm:py-3.5 md:flex-row md:items-center md:justify-between md:gap-4"
      >
        {/* Left: Avatar + Name + From/To Effective Dates */}
        <div className="flex min-w-0 items-center gap-3 md:w-[38%]">
          <div
            className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xs font-bold ${getAvatarClass(
              loan.borrowerName,
            )}`}
          >
            {getInitials(loan.borrowerName)}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <h3 className="truncate text-sm font-bold text-ink">{loan.borrowerName}</h3>
              {isArchived ? (
                <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold uppercase text-ink-muted">
                  Archived
                </span>
              ) : isDone ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-semibold uppercase text-jade">
                  <CheckCircle2 className="h-2.5 w-2.5" /> Done
                </span>
              ) : metrics.graceExceeded ? (
                <span className="inline-flex items-center gap-0.5 rounded-full bg-rose-soft px-1.5 py-px text-[9px] font-semibold uppercase text-rose-accent">
                  <AlertCircle className="h-2.5 w-2.5" /> Over Grace
                </span>
              ) : null}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-ink-muted tabular-nums">
              <span className="inline-flex items-center gap-1 font-medium text-ink-secondary">
                <Calendar className="h-3 w-3 text-ink-muted" />
                {formatDisplayDate(loan.startDate, { omitYear: true })} →{' '}
                {formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}
              </span>
              {shiftBadge && (
                <span
                  className={`rounded px-1 py-px text-[9px] font-bold ${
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

        {/* Middle: Compact Progress Bar */}
        <div className="flex-1 md:max-w-[290px]">
          <div className="flex items-baseline justify-between gap-2 text-[11px] tabular-nums">
            <span className="font-semibold text-ink">
              {formatInstallmentCount(metrics.installmentsPaid)}/{loan.tenureDays}{' '}
              <span className="font-normal text-ink-muted">
                · {formatCurrency(loan.dailyInstallment, currencySymbol)}/d
              </span>
            </span>
            <span className="font-semibold text-ink">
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

        {/* Right: Quick Action + Chevron */}
        <div className="flex items-center justify-between gap-2 md:justify-end">
          <div className="flex items-center gap-2">
            {isDone ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-jade-soft px-2.5 py-1 text-[11px] font-semibold text-jade">
                <Check className="h-3 w-3" /> Settled
              </span>
            ) : metrics.todayStatus === 'paid' || metrics.todayStatus === 'overpaid' ? (
              <span className="inline-flex items-center gap-1 rounded-lg bg-jade-soft px-2.5 py-1 text-[11px] font-semibold text-jade tabular-nums">
                <Check className="h-3 w-3" /> {formatCurrency(metrics.todayPaidAmount, currencySymbol)}
              </span>
            ) : canQuickPayToday ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onQuickMarkPaid(loan, todayDateISO);
                }}
                className="inline-flex items-center gap-1 rounded-lg bg-jade px-2.5 py-1 text-[11px] font-semibold text-white transition hover:bg-jade-hover active:scale-[0.98] tabular-nums"
              >
                <Check className="h-3 w-3" />
                {metrics.todayStatus === 'partial'
                  ? `Pay ${formatCurrency(loan.dailyInstallment - metrics.todayPaidAmount, currencySymbol)}`
                  : `Mark ${formatCurrency(loan.dailyInstallment, currencySymbol)}`}
              </button>
            ) : metrics.todayStatus === 'excused' ? (
              <span className="rounded-lg bg-surface-muted px-2.5 py-1 text-[11px] font-semibold text-ink-secondary">
                Excused
              </span>
            ) : null}
          </div>

          <span
            className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface-muted/70 text-ink-secondary transition-transform duration-200 ${
              expanded ? 'rotate-180 border-border-strong text-ink' : ''
            }`}
            aria-hidden="true"
          >
            <ChevronDown className="h-3.5 w-3.5" />
          </span>
        </div>
      </div>

      {/* Smooth Downward Expanding Body — Compact, Fewer Cards */}
      <div className="accordion-content" data-open={expanded}>
        <div className="accordion-inner">
          <div className="space-y-2.5 border-t border-border-subtle bg-canvas/50 px-3.5 pb-3.5 pt-3 sm:px-4">
            {/* SINGLE Unified Summary + Terms Card */}
            <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
              {/* Top row: Received vs Yet to Receive */}
              <div className="grid grid-cols-2 divide-x divide-border-subtle">
                <div className="px-3 py-2.5 tabular-nums">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-jade">
                    <span>Received</span>
                    <span className="font-semibold text-ink-muted normal-case">
                      {formatInstallmentCount(metrics.installmentsPaid)} paid
                    </span>
                  </div>
                  <div className="mt-0.5 text-base font-extrabold text-ink">
                    {formatCurrency(metrics.totalReceived, currencySymbol)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-ink-muted">
                    P {formatCurrency(metrics.principalReceived, currencySymbol)} · I{' '}
                    <span className="text-jade font-semibold">
                      {formatCurrency(metrics.interestReceived, currencySymbol)}
                    </span>
                  </div>
                </div>

                <div className="px-3 py-2.5 tabular-nums">
                  <div className="flex items-center justify-between text-[10px] font-bold uppercase tracking-wide text-ink-secondary">
                    <span>Remaining</span>
                    <span className="font-semibold text-ink-muted normal-case">
                      {formatInstallmentCount(metrics.installmentsLeft)} left
                    </span>
                  </div>
                  <div className="mt-0.5 text-base font-extrabold text-ink">
                    {formatCurrency(metrics.totalRemaining, currencySymbol)}
                  </div>
                  <div className="mt-0.5 text-[10px] text-ink-muted">
                    P {formatCurrency(metrics.principalRemaining, currencySymbol)} · I{' '}
                    {formatCurrency(metrics.interestRemaining, currencySymbol)}
                  </div>
                </div>
              </div>

              {/* Compact Divider Terms Grid (all details in one tight card!) */}
              <div className="grid grid-cols-2 divide-x divide-y divide-border-subtle border-t border-border-subtle text-[11px] sm:grid-cols-4 tabular-nums">
                <div className="px-3 py-2">
                  <div className="text-[9px] font-semibold uppercase text-ink-muted">
                    Principal / Total
                  </div>
                  <div className="mt-0.5 font-bold text-ink">
                    {formatCurrency(loan.principal, currencySymbol)}
                    <span className="font-normal text-ink-muted">
                      {' '}
                      / {formatCurrency(loan.totalRepayable, currencySymbol)}
                    </span>
                  </div>
                </div>

                <div className="px-3 py-2">
                  <div className="text-[9px] font-semibold uppercase text-ink-muted">
                    Interest / Rate
                  </div>
                  <div className="mt-0.5 font-bold text-jade">
                    {formatCurrency(metrics.interest, currencySymbol)}{' '}
                    <span className="font-medium text-ink-muted">
                      ({formatPercent(metrics.flatInterestRate)} ·{' '}
                      {formatPercent(metrics.monthlyInterestRate)}/m)
                    </span>
                  </div>
                </div>

                <div className="px-3 py-2">
                  <div className="text-[9px] font-semibold uppercase text-ink-muted">
                    Tenure (Orig → Eff)
                  </div>
                  <div className="mt-0.5 font-bold text-ink">
                    {formatDisplayDate(metrics.originalEndDate, { omitYear: true })}
                    <span className="font-normal text-ink-muted"> → </span>
                    <span className={metrics.tenureShiftDays > 0 ? 'text-rose-accent' : 'text-ink'}>
                      {formatDisplayDate(metrics.effectiveEndDate, { omitYear: true })}
                    </span>
                  </div>
                </div>

                <div className="flex items-center justify-between gap-1 px-3 py-2">
                  <div>
                    <div className="text-[9px] font-semibold uppercase text-ink-muted">
                      Missed / Grace
                    </div>
                    <div
                      className={`mt-0.5 font-bold ${
                        metrics.graceExceeded ? 'text-rose-accent' : 'text-ink'
                      }`}
                    >
                      {metrics.missedDaysCount}
                      <span className="font-normal text-ink-muted">
                        /{metrics.totalGraceAllowed}
                        {metrics.excusedDaysCount > 0 ? ` (${metrics.excusedDaysCount} exc)` : ''}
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
                      SMS keys:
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

            {/* Day-Wise Ledger (Last 3 days by default, latest on top) */}
            <div className="overflow-hidden rounded-xl border border-border-subtle bg-surface">
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border-subtle px-3 py-2">
                <div className="flex items-center gap-2">
                  <h4 className="text-[11px] font-bold uppercase tracking-wide text-ink">
                    Day-wise Ledger
                  </h4>
                  <span className="rounded-full bg-surface-muted px-1.5 py-px text-[10px] font-semibold text-ink-secondary">
                    {showAllDays
                      ? `${filteredLedger.length} days`
                      : `Last ${Math.min(3, metrics.ledger.length)}d`}
                  </span>
                </div>

                {showAllDays && (
                  <div className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        ['all', 'All'],
                        ['missed', `Missed (${metrics.missedDaysCount})`],
                        ['paid', 'Paid'],
                        ['excused', `Exc (${metrics.excusedDaysCount})`],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setLedgerFilter(key)}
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

              <div className={showAllDays ? 'max-h-[340px] overflow-y-auto soft-scroll' : ''}>
                <ul className="divide-y divide-border-subtle">
                  {visibleRows.map((row) => (
                    <li
                      key={row.date}
                      className={`flex items-center justify-between gap-2 px-3 py-2 ${
                        row.status === 'missed'
                          ? 'bg-rose-soft/18'
                          : row.isToday && row.status === 'pending'
                            ? 'bg-amber-soft/18'
                            : ''
                      }`}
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
                          <div className="flex flex-wrap items-center gap-1.5">
                            <DayStatusBadge status={row.status} />
                            {row.entries.some((e) => e.source === 'sms') && (
                              <span className="rounded bg-surface-muted px-1 py-px font-mono text-[9px] text-ink-secondary">
                                SMS
                              </span>
                            )}
                            {row.paidAmount > 0 && (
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
                              : row.paidAmount > 0
                                ? 'text-ink'
                                : 'text-ink-muted font-medium'
                          }`}
                        >
                          {row.paidAmount > 0
                            ? formatCurrency(row.paidAmount, currencySymbol)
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
                              onClick={() => onQuickMarkPaid(loan, row.date)}
                              className="rounded-md bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade hover:bg-jade hover:text-white"
                            >
                              Paid
                            </button>
                            <button
                              type="button"
                              onClick={() => onOpenPaymentModal(loan, row.date, 'paid')}
                              className="rounded-md border border-border-subtle px-1 py-0.5 text-ink-secondary hover:text-ink"
                              title="Custom amount or excuse day"
                            >
                              <MoreHorizontal className="h-3 w-3" />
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
                              className="rounded-md border border-border-subtle p-1 text-ink-secondary hover:text-ink"
                              title="Edit entry"
                            >
                              <Edit3 className="h-2.5 w-2.5" />
                            </button>
                            {row.entries.length === 1 && (
                              <button
                                type="button"
                                onClick={() => onDeletePaymentEntry(loan, row.entries[0].id)}
                                className="rounded-md border border-border-subtle p-1 text-ink-muted hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                                title="Delete entry"
                              >
                                <Trash2 className="h-2.5 w-2.5" />
                              </button>
                            )}
                          </>
                        )}
                      </div>
                    </li>
                  ))}
                </ul>
              </div>

              {(hiddenDaysCount > 0 || showAllDays) && (
                <button
                  type="button"
                  onClick={() => {
                    setShowAllDays((prev) => !prev);
                    setLedgerFilter('all');
                  }}
                  className="flex w-full items-center justify-center gap-1 border-t border-border-subtle bg-surface-muted/45 py-2 text-[11px] font-semibold text-jade hover:bg-jade-soft/50"
                >
                  <ChevronDown
                    className={`h-3 w-3 transition-transform duration-200 ${
                      showAllDays ? 'rotate-180' : ''
                    }`}
                  />
                  {showAllDays
                    ? 'Show last 3 days'
                    : `Show all ${metrics.ledger.length} days (+${hiddenDaysCount})`}
                </button>
              )}
            </div>

            {/* Compact Footer Actions */}
            <div className="flex flex-wrap items-center justify-between gap-1.5">
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onOpenPaymentModal(loan, todayDateISO, 'paid')}
                  className="inline-flex items-center gap-1 rounded-lg bg-jade px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-jade-hover"
                >
                  <Plus className="h-3 w-3" /> Payment
                </button>
                <button
                  type="button"
                  onClick={() => onOpenSmsForLoan(loan)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-strong bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                >
                  <MessageSquareText className="h-3 w-3 text-jade" />
                  {loan.matchKeywords.length === 0 ? 'Add 1st SMS' : 'SMS'}
                </button>
                <button
                  type="button"
                  onClick={() => onEditLoan(loan)}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink-secondary hover:text-ink"
                >
                  <Edit3 className="h-3 w-3" /> Edit
                </button>
              </div>

              <div className="flex flex-wrap items-center gap-1">
                {loan.status === 'active' ? (
                  <button
                    type="button"
                    onClick={() => onToggleLoanStatus(loan, 'completed')}
                    className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-jade"
                  >
                    <CheckCircle2 className="h-3 w-3" /> Close
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => onToggleLoanStatus(loan, 'active')}
                    className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-jade"
                  >
                    <RotateCcw className="h-3 w-3" /> Reopen
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => onToggleLoanStatus(loan, isArchived ? 'active' : 'archived')}
                  className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary hover:text-ink"
                >
                  <Archive className="h-3 w-3" /> {isArchived ? 'Restore' : 'Archive'}
                </button>

                {!confirmDelete ? (
                  <button
                    type="button"
                    onClick={() => setConfirmDelete(true)}
                    className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-muted hover:border-rose-200 hover:bg-rose-soft hover:text-rose-accent"
                  >
                    <Trash2 className="h-3 w-3" />
                  </button>
                ) : (
                  <div className="flex items-center gap-1">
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

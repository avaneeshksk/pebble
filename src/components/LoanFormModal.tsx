import { FormEvent, useEffect, useMemo, useState } from 'react';
import { Calculator, MessageSquareText, Sparkles, X } from 'lucide-react';
import { Loan, PaymentEntry } from '../types';
import {
  CUTOFF_OPTIONS,
  formatCutoffLabel,
  formatDisplayDate,
  addDays,
  getTodayISO,
} from '../lib/date';
import {
  formatCurrency,
  formatPercent,
  generateId,
  round2,
  sanitizeLoanForFirestore,
} from '../lib/loanMath';
import {
  NativeSmsItem,
  getNativeAutoSyncState,
  isAndroidNativeApp,
  isSliceSourceItem,
  readSavedScanFrom,
  triggerNativeSmsScan,
} from '../lib/nativeBridge';
import {
  ExtraSplitPlan,
  analyzeExtraSplitsForNewLoan,
  mergeKeywords,
  parseFirstInstallmentMessage,
} from '../lib/smsParser';
import { CustomSelect, CustomSelectOption } from './CustomSelect';

export interface LoanFormPrefill {
  anchorLoanId?: string;
  borrowerName: string;
  businessName: string;
  phone: string;
  matchKeywords: string[];
  dailyInstallment?: number;
  startDate?: string;
  notes?: string;
  rawSms?: string;
}

interface LoanFormModalProps {
  existingLoan?: Loan | null;
  allLoans?: Loan[];
  prefill?: LoanFormPrefill | null;
  currencySymbol: string;
  defaultAllowedMissedPerMonth: number;
  defaultCutoffTime?: string;
  onClose: () => void;
  onSave: (loan: Loan, splitPlans?: ExtraSplitPlan[]) => void;
}

interface LoanPlan {
  id: string;
  principal: number;
  tenureDays: number;
  totalRepayable: number;
}

const LOAN_PLANS: LoanPlan[] = [
  { id: 'p_10k', principal: 10000, tenureDays: 60, totalRepayable: 12000 },
  { id: 'p_15k', principal: 15000, tenureDays: 60, totalRepayable: 18000 },
  { id: 'p_20k', principal: 20000, tenureDays: 60, totalRepayable: 24000 },
  { id: 'p_30k', principal: 30000, tenureDays: 60, totalRepayable: 36000 },
  { id: 'p_40k', principal: 40000, tenureDays: 60, totalRepayable: 48000 },
  { id: 'p_50k', principal: 50000, tenureDays: 60, totalRepayable: 60000 },
  { id: 'p_57k', principal: 57300, tenureDays: 70, totalRepayable: 70000 },
  { id: 'p_64k', principal: 64600, tenureDays: 80, totalRepayable: 80000 },
  { id: 'p_72k', principal: 72100, tenureDays: 90, totalRepayable: 90000 },
  { id: 'p_80k', principal: 80000, tenureDays: 100, totalRepayable: 100000 },
];

function formatPlanLabel(plan: LoanPlan, currencySymbol: string): string {
  const flatRate = ((plan.totalRepayable - plan.principal) / plan.principal) * 100;
  const monthlyRate = flatRate / Math.max(plan.tenureDays / 30, 1 / 30);
  return `${formatCurrency(plan.principal, currencySymbol)} → ${formatCurrency(plan.totalRepayable, currencySymbol)} · ${plan.tenureDays}d · ${formatPercent(monthlyRate)}/mo`;
}

const TENURE_PRESETS = [60, 70, 80, 90, 100];

const HIGH_VALUE_PLANS = new Map<number, { tenureDays: number; totalRepayable: number }>([
  [50000, { tenureDays: 60, totalRepayable: 60000 }],
  [57300, { tenureDays: 70, totalRepayable: 70000 }],
  [64600, { tenureDays: 80, totalRepayable: 80000 }],
  [72100, { tenureDays: 90, totalRepayable: 90000 }],
  [80000, { tenureDays: 100, totalRepayable: 100000 }],
]);

function suggestPlanForPrincipal(principal: number): { tenureDays: number; totalRepayable: number } | null {
  if (!Number.isFinite(principal) || principal <= 0) return null;
  const high = HIGH_VALUE_PLANS.get(Math.round(principal));
  if (high) return high;
  if (principal <= 50000) {
    return { tenureDays: 60, totalRepayable: round2(principal * 1.2) };
  }
  return null;
}

export function LoanFormModal({
  existingLoan,
  allLoans = [],
  prefill = null,
  currencySymbol,
  defaultAllowedMissedPerMonth,
  defaultCutoffTime,
  onClose,
  onSave,
}: LoanFormModalProps) {
  const isEditing = Boolean(existingLoan);
  const isNative = isAndroidNativeApp();
  const today = getTodayISO();

  const [borrowerName, setBorrowerName] = useState(
    existingLoan?.borrowerName ?? prefill?.borrowerName ?? '',
  );
  const [businessName, setBusinessName] = useState(
    existingLoan?.businessName ?? prefill?.businessName ?? '',
  );
  const [phone, setPhone] = useState(existingLoan?.phone ?? prefill?.phone ?? '');
  const [notes, setNotes] = useState(existingLoan?.notes ?? prefill?.notes ?? '');

  // Preselect Custom by default (per request) — also match existing loan if editing.
  const [selectedPlanId, setSelectedPlanId] = useState<string>(() => {
    if (!existingLoan) return 'custom';
    const match = LOAN_PLANS.find(
      (p) =>
        Math.abs(p.principal - existingLoan.principal) < 0.01 &&
        p.tenureDays === existingLoan.tenureDays &&
        Math.abs(p.totalRepayable - existingLoan.totalRepayable) < 0.01,
    );
    return match ? match.id : 'custom';
  });

  const [principalStr, setPrincipalStr] = useState(() => {
    if (existingLoan) return String(existingLoan.principal);
    return '';
  });
  const [tenureDaysStr, setTenureDaysStr] = useState(() =>
    existingLoan ? String(existingLoan.tenureDays) : '60',
  );
  const [totalStr, setTotalStr] = useState(() => {
    if (existingLoan) return String(existingLoan.totalRepayable);
    return '';
  });
  const [totalTouched, setTotalTouched] = useState(isEditing);

  const [disbursedDate, setDisbursedDate] = useState(
    existingLoan?.disbursedDate ?? prefill?.startDate ?? today,
  );
  const [startDate, setStartDate] = useState(
    existingLoan?.startDate ?? prefill?.startDate ?? today,
  );
  const [allowedMissedStr, setAllowedMissedStr] = useState(
    String(existingLoan?.allowedMissedPerMonth ?? defaultAllowedMissedPerMonth),
  );
  const [cutoffTime, setCutoffTime] = useState(existingLoan?.cutoffTime ?? '');

  // Keywords remain tracked silently for SMS/slice auto-matching.
  const [keywords] = useState<string[]>(
    existingLoan?.matchKeywords ?? prefill?.matchKeywords ?? [],
  );

  // Recent detected credit transactions (Android SMS + slice drawer) for the 1st Installment SMS dropdown.
  const [recentAlerts, setRecentAlerts] = useState<NativeSmsItem[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);

  // smsChoice: '' = none | 'manual' = paste box | 'prefill' = prefilled SMS | 'alert:<idx>' = detected alert
  const [smsChoice, setSmsChoice] = useState<string>(prefill?.rawSms ? 'prefill' : '');
  const [manualSmsText, setManualSmsText] = useState('');
  const [recordFirstSmsPayment, setRecordFirstSmsPayment] = useState(!isEditing);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!isNative) return;
    const syncState = getNativeAutoSyncState();
    if (!syncState?.hasSmsPermission && !syncState?.hasNotificationListenerAccess) return;

    const savedFrom = readSavedScanFrom();
    const prevOnResult = window.__pebbleOnScanResult;
    const prevOnError = window.__pebbleOnScanError;

    window.__pebbleOnScanResult = (itemsJson: string) => {
      setLoadingAlerts(false);
      try {
        const items = JSON.parse(itemsJson) as NativeSmsItem[];
        const seen = new Set<string>();
        const filtered = items
          .filter(
            (it) =>
              isSliceSourceItem(it) &&
              it.direction !== 'debit' &&
              (it.amount ?? 0) > 0 &&
              (!savedFrom || it.date >= savedFrom),
          )
          .sort(
            (a, b) =>
              b.date.localeCompare(a.date) || (b.timestampMs ?? 0) - (a.timestampMs ?? 0),
          )
          .filter((it) => {
            const hint = it.vpaHint || it.senderHint || it.senderAddress || 'Credit';
            const sig = `${it.date}|${it.amount ?? 0}|${it.ref || hint}`;
            if (seen.has(sig)) return false;
            seen.add(sig);
            return true;
          });
        setRecentAlerts(filtered);
      } catch {
        // ignore malformed scan output
      }
    };
    window.__pebbleOnScanError = () => {
      setLoadingAlerts(false);
    };

    setLoadingAlerts(true);
    try {
      triggerNativeSmsScan(savedFrom);
    } catch {
      setLoadingAlerts(false);
    }

    return () => {
      window.__pebbleOnScanResult = prevOnResult;
      window.__pebbleOnScanError = prevOnError;
    };
  }, [isNative]);

  const firstSmsText = useMemo(() => {
    if (smsChoice === 'manual') return manualSmsText;
    if (smsChoice === 'prefill') return prefill?.rawSms ?? '';
    if (smsChoice.startsWith('alert:')) {
      const idx = Number.parseInt(smsChoice.slice(6), 10);
      return Number.isFinite(idx) ? (recentAlerts[idx]?.rawMessage ?? '') : '';
    }
    return '';
  }, [smsChoice, manualSmsText, prefill?.rawSms, recentAlerts]);

  const selectedPlan = useMemo(
    () => (selectedPlanId === 'custom' ? null : LOAN_PLANS.find((p) => p.id === selectedPlanId) ?? null),
    [selectedPlanId],
  );

  const parsedFirstSms = useMemo(() => {
    if (!firstSmsText.trim()) return null;
    return parseFirstInstallmentMessage(firstSmsText, today);
  }, [firstSmsText, today]);

  const preview = useMemo(() => {
    const principal = selectedPlan
      ? selectedPlan.principal
      : Math.max(0, Number.parseFloat(principalStr) || 0);
    const tenureDays = selectedPlan
      ? selectedPlan.tenureDays
      : Math.max(1, Math.round(Number.parseFloat(tenureDaysStr) || 1));
    const totalRepayable = selectedPlan
      ? selectedPlan.totalRepayable
      : Math.max(0, Number.parseFloat(totalStr) || 0);

    const dailyInstallment = tenureDays > 0 ? round2(totalRepayable / tenureDays) : 0;
    const interest = round2(Math.max(0, totalRepayable - principal));
    const flatRate = principal > 0 ? (interest / principal) * 100 : 0;
    const monthlyRate = flatRate / Math.max(tenureDays / 30, 1 / 30);
    const annualizedRate = flatRate * (365 / tenureDays);
    const originalEndDate = startDate ? addDays(startDate, tenureDays - 1) : '';
    const principalPerDay =
      totalRepayable > 0 ? round2(dailyInstallment * (principal / totalRepayable)) : 0;
    const interestPerDay = round2(Math.max(0, dailyInstallment - principalPerDay));

    return {
      principal,
      tenureDays,
      totalRepayable,
      dailyInstallment,
      interest,
      flatRate,
      monthlyRate,
      annualizedRate,
      originalEndDate,
      principalPerDay,
      interestPerDay,
    };
  }, [selectedPlan, principalStr, tenureDaysStr, totalStr, startDate]);

  const [uncheckedSplitIds, setUncheckedSplitIds] = useState<Set<string>>(() => new Set());

  const extraAnalysis = useMemo(() => {
    if (isEditing || allLoans.length === 0) {
      return { splitPlans: [] as ExtraSplitPlan[], duplicateFirstSmsMatch: null };
    }
    return analyzeExtraSplitsForNewLoan(
      allLoans,
      {
        anchorLoanId: prefill?.anchorLoanId,
        borrowerName,
        businessName,
        phone,
        matchKeywords: keywords,
        dailyInstallment: preview.dailyInstallment,
        startDate,
        tenureDays: preview.tenureDays,
      },
      parsedFirstSms
        ? {
            date: parsedFirstSms.date,
            amount: parsedFirstSms.amount,
            ref: parsedFirstSms.ref,
            keys: parsedFirstSms.keys,
            direction: parsedFirstSms.direction,
          }
        : null,
    );
  }, [
    isEditing,
    allLoans,
    prefill?.anchorLoanId,
    borrowerName,
    businessName,
    phone,
    keywords,
    preview.dailyInstallment,
    preview.tenureDays,
    startDate,
    parsedFirstSms,
  ]);

  const selectedSplitPlans = useMemo(
    () => extraAnalysis.splitPlans.filter((pl) => !uncheckedSplitIds.has(pl.id)),
    [extraAnalysis.splitPlans, uncheckedSplitIds],
  );

  function toggleSplitPlan(id: string) {
    setUncheckedSplitIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function handlePlanChange(planId: string) {
    setSelectedPlanId(planId);
    setError('');
    if (planId === 'custom') return;
    const plan = LOAN_PLANS.find((p) => p.id === planId);
    if (plan) {
      setPrincipalStr(String(plan.principal));
      setTenureDaysStr(String(plan.tenureDays));
      setTotalStr(String(plan.totalRepayable));
      setTotalTouched(true);
    }
  }

  function handlePrincipalChange(nextRaw: string) {
    setPrincipalStr(nextRaw);
    setError('');
    if (!totalTouched) {
      const val = Number.parseFloat(nextRaw);
      const suggestion = suggestPlanForPrincipal(val);
      if (suggestion) {
        setTenureDaysStr(String(suggestion.tenureDays));
        setTotalStr(String(suggestion.totalRepayable));
      } else if (!nextRaw.trim()) {
        setTotalStr('');
      }
    }
  }

  function handleApplyFirstSmsDate() {
    if (!parsedFirstSms) return;
    if (!isEditing && parsedFirstSms.dateFound) {
      setStartDate(parsedFirstSms.date);
    }
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!borrowerName.trim()) {
      setError('Borrower name is required.');
      return;
    }
    if (preview.principal <= 0) {
      setError('Principal amount must be greater than 0.');
      return;
    }
    if (preview.totalRepayable < preview.principal) {
      setError('Total repayable cannot be less than Principal.');
      return;
    }
    if (preview.dailyInstallment <= 0) {
      setError('Daily installment must be greater than 0.');
      return;
    }
    if (!startDate) {
      setError('First installment date is required.');
      return;
    }

    // Auto-merge prefill keywords + learned keys from the selected/pasted 1st installment SMS.
    let finalKeywords = mergeKeywords(keywords, []);
    if (parsedFirstSms && parsedFirstSms.keys.length > 0) {
      finalKeywords = mergeKeywords(finalKeywords, parsedFirstSms.keys);
    }
    if (finalKeywords.length === 0) {
      const defaults: string[] = [];
      const firstName = borrowerName.trim().split(/\s+/)[0]?.toLowerCase();
      if (firstName && firstName.length >= 3) defaults.push(firstName);
      if (phone.trim().length >= 6) defaults.push(phone.trim());
      finalKeywords = mergeKeywords(finalKeywords, defaults);
    }

    const nowISO = new Date().toISOString();
    const payments: PaymentEntry[] = [...(existingLoan?.payments ?? [])];

    // Optionally record the selected/pasted 1st installment SMS payment right away (duplicate-safe).
    // Never double-log when this exact SMS is already logged on a matched existing loan.
    if (
      parsedFirstSms &&
      recordFirstSmsPayment &&
      !extraAnalysis.duplicateFirstSmsMatch &&
      parsedFirstSms.direction !== 'debit' &&
      parsedFirstSms.amount &&
      parsedFirstSms.amount > 0
    ) {
      const alreadyExists = payments.some(
        (p) =>
          (parsedFirstSms.ref && p.ref && p.ref.toLowerCase() === parsedFirstSms.ref.toLowerCase()) ||
          (p.date === parsedFirstSms.date && Math.abs(p.amount - parsedFirstSms.amount!) < 0.01),
      );
      if (!alreadyExists) {
        payments.push({
          id: generateId('sms'),
          date: parsedFirstSms.date,
          amount: Math.round(parsedFirstSms.amount * 100) / 100,
          status: 'paid',
          source: 'sms',
          ref: parsedFirstSms.ref.slice(0, 100),
          note: parsedFirstSms.vpaHint
            ? `1st installment · VPA ${parsedFirstSms.vpaHint}`
            : parsedFirstSms.senderHint
              ? `1st installment · ${parsedFirstSms.senderHint}`
              : '1st installment SMS',
          rawMessage: firstSmsText.trim().slice(0, 600),
          createdAt: nowISO,
        });
      }
    }

    const loan: Loan = sanitizeLoanForFirestore({
      id: existingLoan?.id ?? generateId('loan'),
      borrowerName: borrowerName.trim(),
      businessName: businessName.trim(),
      phone: phone.trim(),
      notes: notes.trim(),
      principal: preview.principal,
      totalRepayable: preview.totalRepayable,
      dailyInstallment: preview.dailyInstallment,
      tenureDays: preview.tenureDays,
      disbursedDate,
      startDate,
      allowedMissedPerMonth: Math.max(0, Math.min(31, Number.parseInt(allowedMissedStr, 10) || 0)),
      graceBonusDays: existingLoan?.graceBonusDays ?? 0,
      matchKeywords: finalKeywords,
      cutoffTime,
      payments,
      status: existingLoan?.status ?? 'active',
      createdAt: existingLoan?.createdAt ?? nowISO,
      updatedAt: nowISO,
    });

    onSave(loan, !isEditing && selectedSplitPlans.length > 0 ? selectedSplitPlans : undefined);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="loan-form-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id="loan-form-title" className="text-base font-bold text-ink">
              {isEditing ? 'Edit Loan' : 'Add New Micro-Loan'}
            </h2>
            <p className="text-xs text-ink-muted">
              Choose a predefined plan or enter custom loan terms.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-muted hover:text-ink"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="overflow-y-auto p-5 space-y-5 soft-scroll">
          {/* Borrower details */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Borrower Name *
              </label>
              <input
                type="text"
                required
                value={borrowerName}
                onChange={(e) => {
                  setBorrowerName(e.target.value);
                  setError('');
                }}
                placeholder="e.g. Rajesh Sharma"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Business / Shop Name
              </label>
              <input
                type="text"
                value={businessName}
                onChange={(e) => setBusinessName(e.target.value)}
                placeholder="e.g. Sharma Kirana Store"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
          </div>

          {/* Loan Plan & Calculator */}
          <div className="rounded-2xl border border-border-subtle bg-canvas/65 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink">
                <Calculator className="h-3.5 w-3.5 text-jade" />
                Loan Plan
              </div>
              <CustomSelect
                value={selectedPlanId}
                onChange={handlePlanChange}
                ariaLabel="Loan plan"
                align="right"
                options={[
                  { value: 'custom', label: 'Custom' },
                  ...LOAN_PLANS.map(
                    (plan): CustomSelectOption => ({
                      value: plan.id,
                      label: formatPlanLabel(plan, currencySymbol),
                    }),
                  ),
                ]}
                className="w-full sm:w-auto sm:min-w-[240px] rounded-xl border border-border-strong bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink tabular-nums focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            {selectedPlanId === 'custom' && (
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                <div>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Principal ({currencySymbol}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={principalStr}
                    onChange={(e) => handlePrincipalChange(e.target.value)}
                    placeholder="e.g. 20000"
                    className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Tenure (Days) *
                  </label>
                  <input
                    type="number"
                    min="1"
                    max="3650"
                    required
                    value={tenureDaysStr}
                    onChange={(e) => setTenureDaysStr(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {TENURE_PRESETS.map((days) => (
                      <button
                        key={days}
                        type="button"
                        onClick={() => setTenureDaysStr(String(days))}
                        className={`rounded-md px-1.5 py-0.5 text-[10px] font-semibold transition ${
                          Number(tenureDaysStr) === days
                            ? 'bg-ink text-white'
                            : 'border border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink'
                        }`}
                      >
                        {days}d
                      </button>
                    ))}
                  </div>
                </div>

                <div>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Total Repayable ({currencySymbol}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={totalStr}
                    onChange={(e) => {
                      setTotalTouched(true);
                      setTotalStr(e.target.value);
                      setError('');
                    }}
                    placeholder="e.g. 24000"
                    className="mt-1 w-full rounded-xl border border-jade/40 bg-surface px-3 py-2 text-sm font-semibold text-jade tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                </div>
              </div>
            )}

            {/* Auto-populated summary (always shown for predefined plans and live for Custom) */}
            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border-subtle bg-surface p-3 sm:grid-cols-4 tabular-nums">
              {selectedPlan && (
                <div>
                  <div className="text-[10px] font-semibold uppercase text-ink-muted">Principal</div>
                  <div className="mt-0.5 text-sm font-bold text-ink">
                    {formatCurrency(preview.principal, currencySymbol)}
                  </div>
                  <div className="text-[10px] text-ink-muted">{preview.tenureDays} days</div>
                </div>
              )}
              <div>
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Total Repayable</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {formatCurrency(preview.totalRepayable, currencySymbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Interest</div>
                <div className="mt-0.5 text-sm font-bold text-jade">
                  {formatCurrency(preview.interest, currencySymbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Interest Rate</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {formatPercent(preview.monthlyRate)}/mo
                </div>
                <div className="text-[10px] text-ink-muted">
                  {formatPercent(preview.flatRate)} total
                </div>
              </div>
              <div
                className={
                  selectedPlan
                    ? 'col-span-2 sm:col-span-4 border-t border-border-subtle/70 pt-2 flex items-center justify-between'
                    : ''
                }
              >
                <div className="text-[10px] font-semibold uppercase text-ink-muted">
                  Daily Installment
                </div>
                {selectedPlan ? (
                  <div className="text-right">
                    <span className="text-sm font-bold text-ink">
                      {formatCurrency(preview.dailyInstallment, currencySymbol)}
                    </span>
                    <span className="ml-1.5 text-[10px] text-ink-muted">
                      (P {formatCurrency(preview.principalPerDay, currencySymbol)} · I{' '}
                      {formatCurrency(preview.interestPerDay, currencySymbol)})
                    </span>
                  </div>
                ) : (
                  <>
                    <div className="mt-0.5 text-sm font-bold text-ink">
                      {formatCurrency(preview.dailyInstallment, currencySymbol)}
                    </div>
                    <div className="text-[10px] text-ink-muted">
                      P {formatCurrency(preview.principalPerDay, currencySymbol)} · I{' '}
                      {formatCurrency(preview.interestPerDay, currencySymbol)}
                    </div>
                  </>
                )}
              </div>
            </div>
          </div>

          {/* Dates & Grace Rules */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Disbursed Date
              </label>
              <input
                type="date"
                value={disbursedDate}
                onChange={(e) => setDisbursedDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-2.5 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                1st Installment *
              </label>
              <input
                type="date"
                required
                value={startDate}
                onChange={(e) => setStartDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-2.5 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
              {preview.originalEndDate && (
                <p className="mt-1 text-[10px] text-ink-muted">
                  Ends {formatDisplayDate(preview.originalEndDate, { omitYear: true })}
                </p>
              )}
            </div>
            <div className="col-span-2 sm:col-span-1">
              <label className="block text-xs font-semibold text-ink-secondary">
                Grace / Month
              </label>
              <input
                type="number"
                min="0"
                max="31"
                value={allowedMissedStr}
                onChange={(e) => setAllowedMissedStr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink tabular-nums outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
              <p className="mt-1 text-[10px] text-ink-muted">Usually 3 days/mo</p>
            </div>
          </div>

          {/* Per-loan Cutoff Time Override */}
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Cutoff Time Override (optional)
            </label>
            <CustomSelect
              value={cutoffTime}
              onChange={setCutoffTime}
              ariaLabel="Cutoff time override"
              options={[
                {
                  value: '',
                  label: `Use app default (${formatCutoffLabel(defaultCutoffTime)})`,
                },
                ...CUTOFF_OPTIONS.map(
                  (opt): CustomSelectOption => ({
                    value: opt.value,
                    label: opt.label,
                  }),
                ),
              ]}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {/* Phone & 1st Installment SMS Dropdown (replaces visible auto-match keywords) */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Phone Number (optional)
              </label>
              <input
                type="tel"
                value={phone}
                onChange={(e) => setPhone(e.target.value)}
                placeholder="e.g. 9820145678"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            <div>
              <label className="flex items-center gap-1.5 text-xs font-semibold text-ink-secondary">
                <MessageSquareText className="h-3.5 w-3.5 text-jade" />
                1st Installment SMS (optional)
              </label>
              <CustomSelect
                value={smsChoice}
                onChange={setSmsChoice}
                ariaLabel="1st installment SMS"
                align="right"
                options={[
                  {
                    value: '',
                    label: loadingAlerts ? 'Loading recent credit SMS...' : '— None (skip) —',
                  },
                  ...(prefill?.rawSms
                    ? [
                        {
                          value: 'prefill',
                          label: `Selected transaction${prefill.dailyInstallment ? ` (${formatCurrency(prefill.dailyInstallment, currencySymbol)})` : ''}`,
                        },
                      ]
                    : []),
                  ...recentAlerts.map((alert, idx): CustomSelectOption => {
                    const amtText = alert.amount ? formatCurrency(alert.amount, currencySymbol) : '';
                    const who =
                      alert.senderHint ||
                      alert.vpaHint ||
                      (alert.senderAddress === 'slice' ? 'slice' : 'Credit');
                    return {
                      value: `alert:${idx}`,
                      label: `${amtText} · ${formatDisplayDate(alert.date, { omitYear: true })} · ${who}`,
                      badge: alert.senderAddress === 'slice' ? 'slice' : undefined,
                      badgeTone: 'indigo',
                    };
                  }),
                  { value: 'manual', label: 'Enter manually / Paste SMS...' },
                ]}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
          </div>

          {(smsChoice === 'manual' || parsedFirstSms) && (
            <div className="rounded-2xl border border-jade/25 bg-jade-soft/30 p-3.5 space-y-2.5">
              {smsChoice === 'manual' && (
                <textarea
                  rows={2}
                  value={manualSmsText}
                  onChange={(e) => setManualSmsText(e.target.value)}
                  placeholder="Paste the bank credit SMS of the first installment here — Pebble auto-learns the sender & UPI ID."
                  className="w-full resize-none rounded-xl border border-border-subtle bg-surface p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
              )}
              {parsedFirstSms && (
                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {parsedFirstSms.keys.length > 0 ? (
                      <>
                        <span className="font-semibold text-jade">Will match:</span>
                        {parsedFirstSms.keys.map((k) => (
                          <span
                            key={k}
                            className="rounded-md bg-surface px-1.5 py-0.5 font-mono text-[10px] font-medium text-ink shadow-2xs"
                          >
                            {k}
                          </span>
                        ))}
                      </>
                    ) : (
                      <span className="text-ink-muted">No clear sender/UPI ID found.</span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {!isEditing && parsedFirstSms.dateFound && parsedFirstSms.date !== startDate && (
                      <button
                        type="button"
                        onClick={handleApplyFirstSmsDate}
                        className="inline-flex items-center gap-1 rounded-lg bg-jade px-2 py-0.5 text-[10px] font-semibold text-white hover:bg-jade-hover"
                      >
                        <Sparkles className="h-2.5 w-2.5" /> Use {parsedFirstSms.date}
                      </button>
                    )}
                    {parsedFirstSms.amount &&
                      parsedFirstSms.direction !== 'debit' &&
                      (extraAnalysis.duplicateFirstSmsMatch ? (
                        <span className="text-[10px] font-semibold text-amber-accent">
                          Already on {extraAnalysis.duplicateFirstSmsMatch.borrowerName}
                          {extraAnalysis.splitPlans.some((pl) => pl.isSameAsFirstSms)
                            ? ' (split below)'
                            : ' (skipped)'}
                        </span>
                      ) : (
                        <label className="inline-flex items-center gap-1.5 font-medium text-ink cursor-pointer">
                          <input
                            type="checkbox"
                            checked={recordFirstSmsPayment}
                            onChange={(e) => setRecordFirstSmsPayment(e.target.checked)}
                            className="rounded accent-jade"
                          />
                          Log {formatCurrency(parsedFirstSms.amount, currencySymbol)} ({parsedFirstSms.date})
                        </label>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {!isEditing && extraAnalysis.splitPlans.length > 0 && (
            <div className="rounded-2xl border border-amber-200 bg-amber-soft/45 p-3 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-ink">
                  Split overlapping extra payment{extraAnalysis.splitPlans.length > 1 ? 's' : ''}
                </span>
                <span className="text-[10px] font-semibold text-amber-accent tabular-nums">
                  {formatCurrency(
                    selectedSplitPlans.reduce((sum, pl) => sum + pl.moveAmount, 0),
                    currencySymbol,
                  )}{' '}
                  selected
                </span>
              </div>
              <div className="divide-y divide-amber-200/70 overflow-hidden rounded-xl border border-amber-200/80 bg-surface">
                {extraAnalysis.splitPlans.map((pl) => {
                  const checked = !uncheckedSplitIds.has(pl.id);
                  return (
                    <label
                      key={pl.id}
                      className="flex cursor-pointer items-center gap-2.5 px-2.5 py-2 text-[11px] transition hover:bg-amber-soft/20"
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSplitPlan(pl.id)}
                        className="h-3.5 w-3.5 shrink-0 rounded accent-jade"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center justify-between gap-x-2 tabular-nums">
                          <span className="font-semibold text-ink">
                            {formatDisplayDate(pl.date, { omitYear: true })} · {pl.donorBorrowerName}
                          </span>
                          <span className="font-bold text-jade">
                            Move {formatCurrency(pl.moveAmount, currencySymbol)}
                          </span>
                        </div>
                        <div className="text-[10px] text-ink-muted tabular-nums">
                          From {formatCurrency(pl.originalAmount, currencySymbol)} ({pl.source.toUpperCase()})
                          {' · '}
                          {pl.donorKeepsAmount > 0.01
                            ? `keeps ${formatCurrency(pl.donorKeepsAmount, currencySymbol)}`
                            : 'moves full entry'}
                          {pl.isSameAsFirstSms ? ' · avoids duplicate' : ''}
                        </div>
                      </div>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Notes (optional)
            </label>
            <textarea
              rows={2}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
              placeholder="Collection time preference, flexible terms, business context..."
              className="mt-1 w-full resize-none rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {error && <p className="text-xs font-semibold text-rose-accent">{error}</p>}

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle pt-4">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle bg-surface px-4 py-2 text-xs font-semibold text-ink-secondary transition hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-jade px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-jade-hover"
            >
              {isEditing ? 'Save Changes' : 'Create Loan'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

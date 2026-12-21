import { FormEvent, KeyboardEvent, useMemo, useState } from 'react';
import { Calculator, MessageSquareText, Plus, Sparkles, X } from 'lucide-react';
import { Loan, PaymentEntry } from '../types';
import {
  CUTOFF_OPTIONS,
  addDays,
  formatCutoffLabel,
  formatDisplayDate,
  getTodayISO,
} from '../lib/date';
import {
  formatCurrency,
  formatPercent,
  generateId,
  round2,
  sanitizeLoanForFirestore,
} from '../lib/loanMath';
import { mergeKeywords, parseFirstInstallmentMessage } from '../lib/smsParser';

type CalcMode = 'daily' | 'total' | 'rate';

interface LoanFormModalProps {
  existingLoan?: Loan | null;
  prefill?: {
    borrowerName: string;
    businessName: string;
    phone: string;
    matchKeywords: string[];
    dailyInstallment?: number;
    startDate?: string;
    notes?: string;
  } | null;
  currencySymbol: string;
  defaultAllowedMissedPerMonth: number;
  defaultCutoffTime?: string;
  onClose: () => void;
  onSave: (loan: Loan) => void;
}

const TENURE_PRESETS = [
  { label: '1 mo (30d)', days: 30 },
  { label: '2 mo (60d)', days: 60 },
  { label: '3 mo (90d)', days: 90 },
  { label: '100 days', days: 100 },
  { label: '4 mo (120d)', days: 120 },
];

export function LoanFormModal({
  existingLoan,
  prefill = null,
  currencySymbol,
  defaultAllowedMissedPerMonth,
  defaultCutoffTime,
  onClose,
  onSave,
}: LoanFormModalProps) {
  const isEditing = Boolean(existingLoan);
  const today = getTodayISO();

  const [borrowerName, setBorrowerName] = useState(
    existingLoan?.borrowerName ?? prefill?.borrowerName ?? '',
  );
  const [businessName, setBusinessName] = useState(
    existingLoan?.businessName ?? prefill?.businessName ?? '',
  );
  const [phone, setPhone] = useState(existingLoan?.phone ?? prefill?.phone ?? '');
  const [notes, setNotes] = useState(existingLoan?.notes ?? prefill?.notes ?? '');

  const suggestedDaily = prefill?.dailyInstallment;
  const [principalStr, setPrincipalStr] = useState(
    existingLoan
      ? String(existingLoan.principal)
      : suggestedDaily
        ? String(Math.round(suggestedDaily * 50))
        : '30000',
  );
  const [tenureDaysStr, setTenureDaysStr] = useState(
    existingLoan ? String(existingLoan.tenureDays) : '60',
  );
  const [calcMode, setCalcMode] = useState<CalcMode>('daily');
  const [dailyStr, setDailyStr] = useState(
    existingLoan
      ? String(existingLoan.dailyInstallment)
      : suggestedDaily
        ? String(suggestedDaily)
        : '600',
  );
  const [totalStr, setTotalStr] = useState(
    existingLoan
      ? String(existingLoan.totalRepayable)
      : suggestedDaily
        ? String(Math.round(suggestedDaily * 60))
        : '36000',
  );
  const [rateStr, setRateStr] = useState(() => {
    if (!existingLoan || existingLoan.principal <= 0) return '20';
    return String(
      round2(((existingLoan.totalRepayable - existingLoan.principal) / existingLoan.principal) * 100),
    );
  });

  const [disbursedDate, setDisbursedDate] = useState(
    existingLoan?.disbursedDate ?? prefill?.startDate ?? today,
  );
  // Default first installment date to today so last-3-days checking starts immediately
  const [startDate, setStartDate] = useState(
    existingLoan?.startDate ?? prefill?.startDate ?? today,
  );
  const [allowedMissedStr, setAllowedMissedStr] = useState(
    String(existingLoan?.allowedMissedPerMonth ?? defaultAllowedMissedPerMonth),
  );
  const [graceBonusStr, setGraceBonusStr] = useState(
    String(existingLoan?.graceBonusDays ?? 0),
  );
  const [cutoffTime, setCutoffTime] = useState(existingLoan?.cutoffTime ?? '');

  const [keywords, setKeywords] = useState<string[]>(
    existingLoan?.matchKeywords ?? prefill?.matchKeywords ?? [],
  );
  const [keywordInput, setKeywordInput] = useState('');

  // First installment SMS auto-learn state
  const [firstSmsText, setFirstSmsText] = useState('');
  const [recordFirstSmsPayment, setRecordFirstSmsPayment] = useState(!isEditing);
  const [error, setError] = useState('');

  const parsedFirstSms = useMemo(() => {
    if (!firstSmsText.trim()) return null;
    return parseFirstInstallmentMessage(firstSmsText, today);
  }, [firstSmsText, today]);

  const preview = useMemo(() => {
    const principal = Math.max(0, Number.parseFloat(principalStr) || 0);
    const tenureDays = Math.max(1, Math.round(Number.parseFloat(tenureDaysStr) || 1));

    let totalRepayable = principal;
    let dailyInstallment = 0;

    if (calcMode === 'daily') {
      dailyInstallment = Math.max(0, Number.parseFloat(dailyStr) || 0);
      totalRepayable = round2(dailyInstallment * tenureDays);
    } else if (calcMode === 'total') {
      totalRepayable = Math.max(0, Number.parseFloat(totalStr) || 0);
      dailyInstallment = tenureDays > 0 ? round2(totalRepayable / tenureDays) : 0;
    } else {
      const rate = Math.max(0, Number.parseFloat(rateStr) || 0);
      totalRepayable = round2(principal * (1 + rate / 100));
      dailyInstallment = tenureDays > 0 ? round2(totalRepayable / tenureDays) : 0;
    }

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
  }, [principalStr, tenureDaysStr, calcMode, dailyStr, totalStr, rateStr, startDate]);

  function addKeyword(raw: string) {
    const cleaned = raw.trim().replace(/,$/, '');
    if (!cleaned || keywords.length >= 30) return;
    if (keywords.some((k) => k.toLowerCase() === cleaned.toLowerCase())) {
      setKeywordInput('');
      return;
    }
    setKeywords((prev) => [...prev, cleaned.slice(0, 120)]);
    setKeywordInput('');
  }

  function handleKeywordKeyDown(e: KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      addKeyword(keywordInput);
    }
  }

  function handleApplyFirstSms() {
    if (!parsedFirstSms) return;
    if (parsedFirstSms.keys.length > 0) {
      setKeywords((prev) => mergeKeywords(prev, parsedFirstSms.keys));
    }
    if (!isEditing && parsedFirstSms.amount && parsedFirstSms.amount > 0) {
      setCalcMode('daily');
      setDailyStr(String(parsedFirstSms.amount));
    }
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

    // Merge manual keywords + typed input + auto-learned keys from 1st installment SMS
    let finalKeywords = mergeKeywords(
      keywords,
      keywordInput.trim() ? [keywordInput.trim()] : [],
    );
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

    // Optionally record the pasted 1st installment SMS payment right away (duplicate-safe!)
    if (
      parsedFirstSms &&
      recordFirstSmsPayment &&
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
      graceBonusDays: Math.max(0, Math.min(365, Number.parseInt(graceBonusStr, 10) || 0)),
      matchKeywords: finalKeywords,
      cutoffTime,
      payments,
      status: existingLoan?.status ?? 'active',
      createdAt: existingLoan?.createdAt ?? nowISO,
      updatedAt: nowISO,
    });

    onSave(loan);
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
              Paste the 1st installment SMS to auto-learn sender keys for future payments.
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

          {/* 1st Installment SMS Auto-Learn Box */}
          <div className="rounded-2xl border border-jade/25 bg-jade-soft/30 p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="inline-flex items-center gap-1.5 text-xs font-bold text-ink">
                <MessageSquareText className="h-3.5 w-3.5 text-jade" />
                1st Installment SMS (Optional — Auto-learns payment keys)
              </label>
              {parsedFirstSms && !isEditing && (
                <button
                  type="button"
                  onClick={handleApplyFirstSms}
                  className="inline-flex items-center gap-1 rounded-lg bg-jade px-2.5 py-1 text-[10px] font-semibold text-white transition hover:bg-jade-hover"
                >
                  <Sparkles className="h-3 w-3" /> Apply Amount &amp; Date
                </button>
              )}
            </div>
            <textarea
              rows={2}
              value={firstSmsText}
              onChange={(e) => setFirstSmsText(e.target.value)}
              placeholder="Paste the bank credit SMS of the first installment here — Pebble extracts the UPI ID, sender name & phone so all future messages auto-match this loan."
              className="w-full resize-none rounded-xl border border-border-subtle bg-surface p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
            {parsedFirstSms && (
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                <div className="flex flex-wrap items-center gap-1.5">
                  {parsedFirstSms.keys.length > 0 ? (
                    <>
                      <span className="font-semibold text-jade">Learned keys:</span>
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
                    <span className="text-ink-muted">
                      No clear sender/UPI ID found — you can add keywords below.
                    </span>
                  )}
                </div>
                {parsedFirstSms.amount && parsedFirstSms.direction !== 'debit' && (
                  <label className="inline-flex items-center gap-1.5 font-medium text-ink cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recordFirstSmsPayment}
                      onChange={(e) => setRecordFirstSmsPayment(e.target.checked)}
                      className="rounded accent-jade"
                    />
                    Log {formatCurrency(parsedFirstSms.amount, currencySymbol)} ({parsedFirstSms.date})
                  </label>
                )}
              </div>
            )}
          </div>

          {/* Loan Calculator Section */}
          <div className="rounded-2xl border border-border-subtle bg-canvas/65 p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink">
                <Calculator className="h-3.5 w-3.5 text-jade" />
                Loan Calculator
              </div>

              <div className="flex rounded-lg bg-surface-muted p-0.5 text-[11px] font-semibold">
                {(
                  [
                    ['daily', 'By Daily Amt'],
                    ['total', 'By Total'],
                    ['rate', 'By Int. Rate %'],
                  ] as const
                ).map(([mode, label]) => (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => {
                      if (mode === 'daily') setDailyStr(String(preview.dailyInstallment || 0));
                      if (mode === 'total') setTotalStr(String(preview.totalRepayable || 0));
                      if (mode === 'rate') setRateStr(String(round2(preview.flatRate)));
                      setCalcMode(mode);
                    }}
                    className={`rounded-md px-2.5 py-1 transition ${
                      calcMode === mode
                        ? 'bg-surface text-ink shadow-xs'
                        : 'text-ink-secondary hover:text-ink'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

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
                  onChange={(e) => {
                    setPrincipalStr(e.target.value);
                    setError('');
                  }}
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
              </div>

              {calcMode === 'daily' && (
                <div>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Daily Installment ({currencySymbol}) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="1"
                    required
                    value={dailyStr}
                    onChange={(e) => setDailyStr(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-jade/40 bg-surface px-3 py-2 text-sm font-semibold text-jade tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                </div>
              )}

              {calcMode === 'total' && (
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
                    onChange={(e) => setTotalStr(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-jade/40 bg-surface px-3 py-2 text-sm font-semibold text-jade tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                </div>
              )}

              {calcMode === 'rate' && (
                <div>
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Flat Interest Rate (%) *
                  </label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    required
                    value={rateStr}
                    onChange={(e) => setRateStr(e.target.value)}
                    className="mt-1 w-full rounded-xl border border-jade/40 bg-surface px-3 py-2 text-sm font-semibold text-jade tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                  />
                </div>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {TENURE_PRESETS.map((preset) => (
                <button
                  key={preset.days}
                  type="button"
                  onClick={() => setTenureDaysStr(String(preset.days))}
                  className={`rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    Number(tenureDaysStr) === preset.days
                      ? 'bg-ink text-white'
                      : 'border border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-2 gap-2.5 rounded-xl border border-border-subtle bg-surface p-3 sm:grid-cols-4 tabular-nums">
              <div>
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Total</div>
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
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Daily Split</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {formatCurrency(preview.dailyInstallment, currencySymbol)}
                </div>
                <div className="text-[10px] text-ink-muted">
                  P {formatCurrency(preview.principalPerDay, currencySymbol)} · I{' '}
                  {formatCurrency(preview.interestPerDay, currencySymbol)}
                </div>
              </div>
              <div>
                <div className="text-[10px] font-semibold uppercase text-ink-muted">Rate</div>
                <div className="mt-0.5 text-sm font-bold text-ink">
                  {formatPercent(preview.flatRate)} flat
                </div>
                <div className="text-[10px] text-ink-muted">
                  {formatPercent(preview.monthlyRate)}/mo · {formatPercent(preview.annualizedRate)}{' '}
                  p.a.
                </div>
              </div>
            </div>
          </div>

          {/* Dates & Grace Rules */}
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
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
            <div>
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
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Bonus Flex Days
              </label>
              <input
                type="number"
                min="0"
                max="365"
                value={graceBonusStr}
                onChange={(e) => setGraceBonusStr(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink tabular-nums outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
              <p className="mt-1 text-[10px] text-ink-muted">Extra allowed</p>
            </div>
          </div>

          {/* Per-loan Cutoff Time Override */}
          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Cutoff Time Override (optional)
            </label>
            <select
              value={cutoffTime}
              onChange={(e) => setCutoffTime(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            >
              <option value="">
                Use app default ({formatCutoffLabel(defaultCutoffTime)})
              </option>
              {CUTOFF_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Phone & SMS Match Keywords */}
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
              <label className="block text-xs font-semibold text-ink-secondary">
                SMS Auto-Match Keywords (UPI ID / Sender)
              </label>
              <div className="mt-1 flex gap-1.5">
                <input
                  type="text"
                  value={keywordInput}
                  onChange={(e) => setKeywordInput(e.target.value)}
                  onKeyDown={handleKeywordKeyDown}
                  placeholder="e.g. rajesh@okicici"
                  className="flex-1 rounded-xl border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
                <button
                  type="button"
                  onClick={() => addKeyword(keywordInput)}
                  className="inline-flex items-center justify-center rounded-xl border border-border-strong bg-surface-muted px-2.5 text-ink transition hover:bg-jade-soft hover:text-jade"
                  aria-label="Add keyword"
                >
                  <Plus className="h-4 w-4" />
                </button>
              </div>
              {keywords.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-1">
                  {keywords.map((kw) => (
                    <span
                      key={kw}
                      className="inline-flex items-center gap-1 rounded-md bg-jade-soft px-2 py-0.5 font-mono text-[10px] font-medium text-jade"
                    >
                      {kw}
                      <button
                        type="button"
                        onClick={() => setKeywords((prev) => prev.filter((item) => item !== kw))}
                        className="hover:text-rose-accent"
                        aria-label={`Remove ${kw}`}
                      >
                        <X className="h-2.5 w-2.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>
          </div>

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

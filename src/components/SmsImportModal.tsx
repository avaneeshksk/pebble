import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Copy,
  KeyRound,
  MessageSquareText,
  Smartphone,
  X,
} from 'lucide-react';
import { Loan, ParsedSmsCandidate } from '../types';
import { addDays, formatDisplayDate, getTodayISO } from '../lib/date';
import { computeLoanMetrics, formatCurrency } from '../lib/loanMath';
import { parseSmsBatch } from '../lib/smsParser';

type SmsDateWindow = 'all' | 'last3' | 'today';

interface SmsImportModalProps {
  loans: Loan[];
  currencySymbol: string;
  initialText?: string;
  forcedLoanId?: string | null;
  onClose: () => void;
  onCommitPayments: (
    updates: Array<{
      loanId: string;
      date: string;
      amount: number;
      ref: string;
      rawMessage: string;
      note: string;
      learnedKeys: string[];
    }>,
  ) => void;
}

export function SmsImportModal({
  loans,
  currencySymbol,
  initialText = '',
  forcedLoanId = null,
  onClose,
  onCommitPayments,
}: SmsImportModalProps) {
  const [tab, setTab] = useState<'paste' | 'guide'>('paste');
  const [rawText, setRawText] = useState(initialText);
  const [candidates, setCandidates] = useState<ParsedSmsCandidate[]>([]);
  const [dateWindow, setDateWindow] = useState<SmsDateWindow>('last3');
  const [copiedUrl, setCopiedUrl] = useState(false);

  const todayISO = getTodayISO();
  const threeDaysAgoISO = addDays(todayISO, -2);

  const activeLoans = useMemo(
    () => loans.filter((l) => l.status !== 'archived'),
    [loans],
  );

  useEffect(() => {
    if (!rawText.trim()) {
      setCandidates([]);
      return;
    }
    setCandidates(parseSmsBatch(rawText, loans, { forcedLoanId, todayISO }));
  }, [rawText, loans, forcedLoanId, todayISO]);

  // Last 3 days unpaid check across active loans so user knows what to verify on first start
  const last3DaysGaps = useMemo(() => {
    const gaps: Array<{ loan: Loan; date: string; status: string; amountDue: number }> = [];
    const targetLoans = forcedLoanId
      ? activeLoans.filter((l) => l.id === forcedLoanId)
      : activeLoans;
    for (const loan of targetLoans) {
      if (loan.status === 'completed') continue;
      const metrics = computeLoanMetrics(loan, todayISO);
      if (metrics.isCompletedByPayment) continue;
      for (const row of metrics.ledger.slice(0, 3)) {
        if (row.status === 'missed' || row.status === 'pending' || row.status === 'partial') {
          gaps.push({
            loan,
            date: row.date,
            status: row.status,
            amountDue: row.shortfall,
          });
        }
      }
    }
    return gaps;
  }, [activeLoans, forcedLoanId, todayISO]);

  const forcedLoan = forcedLoanId ? loans.find((l) => l.id === forcedLoanId) : null;

  const visibleCandidates = useMemo(() => {
    if (dateWindow === 'all') return candidates;
    if (dateWindow === 'today') return candidates.filter((c) => c.date === todayISO);
    return candidates.filter((c) => c.date >= threeDaysAgoISO && c.date <= todayISO);
  }, [candidates, dateWindow, todayISO, threeDaysAgoISO]);

  const readyItems = visibleCandidates.filter(
    (c) => c.selected && c.matchedLoanId && c.amount !== null && c.amount > 0,
  );
  const duplicateCount = visibleCandidates.filter((c) => c.isDuplicate).length;
  const debitCount = visibleCandidates.filter((c) => c.direction === 'debit').length;

  function updateCandidate(id: string, patch: Partial<ParsedSmsCandidate>) {
    setCandidates((prev) =>
      prev.map((item) => (item.id === id ? { ...item, ...patch } : item)),
    );
  }

  function getNewKeysForLoan(loanId: string | null, extractedKeys: string[]): string[] {
    if (!loanId || extractedKeys.length === 0) return [];
    const loan = loans.find((l) => l.id === loanId);
    if (!loan) return [];
    const existingLower = new Set(loan.matchKeywords.map((k) => k.trim().toLowerCase()));
    return extractedKeys.filter((k) => !existingLower.has(k.trim().toLowerCase()));
  }

  function handleCommit() {
    if (readyItems.length === 0) return;
    onCommitPayments(
      readyItems.map((item) => ({
        loanId: item.matchedLoanId!,
        date: item.date,
        amount: item.amount!,
        ref: item.ref,
        rawMessage: item.rawMessage,
        note: item.senderHint
          ? `From ${item.senderHint}`
          : item.vpaHint
            ? `VPA ${item.vpaHint}`
            : 'Bank SMS',
        learnedKeys: getNewKeysForLoan(item.matchedLoanId, item.extractedKeys),
      })),
    );
    onClose();
  }

  const shareTemplateUrl = `${
    typeof window !== 'undefined' ? window.location.origin : 'https://your-app.web.app'
  }/?sms={sms_body}`;

  function handleCopyUrl() {
    navigator.clipboard?.writeText(shareTemplateUrl).then(() => {
      setCopiedUrl(true);
      setTimeout(() => setCopiedUrl(false), 2000);
    });
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sms-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-3xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div className="flex items-center gap-2.5">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-jade-soft text-jade">
              <MessageSquareText className="h-4 w-4" />
            </span>
            <div>
              <h2 id="sms-modal-title" className="text-base font-bold text-ink">
                Smart SMS &amp; Bank Alert Importer
              </h2>
              <p className="text-xs text-ink-muted">
                {forcedLoan
                  ? `Assigning messages & learning sender keys for ${forcedLoan.borrowerName}`
                  : 'Paste bank/UPI SMS alerts — Pebble auto-matches loans and learns new sender keys.'}
              </p>
            </div>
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

        {/* Tabs */}
        <div className="flex gap-1 border-b border-border-subtle bg-canvas/50 px-5 pt-2">
          <button
            type="button"
            onClick={() => setTab('paste')}
            className={`rounded-t-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'paste'
                ? 'border border-b-0 border-border-subtle bg-surface text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            Paste &amp; Match SMS
          </button>
          <button
            type="button"
            onClick={() => setTab('guide')}
            className={`inline-flex items-center gap-1.5 rounded-t-lg px-3.5 py-2 text-xs font-semibold transition ${
              tab === 'guide'
                ? 'border border-b-0 border-border-subtle bg-surface text-ink'
                : 'text-ink-muted hover:text-ink'
            }`}
          >
            <Smartphone className="h-3.5 w-3.5" /> Free Auto-Capture Setup
          </button>
        </div>

        {tab === 'paste' ? (
          <div className="flex-1 space-y-4 overflow-y-auto p-5 soft-scroll">
            <div>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <label className="text-xs font-semibold text-ink-secondary">
                  Bank / UPI SMS text (separate multiple messages with a blank line)
                </label>
                {rawText && (
                  <button
                    type="button"
                    onClick={() => setRawText('')}
                    className="text-[11px] font-medium text-ink-muted hover:text-ink"
                  >
                    Clear
                  </button>
                )}
              </div>
              <textarea
                rows={4}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Paste bank credit SMS messages from the last 3 days here (separate multiple messages with a blank line). Once you assign a borrower's 1st message, Pebble saves their UPI/sender key automatically."
                className="mt-1.5 w-full rounded-xl border border-border-subtle bg-canvas/40 p-3 font-mono text-xs leading-relaxed text-ink outline-none transition focus:border-jade focus:bg-surface focus:ring-2 focus:ring-jade/15"
              />
            </div>

            {/* Last 3 days quick check when no messages pasted yet */}
            {candidates.length === 0 && last3DaysGaps.length > 0 && (
              <div className="rounded-xl border border-border-subtle bg-canvas/60 p-3.5">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-ink">
                    Last 3 Days Check ({formatDisplayDate(threeDaysAgoISO, { omitYear: true })} –{' '}
                    {formatDisplayDate(todayISO, { omitYear: true })})
                  </h3>
                  <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[10px] font-semibold text-amber-accent tabular-nums">
                    {last3DaysGaps.length} pending
                  </span>
                </div>
                <ul className="mt-2.5 divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface">
                  {last3DaysGaps.slice(0, 8).map((gap) => (
                    <li
                      key={`${gap.loan.id}_${gap.date}`}
                      className="flex items-center justify-between gap-2 px-3 py-2 text-xs"
                    >
                      <div className="min-w-0 truncate">
                        <span className="font-semibold text-ink">{gap.loan.borrowerName}</span>
                        <span className="ml-2 text-[11px] text-ink-muted">
                          {gap.date === todayISO
                            ? 'Today'
                            : formatDisplayDate(gap.date, { omitYear: true })}
                        </span>
                      </div>
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                          gap.status === 'missed'
                            ? 'bg-rose-soft text-rose-accent'
                            : 'bg-amber-soft text-amber-accent'
                        }`}
                      >
                        {formatCurrency(gap.amountDue, currencySymbol)} {gap.status}
                      </span>
                    </li>
                  ))}
                </ul>
                {last3DaysGaps.length > 8 && (
                  <p className="mt-1.5 text-[10px] text-ink-muted">
                    +{last3DaysGaps.length - 8} more unpaid slots in the last 3 days.
                  </p>
                )}
              </div>
            )}

            {candidates.length > 0 && (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="font-bold text-ink">
                      {visibleCandidates.length} of {candidates.length} shown
                    </span>
                    <span className="rounded-full bg-jade-soft px-2 py-0.5 text-[11px] font-semibold text-jade">
                      {readyItems.length} ready
                    </span>
                    {duplicateCount > 0 && (
                      <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[11px] font-semibold text-amber-accent">
                        {duplicateCount} duplicate
                      </span>
                    )}
                    {debitCount > 0 && (
                      <span className="rounded-full bg-rose-soft px-2 py-0.5 text-[11px] font-semibold text-rose-accent">
                        {debitCount} debit
                      </span>
                    )}
                  </div>

                  {/* Date window filter */}
                  <div className="flex rounded-lg bg-surface-muted p-0.5 text-[11px] font-semibold">
                    {(
                      [
                        ['last3', 'Last 3 Days'],
                        ['today', 'Today'],
                        ['all', 'All Dates'],
                      ] as const
                    ).map(([key, label]) => (
                      <button
                        key={key}
                        type="button"
                        onClick={() => setDateWindow(key)}
                        className={`rounded-md px-2.5 py-1 transition ${
                          dateWindow === key
                            ? 'bg-surface text-ink shadow-xs'
                            : 'text-ink-secondary hover:text-ink'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                </div>

                {visibleCandidates.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-border-strong p-5 text-center text-xs text-ink-muted">
                    No messages fall inside this date window. Switch to{' '}
                    <button
                      type="button"
                      onClick={() => setDateWindow('all')}
                      className="font-semibold text-jade hover:underline"
                    >
                      All Dates
                    </button>{' '}
                    to view all {candidates.length} parsed messages.
                  </div>
                ) : (
                  <ul className="space-y-2.5">
                    {visibleCandidates.map((item) => {
                      const isDebit = item.direction === 'debit';
                      const newKeys = getNewKeysForLoan(item.matchedLoanId, item.extractedKeys);
                      return (
                        <li
                          key={item.id}
                          className={`rounded-xl border p-3.5 transition ${
                            item.selected
                              ? 'border-jade/35 bg-jade-soft/18'
                              : isDebit
                                ? 'border-border-subtle bg-surface-muted/45 opacity-70'
                                : 'border-border-subtle bg-surface'
                          }`}
                        >
                          <div className="flex items-start gap-3">
                            <input
                              type="checkbox"
                              checked={item.selected}
                              onChange={(e) =>
                                updateCandidate(item.id, { selected: e.target.checked })
                              }
                              className="mt-1 h-4 w-4 rounded accent-jade"
                              aria-label="Include this transaction"
                            />

                            <div className="min-w-0 flex-1 space-y-2.5">
                              <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold uppercase">
                                {item.direction === 'credit' && (
                                  <span className="rounded-full bg-jade-soft px-2 py-0.5 text-jade">
                                    Credit
                                  </span>
                                )}
                                {item.direction === 'debit' && (
                                  <span className="rounded-full bg-rose-soft px-2 py-0.5 text-rose-accent">
                                    Debit — Ignored
                                  </span>
                                )}
                                {item.direction === 'unknown' && (
                                  <span className="rounded-full bg-surface-muted px-2 py-0.5 text-ink-secondary">
                                    Unclassified
                                  </span>
                                )}

                                {item.isDuplicate && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-0.5 text-amber-accent normal-case">
                                    <AlertTriangle className="h-3 w-3" /> {item.duplicateReason}
                                  </span>
                                )}

                                {item.matchConfidence === 'high' && (
                                  <span className="inline-flex items-center gap-1 rounded-full bg-jade-soft px-2 py-0.5 text-jade normal-case">
                                    <CheckCircle2 className="h-3 w-3" /> {item.matchReason}
                                  </span>
                                )}
                                {item.matchConfidence === 'medium' && (
                                  <span className="rounded-full bg-indigo-soft px-2 py-0.5 text-indigo-accent normal-case">
                                    {item.matchReason}
                                  </span>
                                )}
                                {item.matchConfidence === 'low' && (
                                  <span className="rounded-full bg-amber-soft px-2 py-0.5 text-amber-accent normal-case">
                                    Low match · {item.matchReason}
                                  </span>
                                )}
                                {item.matchConfidence === 'none' && !isDebit && (
                                  <span className="rounded-full bg-surface-muted px-2 py-0.5 text-ink-muted normal-case">
                                    {item.matchReason}
                                  </span>
                                )}

                                {!isDebit && newKeys.length > 0 && (
                                  <span className="inline-flex items-center gap-1 rounded-full border border-jade/25 bg-surface px-2 py-0.5 font-mono text-[10px] text-jade normal-case">
                                    <KeyRound className="h-2.5 w-2.5" />
                                    Will learn: {newKeys.slice(0, 2).join(', ')}
                                  </span>
                                )}

                                {item.ref && (
                                  <span className="rounded bg-surface-muted px-1.5 py-0.5 font-mono text-ink-secondary">
                                    Ref: {item.ref}
                                  </span>
                                )}
                              </div>

                              <div className="grid grid-cols-1 gap-2 sm:grid-cols-12">
                                <div className="sm:col-span-5">
                                  <label className="block text-[10px] font-semibold uppercase text-ink-muted">
                                    Assign to Loan
                                  </label>
                                  <select
                                    value={item.matchedLoanId ?? ''}
                                    onChange={(e) => {
                                      const loanId = e.target.value || null;
                                      updateCandidate(item.id, {
                                        matchedLoanId: loanId,
                                        selected: Boolean(
                                          loanId && item.amount && item.direction !== 'debit',
                                        ),
                                      });
                                    }}
                                    className="mt-0.5 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-medium text-ink outline-none focus:border-jade"
                                  >
                                    <option value="">— Select borrower loan —</option>
                                    {activeLoans.map((loan) => (
                                      <option key={loan.id} value={loan.id}>
                                        {loan.borrowerName} (
                                        {formatCurrency(loan.dailyInstallment, currencySymbol)}/d)
                                      </option>
                                    ))}
                                  </select>
                                </div>

                                <div className="sm:col-span-3">
                                  <label className="block text-[10px] font-semibold uppercase text-ink-muted">
                                    Amount ({currencySymbol})
                                  </label>
                                  <input
                                    type="number"
                                    step="any"
                                    min="0"
                                    value={item.amount ?? ''}
                                    onChange={(e) => {
                                      const val = Number.parseFloat(e.target.value);
                                      updateCandidate(item.id, {
                                        amount: Number.isFinite(val) ? val : null,
                                      });
                                    }}
                                    className="mt-0.5 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs font-semibold text-ink tabular-nums outline-none focus:border-jade"
                                  />
                                </div>

                                <div className="sm:col-span-4">
                                  <label className="block text-[10px] font-semibold uppercase text-ink-muted">
                                    Date {!item.dateFoundInMessage && '(default today)'}
                                  </label>
                                  <input
                                    type="date"
                                    value={item.date}
                                    onChange={(e) =>
                                      updateCandidate(item.id, { date: e.target.value })
                                    }
                                    className="mt-0.5 w-full rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-xs text-ink outline-none focus:border-jade"
                                  />
                                </div>
                              </div>

                              <p
                                className="truncate font-mono text-[10px] text-ink-muted"
                                title={item.rawMessage}
                              >
                                {item.rawMessage}
                              </p>
                            </div>
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 space-y-4 overflow-y-auto p-5 text-xs leading-relaxed text-ink-secondary soft-scroll">
            <div className="rounded-xl border border-amber-200 bg-amber-soft/40 p-3.5 text-ink">
              <strong className="font-semibold">Good to know:</strong> For privacy &amp; OS
              security, web browsers cannot silently read your SMS inbox in the background, and
              Firebase's free <strong>Spark plan</strong> does not include server-side Cloud
              Functions webhooks. Here are two <strong>100% free</strong> ways to capture SMS alerts:
            </div>

            <div className="space-y-3">
              <div className="rounded-xl border border-border-subtle bg-canvas/50 p-4">
                <h3 className="text-sm font-bold text-ink">1. Android Share Menu (Recommended)</h3>
                <p className="mt-1">
                  Open Pebble in Chrome on Android and tap <strong>"Add to Home screen"</strong> /{' '}
                  <strong>Install App</strong>. Whenever a bank SMS arrives, long-press →{' '}
                  <strong>Share</strong> → pick <strong>Pebble</strong>. It opens this parser
                  pre-filled, auto-matches using learned keys from the borrower's 1st installment
                  SMS, and logs with one tap.
                </p>
              </div>

              <div className="rounded-xl border border-border-subtle bg-canvas/50 p-4">
                <h3 className="text-sm font-bold text-ink">
                  2. MacroDroid / Tasker URL Auto-Open
                </h3>
                <p className="mt-1">
                  Trigger on <em>SMS Received containing "credited"</em> → action{' '}
                  <strong>Open Website</strong> with:
                </p>
                <div className="mt-2 flex items-center gap-2 rounded-lg border border-border-subtle bg-surface p-2 font-mono text-[11px] text-ink">
                  <span className="min-w-0 flex-1 truncate">{shareTemplateUrl}</span>
                  <button
                    type="button"
                    onClick={handleCopyUrl}
                    className="inline-flex shrink-0 items-center gap-1 rounded-md bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade transition hover:bg-jade hover:text-white"
                  >
                    {copiedUrl ? <Check className="h-3 w-3" /> : <Copy className="h-3 w-3" />}
                    {copiedUrl ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        <div className="flex items-center justify-between border-t border-border-subtle bg-canvas/40 px-5 py-3.5">
          <div className="text-xs text-ink-muted">
            {tab === 'paste' && readyItems.length > 0 && (
              <span className="tabular-nums">
                Total to log:{' '}
                <strong className="font-semibold text-ink">
                  {formatCurrency(
                    readyItems.reduce((sum, i) => sum + (i.amount ?? 0), 0),
                    currencySymbol,
                  )}
                </strong>
              </span>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle bg-surface px-4 py-2 text-xs font-semibold text-ink-secondary transition hover:bg-surface-muted"
            >
              Close
            </button>
            {tab === 'paste' && (
              <button
                type="button"
                disabled={readyItems.length === 0}
                onClick={handleCommit}
                className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white transition hover:bg-jade-hover disabled:cursor-not-allowed disabled:opacity-45"
              >
                Record {readyItems.length} {readyItems.length === 1 ? 'Payment' : 'Payments'}
              </button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

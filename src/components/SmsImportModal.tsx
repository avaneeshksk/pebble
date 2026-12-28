import { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  CheckCircle2,
  KeyRound,
  MessageSquareText,
  RefreshCw,
  ShieldAlert,
  Smartphone,
  X,
} from 'lucide-react';
import { Loan, ParsedSmsCandidate } from '../types';
import { addDays, formatDisplayDate, getTodayISO } from '../lib/date';
import { computeLoanMetrics, formatCurrency, generateId } from '../lib/loanMath';
import {
  NativeAutoSyncState,
  NativeSmsItem,
  getNativeAutoSyncState,
  isAndroidNativeApp,
} from '../lib/nativeBridge';
import { parseSmsBatch } from '../lib/smsParser';

type SmsDateWindow = 'all' | 'last3' | 'today';

interface SmsImportModalProps {
  loans: Loan[];
  currencySymbol: string;
  globalCutoffTime?: string;
  initialText?: string;
  forcedLoanId?: string | null;
  onClose: () => void;
  onRequestNewLoanForExtra: (loan: Loan, extraAmount: number, date: string) => void;
  onRequestNewLoanFromSms?: (candidate: ParsedSmsCandidate) => void;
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
  globalCutoffTime,
  initialText = '',
  forcedLoanId = null,
  onClose,
  onRequestNewLoanForExtra,
  onRequestNewLoanFromSms,
  onCommitPayments,
}: SmsImportModalProps) {
  const isNative = isAndroidNativeApp();
  const [nativeState, setNativeState] = useState<NativeAutoSyncState | null>(() =>
    getNativeAutoSyncState(),
  );
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState('');
  const [showLog, setShowLog] = useState(false);

  const [rawText, setRawText] = useState(initialText);
  const [candidates, setCandidates] = useState<ParsedSmsCandidate[]>([]);
  const [dateWindow, setDateWindow] = useState<SmsDateWindow>('last3');

  const todayISO = getTodayISO();
  const threeDaysAgoISO = addDays(todayISO, -2);

  const activeLoans = useMemo(
    () => loans.filter((l) => l.status !== 'archived'),
    [loans],
  );

  // Hook into native Android callbacks for live permission updates & inbox scan results
  useEffect(() => {
    if (!isNative) return;
    window.__pebbleOnSyncState = (stateJson: string) => {
      try {
        setNativeState(JSON.parse(stateJson) as NativeAutoSyncState);
      } catch {
        // ignore
      }
    };
    window.__pebbleOnScanResult = (itemsJson: string) => {
      setScanning(false);
      setScanError('');
      try {
        const items = JSON.parse(itemsJson) as NativeSmsItem[];
        const converted: ParsedSmsCandidate[] = items.map((it) => {
          const confidence =
            it.confidence === 'high' || it.confidence === 'medium' || it.confidence === 'low'
              ? it.confidence
              : 'none';
          const direction =
            it.direction === 'credit' || it.direction === 'debit' ? it.direction : 'unknown';
          const matchedLoanId = forcedLoanId || it.matchedLoanId;
          return {
            id: generateId('nsms'),
            rawMessage: it.rawMessage,
            direction,
            amount: it.amount,
            date: it.date,
            dateFoundInMessage: true,
            ref: it.ref,
            senderHint: it.senderHint,
            vpaHint: it.vpaHint,
            extractedKeys: it.extractedKeys || [],
            matchedLoanId,
            matchConfidence: forcedLoanId ? 'high' : confidence,
            matchReason: forcedLoanId
              ? 'Selected for this loan'
              : it.senderAddress === 'slice'
                ? `slice alert · ${it.reason}`
                : it.reason,
            isDuplicate: it.isDuplicate,
            duplicateReason: it.isDuplicate ? 'Already logged' : '',
            selected: !it.isDuplicate && Boolean(matchedLoanId && it.amount && direction !== 'debit'),
          };
        });
        setCandidates(converted);
        if (converted.length === 0) {
          setScanError('No bank credit SMS or slice notifications found.');
        }
      } catch {
        setScanError('Could not read scanned alerts.');
      }
    };
    window.__pebbleOnScanError = (message: string) => {
      setScanning(false);
      setScanError(message || 'Scan failed.');
    };

    // Auto-run inbox + slice notification scan immediately when opening the modal inside Android.
    const current = getNativeAutoSyncState();
    setNativeState(current);
    if ((current?.hasSmsPermission || current?.hasNotificationListenerAccess) && !initialText.trim()) {
      setScanning(true);
      window.PebbleNative?.scanLast3DaysAsync();
    }

    return () => {
      delete window.__pebbleOnSyncState;
      delete window.__pebbleOnScanResult;
      delete window.__pebbleOnScanError;
    };
  }, [isNative, forcedLoanId, initialText]);

  // Parse pasted text (when user manually pastes messages)
  useEffect(() => {
    if (!rawText.trim()) {
      if (!isNative) setCandidates([]);
      return;
    }
    setCandidates(
      parseSmsBatch(rawText, loans, { forcedLoanId, todayISO, globalCutoffTime }),
    );
  }, [rawText, loans, forcedLoanId, todayISO, globalCutoffTime, isNative]);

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
    const updates: Array<{
      loanId: string;
      date: string;
      amount: number;
      ref: string;
      rawMessage: string;
      note: string;
      learnedKeys: string[];
    }> = [];

    for (const item of readyItems) {
      if (item.allocations && item.allocations.length >= 2) {
        const pendingAllocs = item.allocations.filter((a) => !a.isDuplicate);
        for (const alloc of pendingAllocs) {
          updates.push({
            loanId: alloc.loanId,
            date: item.date,
            amount: alloc.amount,
            ref: item.ref,
            rawMessage: item.rawMessage,
            note: `Split from ${formatCurrency(item.amount ?? alloc.amount, currencySymbol)} SMS`,
            learnedKeys: getNewKeysForLoan(alloc.loanId, item.extractedKeys),
          });
        }
      } else {
        updates.push({
          loanId: item.matchedLoanId!,
          date: item.date,
          amount: item.amount!,
          ref: item.ref,
          rawMessage: item.rawMessage,
          note: item.senderHint
            ? `SMS · ${item.senderHint}`
            : item.vpaHint
              ? `SMS · ${item.vpaHint}`
              : 'Bank SMS',
          learnedKeys: getNewKeysForLoan(item.matchedLoanId, item.extractedKeys),
        });
      }
    }

    if (updates.length === 0) return;
    onCommitPayments(updates);
    onClose();
  }

  function handleScanNow() {
    if (!window.PebbleNative) return;
    if (!nativeState?.hasSmsPermission && !nativeState?.hasNotificationListenerAccess) {
      window.PebbleNative.requestSmsPermissions();
      return;
    }
    setScanError('');
    setScanning(true);
    window.PebbleNative.scanLast3DaysAsync();
  }

  const supportsSliceListener = Boolean(isNative && window.PebbleNative?.openNotificationAccessSettings);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sms-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-4 py-3.5 sm:px-5">
          <div className="flex items-center gap-2.5">
            <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-jade-soft text-jade">
              <MessageSquareText className="h-4 w-4" />
            </span>
            <div>
              <h2 id="sms-modal-title" className="text-sm sm:text-base font-bold text-ink">
                {isNative ? 'SMS & slice Auto-Sync' : 'Check SMS & Bank Alerts'}
              </h2>
              <p className="text-[11px] text-ink-muted">
                {forcedLoan
                  ? `Assigning & learning keys for ${forcedLoan.borrowerName}`
                  : isNative
                    ? 'Auto-reads incoming credit SMS and slice payment notifications.'
                    : 'Paste bank/UPI credit SMS to match loans & learn sender keys.'}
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

        <div className="flex-1 space-y-3.5 overflow-y-auto p-4 sm:p-5 soft-scroll">
          {/* Native Android Auto-Sync Control Panel (replaces separate bottom tab!) */}
          {isNative && (
            <div className="rounded-xl border border-border-subtle bg-canvas/70 p-3.5 space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2 text-xs font-bold">
                  {nativeState?.hasSmsPermission ? (
                    <span className="inline-flex items-center gap-1.5 text-jade">
                      <CheckCircle2 className="h-4 w-4" /> SMS ON
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1.5 text-rose-accent">
                      <ShieldAlert className="h-4 w-4" /> SMS off
                    </span>
                  )}
                  {supportsSliceListener &&
                    (nativeState?.hasNotificationListenerAccess ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade">
                        <CheckCircle2 className="h-3 w-3" /> slice ON
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-0.5 text-[10px] font-semibold text-amber-accent">
                        slice off
                      </span>
                    ))}
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => window.PebbleNative?.openBatterySettings()}
                    className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[10px] font-semibold text-ink-secondary hover:text-ink"
                    title="Keep payment detection active in the background"
                  >
                    <BatteryCharging className="h-3 w-3" /> Keep active
                  </button>
                  <button
                    type="button"
                    onClick={() => setShowLog((prev) => !prev)}
                    className="rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[10px] font-semibold text-ink-secondary hover:text-ink"
                  >
                    Log ({nativeState?.activityLog?.length ?? 0})
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap gap-2">
                {!nativeState?.hasSmsPermission ? (
                  <button
                    type="button"
                    onClick={() => window.PebbleNative?.requestSmsPermissions()}
                    className="flex-1 rounded-xl bg-jade px-3 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
                  >
                    Allow SMS Reading
                  </button>
                ) : null}

                {supportsSliceListener && !nativeState?.hasNotificationListenerAccess ? (
                  <button
                    type="button"
                    onClick={() => window.PebbleNative?.openNotificationAccessSettings?.()}
                    className="flex-1 rounded-xl border border-jade/30 bg-jade-soft px-3 py-2 text-xs font-semibold text-jade hover:bg-jade hover:text-white"
                  >
                    Enable slice Alerts
                  </button>
                ) : null}

                <button
                  type="button"
                  disabled={scanning}
                  onClick={handleScanNow}
                  className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-jade px-3 py-2 text-xs font-semibold text-white hover:bg-jade-hover disabled:opacity-60"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? 'Scanning...' : 'Scan SMS & slice'}
                </button>
              </div>

              {showLog && (
                <div className="rounded-lg border border-border-subtle bg-surface p-2.5 text-[10px] font-mono text-ink-secondary max-h-32 overflow-y-auto soft-scroll">
                  {nativeState?.activityLog && nativeState.activityLog.length > 0 ? (
                    <ul className="space-y-1">
                      {nativeState.activityLog.map((line, i) => (
                        <li key={i}>{line}</li>
                      ))}
                    </ul>
                  ) : (
                    <span>No background SMS events yet.</span>
                  )}
                </div>
              )}

              {scanError && (
                <p className="text-[11px] font-medium text-ink-muted">{scanError}</p>
              )}
            </div>
          )}

          {/* Last 3 days unpaid check */}
          {candidates.length === 0 && last3DaysGaps.length > 0 && (
            <div className="rounded-xl border border-border-subtle bg-canvas/60 p-3">
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-bold text-ink">
                  Last 3 Days Pending ({formatDisplayDate(threeDaysAgoISO, { omitYear: true })} –{' '}
                  {formatDisplayDate(todayISO, { omitYear: true })})
                </h3>
                <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[10px] font-semibold text-amber-accent tabular-nums">
                  {last3DaysGaps.length} due
                </span>
              </div>
              <ul className="mt-2 divide-y divide-border-subtle rounded-lg border border-border-subtle bg-surface">
                {last3DaysGaps.slice(0, 6).map((gap) => (
                  <li
                    key={`${gap.loan.id}_${gap.date}`}
                    className="flex items-center justify-between gap-2 px-3 py-1.5 text-xs"
                  >
                    <div className="min-w-0 truncate">
                      <span className="font-semibold text-ink">{gap.loan.borrowerName}</span>
                      <span className="ml-2 text-[10px] text-ink-muted">
                        {gap.date === todayISO
                          ? 'Today'
                          : formatDisplayDate(gap.date, { omitYear: true })}
                      </span>
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-semibold tabular-nums ${
                        gap.status === 'missed'
                          ? 'bg-rose-soft text-rose-accent'
                          : 'bg-amber-soft text-amber-accent'
                      }`}
                    >
                      {formatCurrency(gap.amountDue, currencySymbol)}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Parsed SMS Preview List */}
          {candidates.length > 0 && (
            <div className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-1.5 text-xs">
                  <span className="font-bold text-ink">
                    {visibleCandidates.length} SMS
                  </span>
                  <span className="rounded-full bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade">
                    {readyItems.length} ready
                  </span>
                  {duplicateCount > 0 && (
                    <span className="rounded-full bg-amber-soft px-2 py-0.5 text-[10px] font-semibold text-amber-accent">
                      {duplicateCount} logged
                    </span>
                  )}
                </div>

                <div className="flex rounded-lg bg-surface-muted p-0.5 text-[10px] font-semibold">
                  {(
                    [
                      ['last3', 'Last 3d'],
                      ['today', 'Today'],
                      ['all', 'All'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDateWindow(key)}
                      className={`rounded-md px-2 py-1 transition ${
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

              <ul className="space-y-2">
                {visibleCandidates.map((item) => {
                  const isDebit = item.direction === 'debit';
                  const newKeys = getNewKeysForLoan(item.matchedLoanId, item.extractedKeys);
                  return (
                    <li
                      key={item.id}
                      className={`rounded-xl border p-3 transition ${
                        item.selected
                          ? 'border-jade/35 bg-jade-soft/18'
                          : isDebit || item.isDuplicate
                            ? 'border-border-subtle bg-surface-muted/45 opacity-75'
                            : 'border-border-subtle bg-surface'
                      }`}
                    >
                      <div className="flex items-start gap-2.5">
                        <input
                          type="checkbox"
                          checked={item.selected}
                          onChange={(e) =>
                            updateCandidate(item.id, { selected: e.target.checked })
                          }
                          className="mt-1 h-4 w-4 rounded accent-jade"
                          aria-label="Include this transaction"
                        />

                        <div className="min-w-0 flex-1 space-y-2">
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px] font-semibold">
                            {item.isDuplicate && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-amber-soft px-2 py-0.5 text-amber-accent">
                                <AlertTriangle className="h-2.5 w-2.5" /> {item.duplicateReason}
                              </span>
                            )}
                            {item.matchConfidence === 'high' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-jade-soft px-2 py-0.5 text-jade">
                                <CheckCircle2 className="h-2.5 w-2.5" /> {item.matchReason}
                              </span>
                            )}
                            {item.matchConfidence === 'medium' && (
                              <span className="rounded-full bg-indigo-soft px-2 py-0.5 text-indigo-accent">
                                {item.matchReason}
                              </span>
                            )}
                            {item.matchConfidence === 'none' && !isDebit && (
                              <span className="rounded-full bg-surface-muted px-2 py-0.5 text-ink-muted">
                                Unmatched — assign to learn key
                              </span>
                            )}
                            {!isDebit && newKeys.length > 0 && (
                              <span className="inline-flex items-center gap-1 rounded-full border border-jade/25 bg-surface px-1.5 py-0.5 font-mono text-[9px] text-jade">
                                <KeyRound className="h-2.5 w-2.5" />
                                Learn: {newKeys[0]}
                              </span>
                            )}
                          </div>

                          <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-12">
                            <select
                              value={item.matchedLoanId ?? ''}
                              onChange={(e) => {
                                if (e.target.value === '__new_loan__') {
                                  if (onRequestNewLoanFromSms) {
                                    onClose();
                                    onRequestNewLoanFromSms(item);
                                  }
                                  return;
                                }
                                const loanId = e.target.value || null;
                                updateCandidate(item.id, {
                                  matchedLoanId: loanId,
                                  selected: Boolean(loanId && item.amount && !isDebit),
                                });
                              }}
                              className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-xs font-medium text-ink outline-none focus:border-jade sm:col-span-5"
                            >
                              <option value="">— Select loan —</option>
                              {onRequestNewLoanFromSms && !isDebit && (
                                <option value="__new_loan__">+ New Loan</option>
                              )}
                              {activeLoans.map((loan) => (
                                <option key={loan.id} value={loan.id}>
                                  {loan.borrowerName} (
                                  {formatCurrency(loan.dailyInstallment, currencySymbol)}/d)
                                </option>
                              ))}
                            </select>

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
                              className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-xs font-semibold text-ink tabular-nums outline-none focus:border-jade sm:col-span-3"
                            />

                            <input
                              type="date"
                              value={item.date}
                              onChange={(e) =>
                                updateCandidate(item.id, { date: e.target.value })
                              }
                              className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-xs text-ink outline-none focus:border-jade sm:col-span-4"
                            />
                          </div>

                          <p
                            className="truncate font-mono text-[10px] text-ink-muted"
                            title={item.rawMessage}
                          >
                            {item.rawMessage}
                          </p>

                          {/* Consolidated multi-loan split preview */}
                          {item.allocations && item.allocations.length >= 2 && (
                            <div className="flex flex-wrap items-center gap-1.5 rounded-lg bg-jade-soft/45 px-2.5 py-1.5 text-[10px] text-ink">
                              <span className="font-bold text-jade">Auto-split:</span>
                              {item.allocations.map((alloc) => (
                                <span
                                  key={alloc.loanId}
                                  className={`rounded px-1.5 py-0.5 font-semibold tabular-nums ${
                                    alloc.isDuplicate
                                      ? 'bg-surface-muted text-ink-muted line-through'
                                      : 'bg-surface text-ink shadow-2xs'
                                  }`}
                                >
                                  {formatCurrency(alloc.amount, currencySymbol)} → {alloc.borrowerName}
                                </span>
                              ))}
                            </div>
                          )}

                          {/* Extra payment than installment -> New loan prompt */}
                          {!isDebit &&
                            !item.allocations &&
                            item.extraAmount &&
                            item.extraAmount > 0 &&
                            item.matchedLoanId &&
                            (() => {
                              const matchedLoan = loans.find((l) => l.id === item.matchedLoanId);
                              if (!matchedLoan) return null;
                              return (
                                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-200 bg-amber-soft/45 px-2.5 py-1.5 text-[11px] text-ink">
                                  <span>
                                    <strong>
                                      {formatCurrency(item.extraAmount, currencySymbol)} extra
                                    </strong>{' '}
                                    from {matchedLoan.borrowerName} — new loan granted?
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      onClose();
                                      onRequestNewLoanForExtra(
                                        matchedLoan,
                                        item.extraAmount!,
                                        item.date,
                                      );
                                    }}
                                    className="rounded-md bg-amber-accent px-2 py-0.5 text-[10px] font-semibold text-white hover:opacity-90"
                                  >
                                    Add Loan
                                  </button>
                                </div>
                              );
                            })()}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </div>
          )}

          {/* Manual Paste Box (always available as fallback on web & Android) */}
          <div className={isNative ? 'border-t border-border-subtle pt-3' : ''}>
            <label className="flex items-center justify-between text-[11px] font-semibold text-ink-secondary">
              <span>{isNative ? 'Or paste an SMS manually' : 'Paste bank / UPI SMS text'}</span>
              {rawText && (
                <button
                  type="button"
                  onClick={() => setRawText('')}
                  className="font-medium text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </label>
            <textarea
              rows={isNative ? 2 : 4}
              value={rawText}
              onChange={(e) => setRawText(e.target.value)}
              placeholder="Paste one or more bank credit SMS alerts (blank line between messages)..."
              className="mt-1.5 w-full rounded-xl border border-border-subtle bg-canvas/40 p-2.5 font-mono text-[11px] leading-relaxed text-ink outline-none transition focus:border-jade focus:bg-surface focus:ring-2 focus:ring-jade/15"
            />
            {!isNative && (
              <p className="mt-2 inline-flex items-start gap-1.5 text-[10px] text-ink-muted">
                <Smartphone className="h-3.5 w-3.5 shrink-0 mt-0.5 text-jade" />
                Tip: Use the Pebble mobile app to automatically detect incoming payment SMS alerts.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center justify-between border-t border-border-subtle bg-canvas/40 px-4 py-3 sm:px-5">
          <div className="text-xs text-ink-muted tabular-nums">
            {readyItems.length > 0 && (
              <>
                Total:{' '}
                <strong className="font-semibold text-ink">
                  {formatCurrency(
                    readyItems.reduce((sum, i) => sum + (i.amount ?? 0), 0),
                    currencySymbol,
                  )}
                </strong>
              </>
            )}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle bg-surface px-3.5 py-2 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
            >
              Close
            </button>
            <button
              type="button"
              disabled={readyItems.length === 0}
              onClick={handleCommit}
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              Record {readyItems.length}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

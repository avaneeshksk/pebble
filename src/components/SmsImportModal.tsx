import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BatteryCharging,
  Check,
  ChevronDown,
  MessageSquareText,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { Loan, ParsedSmsCandidate } from '../types';
import { formatDisplayDate, getTodayISO } from '../lib/date';
import { computeLoanMetrics, formatCurrency, generateId, round2 } from '../lib/loanMath';
import {
  NativeAutoSyncState,
  NativeSmsItem,
  getNativeAutoSyncState,
  isAndroidNativeApp,
  isSliceSourceItem,
  readSavedScanFrom,
  saveScanFrom,
  triggerNativeSmsScan,
} from '../lib/nativeBridge';
import {
  computeGroupAllocations,
  extractPayerLinkKeys,
  extractSenderKeysFromMessage,
  findLoggedSplitEntriesForAlert,
  getBorrowerActiveLoans,
  isDuplicateOnLoan,
  mergeKeywords,
  parseSmsBatch,
} from '../lib/smsParser';
import { CustomSelect, CustomSelectOption } from './CustomSelect';

type SmsDateWindow = 'today' | 'all';
type AlertOrigin = 'SMS' | 'APP';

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
  const [showPaste, setShowPaste] = useState(() => !isNative || Boolean(initialText.trim()));

  const [rawText, setRawText] = useState(initialText);
  const [candidates, setCandidates] = useState<ParsedSmsCandidate[]>([]);
  const [alertOrigins, setAlertOrigins] = useState<Record<string, AlertOrigin>>({});
  const [dateWindow, setDateWindow] = useState<SmsDateWindow>('all');
  const [scanFromDate, setScanFromDate] = useState<string>(() => readSavedScanFrom());
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());
  const [manualSplits, setManualSplits] = useState<
    Record<string, Array<{ id: string; loanId: string; amountStr: string }>>
  >({});
  const initialScanFromRef = useRef(scanFromDate);
  const scanFromDateRef = useRef(scanFromDate);
  scanFromDateRef.current = scanFromDate;
  const loansRef = useRef(loans);
  loansRef.current = loans;

  function toggleExpanded(id: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  const todayISO = getTodayISO();

  const activeLoans = useMemo(
    () => loans.filter((l) => l.status !== 'archived'),
    [loans],
  );

  // Hook into native Android callbacks for live permission updates & inbox/slice scan results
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
        const rawItems = JSON.parse(itemsJson) as NativeSmsItem[];
        const minDate = scanFromDateRef.current;
        const currentLoans = loansRef.current;
        const sliceItems = rawItems.filter(
          (it) => isSliceSourceItem(it) && (!minDate || it.date >= minDate),
        );
        const origins: Record<string, AlertOrigin> = {};
        const converted: ParsedSmsCandidate[] = sliceItems.map((it) => {
          const confidence =
            it.confidence === 'high' || it.confidence === 'medium' || it.confidence === 'low'
              ? it.confidence
              : 'none';
          const direction =
            it.direction === 'credit' || it.direction === 'debit' ? it.direction : 'unknown';
          const isAppNotif = (it.senderAddress || '').trim().toLowerCase() === 'slice';
          const id = generateId('nsms');
          origins[id] = isAppNotif ? 'APP' : 'SMS';

          const extractedKeys = mergeKeywords(
            it.extractedKeys || [],
            extractSenderKeysFromMessage(it.rawMessage),
          );

          let matchedLoanId = forcedLoanId || it.matchedLoanId;
          let matchConfidence: ParsedSmsCandidate['matchConfidence'] = forcedLoanId
            ? 'high'
            : confidence;
          let matchReason = forcedLoanId ? 'Selected' : isAppNotif ? 'APP' : it.reason;
          let isDuplicate = it.isDuplicate;
          let duplicateReason = it.isDuplicate ? 'Logged' : '';
          let allocations: ParsedSmsCandidate['allocations'];
          let extraAmount: number | undefined;

          if (direction !== 'debit') {
            // 1. Ground-truth check: was this exact alert already split & logged across 2+ loans?
            const existingSplitHits = findLoggedSplitEntriesForAlert(
              { date: it.date, amount: it.amount, ref: it.ref, rawMessage: it.rawMessage },
              currentLoans,
            );
            if (existingSplitHits.length >= 2) {
              allocations = existingSplitHits;
              matchedLoanId = existingSplitHits[0].loanId;
              matchConfidence = 'high';
              isDuplicate = true;
              duplicateReason = 'Logged';
            } else if (!forcedLoanId && matchedLoanId && it.amount && it.amount > 0) {
              // 2. Preview exact (e.g. 1600 -> 600 + 1000) or partial waterfall split (e.g. 1200 -> 600 + 600)
              const anchor = currentLoans.find((l) => l.id === matchedLoanId);
              if (anchor) {
                const group = getBorrowerActiveLoans(anchor, currentLoans);
                const splitAllocs = computeGroupAllocations(it.amount, group);
                if (splitAllocs) {
                  allocations = splitAllocs.map(({ loan: sl, amount: allocAmt }) => ({
                    loanId: sl.id,
                    borrowerName: sl.borrowerName,
                    dailyInstallment: sl.dailyInstallment,
                    amount: allocAmt,
                    isDuplicate: isDuplicateOnLoan(sl, it.date, allocAmt, it.ref),
                  }));
                  const allDup = allocations.every((a) => a.isDuplicate);
                  isDuplicate = allDup;
                  duplicateReason = allDup ? 'Logged' : '';
                  matchedLoanId = splitAllocs[0].loan.id;
                  matchConfidence = 'high';
                  matchReason = `Split (${splitAllocs.map((s) => s.amount).join(' + ')})`;
                } else {
                  const groupDailySum = round2(group.reduce((s, l) => s + l.dailyInstallment, 0));
                  if (it.amount > groupDailySum + 1) {
                    extraAmount = round2(it.amount - groupDailySum);
                  }
                }
              }
            }
          }

          return {
            id,
            rawMessage: it.rawMessage,
            direction,
            amount: it.amount,
            date: it.date,
            dateFoundInMessage: true,
            ref: it.ref,
            senderHint: it.senderHint,
            vpaHint: it.vpaHint,
            extractedKeys,
            matchedLoanId,
            matchConfidence,
            matchReason,
            allocations,
            extraAmount,
            isDuplicate,
            duplicateReason,
            selected: !isDuplicate && Boolean(matchedLoanId && it.amount && direction !== 'debit'),
          };
        });
        setAlertOrigins(origins);
        setCandidates(converted);
        if (converted.length === 0) {
          setScanError('No slice SMS or app alerts found.');
        }
      } catch {
        setScanError('Could not read scanned alerts.');
      }
    };
    window.__pebbleOnScanError = (message: string) => {
      setScanning(false);
      setScanError(message || 'Scan failed.');
    };

    // Auto-run scan immediately when opening inside Android (no 3-day cap when scanFromDate is empty).
    const current = getNativeAutoSyncState();
    setNativeState(current);
    if ((current?.hasSmsPermission || current?.hasNotificationListenerAccess) && !initialText.trim()) {
      setScanning(true);
      triggerNativeSmsScan(initialScanFromRef.current);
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
      if (!isNative) {
        setCandidates([]);
        setAlertOrigins({});
      }
      return;
    }
    setAlertOrigins({});
    setCandidates(
      parseSmsBatch(rawText, loans, { forcedLoanId, todayISO, globalCutoffTime }),
    );
  }, [rawText, loans, forcedLoanId, todayISO, globalCutoffTime, isNative]);

  const pendingLast3Count = useMemo(() => {
    let count = 0;
    const targetLoans = forcedLoanId
      ? activeLoans.filter((l) => l.id === forcedLoanId)
      : activeLoans;
    for (const loan of targetLoans) {
      if (loan.status === 'completed') continue;
      const metrics = computeLoanMetrics(loan, todayISO);
      if (metrics.isCompletedByPayment) continue;
      for (const row of metrics.ledger.slice(0, 3)) {
        if (row.status === 'missed' || row.status === 'pending' || row.status === 'partial') {
          count += 1;
        }
      }
    }
    return count;
  }, [activeLoans, forcedLoanId, todayISO]);

  const forcedLoan = forcedLoanId ? loans.find((l) => l.id === forcedLoanId) : null;

  const visibleCandidates = useMemo(() => {
    if (dateWindow === 'today') return candidates.filter((c) => c.date === todayISO);
    return candidates;
  }, [candidates, dateWindow, todayISO]);

  function getSplitValidation(item: ParsedSmsCandidate) {
    const rows = manualSplits[item.id];
    if (!rows) return null;
    const sum = round2(
      rows.reduce((acc, r) => {
        const val = Number.parseFloat(r.amountStr);
        return acc + (Number.isFinite(val) && val > 0 ? val : 0);
      }, 0),
    );
    const total = item.amount ?? 0;
    const remaining = round2(total - sum);
    const ids = rows.map((r) => r.loanId).filter(Boolean);
    const hasDuplicates = new Set(ids).size !== ids.length;
    const allFilled = rows.every((r) => {
      const val = Number.parseFloat(r.amountStr);
      return Boolean(r.loanId) && Number.isFinite(val) && val > 0;
    });
    const valid =
      rows.length >= 2 && total > 0 && allFilled && !hasDuplicates && Math.abs(remaining) < 0.01;
    return { rows, sum, remaining, hasDuplicates, valid };
  }

  function startOrAddSplitRow(item: ParsedSmsCandidate) {
    const total = item.amount ?? 0;
    setManualSplits((prev) => {
      const existing = prev[item.id];
      if (existing && existing.length >= 2) {
        const usedIds = new Set(existing.map((r) => r.loanId).filter(Boolean));
        const usedSum = round2(
          existing.reduce((s, r) => {
            const v = Number.parseFloat(r.amountStr);
            return s + (Number.isFinite(v) && v > 0 ? v : 0);
          }, 0),
        );
        const rem = total > 0 ? round2(Math.max(0, total - usedSum)) : 0;
        const exactNext =
          rem > 0
            ? activeLoans.find(
                (l) => !usedIds.has(l.id) && Math.abs(l.dailyInstallment - rem) < 0.01,
              )
            : undefined;
        return {
          ...prev,
          [item.id]: [
            ...existing,
            {
              id: generateId('spl'),
              loanId: exactNext?.id ?? '',
              amountStr: rem > 0 ? String(rem) : '',
            },
          ],
        };
      }

      if (item.allocations && item.allocations.length >= 2) {
        const seeded = item.allocations.map((a) => ({
          id: generateId('spl'),
          loanId: a.loanId,
          amountStr: String(a.amount),
        }));
        const usedIds = new Set(seeded.map((r) => r.loanId));
        if (activeLoans.some((l) => !usedIds.has(l.id))) {
          seeded.push({ id: generateId('spl'), loanId: '', amountStr: '' });
        }
        return { ...prev, [item.id]: seeded };
      }

      const firstLoan = item.matchedLoanId
        ? activeLoans.find((l) => l.id === item.matchedLoanId)
        : undefined;
      const firstAmt =
        firstLoan && total > firstLoan.dailyInstallment
          ? round2(firstLoan.dailyInstallment)
          : total > 0
            ? round2(total / 2)
            : 0;
      const rem = total > 0 ? round2(Math.max(0, total - firstAmt)) : 0;
      const exactSecond =
        rem > 0
          ? activeLoans.find(
              (l) => l.id !== item.matchedLoanId && Math.abs(l.dailyInstallment - rem) < 0.01,
            )
          : undefined;

      return {
        ...prev,
        [item.id]: [
          {
            id: generateId('spl'),
            loanId: item.matchedLoanId ?? '',
            amountStr: firstAmt > 0 ? String(firstAmt) : '',
          },
          {
            id: generateId('spl'),
            loanId: exactSecond?.id ?? '',
            amountStr: rem > 0 ? String(rem) : '',
          },
        ],
      };
    });
    updateCandidate(item.id, { selected: true, allocations: undefined });
  }

  function updateSplitRow(
    itemId: string,
    rowId: string,
    patch: { loanId?: string; amountStr?: string },
  ) {
    setManualSplits((prev) => {
      const rows = prev[itemId];
      if (!rows) return prev;
      return {
        ...prev,
        [itemId]: rows.map((r) => (r.id === rowId ? { ...r, ...patch } : r)),
      };
    });
  }

  function removeSplitRow(itemId: string, rowId: string) {
    const rows = manualSplits[itemId];
    if (!rows) return;
    const nextRows = rows.filter((r) => r.id !== rowId);
    if (nextRows.length <= 1) {
      const keptLoanId = nextRows[0]?.loanId || null;
      setManualSplits((prev) => {
        const copy = { ...prev };
        delete copy[itemId];
        return copy;
      });
      updateCandidate(itemId, {
        matchedLoanId: keptLoanId,
        allocations: undefined,
        selected: Boolean(keptLoanId),
      });
      return;
    }
    setManualSplits((prev) => ({ ...prev, [itemId]: nextRows }));
  }

  const readyItems = visibleCandidates.filter((c) => {
    if (!c.selected || c.amount === null || c.amount <= 0) return false;
    const splitInfo = getSplitValidation(c);
    if (splitInfo) return splitInfo.valid;
    return Boolean(c.matchedLoanId);
  });
  const readyTotal = readyItems.reduce((sum, i) => sum + (i.amount ?? 0), 0);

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
      const tag = alertOrigins[item.id] === 'APP' ? 'slice' : 'UPI';
      const baseKeys = mergeKeywords(
        item.extractedKeys || [],
        extractSenderKeysFromMessage(item.rawMessage),
      );
      const customRows = manualSplits[item.id];
      if (customRows && customRows.length >= 2) {
        const splitInfo = getSplitValidation(item);
        if (!splitInfo?.valid) continue;
        // Propagate payer-identifying keys from any partner loan in the split (e.g. "rohit kumar")
        // so all split loans share the same key even if the message wording varies.
        const rawLower = item.rawMessage.toLowerCase();
        const partnerKeys: string[] = [];
        for (const r of customRows) {
          const loan = loans.find((l) => l.id === r.loanId);
          if (!loan) continue;
          const matchingExisting = extractPayerLinkKeys(loan, []).filter((k) =>
            rawLower.includes(k.trim().toLowerCase()),
          );
          partnerKeys.push(...matchingExisting);
        }
        const sharedKeys = mergeKeywords(baseKeys, partnerKeys);
        for (const row of customRows) {
          const splitAmt = round2(Number.parseFloat(row.amountStr));
          updates.push({
            loanId: row.loanId,
            date: item.date,
            amount: splitAmt,
            ref: item.ref,
            rawMessage: item.rawMessage,
            note: `Split from ${formatCurrency(item.amount ?? splitAmt, currencySymbol)} ${tag}`,
            learnedKeys: getNewKeysForLoan(row.loanId, sharedKeys),
          });
        }
      } else if (item.allocations && item.allocations.length >= 2) {
        const pendingAllocs = item.allocations.filter((a) => !a.isDuplicate);
        for (const alloc of pendingAllocs) {
          updates.push({
            loanId: alloc.loanId,
            date: item.date,
            amount: alloc.amount,
            ref: item.ref,
            rawMessage: item.rawMessage,
            note: `Split from ${formatCurrency(item.amount ?? alloc.amount, currencySymbol)} ${tag}`,
            learnedKeys: getNewKeysForLoan(alloc.loanId, baseKeys),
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
            ? `${tag} · ${item.senderHint}`
            : item.vpaHint
              ? `${tag} · ${item.vpaHint}`
              : tag,
          learnedKeys: getNewKeysForLoan(item.matchedLoanId, baseKeys),
        });
      }
    }

    if (updates.length === 0) return;
    onCommitPayments(updates);
    onClose();
  }

  function handleScanNow(overrideFrom?: string) {
    if (!window.PebbleNative) return;
    if (!nativeState?.hasSmsPermission && !nativeState?.hasNotificationListenerAccess) {
      window.PebbleNative.requestSmsPermissions();
      return;
    }
    const targetFrom = overrideFrom !== undefined ? overrideFrom : scanFromDate;
    setScanError('');
    setScanning(true);
    setDateWindow('all');
    triggerNativeSmsScan(targetFrom);
  }

  function handleScanFromChange(nextDate: string) {
    setScanFromDate(nextDate);
    saveScanFrom(nextDate);
    if (isNative && (nativeState?.hasSmsPermission || nativeState?.hasNotificationListenerAccess)) {
      handleScanNow(nextDate);
    }
  }

  const supportsSliceListener = Boolean(isNative && window.PebbleNative?.openNotificationAccessSettings);
  const missingSms = Boolean(isNative && !nativeState?.hasSmsPermission);
  const missingSlice = Boolean(supportsSliceListener && !nativeState?.hasNotificationListenerAccess);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="sms-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[88vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Clean compact header */}
        <div className="flex items-center justify-between gap-2 border-b border-border-subtle px-4 py-3">
          <div className="flex min-w-0 items-center gap-2">
            <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-jade-soft text-jade">
              <MessageSquareText className="h-3.5 w-3.5" />
            </span>
            <h2 id="sms-modal-title" className="truncate text-sm font-bold text-ink">
              {forcedLoan ? forcedLoan.borrowerName : 'Alerts'}
            </h2>
            {isNative && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    if (missingSms) window.PebbleNative?.requestSmsPermissions();
                  }}
                  className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition ${
                    missingSms
                      ? 'bg-rose-soft text-rose-accent hover:opacity-85'
                      : 'bg-jade-soft/70 text-jade'
                  }`}
                  title={missingSms ? 'Tap to allow SMS reading' : 'SMS auto-read active'}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${missingSms ? 'bg-rose-accent' : 'bg-jade'}`}
                  />
                  SMS
                </button>
                {supportsSliceListener && (
                  <button
                    type="button"
                    onClick={() => {
                      if (missingSlice) window.PebbleNative?.openNotificationAccessSettings?.();
                    }}
                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-semibold transition ${
                      missingSlice
                        ? 'bg-amber-soft text-amber-accent hover:opacity-85'
                        : 'bg-jade-soft/70 text-jade'
                    }`}
                    title={
                      missingSlice
                        ? 'Tap to enable slice notification access'
                        : 'slice notification listener active'
                    }
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full ${
                        missingSlice ? 'bg-amber-accent' : 'bg-jade'
                      }`}
                    />
                    slice
                  </button>
                )}
              </div>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-1">
            {isNative && (
              <button
                type="button"
                disabled={scanning}
                onClick={() => handleScanNow()}
                className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1 text-[11px] font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-55"
              >
                <RefreshCw className={`h-3 w-3 ${scanning ? 'animate-spin' : ''}`} />
                {scanning ? 'Scanning' : 'Scan'}
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg p-1.5 text-ink-muted transition hover:bg-surface-muted hover:text-ink"
              aria-label="Close modal"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="flex-1 space-y-3 overflow-y-auto px-4 py-3 soft-scroll">
          {/* Permission prompt strip — only rendered if a permission is actually off */}
          {(missingSms || missingSlice) && (
            <div className="flex flex-wrap items-center gap-2 rounded-xl bg-amber-soft/60 px-3 py-2 text-[11px] text-ink">
              <span className="flex-1 min-w-[140px]">Enable access for auto-detection:</span>
              {missingSms && (
                <button
                  type="button"
                  onClick={() => window.PebbleNative?.requestSmsPermissions()}
                  className="rounded-lg bg-jade px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-jade-hover"
                >
                  Allow SMS
                </button>
              )}
              {missingSlice && (
                <button
                  type="button"
                  onClick={() => window.PebbleNative?.openNotificationAccessSettings?.()}
                  className="rounded-lg bg-amber-accent px-2.5 py-1 text-[11px] font-semibold text-white hover:opacity-90"
                >
                  Enable slice
                </button>
              )}
            </div>
          )}

          {/* Slim filter + scan-from date + tool row */}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              {candidates.length > 0 ? (
                <div className="flex rounded-lg bg-surface-muted p-0.5 text-[10px] font-semibold">
                  {(
                    [
                      ['today', 'Today'],
                      ['all', 'All'],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDateWindow(key)}
                      className={`rounded-md px-2.5 py-0.5 transition ${
                        dateWindow === key
                          ? 'bg-surface text-ink shadow-xs'
                          : 'text-ink-secondary hover:text-ink'
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              ) : (
                <span className="text-[11px] text-ink-muted">
                  {scanning
                    ? 'Scanning alerts...'
                    : scanError
                      ? scanError
                      : pendingLast3Count > 0
                        ? `${pendingLast3Count} due recently`
                        : 'No new alerts'}
                </span>
              )}

              {isNative && (
                <label className="inline-flex items-center gap-1 rounded-lg border border-border-subtle bg-canvas/60 px-2 py-0.5 text-[10px] font-medium text-ink-muted">
                  <span>From</span>
                  <input
                    type="date"
                    value={scanFromDate}
                    max={todayISO}
                    onChange={(e) => handleScanFromChange(e.target.value)}
                    className="bg-transparent text-[10px] font-semibold text-ink outline-none"
                    aria-label="Scan messages from date"
                  />
                  {scanFromDate && (
                    <button
                      type="button"
                      onClick={() => handleScanFromChange('')}
                      className="rounded text-ink-muted hover:text-ink"
                      title="Scan all dates"
                      aria-label="Clear scan start date"
                    >
                      <X className="h-2.5 w-2.5" />
                    </button>
                  )}
                </label>
              )}
            </div>

            <div className="flex items-center gap-2 text-[11px] font-semibold">
              <button
                type="button"
                onClick={() => setShowPaste((prev) => !prev)}
                className={`transition ${showPaste ? 'text-jade' : 'text-ink-muted hover:text-ink'}`}
              >
                Paste
              </button>
              {isNative && (
                <button
                  type="button"
                  onClick={() => setShowLog((prev) => !prev)}
                  className={`transition ${showLog ? 'text-jade' : 'text-ink-muted hover:text-ink'}`}
                >
                  Log{nativeState?.activityLog?.length ? ` (${nativeState.activityLog.length})` : ''}
                </button>
              )}
            </div>
          </div>

          {/* Collapsible activity log (Android only) */}
          {isNative && showLog && (
            <div className="rounded-xl border border-border-subtle bg-canvas/70 p-2.5 space-y-2">
              <div className="flex items-center justify-between text-[10px] font-semibold text-ink-muted">
                <span>Recent background events</span>
                <button
                  type="button"
                  onClick={() => window.PebbleNative?.openBatterySettings()}
                  className="inline-flex items-center gap-1 text-ink-secondary hover:text-ink"
                >
                  <BatteryCharging className="h-3 w-3" /> Battery settings
                </button>
              </div>
              <div className="max-h-28 overflow-y-auto font-mono text-[10px] text-ink-secondary soft-scroll">
                {nativeState?.activityLog && nativeState.activityLog.length > 0 ? (
                  <ul className="space-y-1">
                    {nativeState.activityLog.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                ) : (
                  <span>No events recorded yet.</span>
                )}
              </div>
            </div>
          )}

          {/* Collapsible manual paste */}
          {showPaste && (
            <div className="relative">
              <textarea
                rows={isNative ? 2 : 3}
                value={rawText}
                onChange={(e) => setRawText(e.target.value)}
                placeholder="Paste bank or UPI credit alert text..."
                className="w-full rounded-xl border border-border-subtle bg-canvas/40 p-2.5 text-xs leading-relaxed text-ink outline-none transition focus:border-jade focus:bg-surface focus:ring-2 focus:ring-jade/15"
              />
              {rawText && (
                <button
                  type="button"
                  onClick={() => setRawText('')}
                  className="absolute right-2 top-2 rounded bg-surface px-1.5 py-0.5 text-[10px] font-semibold text-ink-muted hover:text-ink"
                >
                  Clear
                </button>
              )}
            </div>
          )}

          {/* Minimalistic Alert List */}
          {visibleCandidates.length > 0 && (
            <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-surface">
              {visibleCandidates.map((item) => {
                const isDebit = item.direction === 'debit';
                const origin: AlertOrigin = alertOrigins[item.id] ?? 'SMS';
                const isExpanded = expandedIds.has(item.id);
                const senderLabel =
                  item.senderHint ||
                  item.vpaHint ||
                  (origin === 'APP' ? 'slice' : isDebit ? 'Debit' : 'Credit');
                const amtText =
                  item.amount !== null
                    ? formatCurrency(item.amount, currencySymbol)
                    : `${currencySymbol}—`;

                const loanOptions: CustomSelectOption[] = [
                  { value: '', label: 'Assign loan...' },
                  ...(onRequestNewLoanFromSms && !isDebit
                    ? [
                        {
                          value: '__new_loan__',
                          label: '+ New Loan',
                          badge: 'New',
                          badgeTone: 'jade' as const,
                        },
                      ]
                    : []),
                  ...activeLoans.map(
                    (loan): CustomSelectOption => ({
                      value: loan.id,
                      label: `${loan.borrowerName} · ${formatCurrency(loan.dailyInstallment, currencySymbol)}/d`,
                    }),
                  ),
                ];

                return (
                  <li
                    key={item.id}
                    className={`px-3 py-2 transition ${
                      item.selected
                        ? 'bg-jade-soft/20'
                        : isDebit || item.isDuplicate
                          ? 'bg-surface-muted/35 opacity-75'
                          : 'bg-surface'
                    }`}
                  >
                    <div className="flex items-start gap-2">
                      <input
                        type="checkbox"
                        checked={item.selected}
                        onChange={(e) =>
                          updateCandidate(item.id, { selected: e.target.checked })
                        }
                        className="mt-1 h-4 w-4 shrink-0 rounded accent-jade"
                        aria-label="Include this transaction"
                      />

                      <div className="min-w-0 flex-1 space-y-1.5">
                        {/* Row 1: Compact summary + badges + expand toggle */}
                        <button
                          type="button"
                          onClick={() => toggleExpanded(item.id)}
                          aria-expanded={isExpanded}
                          className="flex w-full items-center justify-between gap-2 text-left"
                        >
                          <div className="flex min-w-0 items-baseline gap-1.5 text-[11px]">
                            <span className="shrink-0 text-xs font-bold text-ink tabular-nums">
                              {amtText}
                            </span>
                            <span className="shrink-0 text-ink-muted tabular-nums">
                              {formatDisplayDate(item.date, { omitYear: true })}
                            </span>
                            <span className="truncate font-medium text-ink-secondary">
                              {senderLabel}
                            </span>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            <span
                              className={`rounded-full px-1.5 py-px text-[9px] font-bold ${
                                origin === 'APP'
                                  ? 'bg-indigo-soft text-indigo-accent'
                                  : 'bg-surface-muted text-ink-secondary'
                              }`}
                            >
                              {origin}
                            </span>
                            {item.isDuplicate ? (
                              <span className="rounded-full bg-amber-soft px-1.5 py-px text-[9px] font-semibold text-amber-accent">
                                Logged
                              </span>
                            ) : item.matchConfidence === 'high' ? (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-jade-soft px-1.5 py-px text-[9px] font-semibold text-jade">
                                <Check className="h-2.5 w-2.5" /> Match
                              </span>
                            ) : !isDebit && !item.matchedLoanId ? (
                              <span className="rounded-full bg-surface-muted px-1.5 py-px text-[9px] font-semibold text-ink-muted">
                                New
                              </span>
                            ) : null}
                            <ChevronDown
                              className={`h-3.5 w-3.5 text-ink-muted transition-transform duration-150 ${
                                isExpanded ? 'rotate-180 text-ink' : ''
                              }`}
                            />
                          </div>
                        </button>

                        {/* Row 2: Single loan picker + [+] split button, OR stacked 2+ loan split rows */}
                        {(() => {
                          const splitInfo = getSplitValidation(item);
                          if (!splitInfo) {
                            return (
                              <div className="flex items-center gap-1.5">
                                <CustomSelect
                                  value={item.matchedLoanId ?? ''}
                                  onChange={(val) => {
                                    if (val === '__new_loan__') {
                                      if (onRequestNewLoanFromSms) {
                                        onClose();
                                        onRequestNewLoanFromSms(item);
                                      }
                                      return;
                                    }
                                    const loanId = val || null;
                                    updateCandidate(item.id, {
                                      matchedLoanId: loanId,
                                      allocations: undefined,
                                      selected: Boolean(loanId && item.amount && !isDebit),
                                    });
                                  }}
                                  ariaLabel="Assign loan"
                                  options={loanOptions}
                                  placeholder="Assign loan..."
                                  className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
                                />
                                {!isDebit && activeLoans.length >= 2 && (
                                  <button
                                    type="button"
                                    onClick={() => startOrAddSplitRow(item)}
                                    title="Split across multiple loans"
                                    aria-label="Split across multiple loans"
                                    className="flex h-[30px] w-[30px] shrink-0 items-center justify-center rounded-lg border border-border-subtle bg-surface text-ink-secondary transition hover:border-jade hover:text-jade"
                                  >
                                    <Plus className="h-3.5 w-3.5" />
                                  </button>
                                )}
                              </div>
                            );
                          }

                          return (
                            <div className="space-y-1.5 rounded-lg border border-border-subtle bg-canvas/55 p-2">
                              {splitInfo.rows.map((row) => {
                                const otherChosen = new Set(
                                  splitInfo.rows
                                    .filter((r) => r.id !== row.id && r.loanId)
                                    .map((r) => r.loanId),
                                );
                                const rowOptions: CustomSelectOption[] = [
                                  { value: '', label: 'Select loan...' },
                                  ...activeLoans
                                    .filter((l) => !otherChosen.has(l.id))
                                    .map(
                                      (l): CustomSelectOption => ({
                                        value: l.id,
                                        label: `${l.borrowerName} · ${formatCurrency(l.dailyInstallment, currencySymbol)}/d`,
                                      }),
                                    ),
                                ];

                                return (
                                  <div key={row.id} className="flex items-center gap-1.5">
                                    <CustomSelect
                                      value={row.loanId}
                                      onChange={(val) =>
                                        updateSplitRow(item.id, row.id, { loanId: val })
                                      }
                                      ariaLabel="Split target loan"
                                      options={rowOptions}
                                      placeholder="Select loan..."
                                      className="min-w-0 flex-1 rounded-lg border border-border-subtle bg-surface px-2 py-1 text-[11px] font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
                                    />
                                    <label className="flex shrink-0 items-center gap-0.5 rounded-lg border border-border-subtle bg-surface px-1.5 py-1 text-[11px] font-semibold text-ink tabular-nums focus-within:border-jade">
                                      <span className="text-[10px] text-ink-muted">
                                        {currencySymbol}
                                      </span>
                                      <input
                                        type="number"
                                        step="any"
                                        min="0"
                                        value={row.amountStr}
                                        onChange={(e) =>
                                          updateSplitRow(item.id, row.id, {
                                            amountStr: e.target.value,
                                          })
                                        }
                                        className="w-14 bg-transparent text-right outline-none"
                                        aria-label="Split amount"
                                      />
                                    </label>
                                    <button
                                      type="button"
                                      onClick={() => removeSplitRow(item.id, row.id)}
                                      title="Remove loan from split"
                                      aria-label="Remove loan from split"
                                      className="flex h-[26px] w-[26px] shrink-0 items-center justify-center rounded-lg text-ink-muted hover:bg-surface hover:text-rose-accent"
                                    >
                                      <X className="h-3.5 w-3.5" />
                                    </button>
                                  </div>
                                );
                              })}

                              <div className="flex items-center justify-between gap-2 pt-0.5 text-[10px]">
                                <button
                                  type="button"
                                  disabled={splitInfo.rows.length >= activeLoans.length}
                                  onClick={() => startOrAddSplitRow(item)}
                                  className="inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-semibold text-jade transition hover:bg-jade-soft/60 disabled:opacity-40"
                                >
                                  <Plus className="h-3 w-3" /> Add loan
                                </button>
                                <span
                                  className={`font-semibold tabular-nums ${
                                    splitInfo.hasDuplicates
                                      ? 'text-rose-accent'
                                      : Math.abs(splitInfo.remaining) < 0.01 &&
                                          splitInfo.valid
                                        ? 'text-jade'
                                        : splitInfo.remaining < 0
                                          ? 'text-rose-accent'
                                          : 'text-amber-accent'
                                  }`}
                                >
                                  {splitInfo.hasDuplicates
                                    ? 'Duplicate loan'
                                    : splitInfo.valid
                                      ? '✓ Balanced'
                                      : Math.abs(splitInfo.remaining) < 0.01
                                        ? 'Select loans'
                                        : splitInfo.remaining > 0
                                          ? `${formatCurrency(splitInfo.remaining, currencySymbol)} left`
                                          : `${formatCurrency(Math.abs(splitInfo.remaining), currencySymbol)} over`}
                                </span>
                              </div>
                            </div>
                          );
                        })()}

                        {/* Expandable full message + inline amount/date edits */}
                        {isExpanded && (
                          <div className="space-y-2 rounded-lg border border-border-subtle/70 bg-canvas/65 p-2">
                            <p className="whitespace-pre-wrap break-words font-mono text-[10px] leading-relaxed text-ink-secondary select-text">
                              {item.rawMessage}
                            </p>
                            <div className="flex flex-wrap items-center gap-2 border-t border-border-subtle/60 pt-1.5">
                              <label className="flex items-center gap-1 text-[10px] font-medium text-ink-muted">
                                {currencySymbol}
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
                                  className="w-20 rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[11px] font-semibold text-ink tabular-nums outline-none focus:border-jade"
                                  aria-label="Edit amount"
                                />
                              </label>
                              <input
                                type="date"
                                value={item.date}
                                onChange={(e) =>
                                  updateCandidate(item.id, { date: e.target.value })
                                }
                                className="rounded-md border border-border-subtle bg-surface px-1.5 py-0.5 text-[10px] text-ink tabular-nums outline-none focus:border-jade"
                                aria-label="Edit date"
                              />
                              {item.ref && (
                                <span className="truncate font-mono text-[9px] text-ink-muted">
                                  Ref {item.ref}
                                </span>
                              )}
                            </div>
                          </div>
                        )}

                        {/* Auto-split indicator */}
                        {item.allocations && item.allocations.length >= 2 && (
                          <div className="flex flex-wrap items-center gap-1 text-[10px]">
                            <span className="font-semibold text-jade">Split:</span>
                            {item.allocations.map((alloc) => (
                              <span
                                key={alloc.loanId}
                                className={`rounded bg-jade-soft/50 px-1.5 py-0.5 font-medium tabular-nums text-ink ${
                                  alloc.isDuplicate ? 'line-through opacity-55' : ''
                                }`}
                              >
                                {formatCurrency(alloc.amount, currencySymbol)} → {alloc.borrowerName}
                              </span>
                            ))}
                          </div>
                        )}

                        {/* Extra amount -> new loan shortcut */}
                        {!isDebit &&
                          !item.allocations &&
                          item.extraAmount &&
                          item.extraAmount > 0 &&
                          item.matchedLoanId &&
                          (() => {
                            const matchedLoan = loans.find((l) => l.id === item.matchedLoanId);
                            if (!matchedLoan) return null;
                            return (
                              <div className="flex items-center justify-between gap-2 rounded-lg bg-amber-soft/50 px-2 py-1 text-[10px] text-ink">
                                <span>
                                  {formatCurrency(item.extraAmount, currencySymbol)} extra from{' '}
                                  {matchedLoan.borrowerName}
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
                                  className="shrink-0 font-semibold text-amber-accent hover:underline"
                                >
                                  Add loan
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
          )}

          {candidates.length > 0 && visibleCandidates.length === 0 && (
            <p className="py-4 text-center text-xs text-ink-muted">
              No alerts for today. Tap <strong>All</strong> to view older ones.
            </p>
          )}
        </div>

        {/* Clean single-line footer */}
        <div className="flex items-center justify-between border-t border-border-subtle bg-canvas/40 px-4 py-2.5">
          <span className="text-xs font-semibold text-ink tabular-nums">
            {readyItems.length > 0 ? formatCurrency(readyTotal, currencySymbol) : ''}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
            >
              Close
            </button>
            <button
              type="button"
              disabled={readyItems.length === 0}
              onClick={handleCommit}
              className="rounded-xl bg-jade px-4 py-1.5 text-xs font-semibold text-white hover:bg-jade-hover disabled:cursor-not-allowed disabled:opacity-45"
            >
              Record {readyItems.length}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

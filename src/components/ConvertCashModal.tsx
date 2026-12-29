import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Check, ChevronDown, ChevronRight, X } from 'lucide-react';
import { Loan, PaymentEntry } from '../types';
import { formatDisplayDate } from '../lib/date';
import { formatCurrency, round2 } from '../lib/loanMath';
import {
  isAndroidNativeApp,
  isSliceSourceItem,
  NativeSmsItem,
  readSavedScanFrom,
  triggerNativeSmsScan,
} from '../lib/nativeBridge';
import { CustomSelect, CustomSelectOption } from './CustomSelect';

export interface CashEntryItem {
  loan: Loan;
  entry: PaymentEntry;
  key: string; // `${loan.id}::${entry.id}`
}

interface LoggedMessageOption {
  id: string;
  label: string;
  summary: string;
  amount: number | null;
  date: string;
  origin: 'device' | 'logged';
  isSlice?: boolean;
}

interface ConvertCashModalProps {
  loans: Loan[];
  currencySymbol: string;
  onClose: () => void;
  onConfirmConvert: (
    targets: Array<{ loanId: string; paymentId: string }>,
    tag: 'C' | 'L',
    info: string,
  ) => void;
  onUndoCashConversion?: (loan: Loan, paymentId: string) => void;
}

interface ConversionGroup {
  groupKey: string;
  tag: 'C' | 'L';
  info: string;
  latestDate: string;
  total: number;
  items: CashEntryItem[];
}

export function ConvertCashModal({
  loans,
  currencySymbol,
  onClose,
  onConfirmConvert,
  onUndoCashConversion,
}: ConvertCashModalProps) {
  const isNative = useMemo(() => isAndroidNativeApp(), []);
  const [mode, setMode] = useState<'C' | 'L'>('C');
  const [deviceAlerts, setDeviceAlerts] = useState<NativeSmsItem[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [selectedMsgId, setSelectedMsgId] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [error, setError] = useState('');
  const [expandedGroupKey, setExpandedGroupKey] = useState<string | null>(null);

  // All unconverted CASH paid entries across non-archived loans (newest first)
  const cashItems = useMemo<CashEntryItem[]>(() => {
    const out: CashEntryItem[] = [];
    for (const loan of loans) {
      if (loan.status === 'archived') continue;
      for (const entry of loan.payments) {
        if (
          entry.status === 'paid' &&
          entry.source === 'manual' &&
          entry.amount > 0 &&
          !entry.convertedTag
        ) {
          out.push({ loan, entry, key: `${loan.id}::${entry.id}` });
        }
      }
    }
    return out.sort((a, b) => {
      const cmp = b.entry.date.localeCompare(a.entry.date);
      if (cmp !== 0) return cmp;
      return b.entry.createdAt.localeCompare(a.entry.createdAt);
    });
  }, [loans]);

  // Previously converted CASH entries grouped by tag + info (newest first)
  const conversionGroups = useMemo<ConversionGroup[]>(() => {
    const map = new Map<string, ConversionGroup>();
    for (const loan of loans) {
      if (loan.status === 'archived') continue;
      for (const entry of loan.payments) {
        if (
          entry.status === 'paid' &&
          entry.source === 'manual' &&
          entry.amount > 0 &&
          (entry.convertedTag === 'C' || entry.convertedTag === 'L')
        ) {
          const tag = entry.convertedTag;
          const info = (entry.convertedInfo || '').trim();
          const groupKey = `${tag}::${info || entry.date}`;
          let grp = map.get(groupKey);
          if (!grp) {
            grp = {
              groupKey,
              tag,
              info,
              latestDate: entry.date,
              total: 0,
              items: [],
            };
            map.set(groupKey, grp);
          }
          if (entry.date > grp.latestDate) grp.latestDate = entry.date;
          grp.total = round2(grp.total + entry.amount);
          grp.items.push({ loan, entry, key: `${loan.id}::${entry.id}` });
        }
      }
    }
    return Array.from(map.values())
      .map((g) => ({
        ...g,
        items: g.items.sort((a, b) => b.entry.date.localeCompare(a.entry.date)),
      }))
      .sort((a, b) => b.latestDate.localeCompare(a.latestDate));
  }, [loans]);

  // All selected by default; prune keys that become converted
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(cashItems.map((i) => i.key)),
  );

  useEffect(() => {
    const valid = new Set(cashItems.map((i) => i.key));
    setSelectedKeys((prev) => {
      let changed = false;
      const next = new Set<string>();
      for (const k of prev) {
        if (valid.has(k)) next.add(k);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [cashItems]);

  // Load slice credit messages from the same saved start date configured on the SMS page
  const savedScanFrom = useMemo(() => readSavedScanFrom(), []);

  useEffect(() => {
    if (!isNative) return;
    setLoadingAlerts(true);
    const prevOnResult = window.__pebbleOnScanResult;
    const prevOnError = window.__pebbleOnScanError;

    window.__pebbleOnScanResult = (itemsJson: string) => {
      try {
        const parsed = JSON.parse(itemsJson) as NativeSmsItem[];
        if (Array.isArray(parsed)) {
          setDeviceAlerts(
            parsed
              .filter(
                (it) =>
                  isSliceSourceItem(it) &&
                  it.direction !== 'debit' &&
                  (it.amount ?? 0) > 0 &&
                  (!savedScanFrom || it.date >= savedScanFrom),
              )
              .sort(
                (a, b) =>
                  b.date.localeCompare(a.date) || (b.timestampMs ?? 0) - (a.timestampMs ?? 0),
              ),
          );
        }
      } catch {
        // ignore malformed payload
      } finally {
        setLoadingAlerts(false);
      }
    };

    window.__pebbleOnScanError = () => {
      setLoadingAlerts(false);
    };

    try {
      triggerNativeSmsScan(savedScanFrom);
    } catch {
      setLoadingAlerts(false);
    }

    return () => {
      window.__pebbleOnScanResult = prevOnResult;
      window.__pebbleOnScanError = prevOnError;
    };
  }, [isNative, savedScanFrom]);

  // Combine device slice alerts + logged SMS/UPI payment entries from the saved start date onward
  const messageOptions = useMemo<LoggedMessageOption[]>(() => {
    const out: LoggedMessageOption[] = [];
    const seen = new Set<string>();

    deviceAlerts.forEach((it, idx) => {
      const amt = it.amount ?? 0;
      const hint = it.vpaHint || it.senderHint || (it.senderAddress === 'slice' ? 'slice' : 'Credit');
      const sig = `${it.date}|${amt}|${it.ref || hint}`;
      if (seen.has(sig)) return;
      seen.add(sig);
      const amtStr = formatCurrency(amt, currencySymbol);
      const dateStr = formatDisplayDate(it.date, { omitYear: true });
      out.push({
        id: `dev:${idx}`,
        label: `${amtStr} · ${dateStr} · ${hint}`,
        summary: `UPI ${amtStr} · ${dateStr} · ${hint}`,
        amount: amt,
        date: it.date,
        origin: 'device',
        isSlice: it.senderAddress === 'slice',
      });
    });

    const loggedSmsEntries: Array<{ loan: Loan; entry: PaymentEntry }> = [];
    for (const loan of loans) {
      if (loan.status === 'archived') continue;
      for (const entry of loan.payments) {
        if (
          entry.status === 'paid' &&
          entry.source === 'sms' &&
          entry.amount > 0 &&
          (!savedScanFrom || entry.date >= savedScanFrom)
        ) {
          loggedSmsEntries.push({ loan, entry });
        }
      }
    }
    loggedSmsEntries
      .sort((a, b) => b.entry.date.localeCompare(a.entry.date))
      .forEach(({ loan, entry }) => {
        const sig = `${entry.date}|${entry.amount}|${entry.ref || entry.id}`;
        if (seen.has(sig)) return;
        seen.add(sig);
        const amtStr = formatCurrency(entry.amount, currencySymbol);
        const dateStr = formatDisplayDate(entry.date, { omitYear: true });
        const hint = entry.note || loan.borrowerName;
        out.push({
          id: `log:${entry.id}`,
          label: `${amtStr} · ${dateStr} · ${hint}`,
          summary: `UPI ${amtStr} · ${dateStr} · ${hint}`,
          amount: entry.amount,
          date: entry.date,
          origin: 'logged',
        });
      });

    return out;
  }, [deviceAlerts, loans, currencySymbol, savedScanFrom]);

  const activeMessage = useMemo(
    () => messageOptions.find((m) => m.id === selectedMsgId) ?? null,
    [messageOptions, selectedMsgId],
  );

  const liveLoans = useMemo(
    () =>
      loans
        .filter((l) => l.status !== 'archived')
        .sort((a, b) => (b.disbursedDate || b.startDate).localeCompare(a.disbursedDate || a.startDate)),
    [loans],
  );

  const selectedItems = useMemo(
    () => cashItems.filter((i) => selectedKeys.has(i.key)),
    [cashItems, selectedKeys],
  );

  const selectedTotal = useMemo(
    () => round2(selectedItems.reduce((sum, i) => sum + i.entry.amount, 0)),
    [selectedItems],
  );

  const allSelected = cashItems.length > 0 && selectedKeys.size === cashItems.length;

  function toggleAll() {
    if (allSelected) {
      setSelectedKeys(new Set());
    } else {
      setSelectedKeys(new Set(cashItems.map((i) => i.key)));
    }
  }

  function toggleKey(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
    setError('');
  }

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (selectedItems.length === 0) {
      setError('Select at least one cash payment to convert.');
      return;
    }

    let info = customNote.trim().slice(0, 200);
    if (mode === 'C') {
      if (!info && activeMessage) {
        info = activeMessage.summary;
      } else if (info && activeMessage && !info.includes(activeMessage.summary)) {
        info = `${activeMessage.summary} · ${info}`.slice(0, 240);
      }
    } else {
      const linked = liveLoans.find((l) => l.id === selectedLoanId);
      if (linked) {
        const loanSummary = `${linked.borrowerName} (${formatCurrency(linked.principal, currencySymbol)})`;
        info = info ? `${loanSummary} · ${info}`.slice(0, 240) : loanSummary;
      }
    }

    onConfirmConvert(
      selectedItems.map((i) => ({ loanId: i.loan.id, paymentId: i.entry.id })),
      mode,
      info,
    );
    onClose();
  }

  const msgDiff =
    activeMessage && activeMessage.amount != null
      ? round2(activeMessage.amount - selectedTotal)
      : null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="convert-cash-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
          <div>
            <h2 id="convert-cash-title" className="flex items-center gap-1.5 text-base font-bold text-ink">
              <ArrowRightLeft className="h-4 w-4 text-jade" />
              Convert Cash
            </h2>
            <p className="text-[11px] text-ink-muted tabular-nums">
              {selectedItems.length} of {cashItems.length} cash{' '}
              {cashItems.length === 1 ? 'entry' : 'entries'} ·{' '}
              <strong className="text-ink">{formatCurrency(selectedTotal, currencySymbol)}</strong>
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-ink-muted hover:bg-surface-muted hover:text-ink"
            aria-label="Close modal"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex min-h-0 flex-1 flex-col">
          <div className="space-y-3.5 overflow-y-auto p-5 soft-scroll">
            {/* Mode Toggle: UPI (C) vs Loaned (L) */}
            <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-surface-muted p-1">
              <button
                type="button"
                onClick={() => setMode('C')}
                className={`inline-flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold transition ${
                  mode === 'C'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <span>To UPI</span>
                <span className="rounded bg-indigo-soft px-1 py-px text-[9px] font-bold text-indigo-accent">
                  C
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMode('L')}
                className={`inline-flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold transition ${
                  mode === 'L'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-ink-secondary hover:text-ink'
                }`}
              >
                <span>To Loaned</span>
                <span className="rounded bg-amber-soft px-1 py-px text-[9px] font-bold text-amber-accent">
                  L
                </span>
              </button>
            </div>

            {/* Cash Installments List */}
            <div>
              <div className="mb-1.5 flex items-center justify-between text-[11px]">
                <span className="font-semibold text-ink-secondary">
                  Unconverted CASH payments
                </span>
                {cashItems.length > 0 && (
                  <button
                    type="button"
                    onClick={toggleAll}
                    className="font-semibold text-jade hover:underline"
                  >
                    {allSelected ? 'Deselect all' : 'Select all'}
                  </button>
                )}
              </div>

              {cashItems.length === 0 ? (
                <div className="rounded-xl border border-dashed border-border-strong bg-canvas/50 px-3 py-6 text-center text-xs text-ink-muted">
                  All cash payments have already been converted (or none exist yet).
                </div>
              ) : (
                <ul className="max-h-48 space-y-1 overflow-y-auto rounded-xl border border-border-subtle bg-canvas/50 p-1.5 soft-scroll">
                  {cashItems.map(({ loan, entry, key }) => {
                    const checked = selectedKeys.has(key);
                    return (
                      <li key={key}>
                        <button
                          type="button"
                          onClick={() => toggleKey(key)}
                          className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-2 text-left text-xs transition ${
                            checked
                              ? 'bg-surface shadow-[0_1px_2px_rgba(20,32,27,0.05)]'
                              : 'opacity-65 hover:bg-surface/60'
                          }`}
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span
                              className={`flex h-4 w-4 shrink-0 items-center justify-center rounded border transition ${
                                checked
                                  ? 'border-jade bg-jade text-white'
                                  : 'border-border-strong bg-surface'
                              }`}
                            >
                              {checked && <Check className="h-2.5 w-2.5" />}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-ink">
                                {loan.borrowerName}
                              </div>
                              <div className="text-[10px] text-ink-muted tabular-nums">
                                {formatDisplayDate(entry.date, { omitYear: true })}
                                {entry.note ? ` · ${entry.note}` : ''}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-bold text-ink tabular-nums">
                            {formatCurrency(entry.amount, currencySymbol)}
                          </span>
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* Mode-specific details */}
            {mode === 'C' ? (
              <div>
                <label className="block text-xs font-semibold text-ink-secondary">
                  Select logged deposit message (optional)
                </label>
                <CustomSelect
                  value={selectedMsgId}
                  onChange={setSelectedMsgId}
                  ariaLabel="Select logged deposit message"
                  options={[
                    {
                      value: '',
                      label: loadingAlerts
                        ? 'Loading recent credit messages...'
                        : '— None / Enter note below —',
                    },
                    ...messageOptions.map(
                      (opt): CustomSelectOption => ({
                        value: opt.id,
                        label: opt.label,
                        badge: opt.isSlice ? 'slice' : undefined,
                        badgeTone: 'indigo',
                      }),
                    ),
                  ]}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
                {msgDiff !== null && (
                  <p
                    className={`mt-1 text-[10px] font-medium tabular-nums ${
                      Math.abs(msgDiff) < 0.01 ? 'text-jade' : 'text-amber-accent'
                    }`}
                  >
                    {Math.abs(msgDiff) < 0.01
                      ? `Matches selected cash (${formatCurrency(selectedTotal, currencySymbol)})`
                      : `Message amount differs by ${msgDiff > 0 ? '+' : ''}${formatCurrency(msgDiff, currencySymbol)} vs selected cash`}
                  </p>
                )}
              </div>
            ) : (
              <div>
                <label className="block text-xs font-semibold text-ink-secondary">
                  Link to loan (optional)
                </label>
                <CustomSelect
                  value={selectedLoanId}
                  onChange={setSelectedLoanId}
                  ariaLabel="Link to loan"
                  options={[
                    { value: '', label: '— None / Enter note below —' },
                    ...liveLoans.map(
                      (l): CustomSelectOption => ({
                        value: l.id,
                        label: `${l.borrowerName} · ${formatCurrency(l.principal, currencySymbol)} (${formatDisplayDate(l.disbursedDate || l.startDate, { omitYear: true })})`,
                      }),
                    ),
                  ]}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
              </div>
            )}

            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                Note (optional)
              </label>
              <input
                type="text"
                value={customNote}
                onChange={(e) => setCustomNote(e.target.value)}
                placeholder={
                  mode === 'C'
                    ? 'e.g. Deposited into HDFC account'
                    : 'e.g. Re-lent cash to Suresh'
                }
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            <p className="rounded-lg bg-canvas px-2.5 py-2 text-[10px] text-ink-muted">
              Selected entries stay labeled <strong className="text-ink">CASH</strong> with a{' '}
              <strong
                className={mode === 'C' ? 'text-indigo-accent' : 'text-amber-accent'}
              >
                {mode}
              </strong>{' '}
              badge so you can still tell they originated as cash.
            </p>

            {error && <p className="text-xs font-medium text-rose-accent">{error}</p>}

            {/* Previous conversions history */}
            {conversionGroups.length > 0 && (
              <div className="border-t border-border-subtle pt-3">
                <div className="mb-1.5 flex items-center justify-between text-[11px]">
                  <span className="font-semibold text-ink-secondary">
                    Previous conversions ({conversionGroups.reduce((s, g) => s + g.items.length, 0)})
                  </span>
                </div>

                <ul className="divide-y divide-border-subtle overflow-hidden rounded-xl border border-border-subtle bg-canvas/50">
                  {conversionGroups.map((grp) => {
                    const isOpen = expandedGroupKey === grp.groupKey;
                    const title =
                      grp.info ||
                      (grp.tag === 'C' ? 'Converted to UPI' : 'Converted to Loaned');
                    return (
                      <li key={grp.groupKey} className="bg-surface/70">
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedGroupKey(isOpen ? null : grp.groupKey)
                          }
                          className="flex w-full items-center justify-between gap-2 px-2.5 py-2 text-left text-xs transition hover:bg-surface-muted/40"
                        >
                          <div className="flex min-w-0 items-center gap-1.5">
                            {isOpen ? (
                              <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                            ) : (
                              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-ink-muted" />
                            )}
                            <span
                              className={`shrink-0 rounded px-1 py-px text-[9px] font-bold ${
                                grp.tag === 'C'
                                  ? 'bg-indigo-soft text-indigo-accent'
                                  : 'bg-amber-soft text-amber-accent'
                              }`}
                            >
                              {grp.tag}
                            </span>
                            <div className="min-w-0">
                              <div className="truncate font-semibold text-ink">
                                {title}
                              </div>
                              <div className="text-[10px] text-ink-muted tabular-nums">
                                {grp.items.length}{' '}
                                {grp.items.length === 1 ? 'entry' : 'entries'} ·{' '}
                                {formatDisplayDate(grp.latestDate, { omitYear: true })}
                              </div>
                            </div>
                          </div>
                          <span className="shrink-0 font-bold text-ink tabular-nums">
                            {formatCurrency(grp.total, currencySymbol)}
                          </span>
                        </button>

                        {isOpen && (
                          <ul className="divide-y divide-border-subtle/70 border-t border-border-subtle/70 bg-canvas/40 px-2.5 py-1">
                            {grp.items.map(({ loan, entry, key }) => (
                              <li
                                key={key}
                                className="flex items-center justify-between gap-2 py-1.5 text-[11px] tabular-nums"
                              >
                                <div className="min-w-0 truncate">
                                  <span className="font-semibold text-ink">
                                    {loan.borrowerName}
                                  </span>
                                  <span className="ml-1.5 text-[10px] text-ink-muted">
                                    {formatDisplayDate(entry.date, { omitYear: true })}
                                  </span>
                                </div>
                                <div className="flex shrink-0 items-center gap-2">
                                  <span className="font-semibold text-ink">
                                    {formatCurrency(entry.amount, currencySymbol)}
                                  </span>
                                  {onUndoCashConversion && (
                                    <button
                                      type="button"
                                      onClick={() => onUndoCashConversion(loan, entry.id)}
                                      className="text-[10px] font-semibold text-jade hover:underline"
                                    >
                                      Undo
                                    </button>
                                  )}
                                </div>
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          <div className="flex items-center justify-end gap-2 border-t border-border-subtle px-5 py-3">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={selectedItems.length === 0}
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover disabled:opacity-45"
            >
              {mode === 'C' ? 'Convert to UPI (C)' : 'Mark Loaned (L)'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

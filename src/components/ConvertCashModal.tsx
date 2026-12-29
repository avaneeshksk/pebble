import { FormEvent, useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Check, X } from 'lucide-react';
import { Loan, PaymentEntry } from '../types';
import { formatDisplayDate } from '../lib/date';
import { formatCurrency, round2 } from '../lib/loanMath';
import { isAndroidNativeApp, NativeSmsItem } from '../lib/nativeBridge';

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
}

export function ConvertCashModal({
  loans,
  currencySymbol,
  onClose,
  onConfirmConvert,
}: ConvertCashModalProps) {
  const isNative = useMemo(() => isAndroidNativeApp(), []);
  const [mode, setMode] = useState<'C' | 'L'>('C');
  const [deviceAlerts, setDeviceAlerts] = useState<NativeSmsItem[]>([]);
  const [loadingAlerts, setLoadingAlerts] = useState(false);
  const [selectedMsgId, setSelectedMsgId] = useState('');
  const [selectedLoanId, setSelectedLoanId] = useState('');
  const [customNote, setCustomNote] = useState('');
  const [error, setError] = useState('');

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

  // All selected by default
  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(
    () => new Set(cashItems.map((i) => i.key)),
  );

  // Load recent credit messages on Android for UPI deposit matching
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
            parsed.filter((it) => it.direction === 'credit' && (it.amount ?? 0) > 0),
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
      window.PebbleNative?.scanLast3DaysAsync?.();
    } catch {
      setLoadingAlerts(false);
    }

    return () => {
      window.__pebbleOnScanResult = prevOnResult;
      window.__pebbleOnScanError = prevOnError;
    };
  }, [isNative]);

  // Combine device SMS/slice alerts + recently logged SMS/UPI payment entries from loans
  const messageOptions = useMemo<LoggedMessageOption[]>(() => {
    const out: LoggedMessageOption[] = [];
    const seen = new Set<string>();

    deviceAlerts.forEach((it, idx) => {
      const amt = it.amount ?? 0;
      const hint = it.vpaHint || it.senderHint || it.senderAddress || 'Credit';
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
      });
    });

    const loggedSmsEntries: Array<{ loan: Loan; entry: PaymentEntry }> = [];
    for (const loan of loans) {
      if (loan.status === 'archived') continue;
      for (const entry of loan.payments) {
        if (entry.status === 'paid' && entry.source === 'sms' && entry.amount > 0) {
          loggedSmsEntries.push({ loan, entry });
        }
      }
    }
    loggedSmsEntries
      .sort((a, b) => b.entry.date.localeCompare(a.entry.date))
      .slice(0, 40)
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
  }, [deviceAlerts, loans, currencySymbol]);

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
                <select
                  value={selectedMsgId}
                  onChange={(e) => setSelectedMsgId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
                >
                  <option value="">
                    {loadingAlerts
                      ? 'Loading recent credit messages...'
                      : '— None / Enter note below —'}
                  </option>
                  {messageOptions.map((opt) => (
                    <option key={opt.id} value={opt.id}>
                      {opt.label}
                    </option>
                  ))}
                </select>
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
                <select
                  value={selectedLoanId}
                  onChange={(e) => setSelectedLoanId(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
                >
                  <option value="">— None / Enter note below —</option>
                  {liveLoans.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.borrowerName} · {formatCurrency(l.principal, currencySymbol)} (
                      {formatDisplayDate(l.disbursedDate || l.startDate, { omitYear: true })})
                    </option>
                  ))}
                </select>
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

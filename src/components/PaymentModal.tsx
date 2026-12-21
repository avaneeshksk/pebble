import { FormEvent, useState } from 'react';
import { ShieldCheck, Trash2, X } from 'lucide-react';
import { Loan, PaymentEntry, PaymentStatus } from '../types';
import { formatDisplayDate } from '../lib/date';
import { formatCurrency, generateId, splitPrincipalInterest } from '../lib/loanMath';

interface PaymentModalProps {
  loan: Loan;
  initialDate: string;
  initialMode?: PaymentStatus;
  currencySymbol: string;
  onClose: () => void;
  onAddEntry: (loan: Loan, entry: PaymentEntry) => void;
  onDeleteEntry: (loan: Loan, paymentId: string) => void;
}

export function PaymentModal({
  loan,
  initialDate,
  initialMode = 'paid',
  currencySymbol,
  onClose,
  onAddEntry,
  onDeleteEntry,
}: PaymentModalProps) {
  const [date, setDate] = useState(initialDate);
  const [mode, setMode] = useState<PaymentStatus>(initialMode);
  const [amount, setAmount] = useState(String(loan.dailyInstallment));
  const [ref, setRef] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const existingForDate = loan.payments.filter((p) => p.date === date);
  const principalRatio = loan.totalRepayable > 0 ? loan.principal / loan.totalRepayable : 1;
  const parsedAmount = Number.parseFloat(amount) || 0;
  const split = splitPrincipalInterest(parsedAmount, principalRatio);

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!date) {
      setError('Please pick a date.');
      return;
    }
    if (mode === 'paid' && (!Number.isFinite(parsedAmount) || parsedAmount <= 0)) {
      setError('Enter an amount greater than 0.');
      return;
    }

    const entry: PaymentEntry = {
      id: generateId('pay'),
      date,
      amount: mode === 'paid' ? Math.round(parsedAmount * 100) / 100 : 0,
      status: mode,
      source: 'manual',
      ref: ref.trim().slice(0, 100),
      note:
        note.trim().slice(0, 300) ||
        (mode === 'excused' ? 'Business exception (tenure extended 1 day)' : ''),
      rawMessage: '',
      createdAt: new Date().toISOString(),
    };

    onAddEntry(loan, entry);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="payment-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-md rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id="payment-modal-title" className="text-base font-bold text-ink">
              Update Day Entry
            </h2>
            <p className="text-xs text-ink-muted">
              {loan.borrowerName} · Daily {formatCurrency(loan.dailyInstallment, currencySymbol)}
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

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Mode Toggle */}
          <div className="grid grid-cols-2 gap-1.5 rounded-xl bg-surface-muted p-1">
            <button
              type="button"
              onClick={() => setMode('paid')}
              className={`rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'paid'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              Record Payment
            </button>
            <button
              type="button"
              onClick={() => setMode('excused')}
              className={`inline-flex items-center justify-center gap-1 rounded-lg py-2 text-xs font-semibold transition ${
                mode === 'excused'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-ink-secondary hover:text-ink'
              }`}
            >
              <ShieldCheck className="h-3.5 w-3.5" /> Excuse Day
            </button>
          </div>

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {mode === 'paid' ? (
            <>
              <div>
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-semibold text-ink-secondary">
                    Amount ({currencySymbol})
                  </label>
                  <div className="flex gap-1">
                    {[0.5, 1, 2].map((mult) => {
                      const val = Math.round(loan.dailyInstallment * mult * 100) / 100;
                      return (
                        <button
                          key={mult}
                          type="button"
                          onClick={() => setAmount(String(val))}
                          className="rounded-md bg-surface-muted px-2 py-0.5 text-[10px] font-semibold text-ink-secondary transition hover:bg-jade-soft hover:text-jade tabular-nums"
                        >
                          {mult}× ({formatCurrency(val, currencySymbol)})
                        </button>
                      );
                    })}
                  </div>
                </div>
                <input
                  type="number"
                  step="any"
                  min="1"
                  value={amount}
                  onChange={(e) => {
                    setAmount(e.target.value);
                    setError('');
                  }}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-semibold text-ink tabular-nums outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
                {parsedAmount > 0 && (
                  <p className="mt-1.5 text-[11px] text-ink-muted tabular-nums">
                    Split: <strong className="text-ink">{formatCurrency(split.principal, currencySymbol)}</strong>{' '}
                    principal + <strong className="text-jade">{formatCurrency(split.interest, currencySymbol)}</strong>{' '}
                    interest
                  </p>
                )}
              </div>

              <div>
                <label className="block text-xs font-semibold text-ink-secondary">
                  UTR / Reference (optional)
                </label>
                <input
                  type="text"
                  value={ref}
                  onChange={(e) => setRef(e.target.value)}
                  placeholder="e.g. 435619283741"
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 font-mono text-xs text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
              </div>
            </>
          ) : (
            <div className="rounded-xl border border-border-subtle bg-canvas p-3 text-xs text-ink-secondary">
              Marking <strong>{formatDisplayDate(date)}</strong> as excused adds 1 extra day to
              the effective end date without counting it as an unexcused strike against their
              monthly grace limit.
            </div>
          )}

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                mode === 'excused'
                  ? 'e.g. Shop closed for festival / medical issue'
                  : 'e.g. Cash collected / Partial payment'
              }
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {existingForDate.length > 0 && (
            <div className="rounded-xl border border-border-subtle bg-canvas p-3">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-ink-muted">
                Existing entries on {formatDisplayDate(date, { omitYear: true })}
              </div>
              <ul className="mt-2 space-y-1.5">
                {existingForDate.map((entry) => (
                  <li
                    key={entry.id}
                    className="flex items-center justify-between gap-2 rounded-lg bg-surface px-2.5 py-1.5 text-xs"
                  >
                    <div className="min-w-0 truncate tabular-nums">
                      <span className="font-semibold text-ink">
                        {entry.status === 'excused'
                          ? 'Excused'
                          : entry.status === 'waived'
                            ? `Waived ${formatCurrency(entry.amount, currencySymbol)}`
                            : formatCurrency(entry.amount, currencySymbol)}
                      </span>
                      <span className="ml-1.5 text-[11px] text-ink-muted uppercase">
                        {entry.source}
                      </span>
                      {entry.note && (
                        <span className="ml-1.5 text-[11px] text-ink-muted">{entry.note}</span>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => onDeleteEntry(loan, entry.id)}
                      className="rounded p-1 text-ink-muted transition hover:bg-rose-soft hover:text-rose-accent"
                      title="Delete entry"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {error && <p className="text-xs font-medium text-rose-accent">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle bg-surface px-4 py-2 text-xs font-semibold text-ink-secondary transition hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white transition hover:bg-jade-hover"
            >
              {mode === 'paid' ? 'Save Payment' : 'Mark Excused'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

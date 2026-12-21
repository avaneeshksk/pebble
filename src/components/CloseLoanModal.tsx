import { FormEvent, useState } from 'react';
import { CheckCircle2, HeartHandshake, X } from 'lucide-react';
import { Loan, PaymentEntry } from '../types';
import { getTodayISO } from '../lib/date';
import { formatCurrency, generateId, round2, splitPrincipalInterest } from '../lib/loanMath';

interface CloseLoanModalProps {
  loan: Loan;
  remainingAmount: number;
  currencySymbol: string;
  onClose: () => void;
  onConfirmClose: (loan: Loan, entry: PaymentEntry, markCompleted: boolean) => void;
}

export function CloseLoanModal({
  loan,
  remainingAmount,
  currencySymbol,
  onClose,
  onConfirmClose,
}: CloseLoanModalProps) {
  const [choice, setChoice] = useState<'paid' | 'waived'>('paid');
  const [amountStr, setAmountStr] = useState(String(round2(remainingAmount)));
  const [date, setDate] = useState(getTodayISO());
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const parsedAmount = round2(Math.max(0, Number.parseFloat(amountStr) || 0));
  const principalRatio = loan.totalRepayable > 0 ? loan.principal / loan.totalRepayable : 1;
  const split = splitPrincipalInterest(parsedAmount, principalRatio);
  const settlesCompletely = parsedAmount >= remainingAmount - 0.01;

  function handleSubmit(e: FormEvent) {
    e.preventDefault();
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setError('Enter an amount greater than 0.');
      return;
    }

    const entry: PaymentEntry = {
      id: generateId(choice === 'waived' ? 'waive' : 'settle'),
      date: date || getTodayISO(),
      amount: parsedAmount,
      status: choice,
      source: 'manual',
      ref: '',
      note:
        note.trim().slice(0, 300) ||
        (choice === 'waived' ? 'Waived off on close' : 'Final settlement paid'),
      rawMessage: '',
      createdAt: new Date().toISOString(),
    };

    onConfirmClose(loan, entry, settlesCompletely);
    onClose();
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="close-loan-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in w-full max-w-md rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
          <div>
            <h2 id="close-loan-title" className="text-base font-bold text-ink">
              Close Loan
            </h2>
            <p className="text-xs text-ink-muted tabular-nums">
              {loan.borrowerName} · Remaining{' '}
              <strong className="font-semibold text-ink">
                {formatCurrency(remainingAmount, currencySymbol)}
              </strong>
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

        <form onSubmit={handleSubmit} className="space-y-4 p-5">
          {/* Two Clear Close Options */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => setChoice('paid')}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                choice === 'paid'
                  ? 'border-jade bg-jade-soft/50 text-ink'
                  : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-strong'
              }`}
            >
              <CheckCircle2
                className={`h-4 w-4 ${choice === 'paid' ? 'text-jade' : 'text-ink-muted'}`}
              />
              <span className="text-xs font-bold">Remaining Paid</span>
              <span className="text-[10px] text-ink-muted">Adds to cash received</span>
            </button>

            <button
              type="button"
              onClick={() => setChoice('waived')}
              className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                choice === 'waived'
                  ? 'border-amber-accent bg-amber-soft/50 text-ink'
                  : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-strong'
              }`}
            >
              <HeartHandshake
                className={`h-4 w-4 ${
                  choice === 'waived' ? 'text-amber-accent' : 'text-ink-muted'
                }`}
              />
              <span className="text-xs font-bold">Waive Off</span>
              <span className="text-[10px] text-ink-muted">Money not coming back</span>
            </button>
          </div>

          <div className="grid grid-cols-2 gap-2.5">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">
                {choice === 'waived' ? 'Waive Off Amt' : 'Amount Paid'} ({currencySymbol})
              </label>
              <input
                type="number"
                step="any"
                min="0.01"
                required
                value={amountStr}
                onChange={(e) => {
                  setAmountStr(e.target.value);
                  setError('');
                }}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm font-bold text-ink tabular-nums outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            <div>
              <label className="block text-xs font-semibold text-ink-secondary">Date</label>
              <input
                type="date"
                value={date}
                onChange={(e) => setDate(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-2.5 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
          </div>

          {parsedAmount > 0 && (
            <p className="rounded-lg bg-canvas px-3 py-2 text-[11px] text-ink-muted tabular-nums">
              {choice === 'waived' ? 'Waived split: ' : 'Settlement split: '}
              <strong className="text-ink">
                {formatCurrency(split.principal, currencySymbol)}
              </strong>{' '}
              principal +{' '}
              <strong className={choice === 'waived' ? 'text-amber-accent' : 'text-jade'}>
                {formatCurrency(split.interest, currencySymbol)}
              </strong>{' '}
              interest
              {!settlesCompletely && (
                <span className="block mt-0.5 text-ink-secondary">
                  Remaining balance after this:{' '}
                  <strong>
                    {formatCurrency(Math.max(0, remainingAmount - parsedAmount), currencySymbol)}
                  </strong>{' '}
                  (loan stays open until settled or waived).
                </span>
              )}
            </p>
          )}

          <div>
            <label className="block text-xs font-semibold text-ink-secondary">
              Reason / Note (optional)
            </label>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder={
                choice === 'waived'
                  ? 'e.g. Business shut down / unrecoverable'
                  : 'e.g. Paid full remaining in cash'
              }
              className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
            />
          </div>

          {error && <p className="text-xs font-semibold text-rose-accent">{error}</p>}

          <div className="flex items-center justify-end gap-2 pt-1">
            <button
              type="button"
              onClick={onClose}
              className="rounded-xl border border-border-subtle bg-surface px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
            >
              Cancel
            </button>
            <button
              type="submit"
              className={`rounded-xl px-4 py-2 text-xs font-semibold text-white transition ${
                choice === 'waived'
                  ? 'bg-amber-accent hover:opacity-90'
                  : 'bg-jade hover:bg-jade-hover'
              }`}
            >
              {choice === 'waived'
                ? settlesCompletely
                  ? 'Waive Off & Close'
                  : 'Waive Off Amount'
                : settlesCompletely
                  ? 'Mark Paid & Close'
                  : 'Record Payment'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

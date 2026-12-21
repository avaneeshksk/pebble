import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import { Cloud, Database, Download, LogOut, Upload, X } from 'lucide-react';
import { Loan, UserPreferences } from '../types';
import { CUTOFF_OPTIONS, DEFAULT_CUTOFF_TIME } from '../lib/date';
import { isFirebaseConfigured } from '../lib/firebase';
import { isAndroidNativeApp } from '../lib/nativeBridge';
import { exportLoansAsCSV, exportLoansAsJSON, loadLocalLoans } from '../lib/storage';

interface SettingsModalProps {
  userEmail: string | null;
  isCloudMode: boolean;
  loans: Loan[];
  preferences: UserPreferences;
  onClose: () => void;
  onUpdatePreferences: (prefs: UserPreferences) => void;
  onSignInEmail: (email: string, password: string, isSignup: boolean) => Promise<void>;
  onSignOut: () => Promise<void>;
  onMigrateLocalToCloud: () => Promise<void>;
  onImportBackup: (loans: Loan[], prefs?: UserPreferences) => void;
}

export function SettingsModal({
  userEmail,
  isCloudMode,
  loans,
  preferences,
  onClose,
  onUpdatePreferences,
  onSignInEmail,
  onSignOut,
  onMigrateLocalToCloud,
  onImportBackup,
}: SettingsModalProps) {
  const isNative = isAndroidNativeApp();
  const [currency, setCurrency] = useState(preferences.currencySymbol);
  const [defaultGrace, setDefaultGrace] = useState(String(preferences.defaultAllowedMissedPerMonth));
  const [cutoffTime, setCutoffTime] = useState(preferences.cutoffTime || DEFAULT_CUTOFF_TIME);
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const localLoanCount = isNative ? 0 : loadLocalLoans().length;

  function savePrefs() {
    onUpdatePreferences({
      currencySymbol: (currency.trim() || '₹').slice(0, 5),
      defaultAllowedMissedPerMonth: Math.max(0, Math.min(31, Number.parseInt(defaultGrace, 10) || 0)),
      cutoffTime,
      updatedAt: new Date().toISOString(),
    });
    setStatusMsg('Preferences saved.');
    setTimeout(() => setStatusMsg(''), 2500);
  }

  async function handleEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError('');
    setBusy(true);
    try {
      await onSignInEmail(email.trim(), password, isSignup);
      setStatusMsg('Signed in!');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  function handleFileChange(e: ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const parsed = JSON.parse(String(reader.result));
        if (Array.isArray(parsed.loans)) {
          onImportBackup(parsed.loans as Loan[], parsed.preferences as UserPreferences | undefined);
          setStatusMsg(`Imported ${parsed.loans.length} loans.`);
        } else {
          setAuthError("That file doesn't look like a Pebble backup.");
        }
      } catch {
        setAuthError('Could not read the selected backup file.');
      }
    };
    reader.readAsText(file);
    e.target.value = '';
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-ink/35 p-3 backdrop-blur-[2px] sm:p-5"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
      onClick={onClose}
    >
      <div
        className="animate-modal-in flex max-h-[92vh] w-full max-w-md flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-3.5">
          <div>
            <h2 id="settings-modal-title" className="text-base font-bold text-ink">
              Settings &amp; Backup
            </h2>
            <p className="text-[11px] text-ink-muted">Account, preferences &amp; exports</p>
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

        <div className="flex-1 space-y-4 overflow-y-auto p-5 soft-scroll">
          {/* Account */}
          <section className="rounded-xl border border-border-subtle bg-canvas/60 p-3.5 space-y-2.5">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-1.5 text-xs font-bold uppercase tracking-wide text-ink">
                {isCloudMode ? (
                  <Cloud className="h-3.5 w-3.5 text-jade" />
                ) : (
                  <Database className="h-3.5 w-3.5 text-ink-secondary" />
                )}
                Account
              </div>
              {isCloudMode && (
                <span className="rounded-full bg-jade-soft px-2 py-0.5 text-[10px] font-semibold text-jade">
                  Signed in
                </span>
              )}
            </div>

            {userEmail ? (
              <div className="flex items-center justify-between gap-2 rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs">
                <span className="min-w-0 truncate font-medium text-ink">{userEmail}</span>
                <button
                  type="button"
                  onClick={() => void onSignOut()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle px-2.5 py-1 text-[11px] font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
                >
                  <LogOut className="h-3 w-3" /> Sign Out
                </button>
              </div>
            ) : isFirebaseConfigured && !isNative ? (
              <form onSubmit={handleEmailSubmit} className="space-y-2">
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="Email address"
                  className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade"
                />
                <input
                  type="password"
                  required
                  minLength={6}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder="Password (min 6 chars)"
                  className="w-full rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade"
                />
                <div className="flex items-center justify-between">
                  <button
                    type="button"
                    onClick={() => setIsSignup((prev) => !prev)}
                    className="text-[11px] font-medium text-jade hover:underline"
                  >
                    {isSignup ? 'Already have an account?' : 'Create account'}
                  </button>
                  <button
                    type="submit"
                    disabled={busy}
                    className="rounded-lg bg-jade px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-jade-hover disabled:opacity-50"
                  >
                    {isSignup ? 'Sign Up' : 'Sign In'}
                  </button>
                </div>
              </form>
            ) : null}

            {isCloudMode && !isNative && localLoanCount > 0 && loans.length === 0 && (
              <button
                type="button"
                onClick={() => void onMigrateLocalToCloud()}
                className="w-full rounded-lg border border-jade/30 bg-jade-soft px-3 py-1.5 text-xs font-semibold text-jade hover:bg-jade hover:text-white"
              >
                Move {localLoanCount} saved loans to your account
              </button>
            )}
          </section>

          {/* Preferences */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-ink">Preferences</h3>
            <div className="grid grid-cols-2 gap-2.5">
              <div>
                <label className="block text-[11px] font-medium text-ink-secondary">Currency</label>
                <input
                  type="text"
                  maxLength={5}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-sm text-ink outline-none focus:border-jade"
                />
              </div>
              <div>
                <label className="block text-[11px] font-medium text-ink-secondary">
                  Grace Days / Mo
                </label>
                <input
                  type="number"
                  min="0"
                  max="31"
                  value={defaultGrace}
                  onChange={(e) => setDefaultGrace(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-sm text-ink tabular-nums outline-none focus:border-jade"
                />
              </div>
            </div>
            <div>
              <label className="block text-[11px] font-medium text-ink-secondary">
                Daily Installment Cutoff Time
              </label>
              <select
                value={cutoffTime}
                onChange={(e) => setCutoffTime(e.target.value)}
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink outline-none focus:border-jade"
              >
                {CUTOFF_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
              <p className="mt-1 text-[10px] text-ink-muted">
                {cutoffTime.startsWith('next_')
                  ? `Payments arriving before ${CUTOFF_OPTIONS.find((o) => o.value === cutoffTime)?.shortLabel.replace(' next day', '')} next day are recorded for the previous day.`
                  : cutoffTime === 'same_24'
                    ? 'Payments count for the calendar date they arrive (12 AM – 11:59 PM).'
                    : `Payments arriving after ${CUTOFF_OPTIONS.find((o) => o.value === cutoffTime)?.shortLabel.replace(' same day', '')} are recorded for the next day.`}
              </p>
            </div>
            <button
              type="button"
              onClick={savePrefs}
              className="rounded-xl bg-ink px-4 py-1.5 text-xs font-semibold text-white hover:opacity-90"
            >
              Save Preferences
            </button>
          </section>

          {/* Backup & Export */}
          <section className="space-y-2.5 border-t border-border-subtle pt-3.5">
            <h3 className="text-xs font-bold uppercase tracking-wide text-ink">
              Backup &amp; Export
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => exportLoansAsCSV(loans, preferences.currencySymbol)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5 text-jade" /> Export CSV
              </button>
              <button
                type="button"
                onClick={() => exportLoansAsJSON(loans, preferences)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-1.5 text-xs font-semibold text-ink hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5 text-indigo-accent" /> Backup
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-1.5 text-xs font-semibold text-ink-secondary hover:text-ink"
              >
                <Upload className="h-3.5 w-3.5" /> Restore
              </button>
              <input
                ref={fileRef}
                type="file"
                accept="application/json"
                className="hidden"
                onChange={handleFileChange}
              />
            </div>
          </section>

          {authError && <p className="text-xs font-semibold text-rose-accent">{authError}</p>}
          {statusMsg && <p className="text-xs font-semibold text-jade">{statusMsg}</p>}
        </div>
      </div>
    </div>
  );
}

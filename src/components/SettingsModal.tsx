import { ChangeEvent, FormEvent, useRef, useState } from 'react';
import {
  Check,
  Cloud,
  Copy,
  Database,
  Download,
  LogIn,
  LogOut,
  Upload,
  X,
} from 'lucide-react';
import { User } from 'firebase/auth';
import { Loan, UserPreferences } from '../types';
import { isFirebaseConfigured } from '../lib/firebase';
import { exportLoansAsCSV, exportLoansAsJSON, loadLocalLoans } from '../lib/storage';

interface SettingsModalProps {
  user: User | null;
  loans: Loan[];
  preferences: UserPreferences;
  onClose: () => void;
  onUpdatePreferences: (prefs: UserPreferences) => void;
  onSignInGoogle: () => Promise<void>;
  onSignInEmail: (email: string, password: string, isSignup: boolean) => Promise<void>;
  onSignOut: () => Promise<void>;
  onMigrateLocalToCloud: () => Promise<void>;
  onImportBackup: (loans: Loan[], prefs?: UserPreferences) => void;
}

const ENV_TEMPLATE = `VITE_FIREBASE_API_KEY=your-api-key
VITE_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
VITE_FIREBASE_PROJECT_ID=your-project-id
VITE_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
VITE_FIREBASE_MESSAGING_SENDER_ID=1234567890
VITE_FIREBASE_APP_ID=1:1234567890:web:abcdef`;

export function SettingsModal({
  user,
  loans,
  preferences,
  onClose,
  onUpdatePreferences,
  onSignInGoogle,
  onSignInEmail,
  onSignOut,
  onMigrateLocalToCloud,
  onImportBackup,
}: SettingsModalProps) {
  const [currency, setCurrency] = useState(preferences.currencySymbol);
  const [defaultGrace, setDefaultGrace] = useState(String(preferences.defaultAllowedMissedPerMonth));
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [isSignup, setIsSignup] = useState(false);
  const [authError, setAuthError] = useState('');
  const [busy, setBusy] = useState(false);
  const [copiedEnv, setCopiedEnv] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const fileRef = useRef<HTMLInputElement | null>(null);

  const localLoanCount = loadLocalLoans().length;

  function savePrefs() {
    onUpdatePreferences({
      currencySymbol: (currency.trim() || '₹').slice(0, 5),
      defaultAllowedMissedPerMonth: Math.max(0, Math.min(31, Number.parseInt(defaultGrace, 10) || 0)),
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
      setStatusMsg('Signed in! Syncing with Firestore.');
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Authentication failed.');
    } finally {
      setBusy(false);
    }
  }

  async function handleGoogle() {
    setAuthError('');
    setBusy(true);
    try {
      await onSignInGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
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
          setAuthError('Invalid Pebble backup JSON file.');
        }
      } catch {
        setAuthError('Could not read JSON backup file.');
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
        className="animate-modal-in flex max-h-[92vh] w-full max-w-xl flex-col overflow-hidden rounded-2xl border border-border-subtle bg-surface shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-border-subtle px-5 py-4">
          <div>
            <h2 id="settings-modal-title" className="text-base font-bold text-ink">
              Sync, Backup &amp; Settings
            </h2>
            <p className="text-xs text-ink-muted">
              Runs 100% on Firebase Spark (free tier) — zero Cloud Functions, zero billing required.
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

        <div className="flex-1 space-y-5 overflow-y-auto p-5 soft-scroll">
          {/* Cloud Sync Section */}
          <section className="rounded-2xl border border-border-subtle bg-canvas/60 p-4 space-y-3">
            <div className="flex items-center justify-between">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-wide text-ink">
                {user ? (
                  <Cloud className="h-4 w-4 text-jade" />
                ) : (
                  <Database className="h-4 w-4 text-ink-secondary" />
                )}
                {user
                  ? 'Firebase Cloud Sync Active'
                  : isFirebaseConfigured
                    ? 'Firebase Ready — Sign In'
                    : 'Local Storage Mode'}
              </div>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  user ? 'bg-jade-soft text-jade' : 'bg-surface-muted text-ink-secondary'
                }`}
              >
                {user ? 'Synced' : 'Local'}
              </span>
            </div>

            {isFirebaseConfigured ? (
              user ? (
                <div className="space-y-3">
                  <div className="flex items-center justify-between rounded-xl border border-border-subtle bg-surface px-3.5 py-2.5 text-xs">
                    <div className="min-w-0 truncate">
                      <div className="font-semibold text-ink">
                        {user.displayName || 'Signed-in user'}
                      </div>
                      <div className="truncate text-ink-muted">{user.email || user.uid}</div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void onSignOut()}
                      className="inline-flex items-center gap-1 rounded-lg border border-border-subtle px-2.5 py-1.5 text-xs font-semibold text-ink-secondary hover:bg-surface-muted hover:text-ink"
                    >
                      <LogOut className="h-3.5 w-3.5" /> Sign Out
                    </button>
                  </div>
                  <p className="text-[11px] text-ink-muted">
                    Each loan is stored as a single Firestore document with offline caching enabled,
                    keeping daily usage well within the Spark free tier (50K reads / 20K writes per
                    day).
                  </p>
                  {localLoanCount > 0 && loans.length === 0 && (
                    <button
                      type="button"
                      onClick={() => void onMigrateLocalToCloud()}
                      className="w-full rounded-xl border border-jade/30 bg-jade-soft px-3 py-2 text-xs font-semibold text-jade transition hover:bg-jade hover:text-white"
                    >
                      Upload {localLoanCount} Local {localLoanCount === 1 ? 'Loan' : 'Loans'} to
                      Cloud
                    </button>
                  )}
                </div>
              ) : (
                <div className="space-y-3">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleGoogle()}
                    className="flex w-full items-center justify-center gap-2 rounded-xl border border-border-strong bg-surface px-4 py-2 text-xs font-semibold text-ink transition hover:bg-surface-muted"
                  >
                    <LogIn className="h-3.5 w-3.5 text-jade" />
                    Continue with Google
                  </button>

                  <form
                    onSubmit={handleEmailSubmit}
                    className="space-y-2 border-t border-border-subtle pt-3"
                  >
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      <input
                        type="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="Email address"
                        className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade"
                      />
                      <input
                        type="password"
                        required
                        minLength={6}
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="Password (min 6 chars)"
                        className="rounded-lg border border-border-subtle bg-surface px-3 py-2 text-xs text-ink outline-none focus:border-jade"
                      />
                    </div>
                    <div className="flex items-center justify-between">
                      <button
                        type="button"
                        onClick={() => setIsSignup((prev) => !prev)}
                        className="text-[11px] font-medium text-jade hover:underline"
                      >
                        {isSignup ? 'Already have an account? Sign in' : 'Need an account? Sign up'}
                      </button>
                      <button
                        type="submit"
                        disabled={busy}
                        className="rounded-lg bg-jade px-3.5 py-1.5 text-xs font-semibold text-white transition hover:bg-jade-hover disabled:opacity-50"
                      >
                        {isSignup ? 'Create Account' : 'Sign In'}
                      </button>
                    </div>
                  </form>
                </div>
              )
            ) : (
              <div className="space-y-2.5 text-xs text-ink-secondary">
                <p>
                  Configure Firebase in <code>.env</code> to enable free cloud sync across phone
                  &amp; desktop:
                </p>
                <div className="relative rounded-lg border border-border-subtle bg-surface p-2.5 font-mono text-[10px] leading-relaxed text-ink">
                  <pre className="overflow-x-auto pr-14">{ENV_TEMPLATE}</pre>
                  <button
                    type="button"
                    onClick={() => {
                      navigator.clipboard?.writeText(ENV_TEMPLATE).then(() => {
                        setCopiedEnv(true);
                        setTimeout(() => setCopiedEnv(false), 2000);
                      });
                    }}
                    className="absolute right-2 top-2 inline-flex items-center gap-1 rounded-md bg-surface-muted px-2 py-1 text-[10px] font-semibold text-ink-secondary hover:text-ink"
                  >
                    {copiedEnv ? (
                      <Check className="h-3 w-3 text-jade" />
                    ) : (
                      <Copy className="h-3 w-3" />
                    )}
                    {copiedEnv ? 'Copied' : 'Copy'}
                  </button>
                </div>
              </div>
            )}
          </section>

          {/* Preferences */}
          <section className="space-y-3">
            <h3 className="text-xs font-bold uppercase tracking-wide text-ink">Preferences</h3>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="block text-xs font-medium text-ink-secondary">
                  Currency Symbol
                </label>
                <input
                  type="text"
                  maxLength={5}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-ink-secondary">
                  Default Grace Days / Month
                </label>
                <input
                  type="number"
                  min="0"
                  max="31"
                  value={defaultGrace}
                  onChange={(e) => setDefaultGrace(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink tabular-nums outline-none focus:border-jade"
                />
              </div>
            </div>
            <button
              type="button"
              onClick={savePrefs}
              className="rounded-xl bg-ink px-4 py-1.5 text-xs font-semibold text-white transition hover:opacity-90"
            >
              Save Preferences
            </button>
          </section>

          {/* Backup & Export */}
          <section className="space-y-3 border-t border-border-subtle pt-4">
            <h3 className="text-xs font-bold uppercase tracking-wide text-ink">
              Backup &amp; Export
            </h3>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => exportLoansAsCSV(loans, preferences.currencySymbol)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5 text-jade" /> Export CSV
              </button>
              <button
                type="button"
                onClick={() => exportLoansAsJSON(loans, preferences)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink transition hover:bg-surface-muted"
              >
                <Download className="h-3.5 w-3.5 text-indigo-accent" /> Backup JSON
              </button>
              <button
                type="button"
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-semibold text-ink-secondary transition hover:bg-surface-muted hover:text-ink"
              >
                <Upload className="h-3.5 w-3.5" /> Restore JSON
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

        <div className="flex justify-end border-t border-border-subtle bg-canvas/40 px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-xl border border-border-subtle bg-surface px-4 py-2 text-xs font-semibold text-ink-secondary hover:bg-surface-muted"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}

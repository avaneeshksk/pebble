import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  User,
  createUserWithEmailAndPassword,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signInWithPopup,
  signOut,
} from 'firebase/auth';
import {
  Cloud,
  Database,
  LogIn,
  MessageSquareText,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
} from 'lucide-react';
import {
  Loan,
  LoanWithMetrics,
  PaymentEntry,
  PaymentStatus,
  UserPreferences,
} from './types';
import { getTodayISO } from './lib/date';
import { auth, googleProvider, isFirebaseConfigured } from './lib/firebase';
import {
  computeLoanMetrics,
  computePortfolioSummary,
  formatCurrency,
  generateId,
  sanitizeLoanForFirestore,
} from './lib/loanMath';
import { mergeKeywords } from './lib/smsParser';
import {
  batchUpsertCloudLoans,
  deleteCloudLoan,
  loadLocalLoans,
  loadLocalPreferences,
  saveCloudPreferences,
  saveLocalLoans,
  saveLocalPreferences,
  subscribeUserLoans,
  subscribeUserPreferences,
  upsertCloudLoan,
} from './lib/storage';
import { PortfolioStats } from './components/PortfolioStats';
import { LoanCard } from './components/LoanCard';
import { LoanFormModal } from './components/LoanFormModal';
import { SmsImportModal } from './components/SmsImportModal';
import { PaymentModal } from './components/PaymentModal';
import { SettingsModal } from './components/SettingsModal';

type FilterTab = 'active' | 'pending' | 'grace' | 'completed' | 'all' | 'archived';
type SortOption = 'pending' | 'missed' | 'ending' | 'balance' | 'newest';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'info' | 'error';
}

export function App() {
  const [todayISO] = useState(() => getTodayISO());
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(!isFirebaseConfigured);
  const [syncError, setSyncError] = useState('');

  // Auth gate form state (used when Firebase is configured and user is signed out)
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authIsSignup, setAuthIsSignup] = useState(false);
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [loans, setLoans] = useState<Loan[]>(() =>
    isFirebaseConfigured ? [] : loadLocalLoans(),
  );
  const [preferences, setPreferences] = useState<UserPreferences>(() =>
    loadLocalPreferences(),
  );
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => {
    if (isFirebaseConfigured) return new Set();
    const initial = loadLocalLoans();
    return initial.length > 0 ? new Set([initial[0].id]) : new Set();
  });

  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('active');
  const [sortBy, setSortBy] = useState<SortOption>('pending');

  const [showLoanModal, setShowLoanModal] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);

  const [smsModalState, setSmsModalState] = useState<{
    open: boolean;
    initialText: string;
    forcedLoanId: string | null;
  }>({ open: false, initialText: '', forcedLoanId: null });

  const [paymentModalState, setPaymentModalState] = useState<{
    loanId: string;
    date: string;
    mode: PaymentStatus;
  } | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, tone: ToastState['tone'] = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3400);
  }, []);

  // Capture Android Share Target / MacroDroid URL query (?sms=... or ?text=...)
  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const sharedSms = params.get('sms') || params.get('text') || '';
    if (sharedSms.trim()) {
      setSmsModalState({ open: true, initialText: sharedSms.trim(), forcedLoanId: null });
      window.history.replaceState({}, document.title, window.location.pathname);
    }
  }, []);

  // Observe Firebase Auth state when configured
  useEffect(() => {
    if (!isFirebaseConfigured || !auth) return;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setSyncError('');
      if (!nextUser) {
        setLoans([]);
        setExpandedIds(new Set());
      }
    });
    return unsub;
  }, []);

  // Subscribe to Firestore when signed in
  useEffect(() => {
    if (!user) return;
    const unsubLoans = subscribeUserLoans(
      user.uid,
      (cloudLoans) => {
        setLoans(cloudLoans);
        setSyncError('');
        setExpandedIds((prev) => {
          if (prev.size > 0 || cloudLoans.length === 0) return prev;
          return new Set([cloudLoans[0].id]);
        });
      },
      (err) => {
        setSyncError(err.message);
        notify('Firestore sync error — check rules/connection.', 'error');
      },
    );
    const unsubPrefs = subscribeUserPreferences(user.uid, (cloudPrefs) => {
      setPreferences(cloudPrefs);
    });
    return () => {
      unsubLoans();
      unsubPrefs();
    };
  }, [user, notify]);

  const isCloudMode = Boolean(user && isFirebaseConfigured);

  const persistLoan = useCallback(
    async (nextLoan: Loan) => {
      const clean = sanitizeLoanForFirestore(nextLoan);
      if (isCloudMode && user) {
        setLoans((prev) => {
          const exists = prev.some((l) => l.id === clean.id);
          return exists ? prev.map((l) => (l.id === clean.id ? clean : l)) : [clean, ...prev];
        });
        try {
          await upsertCloudLoan(user.uid, clean);
        } catch (err) {
          notify(
            err instanceof Error ? `Cloud save failed: ${err.message}` : 'Cloud save failed.',
            'error',
          );
        }
      } else {
        setLoans((prev) => {
          const exists = prev.some((l) => l.id === clean.id);
          const updated = exists
            ? prev.map((l) => (l.id === clean.id ? clean : l))
            : [clean, ...prev];
          saveLocalLoans(updated);
          return updated;
        });
      }
    },
    [isCloudMode, user, notify],
  );

  const removeLoan = useCallback(
    async (loanId: string) => {
      if (isCloudMode && user) {
        setLoans((prev) => prev.filter((l) => l.id !== loanId));
        try {
          await deleteCloudLoan(user.uid, loanId);
        } catch (err) {
          notify(
            err instanceof Error ? `Delete failed: ${err.message}` : 'Delete failed.',
            'error',
          );
        }
      } else {
        setLoans((prev) => {
          const updated = prev.filter((l) => l.id !== loanId);
          saveLocalLoans(updated);
          return updated;
        });
      }
    },
    [isCloudMode, user, notify],
  );

  const loansWithMetrics: LoanWithMetrics[] = useMemo(
    () => loans.map((loan) => ({ loan, metrics: computeLoanMetrics(loan, todayISO) })),
    [loans, todayISO],
  );

  const summary = useMemo(
    () => computePortfolioSummary(loansWithMetrics, todayISO),
    [loansWithMetrics, todayISO],
  );

  const tabCounts = useMemo(() => {
    const counts = { active: 0, pending: 0, grace: 0, completed: 0, all: 0, archived: 0 };
    for (const { loan, metrics } of loansWithMetrics) {
      if (loan.status === 'archived') {
        counts.archived += 1;
        continue;
      }
      counts.all += 1;
      const done = loan.status === 'completed' || metrics.isCompletedByPayment;
      if (done) {
        counts.completed += 1;
      } else {
        counts.active += 1;
        if (metrics.todayStatus === 'pending' || metrics.todayStatus === 'partial') {
          counts.pending += 1;
        }
        if (metrics.graceExceeded) {
          counts.grace += 1;
        }
      }
    }
    return counts;
  }, [loansWithMetrics]);

  const visibleLoans = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const filtered = loansWithMetrics.filter(({ loan, metrics }) => {
      const done = loan.status === 'completed' || metrics.isCompletedByPayment;
      const archived = loan.status === 'archived';

      if (filterTab === 'archived') {
        if (!archived) return false;
      } else {
        if (archived) return false;
        if (filterTab === 'active' && done) return false;
        if (
          filterTab === 'pending' &&
          (done || (metrics.todayStatus !== 'pending' && metrics.todayStatus !== 'partial'))
        ) {
          return false;
        }
        if (filterTab === 'grace' && (done || !metrics.graceExceeded)) return false;
        if (filterTab === 'completed' && !done) return false;
      }

      if (!q) return true;
      return (
        loan.borrowerName.toLowerCase().includes(q) ||
        loan.businessName.toLowerCase().includes(q) ||
        loan.phone.toLowerCase().includes(q) ||
        loan.matchKeywords.some((k) => k.toLowerCase().includes(q))
      );
    });

    const sorted = filtered.slice();
    sorted.sort((a, b) => {
      if (sortBy === 'pending') {
        const aPending =
          a.metrics.todayStatus === 'pending' || a.metrics.todayStatus === 'partial' ? 1 : 0;
        const bPending =
          b.metrics.todayStatus === 'pending' || b.metrics.todayStatus === 'partial' ? 1 : 0;
        if (aPending !== bPending) return bPending - aPending;
        if (a.metrics.graceExceeded !== b.metrics.graceExceeded) {
          return a.metrics.graceExceeded ? -1 : 1;
        }
        return b.metrics.missedDaysCount - a.metrics.missedDaysCount;
      }
      if (sortBy === 'missed') {
        return b.metrics.missedDaysCount - a.metrics.missedDaysCount;
      }
      if (sortBy === 'ending') {
        return a.metrics.effectiveEndDate.localeCompare(b.metrics.effectiveEndDate);
      }
      if (sortBy === 'balance') {
        return b.metrics.totalRemaining - a.metrics.totalRemaining;
      }
      return b.loan.createdAt.localeCompare(a.loan.createdAt);
    });
    return sorted;
  }, [loansWithMetrics, searchQuery, filterTab, sortBy]);

  function toggleExpand(loanId: string) {
    setExpandedIds((prev) => {
      const next = new Set(prev);
      if (next.has(loanId)) next.delete(loanId);
      else next.add(loanId);
      return next;
    });
  }

  function handleSaveLoan(savedLoan: Loan) {
    const isNew = !loans.some((l) => l.id === savedLoan.id);
    void persistLoan(savedLoan);
    if (isNew) {
      setExpandedIds((prev) => new Set([savedLoan.id, ...prev]));
      setFilterTab('active');
      notify(`Added loan for ${savedLoan.borrowerName}.`);
    } else {
      notify(`Updated ${savedLoan.borrowerName}'s loan.`);
    }
  }

  function handleQuickMarkPaid(loan: Loan, dateISO: string) {
    const existingPaid = loan.payments
      .filter((p) => p.date === dateISO && p.status === 'paid')
      .reduce((sum, p) => sum + p.amount, 0);
    const remainingForDay = Math.max(0, loan.dailyInstallment - existingPaid);
    const amountToLog = remainingForDay > 0.01 ? remainingForDay : loan.dailyInstallment;

    const entry: PaymentEntry = {
      id: generateId('pay'),
      date: dateISO,
      amount: Math.round(amountToLog * 100) / 100,
      status: 'paid',
      source: 'manual',
      ref: '',
      note: '',
      rawMessage: '',
      createdAt: new Date().toISOString(),
    };

    const updatedLoan: Loan = {
      ...loan,
      payments: [...loan.payments, entry],
      updatedAt: new Date().toISOString(),
    };
    const nextMetrics = computeLoanMetrics(updatedLoan, todayISO);
    if (nextMetrics.isCompletedByPayment && updatedLoan.status === 'active') {
      updatedLoan.status = 'completed';
    }
    void persistLoan(updatedLoan);
    notify(
      `Logged ${formatCurrency(entry.amount, preferences.currencySymbol)} for ${loan.borrowerName}.`,
    );
  }

  function handleAddPaymentEntry(loan: Loan, entry: PaymentEntry) {
    const updatedLoan: Loan = {
      ...loan,
      payments: [...loan.payments, entry],
      updatedAt: new Date().toISOString(),
    };
    const nextMetrics = computeLoanMetrics(updatedLoan, todayISO);
    if (nextMetrics.isCompletedByPayment && updatedLoan.status === 'active') {
      updatedLoan.status = 'completed';
    }
    void persistLoan(updatedLoan);
    notify(
      entry.status === 'excused'
        ? `Marked ${entry.date} as excused for ${loan.borrowerName}.`
        : `Recorded ${formatCurrency(entry.amount, preferences.currencySymbol)} for ${loan.borrowerName}.`,
    );
  }

  function handleDeletePaymentEntry(loan: Loan, paymentId: string) {
    const updatedLoan: Loan = {
      ...loan,
      payments: loan.payments.filter((p) => p.id !== paymentId),
      updatedAt: new Date().toISOString(),
    };
    const nextMetrics = computeLoanMetrics(updatedLoan, todayISO);
    if (!nextMetrics.isCompletedByPayment && updatedLoan.status === 'completed') {
      updatedLoan.status = 'active';
    }
    void persistLoan(updatedLoan);
    notify('Entry removed.', 'info');
  }

  function handleAddBonusGrace(loan: Loan, delta: number) {
    const nextBonus = Math.max(0, Math.min(365, loan.graceBonusDays + delta));
    void persistLoan({
      ...loan,
      graceBonusDays: nextBonus,
      updatedAt: new Date().toISOString(),
    });
    notify(`Granted +${delta} flexible grace day for ${loan.borrowerName}.`);
  }

  function handleToggleLoanStatus(loan: Loan, nextStatus: Loan['status']) {
    void persistLoan({
      ...loan,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    notify(
      nextStatus === 'completed'
        ? `Marked ${loan.borrowerName} as completed.`
        : nextStatus === 'archived'
          ? `Archived ${loan.borrowerName}.`
          : `Reopened ${loan.borrowerName}.`,
      'info',
    );
  }

  function handleCommitSmsPayments(
    updates: Array<{
      loanId: string;
      date: string;
      amount: number;
      ref: string;
      rawMessage: string;
      note: string;
      learnedKeys: string[];
    }>,
  ) {
    const groupedPayments = new Map<string, PaymentEntry[]>();
    const groupedKeys = new Map<string, string[]>();
    const now = new Date().toISOString();
    let totalNewKeysLearned = 0;

    for (const item of updates) {
      const entry: PaymentEntry = {
        id: generateId('sms'),
        date: item.date,
        amount: Math.round(item.amount * 100) / 100,
        status: 'paid',
        source: 'sms',
        ref: item.ref.slice(0, 100),
        note: item.note.slice(0, 300),
        rawMessage: item.rawMessage.slice(0, 600),
        createdAt: now,
      };
      const arr = groupedPayments.get(item.loanId);
      if (arr) arr.push(entry);
      else groupedPayments.set(item.loanId, [entry]);

      if (item.learnedKeys.length > 0) {
        const kArr = groupedKeys.get(item.loanId) ?? [];
        groupedKeys.set(item.loanId, [...kArr, ...item.learnedKeys]);
      }
    }

    const updatedLoans: Loan[] = [];
    for (const [loanId, entries] of groupedPayments.entries()) {
      const loan = loans.find((l) => l.id === loanId);
      if (!loan) continue;
      const incomingKeys = groupedKeys.get(loanId) ?? [];
      const mergedKeywords = mergeKeywords(loan.matchKeywords, incomingKeys);
      totalNewKeysLearned += Math.max(0, mergedKeywords.length - loan.matchKeywords.length);

      const next: Loan = sanitizeLoanForFirestore({
        ...loan,
        matchKeywords: mergedKeywords,
        payments: [...loan.payments, ...entries],
        updatedAt: now,
      });
      const m = computeLoanMetrics(next, todayISO);
      if (m.isCompletedByPayment && next.status === 'active') {
        next.status = 'completed';
      }
      updatedLoans.push(next);
    }

    if (isCloudMode && user) {
      setLoans((prev) => {
        const map = new Map(prev.map((l) => [l.id, l]));
        for (const u of updatedLoans) map.set(u.id, u);
        return Array.from(map.values());
      });
      void batchUpsertCloudLoans(user.uid, updatedLoans);
    } else {
      setLoans((prev) => {
        const map = new Map(prev.map((l) => [l.id, l]));
        for (const u of updatedLoans) map.set(u.id, u);
        const merged = Array.from(map.values());
        saveLocalLoans(merged);
        return merged;
      });
    }

    setExpandedIds((prev) => new Set([...groupedPayments.keys(), ...prev]));
    const learnedSuffix =
      totalNewKeysLearned > 0
        ? ` · Learned ${totalNewKeysLearned} new SMS ${totalNewKeysLearned === 1 ? 'key' : 'keys'}`
        : '';
    notify(
      `Recorded ${updates.length} SMS ${updates.length === 1 ? 'payment' : 'payments'}${learnedSuffix}.`,
    );
  }

  async function handleUpdatePreferences(nextPrefs: UserPreferences) {
    setPreferences(nextPrefs);
    if (isCloudMode && user) {
      await saveCloudPreferences(user.uid, nextPrefs);
    } else {
      saveLocalPreferences(nextPrefs);
    }
  }

  async function handleSignInGoogle() {
    if (!auth || !googleProvider) throw new Error('Firebase Auth not configured.');
    await signInWithPopup(auth, googleProvider);
    notify('Signed in with Google!');
  }

  async function handleSignInEmail(email: string, password: string, isSignup: boolean) {
    if (!auth) throw new Error('Firebase Auth not configured.');
    if (isSignup) {
      await createUserWithEmailAndPassword(auth, email, password);
    } else {
      await signInWithEmailAndPassword(auth, email, password);
    }
    notify(isSignup ? 'Account created & synced!' : 'Signed in!');
  }

  async function handleSignOut() {
    if (!auth) return;
    await signOut(auth);
    notify('Signed out.', 'info');
  }

  async function handleMigrateLocalToCloud() {
    if (!user) return;
    const localLoans = loadLocalLoans();
    if (localLoans.length === 0) return;
    await batchUpsertCloudLoans(user.uid, localLoans);
    notify(`Uploaded ${localLoans.length} local loans to Firestore.`);
  }

  function handleImportBackup(importedLoans: Loan[], importedPrefs?: UserPreferences) {
    const cleanLoans = importedLoans.map((l) => sanitizeLoanForFirestore(l));
    if (isCloudMode && user) {
      void batchUpsertCloudLoans(user.uid, cleanLoans);
    } else {
      setLoans(cleanLoans);
      saveLocalLoans(cleanLoans);
    }
    if (importedPrefs) {
      void handleUpdatePreferences(importedPrefs);
    }
  }

  async function handleGateEmailSubmit(e: FormEvent) {
    e.preventDefault();
    setAuthError('');
    setAuthBusy(true);
    try {
      await handleSignInEmail(authEmail.trim(), authPassword, authIsSignup);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  async function handleGateGoogle() {
    setAuthError('');
    setAuthBusy(true);
    try {
      await handleSignInGoogle();
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Google Sign-In failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  const activePaymentLoan = paymentModalState
    ? loans.find((l) => l.id === paymentModalState.loanId) ?? null
    : null;

  // Dedicated Sign-In Screen when Firebase is configured and user isn't signed in (zero demo accounts)
  if (isFirebaseConfigured && authReady && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-md rounded-2xl border border-border-subtle bg-surface p-6 shadow-[0_12px_40px_-16px_rgba(20,32,27,0.14)] sm:p-8">
          <div className="flex items-center gap-3">
            <img src="/pebble.svg" alt="Pebble" className="h-10 w-10 rounded-xl shadow-xs" />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-ink">Pebble</h1>
              <p className="text-xs font-medium text-ink-muted">
                Private daily micro-loan &amp; SMS installment ledger
              </p>
            </div>
          </div>

          <p className="mt-5 text-sm leading-relaxed text-ink-secondary">
            Sign in to access your loans securely synced on Firebase free tier. No demo data — your
            ledger is strictly private to your account.
          </p>

          <button
            type="button"
            disabled={authBusy}
            onClick={() => void handleGateGoogle()}
            className="mt-5 flex w-full items-center justify-center gap-2.5 rounded-xl border border-border-strong bg-surface px-4 py-2.5 text-sm font-semibold text-ink transition hover:bg-surface-muted disabled:opacity-50"
          >
            <LogIn className="h-4 w-4 text-jade" />
            Continue with Google
          </button>

          <div className="my-4 flex items-center gap-3 text-[11px] text-ink-muted">
            <span className="h-px flex-1 bg-border-subtle" />
            or use email
            <span className="h-px flex-1 bg-border-subtle" />
          </div>

          <form onSubmit={handleGateEmailSubmit} className="space-y-3">
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">Email</label>
              <input
                type="email"
                required
                value={authEmail}
                onChange={(e) => setAuthEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>
            <div>
              <label className="block text-xs font-semibold text-ink-secondary">Password</label>
              <input
                type="password"
                required
                minLength={6}
                value={authPassword}
                onChange={(e) => setAuthPassword(e.target.value)}
                placeholder="Minimum 6 characters"
                className="mt-1 w-full rounded-xl border border-border-subtle bg-surface px-3 py-2 text-sm text-ink outline-none focus:border-jade focus:ring-2 focus:ring-jade/15"
              />
            </div>

            {authError && <p className="text-xs font-semibold text-rose-accent">{authError}</p>}

            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-xl bg-jade py-2.5 text-sm font-semibold text-white transition hover:bg-jade-hover disabled:opacity-50"
            >
              {authIsSignup ? 'Create Free Account' : 'Sign In'}
            </button>
          </form>

          <div className="mt-4 flex items-center justify-between text-xs">
            <button
              type="button"
              onClick={() => {
                setAuthIsSignup((prev) => !prev);
                setAuthError('');
              }}
              className="font-medium text-jade hover:underline"
            >
              {authIsSignup ? 'Already have an account? Sign in' : 'New here? Create an account'}
            </button>
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-jade" /> Encrypted
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-16">
      {/* Top Header */}
      <header className="sticky top-0 z-30 border-b border-border-subtle/90 bg-canvas/88 backdrop-blur-md">
        <div className="mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-2.5">
            <img src="/pebble.svg" alt="Pebble" className="h-9 w-9 rounded-xl shadow-xs" />
            <div className="leading-tight">
              <div className="flex items-center gap-2">
                <h1 className="text-lg font-extrabold tracking-tight text-ink">Pebble</h1>
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className={`hidden items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold transition sm:inline-flex ${
                    isCloudMode
                      ? 'border-jade/25 bg-jade-soft text-jade hover:bg-jade hover:text-white'
                      : 'border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink'
                  }`}
                >
                  {isCloudMode ? (
                    <>
                      <Cloud className="h-2.5 w-2.5" /> Cloud Sync
                    </>
                  ) : (
                    <>
                      <Database className="h-2.5 w-2.5" /> Local
                    </>
                  )}
                </button>
              </div>
              <p className="text-[11px] font-medium text-ink-muted">
                Daily micro-loan &amp; SMS installment ledger
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setSmsModalState({ open: true, initialText: '', forcedLoanId: null })}
              className="inline-flex items-center gap-1.5 rounded-xl border border-border-strong bg-surface px-3 py-2 text-xs font-semibold text-ink shadow-[0_1px_2px_rgba(20,32,27,0.04)] transition hover:border-jade hover:text-jade"
            >
              <MessageSquareText className="h-4 w-4 text-jade" />
              <span className="hidden sm:inline">Check SMS</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setEditingLoan(null);
                setShowLoanModal(true);
              }}
              className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-3.5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-jade-hover active:scale-[0.98]"
            >
              <Plus className="h-4 w-4" />
              <span>New Loan</span>
            </button>
            <button
              type="button"
              onClick={() => setShowSettings(true)}
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-border-subtle bg-surface text-ink-secondary transition hover:border-border-strong hover:text-ink"
              aria-label="Settings and Firebase sync"
              title="Sync, Backup & Settings"
            >
              <Settings className="h-4 w-4" />
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-6xl space-y-5 px-4 pt-5 sm:px-6">
        {syncError && (
          <div className="rounded-xl border border-rose-200 bg-rose-soft/60 px-4 py-2.5 text-xs font-medium text-rose-accent">
            Cloud sync warning: {syncError}
          </div>
        )}

        {/* Show KPI summary strip once at least 1 loan exists */}
        {loans.length > 0 && (
          <PortfolioStats summary={summary} currencySymbol={preferences.currencySymbol} />
        )}

        {/* Controls */}
        {loans.length > 0 && (
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  ['active', 'Active', tabCounts.active],
                  ['pending', 'Pending Today', tabCounts.pending],
                  ['grace', 'Over Grace', tabCounts.grace],
                  ['completed', 'Completed', tabCounts.completed],
                  ['all', 'All', tabCounts.all],
                  ...(tabCounts.archived > 0
                    ? [['archived', 'Archived', tabCounts.archived]]
                    : []),
                ] as Array<[FilterTab, string, number]>
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterTab(key)}
                  className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-semibold transition ${
                    filterTab === key
                      ? 'bg-ink text-white shadow-xs'
                      : 'border border-border-subtle bg-surface text-ink-secondary hover:border-border-strong hover:text-ink'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`rounded-full px-1.5 py-px text-[10px] tabular-nums ${
                      filterTab === key
                        ? 'bg-white/20 text-white'
                        : key === 'grace' && count > 0
                          ? 'bg-rose-soft text-rose-accent'
                          : 'bg-surface-muted text-ink-muted'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              ))}
            </div>

            <div className="flex items-center gap-2">
              <div className="relative flex-1 sm:w-60 sm:flex-none">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search borrower, shop, UPI..."
                  className="w-full rounded-xl border border-border-subtle bg-surface py-2 pl-8.5 pr-3 text-xs text-ink outline-none transition focus:border-jade focus:ring-2 focus:ring-jade/15"
                />
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort loans"
                className="rounded-xl border border-border-subtle bg-surface px-3 py-2 text-xs font-medium text-ink-secondary outline-none transition focus:border-jade"
              >
                <option value="pending">Sort: Pending first</option>
                <option value="missed">Sort: Most missed</option>
                <option value="ending">Sort: Ending soonest</option>
                <option value="balance">Sort: Highest balance</option>
                <option value="newest">Sort: Newest</option>
              </select>
            </div>
          </div>
        )}

        {/* Loan Cards List / Clean Empty State */}
        {!authReady ? (
          <div className="rounded-2xl border border-border-subtle bg-surface p-10 text-center text-sm text-ink-muted">
            Connecting to Firebase...
          </div>
        ) : visibleLoans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong bg-surface/80 px-6 py-14 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-jade-soft text-jade">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-base font-bold text-ink">
              {loans.length === 0 ? 'Add your first micro-business loan' : 'No matching loans'}
            </h2>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-ink-muted">
              {loans.length === 0
                ? 'Paste the borrower’s 1st installment SMS right when creating the loan — Pebble automatically learns their UPI/sender key and checks the last 3 days for you.'
                : 'Try clearing your search or switching filter tabs.'}
            </p>
            <div className="mt-5 flex flex-wrap justify-center gap-2">
              {loans.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingLoan(null);
                    setShowLoanModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-5 py-2.5 text-xs font-semibold text-white shadow-xs transition hover:bg-jade-hover"
                >
                  <Plus className="h-4 w-4" /> Add Your First Loan
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setSearchQuery('');
                    setFilterTab('all');
                  }}
                  className="rounded-xl border border-border-strong bg-surface px-4 py-2 text-xs font-semibold text-ink hover:bg-surface-muted"
                >
                  Show All Loans
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-3">
            {visibleLoans.map((item) => (
              <LoanCard
                key={item.loan.id}
                item={item}
                currencySymbol={preferences.currencySymbol}
                expanded={expandedIds.has(item.loan.id)}
                onToggleExpand={() => toggleExpand(item.loan.id)}
                onQuickMarkPaid={handleQuickMarkPaid}
                onOpenPaymentModal={(loan, date, mode = 'paid') =>
                  setPaymentModalState({ loanId: loan.id, date, mode })
                }
                onDeletePaymentEntry={handleDeletePaymentEntry}
                onEditLoan={(loan) => {
                  setEditingLoan(loan);
                  setShowLoanModal(true);
                }}
                onOpenSmsForLoan={(loan) =>
                  setSmsModalState({ open: true, initialText: '', forcedLoanId: loan.id })
                }
                onAddBonusGrace={handleAddBonusGrace}
                onToggleLoanStatus={handleToggleLoanStatus}
                onDeleteLoan={(loan) => void removeLoan(loan.id)}
              />
            ))}
          </div>
        )}

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-border-subtle pt-4 text-[11px] text-ink-muted">
          <span>Click any loan card to expand its full breakdown &amp; last 3 days ledger.</span>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            className="font-medium text-ink-secondary hover:text-jade"
          >
            {isCloudMode ? 'Firebase Spark (Free Tier) · Synced' : 'Local Storage · Settings'}
          </button>
        </footer>
      </main>

      {/* Modals */}
      {showLoanModal && (
        <LoanFormModal
          existingLoan={editingLoan}
          currencySymbol={preferences.currencySymbol}
          defaultAllowedMissedPerMonth={preferences.defaultAllowedMissedPerMonth}
          onClose={() => {
            setShowLoanModal(false);
            setEditingLoan(null);
          }}
          onSave={handleSaveLoan}
        />
      )}

      {smsModalState.open && (
        <SmsImportModal
          loans={loans}
          currencySymbol={preferences.currencySymbol}
          initialText={smsModalState.initialText}
          forcedLoanId={smsModalState.forcedLoanId}
          onClose={() => setSmsModalState({ open: false, initialText: '', forcedLoanId: null })}
          onCommitPayments={handleCommitSmsPayments}
        />
      )}

      {activePaymentLoan && paymentModalState && (
        <PaymentModal
          loan={activePaymentLoan}
          initialDate={paymentModalState.date}
          initialMode={paymentModalState.mode}
          currencySymbol={preferences.currencySymbol}
          onClose={() => setPaymentModalState(null)}
          onAddEntry={handleAddPaymentEntry}
          onDeleteEntry={handleDeletePaymentEntry}
        />
      )}

      {showSettings && (
        <SettingsModal
          user={user}
          loans={loans}
          preferences={preferences}
          onClose={() => setShowSettings(false)}
          onUpdatePreferences={(p) => void handleUpdatePreferences(p)}
          onSignInGoogle={handleSignInGoogle}
          onSignInEmail={handleSignInEmail}
          onSignOut={handleSignOut}
          onMigrateLocalToCloud={handleMigrateLocalToCloud}
          onImportBackup={handleImportBackup}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`animate-toast-in fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl px-4 py-2.5 text-xs font-semibold shadow-lg ${
            toast.tone === 'error'
              ? 'bg-rose-accent text-white'
              : toast.tone === 'info'
                ? 'bg-ink text-white'
                : 'bg-jade text-white'
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}

export default App;

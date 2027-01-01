import { FormEvent, useCallback, useEffect, useMemo, useState } from 'react';
import {
  User,
  onAuthStateChanged,
  signInWithEmailAndPassword,
  signOut,
} from 'firebase/auth';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Calendar,
  ChevronLeft,
  ChevronRight,
  Download,
  MessageSquareText,
  Plus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  X,
} from 'lucide-react';
import {
  AppView,
  CapitalPoolData,
  ExtraPaymentAlert,
  Loan,
  LoanWithMetrics,
  ParsedSmsCandidate,
  PaymentEntry,
  UserPreferences,
} from './types';
import { getCashFlowEndDate, sanitizeCapitalPoolData } from './lib/capitalMath';
import {
  addDays,
  formatDisplayDate,
  formatWeekday,
  getEffectiveTodayISO,
} from './lib/date';
import { auth, isFirebaseConfigured } from './lib/firebase';
import {
  computeLoanMetrics,
  computePortfolioSummary,
  formatCurrency,
  generateId,
  round2,
  sanitizeLoanForFirestore,
} from './lib/loanMath';
import {
  NativeAppVersion,
  NativeUpdateInfo,
  NativeUpdateStatus,
  UPDATE_APK_FALLBACK_URL,
  UPDATE_API_URL,
  getNativeAppVersion,
  getNativeUser,
  isAndroidNativeApp,
  nativeBatchUpsertLoans,
  nativeDeleteLoan,
  nativeSaveCapitalPool,
  nativeSavePreferences,
  nativeUpsertLoan,
} from './lib/nativeBridge';
import { notifyPaymentPaid } from './lib/pushNotifications';
import {
  ExtraSplitPlan,
  detectExtraPayments,
  extractPayerLinkKeys,
  getBorrowerActiveLoans,
  mergeKeywords,
} from './lib/smsParser';
import {
  batchUpsertCloudLoans,
  deleteCloudLoan,
  loadLocalCapitalPool,
  loadLocalLoans,
  loadLocalPreferences,
  saveCloudCapitalPool,
  saveCloudPreferences,
  saveLocalCapitalPool,
  saveLocalLoans,
  saveLocalPreferences,
  subscribeUserCapitalPool,
  subscribeUserLoans,
  subscribeUserPreferences,
  upsertCloudLoan,
} from './lib/storage';
import { PortfolioStats } from './components/PortfolioStats';
import { TodayCollectionView } from './components/TodayCollectionView';
import { CapitalPoolView } from './components/CapitalPoolView';
import { LoanCard } from './components/LoanCard';
import { LoanFormModal, LoanFormPrefill } from './components/LoanFormModal';
import { SmsImportModal } from './components/SmsImportModal';
import { PaymentModal } from './components/PaymentModal';
import { CloseLoanModal } from './components/CloseLoanModal';
import { ConvertCashModal } from './components/ConvertCashModal';
import { CustomSelect, CustomSelectOption } from './components/CustomSelect';
import { SettingsModal } from './components/SettingsModal';

type FilterTab = 'active' | 'pending' | 'grace' | 'completed' | 'all' | 'archived';
type SortOption = 'pending' | 'missed' | 'ending' | 'balance' | 'newest';

interface ToastState {
  id: number;
  message: string;
  tone: 'success' | 'info' | 'error';
}

export function App() {
  const isNative = useMemo(() => isAndroidNativeApp(), []);
  const [preferences, setPreferences] = useState<UserPreferences>(() => loadLocalPreferences());
  const todayISO = useMemo(
    () => getEffectiveTodayISO(preferences.cutoffTime),
    [preferences.cutoffTime],
  );
  const [user, setUser] = useState<User | null>(null);
  const [nativeUser, setNativeUser] = useState<{ uid: string; email: string } | null>(() =>
    getNativeUser(),
  );
  const [authReady, setAuthReady] = useState(() => isNative || !isFirebaseConfigured);
  const [syncError, setSyncError] = useState('');

  // Email/Password auth gate (web only — Android handles single native login!)
  const [authEmail, setAuthEmail] = useState('');
  const [authPassword, setAuthPassword] = useState('');
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState('');

  const [appVersion] = useState<NativeAppVersion | null>(() => getNativeAppVersion());
  const [availableUpdate, setAvailableUpdate] = useState<NativeUpdateInfo | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [updateStatus, setUpdateStatus] = useState<NativeUpdateStatus>({
    state: 'idle',
    progress: 0,
    message: '',
  });

  const initialNativeLoans = useMemo<{ loans: Loan[]; loaded: boolean }>(() => {
    if (!isNative) return { loans: [], loaded: !isFirebaseConfigured };
    const nu = getNativeUser();
    if (!nu) return { loans: [], loaded: false };
    const sources: Array<string | null | undefined> = [window.__pebblePendingLoans];
    try {
      sources.push(window.PebbleNative?.getCachedLoansJson?.());
    } catch {
      // ignore on older APKs
    }
    try {
      sources.push(localStorage.getItem(`pebble_cache_${nu.uid}`));
    } catch {
      // ignore storage errors
    }
    for (const raw of sources) {
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return { loans: parsed as Loan[], loaded: true };
      } catch {
        // ignore corrupt entry and try next source
      }
    }
    return { loans: [], loaded: false };
  }, [isNative]);

  const [loans, setLoans] = useState<Loan[]>(() =>
    isNative ? initialNativeLoans.loans : isFirebaseConfigured ? [] : loadLocalLoans(),
  );
  const [loansLoaded, setLoansLoaded] = useState<boolean>(() => initialNativeLoans.loaded);
  const [loadTimedOut, setLoadTimedOut] = useState(false);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [activeView, setActiveView] = useState<AppView>(() => {
    try {
      const v = new URLSearchParams(window.location.search).get('view');
      if (v === 'today' || v === 'capital') return v;
    } catch {
      // ignore
    }
    return 'home';
  });
  const [todayViewDate, setTodayViewDate] = useState<string>(() => todayISO);
  const [capitalPool, setCapitalPool] = useState<CapitalPoolData>(() => loadLocalCapitalPool());

  const navigateToView = useCallback(
    (nextView: AppView) => {
      if (nextView === 'today') {
        setTodayViewDate(todayISO);
      }
      setActiveView(nextView);
      if (nextView === 'home') {
        window.scrollTo({ top: 0, behavior: 'auto' });
      } else {
        window.history.pushState({ pebbleView: nextView }, '');
        window.scrollTo({ top: 0, behavior: 'auto' });
      }
    },
    [todayISO],
  );

  useEffect(() => {
    const onPopState = () => {
      setActiveView('home');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterTab, setFilterTab] = useState<FilterTab>('active');
  const [sortBy, setSortBy] = useState<SortOption>('pending');

  const [showLoanModal, setShowLoanModal] = useState(false);
  const [editingLoan, setEditingLoan] = useState<Loan | null>(null);
  const [loanPrefill, setLoanPrefill] = useState<LoanFormPrefill | null>(null);
  const [dismissedExtraKeys, setDismissedExtraKeys] = useState<Set<string>>(() => new Set());
  const [splittingExtraKey, setSplittingExtraKey] = useState<string | null>(null);
  const [splitTargetLoanId, setSplitTargetLoanId] = useState<string>('');
  const [splitAmountStr, setSplitAmountStr] = useState<string>('');
  const [splitLinkKeys, setSplitLinkKeys] = useState<boolean>(true);

  const [smsModalState, setSmsModalState] = useState<{
    open: boolean;
    initialText: string;
    forcedLoanId: string | null;
  }>({ open: false, initialText: '', forcedLoanId: null });

  const [paymentModalState, setPaymentModalState] = useState<{
    loanId: string;
    date: string;
  } | null>(null);

  const [closeLoanId, setCloseLoanId] = useState<string | null>(null);

  const [showSettings, setShowSettings] = useState(false);
  const [showConvertCashModal, setShowConvertCashModal] = useState(false);
  const [toast, setToast] = useState<ToastState | null>(null);

  const notify = useCallback((message: string, tone: ToastState['tone'] = 'success') => {
    const id = Date.now();
    setToast({ id, message, tone });
    setTimeout(() => {
      setToast((prev) => (prev?.id === id ? null : prev));
    }, 3200);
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

  // Wire Android native bridge callbacks (single login + real-time Firestore push from Kotlin!)
  useEffect(() => {
    if (!isNative) return;
    setNativeUser(getNativeUser());
    setAuthReady(true);

    const applyLoansJson = (loansJson: string) => {
      try {
        const parsed = JSON.parse(loansJson);
        if (!Array.isArray(parsed)) throw new Error('Invalid loans payload');
        setLoans(parsed as Loan[]);
        setLoansLoaded(true);
        setSyncError('');
        setLoadTimedOut(false);
        const nu = getNativeUser();
        if (nu) {
          try {
            localStorage.setItem(`pebble_cache_${nu.uid}`, loansJson);
          } catch {
            // ignore quota errors
          }
        }
      } catch {
        setSyncError('Received invalid loan data. Tap Retry to reload.');
        setLoansLoaded(true);
        setLoadTimedOut(false);
      }
    };

    const applyPrefsJson = (prefsJson: string) => {
      try {
        const parsed = JSON.parse(prefsJson) as UserPreferences;
        setPreferences(parsed);
      } catch {
        // ignore
      }
    };

    const applyCapitalJson = (capitalJson: string) => {
      try {
        const parsed = sanitizeCapitalPoolData(JSON.parse(capitalJson) as Partial<CapitalPoolData>);
        setCapitalPool(parsed);
        saveLocalCapitalPool(parsed);
      } catch {
        // ignore
      }
    };

    window.__pebbleOnLoans = applyLoansJson;

    window.__pebbleOnLoansError = (message: string) => {
      setSyncError(message || 'Unable to load loans right now.');
      setLoansLoaded(true);
      setLoadTimedOut(false);
    };

    window.__pebbleOnPrefs = applyPrefsJson;
    window.__pebbleOnCapital = applyCapitalJson;

    window.__pebbleOpenSmsModal = () => {
      setSmsModalState({ open: true, initialText: '', forcedLoanId: null });
    };

    window.__pebbleOnToast = (message: string, tone = 'success') => {
      notify(message, tone);
    };

    // Flush any pushes that arrived before React mounted its effect handlers.
    const pendingLoans = window.__pebblePendingLoans;
    window.__pebblePendingLoans = null;
    if (pendingLoans) {
      applyLoansJson(pendingLoans);
    } else {
      try {
        const nativeCached = window.PebbleNative?.getCachedLoansJson?.();
        if (nativeCached) applyLoansJson(nativeCached);
      } catch {
        // ignore on older APKs
      }
    }

    const pendingPrefs = window.__pebblePendingPrefs;
    window.__pebblePendingPrefs = null;
    if (pendingPrefs) {
      applyPrefsJson(pendingPrefs);
    } else {
      try {
        const nativePrefs = window.PebbleNative?.getCachedPrefsJson?.();
        if (nativePrefs) applyPrefsJson(nativePrefs);
      } catch {
        // ignore on older APKs
      }
    }

    const pendingCapital = window.__pebblePendingCapital;
    window.__pebblePendingCapital = null;
    if (pendingCapital) {
      applyCapitalJson(pendingCapital);
    } else {
      try {
        const nativeCapital = window.PebbleNative?.getCachedCapitalJson?.();
        if (nativeCapital) applyCapitalJson(nativeCapital);
      } catch {
        // ignore on older APKs
      }
    }

    const pendingError = window.__pebblePendingLoansError;
    window.__pebblePendingLoansError = null;
    if (pendingError && !pendingLoans) {
      setSyncError(pendingError);
      setLoansLoaded(true);
      setLoadTimedOut(false);
    }

    if (window.__pebblePendingOpenSms) {
      window.__pebblePendingOpenSms = false;
      setSmsModalState({ open: true, initialText: '', forcedLoanId: null });
    }

    window.__pebbleOnUpdateStatus = (statusJson: string) => {
      try {
        const parsed = JSON.parse(statusJson) as Partial<NativeUpdateStatus>;
        if (!parsed.state) return;
        setUpdateStatus({
          state: parsed.state,
          progress: typeof parsed.progress === 'number' ? parsed.progress : 0,
          message: parsed.message || '',
        });
      } catch {
        // ignore malformed status
      }
    };

    // Tell native Android that handlers are registered so it can re-push the latest snapshot.
    try {
      window.PebbleNative?.onWebReady?.();
    } catch {
      // ignore on older APKs
    }

    return () => {
      delete window.__pebbleOnLoans;
      delete window.__pebbleOnLoansError;
      delete window.__pebbleOnPrefs;
      delete window.__pebbleOnCapital;
      delete window.__pebbleOpenSmsModal;
      delete window.__pebbleOnToast;
      delete window.__pebbleOnUpdateStatus;
    };
  }, [isNative, notify]);

  const checkForUpdate = useCallback(
    async (silent = false) => {
      if (!isNative) return;
      if (!silent) {
        setUpdateStatus({ state: 'checking', progress: 0, message: 'Checking GitHub Releases...' });
      }
      try {
        const res = await fetch(UPDATE_API_URL, {
          cache: 'no-store',
          headers: { Accept: 'application/vnd.github+json' },
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const rel = (await res.json()) as {
          tag_name?: string;
          body?: string;
          published_at?: string;
          assets?: Array<{ name?: string; browser_download_url?: string }>;
        };
        const versionName = (rel.tag_name || '').replace(/^v/i, '').trim();
        const codeMatch = versionName.match(/(\d+)$/);
        const versionCode = codeMatch ? Number.parseInt(codeMatch[1], 10) : 0;
        const apkAsset = rel.assets?.find((a) => a.name === 'pebble.apk');
        const apkUrl = apkAsset?.browser_download_url || UPDATE_APK_FALLBACK_URL;
        if (!versionCode || !versionName) {
          throw new Error('Could not parse latest release version.');
        }
        const info: NativeUpdateInfo = {
          versionCode,
          versionName,
          apkUrl,
          releaseNotes: rel.body?.trim() || undefined,
          publishedAt: rel.published_at,
        };
        const currentCode = appVersion?.versionCode ?? 0;
        if (info.versionCode > currentCode) {
          setAvailableUpdate(info);
          setUpdateBannerDismissed(false);
          if (!silent) {
            setUpdateStatus({
              state: 'idle',
              progress: 0,
              message: `Update v${info.versionName} is ready to install.`,
            });
          }
        } else {
          setAvailableUpdate(null);
          if (!silent) {
            setUpdateStatus({
              state: 'up_to_date',
              progress: 0,
              message: `You're on the latest version (v${appVersion?.versionName ?? '1.0'}).`,
            });
          }
        }
      } catch (err) {
        if (!silent) {
          setUpdateStatus({
            state: 'error',
            progress: 0,
            message: err instanceof Error ? `Check failed: ${err.message}` : 'Could not check for updates.',
          });
        }
      }
    },
    [isNative, appVersion],
  );

  const handleStartUpdate = useCallback((info: NativeUpdateInfo) => {
    const bridge = window.PebbleNative;
    if (bridge?.downloadAndInstallUpdate) {
      setUpdateStatus({ state: 'downloading', progress: 0, message: 'Starting download...' });
      bridge.downloadAndInstallUpdate(info.apkUrl || UPDATE_APK_FALLBACK_URL);
    } else {
      window.open(info.apkUrl || UPDATE_APK_FALLBACK_URL, '_blank', 'noopener,noreferrer');
    }
  }, []);

  useEffect(() => {
    if (!isNative) return;
    void checkForUpdate(true);
  }, [isNative, checkForUpdate]);

  // Observe Firebase Web Auth state (only in regular browsers, NOT inside Android WebView!)
  useEffect(() => {
    if (isNative || !isFirebaseConfigured || !auth) return;
    const unsub = onAuthStateChanged(auth, (nextUser) => {
      setUser(nextUser);
      setAuthReady(true);
      setSyncError('');
      if (!nextUser) {
        setLoans([]);
        setLoansLoaded(false);
        setExpandedId(null);
      } else {
        try {
          const cached = localStorage.getItem(`pebble_cache_${nextUser.uid}`);
          if (cached) {
            setLoans(JSON.parse(cached) as Loan[]);
            setLoansLoaded(true);
          } else {
            setLoansLoaded(false);
          }
        } catch {
          setLoansLoaded(false);
        }
      }
    });
    return unsub;
  }, [isNative]);

  // Subscribe to Web Firestore when signed in via browser
  useEffect(() => {
    if (isNative || !user) return;
    const unsubLoans = subscribeUserLoans(
      user.uid,
      (cloudLoans) => {
        setLoans(cloudLoans);
        setLoansLoaded(true);
        setSyncError('');
        try {
          localStorage.setItem(`pebble_cache_${user.uid}`, JSON.stringify(cloudLoans));
        } catch {
          // ignore quota errors
        }
      },
      (err) => {
        setLoansLoaded(true);
        setSyncError(err.message);
        notify('Unable to refresh right now. Check your connection.', 'error');
      },
    );
    const unsubPrefs = subscribeUserPreferences(user.uid, (cloudPrefs) => {
      setPreferences(cloudPrefs);
    });
    const unsubCapital = subscribeUserCapitalPool(user.uid, (cloudCapital) => {
      setCapitalPool(cloudCapital);
      saveLocalCapitalPool(cloudCapital);
    });
    return () => {
      unsubLoans();
      unsubPrefs();
      unsubCapital();
    };
  }, [isNative, user, notify]);

  const isCloudMode = Boolean(isNative ? nativeUser : user && isFirebaseConfigured);
  const currentUserEmail = isNative ? nativeUser?.email ?? null : user?.email ?? null;

  useEffect(() => {
    if (!isCloudMode || loansLoaded || loans.length > 0) {
      setLoadTimedOut(false);
      return;
    }
    const timer = window.setTimeout(() => {
      setLoadTimedOut(true);
      if (isNative) {
        try {
          window.PebbleNative?.refreshLoans?.();
        } catch {
          // ignore on older APKs
        }
      }
    }, 6000);
    return () => window.clearTimeout(timer);
  }, [isCloudMode, isNative, loansLoaded, loans.length]);

  const handleRetryLoans = useCallback(() => {
    setSyncError('');
    setLoadTimedOut(false);
    if (isNative && window.PebbleNative?.refreshLoans) {
      setLoansLoaded(false);
      window.PebbleNative.refreshLoans();
    } else {
      window.location.reload();
    }
  }, [isNative]);

  const persistCapitalPool = useCallback(
    async (nextCapital: CapitalPoolData) => {
      const clean = sanitizeCapitalPoolData({
        ...nextCapital,
        updatedAt: new Date().toISOString(),
      });
      setCapitalPool(clean);
      saveLocalCapitalPool(clean);

      if (isNative) {
        nativeSaveCapitalPool(clean);
      } else if (user && isFirebaseConfigured) {
        try {
          await saveCloudCapitalPool(user.uid, clean);
        } catch (err) {
          notify(
            err instanceof Error
              ? `Could not save Capital Pool: ${err.message}`
              : 'Could not save Capital Pool.',
            'error',
          );
        }
      }
    },
    [isNative, user, notify],
  );

  const persistLoan = useCallback(
    async (nextLoan: Loan) => {
      const clean = sanitizeLoanForFirestore(nextLoan);
      setLoans((prev) => {
        const exists = prev.some((l) => l.id === clean.id);
        const updated = exists
          ? prev.map((l) => (l.id === clean.id ? clean : l))
          : [clean, ...prev];
        if (!isCloudMode) saveLocalLoans(updated);
        return updated;
      });

      if (isNative) {
        nativeUpsertLoan(clean);
      } else if (user && isFirebaseConfigured) {
        try {
          await upsertCloudLoan(user.uid, clean);
        } catch (err) {
          notify(
            err instanceof Error ? `Could not save changes: ${err.message}` : 'Could not save changes.',
            'error',
          );
        }
      }
    },
    [isNative, isCloudMode, user, notify],
  );

  const removeLoan = useCallback(
    async (loanId: string) => {
      setLoans((prev) => {
        const updated = prev.filter((l) => l.id !== loanId);
        if (!isCloudMode) saveLocalLoans(updated);
        return updated;
      });

      if (isNative) {
        nativeDeleteLoan(loanId);
      } else if (user && isFirebaseConfigured) {
        try {
          await deleteCloudLoan(user.uid, loanId);
        } catch (err) {
          notify(
            err instanceof Error ? `Delete failed: ${err.message}` : 'Delete failed.',
            'error',
          );
        }
      }
    },
    [isNative, isCloudMode, user, notify],
  );

  const loansWithMetrics: LoanWithMetrics[] = useMemo(
    () => loans.map((loan) => ({ loan, metrics: computeLoanMetrics(loan, todayISO) })),
    [loans, todayISO],
  );

  const summary = useMemo(
    () => computePortfolioSummary(loansWithMetrics, todayISO),
    [loansWithMetrics, todayISO],
  );

  const cashFlowEndDate = useMemo(
    () => getCashFlowEndDate(loansWithMetrics, todayISO),
    [loansWithMetrics, todayISO],
  );

  const unconvertedCash = useMemo(() => {
    let total = 0;
    let count = 0;
    for (const loan of loans) {
      if (loan.status === 'archived') continue;
      for (const p of loan.payments) {
        if (
          p.status === 'paid' &&
          p.source === 'manual' &&
          p.amount > 0 &&
          !p.convertedTag
        ) {
          total += p.amount;
          count += 1;
        }
      }
    }
    return { total: round2(total), count };
  }, [loans]);

  const extraPaymentAlerts = useMemo(
    () =>
      detectExtraPayments(loans, todayISO).filter((a) => !dismissedExtraKeys.has(a.key)),
    [loans, todayISO, dismissedExtraKeys],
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
    setExpandedId((prev) => (prev === loanId ? null : loanId));
  }

  function handleSaveLoan(savedLoan: Loan, splitPlans?: ExtraSplitPlan[]) {
    const isNew = !loans.some((l) => l.id === savedLoan.id);
    if (!isNew || !splitPlans || splitPlans.length === 0) {
      void persistLoan(savedLoan);
      if (isNew) {
        setFilterTab('active');
        notify(`Added ${savedLoan.borrowerName}.`);
      } else {
        notify(`Updated ${savedLoan.borrowerName}.`);
      }
      return;
    }

    const nowIso = new Date().toISOString();
    const splitsByDonor = new Map<string, ExtraSplitPlan[]>();
    for (const plan of splitPlans) {
      if (plan.moveAmount <= 0.01 || plan.donorLoanId === savedLoan.id) continue;
      const list = splitsByDonor.get(plan.donorLoanId) ?? [];
      list.push(plan);
      splitsByDonor.set(plan.donorLoanId, list);
    }

    const appliedPayments: PaymentEntry[] = [];
    const inheritedPayerKeys: string[] = [];
    const touchedDonorLoans: Loan[] = [];
    let movedTotal = 0;

    const updatedExisting = loans.map((loan) => {
      const plans = splitsByDonor.get(loan.id);
      if (!plans || plans.length === 0) return loan;

      const planByPayId = new Map(plans.map((pl) => [pl.donorPaymentId, pl]));
      let changed = false;
      const nextPayments: PaymentEntry[] = [];
      const movedFromDonor: PaymentEntry[] = [];

      for (const p of loan.payments) {
        const pl = planByPayId.get(p.id);
        if (!pl || p.status !== 'paid' || p.convertedTag === 'C' || p.convertedTag === 'L') {
          nextPayments.push(p);
          continue;
        }
        const safeMove = Math.round(Math.min(pl.moveAmount, p.amount) * 100) / 100;
        if (safeMove <= 0.01) {
          nextPayments.push(p);
          continue;
        }

        const remainingAmt = Math.round((p.amount - safeMove) * 100) / 100;
        changed = true;
        movedTotal = Math.round((movedTotal + safeMove) * 100) / 100;
        movedFromDonor.push(p);

        appliedPayments.push({
          id: generateId(p.source === 'sms' ? 'sms' : 'pay'),
          date: p.date,
          amount: safeMove,
          status: 'paid',
          source: p.source,
          ref: p.ref,
          note: `Split from ${loan.borrowerName} (${formatCurrency(p.amount, preferences.currencySymbol)} payment)`,
          rawMessage: p.rawMessage,
          createdAt: nowIso,
        });

        if (remainingAmt > 0.01) {
          const splitNote = `Split ${formatCurrency(safeMove, preferences.currencySymbol)} to ${savedLoan.borrowerName}`;
          nextPayments.push({
            ...p,
            amount: remainingAmt,
            note: p.note ? `${p.note} · ${splitNote}` : splitNote,
          });
        }
        // If remainingAmt <= 0.01, the entire entry moved cleanly to the new loan.
      }

      if (!changed) return loan;
      inheritedPayerKeys.push(...extractPayerLinkKeys(loan, movedFromDonor));
      const cleanedDonor = sanitizeLoanForFirestore({
        ...loan,
        payments: nextPayments,
        updatedAt: nowIso,
      });
      touchedDonorLoans.push(cleanedDonor);
      return cleanedDonor;
    });

    const cleanNewLoan = sanitizeLoanForFirestore({
      ...savedLoan,
      matchKeywords: mergeKeywords(savedLoan.matchKeywords, inheritedPayerKeys),
      payments: [...savedLoan.payments, ...appliedPayments],
      updatedAt: nowIso,
    });

    const nextAllLoans = [cleanNewLoan, ...updatedExisting];
    const touchedLoans = [cleanNewLoan, ...touchedDonorLoans];

    setLoans(nextAllLoans);
    if (!isCloudMode) saveLocalLoans(nextAllLoans);

    if (isNative) {
      nativeBatchUpsertLoans(touchedLoans);
    } else if (user && isFirebaseConfigured) {
      void batchUpsertCloudLoans(user.uid, touchedLoans).catch((err) => {
        notify(
          err instanceof Error
            ? `Could not save loan split: ${err.message}`
            : 'Could not save loan split.',
          'error',
        );
      });
    }

    setFilterTab('active');
    if (movedTotal > 0.01) {
      notify(
        `Added ${savedLoan.borrowerName} · Moved ${formatCurrency(movedTotal, preferences.currencySymbol)} extra from existing loan.`,
      );
    } else {
      notify(`Added ${savedLoan.borrowerName}.`);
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
    void notifyPaymentPaid({
      borrowerName: loan.borrowerName,
      amount: entry.amount,
      date: entry.date,
      source: 'Manual',
      tag: `pay-${loan.id}-${entry.date}`,
    });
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
    if (entry.status === 'paid' && entry.amount > 0) {
      void notifyPaymentPaid({
        borrowerName: loan.borrowerName,
        amount: entry.amount,
        date: entry.date,
        source: entry.source === 'sms' ? 'UPI' : 'Cash',
        tag: `pay-${loan.id}-${entry.date}`,
      });
    }
    notify(
      `Recorded ${formatCurrency(entry.amount, preferences.currencySymbol)} for ${loan.borrowerName}.`,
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
    notify(`+${delta} grace day for ${loan.borrowerName}.`);
  }

  function handleConvertCashEntries(
    targets: Array<{ loanId: string; paymentId: string }>,
    tag: 'C' | 'L',
    info: string,
  ) {
    if (targets.length === 0) return;
    const byLoan = new Map<string, Set<string>>();
    for (const t of targets) {
      let set = byLoan.get(t.loanId);
      if (!set) {
        set = new Set();
        byLoan.set(t.loanId, set);
      }
      set.add(t.paymentId);
    }

    const nowIso = new Date().toISOString();
    const touchedLoans: Loan[] = [];
    const nextAllLoans = loans.map((loan) => {
      const paymentIds = byLoan.get(loan.id);
      if (!paymentIds) return loan;
      const updated = sanitizeLoanForFirestore({
        ...loan,
        payments: loan.payments.map((p) =>
          paymentIds.has(p.id)
            ? {
                ...p,
                convertedTag: tag,
                ...(info ? { convertedInfo: info } : {}),
              }
            : p,
        ),
        updatedAt: nowIso,
      });
      touchedLoans.push(updated);
      return updated;
    });

    if (touchedLoans.length === 0) return;
    setLoans(nextAllLoans);
    if (!isCloudMode) saveLocalLoans(nextAllLoans);

    if (isNative) {
      nativeBatchUpsertLoans(touchedLoans);
    } else if (user && isFirebaseConfigured) {
      void batchUpsertCloudLoans(user.uid, touchedLoans).catch((err) => {
        notify(
          err instanceof Error
            ? `Could not save conversions: ${err.message}`
            : 'Could not save conversions.',
          'error',
        );
      });
    }

    notify(
      tag === 'C'
        ? `Marked ${targets.length} cash ${targets.length === 1 ? 'entry' : 'entries'} as UPI (C).`
        : `Marked ${targets.length} cash ${targets.length === 1 ? 'entry' : 'entries'} as Loaned (L).`,
    );
  }

  function handleUndoCashConversion(loan: Loan, paymentId: string) {
    const updated: Loan = {
      ...loan,
      payments: loan.payments.map((p) => {
        if (p.id !== paymentId) return p;
        const { convertedTag: _tag, convertedInfo: _info, ...rest } = p;
        return rest;
      }),
      updatedAt: new Date().toISOString(),
    };
    void persistLoan(updated);
    notify(`Removed conversion tag for ${loan.borrowerName}.`, 'info');
  }

  function handleToggleLoanStatus(loan: Loan, nextStatus: Loan['status']) {
    void persistLoan({
      ...loan,
      status: nextStatus,
      updatedAt: new Date().toISOString(),
    });
    notify(
      nextStatus === 'completed'
        ? `Closed ${loan.borrowerName}.`
        : nextStatus === 'archived'
          ? `Archived ${loan.borrowerName}.`
          : `Reopened ${loan.borrowerName}.`,
      'info',
    );
  }

  function handleRequestNewLoanForExtra(anchorLoan: Loan, extraAmount: number, date: string) {
    setEditingLoan(null);
    setLoanPrefill({
      anchorLoanId: anchorLoan.id,
      borrowerName: anchorLoan.borrowerName,
      businessName: anchorLoan.businessName,
      phone: anchorLoan.phone,
      matchKeywords: anchorLoan.matchKeywords,
      dailyInstallment: extraAmount,
      startDate: date,
      notes: 'Additional loan',
    });
    setShowLoanModal(true);
  }

  function handleSplitExtraToExistingLoan(
    alert: ExtraPaymentAlert,
    targetLoanId: string,
    requestedAmount: number,
    linkSenderKeys: boolean,
  ) {
    const targetLoan = loans.find((l) => l.id === targetLoanId && l.status === 'active');
    if (!targetLoan) {
      notify('Select an active loan to split into.', 'error');
      return;
    }

    const cleanRequested = round2(requestedAmount);
    if (!Number.isFinite(cleanRequested) || cleanRequested <= 0.01) {
      notify('Enter an amount greater than 0.', 'error');
      return;
    }

    const anchorLoan = loans.find((l) => l.id === alert.anchorLoan.id) ?? alert.anchorLoan;
    const donorGroup = getBorrowerActiveLoans(anchorLoan, loans).filter(
      (l) => l.id !== targetLoan.id,
    );
    const donorIds = new Set(donorGroup.map((l) => l.id));

    // Collect splittable entries on alert.date, preferring SMS entries and largest amount.
    const candidates: Array<{ loanId: string; paymentId: string; amount: number; source: string }> = [];
    for (const dLoan of donorGroup) {
      for (const p of dLoan.payments) {
        if (p.status !== 'paid' || p.date !== alert.date || p.amount <= 0) continue;
        if (p.convertedTag === 'C' || p.convertedTag === 'L') continue;
        if (p.note && /final settlement/i.test(p.note)) continue;
        candidates.push({
          loanId: dLoan.id,
          paymentId: p.id,
          amount: p.amount,
          source: p.source,
        });
      }
    }
    candidates.sort((a, b) => {
      if (a.source !== b.source) return a.source === 'sms' ? -1 : 1;
      return b.amount - a.amount;
    });

    const moveByKey = new Map<string, number>();
    let remaining = cleanRequested;
    for (const cand of candidates) {
      if (remaining <= 0.01) break;
      const take = round2(Math.min(remaining, cand.amount));
      if (take <= 0.01) continue;
      moveByKey.set(`${cand.loanId}::${cand.paymentId}`, take);
      remaining = round2(remaining - take);
    }

    if (moveByKey.size === 0) {
      notify('No splittable payment entry found on that date.', 'error');
      return;
    }

    const nowIso = new Date().toISOString();
    const addedToTarget: PaymentEntry[] = [];
    const learnedKeys: string[] = [];
    const touchedLoans: Loan[] = [];
    let movedTotal = 0;

    const updatedLoans = loans.map((loan) => {
      if (!donorIds.has(loan.id)) return loan;
      let changed = false;
      const nextPayments: PaymentEntry[] = [];
      const movedFromThisLoan: PaymentEntry[] = [];

      for (const p of loan.payments) {
        const take = moveByKey.get(`${loan.id}::${p.id}`);
        if (!take) {
          nextPayments.push(p);
          continue;
        }
        const safeMove = round2(Math.min(take, p.amount));
        if (safeMove <= 0.01) {
          nextPayments.push(p);
          continue;
        }
        const left = round2(p.amount - safeMove);
        changed = true;
        movedTotal = round2(movedTotal + safeMove);
        movedFromThisLoan.push(p);

        addedToTarget.push({
          id: generateId(p.source === 'sms' ? 'sms' : 'pay'),
          date: p.date,
          amount: safeMove,
          status: 'paid',
          source: p.source,
          ref: p.ref,
          note: `Split from ${loan.borrowerName} (${formatCurrency(p.amount, preferences.currencySymbol)} payment)`,
          rawMessage: p.rawMessage,
          createdAt: nowIso,
        });

        if (left > 0.01) {
          const splitNote = `Split ${formatCurrency(safeMove, preferences.currencySymbol)} to ${targetLoan.borrowerName}`;
          nextPayments.push({
            ...p,
            amount: left,
            note: p.note ? `${p.note} · ${splitNote}` : splitNote,
          });
        }
      }

      if (!changed) return loan;
      if (linkSenderKeys) {
        learnedKeys.push(...extractPayerLinkKeys(loan, movedFromThisLoan));
      }
      const cleanDonor = sanitizeLoanForFirestore({
        ...loan,
        payments: nextPayments,
        updatedAt: nowIso,
      });
      touchedLoans.push(cleanDonor);
      return cleanDonor;
    });

    if (movedTotal <= 0.01) {
      notify('Nothing could be moved.', 'error');
      return;
    }

    const finalAllLoans = updatedLoans.map((loan) => {
      if (loan.id !== targetLoan.id) return loan;
      const cleanTarget = sanitizeLoanForFirestore({
        ...loan,
        matchKeywords: linkSenderKeys
          ? mergeKeywords(loan.matchKeywords, learnedKeys)
          : loan.matchKeywords,
        payments: [...loan.payments, ...addedToTarget],
        updatedAt: nowIso,
      });
      touchedLoans.push(cleanTarget);
      return cleanTarget;
    });

    setLoans(finalAllLoans);
    if (!isCloudMode) saveLocalLoans(finalAllLoans);

    if (isNative) {
      nativeBatchUpsertLoans(touchedLoans);
    } else if (user && isFirebaseConfigured) {
      void batchUpsertCloudLoans(user.uid, touchedLoans).catch((err) => {
        notify(
          err instanceof Error ? `Could not save split: ${err.message}` : 'Could not save split.',
          'error',
        );
      });
    }

    setSplittingExtraKey(null);
    setSplitTargetLoanId('');
    setSplitAmountStr('');

    const keyMsg =
      linkSenderKeys && learnedKeys.length > 0
        ? ` · Auto-split linked (${learnedKeys[0]})`
        : '';
    notify(
      `Moved ${formatCurrency(movedTotal, preferences.currencySymbol)} to ${targetLoan.borrowerName}${keyMsg}.`,
    );
  }

  function handleRequestNewLoanFromSms(candidate: ParsedSmsCandidate) {
    const phoneKey =
      candidate.extractedKeys.find((k) => /^[6-9]\d{9}$/.test(k.replace(/\D/g, '').slice(-10))) ??
      '';
    setEditingLoan(null);
    setLoanPrefill({
      borrowerName: candidate.senderHint || '',
      businessName: '',
      phone: phoneKey,
      matchKeywords: candidate.extractedKeys,
      dailyInstallment: candidate.amount ?? undefined,
      startDate: candidate.date,
      rawSms: candidate.rawMessage,
    });
    setShowLoanModal(true);
  }

  function handleOpenCloseModal(loan: Loan) {
    const m = computeLoanMetrics(loan, todayISO);
    if (m.totalRemaining <= 0.01) {
      handleToggleLoanStatus(loan, 'completed');
      return;
    }
    setCloseLoanId(loan.id);
  }

  function handleConfirmClose(loan: Loan, entry: PaymentEntry, markCompleted: boolean) {
    const updatedLoan: Loan = {
      ...loan,
      payments: [...loan.payments, entry],
      status: markCompleted ? 'completed' : loan.status,
      updatedAt: new Date().toISOString(),
    };
    const m = computeLoanMetrics(updatedLoan, todayISO);
    if (m.isCompletedByPayment) {
      updatedLoan.status = 'completed';
    }
    void persistLoan(updatedLoan);
    notify(
      entry.status === 'waived'
        ? `Waived ${formatCurrency(entry.amount, preferences.currencySymbol)} for ${loan.borrowerName}.`
        : `Settled ${formatCurrency(entry.amount, preferences.currencySymbol)} for ${loan.borrowerName}.`,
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

    setLoans((prev) => {
      const map = new Map(prev.map((l) => [l.id, l]));
      for (const u of updatedLoans) map.set(u.id, u);
      const merged = Array.from(map.values());
      if (!isCloudMode) saveLocalLoans(merged);
      return merged;
    });

    if (isNative) {
      nativeBatchUpsertLoans(updatedLoans);
    } else if (user && isFirebaseConfigured) {
      void batchUpsertCloudLoans(user.uid, updatedLoans);
    }

    if (updatedLoans.length > 0) {
      const totalLoggedAmt = Math.round(updates.reduce((s, u) => s + u.amount, 0) * 100) / 100;
      const names = updatedLoans.map((l) => l.borrowerName);
      void notifyPaymentPaid({
        borrowerName:
          names.length === 1
            ? names[0]
            : `${names.slice(0, 2).join(', ')}${names.length > 2 ? ` +${names.length - 2}` : ''}`,
        amount: totalLoggedAmt,
        date: updates[0]?.date || todayISO,
        source: 'UPI',
        splitCount: updates.length,
        tag: `sms-batch-${Date.now()}`,
      });
    }

    const learnedSuffix =
      totalNewKeysLearned > 0
        ? ` · Learned ${totalNewKeysLearned} ${totalNewKeysLearned === 1 ? 'key' : 'keys'}`
        : '';
    notify(
      `Recorded ${updates.length} SMS ${updates.length === 1 ? 'payment' : 'payments'}${learnedSuffix}.`,
    );
  }

  async function handleUpdatePreferences(nextPrefs: UserPreferences) {
    setPreferences(nextPrefs);
    if (isNative) {
      nativeSavePreferences(nextPrefs);
    } else if (user && isFirebaseConfigured) {
      await saveCloudPreferences(user.uid, nextPrefs);
    } else {
      saveLocalPreferences(nextPrefs);
    }
  }

  async function handleSignInEmail(email: string, password: string) {
    if (!auth) throw new Error('Sign-in is currently unavailable.');
    await signInWithEmailAndPassword(auth, email, password);
    notify('Signed in!');
  }

  async function handleSignOut() {
    if (isNative) {
      if (nativeUser) {
        try {
          localStorage.removeItem(`pebble_cache_${nativeUser.uid}`);
        } catch {
          // ignore
        }
      }
      window.PebbleNative?.signOut();
      return;
    }
    if (!auth) return;
    if (user) {
      try {
        localStorage.removeItem(`pebble_cache_${user.uid}`);
      } catch {
        // ignore
      }
    }
    await signOut(auth);
    notify('Signed out.', 'info');
  }

  async function handleMigrateLocalToCloud() {
    if (!user) return;
    const localLoans = loadLocalLoans();
    if (localLoans.length === 0) return;
    await batchUpsertCloudLoans(user.uid, localLoans);
    notify(`Uploaded ${localLoans.length} local loans.`);
  }

  function handleImportBackup(importedLoans: Loan[], importedPrefs?: UserPreferences) {
    const cleanLoans = importedLoans.map((l) => sanitizeLoanForFirestore(l));
    setLoans(cleanLoans);
    if (isNative) {
      nativeBatchUpsertLoans(cleanLoans);
    } else if (user && isFirebaseConfigured) {
      void batchUpsertCloudLoans(user.uid, cleanLoans);
    } else {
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
      await handleSignInEmail(authEmail.trim(), authPassword);
    } catch (err) {
      setAuthError(err instanceof Error ? err.message : 'Sign-in failed.');
    } finally {
      setAuthBusy(false);
    }
  }

  const activePaymentLoan = paymentModalState
    ? loans.find((l) => l.id === paymentModalState.loanId) ?? null
    : null;

  const activeCloseLoan = closeLoanId
    ? loansWithMetrics.find((x) => x.loan.id === closeLoanId) ?? null
    : null;

  // Web-only Email/Password Login Screen (Android skips this completely — uses single native login!)
  if (!isNative && isFirebaseConfigured && authReady && !user) {
    return (
      <div className="flex min-h-screen items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-2xl border border-border-subtle bg-surface p-6 shadow-[0_12px_40px_-16px_rgba(20,32,27,0.14)]">
          <div className="flex items-center gap-3">
            <img src="/pebble.svg" alt="Pebble Lite" className="h-10 w-10 rounded-xl shadow-xs" />
            <div>
              <h1 className="text-xl font-extrabold tracking-tight text-ink">Pebble Lite</h1>
              <p className="text-xs font-medium text-ink-muted">
                Daily micro-loan &amp; SMS ledger
              </p>
            </div>
          </div>

          <form onSubmit={handleGateEmailSubmit} className="mt-6 space-y-3">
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
              Sign In
            </button>
          </form>

          <div className="mt-4 flex items-center justify-end text-xs">
            <span className="inline-flex items-center gap-1 text-[11px] text-ink-muted">
              <ShieldCheck className="h-3.5 w-3.5 text-jade" /> Invite-only
            </span>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen pb-14">
      {/* Compact Sticky Header (replaced per sub-page instead of stacking a second bar) */}
      <header className="sticky top-0 z-30 border-b border-border-subtle/90 bg-canvas/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-5xl items-center justify-between gap-2 px-3.5 py-2.5 sm:px-5">
          {activeView === 'today' ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigateToView('home')}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface text-ink-secondary transition hover:border-border-strong hover:text-ink"
                  aria-label="Back to home"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0 leading-tight">
                  <h1 className="truncate text-sm font-extrabold tracking-tight text-ink sm:text-base">
                    {todayViewDate === todayISO ? "Today's Collection" : 'Daily Collection'}
                  </h1>
                  <p className="truncate text-[10px] text-ink-muted">
                    {todayViewDate === todayISO
                      ? `Today · ${formatDisplayDate(todayViewDate, { omitYear: true })}`
                      : `${formatWeekday(todayViewDate)} · ${formatDisplayDate(todayViewDate, { omitYear: true })}`}
                  </p>
                </div>
              </div>

              <div className="flex shrink-0 items-center gap-1 rounded-xl border border-border-subtle bg-surface p-0.5">
                <button
                  type="button"
                  onClick={() => setTodayViewDate((d) => addDays(d, -1))}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-muted hover:text-ink"
                  aria-label="Previous day"
                >
                  <ChevronLeft className="h-3.5 w-3.5" />
                </button>
                <label className="relative flex cursor-pointer items-center gap-1 rounded-lg px-1.5 py-1 text-[11px] font-semibold text-ink hover:bg-surface-muted">
                  <Calendar className="h-3 w-3 text-ink-muted" />
                  <span className="hidden sm:inline">
                    {formatDisplayDate(todayViewDate, { omitYear: true })}
                  </span>
                  <input
                    type="date"
                    value={todayViewDate}
                    max={todayISO}
                    onChange={(e) => {
                      if (e.target.value) setTodayViewDate(e.target.value);
                    }}
                    className="sr-only"
                  />
                </label>
                <button
                  type="button"
                  onClick={() =>
                    setTodayViewDate((d) => (d < todayISO ? addDays(d, 1) : d))
                  }
                  disabled={todayViewDate === todayISO}
                  className="flex h-7 w-7 items-center justify-center rounded-lg text-ink-secondary hover:bg-surface-muted hover:text-ink disabled:opacity-35"
                  aria-label="Next day"
                >
                  <ChevronRight className="h-3.5 w-3.5" />
                </button>
                {todayViewDate !== todayISO && (
                  <button
                    type="button"
                    onClick={() => setTodayViewDate(todayISO)}
                    className="rounded-lg bg-jade-soft px-2 py-1 text-[10px] font-semibold text-jade hover:bg-jade hover:text-white"
                  >
                    Today
                  </button>
                )}
              </div>
            </>
          ) : activeView === 'capital' ? (
            <>
              <div className="flex min-w-0 items-center gap-2">
                <button
                  type="button"
                  onClick={() => navigateToView('home')}
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-border-subtle bg-surface text-ink-secondary transition hover:border-border-strong hover:text-ink"
                  aria-label="Back to home"
                >
                  <ArrowLeft className="h-4 w-4" />
                </button>
                <div className="min-w-0 leading-tight">
                  <h1 className="truncate text-sm font-extrabold tracking-tight text-ink sm:text-base">
                    Total Collection
                  </h1>
                  <p className="truncate text-[10px] text-ink-muted tabular-nums">
                    Till {formatDisplayDate(cashFlowEndDate, { omitYear: true })}
                  </p>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowConvertCashModal(true)}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-2.5 text-[11px] font-semibold text-ink transition hover:border-border-strong hover:bg-surface-muted active:scale-[0.98] tabular-nums"
              >
                <ArrowRightLeft className="h-3 w-3 text-ink-muted" />
                <span>
                  {unconvertedCash.count > 0
                    ? `Convert Cash · ${formatCurrency(unconvertedCash.total, preferences.currencySymbol)}`
                    : 'Convert Cash'}
                </span>
              </button>
            </>
          ) : (
            <>
              <div className="flex items-center gap-2">
                <img
                  src="/pebble.svg"
                  alt={isNative ? 'Pebble' : 'Pebble Lite'}
                  className="h-8 w-8 rounded-xl shadow-xs"
                />
                <div className="leading-tight">
                  <h1 className="text-base font-extrabold tracking-tight text-ink">
                    {isNative ? 'Pebble' : 'Pebble Lite'}
                  </h1>
                </div>
              </div>

              <div className="flex items-center gap-1.5 sm:gap-2">
                <button
                  type="button"
                  onClick={() => setSmsModalState({ open: true, initialText: '', forcedLoanId: null })}
                  className="inline-flex h-9 items-center gap-1.5 rounded-xl border border-border-subtle bg-surface px-2.5 text-xs font-semibold text-ink transition hover:border-border-strong hover:bg-surface-muted active:scale-[0.98] sm:px-3"
                  aria-label="SMS Auto-Sync and Alerts"
                  title="SMS Auto-Sync & Alerts"
                >
                  <MessageSquareText className="h-4 w-4 text-ink-muted" />
                  <span className="hidden sm:inline">SMS</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setEditingLoan(null);
                    setLoanPrefill(null);
                    setShowLoanModal(true);
                  }}
                  className="inline-flex h-9 items-center gap-1 rounded-xl border border-border-subtle bg-surface px-3 text-xs font-semibold text-ink transition hover:border-border-strong hover:bg-surface-muted active:scale-[0.98]"
                >
                  <Plus className="h-3.5 w-3.5 text-ink-muted" />
                  <span>Loan</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowSettings(true)}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-border-subtle bg-surface text-ink-secondary hover:text-ink"
                  aria-label="Settings"
                  title="Settings & Backup"
                >
                  <Settings className="h-4 w-4" />
                </button>
              </div>
            </>
          )}
        </div>
      </header>

      <main className="mx-auto max-w-5xl space-y-3.5 px-3.5 pt-3.5 sm:px-5">
        {syncError && (
          <div className="rounded-xl border border-rose-200 bg-rose-soft/60 px-3.5 py-2 text-xs font-medium text-rose-accent">
            Connection issue: {syncError}
          </div>
        )}

        {isNative && availableUpdate && !updateBannerDismissed && (
          <div className="flex items-center justify-between gap-2 rounded-xl border border-jade/25 bg-jade-soft/70 px-3.5 py-2 text-xs text-ink">
            <div className="flex min-w-0 items-center gap-2">
              <Download className="h-4 w-4 shrink-0 text-jade" />
              <div className="min-w-0">
                <p className="truncate font-semibold">
                  Update available (v{availableUpdate.versionName})
                </p>
                {updateStatus.state === 'downloading' && (
                  <p className="text-[10px] text-ink-secondary">
                    Downloading... {updateStatus.progress}%
                  </p>
                )}
                {updateStatus.state === 'error' && updateStatus.message && (
                  <p className="text-[10px] text-rose-accent">{updateStatus.message}</p>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => handleStartUpdate(availableUpdate)}
                disabled={updateStatus.state === 'downloading'}
                className="rounded-lg bg-jade px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-jade-hover disabled:opacity-50"
              >
                {updateStatus.state === 'downloading'
                  ? `${updateStatus.progress}%`
                  : window.PebbleNative?.downloadAndInstallUpdate
                    ? 'Update'
                    : 'Download'}
              </button>
              <button
                type="button"
                onClick={() => setUpdateBannerDismissed(true)}
                className="rounded-lg p-1 text-ink-muted hover:bg-surface hover:text-ink"
                aria-label="Dismiss update banner"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}

        {activeView === 'today' ? (
          <TodayCollectionView
            items={loansWithMetrics}
            todayISO={todayISO}
            selectedDate={todayViewDate}
            currencySymbol={preferences.currencySymbol}
            onQuickMarkPaid={handleQuickMarkPaid}
            onOpenPaymentModal={(loan, date) =>
              setPaymentModalState({ loanId: loan.id, date })
            }
            onOpenLoan={(loanId) => {
              setFilterTab('all');
              setExpandedId(loanId);
              navigateToView('home');
            }}
          />
        ) : activeView === 'capital' ? (
          <CapitalPoolView
            items={loansWithMetrics}
            capital={capitalPool}
            todayISO={todayISO}
            currencySymbol={preferences.currencySymbol}
            onUpdateCapital={(next) => void persistCapitalPool(next)}
          />
        ) : (
          <>
        {/* Two compact half-sized KPI cards */}
        {loans.length > 0 && (
          <PortfolioStats
            summary={summary}
            currencySymbol={preferences.currencySymbol}
            onOpenToday={() => navigateToView('today')}
            onOpenCapital={() => navigateToView('capital')}
          />
        )}

        {/* Extra Payment -> New or Existing Loan Prompt Banner */}
        {extraPaymentAlerts.length > 0 && (
          <div className="space-y-2">
            {extraPaymentAlerts.map((alert) => {
              const isOpenSplit = splittingExtraKey === alert.key;
              const otherActiveLoans = loans.filter(
                (l) => l.status === 'active' && l.id !== alert.anchorLoan.id,
              );
              const targetOptions: CustomSelectOption[] = otherActiveLoans.map((l) => ({
                value: l.id,
                label: `${l.borrowerName} · ${formatCurrency(l.dailyInstallment, preferences.currencySymbol)}/d`,
              }));
              const parsedMove = Number.parseFloat(splitAmountStr);

              return (
                <div
                  key={alert.key}
                  className="rounded-xl border border-amber-200 bg-amber-soft/50 px-3.5 py-2.5 text-xs text-ink"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex min-w-0 items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-accent" />
                      <p className="leading-snug tabular-nums">
                        Extra received on{' '}
                        <strong className="font-bold">{alert.anchorLoan.borrowerName}</strong> (
                        {formatCurrency(alert.amountReceived, preferences.currencySymbol)} vs{' '}
                        {formatCurrency(alert.expectedDailySum, preferences.currencySymbol)}/day ·{' '}
                        {formatDisplayDate(alert.date, { omitYear: true })}). Split{' '}
                        <strong className="font-bold">
                          {formatCurrency(alert.extraAmount, preferences.currencySymbol)}
                        </strong>{' '}
                        to a loan?
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5">
                      {otherActiveLoans.length > 0 && (
                        <button
                          type="button"
                          onClick={() => {
                            if (isOpenSplit) {
                              setSplittingExtraKey(null);
                              return;
                            }
                            const exactMatch = otherActiveLoans.find(
                              (l) => Math.abs(l.dailyInstallment - alert.extraAmount) < 0.01,
                            );
                            setSplittingExtraKey(alert.key);
                            setSplitTargetLoanId(exactMatch?.id ?? '');
                            setSplitAmountStr(String(alert.extraAmount));
                            setSplitLinkKeys(true);
                          }}
                          className="rounded-lg border border-amber-300 bg-surface px-2.5 py-1.5 text-[11px] font-semibold text-ink hover:border-jade hover:text-jade"
                        >
                          {isOpenSplit ? 'Cancel' : 'Assign Loan'}
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          handleRequestNewLoanForExtra(
                            alert.anchorLoan,
                            alert.extraAmount,
                            alert.date,
                          )
                        }
                        className="rounded-lg bg-amber-accent px-3 py-1.5 text-[11px] font-semibold text-white hover:opacity-90"
                      >
                        Add Loan
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          if (isOpenSplit) setSplittingExtraKey(null);
                          setDismissedExtraKeys((prev) => new Set([...prev, alert.key]));
                        }}
                        className="rounded-lg p-1 text-ink-muted hover:bg-surface hover:text-ink"
                        aria-label="Dismiss"
                      >
                        <X className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  {isOpenSplit && (
                    <div className="mt-2.5 space-y-2 rounded-xl border border-amber-200/80 bg-surface p-2.5">
                      <div className="flex flex-wrap items-center gap-2">
                        <CustomSelect
                          value={splitTargetLoanId}
                          onChange={setSplitTargetLoanId}
                          options={targetOptions}
                          placeholder="Select existing loan..."
                          ariaLabel="Select existing loan to split into"
                          className="min-w-0 flex-1 basis-[180px] rounded-lg border border-border-subtle bg-surface px-2.5 py-1.5 text-[11px] font-medium text-ink focus:border-jade focus:ring-2 focus:ring-jade/15"
                        />
                        <label className="flex shrink-0 items-center gap-1 rounded-lg border border-border-subtle bg-canvas/50 px-2 py-1 text-[11px] font-semibold text-ink tabular-nums">
                          <span>{preferences.currencySymbol}</span>
                          <input
                            type="number"
                            step="any"
                            min="0.01"
                            value={splitAmountStr}
                            onChange={(e) => setSplitAmountStr(e.target.value)}
                            className="w-16 bg-transparent outline-none"
                            aria-label="Amount to move"
                          />
                        </label>
                        <button
                          type="button"
                          disabled={
                            !splitTargetLoanId || !Number.isFinite(parsedMove) || parsedMove <= 0.01
                          }
                          onClick={() =>
                            handleSplitExtraToExistingLoan(
                              alert,
                              splitTargetLoanId,
                              parsedMove,
                              splitLinkKeys,
                            )
                          }
                          className="shrink-0 rounded-lg bg-jade px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-jade-hover disabled:opacity-45"
                        >
                          Move
                        </button>
                      </div>
                      <label className="flex cursor-pointer items-center gap-1.5 text-[10px] text-ink-secondary">
                        <input
                          type="checkbox"
                          checked={splitLinkKeys}
                          onChange={(e) => setSplitLinkKeys(e.target.checked)}
                          className="rounded accent-jade"
                        />
                        Link sender so future combined payments auto-split between both loans
                      </label>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Filter Tabs + Search + Sort */}
        {loans.length > 0 && (
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex items-center gap-1 overflow-x-auto pb-0.5 soft-scroll">
              {(
                [
                  ['active', 'Active', tabCounts.active],
                  ['pending', 'Due', tabCounts.pending],
                  ['grace', 'Late', tabCounts.grace],
                  ['completed', 'Done', tabCounts.completed],
                  ['all', 'All', tabCounts.all],
                  ...(tabCounts.archived > 0
                    ? [['archived', 'Arch', tabCounts.archived]]
                    : []),
                ] as Array<[FilterTab, string, number]>
              ).map(([key, label, count]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setFilterTab(key)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold transition ${
                    filterTab === key
                      ? 'bg-ink text-white'
                      : 'border border-border-subtle bg-surface text-ink-secondary hover:text-ink'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    className={`rounded-full px-1 text-[9px] tabular-nums ${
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

            <div className="flex items-center gap-1.5">
              <div className="relative flex-1 sm:w-48 sm:flex-none">
                <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-ink-muted" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search..."
                  className="w-full rounded-lg border border-border-subtle bg-surface py-1.5 pl-8 pr-2.5 text-xs text-ink outline-none focus:border-jade"
                />
              </div>

              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as SortOption)}
                aria-label="Sort loans"
                className="rounded-lg border border-border-subtle bg-surface px-2 py-1.5 text-[11px] font-medium text-ink-secondary outline-none focus:border-jade"
              >
                <option value="pending">Due first</option>
                <option value="missed">Most missed</option>
                <option value="ending">Ending soon</option>
                <option value="balance">Highest left</option>
                <option value="newest">Newest</option>
              </select>
            </div>
          </div>
        )}

        {/* Loan Cards */}
        {!authReady || (isCloudMode && !loansLoaded && loans.length === 0) ? (
          <div className="space-y-2.5" aria-busy="true" aria-label="Loading loans">
            {/* Compact KPI skeleton */}
            <div className="grid grid-cols-2 gap-2.5 sm:gap-3">
              <div className="h-[104px] animate-pulse rounded-2xl border border-border-subtle bg-surface p-3" />
              <div className="h-[104px] animate-pulse rounded-2xl border border-border-subtle bg-surface p-3" />
            </div>
            {/* Loan card skeletons */}
            {[0, 1, 2].map((i) => (
              <div
                key={i}
                className="flex items-center justify-between gap-3 rounded-2xl border border-border-subtle bg-surface px-4 py-4"
              >
                <div className="flex flex-1 items-center gap-3">
                  <div className="h-9 w-9 animate-pulse rounded-xl bg-surface-muted" />
                  <div className="flex-1 space-y-2">
                    <div className="h-3.5 w-32 animate-pulse rounded bg-surface-muted" />
                    <div className="h-2.5 w-44 animate-pulse rounded bg-surface-muted" />
                  </div>
                </div>
                <div className="h-7 w-16 animate-pulse rounded-lg bg-surface-muted" />
              </div>
            ))}
            <div className="pt-1 text-center">
              <p className="text-[11px] font-medium text-ink-muted">
                {loadTimedOut ? 'Taking longer than usual to load your loans.' : 'Loading your loans...'}
              </p>
              {loadTimedOut && (
                <button
                  type="button"
                  onClick={handleRetryLoans}
                  className="mt-2 inline-flex items-center gap-1 rounded-lg border border-border-strong bg-surface px-3 py-1.5 text-[11px] font-semibold text-ink hover:bg-surface-muted"
                >
                  Retry
                </button>
              )}
            </div>
          </div>
        ) : isCloudMode && syncError && loans.length === 0 ? (
          <div className="rounded-2xl border border-rose-200 bg-surface px-5 py-10 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-rose-soft text-rose-accent">
              <AlertTriangle className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-sm font-bold text-ink">Couldn't load your loans</h2>
            <p className="mx-auto mt-1 max-w-sm text-xs text-ink-muted">{syncError}</p>
            <div className="mt-4">
              <button
                type="button"
                onClick={handleRetryLoans}
                className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
              >
                Retry
              </button>
            </div>
          </div>
        ) : visibleLoans.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border-strong bg-surface/80 px-5 py-12 text-center">
            <div className="mx-auto flex h-11 w-11 items-center justify-center rounded-2xl bg-jade-soft text-jade">
              <Sparkles className="h-5 w-5" />
            </div>
            <h2 className="mt-3 text-sm font-bold text-ink">
              {loans.length === 0 ? 'Add your first micro-business loan' : 'No matching loans'}
            </h2>
            <p className="mx-auto mt-1 max-w-sm text-xs text-ink-muted">
              {loans.length === 0
                ? 'Paste the 1st installment SMS to auto-learn sender keys and tap the SMS icon anytime to scan the last 3 days.'
                : 'Clear your search or switch filter tabs.'}
            </p>
            <div className="mt-4">
              {loans.length === 0 ? (
                <button
                  type="button"
                  onClick={() => {
                    setEditingLoan(null);
                    setShowLoanModal(true);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-jade px-4 py-2 text-xs font-semibold text-white hover:bg-jade-hover"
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
                  className="rounded-xl border border-border-strong bg-surface px-4 py-2 text-xs font-semibold text-ink"
                >
                  Show All
                </button>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {visibleLoans.map((item) => (
              <LoanCard
                key={item.loan.id}
                item={item}
                currencySymbol={preferences.currencySymbol}
                expanded={expandedId === item.loan.id}
                onToggleExpand={() => toggleExpand(item.loan.id)}
                onQuickMarkPaid={handleQuickMarkPaid}
                onOpenPaymentModal={(loan, date) =>
                  setPaymentModalState({ loanId: loan.id, date })
                }
                onDeletePaymentEntry={handleDeletePaymentEntry}
                onUndoCashConversion={handleUndoCashConversion}
                onEditLoan={(loan) => {
                  setEditingLoan(loan);
                  setShowLoanModal(true);
                }}
                onAddBonusGrace={handleAddBonusGrace}
                onToggleLoanStatus={handleToggleLoanStatus}
                onOpenCloseModal={handleOpenCloseModal}
                onDeleteLoan={(loan) => void removeLoan(loan.id)}
              />
            ))}
          </div>
        )}
          </>
        )}
      </main>

      {/* Modals */}
      {showLoanModal && (
        <LoanFormModal
          existingLoan={editingLoan}
          allLoans={loans}
          prefill={loanPrefill}
          currencySymbol={preferences.currencySymbol}
          defaultAllowedMissedPerMonth={preferences.defaultAllowedMissedPerMonth}
          defaultCutoffTime={preferences.cutoffTime}
          onClose={() => {
            setShowLoanModal(false);
            setEditingLoan(null);
            setLoanPrefill(null);
          }}
          onSave={handleSaveLoan}
        />
      )}

      {smsModalState.open && (
        <SmsImportModal
          loans={loans}
          currencySymbol={preferences.currencySymbol}
          globalCutoffTime={preferences.cutoffTime}
          initialText={smsModalState.initialText}
          forcedLoanId={smsModalState.forcedLoanId}
          onClose={() => setSmsModalState({ open: false, initialText: '', forcedLoanId: null })}
          onRequestNewLoanForExtra={handleRequestNewLoanForExtra}
          onRequestNewLoanFromSms={handleRequestNewLoanFromSms}
          onCommitPayments={handleCommitSmsPayments}
        />
      )}

      {activePaymentLoan && paymentModalState && (
        <PaymentModal
          loan={activePaymentLoan}
          initialDate={paymentModalState.date}
          currencySymbol={preferences.currencySymbol}
          onClose={() => setPaymentModalState(null)}
          onAddEntry={handleAddPaymentEntry}
          onDeleteEntry={handleDeletePaymentEntry}
        />
      )}

      {activeCloseLoan && (
        <CloseLoanModal
          loan={activeCloseLoan.loan}
          remainingAmount={activeCloseLoan.metrics.totalRemaining}
          currencySymbol={preferences.currencySymbol}
          onClose={() => setCloseLoanId(null)}
          onConfirmClose={handleConfirmClose}
        />
      )}

      {showConvertCashModal && (
        <ConvertCashModal
          loans={loans}
          currencySymbol={preferences.currencySymbol}
          onClose={() => setShowConvertCashModal(false)}
          onConfirmConvert={handleConvertCashEntries}
          onUndoCashConversion={handleUndoCashConversion}
        />
      )}

      {showSettings && (
        <SettingsModal
          userEmail={currentUserEmail}
          isCloudMode={isCloudMode}
          loans={loans}
          preferences={preferences}
          appVersion={appVersion}
          availableUpdate={availableUpdate}
          updateStatus={updateStatus}
          onCheckForUpdate={() => checkForUpdate(false)}
          onStartUpdate={handleStartUpdate}
          onClose={() => setShowSettings(false)}
          onUpdatePreferences={(p) => void handleUpdatePreferences(p)}
          onSignInEmail={handleSignInEmail}
          onSignOut={handleSignOut}
          onMigrateLocalToCloud={handleMigrateLocalToCloud}
          onImportBackup={handleImportBackup}
        />
      )}

      {toast && (
        <div
          role="status"
          className={`animate-toast-in fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-xl px-4 py-2 text-xs font-semibold shadow-lg ${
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

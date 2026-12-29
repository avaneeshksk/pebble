import {
  collection,
  deleteDoc,
  doc,
  onSnapshot,
  setDoc,
  writeBatch,
} from 'firebase/firestore';
import { CapitalPoolData, Loan, UserPreferences } from '../types';
import { sanitizeCapitalPoolData } from './capitalMath';
import { DEFAULT_CUTOFF_TIME } from './date';
import { db } from './firebase';
import { computeLoanMetrics, sanitizeLoanForFirestore } from './loanMath';

const LOCAL_LOANS_KEY = 'pebble_loans_v2';
const LOCAL_PREFS_KEY = 'pebble_prefs_v2';
const LOCAL_CAPITAL_KEY = 'pebble_capital_v1';

export const DEFAULT_CAPITAL_POOL: CapitalPoolData = {
  sources: [],
  expenses: [],
  updatedAt: new Date().toISOString(),
};

export const DEFAULT_PREFERENCES: UserPreferences = {
  currencySymbol: '₹',
  defaultAllowedMissedPerMonth: 3,
  cutoffTime: DEFAULT_CUTOFF_TIME,
  updatedAt: new Date().toISOString(),
};

export function loadLocalLoans(): Loan[] {
  try {
    const raw = localStorage.getItem(LOCAL_LOANS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.map((l) => sanitizeLoanForFirestore(l as Loan));
      }
    }
  } catch {
    // Fallback to empty if storage unavailable
  }
  return [];
}

export function saveLocalLoans(loans: Loan[]): void {
  try {
    localStorage.setItem(LOCAL_LOANS_KEY, JSON.stringify(loans));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadLocalPreferences(): UserPreferences {
  try {
    const raw = localStorage.getItem(LOCAL_PREFS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<UserPreferences>;
      return {
        currencySymbol: (parsed.currencySymbol || '₹').slice(0, 5),
        defaultAllowedMissedPerMonth:
          typeof parsed.defaultAllowedMissedPerMonth === 'number'
            ? Math.max(0, Math.min(31, Math.round(parsed.defaultAllowedMissedPerMonth)))
            : 3,
        cutoffTime: parsed.cutoffTime || DEFAULT_CUTOFF_TIME,
        updatedAt: parsed.updatedAt || new Date().toISOString(),
      };
    }
  } catch {
    // Ignore
  }
  return { ...DEFAULT_PREFERENCES };
}

export function saveLocalPreferences(prefs: UserPreferences): void {
  try {
    localStorage.setItem(LOCAL_PREFS_KEY, JSON.stringify(prefs));
  } catch {
    // Ignore
  }
}

export function subscribeUserLoans(
  userId: string,
  onData: (loans: Loan[]) => void,
  onError: (err: Error) => void,
): () => void {
  if (!db) {
    onError(new Error('Firestore is not initialized.'));
    return () => undefined;
  }
  const loansRef = collection(db, 'users', userId, 'loans');
  return onSnapshot(
    loansRef,
    (snapshot) => {
      const items: Loan[] = [];
      snapshot.forEach((docSnap) => {
        const data = docSnap.data() as Loan;
        items.push({ ...data, id: docSnap.id });
      });
      onData(items);
    },
    (error) => {
      onError(error);
    },
  );
}

export async function upsertCloudLoan(userId: string, loan: Loan): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  const clean = sanitizeLoanForFirestore({
    ...loan,
    updatedAt: new Date().toISOString(),
  });
  await setDoc(doc(db, 'users', userId, 'loans', clean.id), clean);
}

export async function deleteCloudLoan(userId: string, loanId: string): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  await deleteDoc(doc(db, 'users', userId, 'loans', loanId));
}

export async function batchUpsertCloudLoans(userId: string, loans: Loan[]): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  if (loans.length === 0) return;
  const now = new Date().toISOString();
  // Firestore batch supports up to 500 writes
  for (let i = 0; i < loans.length; i += 400) {
    const chunk = loans.slice(i, i + 400);
    const batch = writeBatch(db);
    for (const loan of chunk) {
      const clean = sanitizeLoanForFirestore({ ...loan, updatedAt: now });
      batch.set(doc(db, 'users', userId, 'loans', clean.id), clean);
    }
    await batch.commit();
  }
}

export function subscribeUserPreferences(
  userId: string,
  onData: (prefs: UserPreferences) => void,
): () => void {
  if (!db) return () => undefined;
  const prefsRef = doc(db, 'users', userId, 'settings', 'preferences');
  return onSnapshot(
    prefsRef,
    (snap) => {
      if (snap.exists()) {
        const data = snap.data() as Partial<UserPreferences>;
        onData({
          currencySymbol: (data.currencySymbol || '₹').slice(0, 5),
          defaultAllowedMissedPerMonth:
            typeof data.defaultAllowedMissedPerMonth === 'number'
              ? data.defaultAllowedMissedPerMonth
              : 3,
          cutoffTime: data.cutoffTime || DEFAULT_CUTOFF_TIME,
          updatedAt: data.updatedAt || new Date().toISOString(),
        });
      }
    },
    () => {
      // Non-fatal fallback to defaults
    },
  );
}

export async function saveCloudPreferences(
  userId: string,
  prefs: UserPreferences,
): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  const clean: UserPreferences = {
    currencySymbol: (prefs.currencySymbol || '₹').slice(0, 5),
    defaultAllowedMissedPerMonth: Math.max(
      0,
      Math.min(31, Math.round(prefs.defaultAllowedMissedPerMonth)),
    ),
    ...(prefs.cutoffTime ? { cutoffTime: prefs.cutoffTime } : {}),
    updatedAt: new Date().toISOString(),
  };
  await setDoc(doc(db, 'users', userId, 'settings', 'preferences'), clean);
}

export function loadLocalCapitalPool(): CapitalPoolData {
  try {
    const raw = localStorage.getItem(LOCAL_CAPITAL_KEY);
    if (raw) {
      return sanitizeCapitalPoolData(JSON.parse(raw) as Partial<CapitalPoolData>);
    }
  } catch {
    // Ignore storage errors
  }
  return { sources: [], expenses: [], updatedAt: new Date().toISOString() };
}

export function saveLocalCapitalPool(data: CapitalPoolData): void {
  try {
    localStorage.setItem(LOCAL_CAPITAL_KEY, JSON.stringify(sanitizeCapitalPoolData(data)));
  } catch {
    // Ignore quota errors
  }
}

export function subscribeUserCapitalPool(
  userId: string,
  onData: (data: CapitalPoolData) => void,
  onError?: (err: Error) => void,
): () => void {
  if (!db) return () => undefined;
  const capitalRef = doc(db, 'users', userId, 'settings', 'capital');
  return onSnapshot(
    capitalRef,
    (snap) => {
      if (snap.exists()) {
        onData(sanitizeCapitalPoolData(snap.data() as Partial<CapitalPoolData>));
      } else {
        onData({ sources: [], expenses: [], updatedAt: new Date().toISOString() });
      }
    },
    (error) => {
      onError?.(error);
    },
  );
}

export async function saveCloudCapitalPool(
  userId: string,
  data: CapitalPoolData,
): Promise<void> {
  if (!db) throw new Error('Firestore is not initialized.');
  const clean = sanitizeCapitalPoolData({
    ...data,
    updatedAt: new Date().toISOString(),
  });
  await setDoc(doc(db, 'users', userId, 'settings', 'capital'), clean);
}

export function exportLoansAsJSON(loans: Loan[], preferences: UserPreferences): void {
  const payload = {
    app: 'pebble-loan-tracker',
    version: 1,
    exportedAt: new Date().toISOString(),
    preferences,
    loans,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pebble-backup-${new Date().toISOString().slice(0, 10)}.json`;
  a.click();
  URL.revokeObjectURL(url);
}

export function exportLoansAsCSV(loans: Loan[], currencySymbol: string): void {
  const headers = [
    'Borrower',
    'Business',
    'Phone',
    'Status',
    `Principal (${currencySymbol})`,
    `Interest (${currencySymbol})`,
    `Total (${currencySymbol})`,
    'Flat Rate (%)',
    `Daily Installment (${currencySymbol})`,
    'Start Date',
    'Original End Date',
    'New Effective End Date',
    'Tenure Days',
    'Missed Days',
    'Allowed/Month',
    'Bonus Grace',
    'Installments Paid',
    'Installments Left',
    `Received Total (${currencySymbol})`,
    `Received Principal (${currencySymbol})`,
    `Received Interest (${currencySymbol})`,
    `Remaining Total (${currencySymbol})`,
    `Remaining Principal (${currencySymbol})`,
    `Remaining Interest (${currencySymbol})`,
  ];

  const escape = (val: string | number) => {
    const str = String(val);
    if (/[",\n]/.test(str)) {
      return `"${str.replace(/"/g, '""')}"`;
    }
    return str;
  };

  const rows = loans.map((loan) => {
    const m = computeLoanMetrics(loan);
    return [
      loan.borrowerName,
      loan.businessName,
      loan.phone,
      loan.status,
      loan.principal,
      m.interest,
      loan.totalRepayable,
      m.flatInterestRate.toFixed(2),
      loan.dailyInstallment,
      loan.startDate,
      m.originalEndDate,
      m.effectiveEndDate,
      loan.tenureDays,
      m.missedDaysCount,
      loan.allowedMissedPerMonth,
      loan.graceBonusDays,
      m.installmentsPaid.toFixed(2),
      m.installmentsLeft.toFixed(2),
      m.totalReceived,
      m.principalReceived,
      m.interestReceived,
      m.totalRemaining,
      m.principalRemaining,
      m.interestRemaining,
    ]
      .map(escape)
      .join(',');
  });

  const csv = [headers.map(escape).join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `pebble-loans-${new Date().toISOString().slice(0, 10)}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

import { CapitalPoolData, Loan, UserPreferences } from '../types';

export interface NativeSmsItem {
  rawMessage: string;
  senderAddress: string;
  direction: string;
  amount: number | null;
  date: string;
  ref: string;
  vpaHint: string;
  senderHint: string;
  extractedKeys: string[];
  matchedLoanId: string | null;
  matchedBorrowerName: string | null;
  confidence: string;
  reason: string;
  isDuplicate: boolean;
  timestampMs: number;
}

export interface NativeAutoSyncState {
  hasSmsPermission: boolean;
  hasNotificationPermission: boolean;
  hasNotificationListenerAccess?: boolean;
  userEmail: string;
  userUid: string;
  activityLog: string[];
}

export const UPDATE_API_URL =
  'https://api.github.com/repos/avaneeshksk/pebble/releases/latest';

export const UPDATE_APK_FALLBACK_URL =
  'https://github.com/avaneeshksk/pebble/releases/latest/download/pebble.apk';

export interface NativeAppVersion {
  versionCode: number;
  versionName: string;
}

export interface NativeUpdateInfo {
  versionCode: number;
  versionName: string;
  apkUrl: string;
  sha256?: string;
  releaseNotes?: string;
  publishedAt?: string;
}

export interface NativeUpdateStatus {
  state: 'idle' | 'checking' | 'downloading' | 'installing' | 'needs_permission' | 'up_to_date' | 'error';
  progress: number;
  message: string;
}

export interface PebbleNativeInterface {
  getUserJson: () => string;
  getAutoSyncStateJson: () => string;
  onWebReady?: () => void;
  getCachedLoansJson?: () => string;
  getCachedPrefsJson?: () => string;
  getCachedCapitalJson?: () => string;
  refreshLoans?: () => void;
  getAppVersionJson?: () => string;
  downloadAndInstallUpdate?: (apkUrl: string) => void;
  requestSmsPermissions: () => void;
  openNotificationAccessSettings?: () => void;
  scanLast3DaysAsync: () => void;
  scanFromDateAsync?: (fromDateIso: string) => void;
  upsertLoan: (loanJson: string) => void;
  batchUpsertLoans: (loansJson: string) => void;
  deleteLoan: (loanId: string) => void;
  savePreferences: (prefsJson: string) => void;
  saveCapitalPool?: (capitalJson: string) => void;
  signOut: () => void;
  openBatterySettings: () => void;
  openAppSettings: () => void;
}

declare global {
  interface Window {
    PebbleNative?: PebbleNativeInterface;
    __pebbleOnLoans?: (loansJson: string) => void;
    __pebbleOnLoansError?: (message: string) => void;
    __pebbleOnPrefs?: (prefsJson: string) => void;
    __pebbleOnCapital?: (capitalJson: string) => void;
    __pebbleOnSyncState?: (stateJson: string) => void;
    __pebbleOnScanResult?: (itemsJson: string) => void;
    __pebbleOnScanError?: (message: string) => void;
    __pebbleOpenSmsModal?: () => void;
    __pebbleOnToast?: (message: string, tone?: 'success' | 'info' | 'error') => void;
    __pebbleOnUpdateStatus?: (statusJson: string) => void;
    __pebblePendingLoans?: string | null;
    __pebblePendingPrefs?: string | null;
    __pebblePendingCapital?: string | null;
    __pebblePendingLoansError?: string | null;
    __pebblePendingOpenSms?: boolean;
  }
}

export function isAndroidNativeApp(): boolean {
  return typeof window !== 'undefined' && Boolean(window.PebbleNative);
}

export function getNativeAppVersion(): NativeAppVersion | null {
  if (!isAndroidNativeApp()) return null;
  try {
    const raw = window.PebbleNative?.getAppVersionJson?.();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<NativeAppVersion>;
    if (typeof parsed.versionCode !== 'number') return null;
    return {
      versionCode: parsed.versionCode,
      versionName: parsed.versionName || `1.0.${parsed.versionCode}`,
    };
  } catch {
    return null;
  }
}

export function getNativeUser(): { uid: string; email: string } | null {
  if (!isAndroidNativeApp()) return null;
  try {
    const raw = window.PebbleNative!.getUserJson();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { uid?: string; email?: string };
    if (!parsed.uid) return null;
    return { uid: parsed.uid, email: parsed.email || parsed.uid };
  } catch {
    return null;
  }
}

export function getNativeAutoSyncState(): NativeAutoSyncState | null {
  if (!isAndroidNativeApp()) return null;
  try {
    const raw = window.PebbleNative!.getAutoSyncStateJson();
    if (!raw) return null;
    return JSON.parse(raw) as NativeAutoSyncState;
  } catch {
    return null;
  }
}

export function nativeUpsertLoan(loan: Loan): void {
  window.PebbleNative?.upsertLoan(JSON.stringify(loan));
}

export function nativeBatchUpsertLoans(loans: Loan[]): void {
  window.PebbleNative?.batchUpsertLoans(JSON.stringify(loans));
}

export function nativeDeleteLoan(loanId: string): void {
  window.PebbleNative?.deleteLoan(loanId);
}

export function nativeSavePreferences(prefs: UserPreferences): void {
  window.PebbleNative?.savePreferences(JSON.stringify(prefs));
}

export function nativeSaveCapitalPool(data: CapitalPoolData): void {
  window.PebbleNative?.saveCapitalPool?.(JSON.stringify(data));
}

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
  setPushWorkerUrl?: (url: string) => void;
  getPushWorkerUrl?: () => string;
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

export const SCAN_FROM_STORAGE_KEY = 'pebble_sms_scan_from';

const SLICE_SENDER_RE = /(?:slice|nesfb|slcbnk)/i;
const SLICE_BODY_RE =
  /(?:to|in|your)\s+(?:your\s+)?slice\b|slice\s+(?:savings|bank|a\/c|acct|account|small\s+finance)|\bnesfb\b/i;

export function isSliceSourceItem(it: NativeSmsItem): boolean {
  if ((it.senderAddress || '').trim().toLowerCase() === 'slice') return true;
  if (SLICE_SENDER_RE.test(it.senderAddress || '')) return true;
  if (SLICE_BODY_RE.test(it.rawMessage || '')) return true;
  return false;
}

export function readSavedScanFrom(): string {
  try {
    const raw = localStorage.getItem(SCAN_FROM_STORAGE_KEY) || '';
    return /^\d{4}-\d{2}-\d{2}$/.test(raw) ? raw : '';
  } catch {
    return '';
  }
}

export function saveScanFrom(value: string): void {
  try {
    if (value) localStorage.setItem(SCAN_FROM_STORAGE_KEY, value);
    else localStorage.removeItem(SCAN_FROM_STORAGE_KEY);
  } catch {
    // ignore storage errors
  }
}

export function triggerNativeSmsScan(fromIso: string): void {
  if (!window.PebbleNative) return;
  if (window.PebbleNative.scanFromDateAsync) {
    window.PebbleNative.scanFromDateAsync(fromIso);
  } else {
    window.PebbleNative.scanLast3DaysAsync();
  }
}


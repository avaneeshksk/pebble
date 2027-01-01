import { deleteDoc, doc, setDoc } from 'firebase/firestore';
import { getMessaging, getToken, isSupported } from 'firebase/messaging';
import { app, auth, db } from './firebase';
import { isAndroidNativeApp } from './nativeBridge';

const WORKER_URL_KEY = 'pebble_push_worker_url';
const VAPID_KEY_STORAGE = 'pebble_push_vapid_public_key';
const TOKEN_DOC_KEY = 'pebble_push_token_doc_id';
const RAW_TOKEN_KEY = 'pebble_push_fcm_token';

const ENV_WORKER_URL = (import.meta.env.VITE_PUSH_WORKER_URL || '').trim().replace(/\/+$/, '');
const ENV_VAPID_KEY = (import.meta.env.VITE_FIREBASE_VAPID_PUBLIC_KEY || '').trim();

export function getSavedWorkerUrl(): string {
  try {
    const saved = (localStorage.getItem(WORKER_URL_KEY) || '').trim().replace(/\/+$/, '');
    if (saved) return saved;
  } catch {
    // ignore
  }
  if (isAndroidNativeApp()) {
    try {
      const nativeUrl = (window.PebbleNative?.getPushWorkerUrl?.() || '').trim().replace(/\/+$/, '');
      if (nativeUrl) return nativeUrl;
    } catch {
      // ignore
    }
  }
  return ENV_WORKER_URL;
}

export function saveWorkerUrl(url: string): string {
  const clean = url.trim().replace(/\/+$/, '');
  try {
    if (clean) localStorage.setItem(WORKER_URL_KEY, clean);
    else localStorage.removeItem(WORKER_URL_KEY);
  } catch {
    // ignore
  }
  if (isAndroidNativeApp()) {
    try {
      window.PebbleNative?.setPushWorkerUrl?.(clean);
    } catch {
      // ignore
    }
  }
  return clean;
}

export function getSavedVapidPublicKey(): string {
  if (ENV_VAPID_KEY) return ENV_VAPID_KEY;
  try {
    return (localStorage.getItem(VAPID_KEY_STORAGE) || '').trim();
  } catch {
    return '';
  }
}

export function hasEnvVapidKey(): boolean {
  return Boolean(ENV_VAPID_KEY);
}

export function saveVapidPublicKey(key: string): string {
  const clean = key.trim();
  try {
    if (clean) localStorage.setItem(VAPID_KEY_STORAGE, clean);
    else localStorage.removeItem(VAPID_KEY_STORAGE);
  } catch {
    // ignore
  }
  return clean;
}

export function getSavedPushToken(): string {
  try {
    return localStorage.getItem(RAW_TOKEN_KEY) || '';
  } catch {
    return '';
  }
}

export function isPushEnabledLocally(): boolean {
  return Boolean(getSavedPushToken() && typeof Notification !== 'undefined' && Notification.permission === 'granted');
}

export function detectPushPlatform(): 'web' | 'ios_pwa' | 'android_web' {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
  if (/iPhone|iPad|iPod/i.test(ua)) return 'ios_pwa';
  if (/Android/i.test(ua)) return 'android_web';
  return 'web';
}

export function isIosNonStandalone(): boolean {
  if (typeof navigator === 'undefined' || typeof window === 'undefined') return false;
  const isIos = /iPhone|iPad|iPod/i.test(navigator.userAgent);
  const isStandalone =
    window.matchMedia?.('(display-mode: standalone)').matches ||
    (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return isIos && !isStandalone;
}

async function tokenToDocId(token: string): Promise<string> {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  const hex = Array.from(new Uint8Array(bytes))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
  return `tok_${hex.slice(0, 32)}`;
}

function getDeviceLabel(): string {
  const platform = detectPushPlatform();
  if (platform === 'ios_pwa') return 'iPhone / iPad PWA';
  if (platform === 'android_web') return 'Android Browser';
  return 'Desktop Browser';
}

export async function enableWebPush(vapidKeyOverride?: string): Promise<string> {
  if (isAndroidNativeApp()) {
    throw new Error('Use Pebble Lite in a browser to enable Web Push.');
  }
  if (!app || !db || !auth?.currentUser) {
    throw new Error('Sign in to Cloud Sync first.');
  }
  if (typeof Notification === 'undefined' || !('serviceWorker' in navigator)) {
    throw new Error('This browser does not support Web Push notifications.');
  }
  const supported = await isSupported().catch(() => false);
  if (!supported) {
    throw new Error(
      isIosNonStandalone()
        ? 'On iPhone, tap Share → Add to Home Screen first.'
        : 'Firebase Messaging is not supported in this browser.',
    );
  }

  const vapidKey = (vapidKeyOverride ?? getSavedVapidPublicKey()).trim();
  if (!vapidKey) {
    throw new Error('Paste your Firebase Web Push VAPID public key first.');
  }

  const permission = await Notification.requestPermission();
  if (permission !== 'granted') {
    throw new Error('Notification permission was blocked.');
  }

  const registration = await navigator.serviceWorker.register('/firebase-messaging-sw.js', {
    scope: '/',
  });
  await navigator.serviceWorker.ready;

  const messaging = getMessaging(app);
  const token = await getToken(messaging, {
    vapidKey,
    serviceWorkerRegistration: registration,
  });
  if (!token) {
    throw new Error('Could not get FCM push token.');
  }

  const uid = auth.currentUser.uid;
  const docId = await tokenToDocId(token);
  await setDoc(doc(db, 'users', uid, 'pushTokens', docId), {
    token,
    platform: detectPushPlatform(),
    label: getDeviceLabel(),
    updatedAt: new Date().toISOString(),
  });

  try {
    localStorage.setItem(TOKEN_DOC_KEY, docId);
    localStorage.setItem(RAW_TOKEN_KEY, token);
    if (!ENV_VAPID_KEY) localStorage.setItem(VAPID_KEY_STORAGE, vapidKey);
  } catch {
    // ignore
  }
  return token;
}

export async function disableWebPush(): Promise<void> {
  const uid = auth?.currentUser?.uid;
  let docId = '';
  try {
    docId = localStorage.getItem(TOKEN_DOC_KEY) || '';
    localStorage.removeItem(TOKEN_DOC_KEY);
    localStorage.removeItem(RAW_TOKEN_KEY);
  } catch {
    // ignore
  }
  if (uid && db && docId) {
    await deleteDoc(doc(db, 'users', uid, 'pushTokens', docId)).catch(() => {});
  }
}

export interface PaymentPushPayload {
  borrowerName: string;
  amount: number;
  date: string;
  source?: string;
  splitCount?: number;
  title?: string;
  body?: string;
  tag?: string;
  includeSelf?: boolean;
}

/** Fire-and-forget immediate payment alert via Cloudflare Worker (authenticated by Firebase ID token). */
export async function notifyPaymentPaid(payload: PaymentPushPayload): Promise<boolean> {
  try {
    const workerUrl = getSavedWorkerUrl();
    if (!workerUrl) return false;
    const currentUser = auth?.currentUser;
    if (!currentUser) return false;

    const idToken = await currentUser.getIdToken();
    const excludeToken = payload.includeSelf ? undefined : getSavedPushToken() || undefined;
    const res = await fetch(`${workerUrl}/notify-payment`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        borrowerName: payload.borrowerName,
        amount: payload.amount,
        date: payload.date,
        source: payload.source,
        splitCount: payload.splitCount,
        title: payload.title,
        body: payload.body,
        tag: payload.tag,
        excludeToken,
      }),
    });
    return res.ok;
  } catch {
    return false;
  }
}

export async function sendTestMorningSummary(): Promise<{ ok: boolean; message: string }> {
  const workerUrl = getSavedWorkerUrl();
  if (!workerUrl) return { ok: false, message: 'Enter your Worker URL first.' };
  const currentUser = auth?.currentUser;
  if (!currentUser) return { ok: false, message: 'Sign in to Cloud Sync first.' };

  try {
    const idToken = await currentUser.getIdToken();
    const res = await fetch(`${workerUrl}/test-morning`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${idToken}`,
        'Content-Type': 'application/json',
      },
    });
    const data = (await res.json().catch(() => ({}))) as {
      ok?: boolean;
      sent?: number;
      unpaidCount?: number;
      error?: string;
    };
    if (!res.ok) return { ok: false, message: data.error || `Worker error (${res.status}).` };
    return {
      ok: true,
      message: `Sent to ${data.sent ?? 0} device(s) · ${data.unpaidCount ?? 0} unpaid yesterday.`,
    };
  } catch (err) {
    return {
      ok: false,
      message: err instanceof Error ? err.message : 'Could not reach Worker.',
    };
  }
}

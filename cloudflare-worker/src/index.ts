export interface Env {
  FIREBASE_PROJECT_ID: string;
  ALLOWED_ORIGINS: string;
  /** Stored via `wrangler secret put FIREBASE_SERVICE_ACCOUNT_JSON` — never commit! */
  FIREBASE_SERVICE_ACCOUNT_JSON: string;
}

interface ServiceAccount {
  client_email: string;
  private_key: string;
  project_id?: string;
}

interface JwkKey {
  kid: string;
  kty: string;
  alg?: string;
  use?: string;
  n: string;
  e: string;
}

interface FirestoreValue {
  stringValue?: string;
  integerValue?: string;
  doubleValue?: number;
  booleanValue?: boolean;
  arrayValue?: { values?: FirestoreValue[] };
  mapValue?: { fields?: Record<string, FirestoreValue> };
}

interface FirestoreDoc {
  name: string;
  fields?: Record<string, FirestoreValue>;
}

interface PaymentRecord {
  date: string;
  amount: number;
  status: string;
}

interface LoanRecord {
  id: string;
  borrowerName: string;
  status: string;
  startDate: string;
  dailyInstallment: number;
  totalRepayable: number;
  payments: PaymentRecord[];
}

interface PushTokenDoc {
  docName: string;
  userId: string;
  token: string;
}

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const FIREBASE_JWKS_URL =
  'https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com';

let cachedAccessToken: { token: string; expMs: number } | null = null;
let cachedJwks: { keys: JwkKey[]; expMs: number } | null = null;

function base64UrlToUint8(b64u: string): Uint8Array {
  const pad = '='.repeat((4 - (b64u.length % 4)) % 4);
  const b64 = (b64u + pad).replace(/-/g, '+').replace(/_/g, '/');
  const raw = atob(b64);
  const out = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) out[i] = raw.charCodeAt(i);
  return out;
}

function uint8ToBase64Url(bytes: Uint8Array): string {
  let s = '';
  for (let i = 0; i < bytes.length; i += 1) s += String.fromCharCode(bytes[i]);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function strToBase64Url(str: string): string {
  return uint8ToBase64Url(new TextEncoder().encode(str));
}

function pemToArrayBuffer(pem: string): ArrayBuffer {
  const clean = pem
    .replace(/-----BEGIN [^-]+-----/g, '')
    .replace(/-----END [^-]+-----/g, '')
    .replace(/\s+/g, '');
  const raw = atob(clean);
  const bytes = new Uint8Array(raw.length);
  for (let i = 0; i < raw.length; i += 1) bytes[i] = raw.charCodeAt(i);
  return bytes.buffer;
}

function formatMoney(amount: number, symbol = '₹'): string {
  const rounded = Math.round(amount * 100) / 100;
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: rounded % 1 === 0 ? 0 : 2,
  }).format(rounded);
  return `${symbol}${formatted}`;
}

function getYesterdayIST(nowMs = Date.now()): string {
  const istNow = new Date(nowMs + IST_OFFSET_MS);
  const istYesterday = new Date(istNow.getTime() - 24 * 60 * 60 * 1000);
  return istYesterday.toISOString().slice(0, 10);
}

function formatShortDate(iso: string): string {
  const months = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const [, m, d] = iso.split('-');
  const mi = Number.parseInt(m, 10) - 1;
  return `${Number.parseInt(d, 10)} ${months[mi] ?? m}`;
}

function getCorsHeaders(request: Request, env: Env): Record<string, string> {
  const origin = request.headers.get('Origin') || '';
  const allowed = env.ALLOWED_ORIGINS.split(',').map((s) => s.trim()).filter(Boolean);
  const isAllowed =
    allowed.includes(origin) || /^http:\/\/localhost(?::\d+)?$/.test(origin);
  return {
    'Access-Control-Allow-Origin': isAllowed ? origin : allowed[0] || '*',
    'Access-Control-Allow-Methods': 'POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Authorization, Content-Type',
    'Access-Control-Max-Age': '86400',
    Vary: 'Origin',
  };
}

function jsonResponse(body: unknown, status: number, cors: Record<string, string>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', ...cors },
  });
}

async function getFirebaseJwks(): Promise<JwkKey[]> {
  if (cachedJwks && cachedJwks.expMs > Date.now()) return cachedJwks.keys;
  const res = await fetch(FIREBASE_JWKS_URL);
  if (!res.ok) throw new Error(`Failed to fetch Firebase JWKS (${res.status})`);
  const data = (await res.json()) as { keys: JwkKey[] };
  cachedJwks = { keys: data.keys, expMs: Date.now() + 3600 * 1000 };
  return data.keys;
}

/** Verify a Firebase Auth ID token using Google's public JWKS (zero secrets in client or APK). */
async function verifyFirebaseIdToken(request: Request, projectId: string): Promise<string> {
  const authHeader = request.headers.get('Authorization') || '';
  if (!authHeader.startsWith('Bearer ')) {
    throw new Error('Missing Bearer token');
  }
  const jwt = authHeader.slice(7).trim();
  const parts = jwt.split('.');
  if (parts.length !== 3) throw new Error('Malformed JWT');

  const header = JSON.parse(new TextDecoder().decode(base64UrlToUint8(parts[0]))) as {
    alg?: string;
    kid?: string;
  };
  if (header.alg !== 'RS256' || !header.kid) throw new Error('Invalid JWT header');

  const payload = JSON.parse(new TextDecoder().decode(base64UrlToUint8(parts[1]))) as {
    aud?: string;
    iss?: string;
    sub?: string;
    exp?: number;
  };
  const nowSec = Math.floor(Date.now() / 1000);
  if (!payload.exp || payload.exp <= nowSec) throw new Error('Expired token');
  if (payload.aud !== projectId) throw new Error('Invalid audience');
  if (payload.iss !== `https://securetoken.googleapis.com/${projectId}`) {
    throw new Error('Invalid issuer');
  }
  if (!payload.sub || payload.sub.length > 128) throw new Error('Invalid subject');

  const keys = await getFirebaseJwks();
  const jwk = keys.find((k) => k.kid === header.kid);
  if (!jwk) throw new Error('Unknown signing key');

  const cryptoKey = await crypto.subtle.importKey(
    'jwk',
    { kty: jwk.kty, n: jwk.n, e: jwk.e, alg: 'RS256', ext: true },
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['verify'],
  );

  const ok = await crypto.subtle.verify(
    'RSASSA-PKCS1-v1_5',
    cryptoKey,
    base64UrlToUint8(parts[2]),
    new TextEncoder().encode(`${parts[0]}.${parts[1]}`),
  );
  if (!ok) throw new Error('Invalid token signature');

  return payload.sub;
}

/** Mint a short-lived Google OAuth2 access token from the service account secret. */
async function getGoogleAccessToken(env: Env): Promise<string> {
  if (cachedAccessToken && cachedAccessToken.expMs > Date.now() + 60_000) {
    return cachedAccessToken.token;
  }
  const sa = JSON.parse(env.FIREBASE_SERVICE_ACCOUNT_JSON) as ServiceAccount;
  const nowSec = Math.floor(Date.now() / 1000);
  const header = strToBase64Url(JSON.stringify({ alg: 'RS256', typ: 'JWT' }));
  const claim = strToBase64Url(
    JSON.stringify({
      iss: sa.client_email,
      scope:
        'https://www.googleapis.com/auth/datastore https://www.googleapis.com/auth/firebase.messaging',
      aud: 'https://oauth2.googleapis.com/token',
      iat: nowSec,
      exp: nowSec + 3600,
    }),
  );
  const signingInput = `${header}.${claim}`;
  const key = await crypto.subtle.importKey(
    'pkcs8',
    pemToArrayBuffer(sa.private_key),
    { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' },
    false,
    ['sign'],
  );
  const sig = await crypto.subtle.sign(
    'RSASSA-PKCS1-v1_5',
    key,
    new TextEncoder().encode(signingInput),
  );
  const assertion = `${signingInput}.${uint8ToBase64Url(new Uint8Array(sig))}`;

  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
      assertion,
    }),
  });
  if (!res.ok) {
    throw new Error(`OAuth token exchange failed (${res.status})`);
  }
  const data = (await res.json()) as { access_token: string; expires_in: number };
  cachedAccessToken = {
    token: data.access_token,
    expMs: Date.now() + (data.expires_in - 60) * 1000,
  };
  return data.access_token;
}

function numVal(v?: FirestoreValue): number {
  if (!v) return 0;
  if (typeof v.doubleValue === 'number') return v.doubleValue;
  if (typeof v.integerValue === 'string') return Number.parseFloat(v.integerValue) || 0;
  return 0;
}

function strVal(v?: FirestoreValue): string {
  return v?.stringValue ?? '';
}

function parseLoanDoc(doc: FirestoreDoc): LoanRecord {
  const f = doc.fields ?? {};
  const payVals = f.payments?.arrayValue?.values ?? [];
  const payments: PaymentRecord[] = payVals.map((pv) => {
    const pf = pv.mapValue?.fields ?? {};
    return {
      date: strVal(pf.date),
      amount: numVal(pf.amount),
      status: strVal(pf.status),
    };
  });
  return {
    id: strVal(f.id) || doc.name.split('/').pop() || '',
    borrowerName: strVal(f.borrowerName) || 'Borrower',
    status: strVal(f.status) || 'active',
    startDate: strVal(f.startDate),
    dailyInstallment: numVal(f.dailyInstallment),
    totalRepayable: numVal(f.totalRepayable),
    payments,
  };
}

async function listUserTokens(
  projectId: string,
  accessToken: string,
  userId: string,
): Promise<PushTokenDoc[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(userId)}/pushTokens?pageSize=50`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return [];
  const data = (await res.json()) as { documents?: FirestoreDoc[] };
  return (data.documents ?? [])
    .map((doc) => ({
      docName: doc.name,
      userId,
      token: strVal(doc.fields?.token),
    }))
    .filter((d) => Boolean(d.token));
}

async function listAllTokenUsers(
  projectId: string,
  accessToken: string,
): Promise<Map<string, PushTokenDoc[]>> {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents:runQuery`;
  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'pushTokens', allDescendants: true }],
      },
    }),
  });
  if (!res.ok) {
    throw new Error(`Firestore runQuery failed (${res.status})`);
  }
  const rows = (await res.json()) as Array<{ document?: FirestoreDoc }>;
  const map = new Map<string, PushTokenDoc[]>();
  for (const row of rows) {
    const doc = row.document;
    if (!doc) continue;
    const token = strVal(doc.fields?.token);
    if (!token) continue;
    const match = /\/documents\/users\/([^/]+)\/pushTokens\//.exec(doc.name);
    if (!match) continue;
    const userId = match[1];
    const list = map.get(userId) ?? [];
    list.push({ docName: doc.name, userId, token });
    map.set(userId, list);
  }
  return map;
}

async function deleteTokenDoc(docName: string, accessToken: string): Promise<void> {
  await fetch(`https://firestore.googleapis.com/v1/${docName}`, {
    method: 'DELETE',
    headers: { Authorization: `Bearer ${accessToken}` },
  }).catch(() => {});
}

async function fetchUserLoans(
  projectId: string,
  accessToken: string,
  userId: string,
): Promise<LoanRecord[]> {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(userId)}/loans?pageSize=300`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return [];
  const data = (await res.json()) as { documents?: FirestoreDoc[] };
  return (data.documents ?? []).map(parseLoanDoc);
}

async function fetchCurrencySymbol(
  projectId: string,
  accessToken: string,
  userId: string,
): Promise<string> {
  const url = `https://firestore.googleapis.com/v1/projects/${projectId}/databases/(default)/documents/users/${encodeURIComponent(userId)}/settings/preferences`;
  const res = await fetch(url, { headers: { Authorization: `Bearer ${accessToken}` } });
  if (!res.ok) return '₹';
  const doc = (await res.json()) as FirestoreDoc;
  return strVal(doc.fields?.currencySymbol) || '₹';
}

async function sendFcmPush(
  projectId: string,
  accessToken: string,
  tokenDoc: PushTokenDoc,
  payload: { title: string; body: string; url: string; tag: string },
): Promise<'sent' | 'pruned' | 'failed'> {
  const res = await fetch(`https://fcm.googleapis.com/v1/projects/${projectId}/messages:send`, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      message: {
        token: tokenDoc.token,
        data: {
          title: payload.title.slice(0, 120),
          body: payload.body.slice(0, 280),
          url: payload.url || '/',
          tag: payload.tag || 'pebble-alert',
        },
        webpush: {
          headers: { Urgency: 'high', TTL: '86400' },
        },
      },
    }),
  });
  if (res.ok) return 'sent';
  const txt = await res.text();
  if (res.status === 404 || txt.includes('UNREGISTERED')) {
    await deleteTokenDoc(tokenDoc.docName, accessToken);
    return 'pruned';
  }
  return 'failed';
}

async function broadcastToTokens(
  projectId: string,
  accessToken: string,
  tokens: PushTokenDoc[],
  payload: { title: string; body: string; url: string; tag: string },
  excludeToken?: string,
): Promise<{ sent: number; pruned: number; failed: number }> {
  let sent = 0;
  let pruned = 0;
  let failed = 0;
  const targets = excludeToken ? tokens.filter((t) => t.token !== excludeToken) : tokens;
  const results = await Promise.all(
    targets.map((t) => sendFcmPush(projectId, accessToken, t, payload)),
  );
  for (const r of results) {
    if (r === 'sent') sent += 1;
    else if (r === 'pruned') pruned += 1;
    else failed += 1;
  }
  return { sent, pruned, failed };
}

function buildUnpaidYesterdaySummary(
  loans: LoanRecord[],
  yesterdayISO: string,
  currencySymbol: string,
): { title: string; body: string; unpaidCount: number } | null {
  const unpaid: Array<{ name: string; due: number; partial: boolean }> = [];
  let totalDue = 0;

  for (const loan of loans) {
    if (loan.status !== 'active') continue;
    if (!loan.startDate || loan.startDate > yesterdayISO) continue;
    if (loan.dailyInstallment <= 0) continue;

    const totalCovered = loan.payments
      .filter((p) => p.status === 'paid' || p.status === 'waived')
      .reduce((s, p) => s + p.amount, 0);
    if (totalCovered >= loan.totalRepayable - 0.01) continue;

    const paidYesterday = loan.payments
      .filter((p) => (p.status === 'paid' || p.status === 'waived') && p.date === yesterdayISO)
      .reduce((s, p) => s + p.amount, 0);

    const remaining = Math.round((loan.dailyInstallment - paidYesterday) * 100) / 100;
    if (remaining > 0.01) {
      unpaid.push({
        name: loan.borrowerName,
        due: remaining,
        partial: paidYesterday > 0.01,
      });
      totalDue = Math.round((totalDue + remaining) * 100) / 100;
    }
  }

  if (unpaid.length === 0) return null;

  unpaid.sort((a, b) => b.due - a.due);
  const shown = unpaid
    .slice(0, 5)
    .map((u) => `${u.name} (${formatMoney(u.due, currencySymbol)}${u.partial ? ' left' : ''})`)
    .join(', ');
  const more = unpaid.length > 5 ? ` +${unpaid.length - 5} more` : '';

  return {
    title: `Unpaid yesterday (${formatShortDate(yesterdayISO)})`,
    body: `${unpaid.length} ${unpaid.length === 1 ? 'loan' : 'loans'} · ${formatMoney(totalDue, currencySymbol)}: ${shown}${more}`,
    unpaidCount: unpaid.length,
  };
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const cors = getCorsHeaders(request, env);
    if (request.method === 'OPTIONS') {
      return new Response(null, { status: 204, headers: cors });
    }

    const url = new URL(request.url);
    if (url.pathname === '/health') {
      return jsonResponse({ ok: true }, 200, cors);
    }

    if (request.method !== 'POST') {
      return jsonResponse({ error: 'Method not allowed' }, 405, cors);
    }

    let userId: string;
    try {
      userId = await verifyFirebaseIdToken(request, env.FIREBASE_PROJECT_ID);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Unauthorized' },
        401,
        cors,
      );
    }

    try {
      const accessToken = await getGoogleAccessToken(env);
      const tokens = await listUserTokens(env.FIREBASE_PROJECT_ID, accessToken, userId);

      if (url.pathname === '/notify-payment') {
        const body = (await request.json().catch(() => ({}))) as {
          title?: string;
          body?: string;
          tag?: string;
          excludeToken?: string;
          borrowerName?: string;
          amount?: number;
          date?: string;
          source?: string;
          splitCount?: number;
        };
        const currency = await fetchCurrencySymbol(env.FIREBASE_PROJECT_ID, accessToken, userId);
        const amtText =
          typeof body.amount === 'number' && body.amount > 0
            ? formatMoney(body.amount, currency)
            : '';
        const splitText =
          typeof body.splitCount === 'number' && body.splitCount > 1
            ? ` (split ×${body.splitCount})`
            : '';
        const title =
          (body.title || '').trim() ||
          `Payment received${amtText ? ` · ${amtText}` : ''}`;
        const msgBody =
          (body.body || '').trim() ||
          `${body.borrowerName || 'Borrower'}${splitText}${body.source ? ` · ${body.source}` : ''}${body.date ? ` (${formatShortDate(body.date)})` : ''}`;

        const stats = await broadcastToTokens(
          env.FIREBASE_PROJECT_ID,
          accessToken,
          tokens,
          {
            title,
            body: msgBody,
            url: '/?view=today',
            tag: body.tag || `pay-${body.date || Date.now()}`,
          },
          body.excludeToken,
        );
        return jsonResponse({ ok: true, ...stats }, 200, cors);
      }

      if (url.pathname === '/test-morning') {
        const yesterdayISO = getYesterdayIST();
        const [loans, currency] = await Promise.all([
          fetchUserLoans(env.FIREBASE_PROJECT_ID, accessToken, userId),
          fetchCurrencySymbol(env.FIREBASE_PROJECT_ID, accessToken, userId),
        ]);
        const summary =
          buildUnpaidYesterdaySummary(loans, yesterdayISO, currency) ?? {
            title: `All caught up (${formatShortDate(yesterdayISO)})`,
            body: 'No unpaid installments from yesterday.',
            unpaidCount: 0,
          };
        const stats = await broadcastToTokens(env.FIREBASE_PROJECT_ID, accessToken, tokens, {
          title: summary.title,
          body: summary.body,
          url: '/?view=today',
          tag: `unpaid-${yesterdayISO}`,
        });
        return jsonResponse({ ok: true, unpaidCount: summary.unpaidCount, ...stats }, 200, cors);
      }

      return jsonResponse({ error: 'Not found' }, 404, cors);
    } catch (err) {
      return jsonResponse(
        { error: err instanceof Error ? err.message : 'Internal error' },
        500,
        cors,
      );
    }
  },

  async scheduled(controller: ScheduledController, env: Env): Promise<void> {
    const accessToken = await getGoogleAccessToken(env);
    const yesterdayISO = getYesterdayIST(controller.scheduledTime || Date.now());
    const usersTokens = await listAllTokenUsers(env.FIREBASE_PROJECT_ID, accessToken);

    for (const [userId, tokens] of usersTokens.entries()) {
      if (tokens.length === 0) continue;
      const [loans, currency] = await Promise.all([
        fetchUserLoans(env.FIREBASE_PROJECT_ID, accessToken, userId),
        fetchCurrencySymbol(env.FIREBASE_PROJECT_ID, accessToken, userId),
      ]);
      const summary = buildUnpaidYesterdaySummary(loans, yesterdayISO, currency);
      if (!summary) continue;

      await broadcastToTokens(env.FIREBASE_PROJECT_ID, accessToken, tokens, {
        title: summary.title,
        body: summary.body,
        url: '/?view=today',
        tag: `unpaid-${yesterdayISO}`,
      });
    }
  },
};

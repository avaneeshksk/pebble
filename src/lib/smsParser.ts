import { ExtraPaymentAlert, Loan, ParsedSmsCandidate, PaymentSource, SmsSplitAllocation } from '../types';
import {
  DEFAULT_CUTOFF_TIME,
  addDays,
  applyCutoffToDate,
  getTodayISO,
  isValidISODate,
  resolveCutoffTime,
} from './date';
import { generateId, round2 } from './loanMath';

const MONTH_MAP: Record<string, string> = {
  jan: '01',
  feb: '02',
  mar: '03',
  apr: '04',
  may: '05',
  jun: '06',
  jul: '07',
  aug: '08',
  sep: '09',
  sept: '09',
  oct: '10',
  nov: '11',
  dec: '12',
};

const CREDIT_RE =
  /\b(credited|credit|received|recvd|rcvd|deposited|paid\s+(?:to\s+)?you|sent\s+(?:to\s+)?(?:you|your)|transferred\s+to\s+your|(?:sent|paid|transferred)\s+(?:rs\.?|inr|₹|\$)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?\s+to\s+(?:you|your)|you\s+got|got\s+(?:rs\.?|inr|₹)|money\s+added|added\s+to\s+(?:your|slice)|incoming|cr\.?\s+by|cr\.?\s+to|cr\.?\s+(?:rs\.?|inr|₹)|(?:rs\.?|inr|₹)\s*[0-9][0-9,]*(?:\.[0-9]{1,2})?\s+cr\.?)\b/i;
const DEBIT_RE =
  /\b(debited|debit|withdrawn|sent\s+to(?!\s+(?:you|your|me|my)\b)|paid\s+to(?!\s+(?:you|your|me|my)\b)|spent|purchase|dr\.?\s+from)\b/i;

const AMOUNT_PATTERNS: RegExp[] = [
  /(?:credited|received|recvd|rcvd|deposited|paid\s+(?:to\s+)?you|sent\s+(?:to\s+)?(?:you|your)|you\s+got|got|added|transferred|for|of|by)\s*(?:with\s*)?(?:rs\.?|inr|₹|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  /(?:rs\.?|inr|₹|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:has been\s*)?(?:credited|received|deposited|added\s+to|transferred\s+to\s+your|sent\s+to\s+your|paid\s+to\s+you)/i,
  /(?:rs\.?|inr|₹|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
  /(?:amount|amt)[:\s-]*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i,
];

const VPA_RE = /\b([a-zA-Z0-9._-]+@[a-zA-Z]{2,})\b/;
const PHONE_RE = /(?:\+?91[\s-]?)?([6-9]\d{9})\b/;

const REF_PATTERNS: RegExp[] = [
  /\b(?:utr|upi\s*ref(?:\s*no\.?)?|ref(?:\s*no\.?)?|rrn|txn(?:\s*id)?)[:\s/#-]*([a-zA-Z0-9]{6,22})\b/i,
  /\bUPI\/(?:CR|DR)?\/?(\d{9,16})\b/i,
  /\bIMPS\/(?:P2A|P2P)?\/?(\d{9,16})\b/i,
];

const SENDER_PATTERNS: RegExp[] = [
  /\bfrom\s+VPA\s+([a-zA-Z0-9._-]+@[a-zA-Z]{2,})/i,
  /\blinked\s+to\s+VPA\s+([a-zA-Z0-9._-]+@[a-zA-Z]{2,})/i,
  /\bUPI\/(?:CR|DR)\/\d+\/([A-Za-z][A-Za-z0-9 ._-]{2,36})(?:\/|$|,|\.)/i,
  /\bUPI\/([A-Za-z][A-Za-z0-9 ._-]{2,36})(?:\/|$|,|\.)/i,
  /\bfrom\s+([A-Za-z][A-Za-z0-9 .&'-]{2,40}?)(?:\s+(?:on|via|ref|upi|utr|a\/c|acct|account|dt|for|with|avl|credited|received|paid|sent|to|in)\b|[.,;\n·•|—]|$)/i,
  /(?:^|[.!:\n]\s*)([A-Za-z][A-Za-z0-9 .&'-]{2,40}?)\s+(?:has\s+)?(?:paid|sent|transferred)\s+(?:you|to\s+you)\b/i,
  /\bby\s+(?:a\/c\s+linked\s+to\s+(?:VPA\s+)?)?([A-Za-z][A-Za-z0-9 .@&'-]{2,40}?)(?:\s+(?:on|via|ref|upi|utr|a\/c|acct|account|dt|for|with|avl)\b|[.,;\n·•|—]|$)/i,
];

const GENERIC_NOISE = new Set([
  'your',
  'the',
  'a/c',
  'acct',
  'account',
  'bank',
  'upi',
  'imps',
  'neft',
  'rtgs',
  'ref',
  'utr',
  'rrn',
  'vpa',
  'rs',
  'inr',
  'hdfc',
  'icici',
  'sbi',
  'axis',
  'kotak',
  'pnb',
  'bob',
  'canara',
  'idfc',
  'yes',
  'paytm',
  'phonepe',
  'gpay',
  'slice',
  'sliceit',
  'linked',
  'customer',
  'dear',
  'credited',
  'debited',
  'received',
  'balance',
  'bal',
  'avl',
  'you',
  'someone',
  'savings',
  'money',
  'payment',
  'wallet',
]);

/** Split pasted raw text into separate SMS/bank alert chunks. */
export function splitMessages(rawInput: string): string[] {
  const normalized = rawInput.replace(/\r\n/g, '\n').trim();
  if (!normalized) return [];

  const blocks = normalized
    .split(/\n{2,}|^-{3,}$/m)
    .map((b) => b.trim())
    .filter(Boolean);

  const result: string[] = [];
  for (const block of blocks) {
    const lines = block.split('\n').map((l) => l.trim()).filter(Boolean);
    if (lines.length > 1) {
      const currencyLineCount = lines.filter(
        (l) =>
          /(?:rs\.?|inr|₹|\$)\s*[0-9]/i.test(l) &&
          /(?:credited|debited|received|paid|upi|ref)/i.test(l),
      ).length;
      if (currencyLineCount >= 2) {
        result.push(...lines);
        continue;
      }
    }
    result.push(block.replace(/\s+/g, ' '));
  }

  return result;
}

function extractDirection(text: string): 'credit' | 'debit' | 'unknown' {
  const creditIdx = text.search(CREDIT_RE);
  const debitIdx = text.search(DEBIT_RE);
  if (creditIdx >= 0 && debitIdx < 0) return 'credit';
  if (debitIdx >= 0 && creditIdx < 0) return 'debit';
  if (creditIdx >= 0 && debitIdx >= 0) {
    return creditIdx < debitIdx ? 'credit' : 'debit';
  }
  return 'unknown';
}

function extractAmount(text: string): number | null {
  for (const re of AMOUNT_PATTERNS) {
    const match = re.exec(text);
    if (match?.[1]) {
      const cleaned = match[1].replace(/,/g, '');
      const num = Number.parseFloat(cleaned);
      if (Number.isFinite(num) && num > 0) {
        return Math.round(num * 100) / 100;
      }
    }
  }
  return null;
}

function normalizeYear(rawYear: string): string {
  if (rawYear.length === 2) {
    const y = Number(rawYear);
    return String(y >= 70 ? 1900 + y : 2000 + y);
  }
  return rawYear;
}

function extractDate(text: string, fallbackToday: string): { date: string; found: boolean } {
  let match = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  if (match) {
    const candidate = `${match[1]}-${match[2]}-${match[3]}`;
    if (isValidISODate(candidate)) return { date: candidate, found: true };
  }

  match = /\b(\d{1,2})[\s/-]([A-Za-z]{3,4})[\s/-](\d{2,4})\b/.exec(text);
  if (match) {
    const month = MONTH_MAP[match[2].toLowerCase()];
    if (month) {
      const day = match[1].padStart(2, '0');
      const year = normalizeYear(match[3]);
      const candidate = `${year}-${month}-${day}`;
      if (isValidISODate(candidate)) return { date: candidate, found: true };
    }
  }

  match = /\b(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})\b/.exec(text);
  if (match) {
    const first = Number(match[1]);
    const second = Number(match[2]);
    const year = normalizeYear(match[3]);
    let day = first;
    let month = second;
    if (second > 12 && first <= 12) {
      month = first;
      day = second;
    }
    const candidate = `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    if (isValidISODate(candidate)) return { date: candidate, found: true };
  }

  return { date: fallbackToday, found: false };
}

/** Extract 24-hour clock hour (0..23) from an SMS timestamp if present (e.g. "00:35", "12:15 AM", "18:20"). */
export function extractTimeHour(text: string): number | null {
  // 12-hour format with AM/PM
  const ampm = /\b(\d{1,2}):(\d{2})(?::\d{2})?\s*(AM|PM)\b/i.exec(text);
  if (ampm) {
    let h = Number(ampm[1]);
    const meridiem = ampm[3].toUpperCase();
    if (h >= 1 && h <= 12) {
      if (meridiem === 'AM') h = h === 12 ? 0 : h;
      else h = h === 12 ? 12 : h + 12;
      return h;
    }
  }
  // 24-hour HH:MM (exclude common amount strings by checking valid hour/minute)
  const h24 = /\b(?:at|on|time)?\s*([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?\b/i.exec(text);
  if (h24) {
    return Number(h24[1]);
  }
  return null;
}

function extractRef(text: string): string {
  for (const re of REF_PATTERNS) {
    const match = re.exec(text);
    if (match?.[1]) {
      return match[1].trim();
    }
  }
  return '';
}

function extractSenderHint(text: string): string {
  for (const re of SENDER_PATTERNS) {
    const match = re.exec(text);
    if (match?.[1]) {
      const cleaned = match[1].trim().replace(/\s+/g, ' ');
      if (!GENERIC_NOISE.has(cleaned.toLowerCase()) && cleaned.length >= 3) {
        return cleaned;
      }
    }
  }
  return '';
}

/**
 * Extract clean, reusable sender-identifying keys from a single bank/UPI SMS.
 * Used both when the user pastes a borrower's 1st installment SMS inside Add/Edit Loan
 * AND whenever an imported SMS is assigned to a loan so future payments match automatically.
 */
export function extractSenderKeysFromMessage(rawMessage: string): string[] {
  const keys: string[] = [];
  const seen = new Set<string>();

  const pushKey = (raw: string) => {
    const clean = raw.trim().replace(/[.,;:()[\]]+$/g, '').trim();
    const lower = clean.toLowerCase();
    if (clean.length < 3 || clean.length > 60) return;
    if (GENERIC_NOISE.has(lower)) return;
    if (/^\d{1,5}$/.test(clean)) return; // avoid short noisy numbers
    if (seen.has(lower)) return;
    seen.add(lower);
    keys.push(clean);
  };

  // 1. Full UPI/VPA handle (strongest unique identifier!)
  const vpaMatch = VPA_RE.exec(rawMessage);
  if (vpaMatch?.[1]) {
    pushKey(vpaMatch[1].toLowerCase());
    // Also grab the handle prefix before '@' if meaningful (e.g. "rajesh.kirana")
    const prefix = vpaMatch[1].split('@')[0];
    if (prefix && prefix.length >= 5 && !/^\d+$/.test(prefix)) {
      pushKey(prefix.toLowerCase());
    }
  }

  // 2. Sender name / merchant string
  const senderHint = extractSenderHint(rawMessage);
  if (senderHint && (!vpaMatch?.[1] || senderHint.toLowerCase() !== vpaMatch[1].toLowerCase())) {
    // Reject if every word in senderHint is generic bank noise
    const words = senderHint
      .toLowerCase()
      .split(/\s+/)
      .filter((w) => w.length >= 3 && !GENERIC_NOISE.has(w));
    if (words.length > 0) {
      pushKey(senderHint.toLowerCase());
    }
  }

  // 3. Sender phone number (10 digits)
  const phoneMatch = PHONE_RE.exec(rawMessage);
  if (phoneMatch?.[1]) {
    pushKey(phoneMatch[1]);
  }

  return keys.slice(0, 5);
}

/** Merge newly learned SMS keys into an existing keyword list without duplicates (capped at 30). */
export function mergeKeywords(existing: string[], incoming: string[]): string[] {
  const result: string[] = [];
  const seen = new Set<string>();
  for (const raw of [...existing, ...incoming]) {
    const clean = raw.trim().slice(0, 120);
    if (!clean) continue;
    const lower = clean.toLowerCase();
    if (seen.has(lower)) continue;
    seen.add(lower);
    result.push(clean);
    if (result.length >= 30) break;
  }
  return result;
}

/** Parse a borrower's first installment SMS inside the Add/Edit Loan modal. */
export function parseFirstInstallmentMessage(
  rawMessage: string,
  todayISO: string = getTodayISO(),
): {
  direction: 'credit' | 'debit' | 'unknown';
  amount: number | null;
  date: string;
  dateFound: boolean;
  ref: string;
  vpaHint: string;
  senderHint: string;
  keys: string[];
} {
  const normalized = rawMessage.replace(/\s+/g, ' ').trim();
  const direction = extractDirection(normalized);
  const amount = extractAmount(normalized);
  const { date, found: dateFound } = extractDate(normalized, todayISO);
  const ref = extractRef(normalized);
  const vpaMatch = VPA_RE.exec(normalized);
  const vpaHint = vpaMatch?.[1] ?? '';
  const senderHint = extractSenderHint(normalized);
  const keys = extractSenderKeysFromMessage(normalized);

  return {
    direction,
    amount,
    date,
    dateFound,
    ref,
    vpaHint,
    senderHint,
    keys,
  };
}

interface MatchResult {
  loanId: string | null;
  confidence: 'high' | 'medium' | 'low' | 'none';
  reason: string;
}

function matchMessageToLoan(
  rawLower: string,
  amount: number | null,
  vpaHint: string,
  senderHint: string,
  loans: Loan[],
  forcedLoanId?: string | null,
): MatchResult {
  if (forcedLoanId) {
    const found = loans.find((l) => l.id === forcedLoanId);
    if (found) {
      return {
        loanId: found.id,
        confidence: 'high',
        reason: 'Selected for this loan',
      };
    }
  }

  const activeLoans = loans.filter((l) => l.status !== 'archived');
  if (activeLoans.length === 0) {
    return { loanId: null, confidence: 'none', reason: 'No active loans' };
  }

  const amountMatches =
    amount !== null
      ? activeLoans.filter((l) => Math.abs(l.dailyInstallment - amount) < 0.01)
      : [];

  let bestLoan: Loan | null = null;
  let bestScore = 0;
  let bestReasons: string[] = [];

  for (const loan of activeLoans) {
    let score = 0;
    const reasons: string[] = [];

    // 1. Learned / custom match keywords (VPA, UPI prefix, sender name, phone, alias)
    const vpaLower = vpaHint.toLowerCase();
    const senderLower = senderHint.toLowerCase();
    for (const kw of loan.matchKeywords) {
      const k = kw.trim().toLowerCase();
      if (k.length < 3) continue;
      if (
        rawLower.includes(k) ||
        (vpaLower && (vpaLower === k || vpaLower.includes(k))) ||
        (senderLower && senderLower.includes(k))
      ) {
        score += k.includes('@') ? 75 : 60;
        reasons.push(`key "${kw}"`);
        break;
      }
    }

    // 2. Phone number digits (last 10 digits)
    const phoneDigits = loan.phone.replace(/\D/g, '').slice(-10);
    if (phoneDigits.length >= 6 && rawLower.replace(/\D/g, '').includes(phoneDigits)) {
      score += 55;
      reasons.push('matched phone');
    }

    // 3. Borrower name / business name tokens (deduplicated)
    const nameTokens = Array.from(
      new Set(
        `${loan.borrowerName} ${loan.businessName}`
          .toLowerCase()
          .split(/[\s,.-]+/)
          .filter(
            (t) =>
              t.length >= 3 &&
              !['the', 'and', 'mrs', 'shri', 'sri', 'store', 'shop', 'traders'].includes(t),
          ),
      ),
    );

    const matchedTokens = nameTokens.filter((token) => rawLower.includes(token));
    if (matchedTokens.length >= 2) {
      score += 50;
      reasons.push(`name "${matchedTokens.slice(0, 2).join(' ')}"`);
    } else if (matchedTokens.length === 1) {
      score += 32;
      reasons.push(`name "${matchedTokens[0]}"`);
    } else if (senderLower) {
      const firstToken = loan.borrowerName.toLowerCase().split(/\s+/)[0];
      if (firstToken && firstToken.length >= 3 && senderLower.includes(firstToken)) {
        score += 36;
        reasons.push(`sender "${senderHint}"`);
      }
    }

    // 4. Exact daily installment match
    if (amount !== null) {
      if (Math.abs(loan.dailyInstallment - amount) < 0.01) {
        score += amountMatches.length === 1 ? 30 : 12;
        reasons.push('exact daily amt');
      } else if (amount > loan.dailyInstallment && amount % loan.dailyInstallment === 0) {
        const mult = amount / loan.dailyInstallment;
        if (mult <= 7) {
          score += 8;
          reasons.push(`${mult}× installment`);
        }
      }
    }

    if (loan.status === 'active') score += 1;

    if (score > bestScore) {
      bestScore = score;
      bestLoan = loan;
      bestReasons = reasons;
    }
  }

  if (!bestLoan || bestScore < 12) {
    return { loanId: null, confidence: 'none', reason: 'Unmatched — pick loan to teach key' };
  }

  const confidence: 'high' | 'medium' | 'low' =
    bestScore >= 55 ? 'high' : bestScore >= 30 ? 'medium' : 'low';

  return {
    loanId: bestLoan.id,
    confidence,
    reason: bestReasons.join(' · '),
  };
}

function detectDuplicate(
  loanId: string | null,
  date: string,
  amount: number | null,
  ref: string,
  loans: Loan[],
): { isDuplicate: boolean; reason: string } {
  const refLower = ref.trim().toLowerCase();

  if (refLower.length >= 6) {
    for (const loan of loans) {
      const hit = loan.payments.find(
        (p) => p.ref && p.ref.trim().toLowerCase() === refLower,
      );
      if (hit) {
        return {
          isDuplicate: true,
          reason: `Ref ${ref} already logged (${loan.borrowerName})`,
        };
      }
    }
  }

  if (loanId && amount !== null) {
    const loan = loans.find((l) => l.id === loanId);
    if (loan) {
      const sameDayAmt = loan.payments.find(
        (p) => p.status === 'paid' && p.date === date && Math.abs(p.amount - amount) < 0.01,
      );
      if (sameDayAmt) {
        return {
          isDuplicate: true,
          reason: `Same amount already logged on ${date}`,
        };
      }
    }
  }

  return { isDuplicate: false, reason: '' };
}

function getBorrowerFirstName(name: string): string {
  return name.trim().toLowerCase().split(/[\s,.-]+/)[0] ?? '';
}

function normalizePhone10(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  return digits.length >= 10 ? digits.slice(-10) : '';
}

function isStrongPayerKeyword(rawKey: string, loanNamesToExclude: Set<string>): boolean {
  const k = rawKey.trim().toLowerCase();
  if (k.length < 3 || GENERIC_NOISE.has(k)) return false;
  if (k.includes('@')) return true;
  const digits = normalizePhone10(k);
  if (digits.length === 10 && /^[6-9]?\d{9,10}$/.test(k.replace(/[\s+-]/g, ''))) return true;
  const meaningfulWords = k
    .split(/[\s._-]+/)
    .filter((w) => w.length >= 3 && !GENERIC_NOISE.has(w));
  if (meaningfulWords.length >= 2) return true;
  // Single non-generic word >= 5 chars that isn't just a borrower's first name (e.g. payer "rohit" paying for "manoj")
  if (meaningfulWords.length === 1 && k.length >= 5 && !loanNamesToExclude.has(k)) {
    return true;
  }
  return false;
}

/**
 * Returns true when two loans share a strong payer/sender identifier (VPA, 10-digit phone,
 * multi-word sender name like "rohit kumar", or a payer key distinct from borrower first names).
 */
export function shareStrongSenderKey(
  anchorKeys: string[],
  anchorNames: string[],
  candidateKeys: string[],
  candidateNames: string[],
): boolean {
  const excludedNames = new Set<string>();
  for (const n of [...anchorNames, ...candidateNames]) {
    const first = getBorrowerFirstName(n);
    if (first) excludedNames.add(first);
    const full = n.trim().toLowerCase();
    if (full) excludedNames.add(full);
  }

  const anchorSet = new Set<string>();
  const anchorPhones = new Set<string>();
  for (const raw of anchorKeys) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    const p10 = normalizePhone10(k);
    if (p10.length === 10) anchorPhones.add(p10);
    if (isStrongPayerKeyword(k, excludedNames)) anchorSet.add(k);
  }

  for (const raw of candidateKeys) {
    const k = raw.trim().toLowerCase();
    if (!k) continue;
    const p10 = normalizePhone10(k);
    if (p10.length === 10 && anchorPhones.has(p10)) return true;
    if (anchorSet.has(k) && isStrongPayerKeyword(k, excludedNames)) return true;
  }
  return false;
}

/**
 * Extract payer-identifying keywords from a donor payment + loan to link onto another loan
 * (e.g. when splitting Rohit Kumar's ₹1,600 payment from "Manoj and Kamlesh" to "Manoj").
 */
export function extractPayerLinkKeys(
  donorLoan: Loan,
  donorPayments: Loan['payments'],
): string[] {
  const collected: string[] = [];
  for (const p of donorPayments) {
    if (p.rawMessage) {
      collected.push(...extractSenderKeysFromMessage(p.rawMessage));
    }
  }
  const donorNameFirst = getBorrowerFirstName(donorLoan.borrowerName);
  const donorBizFirst = getBorrowerFirstName(donorLoan.businessName);
  const exclude = new Set([
    donorNameFirst,
    donorLoan.borrowerName.trim().toLowerCase(),
    donorBizFirst,
    donorLoan.businessName.trim().toLowerCase(),
  ].filter(Boolean));

  for (const kw of donorLoan.matchKeywords) {
    if (isStrongPayerKeyword(kw, exclude)) {
      collected.push(kw);
    }
  }
  return mergeKeywords([], collected);
}

/** Find all active (unpaid-balance) loans belonging to the same borrower, business, or shared payer key. */
export function getBorrowerActiveLoans(anchorLoan: Loan, allLoans: Loan[]): Loan[] {
  const nameNorm = anchorLoan.borrowerName.trim().toLowerCase();
  const bizNorm = anchorLoan.businessName.trim().toLowerCase();
  const phoneDigits = normalizePhone10(anchorLoan.phone);

  return allLoans
    .filter((l) => {
      if (l.status !== 'active') return false;
      const covered = l.payments.reduce(
        (sum, p) => sum + (p.status === 'paid' || p.status === 'waived' ? p.amount : 0),
        0,
      );
      return covered < l.totalRepayable - 0.01;
    })
    .filter((candidate) => {
      if (candidate.id === anchorLoan.id) return true;
      if (nameNorm && candidate.borrowerName.trim().toLowerCase() === nameNorm) return true;
      if (bizNorm && bizNorm.length >= 3 && candidate.businessName.trim().toLowerCase() === bizNorm) {
        return true;
      }
      const candPhone = normalizePhone10(candidate.phone);
      if (phoneDigits.length === 10 && candPhone === phoneDigits) return true;
      if (
        shareStrongSenderKey(
          [...anchorLoan.matchKeywords, anchorLoan.phone],
          [anchorLoan.borrowerName, anchorLoan.businessName],
          [...candidate.matchKeywords, candidate.phone],
          [candidate.borrowerName, candidate.businessName],
        )
      ) {
        return true;
      }
      return false;
    })
    .sort((a, b) => a.startDate.localeCompare(b.startDate) || a.dailyInstallment - b.dailyInstallment);
}

export interface GroupAllocation {
  loan: Loan;
  amount: number;
}

/**
 * Allocate a combined payment across 2+ active loans in a shared-payer/borrower group:
 * 1. Exact subset sum match first (e.g. ₹1,600 → ₹600 + ₹1,000).
 * 2. Waterfall for partial combined amounts between the oldest/first loan's daily installment
 *    and the group's combined daily sum (e.g. ₹1,200 → ₹600 to older loan, ₹600 to newer loan).
 */
export function computeGroupAllocations(
  amount: number,
  group: Loan[],
): GroupAllocation[] | null {
  if (group.length < 2 || amount <= 0) return null;

  const exact = findConsolidatedSplit(amount, group);
  if (exact) {
    return exact.map((loan) => ({ loan, amount: loan.dailyInstallment }));
  }

  const ordered = [...group].sort(
    (a, b) => a.startDate.localeCompare(b.startDate) || a.dailyInstallment - b.dailyInstallment,
  );
  const firstDaily = ordered[0].dailyInstallment;
  const totalDaily = round2(ordered.reduce((s, l) => s + l.dailyInstallment, 0));

  if (amount > firstDaily + 0.01 && amount < totalDaily - 0.01) {
    let rem = round2(amount);
    const out: GroupAllocation[] = [];
    for (const loan of ordered) {
      if (rem <= 0.01) break;
      const take = round2(Math.min(rem, loan.dailyInstallment));
      if (take > 0.01) {
        out.push({ loan, amount: take });
        rem = round2(rem - take);
      }
    }
    return out.length >= 2 ? out : null;
  }

  return null;
}

/**
 * Find all paid entries across loans that were logged from this exact scanned SMS/slice alert
 * (handles multi-loan splits whose per-loan amounts differ from the raw alert's total amount).
 */
export function findLoggedSplitEntriesForAlert(
  alert: { date: string; amount: number | null; ref: string; rawMessage: string },
  loans: Loan[],
): SmsSplitAllocation[] {
  const refLower = (alert.ref || '').trim().toLowerCase();
  const normRaw = (alert.rawMessage || '').replace(/\s+/g, ' ').trim().toLowerCase();
  const hits: SmsSplitAllocation[] = [];

  for (const loan of loans) {
    if (loan.status === 'archived') continue;
    const match = loan.payments.find((p) => {
      if (p.status !== 'paid' || p.amount <= 0) return false;
      if (refLower.length >= 6 && p.ref && p.ref.trim().toLowerCase() === refLower) {
        return true;
      }
      if (p.date === alert.date && normRaw.length >= 12 && p.rawMessage) {
        const pRaw = p.rawMessage.replace(/\s+/g, ' ').trim().toLowerCase();
        if (pRaw === normRaw) return true;
      }
      return false;
    });
    if (match) {
      hits.push({
        loanId: loan.id,
        borrowerName: loan.borrowerName,
        dailyInstallment: loan.dailyInstallment,
        amount: match.amount,
        isDuplicate: true,
      });
    }
  }

  return hits.length >= 2 ? hits : [];
}

/**
 * If a borrower has 2+ active loans and sent a single consolidated amount (e.g. 600 + 400 = 1000),
 * return the exact subset of loans whose daily installments add up to `amount`.
 */
export function findConsolidatedSplit(amount: number, group: Loan[]): Loan[] | null {
  if (group.length < 2 || amount <= 0) return null;

  // Fast path: matches ALL active loans for this borrower
  const totalAll = group.reduce((sum, l) => sum + l.dailyInstallment, 0);
  if (Math.abs(totalAll - amount) < 0.01) {
    return group;
  }

  // Subset search across up to 8 active loans (prefers 2-loan splits, then 3+)
  const limited = group.slice(0, 8);
  const n = limited.length;
  let bestSubset: Loan[] | null = null;
  for (let mask = 1; mask < 1 << n; mask += 1) {
    const subset: Loan[] = [];
    let sum = 0;
    for (let i = 0; i < n; i += 1) {
      if (mask & (1 << i)) {
        subset.push(limited[i]);
        sum += limited[i].dailyInstallment;
      }
    }
    if (subset.length >= 2 && Math.abs(sum - amount) < 0.01) {
      if (!bestSubset || subset.length < bestSubset.length) {
        bestSubset = subset;
      }
    }
  }
  return bestSubset;
}

export function isDuplicateOnLoan(
  loan: Loan,
  date: string,
  amount: number,
  ref: string,
): boolean {
  const refLower = ref.trim().toLowerCase();
  if (refLower.length >= 6) {
    if (loan.payments.some((p) => p.ref && p.ref.trim().toLowerCase() === refLower)) {
      return true;
    }
  }
  return loan.payments.some(
    (p) => p.status === 'paid' && p.date === date && Math.abs(p.amount - amount) < 0.01,
  );
}

/**
 * Scan recent payments (last 10 days) for any borrower who paid MORE than their
 * combined active daily installments — surfacing a prompt asking if a new loan was granted.
 */
export function detectExtraPayments(
  loans: Loan[],
  todayISO: string = getTodayISO(),
): ExtraPaymentAlert[] {
  const cutoffISO = addDays(todayISO, -10);
  const alerts: ExtraPaymentAlert[] = [];
  const seenGroups = new Set<string>();

  for (const loan of loans) {
    if (loan.status !== 'active') continue;
    const group = getBorrowerActiveLoans(loan, loans);
    const groupKey = group
      .map((l) => l.id)
      .sort()
      .join('|');
    if (seenGroups.has(groupKey)) continue;
    seenGroups.add(groupKey);

    const expectedDailySum = round2(group.reduce((s, l) => s + l.dailyInstallment, 0));
    if (expectedDailySum <= 0) continue;

    // Group paid entries by date across all active loans of this borrower
    const byDate = new Map<string, number>();
    for (const gLoan of group) {
      for (const p of gLoan.payments) {
        if (p.status !== 'paid' || p.date < cutoffISO) continue;
        // Skip final settlement manual close notes
        if (p.note && /final settlement/i.test(p.note)) continue;
        byDate.set(p.date, round2((byDate.get(p.date) ?? 0) + p.amount));
      }
    }

    // Find latest date where total received exceeded expectedDailySum
    const datesDesc = Array.from(byDate.keys()).sort((a, b) => b.localeCompare(a));
    for (const date of datesDesc) {
      const totalAmt = byDate.get(date) ?? 0;
      const extra = round2(totalAmt - expectedDailySum);
      if (extra > 1) {
        alerts.push({
          key: `${groupKey}_${date}_${totalAmt}`,
          anchorLoan: group[0],
          date,
          amountReceived: totalAmt,
          expectedDailySum,
          extraAmount: extra,
        });
        break;
      }
    }
  }

  return alerts;
}

export interface ExtraSplitPlan {
  id: string; // `${donorLoanId}::${donorPaymentId}`
  donorLoanId: string;
  donorBorrowerName: string;
  donorPaymentId: string;
  date: string;
  originalAmount: number;
  moveAmount: number;
  donorKeepsAmount: number;
  ref: string;
  source: PaymentSource;
  rawMessage: string;
  isSameAsFirstSms: boolean;
}

export interface DuplicateSmsMatch {
  loanId: string;
  borrowerName: string;
  paymentId: string;
  date: string;
  amount: number;
}

export interface NewLoanExtraAnalysis {
  splitPlans: ExtraSplitPlan[];
  duplicateFirstSmsMatch: DuplicateSmsMatch | null;
}

/**
 * Safely identify existing paid entries on the SAME borrower's active loans that carry an
 * extra surplus overlapping a newly created loan's repayment window — preventing double-counting
 * when the same combined SMS is selected during loan creation.
 */
export function analyzeExtraSplitsForNewLoan(
  allLoans: Loan[],
  candidate: {
    anchorLoanId?: string;
    borrowerName: string;
    businessName: string;
    phone: string;
    matchKeywords: string[];
    dailyInstallment: number;
    startDate: string;
    tenureDays: number;
  },
  firstSms: {
    date: string;
    amount: number | null;
    ref: string;
    keys: string[];
    direction: 'credit' | 'debit' | 'unknown';
  } | null,
): NewLoanExtraAnalysis {
  const empty: NewLoanExtraAnalysis = { splitPlans: [], duplicateFirstSmsMatch: null };
  if (!candidate.startDate || !isValidISODate(candidate.startDate)) return empty;

  const endDate = addDays(candidate.startDate, Math.max(1, candidate.tenureDays) - 1);
  const nameNorm = candidate.borrowerName.trim().toLowerCase();
  const bizNorm = candidate.businessName.trim().toLowerCase();
  const phoneDigits = normalizePhone10(candidate.phone);
  const combinedKeys = [...candidate.matchKeywords, candidate.phone, ...(firstSms?.keys ?? [])];

  const firstRefLower = (firstSms?.ref ?? '').trim().toLowerCase();
  const firstAmount =
    firstSms && firstSms.direction !== 'debit' && firstSms.amount && firstSms.amount > 0
      ? firstSms.amount
      : null;

  // Match active existing loans belonging to the same borrower, anchor loan, SMS ref, or shared payer key
  // (e.g. Rohit Kumar paying for both "Manoj and Kamlesh" and "Manoj").
  const matchedLoans = allLoans.filter((loan) => {
    if (loan.status !== 'active') return false;

    if (candidate.anchorLoanId && loan.id === candidate.anchorLoanId) return true;

    if (
      firstRefLower.length >= 6 &&
      loan.payments.some(
        (p) => p.status === 'paid' && p.ref && p.ref.trim().toLowerCase() === firstRefLower,
      )
    ) {
      return true;
    }

    if (nameNorm.length >= 3 && loan.borrowerName.trim().toLowerCase() === nameNorm) return true;
    if (bizNorm.length >= 3 && loan.businessName.trim().toLowerCase() === bizNorm) return true;

    const loanPhone = normalizePhone10(loan.phone);
    if (phoneDigits.length === 10 && loanPhone === phoneDigits) return true;

    return shareStrongSenderKey(
      combinedKeys,
      [candidate.borrowerName, candidate.businessName],
      [...loan.matchKeywords, loan.phone],
      [loan.borrowerName, loan.businessName],
    );
  });

  if (matchedLoans.length === 0) return empty;

  // Detect whether the selected 1st Installment SMS is already logged on a matched loan.
  let duplicateFirstSmsMatch: DuplicateSmsMatch | null = null;
  if (firstSms && firstAmount !== null) {
    for (const loan of matchedLoans) {
      const hit = loan.payments.find((p) => {
        if (p.status !== 'paid') return false;
        if (firstRefLower.length >= 6 && p.ref && p.ref.trim().toLowerCase() === firstRefLower) {
          return true;
        }
        return p.date === firstSms.date && Math.abs(p.amount - firstAmount) < 0.01;
      });
      if (hit) {
        duplicateFirstSmsMatch = {
          loanId: loan.id,
          borrowerName: loan.borrowerName,
          paymentId: hit.id,
          date: hit.date,
          amount: hit.amount,
        };
        break;
      }
    }
  }

  // Group all paid non-settlement entries across matched loans for overlapping dates.
  const entriesByDate = new Map<
    string,
    Array<{ loan: Loan; payment: Loan['payments'][number]; canSplit: boolean }>
  >();

  for (const loan of matchedLoans) {
    for (const p of loan.payments) {
      if (p.status !== 'paid' || p.amount <= 0) continue;
      if (p.note && /final settlement/i.test(p.note)) continue;
      if (p.date < candidate.startDate || p.date > endDate) continue;
      const canSplit = p.convertedTag !== 'C' && p.convertedTag !== 'L';
      const list = entriesByDate.get(p.date) ?? [];
      list.push({ loan, payment: p, canSplit });
      entriesByDate.set(p.date, list);
    }
  }

  const splitPlans: ExtraSplitPlan[] = [];
  const datesAsc = Array.from(entriesByDate.keys()).sort((a, b) => a.localeCompare(b));

  for (const date of datesAsc) {
    const dayItems = entriesByDate.get(date) ?? [];
    const totalPaid = round2(dayItems.reduce((s, it) => s + it.payment.amount, 0));

    // Only count existing loans that have already started by `date` (avoid misclassifying early payments).
    const activeByDate = matchedLoans.filter((l) => l.startDate <= date);
    if (activeByDate.length === 0) continue;

    const existingDailySum = round2(activeByDate.reduce((s, l) => s + l.dailyInstallment, 0));
    const rawExtra = round2(totalPaid - existingDailySum);
    if (rawExtra <= 1) continue;

    // Move at most the new loan's daily installment per overlapping day (never over-drain).
    let remainingToMove = round2(
      candidate.dailyInstallment > 0 ? Math.min(rawExtra, candidate.dailyInstallment) : rawExtra,
    );
    if (remainingToMove <= 0.01) continue;

    const donors = dayItems
      .filter((it) => it.canSplit)
      .sort((a, b) => {
        const aIsDup =
          duplicateFirstSmsMatch &&
          a.loan.id === duplicateFirstSmsMatch.loanId &&
          a.payment.id === duplicateFirstSmsMatch.paymentId
            ? 1
            : 0;
        const bIsDup =
          duplicateFirstSmsMatch &&
          b.loan.id === duplicateFirstSmsMatch.loanId &&
          b.payment.id === duplicateFirstSmsMatch.paymentId
            ? 1
            : 0;
        if (aIsDup !== bIsDup) return bIsDup - aIsDup;
        if (a.payment.source !== b.payment.source) {
          return a.payment.source === 'sms' ? -1 : 1;
        }
        return b.payment.amount - a.payment.amount;
      });

    for (const donor of donors) {
      if (remainingToMove <= 0.01) break;
      const moveAmount = round2(Math.min(remainingToMove, donor.payment.amount));
      if (moveAmount <= 0.01) continue;
      const isSameAsFirstSms = Boolean(
        duplicateFirstSmsMatch &&
          donor.loan.id === duplicateFirstSmsMatch.loanId &&
          donor.payment.id === duplicateFirstSmsMatch.paymentId,
      );
      splitPlans.push({
        id: `${donor.loan.id}::${donor.payment.id}`,
        donorLoanId: donor.loan.id,
        donorBorrowerName: donor.loan.borrowerName,
        donorPaymentId: donor.payment.id,
        date,
        originalAmount: donor.payment.amount,
        moveAmount,
        donorKeepsAmount: round2(Math.max(0, donor.payment.amount - moveAmount)),
        ref: donor.payment.ref || '',
        source: donor.payment.source,
        rawMessage: donor.payment.rawMessage || '',
        isSameAsFirstSms,
      });
      remainingToMove = round2(remainingToMove - moveAmount);
    }
  }

  return {
    splitPlans: splitPlans.slice(-15),
    duplicateFirstSmsMatch,
  };
}

export function parseSmsBatch(
  rawInput: string,
  loans: Loan[],
  options?: { forcedLoanId?: string | null; todayISO?: string; globalCutoffTime?: string },
): ParsedSmsCandidate[] {
  const todayISO = options?.todayISO ?? getTodayISO();
  const globalCutoff = options?.globalCutoffTime ?? DEFAULT_CUTOFF_TIME;
  const nowHour = new Date().getHours();
  const chunks = splitMessages(rawInput);

  return chunks.map((rawMessage) => {
    const direction = extractDirection(rawMessage);
    const amount = extractAmount(rawMessage);
    const { date: rawCalendarDate, found: dateFoundInMessage } = extractDate(rawMessage, todayISO);
    const timeHourFromText = extractTimeHour(rawMessage);
    const ref = extractRef(rawMessage);
    const vpaMatch = VPA_RE.exec(rawMessage);
    const vpaHint = vpaMatch?.[1] ?? '';
    const senderHint = extractSenderHint(rawMessage);
    const extractedKeys = extractSenderKeysFromMessage(rawMessage);

    let match = matchMessageToLoan(
      rawMessage.toLowerCase(),
      amount,
      vpaHint,
      senderHint,
      loans,
      options?.forcedLoanId,
    );

    // Apply per-loan or global installment cutoff time when a time is known (or message is today's)
    const matchedAnchorForCutoff = match.loanId ? loans.find((l) => l.id === match.loanId) : undefined;
    const effectiveCutoff = resolveCutoffTime(matchedAnchorForCutoff?.cutoffTime, globalCutoff);
    const hourForCutoff =
      timeHourFromText !== null
        ? timeHourFromText
        : !dateFoundInMessage || rawCalendarDate === todayISO
          ? nowHour
          : null;
    const date =
      hourForCutoff !== null
        ? applyCutoffToDate(rawCalendarDate, hourForCutoff, effectiveCutoff)
        : rawCalendarDate;

    let allocations: SmsSplitAllocation[] | undefined;
    let extraAmount: number | undefined;
    let dup = detectDuplicate(match.loanId, date, amount, ref, loans);

    // Check consolidated exact or partial waterfall split for the same borrower/payer group
    // (e.g. 1600 -> 600 + 1000, or 1200 -> 600 + 600 filling older loan first)
    if (direction !== 'debit' && amount !== null && match.loanId) {
      const anchor = loans.find((l) => l.id === match.loanId);
      if (anchor) {
        const group = getBorrowerActiveLoans(anchor, loans);
        const splitAllocs = computeGroupAllocations(amount, group);
        if (splitAllocs) {
          allocations = splitAllocs.map(({ loan: sl, amount: allocAmt }) => ({
            loanId: sl.id,
            borrowerName: sl.borrowerName,
            dailyInstallment: sl.dailyInstallment,
            amount: allocAmt,
            isDuplicate: isDuplicateOnLoan(sl, date, allocAmt, ref),
          }));
          const allDup = allocations.every((a) => a.isDuplicate);
          const anyDup = allocations.some((a) => a.isDuplicate);
          dup = {
            isDuplicate: allDup,
            reason: allDup
              ? 'All split installments already logged'
              : anyDup
                ? 'Part of split already logged'
                : '',
          };
          match = {
            loanId: splitAllocs[0].loan.id,
            confidence: 'high',
            reason: `Split (${splitAllocs.map((s) => s.amount).join(' + ')})`,
          };
        } else {
          // Check if amount exceeds combined daily installments for this borrower
          const groupDailySum = round2(group.reduce((s, l) => s + l.dailyInstallment, 0));
          if (amount > groupDailySum + 1) {
            extraAmount = round2(amount - groupDailySum);
          }
        }
      }
    }

    // Also try matching an unmatched amount directly to a borrower group's combined sum
    if (direction !== 'debit' && amount !== null && !match.loanId && !options?.forcedLoanId) {
      const seenGroups = new Set<string>();
      for (const l of loans) {
        if (l.status !== 'active') continue;
        const group = getBorrowerActiveLoans(l, loans);
        const gk = group.map((g) => g.id).sort().join('|');
        if (seenGroups.has(gk)) continue;
        seenGroups.add(gk);
        const splitAllocs = computeGroupAllocations(amount, group);
        if (splitAllocs) {
          allocations = splitAllocs.map(({ loan: sl, amount: allocAmt }) => ({
            loanId: sl.id,
            borrowerName: sl.borrowerName,
            dailyInstallment: sl.dailyInstallment,
            amount: allocAmt,
            isDuplicate: isDuplicateOnLoan(sl, date, allocAmt, ref),
          }));
          const allDup = allocations.every((a) => a.isDuplicate);
          dup = {
            isDuplicate: allDup,
            reason: allDup ? 'All split installments already logged' : '',
          };
          match = {
            loanId: splitAllocs[0].loan.id,
            confidence: 'medium',
            reason: `Combined ${splitAllocs.map((s) => s.amount).join(' + ')}`,
          };
          break;
        }
      }
    }

    const isDebit = direction === 'debit';
    const shouldAutoSelect =
      !isDebit && !dup.isDuplicate && amount !== null && match.loanId !== null;

    return {
      id: generateId('sms'),
      rawMessage,
      direction,
      amount,
      date,
      dateFoundInMessage,
      ref,
      senderHint,
      vpaHint,
      extractedKeys,
      matchedLoanId: match.loanId,
      matchConfidence: match.confidence,
      matchReason: match.reason,
      allocations,
      extraAmount,
      isDuplicate: dup.isDuplicate,
      duplicateReason: dup.reason,
      selected: shouldAutoSelect,
    };
  });
}

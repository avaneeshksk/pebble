export type LoanStatus = 'active' | 'completed' | 'archived';

export type PaymentStatus = 'paid' | 'waived';

export type PaymentSource = 'manual' | 'sms' | 'csv';

export interface PaymentEntry {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  /** Actual cash received */
  amount: number;
  status: PaymentStatus;
  source: PaymentSource;
  /** UTR / UPI reference number if parsed from SMS or entered manually */
  ref: string;
  note: string;
  rawMessage: string;
  createdAt: string;
  /** Cash conversion marker: 'C' = converted to UPI deposit, 'L' = converted to Loaned */
  convertedTag?: 'C' | 'L';
  /** Reference info for converted cash (e.g. selected deposit SMS summary or linked loan) */
  convertedInfo?: string;
}

/**
 * Exact 18-field schema matching firestore.rules for /users/{userId}/loans/{loanId}.
 * Do not add extra top-level properties when serializing to Firestore.
 */
export interface Loan {
  id: string;
  borrowerName: string;
  businessName: string;
  phone: string;
  notes: string;
  principal: number;
  totalRepayable: number;
  dailyInstallment: number;
  tenureDays: number;
  /** YYYY-MM-DD or '' */
  disbursedDate: string;
  /** YYYY-MM-DD (first installment due date) */
  startDate: string;
  allowedMissedPerMonth: number;
  graceBonusDays: number;
  matchKeywords: string[];
  /** Optional per-loan installment cutoff override ('' or undefined = use app default). e.g. 'next_18', 'same_24' */
  cutoffTime?: string;
  payments: PaymentEntry[];
  status: LoanStatus;
  createdAt: string;
  updatedAt: string;
}

/**
 * Exact 3-field schema matching firestore.rules for /users/{userId}/settings/preferences.
 */
export interface UserPreferences {
  currencySymbol: string;
  defaultAllowedMissedPerMonth: number;
  /** Optional global cutoff time code, e.g. 'same_24', 'next_18' */
  cutoffTime?: string;
  updatedAt: string;
}

export type DayRowStatus =
  | 'paid'
  | 'overpaid'
  | 'partial'
  | 'missed'
  | 'waived'
  | 'pending'
  | 'prestart';

export interface SettledByEntry {
  /** YYYY-MM-DD on which the catch-up payment was received */
  date: string;
  amount: number;
  source: PaymentSource;
}

export interface CoveredDayEntry {
  /** Earlier YYYY-MM-DD settled (fully or partially) by this day's payment */
  date: string;
  amount: number;
}

export interface DayLedgerEntry {
  date: string;
  status: DayRowStatus;
  expectedAmount: number;
  /** Allocated amount covering this day (includes catch-up allocations from later days) */
  paidAmount: number;
  /** Actual cash received directly on this date */
  directPaidAmount: number;
  shortfall: number;
  principalComponent: number;
  interestComponent: number;
  entries: PaymentEntry[];
  isToday: boolean;
  isYesterday: boolean;
  daysAgo: number;
  dayIndex: number;
  /** True when any portion of this day was paid by a later catch-up payment */
  isLate?: boolean;
  /** True when surplus cash received on this day covered earlier missed/partial day(s) */
  isCatchup?: boolean;
  /** Dates on which catch-up payments for this Late day were received */
  settledBy?: SettledByEntry[];
  /** Earlier missed/partial dates covered by this Catch-up day's payment */
  coveredDays?: CoveredDayEntry[];
  /** Advance surplus remaining after covering this day's due and all prior missed days */
  extraAmount?: number;
}

export interface LoanMetrics {
  interest: number;
  /** Flat interest rate % over the entire tenure */
  flatInterestRate: number;
  /** Equivalent flat monthly interest rate % */
  monthlyInterestRate: number;
  /** Simple annualized interest rate % */
  annualizedInterestRate: number;
  principalRatio: number;
  interestRatio: number;

  originalEndDate: string;
  effectiveEndDate: string;
  tenureShiftDays: number;

  totalReceived: number;
  principalReceived: number;
  interestReceived: number;

  totalWaived: number;
  principalWaived: number;
  interestWaived: number;

  totalRemaining: number;
  principalRemaining: number;
  interestRemaining: number;

  /** Exact decimal installment count based on cash received / dailyInstallment */
  installmentsPaid: number;
  installmentsLeft: number;
  fullPaidDaysCount: number;
  progressPercent: number;

  missedDaysCount: number;
  /** Missed days inside the current calendar month */
  missedThisMonth: number;
  /** Total allowed grace days across original tenure + flexible bonus */
  totalGraceAllowed: number;
  /** Remaining flexible grace days left before exceeding allowance */
  graceRemainingTotal: number;
  graceExceeded: boolean;
  graceExceededThisMonth: boolean;

  todayPaidAmount: number;
  todayStatus: DayRowStatus;
  isCompletedByPayment: boolean;
  lastPaymentDate: string | null;

  /** Sorted latest-first (newest date at index 0) */
  ledger: DayLedgerEntry[];
}

export interface LoanWithMetrics {
  loan: Loan;
  metrics: LoanMetrics;
}

export interface PortfolioSummary {
  totalLoans: number;
  activeLoans: number;
  completedLoans: number;
  totalPrincipalLent: number;
  totalInterestExpected: number;
  totalRepayable: number;
  totalReceived: number;
  principalReceived: number;
  interestReceived: number;
  totalWaived: number;
  principalWaived: number;
  interestWaived: number;
  totalRemaining: number;
  principalRemaining: number;
  interestRemaining: number;
  todayExpected: number;
  todayCollected: number;
  todayPaidCount: number;
  todayActiveDueCount: number;
  graceExceededCount: number;
  totalMissedCount: number;
}

export interface SmsSplitAllocation {
  loanId: string;
  borrowerName: string;
  dailyInstallment: number;
  amount: number;
  isDuplicate: boolean;
}

export interface ExtraPaymentAlert {
  key: string;
  anchorLoan: Loan;
  date: string;
  amountReceived: number;
  expectedDailySum: number;
  extraAmount: number;
}

export interface ParsedSmsCandidate {
  id: string;
  rawMessage: string;
  direction: 'credit' | 'debit' | 'unknown';
  amount: number | null;
  date: string;
  dateFoundInMessage: boolean;
  ref: string;
  senderHint: string;
  vpaHint: string;
  /** Sender-identifying keys extracted from this SMS that can be learned by the matched loan */
  extractedKeys: string[];
  matchedLoanId: string | null;
  matchConfidence: 'high' | 'medium' | 'low' | 'none';
  matchReason: string;
  /** Present when a single SMS amount matches the sum of 2+ active loans for the same borrower */
  allocations?: SmsSplitAllocation[];
  /** Amount received above the borrower's combined active daily installments */
  extraAmount?: number;
  isDuplicate: boolean;
  duplicateReason: string;
  selected: boolean;
}

export type AppView = 'home' | 'today' | 'capital';

export interface CapitalRepayment {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  note: string;
}

export interface CapitalSource {
  id: string;
  name: string;
  /** Original principal raised */
  amount: number;
  /** YYYY-MM-DD when raised */
  dateRaised: string;
  /** Flat monthly interest rate %, e.g. 2, 1.5, 1, 0 */
  monthlyRate: number;
  /** Optional YYYY-MM-DD maturity / repayment date ('' if open-ended) */
  dueDate: string;
  repayments: CapitalRepayment[];
  notes: string;
  createdAt: string;
}

export type CapitalExpenseCategory = 'interest' | 'ops' | 'other';

export interface CapitalExpense {
  id: string;
  /** YYYY-MM-DD */
  date: string;
  amount: number;
  category: CapitalExpenseCategory;
  sourceId: string;
  note: string;
  createdAt: string;
}

export interface CapitalPoolData {
  sources: CapitalSource[];
  expenses: CapitalExpense[];
  updatedAt: string;
}

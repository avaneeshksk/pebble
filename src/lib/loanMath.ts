import {
  DayLedgerEntry,
  DayRowStatus,
  Loan,
  LoanMetrics,
  LoanWithMetrics,
  PaymentEntry,
  PaymentSource,
  PortfolioSummary,
} from '../types';
import { addDays, diffDays, getTodayISO, isSameMonth } from './date';

export function round2(value: number): number {
  return Math.round((value + Number.EPSILON) * 100) / 100;
}

export function formatCurrency(amount: number, symbol = '₹', decimals = 0): string {
  const abs = Math.abs(amount);
  const isWhole = Math.abs(abs - Math.round(abs)) < 0.005;
  const fractionDigits = decimals > 0 ? decimals : isWhole ? 0 : 2;
  const locale = symbol === '₹' ? 'en-IN' : 'en-US';
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: fractionDigits,
    maximumFractionDigits: fractionDigits,
  }).format(abs);
  return `${amount < 0 ? '-' : ''}${symbol}${formatted}`;
}

export function formatInstallmentCount(value: number): string {
  if (Math.abs(value - Math.round(value)) < 0.01) {
    return String(Math.round(value));
  }
  return value.toFixed(1).replace(/\.0$/, '');
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  const rounded = Math.round(value * 100) / 100;
  const safe = Object.is(rounded, -0) ? 0 : rounded;
  return `${safe.toFixed(2).replace(/\.?0+$/, '')}%`;
}

/** Split an amount into pro-rata principal and interest components that sum exactly to amount. */
export function splitPrincipalInterest(
  amount: number,
  principalRatio: number,
): { principal: number; interest: number } {
  if (amount <= 0) return { principal: 0, interest: 0 };
  const principal = round2(amount * principalRatio);
  const interest = round2(amount - principal);
  return { principal, interest };
}

export function computeLoanMetrics(loan: Loan, todayISO: string = getTodayISO()): LoanMetrics {
  const principal = Math.max(0, loan.principal);
  const totalRepayable = Math.max(principal, loan.totalRepayable);
  const dailyInstallment = Math.max(1, loan.dailyInstallment);
  const tenureDays = Math.max(1, loan.tenureDays);
  const interest = round2(totalRepayable - principal);

  const flatInterestRate = principal > 0 ? (interest / principal) * 100 : 0;
  const monthsApprox = Math.max(tenureDays / 30, 1 / 30);
  const monthlyInterestRate = flatInterestRate / monthsApprox;
  const annualizedInterestRate = flatInterestRate * (365 / tenureDays);

  const principalRatio = totalRepayable > 0 ? principal / totalRepayable : 1;
  const interestRatio = totalRepayable > 0 ? interest / totalRepayable : 0;

  const originalEndDate = addDays(loan.startDate, tenureDays - 1);

  // Group payments by date
  const paymentsByDate = new Map<string, PaymentEntry[]>();
  let totalPaidRaw = 0;
  let totalWaivedRaw = 0;
  let lastPaymentDate: string | null = null;

  for (const entry of loan.payments) {
    const existing = paymentsByDate.get(entry.date);
    if (existing) {
      existing.push(entry);
    } else {
      paymentsByDate.set(entry.date, [entry]);
    }
    if (entry.status === 'paid' && entry.amount > 0) {
      totalPaidRaw += entry.amount;
      if (!lastPaymentDate || entry.date > lastPaymentDate) {
        lastPaymentDate = entry.date;
      }
    } else if (entry.status === 'waived' && entry.amount > 0) {
      totalWaivedRaw += entry.amount;
      if (!lastPaymentDate || entry.date > lastPaymentDate) {
        lastPaymentDate = entry.date;
      }
    }
  }

  const totalReceived = round2(totalPaidRaw);
  const cappedReceived = Math.min(totalReceived, totalRepayable);
  const principalReceived = Math.min(principal, round2(cappedReceived * principalRatio));
  const interestReceived = round2(Math.max(0, cappedReceived - principalReceived));

  const remainingBeforeWaive = round2(Math.max(0, totalRepayable - totalReceived));
  const totalWaived = round2(Math.min(totalWaivedRaw, remainingBeforeWaive));
  const principalWaived = Math.min(
    round2(Math.max(0, principal - principalReceived)),
    round2(totalWaived * principalRatio),
  );
  const interestWaived = round2(Math.max(0, totalWaived - principalWaived));

  const totalRemaining = round2(Math.max(0, remainingBeforeWaive - totalWaived));
  const principalRemaining = round2(Math.max(0, principal - principalReceived - principalWaived));
  const interestRemaining = round2(Math.max(0, interest - interestReceived - interestWaived));

  const installmentsPaid = totalReceived / dailyInstallment;
  const installmentsLeft = totalRemaining / dailyInstallment;
  const progressPercent =
    totalRepayable > 0 ? Math.min(100, ((totalReceived + totalWaived) / totalRepayable) * 100) : 0;
  const isCompletedByPayment = totalRemaining <= 0.01;

  // Today's direct payment status (used for effectiveEndDate calculation)
  const todayEntries = paymentsByDate.get(todayISO) ?? [];
  const todayPaidAmount = round2(
    todayEntries.reduce((sum, e) => sum + (e.status === 'paid' ? e.amount : 0), 0),
  );
  let todayStatus: DayRowStatus = 'pending';
  if (todayPaidAmount >= dailyInstallment - 0.01) {
    todayStatus = todayPaidAmount > dailyInstallment + 0.01 ? 'overpaid' : 'paid';
  } else if (todayPaidAmount > 0) {
    todayStatus = 'partial';
  } else if (isCompletedByPayment) {
    todayStatus = 'paid';
  }

  // Compute effective end date accurately:
  // If fully paid, the loan ended on the last payment date (or originalEndDate if no payments).
  // Otherwise, remaining installments start from today (if today is unpaid/partial and >= startDate)
  // or tomorrow (if today is already covered).
  let effectiveEndDate = originalEndDate;
  if (isCompletedByPayment) {
    effectiveEndDate = lastPaymentDate ?? originalEndDate;
  } else {
    const startCursor =
      todayISO < loan.startDate
        ? loan.startDate
        : todayStatus === 'paid' || todayStatus === 'overpaid'
          ? addDays(todayISO, 1)
          : todayISO;
    const remainingForCursor =
      todayStatus === 'partial'
        ? Math.max(0, totalRemaining)
        : totalRemaining;
    const daysNeeded = Math.max(1, Math.ceil((remainingForCursor - 0.01) / dailyInstallment));
    // If today has a partial payment, today counts as the first day covering its remaining portion
    if (todayStatus === 'partial') {
      const todayShortfall = Math.max(0, dailyInstallment - todayPaidAmount);
      const afterTodayRemaining = Math.max(0, totalRemaining - todayShortfall);
      const daysAfterToday = Math.ceil((afterTodayRemaining - 0.01) / dailyInstallment);
      effectiveEndDate = addDays(todayISO, daysAfterToday);
    } else {
      effectiveEndDate = addDays(startCursor, daysNeeded - 1);
    }
    if (effectiveEndDate < originalEndDate && totalRemaining > 0 && todayISO <= originalEndDate) {
      // Advance payments can legitimately pull effectiveEndDate earlier than originalEndDate.
    }
  }

  const tenureShiftDays = diffDays(effectiveEndDate, originalEndDate);

  // Build day-by-day ledger from loan.startDate (or an earlier actual payment date if present)
  // through max(today, lastPaymentDate). No synthetic "Before start" rows are added.
  // Legacy Firestore entries with status === 'excused' are intentionally ignored as payments
  // so those days count as normal unpaid/missed days unless caught up.
  let minLedgerDate = loan.startDate;
  for (const dateKey of paymentsByDate.keys()) {
    if (dateKey < minLedgerDate) minLedgerDate = dateKey;
  }

  let maxLedgerDate = todayISO;
  if (lastPaymentDate && lastPaymentDate > maxLedgerDate) {
    maxLedgerDate = lastPaymentDate;
  }

  // Pass 1: Build chronological day records and allocate direct cash to each day's own due first.
  // Any surplus on a due day is allocated oldest-first (FIFO) to prior unpaid/partial due days.
  // Remaining surplus after catching up all prior missed days stays on that day as extraAmount (advance).
  interface WorkingDay {
    date: string;
    entries: PaymentEntry[];
    directPaidAmount: number;
    paidAmount: number;
    hasWaived: boolean;
    isBeforeStart: boolean;
    isPast: boolean;
    isToday: boolean;
    isFuture: boolean;
    daysAgo: number;
    isYesterday: boolean;
    dayIndex: number;
    shortfall: number;
    isLate: boolean;
    isCatchup: boolean;
    settledBy: Array<{ date: string; amount: number; source: PaymentSource }>;
    coveredDays: Array<{ date: string; amount: number }>;
    extraAmount: number;
  }

  const derivePrimarySource = (entries: PaymentEntry[]): PaymentSource => {
    const paidEntries = entries.filter((e) => e.status === 'paid' && e.amount > 0);
    if (paidEntries.some((e) => e.source === 'sms')) return 'sms';
    if (paidEntries.some((e) => e.source === 'manual')) return 'manual';
    return paidEntries[0]?.source ?? 'manual';
  };

  const workingDays: WorkingDay[] = [];
  let cursor = minLedgerDate;
  let safetyCount = 1;
  // Safety cap: 3650 days (10 years)
  while (cursor <= maxLedgerDate && safetyCount <= 3650) {
    const entries = (paymentsByDate.get(cursor) ?? []).slice().sort((a, b) =>
      b.createdAt.localeCompare(a.createdAt),
    );
    const directPaidAmount = round2(
      entries.reduce((sum, e) => sum + (e.status === 'paid' ? e.amount : 0), 0),
    );
    const hasWaived = entries.some((e) => e.status === 'waived');
    const isToday = cursor === todayISO;
    const daysAgo = diffDays(todayISO, cursor);
    const isYesterday = daysAgo === 1;
    const isBeforeStart = cursor < loan.startDate;
    const isPast = cursor < todayISO;
    const isFuture = cursor > todayISO;

    const ownDue = isBeforeStart ? 0 : dailyInstallment;
    const ownAllocated = isBeforeStart ? directPaidAmount : round2(Math.min(directPaidAmount, ownDue));
    let surplus = isBeforeStart ? 0 : round2(Math.max(0, directPaidAmount - ownDue));
    const isWaivedOnly = hasWaived && directPaidAmount <= 0;

    const day: WorkingDay = {
      date: cursor,
      entries,
      directPaidAmount,
      paidAmount: ownAllocated,
      hasWaived,
      isBeforeStart,
      isPast,
      isToday,
      isFuture,
      daysAgo,
      isYesterday,
      dayIndex: isBeforeStart ? 0 : diffDays(cursor, loan.startDate) + 1,
      shortfall:
        isBeforeStart || isWaivedOnly
          ? 0
          : round2(Math.max(0, ownDue - ownAllocated)),
      isLate: false,
      isCatchup: false,
      settledBy: [],
      coveredDays: [],
      extraAmount: 0,
    };

    // Allocate surplus oldest-first (FIFO) to prior unpaid/partial due days
    if (!isBeforeStart && surplus > 0.01) {
      const source = derivePrimarySource(entries);
      for (const prior of workingDays) {
        if (prior.isBeforeStart || prior.shortfall <= 0.01) continue;
        // Skip days that are already waived or auto-settled after final payment
        if (prior.hasWaived && prior.paidAmount <= 0) continue;
        const take = round2(Math.min(surplus, prior.shortfall));
        if (take <= 0.01) continue;

        prior.paidAmount = round2(prior.paidAmount + take);
        prior.shortfall = round2(Math.max(0, dailyInstallment - prior.paidAmount));
        prior.isLate = true;
        prior.settledBy.push({ date: cursor, amount: take, source });

        day.coveredDays.push({ date: prior.date, amount: take });
        day.isCatchup = true;

        surplus = round2(surplus - take);
        if (surplus <= 0.01) break;
      }

      if (surplus > 0.01) {
        day.extraAmount = surplus;
        day.paidAmount = round2(day.paidAmount + surplus);
      }
    }

    workingDays.push(day);
    cursor = addDays(cursor, 1);
    safetyCount += 1;
  }

  // Pass 2: Derive final day statuses and grace counts after catch-up allocation.
  // Caught-up missed days are now paid (Late), so they no longer consume grace days.
  const ledger: DayLedgerEntry[] = [];
  let missedDaysCount = 0;
  let missedThisMonth = 0;
  let fullPaidDaysCount = 0;

  for (const day of workingDays) {
    let status: DayRowStatus;
    if (day.isBeforeStart) {
      status = 'prestart';
    } else if (day.extraAmount > 0.01) {
      status = 'overpaid';
      fullPaidDaysCount += 1;
    } else if (day.paidAmount >= dailyInstallment - 0.01) {
      status = 'paid';
      fullPaidDaysCount += 1;
    } else if (day.hasWaived && day.directPaidAmount <= 0) {
      status = 'waived';
    } else if (day.paidAmount > 0) {
      status = 'partial';
    } else if (day.isPast) {
      if (isCompletedByPayment && lastPaymentDate && day.date > lastPaymentDate) {
        status = 'paid';
      } else {
        status = 'missed';
        missedDaysCount += 1;
        if (isSameMonth(day.date, todayISO)) {
          missedThisMonth += 1;
        }
      }
    } else if (day.isToday) {
      status = isCompletedByPayment ? 'paid' : 'pending';
    } else {
      status = day.isFuture ? 'pending' : 'paid';
    }

    const shortfall =
      status === 'missed'
        ? dailyInstallment
        : status === 'partial'
          ? round2(Math.max(0, dailyInstallment - day.paidAmount))
          : status === 'pending'
            ? dailyInstallment
            : 0;

    const split = splitPrincipalInterest(day.paidAmount, principalRatio);

    if (!(day.isFuture && day.entries.length === 0)) {
      ledger.push({
        date: day.date,
        status,
        expectedAmount: day.isBeforeStart ? 0 : dailyInstallment,
        paidAmount: day.paidAmount,
        directPaidAmount: day.directPaidAmount,
        shortfall,
        principalComponent: split.principal,
        interestComponent: split.interest,
        entries: day.entries,
        isToday: day.isToday,
        isYesterday: day.isYesterday,
        daysAgo: day.daysAgo,
        dayIndex: day.dayIndex,
        ...(day.isLate ? { isLate: true, settledBy: day.settledBy } : {}),
        ...(day.isCatchup ? { isCatchup: true, coveredDays: day.coveredDays } : {}),
        ...(day.extraAmount > 0.01 ? { extraAmount: day.extraAmount } : {}),
      });
    }

    if (day.isToday) {
      todayStatus = status;
    }
  }

  // Latest on top!
  ledger.reverse();

  const totalMonths = Math.max(1, Math.ceil(tenureDays / 30));
  const totalGraceAllowed = totalMonths * loan.allowedMissedPerMonth + loan.graceBonusDays;
  const graceRemainingTotal = totalGraceAllowed - missedDaysCount;
  const graceExceededThisMonth = missedThisMonth > loan.allowedMissedPerMonth;
  const graceExceeded = missedDaysCount > totalGraceAllowed || graceExceededThisMonth;

  return {
    interest,
    flatInterestRate,
    monthlyInterestRate,
    annualizedInterestRate,
    principalRatio,
    interestRatio,
    originalEndDate,
    effectiveEndDate,
    tenureShiftDays,
    totalReceived,
    principalReceived,
    interestReceived,
    totalWaived,
    principalWaived,
    interestWaived,
    totalRemaining,
    principalRemaining,
    interestRemaining,
    installmentsPaid,
    installmentsLeft,
    fullPaidDaysCount,
    progressPercent,
    missedDaysCount,
    missedThisMonth,
    totalGraceAllowed,
    graceRemainingTotal,
    graceExceeded,
    graceExceededThisMonth,
    todayPaidAmount,
    todayStatus,
    isCompletedByPayment,
    lastPaymentDate,
    ledger,
  };
}

export function computePortfolioSummary(
  items: LoanWithMetrics[],
  todayISO: string = getTodayISO(),
): PortfolioSummary {
  let activeLoans = 0;
  let completedLoans = 0;
  let totalPrincipalLent = 0;
  let totalInterestExpected = 0;
  let totalRepayable = 0;
  let totalReceived = 0;
  let principalReceived = 0;
  let interestReceived = 0;
  let totalWaived = 0;
  let principalWaived = 0;
  let interestWaived = 0;
  let totalRemaining = 0;
  let principalRemaining = 0;
  let interestRemaining = 0;
  let todayExpected = 0;
  let todayCollected = 0;
  let todayPaidCount = 0;
  let todayActiveDueCount = 0;
  let graceExceededCount = 0;
  let totalMissedCount = 0;

  for (const { loan, metrics } of items) {
    if (loan.status === 'archived') continue;
    totalPrincipalLent += loan.principal;
    totalInterestExpected += metrics.interest;
    totalRepayable += loan.totalRepayable;
    totalReceived += metrics.totalReceived;
    principalReceived += metrics.principalReceived;
    interestReceived += metrics.interestReceived;
    totalWaived += metrics.totalWaived;
    principalWaived += metrics.principalWaived;
    interestWaived += metrics.interestWaived;
    totalRemaining += metrics.totalRemaining;
    principalRemaining += metrics.principalRemaining;
    interestRemaining += metrics.interestRemaining;
    totalMissedCount += metrics.missedDaysCount;

    const effectivelyDone = loan.status === 'completed' || metrics.isCompletedByPayment;
    if (effectivelyDone) {
      completedLoans += 1;
    } else {
      activeLoans += 1;
      if (metrics.graceExceeded) {
        graceExceededCount += 1;
      }
      if (loan.startDate <= todayISO) {
        todayActiveDueCount += 1;
        todayExpected += loan.dailyInstallment;
        todayCollected += Math.min(metrics.todayPaidAmount, loan.dailyInstallment);
        if (metrics.todayStatus === 'paid' || metrics.todayStatus === 'overpaid') {
          todayPaidCount += 1;
        }
      }
    }
  }

  return {
    totalLoans: activeLoans + completedLoans,
    activeLoans,
    completedLoans,
    totalPrincipalLent: round2(totalPrincipalLent),
    totalInterestExpected: round2(totalInterestExpected),
    totalRepayable: round2(totalRepayable),
    totalReceived: round2(totalReceived),
    principalReceived: round2(principalReceived),
    interestReceived: round2(interestReceived),
    totalWaived: round2(totalWaived),
    principalWaived: round2(principalWaived),
    interestWaived: round2(interestWaived),
    totalRemaining: round2(totalRemaining),
    principalRemaining: round2(principalRemaining),
    interestRemaining: round2(interestRemaining),
    todayExpected: round2(todayExpected),
    todayCollected: round2(todayCollected),
    todayPaidCount,
    todayActiveDueCount,
    graceExceededCount,
    totalMissedCount,
  };
}

export function generateId(prefix = 'id'): string {
  const rand = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${rand}`;
}

export function sanitizeLoanForFirestore(loan: Loan): Loan {
  return {
    id: loan.id,
    borrowerName: loan.borrowerName.trim().slice(0, 120),
    businessName: loan.businessName.trim().slice(0, 120),
    phone: loan.phone.trim().slice(0, 32),
    notes: loan.notes.trim().slice(0, 1000),
    principal: round2(loan.principal),
    totalRepayable: round2(Math.max(loan.principal, loan.totalRepayable)),
    dailyInstallment: round2(Math.min(Math.max(1, loan.dailyInstallment), Math.max(loan.principal, loan.totalRepayable))),
    tenureDays: Math.max(1, Math.min(3650, Math.round(loan.tenureDays))),
    disbursedDate: loan.disbursedDate || '',
    startDate: loan.startDate,
    allowedMissedPerMonth: Math.max(0, Math.min(31, Math.round(loan.allowedMissedPerMonth))),
    graceBonusDays: Math.max(0, Math.min(365, Math.round(loan.graceBonusDays))),
    matchKeywords: loan.matchKeywords
      .map((k) => k.trim().slice(0, 120))
      .filter(Boolean)
      .slice(0, 30),
    ...(loan.cutoffTime ? { cutoffTime: loan.cutoffTime } : {}),
    payments: loan.payments.slice(0, 2000).map((p) => ({
      id: p.id,
      date: p.date,
      amount: round2(Math.max(0, p.amount)),
      status: p.status,
      source: p.source,
      ref: (p.ref || '').slice(0, 100),
      note: (p.note || '').slice(0, 300),
      rawMessage: (p.rawMessage || '').slice(0, 600),
      createdAt: p.createdAt,
      ...(p.convertedTag === 'C' || p.convertedTag === 'L'
        ? {
            convertedTag: p.convertedTag,
            ...(p.convertedInfo ? { convertedInfo: p.convertedInfo.slice(0, 240) } : {}),
          }
        : {}),
    })),
    status: loan.status,
    createdAt: loan.createdAt,
    updatedAt: loan.updatedAt,
  };
}

import {
  CapitalPoolData,
  CapitalSource,
  LoanWithMetrics,
} from '../types';
import { addDays, diffDays, getTodayISO, isValidISODate } from './date';
import { round2, splitPrincipalInterest } from './loanMath';

const PLAN_AMOUNTS = [50000, 40000, 30000, 20000, 15000, 10000] as const;

/**
 * Add calendar months to a YYYY-MM-DD date string, clamping day-of-month
 * to the last valid day of the target month.
 * e.g. 2026-12-29 + 1m -> 2027-01-29, + 2m -> 2027-02-28, + 3m -> 2027-03-29.
 */
export function addMonthsClamped(iso: string, monthsToAdd: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso.trim());
  if (!match) return iso;
  const startYear = Number(match[1]);
  const startMonth = Number(match[2]) - 1; // 0-indexed
  const startDay = Number(match[3]);

  const totalMonths = startYear * 12 + startMonth + monthsToAdd;
  const targetYear = Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(startDay, daysInTargetMonth);

  return `${targetYear}-${String(targetMonth + 1).padStart(2, '0')}-${String(clampedDay).padStart(2, '0')}`;
}

export function getMonthLabel(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return monthKey;
  const d = new Date(Number(match[1]), Number(match[2]) - 1, 1, 12, 0, 0);
  return new Intl.DateTimeFormat('en-IN', { month: 'short', year: 'numeric' }).format(d);
}

export function getSourceRepaidAmount(source: CapitalSource): number {
  return round2(source.repayments.reduce((sum, r) => sum + Math.max(0, r.amount), 0));
}

export function getSourceRemainingAt(
  source: CapitalSource,
  dateISO: string,
  strictBefore = true,
): number {
  const repaid = source.repayments.reduce((sum, r) => {
    if (r.amount <= 0) return sum;
    if (strictBefore ? r.date < dateISO : r.date <= dateISO) {
      return sum + r.amount;
    }
    return sum;
  }, 0);
  return round2(Math.max(0, source.amount - repaid));
}

export interface ScheduledInterestItem {
  sourceId: string;
  sourceName: string;
  /** YYYY-MM-DD payment date (month where expense is recorded) */
  date: string;
  month: string;
  amount: number;
  rate: number;
  principalBase: number;
}

/**
 * Generates monthly interest payment items for all capital sources with monthlyRate > 0.
 * Interest raised on day D of month M is recorded as an expense on day D (clamped) of M+1, M+2, ...
 * Stops when principal is fully repaid, past source.dueDate (if set), or past throughISO.
 */
export function generateCapitalInterestSchedule(
  sources: CapitalSource[],
  throughISO: string,
): ScheduledInterestItem[] {
  const items: ScheduledInterestItem[] = [];

  for (const source of sources) {
    if (!isValidISODate(source.dateRaised)) continue;
    if (source.amount <= 0 || source.monthlyRate <= 0) continue;

    const maxDate =
      source.dueDate && isValidISODate(source.dueDate) && source.dueDate < throughISO
        ? source.dueDate
        : throughISO;

    for (let cycle = 1; cycle <= 240; cycle += 1) {
      const payDate = addMonthsClamped(source.dateRaised, cycle);
      if (payDate > maxDate) break;

      // Principal held during the month ending on payDate
      const principalBase = getSourceRemainingAt(source, payDate, true);
      if (principalBase <= 0.01) break;

      const interestAmount = round2(principalBase * (source.monthlyRate / 100));
      if (interestAmount > 0) {
        items.push({
          sourceId: source.id,
          sourceName: source.name,
          date: payDate,
          month: payDate.slice(0, 7),
          amount: interestAmount,
          rate: source.monthlyRate,
          principalBase,
        });
      }
    }
  }

  return items.sort((a, b) => a.date.localeCompare(b.date));
}

export interface MonthlyPnLRow {
  month: string;
  label: string;
  lentTotal: number;
  collectedTotal: number;
  grossProfit: number;
  waivedLoss: number;
  capitalInterestExpense: number;
  otherExpense: number;
  totalExpenses: number;
  netEarnings: number;
  interestItems: ScheduledInterestItem[];
}

export type PeriodKind = 'past' | 'current' | 'future';

export interface ExpectedMonthlyPnLRow {
  month: string;
  label: string;
  periodKind: PeriodKind;
  collectedTotal: number;
  scheduledTotal: number;
  grossCollections: number;
  collectedInterest: number;
  scheduledInterest: number;
  grossProfit: number;
  waivedLoss: number;
  capitalInterestExpense: number;
  otherExpense: number;
  totalExpenses: number;
  netEarnings: number;
  interestItems: ScheduledInterestItem[];
  manualExpenseItems: CapitalPoolData['expenses'];
}

export interface ForecastDayItem {
  date: string;
  periodKind: PeriodKind;
  /** Loan collections (actual paid if past/today, scheduled remaining if future) */
  expectedCollection: number;
  expectedPrincipal: number;
  expectedInterest: number;
  /** Capital raised on this date (+) */
  capitalRaisedIn: number;
  /** Loans disbursed + capital repaid + manual expenses (-) */
  capitalOutflow: number;
  /** Short human-readable labels for non-collection cash events on this day */
  eventNotes: string[];
  loanCount: number;
  loanBreakdown: Array<{ loanId: string; borrowerName: string; amount: number }>;
  capitalInterestOut: number;
  interestBreakdown: ScheduledInterestItem[];
  maturingSources: Array<{ sourceId: string; name: string; remaining: number }>;
  netChange: number;
  projectedPool: number;
}

export interface ForecastWeekGroup {
  key: string;
  label: string;
  startDate: string;
  endDate: string;
  expectedCollection: number;
  expectedPrincipal: number;
  expectedInterest: number;
  capitalRaisedIn: number;
  capitalOutflow: number;
  capitalInterestOut: number;
  netChange: number;
  endingPool: number;
  hasMaturity: boolean;
  days: ForecastDayItem[];
}

export interface ForecastMonthGroup {
  month: string;
  label: string;
  periodKind: PeriodKind;
  expectedCollection: number;
  expectedPrincipal: number;
  expectedInterest: number;
  capitalRaisedIn: number;
  capitalOutflow: number;
  capitalInterestOut: number;
  netChange: number;
  endingPool: number;
  hasMaturity: boolean;
  weeks: ForecastWeekGroup[];
}

export interface UpcomingReminder {
  kind: 'maturity' | 'interest';
  sourceId: string;
  sourceName: string;
  date: string;
  daysAway: number;
  amount: number;
  rate?: number;
}

export interface PlanCapacitySuggestion {
  amount: number;
  count: number;
}

export interface InterestSpreadSummary {
  /** Base capital used for yield calculation (activeRemaining borrowed capital, or totalRaised if all repaid) */
  baseCapital: number;
  baseCapitalLabel: 'active' | 'total' | 'none';
  /** Total lent ÷ base capital (>1x means collected installments were re-lent) */
  recyclingFactor: number;
  /** Weighted average monthly interest rate across all non-archived loans */
  grossLoanMonthlyRate: number;
  /** Monthly interest generated by all non-archived loans */
  monthlyGrossInterestEarned: number;
  /** Weighted average monthly cost rate of active borrowed capital */
  borrowingMonthlyRate: number;
  /** Active monthly capital interest cost ÷ total lent (%) */
  capitalCostOnLoansMonthly: number;
  /** Gross loan rate − capital interest drag on total loan book (monthly %) */
  effectiveLoanMonthlyRate: number;
  /** Gross monthly interest earned ÷ base capital (%) */
  baseCapitalGrossMonthlyRate: number;
  /** (Gross monthly interest earned − monthly capital interest cost) ÷ base capital (%) */
  baseCapitalEffectiveMonthlyRate: number;
  /** Total expected gross profit ÷ base capital (%) */
  baseCapitalGrossTotalPct: number;
  /** (Total expected gross profit − total scheduled capital interest) ÷ base capital (%) */
  baseCapitalEffectiveTotalPct: number;
}

export interface CapitalPoolAnalytics {
  totalRaised: number;
  totalRepaid: number;
  activeRaised: number;
  totalLent: number;
  totalCollected: number;
  totalPrincipalCollected: number;
  totalInterestCollected: number;
  totalWaived: number;
  totalPrincipalOutstanding: number;
  totalInterestOutstanding: number;
  totalRemainingOutstanding: number;
  totalInterestExpenseToDate: number;
  totalManualExpensesToDate: number;
  totalExpensesToDate: number;
  netProfitToDate: number;
  totalExpectedGrossCollections: number;
  totalExpectedGrossProfit: number;
  totalExpectedExpenses: number;
  totalExpectedNetEarnings: number;
  /** End date of the furthest active loan (or todayISO if none) */
  lastActiveLoanEndDate: string;
  /** End of lastActiveLoanEndDate's calendar month (YYYY-MM) */
  endMonth: string;
  availableCash: number;
  capitalUtilizationPct: number;
  avgLendingMonthlyRate: number;
  avgBorrowingMonthlyRate: number;
  monthlyInterestObligation: number;
  interestSpread: InterestSpreadSummary;
  planCapacities: PlanCapacitySuggestion[];
  upcomingMaturities: UpcomingReminder[];
  upcomingInterest: UpcomingReminder[];
  /** Sorted newest-first (actual historical) */
  monthlyPnL: MonthlyPnLRow[];
  /** Chronological: earliest historical month through last active loan's month */
  expectedMonthlyPnL: ExpectedMonthlyPnLRow[];
  /** Chronological: earliest historical month through last active loan's month */
  forecastMonths: ForecastMonthGroup[];
}

export function sanitizeCapitalPoolData(data: Partial<CapitalPoolData> | null | undefined): CapitalPoolData {
  const rawSources = Array.isArray(data?.sources) ? data!.sources : [];
  const rawExpenses = Array.isArray(data?.expenses) ? data!.expenses : [];

  const sources: CapitalSource[] = rawSources.slice(0, 200).map((s) => ({
    id: String(s.id || '').slice(0, 64),
    name: String(s.name || 'Capital').trim().slice(0, 80),
    amount: round2(Math.max(0, Number(s.amount) || 0)),
    dateRaised: isValidISODate(String(s.dateRaised || '')) ? String(s.dateRaised) : getTodayISO(),
    monthlyRate: round2(Math.max(0, Math.min(100, Number(s.monthlyRate) || 0))),
    dueDate: s.dueDate && isValidISODate(String(s.dueDate)) ? String(s.dueDate) : '',
    repayments: (Array.isArray(s.repayments) ? s.repayments : [])
      .slice(0, 100)
      .map((r) => ({
        id: String(r.id || '').slice(0, 64),
        date: isValidISODate(String(r.date || '')) ? String(r.date) : getTodayISO(),
        amount: round2(Math.max(0, Number(r.amount) || 0)),
        note: String(r.note || '').trim().slice(0, 200),
      }))
      .filter((r) => r.amount > 0),
    notes: String(s.notes || '').trim().slice(0, 300),
    createdAt: String(s.createdAt || new Date().toISOString()).slice(0, 40),
  }));

  const expenses = rawExpenses
    .slice(0, 1000)
    .map((e) => ({
      id: String(e.id || '').slice(0, 64),
      date: isValidISODate(String(e.date || '')) ? String(e.date) : getTodayISO(),
      amount: round2(Math.max(0, Number(e.amount) || 0)),
      category:
        e.category === 'interest' || e.category === 'ops' || e.category === 'other'
          ? e.category
          : 'other',
      sourceId: String(e.sourceId || '').slice(0, 64),
      note: String(e.note || '').trim().slice(0, 200),
      createdAt: String(e.createdAt || new Date().toISOString()).slice(0, 40),
    }))
    .filter((e) => e.amount > 0);

  return {
    sources,
    expenses,
    updatedAt: String(data?.updatedAt || new Date().toISOString()).slice(0, 40),
  };
}

function formatShortDayMonth(iso: string): string {
  const d = new Date(
    Number(iso.slice(0, 4)),
    Number(iso.slice(5, 7)) - 1,
    Number(iso.slice(8, 10)),
    12,
    0,
    0,
  );
  return new Intl.DateTimeFormat('en-IN', { day: '2-digit', month: 'short' }).format(d);
}

/** Returns the end date of the furthest active loan (clamped to +24 months), or todayISO if none. */
export function getCashFlowEndDate(items: LoanWithMetrics[], todayISO: string): string {
  let end = todayISO;
  for (const { loan, metrics } of items) {
    if (loan.status === 'active' && !metrics.isCompletedByPayment) {
      if (metrics.effectiveEndDate > end) end = metrics.effectiveEndDate;
    }
  }
  const hardMax = addMonthsClamped(todayISO, 24);
  return end > hardMax ? hardMax : end;
}

export function computeCapitalPoolAnalytics(
  items: LoanWithMetrics[],
  capital: CapitalPoolData,
  todayISO: string = getTodayISO(),
): CapitalPoolAnalytics {
  const liveLoans = items.filter(({ loan }) => loan.status !== 'archived');
  const activeLoans = liveLoans.filter(
    ({ loan, metrics }) => loan.status === 'active' && !metrics.isCompletedByPayment,
  );

  // Capital raised & repayments
  let totalRaised = 0;
  let totalRepaid = 0;
  let activeRaised = 0;
  let weightedRateNum = 0;
  let monthlyInterestObligation = 0;

  for (const s of capital.sources) {
    totalRaised += s.amount;
    const repaid = getSourceRepaidAmount(s);
    totalRepaid += repaid;
    const rem = Math.max(0, s.amount - repaid);
    activeRaised += rem;
    weightedRateNum += rem * s.monthlyRate;
    monthlyInterestObligation += rem * (s.monthlyRate / 100);
  }
  totalRaised = round2(totalRaised);
  totalRepaid = round2(totalRepaid);
  activeRaised = round2(activeRaised);
  monthlyInterestObligation = round2(monthlyInterestObligation);
  const avgBorrowingMonthlyRate = activeRaised > 0 ? weightedRateNum / activeRaised : 0;

  // Loan totals (all non-archived loans)
  let totalLent = 0;
  let totalCollected = 0;
  let totalPrincipalCollected = 0;
  let totalInterestCollected = 0;
  let totalWaived = 0;
  let totalPrincipalOutstanding = 0;
  let totalInterestOutstanding = 0;
  let totalRemainingOutstanding = 0;

  for (const { loan, metrics } of liveLoans) {
    totalLent += loan.principal;
    totalCollected += metrics.totalReceived;
    totalPrincipalCollected += metrics.principalReceived;
    totalInterestCollected += metrics.interestReceived;
    totalWaived += metrics.totalWaived;
    totalPrincipalOutstanding += metrics.principalRemaining;
    totalInterestOutstanding += metrics.interestRemaining;
    totalRemainingOutstanding += metrics.totalRemaining;
  }

  let activeLentTotal = 0;
  let activeLendingRateNum = 0;
  for (const { loan, metrics } of activeLoans) {
    activeLentTotal += loan.principal;
    activeLendingRateNum += loan.principal * metrics.monthlyInterestRate;
  }
  const avgLendingMonthlyRate = activeLentTotal > 0 ? activeLendingRateNum / activeLentTotal : 0;

  const lastActiveLoanEndDate = getCashFlowEndDate(items, todayISO);

  const endMonth = lastActiveLoanEndDate.slice(0, 7);
  const maxForecastDate = `${endMonth}-${String(
    new Date(
      Number(endMonth.slice(0, 4)),
      Number(endMonth.slice(5, 7)),
      0,
    ).getDate(),
  ).padStart(2, '0')}`;

  // Interest schedule from earliest raised date through maxForecastDate
  const interestSchedule = generateCapitalInterestSchedule(capital.sources, maxForecastDate);

  let totalInterestExpenseToDate = 0;
  const interestByDate = new Map<string, ScheduledInterestItem[]>();
  const interestByMonth = new Map<string, ScheduledInterestItem[]>();

  for (const it of interestSchedule) {
    if (it.date <= todayISO) {
      totalInterestExpenseToDate += it.amount;
    }
    const listD = interestByDate.get(it.date);
    if (listD) listD.push(it);
    else interestByDate.set(it.date, [it]);

    const listM = interestByMonth.get(it.month);
    if (listM) listM.push(it);
    else interestByMonth.set(it.month, [it]);
  }
  totalInterestExpenseToDate = round2(totalInterestExpenseToDate);

  let totalManualExpensesToDate = 0;
  for (const exp of capital.expenses) {
    if (exp.date <= todayISO) {
      totalManualExpensesToDate += exp.amount;
    }
  }
  totalManualExpensesToDate = round2(totalManualExpensesToDate);

  const totalExpensesToDate = round2(totalInterestExpenseToDate + totalManualExpensesToDate);
  const netProfitToDate = round2(totalInterestCollected - totalWaived - totalExpensesToDate);

  // Pool cash available right now = Active Raised Capital + All Collected - All Lent - Expenses Paid/Due to date
  const availableCash = round2(
    activeRaised + totalCollected - totalLent - totalExpensesToDate,
  );

  const capitalUtilizationPct =
    activeRaised > 0 ? Math.min(999, round2((totalPrincipalOutstanding / activeRaised) * 100)) : 0;

  // Ready-to-lend plan capacities
  const planCapacities: PlanCapacitySuggestion[] =
    availableCash > 0
      ? PLAN_AMOUNTS.map((amt) => ({
          amount: amt,
          count: Math.floor((availableCash + 0.01) / amt),
        })).filter((p) => p.count > 0)
      : [];

  // Upcoming reminders: maturities & next interest payment per source
  const upcomingMaturities: UpcomingReminder[] = [];
  const upcomingInterest: UpcomingReminder[] = [];
  const nextInterestBySource = new Map<string, ScheduledInterestItem>();

  for (const it of interestSchedule) {
    if (it.date >= todayISO && !nextInterestBySource.has(it.sourceId)) {
      nextInterestBySource.set(it.sourceId, it);
    }
  }

  for (const s of capital.sources) {
    const rem = getSourceRemainingAt(s, todayISO, false);
    if (rem <= 0.01) continue;

    if (s.dueDate && isValidISODate(s.dueDate)) {
      upcomingMaturities.push({
        kind: 'maturity',
        sourceId: s.id,
        sourceName: s.name,
        date: s.dueDate,
        daysAway: diffDays(s.dueDate, todayISO),
        amount: rem,
      });
    }

    const nextInt = nextInterestBySource.get(s.id);
    if (nextInt) {
      upcomingInterest.push({
        kind: 'interest',
        sourceId: s.id,
        sourceName: s.name,
        date: nextInt.date,
        daysAway: diffDays(nextInt.date, todayISO),
        amount: nextInt.amount,
        rate: nextInt.rate,
      });
    }
  }

  upcomingMaturities.sort((a, b) => a.date.localeCompare(b.date));
  upcomingInterest.sort((a, b) => a.date.localeCompare(b.date));

  // Month-wise historical P&L (All non-archived loans: active + completed)
  const monthKeys = new Set<string>();
  const lentByMonth = new Map<string, number>();
  const collectedByMonth = new Map<string, number>();
  const grossByMonth = new Map<string, number>();
  const waivedByMonth = new Map<string, number>();
  const otherExpByMonth = new Map<string, number>();
  const currentMonthKey = todayISO.slice(0, 7);

  for (const { loan, metrics } of liveLoans) {
    const disburseDate = loan.disbursedDate || loan.startDate;
    if (disburseDate && disburseDate <= todayISO) {
      const m = disburseDate.slice(0, 7);
      monthKeys.add(m);
      lentByMonth.set(m, round2((lentByMonth.get(m) ?? 0) + loan.principal));
    }
    for (const p of loan.payments) {
      if (p.date > todayISO) continue;
      const m = p.date.slice(0, 7);
      monthKeys.add(m);
      if (p.status === 'paid' && p.amount > 0) {
        collectedByMonth.set(m, round2((collectedByMonth.get(m) ?? 0) + p.amount));
        const split = splitPrincipalInterest(p.amount, metrics.principalRatio);
        grossByMonth.set(m, round2((grossByMonth.get(m) ?? 0) + split.interest));
      } else if (p.status === 'waived' && p.amount > 0) {
        waivedByMonth.set(m, round2((waivedByMonth.get(m) ?? 0) + p.amount));
      }
    }
  }

  for (const it of interestSchedule) {
    if (it.date <= todayISO) {
      monthKeys.add(it.month);
    }
  }
  for (const exp of capital.expenses) {
    if (exp.date <= todayISO) {
      const m = exp.date.slice(0, 7);
      monthKeys.add(m);
      otherExpByMonth.set(m, round2((otherExpByMonth.get(m) ?? 0) + exp.amount));
    }
  }
  monthKeys.add(currentMonthKey);

  const monthlyPnL: MonthlyPnLRow[] = Array.from(monthKeys)
    .sort((a, b) => b.localeCompare(a))
    .map((month) => {
      const interestItems = (interestByMonth.get(month) ?? []).filter(
        (it) => it.date <= todayISO,
      );
      const capitalInterestExpense = round2(
        interestItems.reduce((sum, it) => sum + it.amount, 0),
      );
      const otherExpense = round2(otherExpByMonth.get(month) ?? 0);
      const totalExpenses = round2(capitalInterestExpense + otherExpense);
      const grossProfit = round2(grossByMonth.get(month) ?? 0);
      const waivedLoss = round2(waivedByMonth.get(month) ?? 0);
      return {
        month,
        label: getMonthLabel(month),
        lentTotal: round2(lentByMonth.get(month) ?? 0),
        collectedTotal: round2(collectedByMonth.get(month) ?? 0),
        grossProfit,
        waivedLoss,
        capitalInterestExpense,
        otherExpense,
        totalExpenses,
        netEarnings: round2(grossProfit - waivedLoss - totalExpenses),
        interestItems,
      };
    });

  // Build continuous day-by-day Capital Pool timeline:
  // Historical actuals (<= todayISO) + projected future installments/interest (> todayISO)
  // through the end of the last active loan's calendar month.
  const dayCollections = new Map<
    string,
    {
      total: number;
      principal: number;
      interest: number;
      breakdown: Array<{ loanId: string; borrowerName: string; amount: number }>;
    }
  >();
  const dayRaised = new Map<string, { total: number; notes: string[] }>();
  const dayOutflow = new Map<string, { total: number; notes: string[] }>();
  const scheduledInterestByMonth = new Map<string, number>();
  const scheduledTotalByMonth = new Map<string, number>();

  const ensureDay = (d: string) => {
    let entry = dayCollections.get(d);
    if (!entry) {
      entry = { total: 0, principal: 0, interest: 0, breakdown: [] };
      dayCollections.set(d, entry);
    }
    return entry;
  };
  const addRaised = (d: string, amount: number, note: string) => {
    if (amount <= 0) return;
    let entry = dayRaised.get(d);
    if (!entry) {
      entry = { total: 0, notes: [] };
      dayRaised.set(d, entry);
    }
    entry.total = round2(entry.total + amount);
    entry.notes.push(note);
  };
  const addOutflow = (d: string, amount: number, note: string) => {
    if (amount <= 0) return;
    let entry = dayOutflow.get(d);
    if (!entry) {
      entry = { total: 0, notes: [] };
      dayOutflow.set(d, entry);
    }
    entry.total = round2(entry.total + amount);
    entry.notes.push(note);
  };

  // Capital raised & repayments (through maxForecastDate)
  for (const s of capital.sources) {
    if (s.amount > 0 && s.dateRaised <= maxForecastDate) {
      addRaised(s.dateRaised, s.amount, `Raised: ${s.name}`);
    }
    for (const rep of s.repayments) {
      if (rep.amount > 0 && rep.date <= maxForecastDate) {
        addOutflow(rep.date, rep.amount, `Repaid: ${s.name}`);
      }
    }
  }

  // Historical manual expenses (and future-dated ones through maxForecastDate)
  for (const exp of capital.expenses) {
    if (exp.amount > 0 && exp.date <= maxForecastDate) {
      addOutflow(
        exp.date,
        exp.amount,
        exp.note ? `Exp (${exp.category}): ${exp.note}` : `Exp (${exp.category})`,
      );
    }
  }

  // Loan disbursements & actual paid collections (all non-archived loans, including loans starting tomorrow)
  for (const { loan, metrics } of liveLoans) {
    const effectiveDisburseDate =
      loan.disbursedDate || (loan.startDate > todayISO ? todayISO : loan.startDate);
    if (effectiveDisburseDate && effectiveDisburseDate <= maxForecastDate) {
      addOutflow(effectiveDisburseDate, loan.principal, `Lent: ${loan.borrowerName}`);
    }
    for (const p of loan.payments) {
      if (p.date > todayISO || p.status !== 'paid' || p.amount <= 0) continue;
      const split = splitPrincipalInterest(p.amount, metrics.principalRatio);
      const slot = ensureDay(p.date);
      slot.total = round2(slot.total + p.amount);
      slot.principal = round2(slot.principal + split.principal);
      slot.interest = round2(slot.interest + split.interest);
      slot.breakdown.push({ loanId: loan.id, borrowerName: loan.borrowerName, amount: p.amount });
    }
  }

  // Future scheduled remaining collections (active loans only)
  for (const { loan, metrics } of activeLoans) {
    let rem = metrics.totalRemaining;
    if (rem <= 0.01) continue;

    // Remaining unpaid portion due today if today >= startDate
    if (todayISO >= loan.startDate) {
      const todayUnpaid = Math.max(0, loan.dailyInstallment - metrics.todayPaidAmount);
      if (todayUnpaid > 0.01) {
        const take = round2(Math.min(rem, todayUnpaid));
        const split = splitPrincipalInterest(take, metrics.principalRatio);
        const slot = ensureDay(todayISO);
        slot.total = round2(slot.total + take);
        slot.principal = round2(slot.principal + split.principal);
        slot.interest = round2(slot.interest + split.interest);
        slot.breakdown.push({ loanId: loan.id, borrowerName: loan.borrowerName, amount: take });
        const tm = todayISO.slice(0, 7);
        scheduledInterestByMonth.set(
          tm,
          round2((scheduledInterestByMonth.get(tm) ?? 0) + split.interest),
        );
        scheduledTotalByMonth.set(
          tm,
          round2((scheduledTotalByMonth.get(tm) ?? 0) + take),
        );
        rem = round2(rem - take);
      }
    }

    let cursor = todayISO < loan.startDate ? loan.startDate : addDays(todayISO, 1);
    let safety = 0;
    while (rem > 0.01 && cursor <= maxForecastDate && safety < 1000) {
      const take = round2(Math.min(rem, loan.dailyInstallment));
      const split = splitPrincipalInterest(take, metrics.principalRatio);
      const slot = ensureDay(cursor);
      slot.total = round2(slot.total + take);
      slot.principal = round2(slot.principal + split.principal);
      slot.interest = round2(slot.interest + split.interest);
      slot.breakdown.push({ loanId: loan.id, borrowerName: loan.borrowerName, amount: take });
      const cm = cursor.slice(0, 7);
      scheduledInterestByMonth.set(
        cm,
        round2((scheduledInterestByMonth.get(cm) ?? 0) + split.interest),
      );
      scheduledTotalByMonth.set(
        cm,
        round2((scheduledTotalByMonth.get(cm) ?? 0) + take),
      );
      rem = round2(rem - take);
      cursor = addDays(cursor, 1);
      safety += 1;
    }
  }

  // Maturities map for future dates (> todayISO)
  const maturitiesByDate = new Map<string, Array<{ sourceId: string; name: string; remaining: number }>>();
  for (const s of capital.sources) {
    if (!s.dueDate || !isValidISODate(s.dueDate) || s.dueDate <= todayISO) continue;
    const rem = getSourceRemainingAt(s, s.dueDate, false);
    if (rem <= 0.01) continue;
    const list = maturitiesByDate.get(s.dueDate);
    const entry = { sourceId: s.id, name: s.name, remaining: rem };
    if (list) list.push(entry);
    else maturitiesByDate.set(s.dueDate, [entry]);
  }

  // Collect all event dates to determine timeline bounds
  const eventDates = new Set<string>([
    ...dayCollections.keys(),
    ...dayRaised.keys(),
    ...dayOutflow.keys(),
    ...Array.from(interestByDate.keys()).filter((d) => d <= maxForecastDate),
    ...Array.from(maturitiesByDate.keys()).filter((d) => d <= maxForecastDate),
  ]);
  const sortedEventDates = Array.from(eventDates).sort();

  const getPeriodKind = (m: string): PeriodKind =>
    m < currentMonthKey ? 'past' : m === currentMonthKey ? 'current' : 'future';

  // Walk chronologically across all active event dates starting from runningPool = 0
  const forecastDays: ForecastDayItem[] = [];
  let runningPool = 0;

  for (const d of sortedEventDates) {
    const col = dayCollections.get(d);
    const raised = dayRaised.get(d);
    const outflow = dayOutflow.get(d);
    const intItems = interestByDate.get(d) ?? [];
    const capitalInterestOut = round2(intItems.reduce((s, it) => s + it.amount, 0));
    const maturingSources = maturitiesByDate.get(d) ?? [];

    const expectedCollection = col ? col.total : 0;
    const capitalRaisedIn = raised ? raised.total : 0;
    const capitalOutflow = outflow ? outflow.total : 0;
    const eventNotes = [
      ...(raised?.notes ?? []),
      ...(outflow?.notes ?? []),
    ];

    const netChange = round2(
      capitalRaisedIn + expectedCollection - capitalInterestOut - capitalOutflow,
    );
    runningPool = round2(runningPool + netChange);

    forecastDays.push({
      date: d,
      periodKind: d < todayISO ? 'past' : d === todayISO ? 'current' : 'future',
      expectedCollection,
      expectedPrincipal: col ? col.principal : 0,
      expectedInterest: col ? col.interest : 0,
      capitalRaisedIn,
      capitalOutflow,
      eventNotes,
      loanCount: col ? col.breakdown.length : 0,
      loanBreakdown: col ? col.breakdown : [],
      capitalInterestOut,
      interestBreakdown: intItems,
      maturingSources,
      netChange,
      projectedPool: runningPool,
    });
  }

  // Group days into Month -> Week -> Day
  const monthGroupsMap = new Map<string, ForecastDayItem[]>();
  for (const day of forecastDays) {
    const m = day.date.slice(0, 7);
    const list = monthGroupsMap.get(m);
    if (list) list.push(day);
    else monthGroupsMap.set(m, [day]);
  }

  const forecastMonths: ForecastMonthGroup[] = Array.from(monthGroupsMap.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([month, days]) => {
      const weeksMap = new Map<string, ForecastDayItem[]>();
      for (const day of days) {
        const dayOfMonth = Number(day.date.slice(8, 10));
        const weekNum = Math.ceil(dayOfMonth / 7);
        const wkKey = `${month}-W${weekNum}`;
        const list = weeksMap.get(wkKey);
        if (list) list.push(day);
        else weeksMap.set(wkKey, [day]);
      }

      const weeks: ForecastWeekGroup[] = Array.from(weeksMap.entries()).map(([wkKey, wkDays]) => {
        const startDate = wkDays[0].date;
        const endDate = wkDays[wkDays.length - 1].date;
        const wkNum = wkKey.split('-W')[1];
        return {
          key: wkKey,
          label: `Week ${wkNum} (${formatShortDayMonth(startDate)}${
            startDate === endDate ? '' : ` – ${formatShortDayMonth(endDate)}`
          })`,
          startDate,
          endDate,
          expectedCollection: round2(wkDays.reduce((s, d) => s + d.expectedCollection, 0)),
          expectedPrincipal: round2(wkDays.reduce((s, d) => s + d.expectedPrincipal, 0)),
          expectedInterest: round2(wkDays.reduce((s, d) => s + d.expectedInterest, 0)),
          capitalRaisedIn: round2(wkDays.reduce((s, d) => s + d.capitalRaisedIn, 0)),
          capitalOutflow: round2(wkDays.reduce((s, d) => s + d.capitalOutflow, 0)),
          capitalInterestOut: round2(wkDays.reduce((s, d) => s + d.capitalInterestOut, 0)),
          netChange: round2(wkDays.reduce((s, d) => s + d.netChange, 0)),
          endingPool: wkDays[wkDays.length - 1].projectedPool,
          hasMaturity: wkDays.some((d) => d.maturingSources.length > 0),
          days: wkDays,
        };
      });

      return {
        month,
        label: getMonthLabel(month),
        periodKind: getPeriodKind(month),
        expectedCollection: round2(days.reduce((s, d) => s + d.expectedCollection, 0)),
        expectedPrincipal: round2(days.reduce((s, d) => s + d.expectedPrincipal, 0)),
        expectedInterest: round2(days.reduce((s, d) => s + d.expectedInterest, 0)),
        capitalRaisedIn: round2(days.reduce((s, d) => s + d.capitalRaisedIn, 0)),
        capitalOutflow: round2(days.reduce((s, d) => s + d.capitalOutflow, 0)),
        capitalInterestOut: round2(days.reduce((s, d) => s + d.capitalInterestOut, 0)),
        netChange: round2(days.reduce((s, d) => s + d.netChange, 0)),
        endingPool: days[days.length - 1].projectedPool,
        hasMaturity: days.some((d) => d.maturingSources.length > 0),
        weeks,
      };
    });

  // Group ALL manual expenses by month (including future-dated ones through maxForecastDate)
  const allManualExpByMonth = new Map<string, CapitalPoolData['expenses']>();
  for (const exp of capital.expenses) {
    if (exp.date > maxForecastDate) continue;
    const m = exp.date.slice(0, 7);
    const list = allManualExpByMonth.get(m);
    if (list) list.push(exp);
    else allManualExpByMonth.set(m, [exp]);
  }

  // Build continuous month list from earliest historical month through endMonth
  const pnlMonthSet = new Set<string>([
    currentMonthKey,
    endMonth,
    ...grossByMonth.keys(),
    ...scheduledInterestByMonth.keys(),
    ...waivedByMonth.keys(),
    ...interestByMonth.keys(),
    ...allManualExpByMonth.keys(),
    ...monthGroupsMap.keys(),
  ]);
  const sortedPnLMonths = Array.from(pnlMonthSet).sort();
  const earliestMonth = sortedPnLMonths[0] ?? currentMonthKey;

  const timelineMonths: string[] = [];
  let mCursor = `${earliestMonth}-01`;
  let mGuard = 0;
  while (mCursor.slice(0, 7) <= endMonth && mGuard < 120) {
    timelineMonths.push(mCursor.slice(0, 7));
    mCursor = addMonthsClamped(mCursor, 1);
    mGuard += 1;
  }

  // Chronological P&L across ALL historical + current + future months up to last active loan end
  const expectedMonthlyPnL: ExpectedMonthlyPnLRow[] = timelineMonths.map((month) => {
    const collectedTotal = round2(collectedByMonth.get(month) ?? 0);
    const scheduledTotal = round2(scheduledTotalByMonth.get(month) ?? 0);
    const grossCollections = round2(collectedTotal + scheduledTotal);
    const collectedInterest = round2(grossByMonth.get(month) ?? 0);
    const scheduledInterest = round2(scheduledInterestByMonth.get(month) ?? 0);
    const grossProfit = round2(collectedInterest + scheduledInterest);
    const waivedLoss = round2(waivedByMonth.get(month) ?? 0);
    const interestItems = interestByMonth.get(month) ?? [];
    const capitalInterestExpense = round2(
      interestItems.reduce((sum, it) => sum + it.amount, 0),
    );
    const manualExpenseItems = (allManualExpByMonth.get(month) ?? []).slice().sort((a, b) =>
      b.date.localeCompare(a.date),
    );
    const otherExpense = round2(
      manualExpenseItems.reduce((sum, e) => sum + e.amount, 0),
    );
    const totalExpenses = round2(capitalInterestExpense + otherExpense);
    return {
      month,
      label: getMonthLabel(month),
      periodKind: getPeriodKind(month),
      collectedTotal,
      scheduledTotal,
      grossCollections,
      collectedInterest,
      scheduledInterest,
      grossProfit,
      waivedLoss,
      capitalInterestExpense,
      otherExpense,
      totalExpenses,
      netEarnings: round2(grossProfit - waivedLoss - totalExpenses),
      interestItems,
      manualExpenseItems,
    };
  });

  // Total expected P&L based on ALL defined (non-archived) loans through end of last active loan
  const totalExpectedGrossCollections = round2(
    liveLoans.reduce((sum, { loan }) => sum + loan.totalRepayable, 0),
  );
  const totalExpectedGrossProfit = round2(
    liveLoans.reduce((sum, { metrics }) => sum + metrics.interest, 0),
  );
  const allScheduledInterestTotal = round2(
    interestSchedule.reduce((sum, it) => sum + it.amount, 0),
  );
  const allManualExpensesTotal = round2(
    capital.expenses
      .filter((e) => e.date <= maxForecastDate)
      .reduce((sum, e) => sum + e.amount, 0),
  );
  const totalExpectedExpenses = round2(allScheduledInterestTotal + allManualExpensesTotal);
  const totalExpectedNetEarnings = round2(
    totalExpectedGrossProfit - totalWaived - totalExpectedExpenses,
  );

  // Interest Spread: Loan Book yield vs Base Capital return (captures re-lending/recycling!)
  let allLoanRateNum = 0;
  let monthlyGrossInterestEarned = 0;
  for (const { loan, metrics } of liveLoans) {
    allLoanRateNum += loan.principal * metrics.monthlyInterestRate;
    const months = Math.max(0.5, loan.tenureDays / 30);
    monthlyGrossInterestEarned += metrics.interest / months;
  }
  monthlyGrossInterestEarned = round2(monthlyGrossInterestEarned);

  const grossLoanMonthlyRate = totalLent > 0 ? allLoanRateNum / totalLent : 0;
  const capitalCostOnLoansMonthly =
    totalLent > 0 ? (monthlyInterestObligation / totalLent) * 100 : 0;
  const effectiveLoanMonthlyRate = grossLoanMonthlyRate - capitalCostOnLoansMonthly;

  const baseCapital = activeRaised > 0 ? activeRaised : totalRaised;
  const baseCapitalLabel: InterestSpreadSummary['baseCapitalLabel'] =
    activeRaised > 0 ? 'active' : totalRaised > 0 ? 'total' : 'none';
  const recyclingFactor = baseCapital > 0 ? totalLent / baseCapital : 0;
  const baseCapitalGrossMonthlyRate =
    baseCapital > 0 ? (monthlyGrossInterestEarned / baseCapital) * 100 : 0;
  const baseCapitalEffectiveMonthlyRate =
    baseCapital > 0
      ? ((monthlyGrossInterestEarned - monthlyInterestObligation) / baseCapital) * 100
      : 0;
  const baseCapitalGrossTotalPct =
    baseCapital > 0 ? (totalExpectedGrossProfit / baseCapital) * 100 : 0;
  const baseCapitalEffectiveTotalPct =
    baseCapital > 0
      ? ((totalExpectedGrossProfit - allScheduledInterestTotal) / baseCapital) * 100
      : 0;

  const interestSpread: InterestSpreadSummary = {
    baseCapital: round2(baseCapital),
    baseCapitalLabel,
    recyclingFactor: round2(recyclingFactor),
    grossLoanMonthlyRate: round2(grossLoanMonthlyRate),
    monthlyGrossInterestEarned,
    borrowingMonthlyRate: round2(avgBorrowingMonthlyRate),
    capitalCostOnLoansMonthly: round2(capitalCostOnLoansMonthly),
    effectiveLoanMonthlyRate: round2(effectiveLoanMonthlyRate),
    baseCapitalGrossMonthlyRate: round2(baseCapitalGrossMonthlyRate),
    baseCapitalEffectiveMonthlyRate: round2(baseCapitalEffectiveMonthlyRate),
    baseCapitalGrossTotalPct: round2(baseCapitalGrossTotalPct),
    baseCapitalEffectiveTotalPct: round2(baseCapitalEffectiveTotalPct),
  };

  return {
    totalRaised,
    totalRepaid,
    activeRaised,
    totalLent: round2(totalLent),
    totalCollected: round2(totalCollected),
    totalPrincipalCollected: round2(totalPrincipalCollected),
    totalInterestCollected: round2(totalInterestCollected),
    totalWaived: round2(totalWaived),
    totalPrincipalOutstanding: round2(totalPrincipalOutstanding),
    totalInterestOutstanding: round2(totalInterestOutstanding),
    totalRemainingOutstanding: round2(totalRemainingOutstanding),
    totalInterestExpenseToDate,
    totalManualExpensesToDate,
    totalExpensesToDate,
    netProfitToDate,
    totalExpectedGrossCollections,
    totalExpectedGrossProfit,
    totalExpectedExpenses,
    totalExpectedNetEarnings,
    lastActiveLoanEndDate,
    endMonth,
    availableCash,
    capitalUtilizationPct,
    avgLendingMonthlyRate,
    avgBorrowingMonthlyRate,
    monthlyInterestObligation,
    interestSpread,
    planCapacities,
    upcomingMaturities,
    upcomingInterest,
    monthlyPnL,
    expectedMonthlyPnL,
    forecastMonths,
  };
}

/**
 * Proration math -- pure functions, no I/O.
 *
 * Conduit's proration model is hybrid:
 *   - Upgrades / adds   -> caller issues a one-off invoice with prorateUpgrade()
 *   - Downgrades / drops -> caller queues an account_credit row with prorateDowngrade()
 *
 * "Period" is the customer's current billing window. Day counting is inclusive
 * of period_start and exclusive of period_end (standard half-open interval).
 *
 * Rounding: all results round to the nearest cent (banker's rounding via
 * Math.round on cents). This sometimes gives the customer an extra cent and
 * sometimes costs them one, but over many bills it averages out.
 */

/**
 * Returns the fraction of the billing period remaining as of `today`,
 * clamped to [0, 1]. 1.0 = full period left (today == period_start);
 * 0.0 = no period left (today >= period_end).
 *
 * All inputs are ISO date strings (YYYY-MM-DD) to avoid timezone surprises
 * around midnight boundaries. We work in whole days only.
 */
export function prorationFactor(
  today: string,
  periodStart: string,
  periodEnd: string,
): number {
  const t = Date.parse(today);
  const start = Date.parse(periodStart);
  const end = Date.parse(periodEnd);

  if (!Number.isFinite(t) || !Number.isFinite(start) || !Number.isFinite(end)) {
    throw new Error(
      `prorationFactor: invalid date(s) today=${today} start=${periodStart} end=${periodEnd}`,
    );
  }
  if (end <= start) {
    throw new Error(
      `prorationFactor: period_end (${periodEnd}) must be after period_start (${periodStart})`,
    );
  }

  if (t <= start) return 1;
  if (t >= end) return 0;

  const totalMs = end - start;
  const remainingMs = end - t;
  return remainingMs / totalMs;
}

/**
 * Days remaining in the period as of `today`, inclusive of today.
 * Useful for invoice line item descriptions: "5 days remaining of 30".
 */
export function daysRemaining(today: string, periodEnd: string): number {
  const t = Date.parse(today);
  const end = Date.parse(periodEnd);
  if (!Number.isFinite(t) || !Number.isFinite(end)) return 0;
  if (t >= end) return 0;
  return Math.ceil((end - t) / (1000 * 60 * 60 * 24));
}

/**
 * Days in the full period.
 */
export function daysInPeriod(periodStart: string, periodEnd: string): number {
  const start = Date.parse(periodStart);
  const end = Date.parse(periodEnd);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) return 0;
  return Math.round((end - start) / (1000 * 60 * 60 * 24));
}

/**
 * Round a fractional cent amount to a whole number of cents.
 * Exposed so callers can mirror Stripe's rounding when they hand off charges.
 */
export function roundCents(amountCents: number): number {
  return Math.round(amountCents);
}

export interface ProratedAmount {
  /** Whole cents, rounded. Always >= 0 for upgrades, always >= 0 for downgrades (caller decides sign). */
  amountCents: number;
  /** Fraction of the period this charge/credit covers, for line item display. */
  factor: number;
  /** Days the proration covers, for line item display. */
  daysCovered: number;
  /** Days in the full period, for line item display. */
  daysInPeriod: number;
}

/**
 * Compute the upgrade proration: customer owes the new (or delta) monthly
 * amount for the days remaining in the current billing period.
 *
 * For pure adds (new subscription mid-cycle): pass the new product's
 * monthly price as `monthlyCents`.
 *
 * For upgrades (swap product or bump quantity): pass the delta
 * (new_monthly - old_monthly). If the result is negative, the caller
 * should use prorateDowngrade() instead -- this function clamps to 0
 * rather than returning negative.
 */
export function prorateUpgrade(
  monthlyCents: number,
  today: string,
  periodStart: string,
  periodEnd: string,
): ProratedAmount {
  const factor = prorationFactor(today, periodStart, periodEnd);
  const raw = monthlyCents * factor;
  const amountCents = Math.max(0, roundCents(raw));
  return {
    amountCents,
    factor,
    daysCovered: daysRemaining(today, periodEnd),
    daysInPeriod: daysInPeriod(periodStart, periodEnd),
  };
}

/**
 * Compute the downgrade credit: customer has already paid the old monthly
 * amount, and we owe them back the unused portion for the days remaining
 * in the period.
 *
 * For pure drops (cancellation mid-cycle): pass the old product's
 * monthly price as `monthlyCents`.
 *
 * For downgrades (swap product or reduce quantity): pass the delta
 * (old_monthly - new_monthly). The returned amountCents is always >= 0
 * by convention; callers store the credit as a positive number and
 * apply it as a negative invoice line item.
 */
export function prorateDowngrade(
  monthlyCents: number,
  today: string,
  periodStart: string,
  periodEnd: string,
): ProratedAmount {
  const factor = prorationFactor(today, periodStart, periodEnd);
  const raw = monthlyCents * factor;
  const amountCents = Math.max(0, roundCents(raw));
  return {
    amountCents,
    factor,
    daysCovered: daysRemaining(today, periodEnd),
    daysInPeriod: daysInPeriod(periodStart, periodEnd),
  };
}

/**
 * Compute the current billing period for an account.
 *
 * Accounts have a billing_day (1-28). The period is the range:
 *   [prior month's billing_day, this month's billing_day)
 * if today is before this month's billing_day; otherwise:
 *   [this month's billing_day, next month's billing_day)
 *
 * Matches the workflow-side logic in billing_cycle.py so prorations and
 * monthly invoices use the same period boundaries.
 *
 * Returns ISO date strings (YYYY-MM-DD) for both endpoints.
 */
export function currentBillingPeriod(
  today: Date,
  billingDay: number,
): { start: string; end: string } {
  if (!Number.isInteger(billingDay) || billingDay < 1 || billingDay > 28) {
    throw new Error(`currentBillingPeriod: billingDay must be 1-28, got ${billingDay}`);
  }

  const year = today.getUTCFullYear();
  const month = today.getUTCMonth(); // 0-11
  const dayOfMonth = today.getUTCDate();

  let startYear: number;
  let startMonth: number;
  let endYear: number;
  let endMonth: number;

  if (dayOfMonth >= billingDay) {
    // We're past this month's billing day -- period is this month -> next month.
    startYear = year;
    startMonth = month;
    endYear = month === 11 ? year + 1 : year;
    endMonth = month === 11 ? 0 : month + 1;
  } else {
    // We're before this month's billing day -- period is prior month -> this month.
    startYear = month === 0 ? year - 1 : year;
    startMonth = month === 0 ? 11 : month - 1;
    endYear = year;
    endMonth = month;
  }

  const fmt = (y: number, m: number, d: number) =>
    `${y}-${String(m + 1).padStart(2, "0")}-${String(d).padStart(2, "0")}`;

  return {
    start: fmt(startYear, startMonth, billingDay),
    end: fmt(endYear, endMonth, billingDay),
  };
}

/** ISO date string (YYYY-MM-DD) for today in UTC. */
export function todayIso(now: Date = new Date()): string {
  return now.toISOString().slice(0, 10);
}

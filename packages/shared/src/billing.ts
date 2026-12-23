import { pricing } from "./config";
import type { Creator, Interval, Membership } from "./types";

/**
 * Billing sums. The server charges from these and the pages show them, so both
 * always agree. All amounts are whole pence.
 */

const DAY = 86_400_000;
export const monthsIn: Record<Interval, number> = { month: 1, quarter: 3, year: 12 };

export function priceFor(monthlyPence: number, interval: Interval, yearlyDiscount = 0) {
  if (interval === "year") return Math.round(monthlyPence * 12 * (1 - yearlyDiscount / 100));
  return monthlyPence * monthsIn[interval];
}

export function intervalsFor(creator: Pick<Creator, "quarterly" | "yearly">): Interval[] {
  return ["month", ...(creator.quarterly ? ["quarter" as const] : []), ...(creator.yearly ? ["year" as const] : [])];
}

export const vatOn = (pence: number) => Math.round(pence * pricing.vatRate);
export const withVat = (pence: number) => pence + vatOn(pence);

export function processingFee(chargedPence: number) {
  if (chargedPence <= 0) return 0;
  return Math.round(chargedPence * pricing.cardRate) + pricing.cardFixedPence;
}

export interface Split {
  creator: number;
  processing: number;
  platform: number;
}

/** Shares `total` in proportion to `weights` so that the parts always add up. */
export function allocate(total: number, weights: number[]) {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (sum <= 0) return weights.map(() => 0);
  const exact = weights.map((w) => (total * w) / sum);
  const parts = exact.map(Math.floor);
  let left = total - parts.reduce((a, b) => a + b, 0);
  const order = exact.map((e, i) => [e - Math.floor(e), i] as const).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (const [, i] of order) {
    if (left <= 0) break;
    parts[i] += 1;
    left -= 1;
  }
  return parts;
}

/** Splits each line of one combined bill. The card cost is paid once and shared. It's an estimate until the payment company says what it was. */
export function splitBill(linePence: number[], feePence?: number | null): Split[] {
  const net = linePence.reduce((a, b) => a + b, 0);
  const fees = allocate(feePence ?? processingFee(withVat(net)), linePence);
  return linePence.map((pence, i) => {
    const platform = Math.min(Math.round(pence * pricing.platformRate), pence);
    const processing = Math.min(fees[i], pence - platform);
    return { platform, processing, creator: pence - platform - processing };
  });
}

export const splitCharge = (pence: number) => splitBill([pence])[0];

export function sumSplits(splits: Split[]): Split {
  return splits.reduce(
    (a, b) => ({
      creator: a.creator + b.creator,
      processing: a.processing + b.processing,
      platform: a.platform + b.platform,
    }),
    { creator: 0, processing: 0, platform: 0 },
  );
}

const midnight = (d: Date) => new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));

/** Adds months, using the last day of the month when the day doesn't exist. */
export function addMonths(date: Date, count: number, day = date.getUTCDate()) {
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + count, 1));
  const last = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
  first.setUTCDate(Math.min(day, last));
  return first;
}

/** The next billing date strictly after `now`. */
export function nextBillDate(now: Date, billingDay: number) {
  const today = midnight(now);
  const thisMonth = addMonths(today, 0, billingDay);
  return thisMonth > today ? thisMonth : addMonths(today, 1, billingDay);
}

export interface UpcomingLine {
  membership: Membership;
  pence: number;
  creditPence: number;
}

/**
 * Works out a fan's combined bill for one billing date. A membership joined
 * mid-cycle has already paid past that date, so the overlap comes off.
 */
export function billOn(date: Date, memberships: Membership[], billingDay: number) {
  const following = addMonths(date, 1, billingDay);
  const lines: UpcomingLine[] = memberships
    .filter((m) => m.status === "active" && new Date(m.paidUntil) < following)
    .map((m) => {
      // Unused days are worth what was paid for them, even if the plan is about to change.
      const end = addMonths(date, monthsIn[m.interval], billingDay);
      const period = (end.getTime() - date.getTime()) / DAY;
      const overlap = Math.max(0, (midnight(new Date(m.paidUntil)).getTime() - date.getTime()) / DAY);
      const price = m.next?.pricePence ?? m.pricePence;
      const creditPence = Math.min(price, Math.round((m.pricePence * overlap) / period));
      return { membership: m, pence: price - creditPence, creditPence };
    });
  return { date, lines, netPence: lines.reduce((a, l) => a + l.pence, 0) };
}

export const upcomingBill = (memberships: Membership[], billingDay: number, now: Date) => billOn(nextBillDate(now, billingDay), memberships, billingDay);

/** What a creator has earned that hasn't been paid out yet. */
export const waitingPence = (months: { payoutDate: string | null; split: Split }[]) => months.filter((m) => !m.payoutDate).reduce((t, m) => t + m.split.creator, 0);

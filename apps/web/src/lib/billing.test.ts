import { describe, expect, it } from "vitest";
import { addMonths, allocate, nextBillDate, priceFor, processingFee, splitBill, splitCharge, sumSplits, upcomingBill } from "./billing";
import type { Interval, Membership } from "./types";

const iso = (d: Date) => d.toISOString().slice(0, 10);
const m = (over: Partial<Membership> = {}): Membership => ({
  id: "m", userId: "u", creatorId: "c", tierId: "t", interval: "month" as Interval, pricePence: 500,
  startedAt: "2026-01-01", paidUntil: "2027-01-01", status: "active", ...over,
});

describe("prices", () => {
  it("applies the yearly discount only to yearly plans", () => {
    expect(priceFor(500, "month", 10)).toBe(500);
    expect(priceFor(500, "quarter", 10)).toBe(1500);
    expect(priceFor(500, "year", 10)).toBe(5400);
  });
});

describe("splits", () => {
  it("always adds up to the price", () => {
    for (let p = 1; p <= 6000; p += 7) {
      const s = splitCharge(p);
      expect(s.creator + s.processing + s.platform).toBe(p);
      expect(Math.min(s.creator, s.processing, s.platform)).toBeGreaterThanOrEqual(0);
    }
  });
  it("charges the card fee on the amount including VAT", () => {
    expect(splitCharge(500)).toEqual({ platform: 25, processing: 29, creator: 446 });
  });
  it("pays the fixed card charge once on a combined bill", () => {
    const together = sumSplits(splitBill([500, 500]));
    expect(together.processing).toBe(processingFee(1200));
    expect(together.creator).toBeGreaterThan(splitCharge(500).creator * 2);
  });
  it("shares leftover pennies without losing any", () => {
    expect(allocate(100, [1, 1, 1]).reduce((a, b) => a + b)).toBe(100);
    expect(allocate(10, [0, 0])).toEqual([0, 0]);
  });
});

describe("dates", () => {
  it("uses the last day of short months, then returns to the usual day", () => {
    expect(iso(addMonths(new Date("2027-01-31"), 1))).toBe("2027-02-28");
    expect(iso(addMonths(new Date("2027-02-28"), 1, 31))).toBe("2027-03-31");
    expect(iso(addMonths(new Date("2028-01-31"), 1))).toBe("2028-02-29");
  });
  it("finds the next bill date after today", () => {
    expect(iso(nextBillDate(new Date("2026-12-22T10:00:00Z"), 1))).toBe("2027-01-01");
    expect(iso(nextBillDate(new Date("2026-12-01T10:00:00Z"), 1))).toBe("2027-01-01");
    expect(iso(nextBillDate(new Date("2026-12-22"), 28))).toBe("2026-12-28");
  });
});

describe("upcoming bill", () => {
  const now = new Date("2026-12-22");
  it("combines memberships that are due", () => {
    const b = upcomingBill([m(), m({ id: "n", pricePence: 300 })], 1, now);
    expect(iso(b.date)).toBe("2027-01-01");
    expect(b.netPence).toBe(800);
  });
  it("credits days already paid for by someone who joined mid-cycle", () => {
    const b = upcomingBill([m({ paidUntil: "2027-01-22" })], 1, now);
    expect(b.lines[0].creditPence).toBe(Math.round((500 * 21) / 31));
    expect(b.lines[0].pence + b.lines[0].creditPence).toBe(500);
  });
  it("charges a changed plan at its new price, with credit at the old one", () => {
    const next = { tierId: "t2", interval: "month" as const, pricePence: 900 };
    const b = upcomingBill([m({ paidUntil: "2027-01-22", next })], 1, now);
    expect(b.lines[0].pence).toBe(900 - Math.round((500 * 21) / 31));
  });
  it("leaves out paused, ending and already-paid yearly memberships", () => {
    const b = upcomingBill(
      [m({ status: "paused" }), m({ status: "ending" }), m({ interval: "year", paidUntil: "2027-09-01" })], 1, now,
    );
    expect(b.lines).toHaveLength(0);
  });
});

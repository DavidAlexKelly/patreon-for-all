import type { PaymentMethod } from "@app/shared/types";
import { db, sql } from "./db";
import { stripePayments } from "./stripe";

export type ChargeResult =
  | { status: "succeeded"; reference: string; feePence?: number }
  | { status: "failed"; reference: string; reason?: string }
  /** The bank has it and will answer later. */
  | { status: "processing" }
  /** The person's bank wants them to approve it. The secret lets their browser show that step. */
  | { status: "action"; secret: string }
  | { status: "unknown" };

export interface Charge {
  key: string;
  userId: string;
  pence: number;
  method: PaymentMethod;
  /** Details just typed into the payment form. Without one, the saved method is used. */
  token?: string;
  /** The person is on the site now. */
  present?: boolean;
}

/**
 * The only place that talks to a payment company. Both `charge` and `check` are
 * safe to repeat with the same key: they never take the money twice.
 */
export interface Payments {
  mode: "test" | "stripe";
  charge(c: Charge): Promise<ChargeResult>;
  /** Finds out what happened to a charge. `start` allows sending one that never left. `giveUp` cancels one still waiting for the person. */
  check(c: Charge & { start: boolean; giveUp: boolean }): Promise<ChargeResult>;
  refund(key: string, reference: string): Promise<void>;
  /** Sends a creator's earnings. Returns the payment company's reference. */
  payout(p: { key: string; tries: number; creatorId: string; pence: number }): Promise<string>;
}

/** Pretend payments. No money moves. Tests can set `outcome` to decline a card or lose a reply. */
export const testPayments: Payments & { outcome: (userId: string) => "succeeded" | "failed" | "lost" } = {
  mode: "test",
  outcome: () => "succeeded",
  async charge({ key, userId, pence }) {
    const outcome = testPayments.outcome(userId);
    await db.run(sql`insert into test_charges (key, pence, status) values (${key}, ${pence}, ${outcome === "failed" ? "failed" : "succeeded"}) on conflict (key) do nothing`);
    if (outcome === "lost") return { status: "unknown" };
    const c = await db.one(sql`select status from test_charges where key = ${key}`);
    return { status: c!.status, reference: `test_${key}` };
  },
  check: (c) => testPayments.charge(c),
  async refund(key) {
    await db.run(sql`update test_charges set refunded = true where key = ${key} and status = 'succeeded'`);
  },
  payout: async ({ key }) => `test_${key}`,
};

const live: Payments = stripePayments ?? testPayments;
export const payments: Payments = {
  ...live,
  // Bills paid with pretend money before Stripe was connected are given back as pretend money.
  refund: (key, reference) => (reference.startsWith("test_") ? testPayments : live).refund(key, reference),
};

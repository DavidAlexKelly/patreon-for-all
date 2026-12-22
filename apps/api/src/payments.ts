import type { PaymentMethod } from "@app/shared/types";
import { db, sql } from "./db";

export type ChargeResult = { status: "succeeded" | "failed"; reference: string } | { status: "unknown" };

/**
 * The only place that talks to a payment company. `charge` must be safe to call
 * again with the same key: it returns the first result and never charges twice.
 * A Stripe version should look the payment up before retrying, because Stripe
 * forgets keys after a while.
 */
export interface Payments {
  charge(c: { key: string; userId: string; pence: number; method: PaymentMethod }): Promise<ChargeResult>;
  refund(key: string): Promise<void>;
}

/** Test mode. No money moves. Tests can set `outcome` to decline a card or lose a reply. */
export const testPayments: Payments & { outcome: (userId: string) => "succeeded" | "failed" | "lost" } = {
  outcome: () => "succeeded",
  async charge({ key, userId, pence }) {
    const outcome = testPayments.outcome(userId);
    await db.run(sql`insert into test_charges (key, pence, status) values (${key}, ${pence}, ${outcome === "failed" ? "failed" : "succeeded"}) on conflict (key) do nothing`);
    if (outcome === "lost") return { status: "unknown" };
    const c = await db.one(sql`select status from test_charges where key = ${key}`);
    return { status: c!.status, reference: `test_${key}` };
  },
  async refund(key) {
    await db.run(sql`update test_charges set refunded = true where key = ${key} and status = 'succeeded'`);
  },
};
export const payments: Payments = testPayments;

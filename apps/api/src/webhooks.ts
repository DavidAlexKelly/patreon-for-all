import Stripe from "stripe";
import { disputed, recheck, refunded } from "./billing";
import { db, sql } from "./db";
import { env } from "./env";
import { Problem } from "./problem";
import { client, describe, methodFrom, refreshAccount } from "./stripe";
import { tellStaff } from "./tell";
import { moneyExact } from "@app/shared/format";

/*
 * Messages from Stripe. Each is only a nudge: after checking the signature we
 * ask Stripe for the latest, so late, repeated or out-of-order ones do no harm.
 */
type Told = { type: string; id: string; object?: Stripe.Event.Data.Object };

export function readEvent(raw: Buffer, signature: string): Told {
  const s = client(), secrets = (env.STRIPE_WEBHOOK_SECRET ?? "").split(",").map((x) => x.trim()).filter(Boolean);
  if (!secrets.length) throw new Problem(400, "STRIPE_WEBHOOK_SECRET isn't set.");
  for (const secret of secrets) {
    try {
      // Newer kinds of event only say which thing changed.
      if (/"object"\s*:\s*"v2\.core\.event"/.test(raw.toString("utf8"))) {
        const e = s.parseEventNotification(raw, signature, secret);
        return { type: e.type, id: "related_object" in e && e.related_object ? (e.related_object as { id: string }).id : "" };
      }
      const e = s.webhooks.constructEvent(raw, signature, secret);
      return { type: e.type, id: (e.data.object as { id: string }).id, object: e.data.object };
    } catch (err) { if (!(err instanceof Stripe.errors.StripeSignatureVerificationError)) throw err; }
  }
  throw new Problem(400, "That signature isn't valid.");
}

const idOf = (x: string | { id: string } | null | undefined) => (typeof x === "string" ? x : x?.id);
const billFor = async (intent: string | undefined) => (intent ? ((await db.one(sql`select invoice_id from payment_attempts where reference = ${intent}`))?.invoice_id as string | undefined) : undefined);

export async function handleEvent(e: Told, now = new Date()) {
  if (e.type.startsWith("payment_intent.")) {
    const bill = await billFor(e.id);
    // "requires_action" arrives while the person is still being asked, so it changes nothing.
    if (bill && e.type !== "payment_intent.requires_action" && e.type !== "payment_intent.created") await recheck(bill, now);
  } else if (e.type === "setup_intent.succeeded") {
    const si = e.object as Stripe.SetupIntent, u = await db.one(sql`select user_id, stripe_method from profiles where stripe_customer = ${idOf(si.customer) ?? null}`);
    if (u && u.stripe_method !== idOf(si.payment_method) && Date.now() / 1000 - si.created < 3600) await methodFrom(u.user_id, si.id);
  } else if (e.type === "payment_method.automatically_updated") {
    // Banks tell Stripe about replacement cards, so the ending may change.
    await db.run(sql`update profiles set method_label = ${describe(await client().paymentMethods.retrieve(e.id)).label} where stripe_method = ${e.id}`);
  } else if (e.type === "payment_method.detached") {
    await db.run(sql`update profiles set stripe_method = null, method_label = null where stripe_method = ${e.id}`);
  } else if (e.type === "charge.refunded") {
    const ch = await client().charges.retrieve(e.id), bill = await billFor(idOf(ch.payment_intent));
    if (bill && ch.refunded) await refunded(bill, now);
    else if (bill && ch.amount_refunded > (await db.one(sql`select refund_pence from invoices where id = ${bill}`))!.refund_pence) await tellStaff(db, `A part refund of ${moneyExact(ch.amount_refunded)} was made in Stripe`, "Our records only follow full refunds, so the creator's earnings haven't changed. Correct this by hand.");
  } else if (e.type === "refund.failed") {
    const r = await client().refunds.retrieve(e.id);
    await tellStaff(db, `A refund of ${moneyExact(r.amount)} failed`, "The bank sent the money back to Stripe. Arrange another way to return it.");
  } else if (e.type.startsWith("charge.dispute.")) {
    const d = await client().disputes.retrieve(e.id), bill = await billFor(idOf(d.payment_intent)), fee = d.balance_transactions.filter((b) => b.amount < 0).reduce((t, b) => t + b.fee, 0);
    // Some start as a question from the bank, with no money taken. Those can be answered in Stripe.
    if (bill && d.balance_transactions.some((b) => b.amount < 0)) await disputed({ id: d.id, invoiceId: bill, pence: d.amount, feePence: fee, status: d.status === "won" ? "won" : d.status === "lost" ? "lost" : "open", replyBy: d.evidence_details.due_by ? new Date(d.evidence_details.due_by * 1000) : null }, now);
  } else if (e.type === "account.updated" || e.type.startsWith("v2.core.account")) {
    if (await db.one(sql`select 1 from creators where stripe_account = ${e.id}`)) await refreshAccount(e.id);
  }
}

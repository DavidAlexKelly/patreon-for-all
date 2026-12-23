import Stripe from "stripe";
import { site } from "@app/shared/config";
import { type Row, db, sql } from "./db";
import { env } from "./env";
import type { Charge, ChargeResult, Payments } from "./payments";
import { Problem } from "./problem";

/*
 * Everything that talks to Stripe. Stripe only charges, refunds and sends money
 * when told to. Who owes what, and when, is decided in billing.ts.
 *
 * A charge has two steps. First we make a payment that can't take money yet and
 * save its id. Then we confirm it. If a reply goes missing we look the payment
 * up by that id, so we never have to guess whether someone was charged.
 */
const local = env.STRIPE_API_URL ? new URL(env.STRIPE_API_URL) : null;
export const stripe = env.STRIPE_SECRET_KEY
  ? new Stripe(env.STRIPE_SECRET_KEY, { maxNetworkRetries: 2, timeout: 20_000, telemetry: false, appInfo: { name: site.name }, ...(local ? { host: local.hostname, port: local.port, protocol: "http" as const } : {}) })
  : null;
export const client = () => {
  if (!stripe) throw new Problem(400, "Stripe isn't connected.");
  return stripe;
};

const { StripeCardError, StripeInvalidRequestError } = Stripe.errors;
type Intent = Stripe.PaymentIntent;
const full = { expand: ["payment_method", "latest_charge.balance_transaction"] };
const code = (err: unknown) => (err instanceof Stripe.errors.StripeError ? err.code : undefined);
/** Stripe's library puts a request number in front of its messages. People shouldn't see that. */
const plain = (err: Error) => err.message.replace(/^\[req_\w+\]\s*/, "");
const log = (what: string, err: unknown) => console.error(`Stripe: ${what}.`, err instanceof Error ? err.message : err);

async function customerFor(userId: string): Promise<string> {
  const u = (await db.one(sql`select u.name, u.email, p.stripe_customer from "user" u join profiles p on p.user_id = u.id where u.id = ${userId}`))!;
  if (u.stripe_customer) return u.stripe_customer;
  const made = await client().customers.create({ email: u.email, name: u.name, metadata: { userId } });
  await db.run(sql`update profiles set stripe_customer = ${made.id} where user_id = ${userId} and stripe_customer is null`);
  return (await db.one(sql`select stripe_customer from profiles where user_id = ${userId}`))!.stripe_customer;
}

/* Saved cards */

const wallets: Record<string, string> = { apple_pay: "Apple Pay", google_pay: "Google Pay" };
export function describe(pm: Stripe.PaymentMethod): { kind: "card" | "wallet"; label: string } {
  const c = pm.card;
  if (!c) return { kind: "card", label: pm.type === "link" ? "Link" : "Saved payment method" };
  const brand = { amex: "American Express", mastercard: "Mastercard", visa: "Visa" }[c.brand] ?? "Card", card = `${brand} ending ${c.last4}`;
  const wallet = wallets[c.wallet?.type ?? ""];
  return wallet ? { kind: "wallet", label: `${wallet}, ${card}` } : { kind: "card", label: card };
}
async function keep(userId: string, pm: Stripe.PaymentMethod) {
  const { kind, label } = describe(pm);
  await db.run(sql`update profiles set stripe_method = ${pm.id}, method_label = ${label}, payment_method = ${kind} where user_id = ${userId}`);
  return kind;
}

/** Saves a new card without charging it. The bank may ask the person to approve that. */
export async function addMethod(userId: string, token: string) {
  try {
    const si = await client().setupIntents.create({ customer: await customerFor(userId), usage: "off_session", allowed_payment_method_types: ["card"], confirm: true, confirmation_token: token, use_stripe_sdk: true, metadata: { userId } });
    return await methodFrom(userId, si.id);
  } catch (err) {
    if (err instanceof StripeCardError) throw new Problem(402, plain(err));
    if (err instanceof StripeInvalidRequestError) { log("a card couldn't be saved", err); throw new Problem(400, "Those details couldn't be used. Enter them again."); }
    throw err;
  }
}
export async function methodFrom(userId: string, setupId: string): Promise<{ id?: string; secret?: string }> {
  const si = await client().setupIntents.retrieve(setupId, { expand: ["payment_method"] });
  const mine = (await db.one(sql`select stripe_customer from profiles where user_id = ${userId}`))?.stripe_customer;
  if (!mine || si.customer !== mine) throw new Problem(404, "Start again from Settings.");
  if (si.status === "requires_action") return { id: si.id, secret: si.client_secret! };
  if (si.status !== "succeeded") throw new Problem(402, si.last_setup_error?.message ?? "Your bank didn't approve that. Try again, or use another card.");
  await keep(userId, si.payment_method as Stripe.PaymentMethod);
  return {};
}
/** Removes someone's saved cards from Stripe when they delete their account. Payment records stay, as the law requires. */
export async function forget(customer: string | null) {
  if (stripe && customer) await stripe.customers.del(customer).catch((err) => log(`customer ${customer} wasn't deleted`, err));
}

/* Charges */

const attempt = (key: string) => db.one(sql`select a.*, p.stripe_method from payment_attempts a join invoices i on i.id = a.invoice_id join profiles p on p.user_id = i.user_id where a.key = ${key}`);

/** Cancels a payment before we call it failed, so nobody can complete it afterwards and be charged for nothing. */
async function stop(pi: Intent, c: Charge, reason?: string): Promise<ChargeResult> {
  try { await client().paymentIntents.cancel(pi.id); } catch (err) {
    if (!(err instanceof StripeInvalidRequestError)) { log("a payment couldn't be cancelled", err); return { status: "unknown" }; }
    const now = await client().paymentIntents.retrieve(pi.id, full);
    if (now.status === "succeeded" || now.status === "processing") return outcome(now, c, false);
    if (now.status !== "canceled") return { status: "unknown" };
  }
  return { status: "failed", reference: pi.id, reason };
}

async function outcome(pi: Intent, c: Charge, giveUp: boolean): Promise<ChargeResult> {
  if (pi.status === "succeeded" || pi.status === "processing") {
    // Only the first look saves the card, so an old payment can't replace a newer choice.
    if (pi.payment_method && (await db.run(sql`update payment_attempts set saves_method = false where key = ${c.key} and saves_method`))) {
      const kind = await keep(c.userId, pi.payment_method as Stripe.PaymentMethod);
      await db.run(sql`update invoices set method = ${kind} where id = (select invoice_id from payment_attempts where key = ${c.key})`);
    }
    if (pi.status === "processing") return { status: "processing" };
    const fee = (pi.latest_charge as Stripe.Charge | null)?.balance_transaction as Stripe.BalanceTransaction | null | undefined;
    return { status: "succeeded", reference: pi.id, ...(fee && typeof fee === "object" && fee.currency === "gbp" ? { feePence: fee.fee } : {}) };
  }
  if (pi.status === "canceled") return { status: "failed", reference: pi.id, reason: pi.last_payment_error?.message };
  if (pi.status === "requires_action" && c.present && !giveUp) return { status: "action", secret: pi.client_secret! };
  return stop(pi, c, pi.last_payment_error?.message);
}

async function send(c: Charge): Promise<ChargeResult> {
  const a = await attempt(c.key);
  if (!a) throw new Error(`No payment attempt ${c.key}`);
  if (!c.token && !a.stripe_method) return { status: "failed", reference: `none_${c.key}`, reason: "Add a card in Settings first." };
  let id: string | null = a.reference;
  try {
    if (!id) {
      const made = await client().paymentIntents.create({
        amount: c.pence, currency: "gbp", customer: await customerFor(c.userId), description: `${site.name} memberships`, metadata: { key: c.key }, allowed_payment_method_types: ["card"],
        // Settles at once, so the reply already says what Stripe charged us.
        capture_method: "automatic", ...(c.token ? { setup_future_usage: "off_session" as const } : { payment_method: a.stripe_method }),
      }, { idempotencyKey: c.key });
      await db.run(sql`update payment_attempts set reference = ${made.id}, saves_method = ${!!c.token} where key = ${c.key} and reference is null`);
      id = (await attempt(c.key))!.reference as string;
    }
    const how = c.token ? { confirmation_token: c.token, use_stripe_sdk: true } : c.present ? { use_stripe_sdk: true } : { off_session: true };
    return await outcome(await client().paymentIntents.confirm(id, { ...how, ...full }, { idempotencyKey: `${c.key}-confirm` }), c, false);
  } catch (err) {
    if (!(err instanceof StripeCardError) && !(err instanceof StripeInvalidRequestError)) { log(`no clear answer for ${c.key}`, err); return { status: "unknown" }; }
    if (err instanceof StripeInvalidRequestError) {
      log(`${c.key} was refused`, err);
      // For renewals this usually means our own set-up is wrong. Nobody should lose a membership over that, so it's tried again later.
      if (!c.present && !(err.param === "payment_method" || err.code === "payment_method_unactivated")) return { status: "unknown" };
    }
    const reason = err instanceof StripeCardError ? plain(err) : "Those details couldn't be used. Enter them again.";
    if (!id) return { status: "failed", reference: `none_${c.key}`, reason };
    try {
      const pi = await client().paymentIntents.retrieve(id, full);
      return pi.status === "succeeded" || pi.status === "processing" ? await outcome(pi, c, false) : await stop(pi, c, reason);
    } catch (again) { log(`no clear answer for ${c.key}`, again); return { status: "unknown" }; }
  }
}

export const stripePayments: Payments | null = stripe && {
  mode: "stripe",
  charge: send,
  async check(c) {
    const a = await attempt(c.key);
    if (!a) throw new Error(`No payment attempt ${c.key}`);
    if (!a.reference) return c.present ? (c.giveUp ? { status: "failed", reference: `none_${c.key}` } : { status: "unknown" }) : c.start ? send(c) : { status: "unknown" };
    let pi: Intent;
    try { pi = await stripe.paymentIntents.retrieve(a.reference, full); } catch (err) { log(`no clear answer for ${c.key}`, err); return { status: "unknown" }; }
    const untried = pi.status === "requires_confirmation" || (pi.status === "requires_payment_method" && !pi.last_payment_error);
    if (!untried) return outcome(pi, c, c.giveUp);
    if (c.present) return c.giveUp ? stop(pi, c) : { status: "unknown" };
    return c.start ? send(c) : { status: "unknown" };
  },
  async refund(key, reference, pence) {
    const sorry = new Problem(502, "The refund didn't go through, so nothing has changed. Try again, or look the payment up in Stripe.");
    try {
      const pi = await stripe.paymentIntents.retrieve(reference, { expand: ["latest_charge"] });
      const ch = pi.latest_charge as Stripe.Charge | null, already = ch?.amount_refunded ?? 0;
      if (ch?.refunded || (pence !== undefined && already >= pence)) return;
      const r = await stripe.refunds.create({ payment_intent: reference, metadata: { key }, ...(pence === undefined ? {} : { amount: pence - already }) }, { idempotencyKey: `${key}-refund${pence === undefined ? "" : `-${pence}`}` });
      if (r.status === "failed" || r.status === "canceled") throw sorry;
    } catch (err) {
      if (code(err) === "charge_already_refunded") return;
      if (code(err) === "charge_disputed") throw new Problem(409, "The bank is already dealing with this payment, so it can't be refunded here.");
      if (err !== sorry) log(`refund of ${reference}`, err);
      throw sorry;
    }
  },
  async payout({ key, tries, creatorId, pence }) {
    const { stripe_account: destination } = (await db.one(sql`select stripe_account from creators where id = ${creatorId}`))!;
    // Stripe only remembers keys for a day, so look for one already sent before sending.
    const sent = await stripe.transfers.list({ transfer_group: key, destination, limit: 1 });
    if (sent.data.length) return sent.data[0].id;
    // A refused transfer is remembered too, so each new try gets its own key.
    return (await stripe.transfers.create({ amount: pence, currency: "gbp", destination, transfer_group: key, description: `${site.name} earnings`, metadata: { creatorId } }, { idempotencyKey: `${key}-${tries}` })).id;
  },
};
/** True when Stripe has clearly said no, so trying again is safe. */
export const refused = (err: unknown) => err instanceof StripeInvalidRequestError;

/* Creators */

/** Reads whether Stripe will let this creator be paid, and saves the answer. */
export async function refreshAccount(account: string) {
  const a = await client().v2.core.accounts.retrieve(account, { include: ["configuration.recipient"] });
  const ready = a.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status === "active";
  await db.run(sql`update creators set payouts_ready = ${ready} where stripe_account = ${account}`);
  return ready;
}
/** A page on Stripe where the creator proves who they are and adds a bank account, or manages them later. */
export async function accountPage(c: Row, email: string): Promise<string> {
  const back = `${env.WEB_URL}/studio/settings?payouts=`;
  let account: string | null = c.stripe_account;
  if (!account) {
    const made = await client().v2.core.accounts.create({
      contact_email: email, display_name: c.name, dashboard: "express", identity: { country: "gb" }, metadata: { creatorId: c.id },
      // We pay Stripe's fees, and we carry the risk if an account goes into debt.
      defaults: { currency: "gbp", responsibilities: { fees_collector: "application", losses_collector: "application" } },
      configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
    });
    await db.run(sql`update creators set stripe_account = ${made.id} where id = ${c.id} and stripe_account is null`);
    account = (await db.one(sql`select stripe_account from creators where id = ${c.id}`))!.stripe_account as string;
  }
  const ready = await refreshAccount(account);
  return (await client().v2.core.accountLinks.create({
    account, use_case: ready ? { type: "account_dashboard", account_dashboard: { refresh_url: `${back}again` } } : { type: "account_onboarding", account_onboarding: { refresh_url: `${back}again`, return_url: `${back}done` } },
  })).url;
}

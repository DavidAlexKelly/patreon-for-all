import { randomUUID } from "node:crypto";
import { coolingOffDays, minPayoutPence, payoutDay, retryDays } from "@app/shared/config";
import { addMonths, billOn, processingFee, intervalsFor, monthsIn, nextBillDate, priceFor, splitBill, vatOn } from "@app/shared/billing";
import { fullDate, intervalName, moneyExact } from "@app/shared/format";
import type { Interval, PaymentMethod } from "@app/shared/types";
import { type Db, type Row, db, isConflict, json, newId, sql, tx } from "./db";
import * as orders from "./orders";
import { type ChargeResult, payments } from "./payments";
import { refused } from "./stripe";
import { Problem, missing } from "./problem";
import { tell, tellStaff } from "./tell";
import { toMembership } from "./viewer";

/*
 * The renewal system. Each function takes the current time, so a whole year can
 * be run in a test. The order is always: save what we're about to do, call the
 * payment company outside any transaction, then save the result.
 */

const DAY = 86_400_000;
const LEASE = 10 * 60_000; // how long to wait before checking on a charge with no reply
const APPROVE = 15 * 60_000; // how long someone has to approve a payment with their bank
const BANK = 6 * 60 * 60_000; // how often to ask about a payment the bank is still working on
export const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const day = (d: Date) => d.toISOString().slice(0, 10);
const dated = (s: string) => new Date(`${s}T00:00:00.000Z`);

export const renewalsPaused = async (q: Db = db) => (await q.one(sql`select value from settings where key = 'renewals_paused'`))?.value === true;

/**
 * Every change to a fan's bills or memberships locks their profile first. One
 * shared order means two changes can wait for each other but never deadlock.
 */
export const lockFan = (q: Db, userId: string) => q.one(sql`select 1 from profiles where user_id = ${userId} for update`);

export type Entry = { account: "cash" | "creator" | "processing" | "platform" | "vat" | "held"; creatorId?: string; pence: number };
export async function post(q: Db, kind: "charge" | "refund" | "payout" | "dispute" | "release", entries: Entry[], at: Date, invoiceId: string | null = null) {
  const txn = randomUUID();
  for (const e of entries.filter((x) => x.pence !== 0)) {
    await q.run(sql`insert into ledger_entries (txn, kind, account, creator_id, invoice_id, pence, at) values (${txn}, ${kind}, ${e.account}, ${e.creatorId ?? null}, ${invoiceId}, ${e.pence}, ${at})`);
  }
}

/** Money in is positive cash. What we then owe to others is negative, so each payment adds up to zero. */
function chargeEntries(invoice: Row, lines: Row[]): Entry[] {
  // Nobody has earned a commission until it's approved, so it's split later. See orders.ts.
  if (invoice.kind === "order") return [{ account: "cash", pence: invoice.net_pence + invoice.vat_pence }, { account: "vat", pence: -invoice.vat_pence }, { account: "held", creatorId: lines[0].creator_id, pence: -invoice.net_pence }];
  const splits = splitBill(lines.map((l) => l.pence), invoice.fee_pence);
  return [
    { account: "cash", pence: invoice.net_pence + invoice.vat_pence },
    { account: "vat", pence: -invoice.vat_pence },
    ...lines.flatMap((l, i): Entry[] => (["creator", "processing", "platform"] as const).map((account) => ({ account, creatorId: l.creator_id, pence: -splits[i][account] }))),
  ];
}

export interface JoinInput { creatorId: string; tierId: string; interval: Interval; method: PaymentMethod; key: string; token?: string }
/** `secret` means the bank wants the person to approve it. `waiting` means the bank will answer later. */
export interface Paid { invoiceId: string; status: string; secret?: string; waiting?: boolean; reason?: string }

export async function join(userId: string, input: JoinInput, now = new Date()): Promise<Paid> {
  let start: { invoiceId: string; key?: string; pence?: number; status?: string };
  try {
    start = await tx(async (q) => {
      await lockFan(q, userId);
      const again = await q.one(sql`select id, user_id, status from invoices where request_key = ${input.key}`);
      if (again) {
        if (again.user_id !== userId) throw new Problem(409, "Start again from the creator's page.");
        return { invoiceId: again.id, status: again.status };
      }
      if (payments.mode === "stripe" && !input.token && !(await q.one(sql`select 1 from profiles where user_id = ${userId} and stripe_method is not null`))) throw new Problem(400, "Enter how you'll pay first.");
      if (await renewalsPaused(q)) throw new Problem(503, "Payments are paused while we check something. Try again later.");
      const c = await q.one(sql`select c.*, p.suspended_at from creators c join profiles p on p.user_id = c.user_id where c.id = ${input.creatorId} and c.closed_at is null`);
      const t = await q.one(sql`select * from tiers where id = ${input.tierId} and creator_id = ${input.creatorId} and not archived`);
      if (!c || c.suspended_at || !t) throw missing("That membership");
      if (c.user_id === userId) throw new Problem(400, "You can't join your own page.");
      if (!c.payouts_ready) throw new Problem(400, `${c.name} isn't taking paid members yet.`);
      if (!intervalsFor(c as { quarterly: boolean; yearly: boolean }).includes(input.interval)) throw new Problem(400, "That way of paying isn't offered any more.");
      if (await q.one(sql`select 1 from blocks where user_id = ${c.user_id} and blocked_id = ${userId}`)) throw new Problem(403, "You can't join this creator.");
      await q.run(sql`update memberships set status = 'ended' where user_id = ${userId} and creator_id = ${c.id} and status in ('ending', 'paused') and paid_until <= ${now}`);
      if (await q.one(sql`select 1 from memberships where user_id = ${userId} and creator_id = ${c.id} and status <> 'ended'`)) throw new Problem(409, `You're already a member of ${c.name}.`);

      const price = priceFor(t.price_pence, input.interval, c.yearly_discount);
      const invoiceId = newId(), key = `${invoiceId}-1`;
      await q.run(sql`update profiles set payment_method = ${input.method} where user_id = ${userId}`);
      await q.run(sql`insert into invoices (id, user_id, kind, request_key, period, creator_id, net_pence, vat_pence, method, tries, next_try_at, created_at) values (${invoiceId}, ${userId}, 'join', ${input.key}, ${day(now)}, ${c.id}, ${price}, ${vatOn(price)}, ${input.method}, 1, ${new Date(now.getTime() + LEASE)}, ${now})`);
      await q.run(sql`insert into invoice_lines (invoice_id, creator_id, tier_id, interval, price_pence, label, pence, paid_until) values (${invoiceId}, ${c.id}, ${t.id}, ${input.interval}, ${price}, ${`${t.name}, ${intervalName[input.interval].toLowerCase()}`}, ${price}, ${addMonths(now, monthsIn[input.interval])})`);
      await q.run(sql`insert into payment_attempts (key, invoice_id, pence, present, created_at) values (${key}, ${invoiceId}, ${price + vatOn(price)}, true, ${now})`);
      return { invoiceId, key, pence: price + vatOn(price) };
    });
  } catch (err) {
    if (isConflict(err)) throw new Problem(409, "Your payment is already going through. Check your memberships in a minute.");
    throw err;
  }
  if (!start.key) return start.status === "open" ? recheck(start.invoiceId, now) : { invoiceId: start.invoiceId, status: start.status! };
  const result = await payments.charge({ key: start.key, userId, pence: start.pence!, method: input.method, token: input.token, present: true });
  return finish(start.invoiceId, start.key, result, now);
}

export async function finish(invoiceId: string, key: string, result: ChargeResult, now: Date): Promise<Paid> {
  const status = await settle(key, result, now);
  return { invoiceId, status, ...(result.status === "action" ? { secret: result.secret } : {}), ...(result.status === "processing" ? { waiting: true } : {}), ...(result.status === "failed" ? { reason: result.reason } : {}) };
}

/** Asks what happened to a payment that hasn't been answered. `giveUp` cancels one still waiting to be approved. */
export async function recheck(invoiceId: string, now = new Date(), giveUp = false): Promise<Paid> {
  const a = await db.one(sql`select a.*, i.user_id, i.method from payment_attempts a join invoices i on i.id = a.invoice_id where i.id = ${invoiceId} and a.status = 'pending'`);
  if (!a) return { invoiceId, status: (await db.one(sql`select status from invoices where id = ${invoiceId}`))?.status ?? "failed" };
  return finish(invoiceId, a.key, await payments.check({ key: a.key, userId: a.user_id, pence: a.pence, method: a.method, present: a.present, start: false, giveUp }), now);
}

/** Pays an overdue bill now, with the person there to approve it if their bank asks. */
export async function payNow(userId: string, invoiceId: string, now = new Date()): Promise<Paid> {
  const key = `${invoiceId}-now-${newId()}`;
  const c = await tx(async (q) => {
    await lockFan(q, userId);
    const inv = await q.one(sql`select i.*, p.payment_method from invoices i join profiles p on p.user_id = i.user_id where i.id = ${invoiceId} and i.user_id = ${userId} for update of i`);
    if (!inv) throw missing("That bill");
    if (inv.status !== "open" || inv.kind !== "renewal") throw new Problem(409, "That bill doesn't need paying.");
    if (await renewalsPaused(q)) throw new Problem(503, "Payments are paused while we check something. Try again later.");
    if (inv.tries === 0 || (await q.one(sql`select 1 from payment_attempts where invoice_id = ${invoiceId} and status = 'pending'`))) throw new Problem(409, "This payment is already being checked. Look again in a few minutes.");
    const pence = inv.net_pence + inv.vat_pence;
    await q.run(sql`update invoices set method = ${inv.payment_method}, next_try_at = ${new Date(now.getTime() + LEASE)} where id = ${invoiceId}`);
    await q.run(sql`insert into payment_attempts (key, invoice_id, pence, present, created_at) values (${key}, ${invoiceId}, ${pence}, true, ${now})`);
    return { pence, method: inv.payment_method as PaymentMethod };
  });
  return finish(invoiceId, key, await payments.charge({ key, userId, ...c, present: true }), now);
}

/** Tries unpaid bills again soon, for someone who has just changed their card. */
export const retrySoon = (userId: string, now = new Date()) => db.run(sql`update invoices i set next_try_at = ${now} where user_id = ${userId} and status = 'open' and tries > 0 and not exists (select 1 from payment_attempts a where a.invoice_id = i.id and a.status = 'pending')`);

/** Closes unpaid bills for an account that's going away, so it can never be charged again. */
export async function dropBills(q: Db, userId: string, force = false) {
  await lockFan(q, userId);
  if (!force && (await q.one(sql`select 1 from payment_attempts a join invoices i on i.id = a.invoice_id where i.user_id = ${userId} and i.status = 'open' and a.status = 'pending'`))) throw new Problem(409, "A payment on this account is still going through. Try again once it has finished.");
  await q.run(sql`update invoices set status = 'failed', next_try_at = null where user_id = ${userId} and status = 'open' and not exists (select 1 from payment_attempts a where a.invoice_id = invoices.id and a.status = 'pending')`);
  await q.run(sql`update memberships set status = 'ended' where user_id = ${userId} and status = 'past_due'`);
}

/** Records the outcome of one attempt. Safe to call more than once. */
export async function settle(key: string, result: ChargeResult, now: Date): Promise<string> {
  const owner = await db.one(sql`select i.user_id from invoices i join payment_attempts a on a.invoice_id = i.id where a.key = ${key}`);
  if (!owner) throw new Error(`No payment attempt ${key}`);
  return tx(async (q) => {
    await lockFan(q, owner.user_id);
    const inv = await q.one(sql`select i.* from invoices i join payment_attempts a on a.invoice_id = i.id where a.key = ${key} for update of i`);
    const attempt = await q.one(sql`select * from payment_attempts where key = ${key}`);
    if (!inv || !attempt) throw new Error(`No payment attempt ${key}`);
    if (attempt.status !== "pending" || result.status === "unknown") return inv.status;
    if (result.status === "action" || result.status === "processing") {
      await q.run(sql`update invoices set next_try_at = ${new Date(now.getTime() + (result.status === "action" ? APPROVE : BANK))} where id = ${inv.id}`);
      return inv.status;
    }
    await q.run(sql`update payment_attempts set status = ${result.status}, reference = ${result.reference} where key = ${key}`);
    if (result.status === "succeeded" && result.feePence !== undefined) {
      await q.run(sql`update invoices set fee_pence = ${result.feePence} where id = ${inv.id}`);
      inv.fee_pence = result.feePence;
    }
    return result.status === "succeeded" ? paid(q, inv, now) : declined(q, inv, now, attempt.present);
  });
}

async function paid(q: Db, inv: Row, now: Date) {
  const lines = await q.all(sql`select l.*, c.name as creator_name, c.user_id as owner_id, t.name as tier_name from invoice_lines l join creators c on c.id = l.creator_id left join tiers t on t.id = l.tier_id where l.invoice_id = ${inv.id} order by l.id`);
  await q.run(sql`update invoices set status = 'paid', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
  await post(q, "charge", chargeEntries(inv, lines), now, inv.id);
  const total = moneyExact(inv.net_pence + inv.vat_pence), href = `/memberships/bills/${inv.id}`;
  if (inv.kind === "order") await orders.paidFor(q, inv, now);
  else if (inv.kind === "join") {
    const l = lines[0], id = newId();
    await q.run(sql`insert into memberships (id, user_id, creator_id, tier_id, interval, price_pence, started_at, paid_until, status) values (${id}, ${inv.user_id}, ${l.creator_id}, ${l.tier_id}, ${l.interval}, ${l.price_pence}, ${now}, ${l.paid_until}, 'active')`);
    await q.run(sql`update invoice_lines set membership_id = ${id} where id = ${l.id}`);
    await q.run(sql`insert into follows (user_id, creator_id) values (${inv.user_id}, ${l.creator_id}) on conflict do nothing`);
    const p = (await q.one(sql`select billing_day, next_bill_on from profiles where user_id = ${inv.user_id}`))!;
    if (!p.next_bill_on) await q.run(sql`update profiles set next_bill_on = ${day(nextBillDate(now, p.billing_day))} where user_id = ${inv.user_id}`);
    const who = await q.one(sql`select name from "user" where id = ${inv.user_id}`);
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `You joined ${l.creator_name}. Paid ${total}`, href, email: `You joined ${l.creator_name} on ${l.tier_name}, and paid ${total} including VAT.\n\nIt renews until you cancel. You can cancel online at any time from your memberships page. You have ${coolingOffDays} days to change your mind and get a refund.` });
    await tell(q, l.owner_id, { type: "member", topic: "comments", text: `${who?.name} joined ${l.tier_name}`, href: "/studio/members" });
  } else {
    for (const l of lines) {
      await q.run(sql`update memberships set tier_id = ${l.tier_id}, interval = ${l.interval}, price_pence = ${l.price_pence}, next = null, paid_until = ${l.paid_until}, status = case when status = 'past_due' then 'active' else status end where id = ${l.membership_id}`);
    }
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `Your bill was paid: ${total}`, href });
  }
  return "paid";
}

async function declined(q: Db, inv: Row, now: Date, present = false) {
  const total = moneyExact(inv.net_pence + inv.vat_pence);
  const wait = inv.kind === "renewal" ? retryDays[inv.tries - 1] : undefined;
  if (inv.kind !== "renewal") {
    await q.run(sql`update invoices set status = 'failed', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
    return "failed";
  }
  if (wait === undefined) {
    await q.run(sql`update invoices set status = 'failed', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
    await q.run(sql`update memberships set status = 'ended' where status in ('past_due', 'active') and id in (select membership_id from invoice_lines where invoice_id = ${inv.id})`);
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: "Your memberships have ended", href: "/memberships", email: `We couldn't take your payment of ${total} after several tries, so those memberships have ended. You won't be charged. You can join again at any time.` });
    return "failed";
  }
  // Banks can take days to say no, so the planned date may already have gone.
  const again = new Date(Math.max(plusDays(inv.created_at, wait).getTime(), plusDays(now, 1).getTime()));
  await q.run(sql`update invoices set next_try_at = ${again} where id = ${inv.id}`);
  await q.run(sql`update memberships set status = 'past_due' where status = 'active' and id in (select membership_id from invoice_lines where invoice_id = ${inv.id})`);
  if (present) return "open"; // they were there, so the page has already told them
  await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `Your payment of ${total} didn't go through`, href: "/memberships", email: `We'll try again on ${fullDate(again)}. Your memberships stay open until then. You can pay it now from your memberships page, or change your card in Settings.` });
  return "open";
}

/** Makes one combined bill for one fan whose billing day has come. Returns false when nobody is due. */
async function makeNextBill(now: Date) {
  return tx(async (q) => {
    const p = await q.one(sql`select * from profiles where next_bill_on <= ${day(now)} and deleted_at is null and suspended_at is null order by next_bill_on limit 1 for update skip locked`);
    if (!p) return false;
    // After a pause or an outage only the current period is billed, never the missed ones.
    let date = dated(p.next_bill_on);
    for (let next = addMonths(date, 1, p.billing_day); next <= now; next = addMonths(date, 1, p.billing_day)) date = next;
    await q.run(sql`update profiles set next_bill_on = ${day(addMonths(date, 1, p.billing_day))} where user_id = ${p.user_id}`);
    const rows = await q.all(sql`select m.* from memberships m join creators c on c.id = m.creator_id where m.user_id = ${p.user_id} and m.status = 'active' and c.closed_at is null order by m.started_at for update of m`);
    if (!rows.length) return true;
    const bill = billOn(date, rows.map(toMembership), p.billing_day);
    if (!bill.lines.length) return true;
    const id = newId();
    await q.run(sql`insert into invoices (id, user_id, kind, period, net_pence, vat_pence, method, next_try_at, created_at) values (${id}, ${p.user_id}, 'renewal', ${day(date)}, ${bill.netPence}, ${vatOn(bill.netPence)}, ${p.payment_method}, ${now}, ${now})`);
    for (const l of bill.lines) {
      const m = l.membership, tierId = m.next?.tierId ?? m.tierId, interval = m.next?.interval ?? m.interval;
      const t = (await q.one(sql`select name from tiers where id = ${tierId}`))!;
      const label = `${t.name}, ${intervalName[interval].toLowerCase()}${l.creditPence ? `, less ${moneyExact(l.creditPence)} already paid` : ""}`;
      await q.run(sql`insert into invoice_lines (invoice_id, creator_id, membership_id, tier_id, interval, price_pence, label, pence, paid_until) values (${id}, ${m.creatorId}, ${m.id}, ${tierId}, ${interval}, ${m.next?.pricePence ?? m.pricePence}, ${label}, ${l.pence}, ${addMonths(date, monthsIn[interval], p.billing_day)})`);
    }
    return true;
  });
}

/** Tries one unpaid bill, or finds out what happened to a charge that never replied. */
async function tryNextPayment(now: Date) {
  const job = await tx(async (q) => {
    const inv = await q.one(sql`select * from invoices where status = 'open' and next_try_at <= ${now} order by next_try_at limit 1 for update skip locked`);
    if (!inv) return null;
    await q.run(sql`update invoices set next_try_at = ${new Date(now.getTime() + LEASE)} where id = ${inv.id}`);
    const waiting = await q.one(sql`select key, present, created_at from payment_attempts where invoice_id = ${inv.id} and status = 'pending'`);
    if (waiting) return { key: waiting.key as string, inv, waiting };
    if (inv.net_pence === 0) return { key: null, inv };
    const { payment_method: method, gone } = (await q.one(sql`select payment_method, (suspended_at is not null or deleted_at is not null) as gone from profiles where user_id = ${inv.user_id}`))!;
    if (gone) {
      // Never start a charge for an account that's been closed or suspended.
      await q.run(sql`update invoices set status = 'failed', next_try_at = null where id = ${inv.id}`);
      return { key: null, inv, skip: true };
    }
    const tries = inv.tries + 1, key = `${inv.id}-${tries}`;
    await q.run(sql`update invoices set tries = ${tries}, method = ${method} where id = ${inv.id}`);
    await q.run(sql`insert into payment_attempts (key, invoice_id, pence, created_at) values (${key}, ${inv.id}, ${inv.net_pence + inv.vat_pence}, ${now})`);
    return { key, inv: { ...inv, method } as Row };
  });
  if (!job) return false;
  if (job.skip) return true;
  if (job.key) {
    const c = { key: job.key, userId: job.inv.user_id as string, pence: job.inv.net_pence + job.inv.vat_pence, method: job.inv.method as PaymentMethod };
    const result = await (job.waiting ? payments.check({ ...c, present: job.waiting.present, start: true, giveUp: now.getTime() - job.waiting.created_at.getTime() >= APPROVE }) : payments.charge(c));
    await settle(job.key, result, now);
  } else await tx(async (q) => {
    // Credit covers the whole bill, so there's nothing to charge.
    await lockFan(q, job.inv.user_id);
    const inv = await q.one(sql`select * from invoices where id = ${job.inv.id} and status = 'open' for update`);
    if (inv) await paid(q, inv, now);
  });
  return true;
}

/** Emails a reminder before longer plans renew, and every six months for monthly ones. */
export async function remind(now = new Date()) {
  const due = await db.all(sql`select m.*, c.name as creator_name from memberships m join creators c on c.id = m.creator_id where m.status = 'active' and (
    (m.interval <> 'month' and m.paid_until between ${now} and ${plusDays(now, 14)} and (m.reminded_at is null or m.reminded_at < ${plusDays(now, -20)}))
    or (m.interval = 'month' and coalesce(m.reminded_at, m.started_at) < ${addMonths(now, -6)}::timestamptz + interval '14 days'))`);
  for (const m of due) await tx(async (q) => {
    const price = m.next?.pricePence ?? m.price_pence;
    if (!(await q.run(sql`update memberships set reminded_at = ${now} where id = ${m.id} and reminded_at is not distinct from ${m.reminded_at}`))) return;
    await tell(q, m.user_id, { type: "billing", topic: "billing", always: true, text: `Reminder: your ${m.creator_name} membership is due to renew`, href: "/memberships", email: `Your ${m.creator_name} membership renews automatically at ${moneyExact(price + vatOn(price))}, including VAT. ${m.interval === "month" ? "You pay monthly." : `It's paid up to ${fullDate(m.paid_until)}.`}\n\nIf you want to keep it, you don't need to do anything. If not, you can cancel online before then.` });
  });
  return due.length;
}

export async function runBilling(now = new Date()) {
  await db.run(sql`update memberships set status = 'ended' where status = 'ending' and paid_until <= ${now}`);
  if (await renewalsPaused()) {
    // Still find out about charges already sent, but start no new ones.
    const waiting = await db.all(sql`select a.key, a.pence, a.present, a.created_at, i.user_id, i.method from payment_attempts a join invoices i on i.id = a.invoice_id where a.status = 'pending' and i.next_try_at <= ${now}`);
    for (const w of waiting) await settle(w.key, await payments.check({ key: w.key, userId: w.user_id, pence: w.pence, method: w.method, present: w.present, start: false, giveUp: now.getTime() - w.created_at.getTime() >= APPROVE }), now);
    return;
  }
  while (await makeNextBill(now));
  while (await tryNextPayment(now));
}

/** Pays creators what they earned up to the end of last month. */
export async function runPayouts(now = new Date()) {
  if (now.getUTCDate() < payoutDay) return 0;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), month = day(addMonths(start, -1));
  // Small amounts wait for a later month, unless the creator has left. Then they get whatever is owed.
  // One still being sent holds up the next, so the same money is never counted twice.
  await db.run(sql`insert into payouts (creator_id, month, pence, status) select e.creator_id, ${month}, -sum(e.pence), 'sending' from ledger_entries e join creators c on c.id = e.creator_id join profiles p on p.user_id = c.user_id
    where e.account = 'creator' and e.at < ${start} and c.payouts_ready and p.suspended_at is null and (${payments.mode} = 'test' or c.stripe_account is not null)
      and not exists (select 1 from payouts x where x.creator_id = e.creator_id and (x.month = ${month} or x.status = 'sending')) group by e.creator_id, c.closed_at having -sum(e.pence) >= case when c.closed_at is null then ${minPayoutPence}::int else 1 end on conflict do nothing`);
  let sent = 0;
  for (const p of await db.all(sql`select x.*, to_char(x.month, 'YYYY-MM') as label, c.name from payouts x join creators c on c.id = x.creator_id where x.status = 'sending'`)) {
    let reference: string;
    try { reference = await payments.payout({ key: `payout-${p.creator_id}-${p.label}`, tries: p.tries, creatorId: p.creator_id, pence: p.pence }); } catch (err) {
      console.error(`Payout to ${p.creator_id} failed`, err instanceof Error ? err.message : err);
      if (refused(err)) await tx(async (q) => {
        await q.run(sql`update payouts set tries = tries + 1 where creator_id = ${p.creator_id} and month = ${p.month}`);
        if (p.tries === 0) await tellStaff(q, `A payout to ${p.name} didn't go through`, `Stripe refused to send ${moneyExact(p.pence)}: ${(err as Error).message}\n\nWe'll keep trying every hour. If the balance is too low, add money in Stripe.`);
      });
      continue;
    }
    await tx(async (q) => {
      if (!(await q.run(sql`update payouts set status = 'paid', paid_at = ${now}, reference = ${reference} where creator_id = ${p.creator_id} and month = ${p.month} and status = 'sending'`))) return;
      await post(q, "payout", [{ account: "creator", creatorId: p.creator_id, pence: p.pence }, { account: "cash", pence: -p.pence }], now);
      sent += 1;
    });
  }
  return sent;
}

/** What to post to undo a paid bill. Creators give back their share. The site keeps the card cost, because Stripe doesn't return it. */
async function undo(q: Db, inv: Row): Promise<Entry[]> {
  if (inv.kind === "order") {
    // A commission may be held, released or partly refunded, so this reverses whatever has been posted so far.
    const sofar = await q.all(sql`select account, creator_id, sum(pence) as pence from ledger_entries where invoice_id = ${inv.id} and kind <> 'dispute' group by 1, 2`);
    const cost = inv.fee_pence ?? processingFee(inv.net_pence + inv.vat_pence);
    return [...sofar.map((e): Entry => ({ account: e.account, creatorId: e.creator_id ?? undefined, pence: -e.pence })), { account: "platform", pence: cost }, { account: "processing", pence: -cost }];
  }
  const lines = await q.all(sql`select * from invoice_lines where invoice_id = ${inv.id} order by id`);
  const entries = chargeEntries(inv, lines).map((e) => ({ ...e, pence: -e.pence }));
  const fee = entries.filter((e) => e.account === "processing").reduce((t, e) => t + e.pence, 0);
  return [...entries, { account: "platform", pence: fee }, { account: "processing", pence: -fee }];
}
const endPaidFor = (q: Db, invoiceId: string, now: Date) => q.run(sql`update memberships m set status = 'ended', paid_until = ${now} from invoice_lines l where l.invoice_id = ${invoiceId} and m.id = l.membership_id and m.paid_until = l.paid_until and m.status <> 'ended'`);

/** Gives the whole bill back and ends whatever it was paying for. The site absorbs the card fee. */
export async function refund(invoiceId: string, now = new Date()) {
  const a = await db.one(sql`select a.key, a.reference from payment_attempts a join invoices i on i.id = a.invoice_id where i.id = ${invoiceId} and i.status = 'paid' and a.status = 'succeeded'`);
  if (!a) throw new Problem(409, "Only a paid bill can be refunded.");
  const old = (await db.one(sql`select refund_pence from invoices where id = ${invoiceId}`))!.refund_pence;
  await db.run(sql`update invoices set refund_pence = net_pence + vat_pence where id = ${invoiceId}`); // so Stripe's message about this isn't a surprise
  try { await payments.refund(a.key, a.reference); } catch (err) { await db.run(sql`update invoices set refund_pence = ${old} where id = ${invoiceId} and status = 'paid'`); throw err; }
  await refunded(invoiceId, now);
}
/** Records money that has gone back. Safe to call more than once. */
export async function refunded(invoiceId: string, now = new Date()) {
  const owner = await db.one(sql`select user_id from invoices where id = ${invoiceId}`);
  if (owner) await tx(async (q) => {
    await lockFan(q, owner.user_id);
    const inv = await q.one(sql`select * from invoices where id = ${invoiceId} for update`);
    if (inv?.status !== "paid") return;
    const entries = await undo(q, inv), back = -entries.filter((e) => e.account === "cash").reduce((t, e) => t + e.pence, 0);
    await post(q, "refund", entries, now, invoiceId);
    await q.run(sql`update invoices set status = 'refunded', refund_pence = net_pence + vat_pence where id = ${invoiceId}`);
    await endPaidFor(q, invoiceId, now);
    if (inv.order_id) await orders.takenBack(q, inv, now);
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `We refunded ${moneyExact(back)}`, href: `/memberships/bills/${invoiceId}` });
  });
}

export interface Dispute { id: string; invoiceId: string; pence: number; feePence: number; status: "open" | "won" | "lost"; replyBy?: Date | null }
/** Records a payment someone has asked their bank to take back. The bank takes the money straight away and returns it if we win. */
export async function disputed(d: Dispute, now = new Date()) {
  const owner = await db.one(sql`select user_id from invoices where id = ${d.invoiceId}`);
  if (owner) await tx(async (q) => {
    await lockFan(q, owner.user_id);
    const inv = (await q.one(sql`select * from invoices where id = ${d.invoiceId} for update`))!, total = moneyExact(d.pence);
    let old = await q.one(sql`select * from disputes where id = ${d.id} for update`);
    if (!old) {
      // If we'd already refunded it, the site is out of pocket and the creators have already given back their share.
      const entries: Entry[] = inv.status === "paid" ? await undo(q, inv) : [{ account: "cash", pence: -d.pence }, { account: "platform", pence: d.pence }];
      await post(q, "dispute", entries, now, inv.id);
      await post(q, "dispute", [{ account: "platform", pence: d.feePence }, { account: "cash", pence: -d.feePence }], now, inv.id);
      await q.run(sql`insert into disputes (id, invoice_id, pence, fee_pence, status, entries, created_at) values (${d.id}, ${inv.id}, ${d.pence}, ${d.feePence}, 'open', ${json(entries)}, ${now})`);
      if (inv.status === "paid") { await q.run(sql`update invoices set status = 'disputed' where id = ${inv.id}`); await endPaidFor(q, inv.id, now); }
      if (inv.order_id) await orders.disputeChanged(q, inv.order_id, "open", now);
      await tellStaff(q, `A payment of ${total} was disputed`, `Someone asked their bank to take back ${total}. ${inv.order_id ? "It was for a commission, which is on hold until the bank decides." : "The membership it paid for has ended."}${d.replyBy && d.status === "open" ? `\n\nReply in the Stripe dashboard by ${fullDate(d.replyBy)}, or accept it there.` : ""}`);
      old = { status: "open", entries };
    }
    if (old.status !== "open" || d.status === "open") return;
    await q.run(sql`update disputes set status = ${d.status} where id = ${d.id}`);
    if (d.status === "won") {
      await post(q, "dispute", (old.entries as Entry[]).map((e) => ({ ...e, pence: -e.pence })), now, inv.id);
      await q.run(sql`update invoices set status = 'paid' where id = ${inv.id} and status = 'disputed'`);
    }
    if (inv.order_id) await orders.disputeChanged(q, inv.order_id, d.status, now);
    await tellStaff(q, `We ${d.status} a dispute over ${total}`);
  });
}

export async function changePlan(userId: string, id: string, tierId: string, interval: Interval) {
  await tx(async (q) => {
    await lockFan(q, userId);
    const m = await q.one(sql`select m.*, c.quarterly, c.yearly, c.yearly_discount from memberships m join creators c on c.id = m.creator_id where m.id = ${id} and m.user_id = ${userId} for update of m`);
    if (!m) throw missing("That membership");
    if (m.status !== "active") throw new Problem(409, "Sort out this membership's payment before changing the plan.");
    if (m.tier_id === tierId && m.interval === interval) return void (await q.run(sql`update memberships set next = null where id = ${id}`));
    const t = await q.one(sql`select * from tiers where id = ${tierId} and creator_id = ${m.creator_id} and (not archived or id = ${m.tier_id})`);
    if (!t || !intervalsFor(m as { quarterly: boolean; yearly: boolean }).includes(interval)) throw new Problem(400, "That plan isn't offered any more.");
    await q.run(sql`update memberships set next = ${json({ tierId, interval, pricePence: priceFor(t.price_pence, interval, m.yearly_discount) })} where id = ${id}`);
  });
}

export async function setMembership(userId: string, id: string, to: "active" | "paused" | "ending" | "refund", now = new Date()) {
  if (to === "refund") {
    const inv = await db.one(sql`select i.id from memberships m join invoice_lines l on l.membership_id = m.id join invoices i on i.id = l.invoice_id where m.id = ${id} and m.user_id = ${userId} and m.status <> 'ended' and i.kind = 'join' and i.status = 'paid' and m.paid_until = l.paid_until and m.started_at > ${plusDays(now, -coolingOffDays)}`);
    if (!inv) throw new Problem(409, `Refunds are automatic for ${coolingOffDays} days after joining. You can still cancel.`);
    return refund(inv.id, now);
  }
  await tx(async (q) => {
    await lockFan(q, userId);
    const m = await q.one(sql`select m.*, c.name as creator_name from memberships m join creators c on c.id = m.creator_id where m.id = ${id} and m.user_id = ${userId} and m.status <> 'ended' for update of m`);
    if (!m) throw missing("That membership");
    if (to === "active") {
      if (m.status !== "paused" && m.status !== "ending") return;
      if (m.paid_until <= now) throw new Problem(409, "That membership has run out. Join again to restart it.");
      return void (await q.run(sql`update memberships set status = 'active' where id = ${id}`));
    }
    if (m.status === "past_due") {
      if (to === "paused") throw new Problem(409, "Sort out the payment first, or cancel.");
      // Leaving while a bill is unpaid takes that line off the bill and ends access now.
      const inv = await q.one(sql`select i.* from invoices i join invoice_lines l on l.invoice_id = i.id where i.status = 'open' and l.membership_id = ${id} for update of i`);
      if (inv) {
        if (await q.one(sql`select 1 from payment_attempts where invoice_id = ${inv.id} and status = 'pending'`)) throw new Problem(409, "A payment is being checked. Try again in a few minutes.");
        await q.run(sql`delete from invoice_lines where invoice_id = ${inv.id} and membership_id = ${id}`);
        const net = (await q.one(sql`select coalesce(sum(pence), 0) as n from invoice_lines where invoice_id = ${inv.id}`))!.n;
        await q.run(sql`update invoices set net_pence = ${net}, vat_pence = ${vatOn(net)}, status = ${net ? "open" : "failed"} where id = ${inv.id}`);
      }
      await q.run(sql`update memberships set status = 'ended' where id = ${id}`);
    } else await q.run(sql`update memberships set status = ${to}, next = null where id = ${id}`);
    if (to === "ending") await tell(q, userId, { type: "billing", topic: "billing", always: true, text: `You cancelled ${m.creator_name}`, href: "/memberships", email: m.status === "past_due" ? "That membership has ended and you won't be charged for it." : `You won't be charged again. Your membership stays open until ${fullDate(m.paid_until)}.` });
  });
}

export async function setBillingDay(userId: string, billingDay: number, now = new Date()) {
  await db.run(sql`update profiles set billing_day = ${billingDay}, next_bill_on = case when next_bill_on is null then null else ${day(nextBillDate(now, billingDay))}::date end where user_id = ${userId} and billing_day <> ${billingDay}`);
}

export async function earningsOf(creatorId: string) {
  const rows = await db.all(sql`
    select to_char(e.at at time zone 'UTC', 'YYYY-MM-01') as id,
      -coalesce(sum(pence) filter (where kind in ('charge', 'release')), 0) as gross, coalesce(sum(pence) filter (where kind in ('refund', 'dispute')), 0) as refunds,
      -coalesce(sum(pence) filter (where account = 'creator'), 0) as creator, -coalesce(sum(pence) filter (where account = 'processing'), 0) as processing, -coalesce(sum(pence) filter (where account = 'platform'), 0) as platform,
      (select min(paid_at) from payouts p where p.creator_id = ${creatorId} and p.month >= date_trunc('month', min(e.at) at time zone 'UTC')::date) as payout -- a payout covers every month before it
    from ledger_entries e where creator_id = ${creatorId} and account <> 'held' and kind in ('charge', 'refund', 'dispute', 'release') group by 1 order by 1 desc`);
  return rows.map((r) => ({ id: r.id as string, grossPence: r.gross as number, refundsPence: r.refunds as number, payoutDate: r.payout ? (r.payout as Date).toISOString() : null, split: { creator: r.creator as number, processing: r.processing as number, platform: r.platform as number } }));
}

import { randomUUID } from "node:crypto";
import { coolingOffDays, payoutDay, retryDays } from "@app/shared/config";
import { addMonths, billOn, intervalsFor, monthsIn, nextBillDate, priceFor, splitBill, vatOn } from "@app/shared/billing";
import { fullDate, intervalName, moneyExact } from "@app/shared/format";
import type { Interval, PaymentMethod } from "@app/shared/types";
import { type Db, type Row, db, isConflict, json, newId, sql, tx } from "./db";
import { type ChargeResult, payments } from "./payments";
import { Problem, missing } from "./problem";
import { tell } from "./tell";
import { toMembership } from "./viewer";

/*
 * The renewal system. Each function takes the current time, so a whole year can
 * be run in a test. The order is always: save what we're about to do, call the
 * payment company outside any transaction, then save the result.
 */

const DAY = 86_400_000;
const LEASE = 10 * 60_000; // how long to wait before checking on a charge with no reply
const plusDays = (d: Date, n: number) => new Date(d.getTime() + n * DAY);
const day = (d: Date) => d.toISOString().slice(0, 10);
const dated = (s: string) => new Date(`${s}T00:00:00.000Z`);

export const renewalsPaused = async (q: Db = db) => (await q.one(sql`select value from settings where key = 'renewals_paused'`))?.value === true;

/**
 * Every change to a fan's bills or memberships locks their profile first. One
 * shared order means two changes can wait for each other but never deadlock.
 */
const lockFan = (q: Db, userId: string) => q.one(sql`select 1 from profiles where user_id = ${userId} for update`);

type Entry = { account: "cash" | "creator" | "processing" | "platform" | "vat"; creatorId?: string; pence: number };
async function post(q: Db, kind: "charge" | "refund" | "payout", entries: Entry[], at: Date, invoiceId: string | null = null) {
  const txn = randomUUID();
  for (const e of entries.filter((x) => x.pence !== 0)) {
    await q.run(sql`insert into ledger_entries (txn, kind, account, creator_id, invoice_id, pence, at) values (${txn}, ${kind}, ${e.account}, ${e.creatorId ?? null}, ${invoiceId}, ${e.pence}, ${at})`);
  }
}

/** Money in is positive cash. What we then owe to others is negative, so each payment adds up to zero. */
function chargeEntries(invoice: Row, lines: Row[]): Entry[] {
  const splits = splitBill(lines.map((l) => l.pence));
  return [
    { account: "cash", pence: invoice.net_pence + invoice.vat_pence },
    { account: "vat", pence: -invoice.vat_pence },
    ...lines.flatMap((l, i): Entry[] => (["creator", "processing", "platform"] as const).map((account) => ({ account, creatorId: l.creator_id, pence: -splits[i][account] }))),
  ];
}

export interface JoinInput { creatorId: string; tierId: string; interval: Interval; method: PaymentMethod; key: string }

export async function join(userId: string, input: JoinInput, now = new Date()): Promise<{ invoiceId: string; status: string }> {
  let start: { invoiceId: string; key?: string; pence?: number; status?: string };
  try {
    start = await tx(async (q) => {
      await lockFan(q, userId);
      const again = await q.one(sql`select id, user_id, status from invoices where request_key = ${input.key}`);
      if (again) {
        if (again.user_id !== userId) throw new Problem(409, "Start again from the creator's page.");
        return { invoiceId: again.id, status: again.status };
      }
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
      await q.run(sql`insert into payment_attempts (key, invoice_id, pence, created_at) values (${key}, ${invoiceId}, ${price + vatOn(price)}, ${now})`);
      return { invoiceId, key, pence: price + vatOn(price) };
    });
  } catch (err) {
    if (isConflict(err)) throw new Problem(409, "Your payment is already going through. Check your memberships in a minute.");
    throw err;
  }
  if (!start.key) return { invoiceId: start.invoiceId, status: start.status! };
  const result = await payments.charge({ key: start.key, userId, pence: start.pence!, method: input.method });
  return { invoiceId: start.invoiceId, status: await settle(start.key, result, now) };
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
    await q.run(sql`update payment_attempts set status = ${result.status}, reference = ${result.reference} where key = ${key}`);
    return result.status === "succeeded" ? paid(q, inv, now) : declined(q, inv, now);
  });
}

async function paid(q: Db, inv: Row, now: Date) {
  const lines = await q.all(sql`select l.*, c.name as creator_name, c.user_id as owner_id, t.name as tier_name from invoice_lines l join creators c on c.id = l.creator_id join tiers t on t.id = l.tier_id where l.invoice_id = ${inv.id} order by l.id`);
  await q.run(sql`update invoices set status = 'paid', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
  await post(q, "charge", chargeEntries(inv, lines), now, inv.id);
  const total = moneyExact(inv.net_pence + inv.vat_pence), href = `/memberships/bills/${inv.id}`;
  if (inv.kind === "join") {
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

async function declined(q: Db, inv: Row, now: Date) {
  const total = moneyExact(inv.net_pence + inv.vat_pence);
  const wait = inv.kind === "renewal" ? retryDays[inv.tries - 1] : undefined;
  if (inv.kind === "join") {
    await q.run(sql`update invoices set status = 'failed', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
    return "failed";
  }
  if (wait === undefined) {
    await q.run(sql`update invoices set status = 'failed', settled_at = ${now}, next_try_at = null where id = ${inv.id}`);
    await q.run(sql`update memberships set status = 'ended' where status in ('past_due', 'active') and id in (select membership_id from invoice_lines where invoice_id = ${inv.id})`);
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: "Your memberships have ended", href: "/memberships", email: `We couldn't take your payment of ${total} after several tries, so those memberships have ended. You won't be charged. You can join again at any time.` });
    return "failed";
  }
  const again = plusDays(inv.created_at, wait);
  await q.run(sql`update invoices set next_try_at = ${again} where id = ${inv.id}`);
  await q.run(sql`update memberships set status = 'past_due' where status = 'active' and id in (select membership_id from invoice_lines where invoice_id = ${inv.id})`);
  await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `Your payment of ${total} didn't go through`, href: "/settings?tab=payment", email: `We'll try again on ${fullDate(again)}. Your memberships stay open until then. Check how you pay if you need to change something.` });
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
    const waiting = await q.one(sql`select key from payment_attempts where invoice_id = ${inv.id} and status = 'pending'`);
    if (waiting) return { key: waiting.key as string, inv };
    if (inv.net_pence === 0) return { key: null, inv };
    const method = (await q.one(sql`select payment_method from profiles where user_id = ${inv.user_id}`))!.payment_method;
    const tries = inv.tries + 1, key = `${inv.id}-${tries}`;
    await q.run(sql`update invoices set tries = ${tries}, method = ${method} where id = ${inv.id}`);
    await q.run(sql`insert into payment_attempts (key, invoice_id, pence, created_at) values (${key}, ${inv.id}, ${inv.net_pence + inv.vat_pence}, ${now})`);
    return { key, inv: { ...inv, method } as Row };
  });
  if (!job) return false;
  if (job.key) {
    const result = await payments.charge({ key: job.key, userId: job.inv.user_id, pence: job.inv.net_pence + job.inv.vat_pence, method: job.inv.method });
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
    const waiting = await db.all(sql`select a.key, a.pence, i.user_id, i.method from payment_attempts a join invoices i on i.id = a.invoice_id where a.status = 'pending' and i.next_try_at <= ${now}`);
    for (const w of waiting) await settle(w.key, await payments.charge({ key: w.key, userId: w.user_id, pence: w.pence, method: w.method }), now);
    return;
  }
  while (await makeNextBill(now));
  while (await tryNextPayment(now));
}

/** Pays creators what they earned up to the end of last month. */
export async function runPayouts(now = new Date()) {
  if (now.getUTCDate() < payoutDay) return 0;
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)), month = day(addMonths(start, -1));
  const owed = await db.all(sql`select e.creator_id, -sum(e.pence) as pence from ledger_entries e join creators c on c.id = e.creator_id join profiles p on p.user_id = c.user_id
    where e.account = 'creator' and e.at < ${start} and c.payouts_ready and p.suspended_at is null and not exists (select 1 from payouts x where x.creator_id = e.creator_id and x.month = ${month}) group by e.creator_id having -sum(e.pence) > 0`);
  for (const o of owed) await tx(async (q) => {
    if (!(await q.run(sql`insert into payouts (creator_id, month, pence, paid_at) values (${o.creator_id}, ${month}, ${o.pence}, ${now}) on conflict do nothing`))) return;
    await post(q, "payout", [{ account: "creator", creatorId: o.creator_id, pence: o.pence }, { account: "cash", pence: -o.pence }], now);
  });
  return owed.length;
}

/** Gives the whole bill back and ends whatever it was paying for. The site absorbs the card fee. */
export async function refund(invoiceId: string, now = new Date()) {
  const a = await db.one(sql`select a.key, i.user_id from payment_attempts a join invoices i on i.id = a.invoice_id where i.id = ${invoiceId} and i.status = 'paid' and a.status = 'succeeded'`);
  if (!a) throw new Problem(409, "Only a paid bill can be refunded.");
  await payments.refund(a.key);
  await tx(async (q) => {
    await lockFan(q, a.user_id);
    const inv = await q.one(sql`select * from invoices where id = ${invoiceId} for update`);
    if (inv?.status !== "paid") return;
    const lines = await q.all(sql`select * from invoice_lines where invoice_id = ${invoiceId} order by id`);
    const entries = chargeEntries(inv, lines).map((e) => ({ ...e, pence: -e.pence }));
    const fee = entries.filter((e) => e.account === "processing").reduce((t, e) => t + e.pence, 0);
    await post(q, "refund", [...entries, { account: "platform", pence: fee }, { account: "processing", pence: -fee }], now, invoiceId);
    await q.run(sql`update invoices set status = 'refunded' where id = ${invoiceId}`);
    await q.run(sql`update memberships m set status = 'ended', paid_until = ${now} from invoice_lines l where l.invoice_id = ${invoiceId} and m.id = l.membership_id and m.paid_until = l.paid_until and m.status <> 'ended'`);
    await tell(q, inv.user_id, { type: "billing", topic: "billing", always: true, text: `We refunded ${moneyExact(inv.net_pence + inv.vat_pence)}`, href: `/memberships/bills/${invoiceId}` });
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
      -coalesce(sum(pence) filter (where kind = 'charge'), 0) as gross, coalesce(sum(pence) filter (where kind = 'refund'), 0) as refunds,
      -coalesce(sum(pence) filter (where account = 'creator'), 0) as creator, -coalesce(sum(pence) filter (where account = 'processing'), 0) as processing, -coalesce(sum(pence) filter (where account = 'platform'), 0) as platform,
      (select paid_at from payouts p where p.creator_id = ${creatorId} and p.month = date_trunc('month', min(e.at) at time zone 'UTC')::date) as payout
    from ledger_entries e where creator_id = ${creatorId} and kind in ('charge', 'refund') group by 1 order by 1 desc`);
  return rows.map((r) => ({ id: r.id as string, grossPence: r.gross as number, refundsPence: r.refunds as number, payoutDate: r.payout ? (r.payout as Date).toISOString() : null, split: { creator: r.creator as number, processing: r.processing as number, platform: r.platform as number } }));
}

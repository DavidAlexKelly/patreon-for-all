import { hasPaidAccess } from "@app/shared/access";
import { splitBill, vatOn, withVat } from "@app/shared/billing";
import { commissionRules as rules } from "@app/shared/config";
import { fullDate, moneyExact, plural } from "@app/shared/format";
import type { OrderEvent, PaymentMethod } from "@app/shared/types";
import { type Paid, finish, lockFan, plusDays, post, recheck, renewalsPaused } from "./billing";
import { type Db, type Row, db, isConflict, json, newId, sql, tx } from "./db";
import { payments } from "./payments";
import { Problem, missing } from "./problem";
import { ping, tell, tellStaff } from "./tell";
import type { Viewer } from "./viewer";

/*
 * Commissions. The steps are: requested, quoted, paid, delivered, done.
 *
 * The client pays in full at the start. The money is recorded as "held" and only
 * becomes the creator's when the work is approved, so payouts never include work
 * that might still be refunded. Like billing, functions take the current time.
 */

export type Side = "client" | "creator" | "staff";
const working = ["paid", "delivered", "problem"];
const href = (id: string) => `/commissions/${id}`;
const total = (o: Row) => withVat(o.price_pence);

/** Paying members right now. The rule for taking commissions counts these, not free members. */
export const payingMembers = async (creatorId: string, q: Db = db) => (await q.one(sql`select count(*) as n from memberships where creator_id = ${creatorId} and (status in ('active', 'past_due') or (status in ('ending', 'paused') and paid_until > now()))`))!.n as number;
const activeJobs = async (creatorId: string, q: Db = db) => (await q.one(sql`select count(*) as n from orders where creator_id = ${creatorId} and status = any(${working})`))!.n as number;
export async function stateOf(c: { id: string; commissionsOpen: boolean; commissionSlots: number; payoutsReady: boolean }, q: Db = db) {
  if (!c.commissionsOpen || !c.payoutsReady || !(await q.one(sql`select 1 from offers where creator_id = ${c.id} and not closed limit 1`))) return "closed" as const;
  if ((await payingMembers(c.id, q)) < rules.minMembers) return "few_members" as const;
  return (await activeJobs(c.id, q)) >= c.commissionSlots ? ("full" as const) : ("open" as const);
}

const orderSelect = sql`select o.*, c.name as creator_name, c.user_id as owner_id, c.slug, u.name as client_name, i.id as bill_id, i.status as bill_status from orders o join creators c on c.id = o.creator_id join "user" u on u.id = o.user_id
  left join invoices i on i.order_id = o.id and i.status in ('open', 'paid', 'disputed', 'refunded')`;
export const listOrders = (where: ReturnType<typeof sql>, limit = 300) => db.all(sql`${orderSelect} where ${where} order by o.changed_at desc limit ${limit}`);
const sideOf = (o: Row, v: Viewer): Side | null => (o.user_id === v.id ? "client" : o.owner_id === v.id ? "creator" : v.role === "admin" ? "staff" : null);

/** Loads a commission for someone allowed to see it. To anyone else it doesn't exist. */
export async function openOrder(v: Viewer, id: string) {
  const o = await db.one(sql`${orderSelect} where o.id = ${id}`), side = o && sideOf(o, v);
  if (!o || !side) throw missing("That commission");
  return { o, side };
}
export const eventsOf = async (id: string): Promise<OrderEvent[]> => (await db.all(sql`select e.*, (select coalesce(json_agg(json_build_object('id', f.id, 'name', f.name, 'size', f.size, 'image', coalesce(f.type like 'image/%', false)) order by f.created_at, f.id), '[]') from files f where f.event_id = e.id) as files from order_events e where e.order_id = ${id} order by e.created_at, e.id limit 1000`))
  .map((e) => ({ id: e.id, from: e.from_id, kind: e.kind, text: e.text, at: e.created_at.toISOString(), files: e.files }));

async function say(q: Db, orderId: string, kind: OrderEvent["kind"], text: string, from: string | null = null, files: string[] = []) {
  const id = newId();
  await q.run(sql`insert into order_events (id, order_id, from_id, kind, text) values (${id}, ${orderId}, ${from}, ${kind}, ${text})`);
  if (files.length) {
    const wanted = [...new Set(files)];
    if ((await q.run(sql`update files set event_id = ${id} where id = any(${wanted}) and user_id = ${from} and event_id is null and status = 'ready'`)) !== wanted.length) throw new Problem(400, "One of those files didn't finish uploading. Remove it and add it again.");
  }
}
/** Tells one side something important, by email too. */
const inform = async (q: Db, o: Row, to: "client" | "creator", text: string, email?: string) => {
  const user = to === "client" ? o.user_id : o.owner_id;
  await tell(q, user, { type: "order", topic: "billing", always: true, text, email, href: href(o.id) });
  await ping(q, user, "order", o.id);
};

/** Changes one commission. The row is locked, so two people pressing buttons at once can't both win. */
async function change(v: Viewer, id: string, who: Side[], from: string[], run: (q: Db, o: Row, side: Side) => Promise<void>, now: Date) {
  const { side, o: seen } = await openOrder(v, id);
  if (!who.includes(side)) throw new Problem(403, "Only the other person can do that.");
  await tx(async (q) => {
    await lockFan(q, seen.user_id); // the same order as billing, so the two can wait for each other but never deadlock
    const o = (await full(q, id))!;
    if (o.settling) throw new Problem(409, "This commission is being finished. Look again in a minute.");
    if (!from.includes(o.status)) throw new Problem(409, "This commission has moved on. Reload the page to see where it is.");
    if (["requested", "quoted"].includes(o.status) && (await q.one(sql`select 1 from invoices where order_id = ${id} and status = 'open'`))) throw new Problem(409, "A payment is going through. Try again in a few minutes.");
    await run(q, o, side);
    await q.run(sql`update orders set changed_at = ${now} where id = ${id}`);
    await ping(q, side === "client" ? o.owner_id : o.user_id, "order", id);
  });
}

/* Asking and agreeing */

export async function request(v: Viewer, input: { offerId: string; brief: string; files: string[] }, now = new Date()) {
  return tx(async (q) => {
    const f = await q.one(sql`select f.*, c.name as creator_name, c.user_id as owner_id, c.commissions_from, c.commissions_open, c.commission_slots, c.payouts_ready from offers f join creators c on c.id = f.creator_id join profiles p on p.user_id = c.user_id
      where f.id = ${input.offerId} and not f.closed and c.closed_at is null and p.suspended_at is null`);
    if (!f) throw missing("That commission");
    if (f.owner_id === v.id) throw new Problem(400, "You can't commission yourself.");
    await lockFan(q, v.id); // so pressing the button twice can't slip past the limit
    if (await q.one(sql`select 1 from blocks where user_id = ${f.owner_id} and blocked_id = ${v.id}`)) throw new Problem(403, "You can't commission this creator.");
    const state = await stateOf({ id: f.creator_id, commissionsOpen: f.commissions_open, commissionSlots: f.commission_slots, payoutsReady: f.payouts_ready }, q);
    if (state === "full") throw new Problem(409, `${f.creator_name} has as many commissions as they can take. Try again later.`);
    if (state !== "open") throw new Problem(409, `${f.creator_name} isn't taking commissions at the moment.`);
    const m = v.reader(f.creator_id).membership;
    if (f.commissions_from === "members" && !(m && hasPaidAccess(m, now))) throw new Problem(403, `${f.creator_name} only takes commissions from paying members.`);
    const waiting = (await q.one(sql`select count(*) as n from orders where user_id = ${v.id} and creator_id = ${f.creator_id} and status in ('requested', 'quoted')`))!.n;
    if (waiting >= rules.requestsAtOnce) throw new Problem(409, `You already have ${plural(waiting, "request")} waiting with ${f.creator_name}.`);
    const id = newId();
    await q.run(sql`insert into orders (id, creator_id, user_id, offer_id, title, status, price_pence, days, changes, created_at, changed_at) values (${id}, ${f.creator_id}, ${v.id}, ${f.id}, ${f.title}, 'requested', ${f.price_pence}, ${f.days}, ${f.changes}, ${now}, ${now})`);
    await say(q, id, "brief", input.brief, v.id, input.files);
    await inform(q, { id, owner_id: f.owner_id }, "creator", `${v.name} asked for a commission: ${f.title}`, `Read what they'd like, then send a price or say no. The request closes after ${rules.answerDays} days if you don't answer.`);
    return id;
  });
}

export const quote = (v: Viewer, i: { id: string; pricePence: number; days: number; changes: number; note: string }, now = new Date()) => change(v, i.id, ["creator"], ["requested", "quoted"], async (q, o) => {
  await q.run(sql`update orders set status = 'quoted', price_pence = ${i.pricePence}, days = ${i.days}, changes = ${i.changes} where id = ${o.id}`);
  const price = moneyExact(withVat(i.pricePence));
  await say(q, o.id, "quote", [`${price} including VAT. Ready within ${plural(i.days, "day")} of payment, with ${i.changes ? plural(i.changes, "round of changes", "rounds of changes") : "no changes"} included.`, i.note].filter(Boolean).join("\n\n"), v.id);
  await inform(q, o, "client", `${o.creator_name} said yes to your commission, for ${price}`, `${o.title}\n\nPay to get it started. The price stays open for ${rules.answerDays} days. We hold your money until you've approved the work.`);
}, now);

/** Ends a commission nobody has paid for: a no from the creator, or the client changing their mind. */
export const decline = (v: Viewer, i: { id: string; note: string }, now = new Date()) => change(v, i.id, ["client", "creator"], ["requested", "quoted"], async (q, o, side) => {
  await q.run(sql`update orders set status = 'closed' where id = ${o.id}`);
  if (i.note) await say(q, o.id, "message", i.note, v.id);
  await say(q, o.id, "note", side === "creator" ? `${o.creator_name} can't take this one on. Nothing was charged.` : `${o.client_name} withdrew the request.`);
  await inform(q, o, side === "creator" ? "client" : "creator", side === "creator" ? `${o.creator_name} can't take on your commission` : `${o.client_name} withdrew a commission request`, side === "creator" ? "You haven't been charged." : undefined);
}, now);

/* Paying */

export async function pay(userId: string, input: { id: string; pricePence: number; method: PaymentMethod; key: string; token?: string }, now = new Date()): Promise<Paid> {
  let start: { invoiceId: string; key?: string; pence?: number; status?: string };
  try {
    start = await tx(async (q) => {
      await lockFan(q, userId);
      const again = await q.one(sql`select id, user_id, status from invoices where request_key = ${input.key}`);
      if (again) {
        if (again.user_id !== userId) throw new Problem(409, "Start again from the commission's page.");
        return { invoiceId: again.id, status: again.status };
      }
      if (payments.mode === "stripe" && !input.token && !(await q.one(sql`select 1 from profiles where user_id = ${userId} and stripe_method is not null`))) throw new Problem(400, "Enter how you'll pay first.");
      if (await renewalsPaused(q)) throw new Problem(503, "Payments are paused while we check something. Try again later.");
      const o = await q.one(sql`select o.*, c.name as creator_name, c.payouts_ready, c.closed_at, p.suspended_at from orders o join creators c on c.id = o.creator_id join profiles p on p.user_id = c.user_id where o.id = ${input.id} and o.user_id = ${userId} for update of o`);
      if (!o) throw missing("That commission");
      if (o.status !== "quoted") throw new Problem(409, "This commission isn't waiting for payment.");
      if (o.closed_at || o.suspended_at || !o.payouts_ready) throw new Problem(409, `${o.creator_name} can't take payments at the moment.`);
      if (o.price_pence !== input.pricePence) throw new Problem(409, "The price has changed. Reload the page to see the new one.");
      const invoiceId = newId(), key = `${invoiceId}-1`, vat = vatOn(o.price_pence), pence = o.price_pence + vat;
      if (payments.mode === "test") await q.run(sql`update profiles set payment_method = ${input.method} where user_id = ${userId}`);
      await q.run(sql`insert into invoices (id, user_id, kind, request_key, period, creator_id, order_id, net_pence, vat_pence, method, tries, next_try_at, created_at) values (${invoiceId}, ${userId}, 'order', ${input.key}, ${now.toISOString().slice(0, 10)}, ${o.creator_id}, ${o.id}, ${o.price_pence}, ${vat}, ${input.method}, 1, ${new Date(now.getTime() + 10 * 60_000)}, ${now})`);
      await q.run(sql`insert into invoice_lines (invoice_id, creator_id, price_pence, label, pence) values (${invoiceId}, ${o.creator_id}, ${o.price_pence}, ${`Commission: ${o.title}`}, ${o.price_pence})`);
      await q.run(sql`insert into payment_attempts (key, invoice_id, pence, present, created_at) values (${key}, ${invoiceId}, ${pence}, true, ${now})`);
      return { invoiceId, key, pence };
    });
  } catch (err) {
    if (isConflict(err)) throw new Problem(409, "Your payment is already going through. Look again in a minute.");
    throw err;
  }
  if (!start.key) return start.status === "open" ? recheck(start.invoiceId, now) : { invoiceId: start.invoiceId, status: start.status! };
  return finish(start.invoiceId, start.key, await payments.charge({ key: start.key, userId, pence: start.pence!, method: input.method, token: input.token, present: true }), now);
}

const full = (q: Db, id: string) => q.one(sql`select o.*, c.name as creator_name, c.user_id as owner_id, u.name as client_name from orders o join creators c on c.id = o.creator_id join "user" u on u.id = o.user_id where o.id = ${id} for update of o`);

/** Called by billing once the money has arrived. */
export async function paidFor(q: Db, inv: Row, now: Date) {
  const o = (await full(q, inv.order_id))!, due = plusDays(now, o.days), paid = moneyExact(inv.net_pence + inv.vat_pence);
  await q.run(sql`update orders set status = 'paid', paid_at = ${now}, due_at = ${due}, changed_at = ${now}, reminded = false where id = ${o.id}`);
  await say(q, o.id, "note", `Paid ${paid}. We're holding it until the work is approved. Due by ${fullDate(due)}.`);
  await inform(q, o, "client", `You paid ${paid} for a commission from ${o.creator_name}`, `${o.title}\n\nIt's due by ${fullDate(due)}. We hold your money until you approve the work.`);
  await inform(q, o, "creator", `${o.client_name} has paid. You can start: ${o.title}`, `It's due by ${fullDate(due)}. The money is yours once they approve the work.`);
  if (await q.one(sql`select 1 from profiles where user_id = ${o.owner_id} and (suspended_at is not null or deleted_at is not null)`)) await toStaff(q, o, "The creator's account is suspended, so staff will decide what happens next.", now);
}

/* Doing the work */

export const message = async (v: Viewer, i: { id: string; text: string; files: string[] }, now = new Date()) => change(v, i.id, ["client", "creator", "staff"], ["requested", "quoted", ...working], async (q, o, side) => {
  const first = !(await q.one(sql`select 1 from order_events where order_id = ${o.id} and from_id = ${v.id} and created_at > now() - interval '1 hour'`));
  await say(q, o.id, "message", i.text, v.id, i.files);
  for (const to of (["client", "creator"] as const).filter((x) => x !== side)) {
    const user = to === "client" ? o.user_id : o.owner_id;
    if (first) await tell(q, user, { type: "order", topic: "messages", always: side === "staff", text: `${side === "staff" ? "Staff" : v.name} wrote to you about “${o.title}”`, href: href(o.id) });
    await ping(q, user, "order", o.id);
  }
}, now);

export const deliver = (v: Viewer, i: { id: string; text: string; files: string[] }, now = new Date()) => change(v, i.id, ["creator"], ["paid"], async (q, o) => {
  if (!i.files.length && !i.text) throw new Problem(400, "Add the finished work, or say how they'll get it.");
  const by = plusDays(now, rules.reviewDays);
  await say(q, o.id, "delivery", i.text, v.id, i.files);
  await q.run(sql`update orders set status = 'delivered', was_delivered = true, review_by = ${by}, reminded = false where id = ${o.id}`);
  await inform(q, o, "client", `Your commission from ${o.creator_name} is ready`, `${o.title}\n\nHave a look, then approve it or ask for changes. If we don't hear from you by ${fullDate(by)}, it's approved automatically.`);
}, now);

export const askChanges = (v: Viewer, i: { id: string; text: string; files: string[] }, now = new Date()) => change(v, i.id, ["client"], ["delivered"], async (q, o) => {
  if (o.changes_used >= o.changes) throw new Problem(409, "You've used all the changes included. You can still send a message, or report a problem.");
  const due = new Date(Math.max(o.due_at.getTime(), plusDays(now, rules.reviewDays).getTime()));
  await say(q, o.id, "changes", i.text, v.id, i.files);
  await q.run(sql`update orders set status = 'paid', changes_used = changes_used + 1, due_at = ${due}, review_by = null, proposal = null, reminded = false where id = ${o.id}`);
  await inform(q, o, "creator", `${o.client_name} asked for changes to “${o.title}”`, `${i.text}\n\nSend the new version by ${fullDate(due)}.`);
}, now);

/* Ending. Every ending with money in it goes through settle(). */

/** When the creator's share is released. New creators wait longer, in case a client's bank takes the money back. */
async function releaseDate(q: Db, creatorId: string, now: Date) {
  const done = (await q.one(sql`select count(*) as n from orders where creator_id = ${creatorId} and released_at is not null and status = 'done'`))!.n;
  return done < rules.newCreatorJobs ? plusDays(now, rules.newCreatorDays) : now;
}

/**
 * Finishes a commission: `refundPence` goes back to the client and the rest goes
 * to the creator. The decision is saved first, then the refund is sent, then the
 * books are updated. If anything stops halfway, runOrders() picks it up again.
 */
async function decide(q: Db, o: Row, refundPence: number, why: string) {
  if (refundPence < 0 || refundPence > total(o)) throw new Problem(400, `The refund can be up to ${moneyExact(total(o))}.`);
  const inv = await q.one(sql`select status from invoices where order_id = ${o.id} and status in ('paid', 'disputed')`);
  if (inv?.status !== "paid") throw new Problem(409, "The client's bank is deciding about this payment. Nothing can change until they have.");
  await q.run(sql`update orders set settling = ${json({ refundPence, why })}, proposal = null where id = ${o.id}`);
  await q.run(sql`update invoices set refund_pence = ${refundPence} where order_id = ${o.id} and status = 'paid'`);
}

export async function settle(id: string, now = new Date()) {
  const o = await db.one(sql`select o.*, i.id as bill, a.key, a.reference from orders o join invoices i on i.order_id = o.id and i.status = 'paid' join payment_attempts a on a.invoice_id = i.id and a.status = 'succeeded' where o.id = ${id} and o.settling is not null`);
  if (!o) return;
  const back = o.settling.refundPence as number;
  if (back) await payments.refund(o.key, o.reference, back === total(o) ? undefined : back);
  await tx(async (q) => {
    await lockFan(q, o.user_id);
    const inv = await q.one(sql`select * from invoices where id = ${o.bill} for update`), now2 = await full(q, id);
    if (!now2?.settling || inv?.status !== "paid") return;
    const all = back === inv.net_pence + inv.vat_pence, vatBack = all ? inv.vat_pence : Math.round((back * inv.vat_pence) / (inv.net_pence + inv.vat_pence));
    if (back) await post(q, "refund", [
      { account: "cash", pence: -back }, { account: "vat", pence: vatBack }, { account: "held", creatorId: o.creator_id, pence: back - vatBack },
      // Stripe keeps its fee when everything goes back, so the site covers it.
      ...(all ? await feeOf(inv) : []),
    ], now, inv.id);
    if (all) await q.run(sql`update invoices set status = 'refunded' where id = ${inv.id}`);
    const at = all ? null : await releaseDate(q, o.creator_id, now), why = o.settling.why as string;
    await q.run(sql`update orders set status = ${all ? "cancelled" : "done"}, settling = null, refund_pence = ${back}, review_by = null, release_at = ${at}, changed_at = ${now} where id = ${id}`);
    await say(q, id, "note", [why, back ? `${moneyExact(back)} was refunded.` : ""].filter(Boolean).join(" "));
    if (back) await inform(q, now2, "client", `We refunded ${moneyExact(back)} for “${o.title}”`, `It usually takes a few days to reach your account.`);
    await inform(q, now2, "creator", all ? `“${o.title}” was cancelled and refunded` : `“${o.title}” is finished`, all ? why : `${why} Your share ${at! > now ? `joins your earnings on ${fullDate(at!)}` : "has joined your earnings"}, and is paid with your next monthly payout.`);
    if (at && at <= now) await release(q, id, now);
  });
}
const feeOf = async (inv: Row) => { const cost = splitBill([inv.net_pence], inv.fee_pence)[0].processing; return [{ account: "platform" as const, pence: cost }, { account: "processing" as const, pence: -cost }]; };

/** Moves held money into the creator's earnings, less costs. */
async function release(q: Db, id: string, now: Date) {
  const inv = await q.one(sql`select * from invoices where order_id = ${id} and status in ('paid', 'disputed') for update`);
  if (inv?.status === "disputed") return;
  if (inv) {
    const held = -(await q.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries where invoice_id = ${inv.id} and account = 'held'`))!.n as number;
    if (held > 0) {
      const s = splitBill([held], inv.fee_pence ?? splitBill([inv.net_pence])[0].processing)[0], creatorId = inv.creator_id as string;
      await post(q, "release", [{ account: "held", creatorId, pence: held }, ...(["creator", "processing", "platform"] as const).map((account) => ({ account, creatorId, pence: -s[account] }))], now, inv.id);
    }
  }
  await q.run(sql`update orders set released_at = ${now} where id = ${id}`);
}

export async function approve(v: Viewer, i: { id: string }, now = new Date()) {
  await change(v, i.id, ["client"], ["delivered", "problem"], (q, o) => decide(q, o, 0, `${o.client_name} approved the work.`), now);
  await settle(i.id, now);
}

/** Offers to end early. A creator giving everything back, or a client whose work is very late, doesn't need the other to agree. */
export async function propose(v: Viewer, i: { id: string; refundPence: number }, now = new Date()) {
  let decided = false;
  await change(v, i.id, ["client", "creator"], working, async (q, o, side) => {
    const all = i.refundPence === total(o), late = o.status === "paid" && !o.was_delivered && now > plusDays(o.due_at, rules.lateDays);
    if (all && (side === "creator" || late)) {
      await decide(q, o, i.refundPence, side === "creator" ? `${o.creator_name} cancelled the commission.` : `${o.client_name} cancelled because the work was more than ${rules.lateDays} days late.`);
      decided = true;
      return;
    }
    if (i.refundPence < 0 || i.refundPence > total(o)) throw new Problem(400, `The refund can be up to ${moneyExact(total(o))}.`);
    await q.run(sql`update orders set proposal = ${json({ by: side, refundPence: i.refundPence, at: now.toISOString() })} where id = ${o.id}`);
    const name = side === "client" ? o.client_name : o.creator_name, amount = i.refundPence ? `a refund of ${moneyExact(i.refundPence)}` : "no refund";
    await say(q, o.id, "note", `${name} suggested ending this now, with ${amount}.`);
    await inform(q, o, side === "client" ? "creator" : "client", `${name} suggested ending “${o.title}” early`, `They suggest ${amount}. Say yes or no on the commission's page. If nobody answers within ${rules.reviewDays} days, staff will look at it.`);
  }, now);
  if (decided) await settle(i.id, now);
}
export async function answerProposal(v: Viewer, i: { id: string; accept: boolean; refundPence: number }, now = new Date()) {
  let decided = false;
  await change(v, i.id, ["client", "creator"], working, async (q, o, side) => {
    if (!o.proposal || o.proposal.refundPence !== i.refundPence) throw new Problem(409, "That offer has changed. Reload the page to see the latest one.");
    if (o.proposal.by === side && i.accept) throw new Problem(403, "The other person has to agree.");
    if (i.accept) { await decide(q, o, i.refundPence, "You both agreed to end this early."); decided = true; return; }
    await q.run(sql`update orders set proposal = null, review_by = case when status = 'delivered' then greatest(review_by, ${plusDays(now, 2)}) else review_by end where id = ${o.id}`);
    await say(q, o.id, "note", o.proposal.by === side ? "The offer to end early was taken back." : "The offer to end early was turned down.");
    if (o.proposal.by !== side) await inform(q, o, side === "client" ? "creator" : "client", `Your offer to end “${o.title}” early was turned down`, "You can carry on, make another offer, or report a problem so staff can decide.");
  }, now);
  if (decided) await settle(i.id, now);
}

const toStaff = async (q: Db, o: Row, note: string, now: Date) => {
  await q.run(sql`update orders set status = 'problem', review_by = null, changed_at = ${now} where id = ${o.id}`);
  await say(q, o.id, "note", note);
  await tellStaff(q, `A commission needs a decision: ${o.title}`, `${note}\n\nIt's between ${o.client_name} and ${o.creator_name}.`);
};
export const report = (v: Viewer, i: { id: string; text: string }, now = new Date()) => change(v, i.id, ["client", "creator"], ["paid", "delivered"], async (q, o, side) => {
  await say(q, o.id, "problem", i.text, v.id);
  await toStaff(q, o, `${side === "client" ? o.client_name : o.creator_name} reported a problem. Staff will read this page and decide. You can still agree something between you.`, now);
  await inform(q, o, side === "client" ? "creator" : "client", `A problem was reported with “${o.title}”`, "Staff will look at it. Nothing is paid or refunded until then.");
}, now);
export async function staffDecide(v: Viewer, i: { id: string; refundPence: number; note: string }, now = new Date()) {
  await change(v, i.id, ["staff"], working, (q, o) => decide(q, o, i.refundPence, `Staff decided: ${i.note}`), now);
  await settle(i.id, now);
}

/* Things that happen from outside */

/** The whole payment was refunded another way, such as in Stripe's dashboard. */
export async function takenBack(q: Db, inv: Row, now: Date) {
  const o = await full(q, inv.order_id);
  if (!o) return;
  await q.run(sql`update orders set status = 'cancelled', settling = null, proposal = null, review_by = null, release_at = null, refund_pence = ${inv.net_pence + inv.vat_pence}, changed_at = ${now} where id = ${o.id}`);
  await say(q, o.id, "note", "Staff refunded the full payment.");
  await inform(q, o, "creator", `“${o.title}” was cancelled and refunded`);
}
export async function disputeChanged(q: Db, id: string, to: "open" | "won" | "lost", now: Date) {
  const o = await full(q, id);
  if (!o) return;
  const finished = o.status === "done" || o.status === "cancelled";
  if (to === "open") {
    await q.run(sql`update orders set status = ${finished ? o.status : "problem"}, settling = null, proposal = null, review_by = null, changed_at = ${now} where id = ${id}`);
    await say(q, id, "note", "The client asked their bank to take the payment back. Everything is on hold until the bank decides.");
    await inform(q, o, "creator", `The payment for “${o.title}” is being disputed`, "The client asked their bank to take it back. Please stop work until the bank decides. If you've sent anything, keep a copy, because it can help us make your case.");
  } else if (to === "won") {
    // The money is held again, or back in earnings. If the work wasn't finished, staff decide what happens to it.
    if (o.status === "done") await q.run(sql`update orders set released_at = null, release_at = ${now} where id = ${id}`);
    await say(q, id, "note", "The bank decided the payment stands.");
    await inform(q, o, "creator", `The payment for “${o.title}” stands`);
  } else {
    await q.run(sql`update orders set status = ${o.status === "done" ? "done" : "cancelled"}, release_at = null, changed_at = ${now} where id = ${id}`);
    await say(q, id, "note", "The bank gave the client their money back.");
    await inform(q, o, "creator", `The bank took back the payment for “${o.title}”`, "We couldn't win this one, so the money isn't part of your earnings.");
  }
}

/** For an account that's closing. Paid work has to be finished or cancelled first. */
export async function leave(q: Db, userId: string, creatorId?: string) {
  const mine = sql`(user_id = ${userId} or creator_id = ${creatorId ?? null})`;
  if (await q.one(sql`select 1 from orders where ${mine} and status = any(${working})`)) throw new Problem(409, "You have commissions that aren't finished. Finish or cancel them first.");
  if (await q.one(sql`select 1 from orders o join invoices i on i.order_id = o.id where o.creator_id = ${creatorId ?? null} and i.status = 'open'`)) throw new Problem(409, "Someone is paying you for a commission right now. Try again in a few minutes.");
  await q.run(sql`delete from orders where user_id = ${userId} and status in ('requested', 'quoted', 'closed')`);
  for (const o of await q.all(sql`select o.id, o.user_id, o.title, c.name as creator_name from orders o join creators c on c.id = o.creator_id where o.creator_id = ${creatorId ?? null} and o.status in ('requested', 'quoted')`)) {
    await q.run(sql`update orders set status = 'closed' where id = ${o.id}`);
    await inform(q, o, "client", `${o.creator_name} can't take on your commission`, "Their page has closed. You haven't been charged.");
  }
}
/** Stops everything for a suspended account. Staff decide about anything already paid for. */
export async function freeze(q: Db, userId: string, creatorId: string | null, now = new Date()) {
  const mine = sql`(o.user_id = ${userId} or o.creator_id = ${creatorId})`;
  for (const { id } of await q.all(sql`select id from orders o where ${mine} and status in ('paid', 'delivered') and settling is null`)) await toStaff(q, (await full(q, id))!, "One of the accounts was suspended, so staff will decide what happens next.", now);
  await q.run(sql`update orders o set status = 'closed', changed_at = ${now} where ${mine} and status in ('requested', 'quoted') and not exists (select 1 from invoices i where i.order_id = o.id and i.status = 'open')`);
}

/** The background job. Every step can safely run twice. */
export async function runOrders(now = new Date()) {
  const each = async (where: ReturnType<typeof sql>, run: (q: Db, o: Row) => Promise<unknown>) => {
    for (const { id, user_id } of await db.all(sql`select o.id, o.user_id from orders o where ${where} limit 500`)) {
      try {
        await tx(async (q) => { await lockFan(q, user_id); if (await q.one(sql`select 1 from orders o where o.id = ${id} and ${where} for update`)) await run(q, (await full(q, id))!); });
      } catch (err) { console.error(`Commission ${id}`, err); }
    }
  };
  const quiet = sql`o.settling is null and not exists (select 1 from invoices i where i.order_id = o.id and i.status in ('open', 'disputed'))`;
  await each(sql`o.status in ('requested', 'quoted') and o.changed_at <= ${plusDays(now, -rules.answerDays)} and ${quiet}`, async (q, o) => {
    await q.run(sql`update orders set status = 'closed', changed_at = ${now} where id = ${o.id}`);
    await say(q, o.id, "note", "Closed, because nobody answered in time. Nothing was charged.");
    await inform(q, o, o.status === "requested" ? "client" : "creator", o.status === "requested" ? `${o.creator_name} didn't answer your commission request` : `${o.client_name} didn't take up your price for “${o.title}”`, "The request has closed. Nothing was charged.");
  });
  await each(sql`o.status = 'delivered' and not o.reminded and o.review_by <= ${plusDays(now, 2)} and o.review_by > ${now} and ${quiet}`, async (q, o) => {
    await q.run(sql`update orders set reminded = true where id = ${o.id}`);
    await inform(q, o, "client", `Reminder: look at your commission from ${o.creator_name}`, `“${o.title}” is approved automatically on ${fullDate(o.review_by)}. If something isn't right, ask for changes or report a problem before then.`);
  });
  await each(sql`o.status = 'paid' and not o.reminded and o.due_at <= ${now} and ${quiet}`, async (q, o) => {
    await q.run(sql`update orders set reminded = true where id = ${o.id}`);
    await inform(q, o, "creator", `“${o.title}” is due`, `It was due by ${fullDate(o.due_at)}. Send it, or write to ${o.client_name} to say when it's coming.${o.was_delivered ? "" : ` After ${rules.lateDays} days they can cancel for a full refund.`}`);
  });
  await each(sql`o.status in ('paid', 'delivered') and o.proposal is not null and (o.proposal->>'at')::timestamptz <= ${plusDays(now, -rules.reviewDays)} and ${quiet}`, (q, o) => toStaff(q, o, "Nobody answered the offer to end early, so staff will decide.", now));
  await each(sql`o.status in ('paid', 'delivered') and o.paid_at <= ${plusDays(now, -rules.longestDays)} and ${quiet}`, (q, o) => toStaff(q, o, `This has been open for ${rules.longestDays} days, which is as long as we can hold a payment. Staff will decide what happens next.`, now));
  await each(sql`o.status = 'delivered' and o.review_by <= ${now} and o.proposal is null and ${quiet}`, (q, o) => decide(q, o, 0, `Approved automatically after ${rules.reviewDays} days.`));
  for (const { id } of await db.all(sql`select id from orders where settling is not null limit 500`)) await settle(id, now).catch((err) => console.error(`Commission ${id}`, err));
  await each(sql`o.status = 'done' and o.release_at <= ${now} and o.released_at is null and ${quiet}`, (q, o) => release(q, o.id, now));
}

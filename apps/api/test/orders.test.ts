import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import type { Order } from "@app/shared/types";
import { disputed, earningsOf, refund, runPayouts } from "../src/billing";
import { db, pool, sql } from "../src/db";
import { runOrders } from "../src/orders";
import { testPayments } from "../src/payments";
import { cleanFiles } from "../src/uploads";
import { type Session, artist, creator, joining, members, person, server, stranger, upload } from "./help";

const settleRefund = testPayments.refund;
afterEach(() => { testPayments.outcome = () => "succeeded"; testPayments.refund = settleRefund; });
afterAll(async () => { await (await server()).close(); await pool.end(); });
type Artist = Awaited<ReturnType<typeof artist>>;

const DAY = 86_400_000, later = (days: number) => new Date(Date.now() + days * DAY);
const look = async (s: Session, id: string) => (await s.get(`/api/s/order/${id}`)).body.orders![0] as Order;
const ask = async (p: Session, c: Artist, over = {}) => p.act("requestOrder", { offerId: c.offerId, brief: "My dog in a hat", ...over });
const payFor = (p: Session, id: string, over = {}) => p.act("payOrder", { id, pricePence: 6000, method: "card", key: randomUUID(), ...over });
const terms = { pricePence: 6000, days: 21, changes: 2, note: "" };
/** Everything up to a paid commission: £60 plus £12 VAT. */
async function paid(c: Artist, p: Session) {
  const id = (await ask(p, c)).body.id!;
  await c.act("quoteOrder", { id, ...terms });
  expect((await payFor(p, id)).status).toBe(200);
  return id;
}
const delivered = async (c: Artist, p: Session) => { const id = await paid(c, p); await c.act("deliverOrder", { id, text: "Here it is" }); return id; };
const invoice = async (id: string) => (await db.one(sql`select * from invoices where order_id = ${id} and status <> 'failed'`))!;
/** What this commission has left in each account. Money owed to people shows as positive. */
const books = async (id: string) => Object.fromEntries((await db.all(sql`select account, sum(pence) as n from ledger_entries where invoice_id = ${(await invoice(id)).id} group by 1 having sum(pence) <> 0`)).map((r) => [r.account, r.account === "cash" ? r.n : -r.n]));
const moneyBack = async (id: string) => (await db.one(sql`select t.refunded_pence as n from test_charges t join payment_attempts a on a.key = t.key where a.invoice_id = ${(await invoice(id)).id}`))!.n;

describe("who can take commissions", () => {
  it("needs ten paying members, and free ones don't count", async () => {
    const c = await creator(), fan = await person();
    await members(c, 9);
    await fan.act("follow", { creatorId: c.creatorId, on: true });
    expect(await c.act("updateCreator", { commissionsOpen: true })).toMatchObject({ status: 403, body: { error: "You can take commissions once you have 10 paying members." } });
    expect((await c.get("/api/s/studio")).body.creators![0]).toMatchObject({ payingMembers: 9, commissionsOpen: false });
    await fan.act("join", joining(c));
    expect((await c.act("updateCreator", { commissionsOpen: true })).status).toBe(200);
  });
  it("stops new requests if members fall below ten, but lets existing work finish", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    await db.run(sql`update memberships set status = 'ended' where id = (select id from memberships where creator_id = ${c.creatorId} limit 1)`);
    expect((await stranger.get(`/api/s/creator/${c.slug}`)).body.creators![0].commissions).toBe("few_members");
    expect((await ask(await person(), c)).status).toBe(409);
    expect((await c.act("deliverOrder", { id, text: "Done" })).status).toBe(200);
    expect((await p.act("approveOrder", { id })).body.orders![0].status).toBe("done");
  });
  it("can be for paying members only, or anyone", async () => {
    const c = await artist(), p = await person();
    await c.act("updateCreator", { commissionsFrom: "members" });
    await p.act("follow", { creatorId: c.creatorId, on: true });
    expect(await ask(p, c)).toMatchObject({ status: 403 });
    await p.act("join", joining(c));
    expect((await ask(p, c)).status).toBe(200);
    await c.act("updateCreator", { commissionsFrom: "anyone" });
    expect((await ask(await person(), c)).status).toBe(200);
  });
  it("respects slots, blocks, closed offers and the limit on open requests", async () => {
    const c = await artist(), p = await person(), q = await person();
    await c.act("updateCreator", { commissionSlots: 1 });
    expect((await ask(c, c)).status).toBe(400);
    for (let i = 0; i < 3; i++) expect((await ask(q, c)).status).toBe(200);
    expect((await ask(q, c)).status).toBe(409);
    await paid(c, p);
    expect(await ask(await person(), c)).toMatchObject({ status: 409, body: { error: expect.stringContaining("as many commissions") } });
    await c.act("updateCreator", { commissionSlots: 2 });
    await db.run(sql`insert into blocks values (${c.id}, ${p.id})`);
    expect((await ask(p, c)).status).toBe(403);
    await c.act("saveOffer", { id: c.offerId, title: "Portrait", description: "", pricePence: 6000, days: 21, changes: 2, closed: true });
    expect((await ask(await person(), c)).status).toBe(404);
  });
  it("only lets a creator change their own offers, within the limits", async () => {
    const c = await artist(), d = await artist(), offer = { title: "X", description: "", pricePence: 6000, days: 5, changes: 1 };
    expect((await d.act("saveOffer", { ...offer, id: c.offerId })).status).toBe(404);
    for (const bad of [{ pricePence: 499 }, { pricePence: 200_001 }, { days: 61 }, { days: 0 }, { changes: 11 }]) expect((await c.act("saveOffer", { ...offer, ...bad })).status).toBe(400);
    expect((await (await person()).act("saveOffer", offer)).status).toBe(403);
  });
});

describe("a commission", () => {
  it("holds the money until the work is approved, then shares it", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    expect(await books(id)).toEqual({ cash: 7200, vat: 1200, held: 6000 });
    expect(await earningsOf(c.creatorId)).toEqual([]);
    await c.act("deliverOrder", { id, text: "Here" });
    await p.act("approveOrder", { id });
    // A new creator's first jobs wait two weeks more.
    expect(await books(id)).toEqual({ cash: 7200, vat: 1200, held: 6000 });
    await runOrders(later(13));
    expect((await look(c, id)).released).toBe(false);
    await runOrders(later(15));
    // 5% is £3. The card cost is 1.5% of £72 plus 20p.
    expect(await books(id)).toEqual({ cash: 7200, vat: 1200, platform: 300, processing: 128, creator: 5572 });
    expect((await earningsOf(c.creatorId))[0]).toMatchObject({ grossPence: 6000, split: { creator: 5572, processing: 128, platform: 300 } });
    await runOrders(later(16));
    expect((await books(id)).creator).toBe(5572);
  });
  it("never pays out money for work that isn't approved", async () => {
    const c = await artist(), id = await paid(c, await person());
    await runPayouts(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 5)));
    expect(await db.all(sql`select 1 from payouts where creator_id = ${c.creatorId}`)).toEqual([]);
    expect((await books(id)).held).toBe(6000);
  });
  it("releases straight away after three finished jobs", async () => {
    const c = await artist();
    await db.run(sql`insert into orders (id, creator_id, user_id, title, status, price_pence, days, changes, created_at, changed_at, released_at) select gen_random_uuid()::text, ${c.creatorId}, ${c.id}, 'Old', 'done', 500, 1, 0, now(), now(), now() from generate_series(1, 3)`);
    const p = await person(), id = await delivered(c, p);
    await p.act("approveOrder", { id });
    expect((await books(id)).creator).toBe(5572);
  });
  it("charges the price that was agreed, once, and only the person who asked", async () => {
    const c = await artist(), p = await person(), id = (await ask(p, c)).body.id!;
    expect((await payFor(p, id)).status).toBe(409); // no price yet
    await c.act("quoteOrder", { id, ...terms, pricePence: 8000 });
    expect(await payFor(p, id)).toMatchObject({ status: 409, body: { error: expect.stringContaining("price has changed") } });
    expect((await payFor(await person(), id, { pricePence: 8000 })).status).toBe(404);
    const key = randomUUID(), tries = await Promise.all([1, 2, 3].map(() => payFor(p, id, { pricePence: 8000, key })));
    expect(tries.some((t) => t.status === 200)).toBe(true);
    await payFor(p, id, { pricePence: 8000 });
    expect(await db.all(sql`select 1 from test_charges t join payment_attempts a on a.key = t.key join invoices i on i.id = a.invoice_id where i.order_id = ${id}`)).toHaveLength(1);
    expect(await books(id)).toEqual({ cash: 9600, vat: 1600, held: 8000 });
  });
  it("can be paid again after a declined card", async () => {
    const c = await artist(), p = await person(), id = (await ask(p, c)).body.id!;
    await c.act("quoteOrder", { id, ...terms });
    testPayments.outcome = () => "failed";
    expect((await payFor(p, id)).status).toBe(402);
    expect((await look(p, id)).status).toBe("quoted");
    testPayments.outcome = () => "succeeded";
    expect((await payFor(p, id)).status).toBe(200);
  });
  it("can't change while a payment is in doubt", async () => {
    const c = await artist(), p = await person(), id = (await ask(p, c)).body.id!;
    await c.act("quoteOrder", { id, ...terms });
    testPayments.outcome = () => "lost";
    expect((await payFor(p, id)).status).toBe(409);
    expect((await look(p, id)).busy).toBe(true);
    expect((await c.act("quoteOrder", { id, ...terms, pricePence: 9000 })).status).toBe(409);
    expect((await p.act("declineOrder", { id, note: "" })).status).toBe(409);
    expect((await c.act("deleteAccount")).status).toBe(409);
  });
  it("counts rounds of changes and gives the creator time for each", async () => {
    const c = await artist(), p = await person(), id = await delivered(c, p);
    for (let n = 1; n <= 2; n++) {
      expect((await p.act("askChanges", { id, text: "Bigger hat" })).body.orders![0]).toMatchObject({ status: "paid", changesUsed: n });
      await c.act("deliverOrder", { id, text: "Again" });
    }
    expect((await p.act("askChanges", { id, text: "Once more" })).status).toBe(409);
  });
  it("keeps each side to its own buttons", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    expect((await p.act("deliverOrder", { id, text: "x" })).status).toBe(403);
    expect((await p.act("approveOrder", { id })).status).toBe(409);
    await c.act("deliverOrder", { id, text: "x" });
    expect((await c.act("approveOrder", { id })).status).toBe(403);
    expect((await c.act("askChanges", { id, text: "x" })).status).toBe(403);
    for (const s of [c, p]) expect((await s.act("settleOrder", { id, refundPence: 7200, note: "mine" })).status).toBe(403);
  });
  it("is invisible to everyone else, files included", async () => {
    const c = await artist(), p = await person(), other = await person();
    const f = await upload(p, "dog.png", Buffer.from("89504e470d0a1a0a0000000d49484452", "hex"), true);
    const id = (await ask(p, c, { files: [f.id] })).body.id!;
    expect((await look(c, id)).events![0].files).toMatchObject([{ id: f.id, name: "dog.png", image: true }]);
    expect((await c.get(`/api/order-files/${f.id}`)).status).toBe(302);
    for (const s of [other, stranger]) {
      expect([401, 404]).toContain((await s.get(`/api/s/order/${id}`)).status);
      expect([401, 404]).toContain((await s.get(`/api/order-files/${f.id}`)).status);
      expect([401, 404]).toContain((await s.act("messageOrder", { id, text: "hi" })).status);
    }
    expect((await c.act("messageOrder", { id, text: "x", files: [f.id] })).status).toBe(400); // someone else's file
    expect((await p.send("DELETE", `/api/uploads/${f.id}`)).status).toBe(409);
    await db.run(sql`update files set created_at = now() - interval '2 days'`);
    await cleanFiles();
    expect((await p.get(`/api/order-files/${f.id}`)).status).toBe(302);
  });
});

describe("ending early", () => {
  it("gives everything back when the creator cancels, and the site covers the card cost", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    expect((await c.act("endOrder", { id, refundPence: 7200 })).body.orders![0].status).toBe("cancelled");
    expect(await moneyBack(id)).toBe(7200);
    expect(await books(id)).toEqual({ platform: -128, processing: 128 });
    expect((await p.get("/api/s/memberships")).body.bills![0].status).toBe("refunded");
  });
  it("needs the other person's yes for anything else", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    await p.act("endOrder", { id, refundPence: 7200 });
    expect((await look(c, id))).toMatchObject({ status: "paid", proposal: { by: "client", refundPence: 7200 } });
    expect((await p.act("answerEnd", { id, accept: true, refundPence: 7200 })).status).toBe(403);
    await c.act("answerEnd", { id, accept: false, refundPence: 7200 });
    await c.act("endOrder", { id, refundPence: 3600 });
    // If the offer changes while they're reading it, saying yes to the old one does nothing.
    expect((await p.act("answerEnd", { id, accept: true, refundPence: 7200 })).status).toBe(409);
    expect((await p.act("answerEnd", { id, accept: true, refundPence: 3600 })).body.orders![0]).toMatchObject({ status: "done", refundPence: 3600 });
    expect(await moneyBack(id)).toBe(3600);
    expect(await books(id)).toEqual({ cash: 3600, vat: 600, held: 3000 });
    await runOrders(later(15));
    expect(await books(id)).toEqual({ cash: 3600, vat: 600, platform: 150, processing: 128, creator: 2722 });
  });
  it("lets a client leave with everything when the work is very late, but not before", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    await db.run(sql`update orders set due_at = now() - interval '6 days' where id = ${id}`);
    await p.act("endOrder", { id, refundPence: 7200 });
    expect((await look(p, id)).status).toBe("paid");
    await db.run(sql`update orders set due_at = now() - interval '8 days' where id = ${id}`);
    await p.act("endOrder", { id, refundPence: 7200 });
    expect((await look(p, id)).status).toBe("cancelled");
  });
  it("lets staff decide, and records it", async () => {
    const c = await artist(), p = await person(), staff = await person("Staff"), id = await delivered(c, p);
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    await p.act("reportOrder", { id, text: "It's a cat" });
    expect((await staff.get("/api/s/admin")).body.orders!.map((o) => o.id)).toContain(id);
    expect((await staff.act("settleOrder", { id, refundPence: 7201, note: "Too much" })).status).toBe(400);
    await staff.act("settleOrder", { id, refundPence: 1801, note: "A cat was drawn." });
    const o = await look(p, id);
    expect(o).toMatchObject({ status: "done", refundPence: 1801 });
    expect(o.events!.at(-1)!.text).toContain("A cat was drawn.");
    const b = await books(id);
    expect(b.cash).toBe(5399);
    expect(b.vat + b.held).toBe(5399);
    expect((await staff.get("/api/s/admin")).body.audit!.some((a) => a.action.includes(id))).toBe(true);
  });
  it("finishes the job later if the refund doesn't go through, and never refunds twice", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    let sent = 0;
    testPayments.refund = async () => { throw new Error("offline"); };
    expect((await c.act("endOrder", { id, refundPence: 7200 })).status).toBe(500);
    expect((await look(p, id))).toMatchObject({ status: "paid", busy: true });
    expect((await c.act("deliverOrder", { id, text: "x" })).status).toBe(409);
    testPayments.refund = async (...a) => { sent += 1; return settleRefund(...a); };
    await Promise.all([runOrders(), runOrders()]);
    await runOrders();
    expect((await look(p, id)).status).toBe("cancelled");
    expect(sent).toBeLessThanOrEqual(2);
    expect(await books(id)).toEqual({ platform: -128, processing: 128 });
  });
  it("can only end one way when both people act at once", async () => {
    for (let i = 0; i < 5; i++) {
      const c = await artist(), p = await person(), id = await delivered(c, p);
      await Promise.all([p.act("approveOrder", { id }), c.act("endOrder", { id, refundPence: 7200 })]);
      const o = await look(p, id), b = await books(id);
      expect(o.status === "done" ? b.held : b.held ?? 0).toBe(o.status === "done" ? 6000 : 0);
    }
  });
});

describe("when nobody answers", () => {
  it("closes old requests, reminds, then approves by itself", async () => {
    const c = await artist(), p = await person(), q = await person();
    const quiet = (await ask(q, c)).body.id!, id = await delivered(c, p);
    await runOrders(later(4));
    expect((await look(p, id)).status).toBe("delivered");
    await runOrders(later(6)); await runOrders(later(6));
    expect((await p.get("/api/s/notices")).body.notices!.filter((n) => n.text.startsWith("Reminder"))).toHaveLength(1);
    await runOrders(later(8));
    expect((await look(p, id)).status).toBe("done");
    expect((await look(q, quiet)).status).toBe("requested");
    await runOrders(later(15));
    expect((await look(q, quiet)).status).toBe("closed");
  });
  it("doesn't approve over someone's head, and passes stuck jobs to staff", async () => {
    const c = await artist(), p = await person(), id = await delivered(c, p), slow = await paid(c, await person());
    await p.act("endOrder", { id, refundPence: 7200 });
    await db.run(sql`update orders set proposal = proposal || ${JSON.stringify({ at: later(3).toISOString() })}::jsonb where id = ${id}`);
    await runOrders(later(8));
    expect((await look(p, id)).status).toBe("delivered");
    await runOrders(later(11));
    expect((await look(p, id)).status).toBe("problem");
    await runOrders(later(81));
    expect((await look(c, slow)).status).toBe("problem");
  });
});

describe("money taken back another way", () => {
  const dispute = (invoiceId: string, status: "open" | "won" | "lost" = "open") => disputed({ id: `du_${invoiceId}`, invoiceId, pence: 7200, feePence: 2000, status });
  it("freezes everything during a dispute, and puts it back if we win", async () => {
    const c = await artist(), p = await person(), id = await delivered(c, p), bill = (await invoice(id)).id;
    await dispute(bill);
    expect(await look(c, id)).toMatchObject({ status: "problem", disputed: true });
    expect((await p.act("approveOrder", { id })).status).toBe(409);
    expect((await c.act("endOrder", { id, refundPence: 7200 })).status).toBe(409);
    await runOrders(later(90));
    expect((await books(id)).held).toBeUndefined();
    await dispute(bill, "won");
    expect((await books(id)).held).toBe(6000);
    expect((await p.act("approveOrder", { id })).body.orders![0].status).toBe("done");
  });
  it("takes a released share back if the bank sides with the client", async () => {
    const c = await artist(), p = await person(), id = await delivered(c, p), bill = (await invoice(id)).id;
    await p.act("approveOrder", { id });
    await runOrders(later(15));
    await dispute(bill);
    await dispute(bill, "lost");
    await runOrders(later(30));
    const b = await books(id);
    expect([b.creator, b.held, b.cash]).toEqual([undefined, undefined, -2000]);
  });
  it("cancels the commission when staff refund the bill, whatever stage it's at", async () => {
    for (const stage of ["held", "released", "part"]) {
      const c = await artist(), p = await person(), id = await delivered(c, p);
      if (stage === "part") { await c.act("endOrder", { id, refundPence: 3600 }); await p.act("answerEnd", { id, accept: true, refundPence: 3600 }); }
      if (stage === "released") { await p.act("approveOrder", { id }); await runOrders(later(15)); }
      await refund((await invoice(id)).id);
      expect((await look(p, id)).status).toBe("cancelled");
      expect(await moneyBack(id)).toBe(7200);
      expect(await books(id)).toEqual({ platform: -128, processing: 128 });
    }
  });
});

describe("leaving", () => {
  it("waits for paid work, and tidies up the rest", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p), asked = (await ask(await person(), c)).body.id!;
    expect((await p.act("deleteAccount")).status).toBe(409);
    await c.act("endOrder", { id, refundPence: 7200 });
    await db.run(sql`update memberships set status = 'ended' where creator_id = ${c.creatorId}`);
    expect((await c.act("deleteAccount")).status).toBe(200);
    expect((await db.one(sql`select status from orders where id = ${asked}`))!.status).toBe("closed");
    expect((await p.act("deleteAccount")).status).toBe(200);
  });
  it("hands a suspended person's paid work to staff", async () => {
    const c = await artist(), p = await person(), staff = await person("Staff"), id = await paid(c, p);
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    expect((await staff.act("suspend", { userId: c.id, on: true })).status).toBe(200);
    expect((await look(p, id)).status).toBe("problem");
    await staff.act("settleOrder", { id, refundPence: 7200, note: "The creator was suspended." });
    expect(await moneyBack(id)).toBe(7200);
  });
  it("puts commissions in the data download", async () => {
    const c = await artist(), p = await person(), id = await paid(c, p);
    expect((await p.get("/api/export")).raw).toContain(id);
  });
});

it("keeps the whole ledger balanced", async () => {
  expect((await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries`))!.n).toBe(0);
});

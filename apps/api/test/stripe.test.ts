import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { fakeStripe } from "./fake-stripe";

const SECRET = "whsec_test", fake = fakeStripe();
// The keys have to be in place before anything reads the settings.
const port = await fake.listen();
vi.stubEnv("STRIPE_SECRET_KEY", "sk_test_fake");
vi.stubEnv("STRIPE_PUBLISHABLE_KEY", "pk_test_fake");
vi.stubEnv("STRIPE_WEBHOOK_SECRET", `whsec_other, ${SECRET}`);
vi.stubEnv("STRIPE_API_URL", `http://127.0.0.1:${port}`);
const { db, pool, sql } = await import("../src/db");
const { runBilling, runPayouts } = await import("../src/billing");
const { runOrders } = await import("../src/orders");
const { person, creator: page, joining, members, server } = await import("./help");
type Session = Awaited<ReturnType<typeof person>>;

const at = (s: string) => new Date(`${s}T12:00:00.000Z`);
const intents = (p: Session) => db.all(sql`select a.* from payment_attempts a join invoices i on i.id = a.invoice_id where i.user_id = ${p.id} order by a.created_at, a.key`);
const membership = async (p: Session) => (await db.one(sql`select * from memberships where user_id = ${p.id} order by started_at desc limit 1`));
const taken = (p: Session) => intents(p).then((l) => l.map((a) => fake.of("payment_intent").get(a.reference)).filter((x) => x?.status === "succeeded"));
const hook = async (type: string, object: object, secret = SECRET, when?: number) => {
  const { payload, signature } = fake.sign(type, object, secret, when);
  return (await server()).inject({ method: "POST", url: "/api/webhooks/stripe", headers: { "content-type": "application/json", "stripe-signature": signature }, payload });
};
const balanced = async () => expect((await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries`))!.n).toBe(0);
const share = async (creatorId: string) => 0 - (await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries where account = 'creator' and creator_id = ${creatorId}`))!.n;

/** A creator who has been through Stripe's checks. */
async function creator() {
  const p = await page();
  const r = await p.act("payoutPage");
  expect(r.body.url).toContain("account_onboarding");
  const account = (await db.one(sql`select stripe_account from creators where id = ${p.creatorId}`))!.stripe_account as string;
  fake.verify(account);
  expect((await p.act("checkPayouts")).body.creators![0].payoutsReady).toBe(true);
  return { ...p, account };
}
const join = (p: Session, c: { creatorId: string; five: string }, token?: string, over = {}) => p.act("join", joining(c, { ...(token ? { token: `ctoken_${token}` } : {}), ...over }));

beforeAll(async () => {
  // Other tests leave people with bills due in years to come. They aren't part of this.
  await db.run(sql`update memberships set status = 'ended'`);
  await db.run(sql`update invoices set status = 'failed' where status = 'open'`);
  await db.run(sql`update creators set payouts_ready = false`);
});
afterAll(async () => { await (await server()).close(); await pool.end(); fake.server.close(); vi.unstubAllEnvs(); });

describe("joining with Stripe", () => {
  it("takes one payment, saves the card and records what Stripe really charged", async () => {
    const c = await creator(), p = await person();
    fake.control.fee = () => 57;
    const r = await join(p, c, "ok");
    fake.control.fee = (x) => Math.round(x * 0.015) + 20;
    expect([r.status, !!r.body.id]).toEqual([200, true]);
    const [pi] = await taken(p);
    expect(pi).toMatchObject({ amount: 600 });
    const me = (await p.get("/api/me")).body;
    expect(me.viewer!.methodLabel).toBe("Visa ending 4242");
    expect(me.memberships).toHaveLength(1);
    expect((await p.get(`/api/s/bill/${r.body.id}`)).body.bills![0]).toMatchObject({ feePence: 57, status: "paid" });
    expect(await share(c.creatorId)).toBe(500 - 25 - 57);
    // Nothing that identifies the card or Stripe's ids reaches the browser.
    expect(JSON.stringify(me)).not.toMatch(/pm_|cus_/);
    await balanced();
  });
  it("uses the saved card for the next creator, and needs one before the first", async () => {
    const [c, d] = [await creator(), await creator()], p = await person();
    expect((await join(p, c)).status).toBe(400);
    await join(p, c, "ok-apple");
    expect((await p.get("/api/me")).body.viewer).toMatchObject({ methodLabel: "Apple Pay, Visa ending 4242", paymentMethod: "wallet" });
    expect((await join(p, d)).status).toBe(200);
    expect(await taken(p)).toHaveLength(2);
  });
  it("shows why a card was declined, gives nothing, and leaves nothing that could be paid later", async () => {
    const c = await creator(), p = await person();
    const r = await join(p, c, "declined");
    expect([r.status, r.body.error]).toEqual([402, "Your card was declined."]);
    expect(await membership(p)).toBeUndefined();
    expect(fake.of("payment_intent").get((await intents(p))[0].reference)!.status).toBe("canceled");
    expect((await p.get("/api/me")).body.viewer!.methodLabel).toBeNull();
    expect((await join(p, c, "ok")).status).toBe(200);
  });
  it("waits while the bank asks for approval, then opens the membership once", async () => {
    const c = await creator(), p = await person();
    const r = await join(p, c, "3ds");
    expect(r.body.secret).toMatch(/_secret_/);
    expect(await membership(p)).toBeUndefined();
    fake.approve(r.body.secret!);
    const both = await Promise.all([p.act("checkPayment", { id: r.body.id }), hook("payment_intent.succeeded", { id: (await intents(p))[0].reference })]);
    expect(both.map((x) => ("status" in x ? x.status : x.statusCode))).toEqual([200, 200]);
    expect(await taken(p)).toHaveLength(1);
    expect(await db.all(sql`select 1 from memberships where user_id = ${p.id}`)).toHaveLength(1);
    await balanced();
  });
  it("lets someone try again straight after refusing or closing the bank's page", async () => {
    const c = await creator(), p = await person();
    const a = await join(p, c, "3ds");
    fake.approve(a.body.secret!, false);
    expect(await p.act("checkPayment", { id: a.body.id })).toMatchObject({ status: 402, body: { error: "We couldn't confirm it was you." } });
    const b = await join(p, c, "3ds");
    expect((await p.act("checkPayment", { id: b.body.id, stopped: true })).status).toBe(402);
    expect((await join(p, c, "ok")).status).toBe(200);
    expect(await taken(p)).toHaveLength(1);
  });
  it("cancels a payment nobody came back to approve", async () => {
    const c = await creator(), p = await person();
    const r = await join(p, c, "3ds");
    await runBilling(new Date(Date.now() + 5 * 60_000));
    expect(fake.of("payment_intent").get((await intents(p))[0].reference)!.status).toBe("requires_action");
    await runBilling(new Date(Date.now() + 16 * 60_000));
    expect(fake.approve(r.body.secret!).status).toBe("canceled");
    expect((await intents(p))[0].status).toBe("failed");
  });
  it("can't be used to look at or cancel someone else's payment", async () => {
    const c = await creator(), p = await person(), q = await person();
    const r = await join(p, c, "3ds");
    expect((await q.act("checkPayment", { id: r.body.id, stopped: true })).status).toBe(404);
  });
});

describe("when replies go missing", () => {
  it.each([1, 2, 3, 4, 5, 6])("never charges twice, however many replies are lost (%i)", async (lost) => {
    const c = await creator(), p = await person();
    await join(p, c, "ok");
    const start = at("2050-01-15");
    await db.run(sql`update memberships set paid_until = ${at("2050-01-10")} where user_id = ${p.id}`);
    await db.run(sql`update profiles set next_bill_on = '2050-01-15' where user_id = ${p.id}`);
    fake.control.loseNext = lost;
    for (let i = 0; i < 6; i++) await runBilling(new Date(start.getTime() + i * 11 * 60_000));
    fake.control.loseNext = 0;
    expect((await membership(p))!.status).toBe("active");
    expect(await taken(p)).toHaveLength(2);
    await balanced();
  }, 60_000);
  it("doesn't blame the person when our own set-up is wrong", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "ok");
    await db.run(sql`update memberships set paid_until = ${at("2051-01-10")} where user_id = ${p.id}`);
    await db.run(sql`update profiles set next_bill_on = '2051-01-15' where user_id = ${p.id}`);
    const cus = (await db.one(sql`select stripe_customer from profiles where user_id = ${p.id}`))!.stripe_customer, kept = fake.of("customer").get(cus)!;
    fake.of("customer").delete(cus);
    for (let d = 15; d < 28; d++) await runBilling(at(`2051-01-${d}`));
    expect((await membership(p))!.status).toBe("active");
    fake.of("customer").set(cus, kept);
  });
});

describe("renewals with Stripe", () => {
  const due = async (p: Session, date: string) => {
    await db.run(sql`update memberships set paid_until = ${new Date(at(date).getTime() - 86_400_000)} where user_id = ${p.id}`);
    await db.run(sql`update profiles set next_bill_on = ${date}, billing_day = 15 where user_id = ${p.id}`);
    await runBilling(at(date));
  };
  it("lets someone approve an overdue bill themselves when their bank insists", async () => {
    const c = await creator(), p = await person();
    const r = await join(p, c, "3ds");
    fake.approve(r.body.secret!);
    await p.act("checkPayment", { id: r.body.id });
    await due(p, "2052-01-15");
    expect((await membership(p))!.status).toBe("past_due");
    const bill = (await p.get("/api/s/memberships")).body.bills!.find((b) => b.status === "open")!;
    const pay = await p.act("payBill", { id: bill.id });
    expect((await p.act("payBill", { id: bill.id })).status).toBe(409);
    fake.approve(pay.body.secret!);
    expect((await p.act("checkPayment", { id: bill.id })).status).toBe(200);
    expect((await membership(p))!.status).toBe("active");
    expect(await taken(p)).toHaveLength(2);
    await balanced();
  });
  it("tries again soon after someone changes their card", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "later_declined");
    await due(p, "2053-01-15");
    expect((await membership(p))!.status).toBe("past_due");
    const bill = (await p.get("/api/s/memberships")).body.bills!.find((b) => b.status === "open")!;
    expect((await p.act("payBill", { id: bill.id })).status).toBe(402);
    expect((await p.act("addMethod", { token: "ctoken_declined" })).status).toBe(402);
    expect((await p.act("addMethod", { token: "ctoken_ok-other" })).status).toBe(200);
    expect((await p.get("/api/me")).body.viewer!.methodLabel).toBe("Visa ending 1111");
    await runBilling(at("2053-01-15"));
    expect((await membership(p))!.status).toBe("active");
  });
  it("keeps access while a slow bank decides, and carries on whichever way it goes", async () => {
    const c = await creator(), p = await person(), q = await person();
    for (const x of [p, q]) {
      expect((await join(x, c, "slow")).body.waiting).toBe(true);
      expect(await membership(x)).toBeUndefined();
      fake.answer((await intents(x))[0].reference);
      await hook("payment_intent.succeeded", { id: (await intents(x))[0].reference });
      expect((await membership(x))!.status).toBe("active");
      await due(x, "2054-01-15");
      expect((await membership(x))!.status).toBe("active");
      await runBilling(at("2054-01-18"));
    }
    fake.answer((await intents(p))[1].reference);
    fake.answer((await intents(q))[1].reference, false);
    await runBilling(at("2054-01-19"));
    expect((await membership(p))!).toMatchObject({ status: "active", paid_until: new Date("2054-02-15T00:00:00Z") });
    expect((await membership(q))!.status).toBe("past_due");
    await balanced();
  });
  it("never charges someone who has deleted their account or been suspended", async () => {
    const c = await creator(), p = await person(), q = await person();
    for (const x of [p, q]) { await join(x, c, "later_declined"); await due(x, "2055-01-15"); expect((await membership(x))!.status).toBe("past_due"); }
    const before = (await intents(p)).length;
    const cus = (await db.one(sql`select stripe_customer from profiles where user_id = ${p.id}`))!.stripe_customer;
    expect((await p.act("deleteAccount")).status).toBe(200);
    expect(fake.of("customer").get(cus)!.deleted).toBe(true);
    await db.run(sql`update profiles set suspended_at = now() where user_id = ${q.id}`);
    for (const d of [16, 18, 21, 25]) await runBilling(at(`2055-01-${d}`));
    expect(await intents(p)).toHaveLength(before);
    expect(await intents(q)).toHaveLength(before);
  });
  it("won't close an account while a payment is still going through", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "slow");
    expect((await p.act("deleteAccount")).status).toBe(409);
  });
});

describe("saving a card in Settings", () => {
  it("asks the bank when it wants to, and only accepts your own", async () => {
    const p = await person(), q = await person();
    const r = await p.act("addMethod", { token: "ctoken_3ds" });
    expect((await p.get("/api/me")).body.viewer!.methodLabel).toBeNull();
    fake.approve(r.body.secret!);
    await q.act("addMethod", { token: "ctoken_ok" });
    expect((await q.act("checkMethod", { id: r.body.id })).status).toBe(404);
    expect((await p.act("checkMethod", { id: r.body.id })).status).toBe(200);
    expect((await p.get("/api/me")).body.viewer!.methodLabel).toBe("Visa ending 4242");
  });
});

describe("money going back", () => {
  it("refunds through Stripe once, even when the reply is lost", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "ok");
    const m = (await membership(p))!;
    fake.control.loseNext = 3;
    expect((await p.act("setMembership", { membershipId: m.id, status: "refund" })).status).toBe(502);
    fake.control.loseNext = 0;
    expect((await membership(p))!.status).toBe("active");
    expect((await p.act("setMembership", { membershipId: m.id, status: "refund" })).status).toBe(200);
    expect((await membership(p))!.status).toBe("ended");
    expect(await share(c.creatorId)).toBe(0);
    await balanced();
  });
  it("records a refund made in Stripe's own dashboard, once", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "ok");
    const [pi] = await taken(p), ch = fake.of("charge").get(pi!.latest_charge)!;
    Object.assign(ch, { refunded: true, amount_refunded: ch.amount });
    for (let i = 0; i < 2; i++) expect((await hook("charge.refunded", ch)).statusCode).toBe(200);
    expect((await membership(p))!.status).toBe("ended");
    expect(await share(c.creatorId)).toBe(0);
    expect(await db.all(sql`select distinct txn from ledger_entries l join invoices i on i.id = l.invoice_id where i.user_id = ${p.id} and l.kind = 'refund'`)).toHaveLength(1);
  });
  it("takes back a disputed payment, and returns it if we win", async () => {
    const c = await creator(), p = await person(), staff = await person("Staff");
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    await join(p, c, "ok");
    const earned = await share(c.creatorId), [pi] = await taken(p), d = fake.dispute(pi!.id), bill = (await intents(p))[0].invoice_id;
    for (let i = 0; i < 2; i++) await hook("charge.dispute.created", d);
    expect((await membership(p))!.status).toBe("ended");
    expect(await share(c.creatorId)).toBe(0);
    expect((await p.get(`/api/s/bill/${bill}`)).body.bills![0].status).toBe("disputed");
    expect((await staff.get("/api/s/notices")).body.notices!.filter((n) => n.text.includes("disputed"))).toHaveLength(1);
    expect((await staff.act("refund", { billId: bill })).status).toBe(409);
    d.status = "won";
    for (let i = 0; i < 2; i++) await hook("charge.dispute.closed", d);
    expect(await share(c.creatorId)).toBe(earned);
    expect((await p.get(`/api/s/bill/${bill}`)).body.bills![0].status).toBe("paid");
    await balanced();
  });
  it("makes the site pay, not the creator, when a refunded payment is also disputed", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "ok");
    await p.act("setMembership", { membershipId: (await membership(p))!.id, status: "refund" });
    const [pi] = await taken(p);
    await hook("charge.dispute.created", fake.dispute(pi!.id));
    expect(await share(c.creatorId)).toBe(0);
    await balanced();
  });
});

describe("paying creators", () => {
  const month = async (c: { creatorId: string }, when: string) => {
    // Moves the clock by asking for a payout as if it were later.
    await runPayouts(at(when));
    return db.all(sql`select * from payouts where creator_id = ${c.creatorId} order by month`);
  };
  it("can't be switched on without Stripe's checks", async () => {
    const p = await page();
    expect((await p.act("updateCreator", { payoutsReady: true })).status).toBe(403);
    await p.act("payoutPage");
    expect((await p.act("checkPayouts")).body.creators![0].payoutsReady).toBe(false);
    const fan = await person();
    expect((await join(fan, p, "ok")).status).toBe(400);
    expect((await fan.act("payoutPage")).status).toBe(403);
  });
  it("sends each month once, even when the reply is lost", async () => {
    const c = await creator();
    for (let i = 0; i < 3; i++) await join(await person(), c, "ok");
    const owed = await share(c.creatorId), before = fake.of("transfer").size;
    fake.control.loseNext = 1000;
    expect((await month(c, "2060-02-05"))[0].status).toBe("sending");
    fake.control.loseNext = 0;
    const [x] = await month(c, "2060-02-05");
    await Promise.all([runPayouts(at("2060-02-06")), runPayouts(at("2060-02-06"))]);
    expect(x).toMatchObject({ status: "paid", pence: owed, reference: expect.stringMatching(/^tr_/) });
    expect([...fake.of("transfer").values()].slice(before).filter((t) => t.destination === c.account)).toMatchObject([{ amount: owed }]);
    expect(await share(c.creatorId)).toBe(0);
    await balanced();
  });
  it("keeps the money owed when Stripe refuses, tells staff once, and sends it later", async () => {
    const c = await creator(), staff = await person("Boss");
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    for (let i = 0; i < 3; i++) await join(await person(), c, "ok");
    const name = (await db.one(sql`select name from creators where id = ${c.creatorId}`))!.name;
    const owed = await share(c.creatorId), had = fake.control.balance;
    fake.control.balance = 0;
    for (const d of ["2061-02-05", "2061-02-06", "2061-03-05"]) await month(c, d);
    expect(await share(c.creatorId)).toBe(owed);
    expect((await staff.get("/api/s/notices")).body.notices!.filter((n) => n.text.startsWith(`A payout to ${name} `))).toHaveLength(1);
    fake.control.balance = had;
    expect((await month(c, "2061-03-06")).map((x) => [x.status, x.pence])).toEqual([["paid", owed]]);
    await balanced();
  });
  it("stops taking new members if Stripe withdraws its approval", async () => {
    const c = await creator(), p = await person();
    fake.verify(c.account, "restricted");
    expect((await hook("v2.core.account[configuration.recipient].capability_status_updated", { id: c.account })).statusCode).toBe(200);
    expect((await join(p, c, "ok")).status).toBe(400);
    expect((await c.act("payoutPage")).body.url).toContain("account_onboarding");
  });
});

describe("commissions with Stripe", () => {
  async function commission() {
    const c = await creator(), p = await person();
    await members(c);
    await c.act("updateCreator", { commissionsOpen: true });
    const offerId = (await c.act("saveOffer", { title: "Portrait", description: "", pricePence: 6000, days: 21, changes: 2 })).body.offers![0].id;
    const id = (await p.act("requestOrder", { offerId, brief: "A dog" })).body.id!;
    await c.act("quoteOrder", { id, pricePence: 6000, days: 21, changes: 2, note: "" });
    const pay = (token?: string) => p.act("payOrder", { id, pricePence: 6000, method: "card", key: crypto.randomUUID(), ...(token ? { token: `ctoken_${token}` } : {}) });
    return { c, p, id, pay };
  }
  const refundedAt = async (p: Session) => { const [pi] = await taken(p); return fake.of("charge").get(pi!.latest_charge)!; };
  it("takes the payment after the bank approves it, and refunds part of it once", async () => {
    const { c, p, id, pay } = await commission();
    const r = await pay("3ds");
    expect((await p.get(`/api/s/order/${id}`)).body.orders![0]).toMatchObject({ status: "quoted", busy: true });
    fake.approve(r.body.secret!);
    await p.act("checkPayment", { id: r.body.id });
    await c.act("endOrder", { id, refundPence: 3600 });
    fake.control.loseNext = 3;
    expect((await p.act("answerEnd", { id, accept: true, refundPence: 3600 })).status).toBe(502);
    fake.control.loseNext = 0;
    await runOrders();
    const ch = await refundedAt(p);
    expect(ch).toMatchObject({ amount: 7200, amount_refunded: 3600, refunded: false });
    const staff = await person("Watcher");
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    await hook("charge.refunded", ch); // Stripe telling us about our own refund isn't news
    expect((await staff.get("/api/s/notices")).body.notices).toEqual([]);
    expect((await p.get(`/api/s/order/${id}`)).body.orders![0]).toMatchObject({ status: "done", refundPence: 3600 });
    await balanced();
  });
  it("cancels the commission when the payment is refunded in Stripe's dashboard", async () => {
    const { p, id, pay } = await commission();
    await pay("ok");
    const ch = await refundedAt(p);
    Object.assign(ch, { refunded: true, amount_refunded: ch.amount });
    await hook("charge.refunded", ch);
    expect((await p.get(`/api/s/order/${id}`)).body.orders![0].status).toBe("cancelled");
    await balanced();
  });
});

describe("messages from Stripe", () => {
  it("are refused when the signature is wrong, old or missing", async () => {
    expect((await hook("payment_intent.succeeded", { id: "pi_x" }, "whsec_wrong")).statusCode).toBe(400);
    expect((await hook("payment_intent.succeeded", { id: "pi_x" }, SECRET, Math.floor(Date.now() / 1000) - 3600)).statusCode).toBe(400);
    expect((await (await server()).inject({ method: "POST", url: "/api/webhooks/stripe", payload: { type: "x" } })).statusCode).toBe(400);
  });
  it("are checked with Stripe, never believed", async () => {
    const c = await creator(), p = await person();
    await join(p, c, "3ds");
    // Correctly signed, but the payment hasn't really succeeded.
    await hook("payment_intent.succeeded", { id: (await intents(p))[0].reference, status: "succeeded" });
    expect(await membership(p)).toBeUndefined();
  });
  it("ignore payments and events that aren't ours", async () => {
    for (const [t, o] of [["payment_intent.succeeded", { id: "pi_other" }], ["customer.created", { id: "cus_x" }], ["account.updated", { id: "acct_x" }]] as const) expect((await hook(t, o)).statusCode).toBe(200);
  });
});

it.runIf(process.env.STRIPE_MOCK_URL)("sends nothing that Stripe's own mock server rejects", () => {
  expect(fake.control.compared).toBeGreaterThan(100);
  expect([...new Set(fake.control.complaints)]).toEqual([]);
});

import { randomUUID } from "node:crypto";
import { afterAll, afterEach, describe, expect, it } from "vitest";
import { withVat } from "@app/shared/billing";
import { db, pool, sql, tx } from "../src/db";
import { changePlan, earningsOf, join, refund, remind, runBilling, runPayouts, setMembership } from "../src/billing";
import { testPayments } from "../src/payments";
import { creator, joining, person, server } from "./help";

afterEach(async () => { testPayments.outcome = () => "succeeded"; await db.run(sql`update settings set value = 'false'`); });
afterAll(async () => { await (await server()).close(); await pool.end(); });
const at = (s: string) => new Date(`${s}T12:00:00.000Z`);
const charges = (userId: string) => db.all(sql`select t.* from test_charges t join payment_attempts a on a.key = t.key join invoices i on i.id = a.invoice_id where i.user_id = ${userId} order by i.created_at, a.key`);
const membership = async (userId: string) => (await db.one(sql`select * from memberships where user_id = ${userId} order by started_at desc limit 1`))!;

/** Checks that must hold whatever has happened. */
async function booksBalance() {
  expect((await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries`))!.n).toBe(0);
  const taken = (await db.one(sql`select coalesce(sum(pence), 0) as n from test_charges t where status = 'succeeded' and not refunded and not exists (select 1 from payment_attempts x join invoices i on i.id = x.invoice_id where x.key = t.key and i.kind = 'order')`))!.n;
  const cash = (await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries e where account = 'cash' and kind <> 'payout' and not exists (select 1 from invoices i where i.id = e.invoice_id and i.kind = 'order') and not exists (select 1 from payment_attempts a where a.invoice_id = e.invoice_id and a.reference like 'pi\\_%')`))!.n;
  expect(cash).toBe(taken);
  expect((await db.one(sql`select count(*) as n from (select invoice_id from payment_attempts where status = 'succeeded' group by 1 having count(*) > 1) x`))!.n).toBe(0);
  expect((await db.one(sql`select count(*) as n from invoices i where net_pence <> (select coalesce(sum(pence), 0) from invoice_lines where invoice_id = i.id)`))!.n).toBe(0);
}

describe("joining", () => {
  it("charges once when the same request arrives twice, or two arrive together", async () => {
    const c = await creator(), a = await person(), b = await person();
    const same = joining(c);
    const r = await Promise.all([join(a.id, same), join(a.id, same), join(a.id, same)].map((p) => p.catch(() => null)));
    expect(r.some((x) => x?.status === "paid")).toBe(true);
    await Promise.allSettled(Array.from({ length: 5 }, () => join(b.id, joining(c))));
    for (const p of [a, b]) {
      expect(await charges(p.id)).toHaveLength(1);
      expect((await db.all(sql`select 1 from memberships where user_id = ${p.id}`))).toHaveLength(1);
    }
    await booksBalance();
  });
  it("never deadlocks when many people click twice at once", async () => {
    const c = await creator(), people = await Promise.all(Array.from({ length: 6 }, () => person()));
    for (let round = 0; round < 4; round++) {
      const r = await Promise.allSettled(people.flatMap((p) => Array.from({ length: 4 }, () => join(p.id, joining(c)))));
      for (const x of r) if (x.status === "rejected") expect(String(x.reason)).toMatch(/already/);
      for (const p of people) { const m = await membership(p.id); expect(m.status).toBe("active"); await setMembership(p.id, m.id, "refund"); }
    }
    await booksBalance();
  });
  it("gives nothing when the payment is declined, and lets them try again", async () => {
    const c = await creator(), p = await person();
    testPayments.outcome = () => "failed";
    expect((await p.act("join", joining(c))).status).toBe(402);
    expect((await p.get("/api/me")).body.memberships).toHaveLength(0);
    testPayments.outcome = () => "succeeded";
    expect((await p.act("join", joining(c))).status).toBe(200);
  });
  it("recovers when the payment company's reply is lost, without charging again", async () => {
    const c = await creator(), p = await person(), start = at("2030-01-10");
    testPayments.outcome = () => "lost";
    expect((await join(p.id, joining(c), start)).status).toBe("open");
    await expect(join(p.id, joining(c), start)).rejects.toThrow(/already going through/);
    testPayments.outcome = () => "succeeded";
    await runBilling(new Date(start.getTime() + 11 * 60_000));
    expect((await membership(p.id)).status).toBe("active");
    expect(await charges(p.id)).toHaveLength(1);
  });
});

describe("renewals", () => {
  it("put everything on one bill, with credit for days already paid", async () => {
    const [c, d] = [await creator(), await creator()], p = await person();
    await join(p.id, joining(c), at("2031-01-10"));
    await join(p.id, joining(d, { tierId: d.ten }), at("2031-01-20"));
    await runBilling(at("2031-01-31"));
    expect(await charges(p.id)).toHaveLength(2);
    await runBilling(at("2031-02-01"));
    const all = await charges(p.id);
    expect(all).toHaveLength(3);
    // Paid to 10 and 20 February, so 9 and 19 of February's 28 days come off.
    expect(all[2].pence).toBe(withVat(500 - Math.round((500 * 9) / 28) + 1000 - Math.round((1000 * 19) / 28)));
    await runBilling(at("2031-03-01"));
    expect((await charges(p.id))[3].pence).toBe(withVat(1500));
    expect((await membership(p.id)).paid_until.toISOString()).toBe("2031-04-01T00:00:00.000Z");
    await booksBalance();
  });
  it("never bill twice when several workers run at once, or a job repeats", async () => {
    const c = await creator(), people = await Promise.all(Array.from({ length: 8 }, () => person()));
    for (const p of people) await join(p.id, joining(c), at("2032-01-05"));
    await Promise.all(Array.from({ length: 6 }, () => runBilling(at("2032-02-01"))));
    await runBilling(at("2032-02-01"));
    for (const p of people) expect(await charges(p.id)).toHaveLength(2);
    await booksBalance();
  });
  it("retry a failed payment three times, keep access meanwhile, then end it", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c), at("2033-01-05"));
    testPayments.outcome = (id) => (id === p.id ? "failed" : "succeeded");
    const states: string[] = [];
    for (let d = 1; d <= 9; d++) { await runBilling(at(`2033-02-0${d}`)); states.push((await membership(p.id)).status); }
    expect(states).toEqual(["past_due", "past_due", "past_due", "past_due", "past_due", "past_due", "ended", "ended", "ended"]);
    expect((await charges(p.id)).filter((x) => x.status === "failed")).toHaveLength(4);
    await booksBalance();
  });
  it("carry on as normal once a retry works", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c), at("2034-01-05"));
    testPayments.outcome = (id) => (id === p.id ? "failed" : "succeeded");
    await runBilling(at("2034-02-01"));
    testPayments.outcome = () => "succeeded";
    await runBilling(at("2034-02-02"));
    expect(await membership(p.id)).toMatchObject({ status: "active", paid_until: new Date("2034-03-01T00:00:00Z") });
  });
  it("start a changed plan, and charge for it, on the next bill", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c), at("2035-01-01"));
    const m = await membership(p.id);
    await changePlan(p.id, m.id, c.ten, "month");
    expect((await membership(p.id)).tier_id).toBe(c.five);
    await runBilling(at("2035-02-01"));
    expect((await membership(p.id)).tier_id).toBe(c.ten);
    expect((await charges(p.id))[1].pence).toBe(withVat(1000));
  });
  it("don't charge for months missed while everything was paused", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c), at("2036-01-01"));
    await db.run(sql`update settings set value = 'true'`);
    for (const d of ["2036-02-01", "2036-03-01", "2036-04-01"]) await runBilling(at(d));
    expect(await charges(p.id)).toHaveLength(1);
    expect((await membership(p.id)).status).toBe("active");
    await db.run(sql`update settings set value = 'false'`);
    await runBilling(at("2036-04-10"));
    expect(await charges(p.id)).toHaveLength(2);
  });
  it("let someone leave an unpaid bill without paying for it", async () => {
    const [c, d] = [await creator(), await creator()], p = await person();
    await join(p.id, joining(c), at("2037-01-01"));
    await join(p.id, joining(d), at("2037-01-01"));
    testPayments.outcome = (id) => (id === p.id ? "failed" : "succeeded");
    await runBilling(at("2037-02-01"));
    const m = (await db.one(sql`select id from memberships where user_id = ${p.id} and creator_id = ${c.creatorId}`))!;
    await setMembership(p.id, m.id, "ending", at("2037-02-01"));
    testPayments.outcome = () => "succeeded";
    await runBilling(at("2037-02-02"));
    expect((await charges(p.id)).at(-1)!.pence).toBe(withVat(500));
    await booksBalance();
  });
});

describe("money out", () => {
  it("refunds everything within 14 days, ends access and leaves the creator owing nothing", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c, { interval: "year" }), at("2038-01-01"));
    const m = await membership(p.id);
    await expect(setMembership(p.id, m.id, "refund", at("2038-01-20"))).rejects.toThrow(/14 days/);
    await setMembership(p.id, m.id, "refund", at("2038-01-10"));
    expect((await charges(p.id))[0].refunded).toBe(true);
    expect((await membership(p.id)).status).toBe("ended");
    expect((await db.one(sql`select sum(pence) as n from ledger_entries where account = 'creator' and creator_id = ${c.creatorId}`))!.n).toBe(0);
    const bill = (await db.one(sql`select id from invoices where user_id = ${p.id}`))!.id;
    await expect(refund(bill)).rejects.toThrow(/Only a paid bill/);
    await booksBalance();
  });
  it("pays each creator once a month, for finished months only", async () => {
    const c = await creator(), p = await person();
    for (const x of [p, await person(), await person()]) await join(x.id, joining(c), at("2039-01-20"));
    await runPayouts(at("2039-01-25"));
    await runPayouts(at("2039-02-04"));
    const mine = () => db.all(sql`select * from payouts where creator_id = ${c.creatorId}`);
    expect(await mine()).toHaveLength(0);
    await Promise.all([runPayouts(at("2039-02-05")), runPayouts(at("2039-02-05"))]);
    await runPayouts(at("2039-02-06"));
    expect((await mine()).map((x) => x.pence)).toEqual([446 * 3]);
    await booksBalance();
  });
  it("waits until a creator is owed £10, then pays every waiting month together", async () => {
    const c = await creator(), mine = () => db.all(sql`select to_char(month, 'YYYY-MM') as month, pence from payouts where creator_id = ${c.creatorId} order by month`);
    for (const month of ["2040-01", "2040-02", "2040-03"]) await join((await person()).id, joining(c), at(`${month}-20`));
    for (const month of ["2040-02", "2040-03"]) await runPayouts(at(`${month}-05`));
    expect(await mine()).toEqual([]);
    expect((await earningsOf(c.creatorId)).map((m) => m.payoutDate)).toEqual([null, null, null]);
    await runPayouts(at("2040-04-05"));
    expect(await mine()).toEqual([{ month: "2040-03", pence: 446 * 3 }]);
    expect((await earningsOf(c.creatorId)).map((m) => m.payoutDate?.slice(0, 10))).toEqual(["2040-04-05", "2040-04-05", "2040-04-05"]);
    await booksBalance();
  });
  it("pays exactly £10, but not a penny less", async () => {
    for (const [pence, sent] of [[999, 0], [1000, 1]] as const) {
      const c = await creator(), txn = randomUUID();
      await tx(async (q) => {
        await q.run(sql`insert into ledger_entries (txn, kind, account, creator_id, pence, at) values (${txn}, 'payout', 'creator', ${c.creatorId}, ${-pence}, ${at("2041-01-10")}), (${txn}, 'payout', 'cash', null, ${pence}, ${at("2041-01-10")})`);
      });
      await runPayouts(at("2041-02-05"));
      expect(await db.all(sql`select 1 from payouts where creator_id = ${c.creatorId}`)).toHaveLength(sent);
    }
  });
  it("sends a creator who leaves whatever they're owed, however small", async () => {
    const c = await creator(), p = await person();
    await join(p.id, joining(c), at("2042-01-20"));
    await runPayouts(at("2042-02-05"));
    await db.run(sql`update memberships set status = 'ended', paid_until = now() where creator_id = ${c.creatorId}`);
    expect((await c.act("deleteAccount")).status).toBe(200);
    await runPayouts(at("2042-02-06"));
    await runPayouts(at("2042-03-05"));
    expect((await db.all(sql`select pence from payouts where creator_id = ${c.creatorId}`)).map((x) => x.pence)).toEqual([446]);
    await booksBalance();
  });
});

describe("the ledger", () => {
  it("can't be edited, deleted or left unbalanced", async () => {
    await expect(db.run(sql`update ledger_entries set pence = 0`)).rejects.toThrow(/cannot be changed/);
    await expect(db.run(sql`delete from ledger_entries`)).rejects.toThrow(/cannot be changed/);
    await expect(db.run(sql`insert into ledger_entries (txn, kind, account, pence, at) values (gen_random_uuid(), 'charge', 'cash', 5, now())`)).rejects.toThrow(/does not balance/);
  });
});

it("reminds people before long plans renew, once", async () => {
  const c = await creator(), p = await person();
  await join(p.id, joining(c, { interval: "year" }), at("2040-01-01"));
  await remind(at("2040-12-01"));
  await remind(at("2040-12-25"));
  await remind(at("2040-12-26"));
  expect((await db.one(sql`select count(*) as n from emails where recipient = ${p.email} and subject like 'Reminder%'`))!.n).toBe(1);
});

it("survives a simulated year and a half of mixed behaviour", async () => {
  let r = 7;
  const chance = () => (r = (r * 48271) % 2147483647) / 2147483647;
  const makers = await Promise.all(Array.from({ length: 4 }, () => creator()));
  const fans = await Promise.all(Array.from({ length: 30 }, () => person()));
  for (const [i, f] of fans.entries()) await db.run(sql`update profiles set billing_day = ${1 + (i % 31)} where user_id = ${f.id}`);
  const start = at("2043-07-01"); // runs through the leap day in February 2044
  testPayments.outcome = () => { const x = chance(); return x < 0.08 ? "failed" : x < 0.12 ? "lost" : "succeeded"; };
  for (let d = 0; d < 550; d++) {
    const now = new Date(start.getTime() + d * 86_400_000);
    for (const f of fans) {
      const x = chance();
      if (x < 0.012) { const c = makers[Math.floor(chance() * 4)]; await join(f.id, joining(c, { tierId: chance() < 0.5 ? c.five : c.ten, interval: (["month", "month", "quarter", "year"] as const)[Math.floor(chance() * 4)] }), now).catch(() => {}); }
      else if (x < 0.02) {
        const m = await db.one(sql`select * from memberships where user_id = ${f.id} and status <> 'ended' order by id limit 1`);
        if (!m) continue;
        const y = chance(), c = makers.find((k) => k.creatorId === m.creator_id)!;
        if (y < 0.3) await changePlan(f.id, m.id, c.ten, "month").catch(() => {});
        else await setMembership(f.id, m.id, y < 0.5 ? "paused" : y < 0.7 ? "active" : y < 0.9 ? "ending" : "refund", now).catch(() => {});
      }
    }
    await runBilling(now);
    await runPayouts(now);
  }
  testPayments.outcome = () => "succeeded";
  const end = new Date(start.getTime() + 560 * 86_400_000);
  for (let d = 550; d <= 560; d++) await runBilling(new Date(start.getTime() + d * 86_400_000));
  await booksBalance();
  const ids = fans.map((f) => f.id);
  // Nobody active has slipped through unpaid, and no period was billed twice.
  expect(await db.all(sql`select id from memberships where user_id = any(${ids}) and status = 'active' and paid_until <= ${end}`)).toEqual([]);
  expect(await db.all(sql`select 1 from invoices where user_id = any(${ids}) and status = 'open'`)).toEqual([]);
  expect(await db.all(sql`select membership_id, paid_until from invoice_lines l join invoices i on i.id = l.invoice_id where i.user_id = any(${ids}) and i.status = 'paid' group by 1, 2 having count(*) > 1`)).toEqual([]);
  const n = (await db.one(sql`select count(*) as n from invoices where user_id = any(${ids}) and status = 'paid'`))!.n;
  expect(n).toBeGreaterThan(400);
});

/*
 * npm run stripe-check: runs the real flows with your own Stripe test keys, on
 * the wiped-every-time test database. No real money can move, because it stops
 * unless the key is a test key.
 */
export {};
const key = process.env.STRIPE_SECRET_KEY ?? "";
if (!/^(sk|rk)_test_/.test(key)) { console.error("Put your Stripe test keys in .env first. STRIPE_SECRET_KEY should start with sk_test_."); process.exit(1); }
Object.assign(process.env, { NODE_ENV: "test", STORAGE_DIR: ".storage-test", DATABASE_URL: process.env.TEST_DATABASE_URL ?? "postgres://app:app@localhost:5432/app_test" });

const { db, migrate, pool, sql } = await import("../src/db");
if (!new URL(process.env.DATABASE_URL!).pathname.endsWith("_test")) throw new Error("This only runs on a database whose name ends in _test.");
await pool.query("drop schema public cascade; create schema public;");
await migrate();
const { client } = await import("../src/stripe");
const { runBilling, runPayouts } = await import("../src/billing");
const { handleEvent } = await import("../src/webhooks");
const { joining, person, server } = await import("./help");
type Session = Awaited<ReturnType<typeof person>>;

const stripe = client(), customers: string[] = [];
let failed = 0;
async function step(what: string, run: () => Promise<string | void>) {
  try { const note = await run(); console.log(`  OK    ${what}${note ? ` (${note})` : ""}`); } catch (err) { failed += 1; console.log(`  FAIL  ${what}\n        ${err instanceof Error ? err.message : err}`); }
}
const must = (ok: unknown, what: string) => { if (!ok) throw new Error(what); };
const token = async (card: string) => (await stripe.testHelpers.confirmationTokens.create({ payment_method: card, setup_future_usage: "off_session" })).id;
/** Marks them ready to be paid, because Stripe's identity checks need a person. */
async function creator() {
  const p = await person("Maker");
  await p.act("becomeCreator", { name: `Check ${Date.now()}`, category: "Comics", tagline: "Things" });
  const c = (await db.one(sql`update creators set payouts_ready = true where user_id = ${p.id} returning id`))!;
  const { body } = await p.act("saveTier", { name: "Five", pricePence: 500, description: "", benefits: [] });
  return { ...p, creatorId: c.id as string, five: body.tiers![0].id };
}
const join = async (p: Session, c: { creatorId: string; five: string }, card: string) => {
  const r = await p.act("join", joining(c, { token: await token(card) }));
  const cus = (await db.one(sql`select stripe_customer from profiles where user_id = ${p.id}`))!.stripe_customer;
  if (cus) customers.push(cus);
  return r;
};
const status = async (p: Session) => (await db.one(sql`select status from memberships where user_id = ${p.id} order by started_at desc limit 1`))?.status;
const renew = async (p: Session) => {
  await db.run(sql`update memberships set paid_until = now() - interval '1 day' where user_id = ${p.id}`);
  await db.run(sql`update profiles set next_bill_on = current_date where user_id = ${p.id}`);
  await runBilling();
};
const intentOf = async (p: Session) => (await db.one(sql`select a.reference from payment_attempts a join invoices i on i.id = a.invoice_id where i.user_id = ${p.id} order by a.created_at desc limit 1`))!.reference as string;

console.log("\nChecking Stripe with your test keys\n");
await step("The key works and is in test mode", async () => { must(!(await stripe.balance.retrieve()).livemode, "That's a live key."); });
const c = await creator(), good = await person("Good");
await step("Joining takes a payment and saves the card", async () => {
  const r = await join(good, c, "pm_card_visa");
  must(r.status === 200, r.body.error ?? r.raw);
  must((await status(good)) === "active", "The membership didn't open.");
  return (await good.get("/api/me")).body.viewer!.methodLabel ?? "";
});
await step("Stripe tells us its real fee", async () => {
  const f = (await db.one(sql`select fee_pence from invoices where user_id = ${good.id}`))!.fee_pence;
  must(f !== null, "Stripe didn't say. Our estimate would be used instead.");
  return `${f}p on £6.00`;
});
await step("A renewal charges the saved card with nobody there", async () => { await renew(good); must((await status(good)) === "active", `The membership is ${await status(good)}.`); must((await db.one(sql`select count(*) as n from invoices where user_id = ${good.id} and status = 'paid'`))!.n === 2, "There should be two paid bills."); });
await step("A declined card gives nothing and says why", async () => { const p = await person("Declined"), r = await join(p, c, "pm_card_visa_chargeDeclined"); must(r.status === 402, `Expected a decline, got ${r.raw}`); must(!(await status(p)), "A membership opened."); return r.body.error; });
await step("A card that needs approval asks for it, and can be stopped", async () => {
  const p = await person("Approver"), r = await join(p, c, "pm_card_authenticationRequired");
  must(r.body.secret, `Expected an approval step, got ${r.raw.slice(0, 200)}`);
  must((await p.act("checkPayment", { id: r.body.id, stopped: true })).status === 402, "It wasn't stopped.");
  must((await stripe.paymentIntents.retrieve(await intentOf(p))).status === "canceled", "The payment could still be completed.");
});
await step("A card that fails later is retried, not lost", async () => { const p = await person("Later"), r = await join(p, c, "pm_card_visa"); must(r.status === 200, r.raw); const pm = await stripe.paymentMethods.attach("pm_card_chargeCustomerFail", { customer: customers.at(-1)! }); await db.run(sql`update profiles set stripe_method = ${pm.id} where user_id = ${p.id}`); await renew(p); must((await status(p)) === "past_due", `The membership is ${await status(p)}.`); });
await step("A refund goes back through Stripe", async () => {
  const p = await person("Refund");
  must((await join(p, c, "pm_card_visa")).status === 200, "Couldn't join.");
  const m = (await db.one(sql`select id from memberships where user_id = ${p.id}`))!, r = await p.act("setMembership", { membershipId: m.id, status: "refund" });
  must(r.status === 200, r.body.error ?? r.raw);
  const pi = await stripe.paymentIntents.retrieve(await intentOf(p), { expand: ["latest_charge"] });
  must((pi.latest_charge as { refunded: boolean }).refunded, "Stripe doesn't show a refund.");
});
await step("A dispute is recorded and ends the membership", async () => {
  const p = await person("Dispute");
  must((await join(p, c, "pm_card_createDispute")).status === 200, "Couldn't join.");
  const intent = await intentOf(p);
  for (let i = 0; i < 10; i++) {
    const [d] = (await stripe.disputes.list({ payment_intent: intent })).data;
    if (d) { await handleEvent({ type: "charge.dispute.created", id: d.id }); if ((await status(p)) === "ended") return; }
    await new Promise((r) => setTimeout(r, 2000));
  }
  throw new Error("Stripe didn't open the test dispute in time. Run this again.");
});
await step("Creators can be sent to Stripe's identity checks", async () => {
  const r = await c.act("payoutPage");
  must(r.body.url, `${r.body.error ?? r.raw} Is Connect turned on in your Stripe dashboard?`);
  return `finish by hand to test payouts: ${r.body.url}`;
});
await step("A creator Stripe hasn't checked isn't paid, and the money stays owed", async () => {
  await db.run(sql`update creators set payouts_ready = true where id = ${c.creatorId}`);
  await runPayouts(new Date(Date.UTC(new Date().getUTCFullYear(), new Date().getUTCMonth() + 1, 5)));
  const x = await db.one(sql`select status, tries from payouts where creator_id = ${c.creatorId}`);
  must(x?.status === "sending" && x.tries === 1, `Expected a refusal, got ${JSON.stringify(x ?? null)}`);
});
await step("Our books balance", async () => { must((await db.one(sql`select coalesce(sum(pence), 0) as n from ledger_entries`))!.n === 0, "They don't add up to zero."); });

for (const id of new Set(customers)) await stripe.customers.del(id).catch(() => {});
console.log(failed ? `\n${failed} failed. The lines above say why. They don't include your keys, so they're safe to share.\n` : "\nEverything worked.\n");
await (await server()).close();
await pool.end();
process.exit(failed ? 1 : 0);

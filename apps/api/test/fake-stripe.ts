import { createHmac, randomBytes } from "node:crypto";
import { type IncomingMessage, createServer } from "node:http";

/*
 * A small stand-in for Stripe's servers. It keeps payments in memory and follows
 * the parts of Stripe's behaviour our code relies on: idempotency keys, payment
 * states, and errors. It can't prove we've understood Stripe. Only the check in
 * live-check.ts, which uses real test keys, can do that.
 *
 * What a card does is in its token: ok, declined, 3ds (the bank asks every
 * time), 3ds_once, slow (the bank answers later) and later_declined (works once).
 */
const MOCK = process.env.STRIPE_MOCK_URL, realFetch = globalThis.fetch;
type Obj = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
const id = (p: string) => `${p}_${randomBytes(9).toString("hex")}`;
class Refuse { constructor(readonly status: number, readonly error: Obj) {} }
const invalid = (message: string, code?: string, param?: string) => new Refuse(400, { type: "invalid_request_error", message, code, param });

export function fakeStripe() {
  const all: Record<string, Map<string, Obj>> = {};
  const of = (kind: string) => (all[kind] ??= new Map());
  const find = (kind: string, key: string) => { const o = of(kind).get(key); if (!o) throw invalid(`No such ${kind}: '${key}'`, "resource_missing", kind === "payment_method" ? "payment_method" : "id"); return o; };
  const seen = new Map<string, { body: string; status: number; reply: Obj }>();
  const control = { /** Do the work, then drop the reply. */ loseNext: 0, balance: 10_000_000, fee: (pence: number) => Math.round(pence * 0.015) + 20, /** What Stripe's own mock server says is wrong with our requests, when there is one. */ complaints: [] as string[], compared: 0 };

  const method = (token: string, customer: string) => {
    if (token.startsWith("used_")) throw invalid("That confirmation token was already used.", "confirmation_token_already_used");
    const pm = { id: id("pm"), object: "payment_method", type: "card", customer, behaviour: token.replace(/^ctoken_/, "").split("-")[0], used: 0, disputes: token.includes("dispute"), card: { brand: "visa", last4: token.includes("other") ? "1111" : "4242", wallet: token.includes("apple") ? { type: "apple_pay" } : null } };
    of("payment_method").set(pm.id, pm);
    return pm;
  };
  const succeed = (pi: Obj) => {
    const bt = { id: id("txn"), object: "balance_transaction", amount: pi.amount, fee: control.fee(pi.amount), currency: "gbp" };
    const ch = { id: id("ch"), object: "charge", amount: pi.amount, amount_refunded: 0, refunded: false, payment_intent: pi.id, balance_transaction: bt };
    of("charge").set(ch.id, ch);
    Object.assign(pi, { status: "succeeded", latest_charge: ch.id, last_payment_error: null });
    if (find("payment_method", pi.payment_method).disputes) actions.dispute(pi.id);
  };
  const fail = (pi: Obj, message = "Your card was declined.", code = "card_declined") => { pi.status = "requires_payment_method"; pi.last_payment_error = { type: "card_error", code, message }; };
  const view = (pi: Obj, expand: string[] = []) => {
    const o: Obj = { ...pi };
    if (expand.includes("payment_method") && o.payment_method) o.payment_method = find("payment_method", o.payment_method);
    if (expand.some((e) => e.startsWith("latest_charge")) && o.latest_charge) o.latest_charge = expand.includes("latest_charge.balance_transaction") ? find("charge", o.latest_charge) : { ...find("charge", o.latest_charge), balance_transaction: "txn" };
    return o;
  };

  function confirm(pi: Obj, p: Obj) {
    if (!["requires_payment_method", "requires_confirmation"].includes(pi.status)) throw invalid(`This PaymentIntent's status is ${pi.status}.`, "payment_intent_unexpected_state");
    const off = p.off_session === "true";
    if (p.confirmation_token) pi.payment_method = method(p.confirmation_token, pi.customer).id;
    if (!pi.payment_method) throw invalid("You cannot confirm this PaymentIntent because it's missing a payment method.", "payment_intent_unexpected_state");
    const pm = find("payment_method", pi.payment_method);
    pm.used += 1;
    if (pm.behaviour === "declined" || (pm.behaviour === "later_declined" && pm.used > 1)) fail(pi);
    else if (pm.behaviour === "3ds" || (pm.behaviour === "3ds_once" && pm.used === 1)) {
      if (off) fail(pi, "This payment needs approval.", "authentication_required"); else pi.status = "requires_action";
    } else if (pm.behaviour === "slow") pi.status = "processing";
    else succeed(pi);
    if (pi.last_payment_error) throw new Refuse(402, { ...pi.last_payment_error, payment_intent: pi });
  }

  function route(m: string, path: string, p: Obj): Obj {
    const [, , kind, key, verb] = path.split("/");
    const list = (data: Obj[]) => ({ object: "list", data, has_more: false, url: path });
    const expand: string[] = p.expand ?? [];
    if (kind === "customers" && m === "POST") { const c = { id: id("cus"), object: "customer", email: p.email }; of("customer").set(c.id, c); return c; }
    if (kind === "customers" && m === "DELETE") { find("customer", key).deleted = true; return { id: key, object: "customer", deleted: true }; }
    if (kind === "payment_intents") {
      if (!key) {
        if (!p.amount || p.currency !== "gbp") throw invalid("Missing amount.");
        find("customer", p.customer);
        if (p.payment_method) find("payment_method", p.payment_method);
        const pi: Obj = { id: id("pi"), object: "payment_intent", amount: +p.amount, currency: "gbp", customer: p.customer, metadata: p.metadata ?? {}, payment_method: p.payment_method ?? null, status: p.payment_method ? "requires_confirmation" : "requires_payment_method", last_payment_error: null, latest_charge: null };
        pi.client_secret = `${pi.id}_secret_x`;
        of("payment_intent").set(pi.id, pi);
        return view(pi, expand);
      }
      const pi = find("payment_intent", key);
      if (verb === "confirm") confirm(pi, p);
      if (verb === "cancel") {
        if (["succeeded", "canceled", "processing"].includes(pi.status)) throw invalid(`You cannot cancel this PaymentIntent because it has a status of ${pi.status}.`, "payment_intent_unexpected_state");
        pi.status = "canceled";
      }
      return view(pi, expand);
    }
    if (kind === "setup_intents") {
      if (!key) {
        const pm = method(p.confirmation_token, p.customer), si: Obj = { id: id("seti"), object: "setup_intent", customer: p.customer, payment_method: pm.id, status: pm.behaviour === "3ds" ? "requires_action" : "succeeded", last_setup_error: null, created: Math.floor(Date.now() / 1000) };
        si.client_secret = `${si.id}_secret_x`;
        if (pm.behaviour === "declined") throw new Refuse(402, { type: "card_error", code: "card_declined", message: "Your card was declined." });
        of("setup_intent").set(si.id, si);
        return si;
      }
      const si = find("setup_intent", key);
      return expand.includes("payment_method") ? { ...si, payment_method: find("payment_method", si.payment_method) } : si;
    }
    if (kind === "payment_methods" && verb === "attach") return method("ctoken_declined", p.customer);
    if (kind === "payment_methods") return find("payment_method", key);
    if (kind === "charges") return find("charge", key);
    if (kind === "disputes") return key ? find("dispute", key) : list([...of("dispute").values()].filter((d) => d.payment_intent === p.payment_intent));
    if (kind === "test_helpers") {
      const how: Record<string, string> = { pm_card_visa: "ok", pm_card_visa_chargeDeclined: "declined", pm_card_authenticationRequired: "3ds", pm_card_chargeCustomerFail: "later_declined", pm_card_createDispute: "ok-dispute" };
      return { id: `ctoken_${how[p.payment_method]}`, object: "confirmation_token" };
    }
    if (kind === "balance") return { object: "balance", livemode: false, available: [{ amount: control.balance, currency: "gbp" }] };
    if (kind === "refunds") {
      if (key) return find("refund", key);
      const pi = find("payment_intent", p.payment_intent), ch = find("charge", pi.latest_charge);
      if (ch.disputed) throw invalid("This charge has been charged back.", "charge_disputed");
      if (ch.refunded) throw invalid("Charge has already been refunded.", "charge_already_refunded");
      const amount = p.amount ? +p.amount : ch.amount - ch.amount_refunded;
      if (amount > ch.amount - ch.amount_refunded) throw invalid("Refund amount is greater than unrefunded amount on charge.");
      ch.amount_refunded += amount;
      ch.refunded = ch.amount_refunded === ch.amount;
      const r = { id: id("re"), object: "refund", amount, status: "succeeded" };
      of("refund").set(r.id, r);
      return r;
    }
    if (kind === "transfers") {
      if (m === "GET") return list([...of("transfer").values()].filter((t) => t.transfer_group === p.transfer_group && t.destination === p.destination));
      if (find("account", p.destination).status !== "active") throw invalid("Your destination account needs to have at least one of the following capabilities enabled: transfers.", "insufficient_capabilities_for_transfer");
      if (+p.amount > control.balance) throw invalid("You have insufficient available funds in your Stripe account.", "balance_insufficient");
      control.balance -= +p.amount;
      const t = { id: id("tr"), object: "transfer", amount: +p.amount, destination: p.destination, transfer_group: p.transfer_group };
      of("transfer").set(t.id, t);
      return t;
    }
    if (path.startsWith("/v2/core/accounts")) {
      const [, , , , account] = path.split("/");
      if (m === "POST") { const a: Obj = { id: id("acct"), object: "v2.core.account", contact_email: p.contact_email, status: p.configuration.recipient.capabilities.stripe_balance.stripe_transfers.requested ? "restricted" : "none" }; of("account").set(a.id, a); return a; }
      const a = find("account", account);
      return { ...a, configuration: String(p.include).includes("configuration.recipient") ? { recipient: { capabilities: { stripe_balance: { stripe_transfers: { status: a.status } } } } } : null };
    }
    if (path === "/v2/core/account_links") { find("account", p.account); return { object: "v2.core.account_link", account: p.account, url: `https://connect.stripe.com/test/${p.use_case.type}`, use_case: p.use_case }; }
    throw new Refuse(404, { type: "invalid_request_error", message: `Unrecognized request URL (${m}: ${path}).` });
  }

  /** Turns `a[b]=1` into { a: { b: "1" } }. */
  const parse = (text: string) => {
    const out: Obj = {};
    for (const [k, v] of new URLSearchParams(text)) {
      const path = k.replaceAll("]", "").split("[");
      let o = out;
      path.forEach((part, i) => { if (i === path.length - 1) o[part] = v; else o = o[part] ??= /^\d*$/.test(path[i + 1]) ? [] : {}; });
    }
    return out;
  };
  const read = async (req: IncomingMessage) => { const parts: Buffer[] = []; for await (const c of req) parts.push(c as Buffer); return Buffer.concat(parts).toString(); };

  const actions = {
    /** The person approves, or refuses, a payment on their bank's page. */
    approve(secret: string, yes = true) {
      const key = secret.split("_secret_")[0], pi = of("payment_intent").get(key) ?? find("setup_intent", key);
      if (pi.status !== "requires_action") return pi;
      if (key.startsWith("seti")) { pi.status = yes ? "succeeded" : "requires_payment_method"; if (!yes) pi.last_setup_error = { message: "We couldn't confirm it was you." }; } else if (yes) succeed(pi); else fail(pi, "We couldn't confirm it was you.", "payment_intent_authentication_failure");
      return pi;
    },
    /** The bank answers a slow payment. */
    answer(intent: string, yes = true) { const pi = find("payment_intent", intent); if (yes) succeed(pi); else fail(pi); },
    dispute(intent: string) {
      const pi = find("payment_intent", intent), ch = find("charge", pi.latest_charge);
      ch.disputed = true;
      const d: Obj = { id: id("du"), object: "dispute", amount: pi.amount, payment_intent: pi.id, status: "needs_response", evidence_details: { due_by: 1_900_000_000 }, balance_transactions: [{ amount: -pi.amount, fee: 2000 }] };
      of("dispute").set(d.id, d);
      return d;
    },
    verify(account: string, status = "active") { find("account", account).status = status; },
  };

  const server = createServer(async (req, res) => {
    const url = new URL(req.url!, "http://x"), text = await read(req), key = req.headers["idempotency-key"] as string | undefined;
    const reply = (status: number, body: Obj) => { res.writeHead(status, { "content-type": "application/json", "request-id": id("req"), "stripe-should-retry": "false", "access-control-allow-origin": "*" }); res.end(JSON.stringify(body)); };
    if (url.pathname.startsWith("/_test/")) {
      const [, , name, ...args] = url.pathname.split("/").map(decodeURIComponent);
      const done = (actions as Obj)[name](args[0] === "latest" ? [...of(args[1]).keys()].at(-1) : args[0], ...(args[0] === "latest" ? [] : args.slice(1).map((a) => a !== "no")));
      return reply(200, done ?? {});
    }
    if (!/^Bearer sk_test_/.test(req.headers.authorization ?? "")) return reply(401, { error: { type: "invalid_request_error", message: "Invalid API Key provided" } });
    const p = { ...parse(url.search.slice(1)), ...(req.headers["content-type"]?.includes("json") ? JSON.parse(text || "{}") : parse(text)) };
    if (MOCK && !url.pathname.startsWith("/v2/")) {
      // Stripe publishes a mock server that checks requests against its official description of the API.
      const r = await realFetch(`${MOCK}${req.url}`, { method: req.method, headers: { authorization: req.headers.authorization!, "content-type": "application/x-www-form-urlencoded" }, ...(req.method === "POST" ? { body: text } : {}) });
      control.compared += 1;
      if (r.status >= 400) control.complaints.push(`${req.method} ${url.pathname.replace(/_[0-9a-f]{18}/g, "_x")}: ${((await r.json()) as Obj).error?.message}`);
    }
    let status = 200, body: Obj;
    const old = key && req.method === "POST" ? seen.get(key) : undefined;
    if (old) {
      if (old.body !== url.pathname + text) return reply(400, { error: { type: "idempotency_error", message: "Keys for idempotent requests can only be used with the same parameters they were first used with." } });
      ({ status, reply: body } = old);
    } else {
      try { body = structuredClone(route(req.method!, url.pathname, p)); } catch (err) {
        if (!(err instanceof Refuse)) { console.error(err); throw err; }
        status = err.status; body = structuredClone({ error: err.error });
      }
      if (key && req.method === "POST") seen.set(key, { body: url.pathname + text, status, reply: body });
    }
    if (control.loseNext > 0 && req.method === "POST") { control.loseNext -= 1; return void res.destroy(); }
    reply(status, body);
  });

  /** Signs an event the way Stripe does. */
  const sign = (type: string, object: Obj, secret: string, at = Math.floor(Date.now() / 1000)) => {
    const payload = JSON.stringify(type.startsWith("v2.") ? { id: id("evt"), object: "v2.core.event", type, created: new Date().toISOString(), livemode: false, related_object: { id: object.id, type: "v2.core.account", url: "/" } } : { id: id("evt"), object: "event", type, api_version: "x", created: at, data: { object } });
    return { payload, signature: `t=${at},v1=${createHmac("sha256", secret).update(`${at}.${payload}`).digest("hex")}` };
  };
  return { server, control, of, sign, ...actions, listen: (port = 0) => new Promise<number>((r) => server.listen(port, "127.0.0.1", () => r((server.address() as { port: number }).port))) };
}

// Run on its own for the browser tests: tsx test/fake-stripe.ts 4242
if (process.argv[1]?.endsWith("fake-stripe.ts")) await fakeStripe().listen(Number(process.argv[2]));

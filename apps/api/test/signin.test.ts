import { generateKeyPairSync, verify } from "node:crypto";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { db, pool, sql } from "../src/db";
import { askForLink, cookiesOf, origin, person, server, session, tokenFor, useToken } from "./help";

afterEach(() => vi.unstubAllGlobals());
afterAll(async () => { await (await server()).close(); await pool.end(); });
const fresh = (n: string) => `${n}-${Date.now()}-${Math.floor(Math.random() * 1e6)}@example.com`;
const accounts = (userId: string) => db.all(sql`select * from account where "userId" = ${userId}`);

/** Plays the part of Google: hands back a signed-looking card saying who the person is. */
async function google(claims: { sub: string; email: string; email_verified?: boolean; name?: string }, cookie = "", link = false) {
  const app = await server(), headers = { origin, "content-type": "application/json", cookie };
  const start = await app.inject({ method: "POST", url: link ? "/api/auth/link-social" : "/api/auth/sign-in/social", headers, payload: { provider: "google", callbackURL: "/feed", errorCallbackURL: "/signin" } });
  const url = new URL(start.json().url);
  expect(url.origin).toBe("https://accounts.google.com");
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const id_token = `${part({ alg: "RS256", kid: "x" })}.${part({ iss: "https://accounts.google.com", aud: "test-google-id", iat: now, exp: now + 3600, email_verified: true, name: "From Google", ...claims })}.x`;
  vi.stubGlobal("fetch", async (u: string | URL | Request) => {
    expect(String(u instanceof Request ? u.url : u)).toContain("oauth2.googleapis.com/token");
    return Response.json({ access_token: "SECRET-TOKEN", refresh_token: "SECRET-TOKEN", id_token, token_type: "Bearer", expires_in: 3600, scope: "openid email profile" });
  });
  const back = await app.inject({ url: `/api/auth/callback/google?code=abc&state=${url.searchParams.get("state")}`, headers: { cookie: [cookie, cookiesOf(start)].filter(Boolean).join("; ") } });
  return { status: back.statusCode, to: String(back.headers.location), who: session(cookiesOf(back)), raw: back };
}

describe("links by email", () => {
  it("make an account once, and work only once", async () => {
    const email = fresh("link");
    await askForLink(email, "Lin");
    const token = await tokenFor(email), r = await useToken(token);
    expect(r.json().user).toMatchObject({ email, name: "Lin", emailVerified: true });
    expect(cookiesOf(await useToken(token))).not.toContain("session_token");
    await askForLink(email.toUpperCase());
    expect((await db.one(sql`select count(*) as n from "user" where email = ${email}`))!.n).toBe(1);
  });
  it("run out, and are never stored as they are", async () => {
    const email = fresh("late");
    await askForLink(email);
    const token = await tokenFor(email);
    expect(await db.all(sql`select 1 from verification where identifier like ${`%${token}%`} or value like ${`%${token}%`}`)).toEqual([]);
    await db.run(sql`update verification set "expiresAt" = now() - interval '1 second' where value like ${`%${email}%`}`);
    expect(cookiesOf(await useToken(token))).not.toContain("session_token");
  });
  it("say the same thing whether or not the account exists, and stay on this site", async () => {
    const p = await person("Known");
    const [a, b] = [await askForLink(p.email), await askForLink(fresh("unknown"))];
    expect([a.statusCode, a.body]).toEqual([b.statusCode, b.body]);
    const evil = await (await server()).inject({ method: "POST", url: "/api/auth/sign-in/magic-link", headers: { origin, "content-type": "application/json" }, payload: { email: p.email, callbackURL: "https://evil.example" } });
    expect(evil.statusCode).toBe(403);
  });
});

describe("passwords", () => {
  it("are gone", async () => {
    const app = await server(), headers = { origin, "content-type": "application/json" };
    for (const path of ["sign-up/email", "sign-in/email"]) {
      const r = await app.inject({ method: "POST", url: `/api/auth/${path}`, headers, payload: { name: "X", email: fresh("x"), password: "correct horse battery" } });
      expect(r.statusCode).toBeGreaterThanOrEqual(400);
    }
    expect(await db.all(sql`select 1 from account where password is not null`)).toEqual([]);
  });
});

describe("Google", () => {
  it("makes an account, signs back in to the same one, and keeps no Google keys", async () => {
    const claims = { sub: `g${Date.now()}`, email: fresh("goog") };
    const first = await google(claims), again = await google(claims);
    expect(first.to).toMatch(/\/feed$/);
    const [a, b] = [(await first.who.get("/api/me")).body.viewer!, (await again.who.get("/api/me")).body.viewer!];
    expect(a).toMatchObject({ email: claims.email, name: "From Google" });
    expect(b.id).toBe(a.id);
    expect(JSON.stringify(await accounts(a.id))).not.toContain("SECRET-TOKEN");
    expect(JSON.stringify(await accounts(a.id))).not.toMatch(/"idToken":"/);
  });
  it("joins up with an account that uses the same confirmed email", async () => {
    const p = await person("Both");
    const r = await google({ sub: `same${Date.now()}`, email: p.email });
    expect((await r.who.get("/api/me")).body.viewer!.id).toBe(p.id);
  });
  it("can't take over an account when Google hasn't confirmed the email", async () => {
    const p = await person("Victim");
    const r = await google({ sub: `bad${Date.now()}`, email: p.email, email_verified: false });
    expect(r.to).toContain("error=");
    expect((await r.who.get("/api/me")).body.viewer).toBeNull();
    expect(await accounts(p.id)).toHaveLength(0);
  });
  it("won't make an account from an unconfirmed email", async () => {
    const r = await google({ sub: `un${Date.now()}`, email: fresh("un"), email_verified: false });
    expect(r.to).toContain("email_not_verified");
    expect((await r.who.get("/api/me")).body.viewer).toBeNull();
  });
  it("can't be connected without a recent sign-in", async () => {
    const p = await person("Unlocked");
    await askForLink(p.email);
    const cookie = cookiesOf(await useToken(await tokenFor(p.email)));
    await db.run(sql`update session set "createdAt" = now() - interval '1 hour' where "userId" = ${p.id}`);
    const r = await (await server()).inject({ method: "POST", url: "/api/auth/link-social", headers: { origin, "content-type": "application/json", cookie }, payload: { provider: "google", callbackURL: "/settings" } });
    expect([r.statusCode, r.json().code]).toEqual([403, "SESSION_NOT_FRESH"]);
  });
  it("can be connected from Settings even when its email is different, but not if someone else has it", async () => {
    const p = await person("Hidden"), q = await person("Other"), claims = { sub: `link${Date.now()}`, email: fresh("relay") };
    const cookie = async (email: string) => { await askForLink(email); return cookiesOf(await useToken(await tokenFor(email))); };
    expect((await google(claims, await cookie(p.email), true)).to).toMatch(/\/feed$/);
    const back = await google(claims);
    expect((await back.who.get("/api/me")).body.viewer!.id).toBe(p.id);
    expect((await google(claims, await cookie(q.email), true)).to).toContain("error=");
  });
  it("doesn't let suspended people back in", async () => {
    const claims = { sub: `sus${Date.now()}`, email: fresh("sus") };
    const id = (await (await google(claims)).who.get("/api/me")).body.viewer!.id;
    await db.run(sql`update profiles set suspended_at = now() where user_id = ${id}`);
    const r = await google(claims);
    expect(r.to).toContain("SUSPENDED");
    expect((await r.who.get("/api/me")).body.viewer).toBeNull();
  });
});

it("signs Apple's note correctly", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "P-256" });
  const { env } = await import("../src/env");
  Object.assign(env, { APPLE_CLIENT_ID: "app.site", APPLE_TEAM_ID: "TEAM", APPLE_KEY_ID: "KEY", APPLE_PRIVATE_KEY: privateKey.export({ type: "pkcs8", format: "pem" }).toString().replaceAll("\n", "\\n") });
  const { appleSecret } = await import("../src/auth");
  const [head, body, mark] = appleSecret().split(".");
  expect(verify("sha256", Buffer.from(`${head}.${body}`), { key: publicKey, dsaEncoding: "ieee-p1363" }, Buffer.from(mark, "base64url"))).toBe(true);
  expect(JSON.parse(Buffer.from(body, "base64url").toString())).toMatchObject({ iss: "TEAM", sub: "app.site", aud: "https://appleid.apple.com" });
});

it("opens the staff area only to a passkey sign-in, when that rule is on", async () => {
  const { env } = await import("../src/env"), p = await person("Boss");
  await db.run(sql`update profiles set role = 'admin' where user_id = ${p.id}`);
  Object.assign(env, { REQUIRE_STAFF_PASSKEY: true });
  try {
    expect((await p.get("/api/s/admin")).status).toBe(403);
    await db.run(sql`update session set method = 'passkey' where "userId" = ${p.id}`);
    expect((await p.get("/api/s/admin")).status).toBe(200);
  } finally { Object.assign(env, { REQUIRE_STAFF_PASSKEY: false }); }
});

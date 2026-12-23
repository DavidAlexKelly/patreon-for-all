import { randomUUID } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { doc } from "@app/shared/doc";
import type { Slice } from "@app/shared/types";
import { buildApp } from "../src/app";
import { db, sql } from "../src/db";

export const origin = "http://localhost:3000";
let app: FastifyInstance;
export const server = async () => (app ??= await buildApp());
let n = 0;

export interface Session { id: string; email: string; creatorId: string; get: (url: string) => Promise<{ status: number; body: Slice & { error?: string }; raw: string; headers: Record<string, unknown> }>; act: (name: string, input?: unknown) => ReturnType<Session["get"]>; send: (method: "POST" | "DELETE", url: string, body?: unknown) => ReturnType<Session["get"]> }

export function session(cookie: string, id = "", email = "", creatorId = ""): Session {
  const go = async (method: "GET" | "POST" | "DELETE", url: string, payload?: unknown) => {
    const r = await (await server()).inject({ method, url, headers: { cookie, origin }, ...(payload === undefined ? {} : { payload: payload as object }) });
    return { status: r.statusCode, raw: r.body, headers: r.headers, body: r.headers["content-type"]?.toString().includes("json") ? r.json() : {} };
  };
  return { id, email, creatorId, get: (url) => go("GET", url), act: (name, input = {}) => go("POST", `/api/a/${name}`, input), send: go };
}
export const stranger = session("");

const headers = { origin, "content-type": "application/json" };
export const askForLink = async (email: string, name?: string) => (await server()).inject({ method: "POST", url: "/api/auth/sign-in/magic-link", headers, payload: { email, name, callbackURL: "/feed" } });
export const tokenFor = async (email: string) => new URL(/http\S+/.exec((await db.one(sql`select body from emails where recipient = ${email} and subject = 'Your sign-in link' order by id desc limit 1`))!.body)![0]).searchParams.get("token")!;
export const useToken = async (token: string) => (await server()).inject({ url: `/api/auth/magic-link/verify?token=${token}`, headers: { origin } });
export const cookiesOf = (r: { headers: Record<string, unknown> }) => [r.headers["set-cookie"] ?? []].flat().map((c) => String(c).split(";")[0]).join("; ");

/** Signs up the way people do: ask for a link, then use it. */
export async function person(name = "Person"): Promise<Session> {
  const email = `${name.toLowerCase().replace(/\W/g, "")}${++n}-${randomUUID().slice(0, 6)}@example.com`;
  await askForLink(email, name);
  const r = await useToken(await tokenFor(email));
  return session(cookiesOf(r), r.json().user.id, email);
}
/** A creator with two tiers, £5 and £10, ready to be paid. */
export async function creator(name = "Maker") {
  const p = await person(name);
  await p.act("becomeCreator", { name: `${name} ${++n}`, category: "Comics", tagline: "Things" });
  const c = (await db.one(sql`select id, slug from creators where user_id = ${p.id}`))!;
  await p.act("updateCreator", { payoutsReady: true });
  await p.act("saveTier", { name: "Five", pricePence: 500, description: "", benefits: [] });
  const { body } = await p.act("saveTier", { name: "Ten", pricePence: 1000, description: "", benefits: [] });
  return { ...p, creatorId: c.id as string, slug: c.slug as string, five: body.tiers![0].id, ten: body.tiers![1].id };
}
export const draft = (over: object = {}) => ({ title: "A post", kind: "text", body: doc("SECRET-WORDS"), access: { type: "paid" }, status: "published", date: new Date().toISOString(), collectionId: null, comments: "members", ...over });
export const joining = (c: { creatorId: string; five: string }, over: object = {}) => ({ creatorId: c.creatorId, tierId: c.five, interval: "month" as const, method: "card" as const, key: randomUUID(), ...over });
/** Gives a creator paying members without going through ten sign-ups. */
export async function members(c: { creatorId: string; five: string }, count = 10) {
  for (let i = 0; i < count; i++) {
    const id = randomUUID();
    await db.run(sql`insert into "user" (id, name, email, "emailVerified") values (${id}, 'Member', ${`${id}@example.com`}, true)`);
    await db.run(sql`insert into profiles (user_id) values (${id})`);
    await db.run(sql`insert into memberships (id, user_id, creator_id, tier_id, interval, price_pence, started_at, paid_until, status) values (${id}, ${id}, ${c.creatorId}, ${c.five}, 'month', 500, now(), now() + interval '99 years', 'active')`);
  }
}
/** A creator taking commissions, with one on offer: £60, 21 days, 2 rounds of changes. */
export async function artist() {
  const c = await creator("Artist");
  await members(c);
  await c.act("updateCreator", { commissionsOpen: true });
  const { body } = await c.act("saveOffer", { title: "Portrait", description: "", pricePence: 6000, days: 21, changes: 2 });
  return { ...c, offerId: body.offers![0].id };
}
export async function upload(p: Session, name: string, data: Buffer, commission = false) {
  const start = JSON.parse((await p.send("POST", "/api/uploads", { name, size: data.length, commission })).raw);
  const numbers = Array.from({ length: start.parts }, (_, i) => i + 1);
  const { urls } = JSON.parse((await p.send("POST", `/api/uploads/${start.id}/parts`, { numbers })).raw);
  const parts = [];
  for (const number of numbers) {
    const r = await (await server()).inject({ method: "PUT", url: urls[number - 1], headers: { origin, "content-type": "application/octet-stream" }, payload: data.subarray((number - 1) * start.partBytes, number * start.partBytes) });
    parts.push({ number, etag: String(r.headers.etag) });
  }
  const done = await p.send("POST", `/api/uploads/${start.id}/finish`, { parts });
  return { status: done.status, ...(JSON.parse(done.raw) as { id: string; kind: string; error?: string }) };
}

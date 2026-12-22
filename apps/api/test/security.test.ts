import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { doc } from "@app/shared/doc";
import { db, pool, sql } from "../src/db";
import { runBilling } from "../src/billing";
import { type Session, creator, draft, joining, origin, person, server, stranger, upload } from "./help";

let maker: Awaited<ReturnType<typeof creator>>, rival: Awaited<ReturnType<typeof creator>>, fan: Session, postId: string;
beforeAll(async () => {
  [maker, rival, fan] = await Promise.all([creator("Maker"), creator("Rival"), person("Fan")]);
  postId = (await maker.act("savePost", draft())).body.id!;
});
afterAll(async () => { await (await server()).close(); await pool.end(); });
const png = Buffer.concat([Buffer.from("\x89PNG\r\n\x1a\n", "latin1"), Buffer.from("SECRET-FILE")]);

describe("paid posts", () => {
  it("never send locked text to anyone who hasn't paid, on any page", async () => {
    await fan.act("follow", { creatorId: maker.creatorId, on: true });
    for (const who of [stranger, fan, rival]) for (const url of [`/api/s/post/${postId}`, `/api/s/creator/${maker.slug}`, "/api/s/feed", "/api/s/explore"]) {
      expect((await who.get(url)).raw, url).not.toContain("SECRET");
    }
    const locked = (await fan.get(`/api/s/post/${postId}`)).body.posts![0];
    expect(locked).toMatchObject({ title: "A post", open: false, body: null, excerpt: "" });
  });
  it("open on payment, and close when access runs out", async () => {
    const buyer = await person("Buyer");
    expect((await buyer.act("join", joining(maker))).status).toBe(200);
    expect((await buyer.get(`/api/s/post/${postId}`)).raw).toContain("SECRET-WORDS");
    const m = (await buyer.get("/api/me")).body.memberships![0];
    await buyer.act("setMembership", { membershipId: m.id, status: "ending" });
    expect((await buyer.get(`/api/s/post/${postId}`)).raw).toContain("SECRET-WORDS");
    await runBilling(new Date(new Date(m.paidUntil).getTime() + 1000));
    expect((await buyer.get(`/api/s/post/${postId}`)).raw).not.toContain("SECRET");
  });
  it("keep higher tiers separate", async () => {
    const id = (await maker.act("savePost", draft({ access: { type: "tiers", tierIds: [maker.ten] } }))).body.id;
    const low = await person("Low"), high = await person("High");
    await low.act("join", joining(maker));
    await high.act("join", joining(maker, { tierId: maker.ten }));
    expect((await low.get(`/api/s/post/${id}`)).raw).not.toContain("SECRET");
    expect((await high.get(`/api/s/post/${id}`)).raw).toContain("SECRET-WORDS");
    // Asking for the higher tier isn't enough. It opens when it's paid for.
    const m = (await low.get("/api/me")).body.memberships![0];
    expect((await low.act("changePlan", { membershipId: m.id, tierId: maker.ten, interval: "month" })).status).toBe(200);
    expect((await low.get(`/api/s/post/${id}`)).raw).not.toContain("SECRET");
  });
  it("hide drafts completely", async () => {
    const id = (await maker.act("savePost", draft({ status: "draft", title: "HIDDEN-TITLE", access: { type: "public" } }))).body.id;
    expect((await stranger.get(`/api/s/post/${id}`)).status).toBe(404);
    expect((await stranger.get(`/api/s/creator/${maker.slug}`)).raw).not.toContain("HIDDEN-TITLE");
  });
  it("can't be liked or commented on while locked", async () => {
    expect((await fan.act("like", { postId, on: true })).status).toBe(403);
    expect((await fan.act("comment", { postId, text: "hi" })).status).toBe(403);
  });
});

describe("files", () => {
  it("are only linked for people who can open the post, and the link can't be altered", async () => {
    const f = await upload(maker, "art.png", png);
    expect(f.kind).toBe("image");
    const id = (await maker.act("savePost", draft({ kind: "image", fileId: f.id }))).body.id;
    for (const who of [stranger, fan, rival]) expect((await who.get(`/api/files/${id}`)).status).toBe(404);
    const r = await maker.get(`/api/files/${id}`), url = String(r.headers.location);
    expect(r.status).toBe(302);
    const app = await server();
    const got = await app.inject({ url });
    expect(got.body).toContain("SECRET-FILE");
    expect(got.headers["content-type"]).toBe("image/png");
    expect((await app.inject({ url: `${url.slice(0, -3)}abc` })).statusCode).toBe(403);
    const part = await app.inject({ url, headers: { range: "bytes=0-3" } });
    expect([part.statusCode, part.rawPayload.length]).toEqual([206, 4]);
  });
  it("serve a disguised web page as a download, never as a page", async () => {
    const f = await upload(maker, "photo.png", Buffer.from("<script>alert(1)</script>"));
    expect(f.kind).toBe("file");
    expect((await maker.act("savePost", draft({ kind: "image", fileId: f.id }))).status).toBe(400);
    const id = (await maker.act("savePost", draft({ kind: "file", fileId: f.id, access: { type: "public" } }))).body.id;
    const got = await (await server()).inject({ url: String((await stranger.get(`/api/files/${id}`)).headers.location) });
    expect(got.headers["content-type"]).toBe("application/octet-stream");
    expect(got.headers["content-disposition"]).toMatch(/^attachment/);
  });
  it("join many parts in order, and refuse short ones", async () => {
    const big = Buffer.concat([png, Buffer.alloc(17 * 1024 * 1024, 7), Buffer.from("THE-END")]);
    const f = await upload(maker, "big.png", big);
    const id = (await maker.act("savePost", draft({ kind: "image", fileId: f.id }))).body.id;
    const got = await (await server()).inject({ url: String((await maker.get(`/api/files/${id}`)).headers.location) });
    expect(got.rawPayload.equals(big)).toBe(true);
    const s = JSON.parse((await maker.send("POST", "/api/uploads", { name: "x", size: 100 })).raw);
    const { urls } = JSON.parse((await maker.send("POST", `/api/uploads/${s.id}/parts`, { numbers: [1] })).raw);
    await (await server()).inject({ method: "PUT", url: urls[0], headers: { origin, "content-type": "application/octet-stream" }, payload: Buffer.from("short") });
    expect((await maker.send("POST", `/api/uploads/${s.id}/finish`, { parts: [{ number: 1, etag: "x" }] })).status).toBe(400);
  });
  it("can't be used by another creator", async () => {
    const f = await upload(maker, "mine.png", png);
    expect((await rival.act("savePost", draft({ kind: "image", fileId: f.id }))).status).toBe(400);
    expect((await rival.send("DELETE", `/api/uploads/${f.id}`)).status).toBe(404);
  });
});

describe("other people's things", () => {
  it("can't be changed by a rival creator", async () => {
    expect((await rival.act("savePost", draft({ id: postId, title: "Stolen" }))).status).toBe(404);
    await rival.act("deletePosts", { ids: [postId] });
    await rival.act("updatePosts", { ids: [postId], access: { type: "public" } });
    expect((await rival.act("saveTier", { id: maker.five, name: "Cheap", pricePence: 100, description: "", benefits: [] })).status).toBe(404);
    expect((await rival.act("savePost", draft({ access: { type: "tiers", tierIds: [maker.five] } }))).status).toBe(400);
    expect((await maker.get(`/api/s/post/${postId}`)).body.posts![0]).toMatchObject({ title: "A post", access: { type: "paid" } });
  });
  it("keeps conversations, bills and memberships private", async () => {
    const a = await person("Ann");
    await a.act("join", joining(maker));
    const { id: threadId } = (await a.act("openThread", { creatorId: maker.creatorId })).body;
    await a.act("send", { threadId, text: "PRIVATE-WORDS" });
    expect((await maker.get(`/api/s/thread/${threadId}`)).raw).toContain("PRIVATE-WORDS");
    const bill = (await a.get("/api/s/memberships")).body.bills![0].id, m = (await a.get("/api/me")).body.memberships![0].id;
    for (const who of [fan, rival]) {
      expect((await who.get(`/api/s/thread/${threadId}`)).status).toBe(404);
      expect((await who.act("send", { threadId, text: "hello" })).status).toBe(404);
      expect((await who.get(`/api/s/bill/${bill}`)).status).toBe(404);
      expect((await who.act("setMembership", { membershipId: m, status: "ending" })).status).toBe(404);
    }
    expect((await stranger.get(`/api/s/creator/${maker.slug}`)).raw).not.toContain("@example.com");
  });
  it("stops messages both ways after a block", async () => {
    const a = await person("Pest");
    await a.act("follow", { creatorId: maker.creatorId, on: true });
    const { id: threadId } = (await a.act("openThread", { creatorId: maker.creatorId })).body;
    await a.act("send", { threadId, text: "one" });
    await maker.act("block", { threadId, on: true });
    expect((await a.act("send", { threadId, text: "two" })).status).toBe(403);
    expect((await a.act("join", joining(maker))).status).toBe(403);
  });
});

describe("requests", () => {
  it("from another site are refused", async () => {
    const r = await (await server()).inject({ method: "POST", url: "/api/a/readNotices", headers: { origin: "https://evil.example", cookie: "x=y" }, payload: {} });
    expect(r.statusCode).toBe(403);
  });
  it("need a signed-in person, and staff pages need staff", async () => {
    expect((await stranger.act("readNotices")).status).toBe(401);
    for (const who of [fan, maker]) {
      expect((await who.get("/api/s/admin")).status).toBe(403);
      expect((await who.act("setRenewalsPaused", { paused: true })).status).toBe(403);
      expect((await who.act("refund", { billId: "x" })).status).toBe(403);
    }
    expect((await fan.act("updateUser", { role: "admin" })).status).toBe(200);
    expect((await fan.get("/api/me")).body.viewer!.role).toBe("fan");
    expect((await fan.act("constructor")).status).toBe(404);
  });
  it("with bad or hostile text are refused politely", async () => {
    expect((await maker.act("savePost", draft({ body: { type: "script" } }))).status).toBe(400);
    let deep: object = { type: "paragraph" };
    for (let i = 0; i < 500; i++) deep = { type: "blockquote", content: [deep] };
    expect((await maker.act("savePost", draft({ body: { type: "doc", content: [deep] } }))).status).toBe(400);
    expect((await maker.act("savePost", draft({ kind: "link", linkUrl: "javascript:alert(1)" }))).status).toBe(400);
    expect((await maker.act("updateCreator", { links: [{ label: "x", url: "javascript:alert(1)" }] })).status).toBe(400);
    expect((await maker.act("savePost", draft({ title: "'; drop table posts; --" }))).status).toBe(200);
  });
});

describe("accounts", () => {
  it("lose access the moment they're suspended", async () => {
    const staff = await person("Staff"), bad = await person("Bad");
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    expect((await staff.act("suspend", { userId: bad.id, on: true })).status).toBe(200);
    expect((await bad.act("readNotices")).status).toBe(401);
    const r = await (await server()).inject({ method: "POST", url: "/api/auth/sign-in/email", headers: { origin, "content-type": "application/json" }, payload: { email: bad.email, password: "correct horse battery" } });
    expect(r.statusCode).toBe(403);
  });
  it("take a post down for good until staff agree", async () => {
    const staff = await person("Staff");
    await db.run(sql`update profiles set role = 'admin' where user_id = ${staff.id}`);
    const id = (await maker.act("savePost", draft({ access: { type: "public" }, title: "Rude" }))).body.id;
    await fan.act("report", { targetType: "post", targetId: id, reason: "Hate or harassment", detail: "" });
    const r = (await staff.get("/api/s/admin")).body.reports!.find((x) => x.targetId === id)!;
    await staff.act("resolveReport", { id: r.id, outcome: "removed" });
    expect((await stranger.get(`/api/s/post/${id}`)).status).toBe(404);
    expect((await maker.act("savePost", draft({ id }))).status).toBe(403);
  });
  it("are wiped on deletion, keeping only payment records", async () => {
    const p = await person("Leaver");
    await p.act("join", joining(maker));
    await p.act("comment", { postId, text: "MY-COMMENT" });
    expect((await p.act("deleteAccount", { password: "wrong password" })).status).toBe(403);
    expect((await p.act("deleteAccount", { password: "correct horse battery" })).status).toBe(200);
    expect((await p.act("readNotices")).status).toBe(401);
    expect(await db.one(sql`select 1 from "user" where email = ${p.email}`)).toBeUndefined();
    expect((await maker.get(`/api/s/post/${postId}`)).raw).not.toContain("MY-COMMENT");
    expect((await db.one(sql`select count(*) as n from invoices where user_id = ${p.id}`))!.n).toBe(1);
  });
  it("must confirm their email before signing in", async () => {
    const app = await server(), headers = { origin, "content-type": "application/json" }, email = `new-${Date.now()}@example.com`;
    await app.inject({ method: "POST", url: "/api/auth/sign-up/email", headers, payload: { name: "New", email, password: "correct horse battery" } });
    const login = () => app.inject({ method: "POST", url: "/api/auth/sign-in/email", headers, payload: { email, password: "correct horse battery" } });
    expect((await login()).statusCode).toBe(403);
    const mail = (await db.one(sql`select body from emails where recipient = ${email} order by id desc limit 1`))!;
    const link = new URL(/http\S+/.exec(mail.body)![0]);
    await app.inject({ url: link.pathname + link.search });
    expect((await login()).statusCode).toBe(200);
  });
});

describe("telling members", () => {
  it("sends one notice for a bulk upload, and only to people who can open a single post", async () => {
    const c = await creator("Loud"), free = await person("Free"), member = await person("Member");
    await free.act("follow", { creatorId: c.creatorId, on: true });
    await member.act("join", joining(c));
    await member.act("readNotices");
    await c.act("savePost", draft({ title: "Paid news" }));
    expect((await free.get("/api/s/notices")).body.notices).toHaveLength(0);
    expect((await member.get("/api/s/notices")).body.notices!.filter((n) => !n.read)).toHaveLength(1);
    await c.act("publishMany", { posts: Array.from({ length: 40 }, (_, i) => draft({ title: `Page ${i}`, body: doc("") })) });
    const texts = (await member.get("/api/s/notices")).body.notices!.map((n) => n.text);
    expect(texts.filter((t) => t.includes("40 new posts"))).toHaveLength(1);
    // Every page of a long list is reachable, with nothing repeated, even when dates match.
    const seen: string[] = [];
    let next: string | null | undefined;
    do { const p = (await stranger.get(`/api/s/creator/${c.slug}${next ? `?before=${encodeURIComponent(next)}` : ""}`)).body; seen.push(...p.list!); next = p.next; } while (next);
    expect(new Set(seen).size).toBe(41);
    expect(seen).toHaveLength(41);
  });
});

it("opens a conversation between any two people, however their ids sort", async () => {
  const c = await creator("Chatty");
  for (let i = 0; i < 12; i++) {
    const p = await person("Talker");
    await p.act("follow", { creatorId: c.creatorId, on: true });
    expect((await p.act("openThread", { creatorId: c.creatorId })).status).toBe(200);
  }
});

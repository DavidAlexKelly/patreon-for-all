import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import helmet from "@fastify/helmet";
import rateLimit from "@fastify/rate-limit";
import { toNodeHandler } from "better-auth/node";
import Fastify, { type FastifyRequest } from "fastify";
import { z } from "zod";
import { limits } from "@app/shared/config";
import type { Slice } from "@app/shared/types";
import { type ActionName, actions } from "./actions";
import { auth, providers } from "./auth";
import { db, sql } from "./db";
import { env, production, withStripe } from "./env";
import { subscribe } from "./live";
import { latestEmails } from "./mail";
import { Problem } from "./problem";
import * as read from "./read";
import { disposition, localFile, localPart, readToken } from "./storage";
import * as uploads from "./uploads";
import { viewerFrom } from "./viewer";
import { handleEvent, readEvent } from "./webhooks";

const asViewer = async (req: FastifyRequest) => {
  const v = await viewerFrom(req.headers);
  if (!v) throw new Problem(401, "Sign in to do that.");
  return v;
};
const params = <T extends z.ZodType>(schema: T, data: unknown) => schema.parse(data) as z.infer<T>;
const idParam = z.object({ id: z.string().max(80) });
const paged = z.object({ before: z.string().max(100).optional(), creator: z.string().max(64).optional(), kind: z.string().max(10).optional() });

const HOOK = "/api/webhooks/stripe";
export async function buildApp() {
  const app = Fastify({ logger: env.NODE_ENV === "test" ? false : { level: production ? "info" : "warn", redact: ["req.headers.cookie", "req.headers.authorization"] }, trustProxy: true, bodyLimit: 4 * 1024 * 1024 });
  await app.register(helmet, { contentSecurityPolicy: { directives: { defaultSrc: ["'none'"], frameAncestors: ["'none'"] } } });
  if (env.NODE_ENV !== "test") {
    // Uploads make several requests per file, so they get their own, larger allowance.
    const uploading = (req: FastifyRequest) => /^\/api\/(uploads|blob)/.test(req.url);
    await app.register(rateLimit, { timeWindow: "1 minute", allowList: (req) => req.url === HOOK, max: (req) => (uploading(req) ? 6000 : production ? 600 : 6000), keyGenerator: (req) => `${uploading(req) ? "upload" : "page"}:${req.ip}` });
  }

  app.setErrorHandler((err: Error & { statusCode?: number }, req, reply) => {
    if (err instanceof Problem) return reply.code(err.status).send({ error: err.message, ...(err.again ? { again: true } : {}) });
    if (err instanceof z.ZodError) return reply.code(400).send({ error: err.issues[0]?.message ?? "Check what you entered." });
    if (err.statusCode === 429) return reply.code(429).send({ error: "You're going a bit fast. Wait a minute, then try again." });
    if (err.statusCode && err.statusCode < 500) return reply.code(err.statusCode).send({ error: "That request couldn't be read." });
    req.log.error(err);
    return reply.code(500).send({ error: "Something went wrong on our side. Nothing was changed. Try again." });
  });
  app.setNotFoundHandler((_req, reply) => reply.code(404).send({ error: "There's nothing here." }));

  // Changes are only accepted from our own pages, whatever cookies a request carries.
  app.addHook("onRequest", async (req) => {
    if (req.method !== "GET" && req.method !== "HEAD" && !req.url.startsWith("/api/auth/") && req.url !== HOOK && req.headers.origin !== env.WEB_ORIGIN) throw new Problem(403, "That request came from another site.");
  });
  app.addHook("onSend", async (_req, reply) => { if (!reply.hasHeader("cache-control")) reply.header("cache-control", "private, no-store"); });

  // Sign-in needs the untouched request, so it gets its own corner without body parsing.
  await app.register(async (a) => {
    a.removeAllContentTypeParsers();
    a.addContentTypeParser("*", (_req, _payload, done) => done(null));
    const handle = toNodeHandler(auth);
    a.all("/api/auth/*", (req, reply) => { reply.hijack(); return handle(req.raw, reply.raw); });
  });

  // Stripe signs the exact bytes it sends, so they're kept as they arrive. The signature takes the place of the same-site check.
  if (withStripe) await app.register(async (a) => {
    a.removeAllContentTypeParsers();
    a.addContentTypeParser("*", { parseAs: "buffer" }, (_req, body, done) => done(null, body));
    a.post(HOOK, async (req) => { await handleEvent(readEvent(req.body as Buffer, String(req.headers["stripe-signature"] ?? ""))); return {}; });
  });

  // Files on local disk, reached only through signed links.
  if (env.STORAGE === "local") await app.register(async (a) => {
    a.removeAllContentTypeParsers();
    a.addContentTypeParser("*", (_req, payload, done) => done(null, payload));
    a.put("/api/blob", { bodyLimit: limits.partBytes + 1024 }, async (req, reply) => {
      const t = readToken((req.query as { token?: string }).token ?? "", "part");
      if (!t) throw new Problem(403, "That upload link has run out.");
      const target = localPart(t.uploadId, t.number), partial = `${target}.${process.hrtime.bigint()}`;
      await mkdir(path.dirname(target), { recursive: true });
      let size = 0;
      const cap = new Transform({ transform(chunk, _e, cb) { size += chunk.length; cb(size > limits.partBytes ? new Problem(413, "That part is too big.") : null, chunk); } });
      try { await pipeline(req.raw, cap, createWriteStream(partial)); await rename(partial, target); } catch (err) { await rm(partial, { force: true }); throw err; }
      return reply.header("etag", `"${t.number}-${size}"`).send({});
    });
    a.get("/api/blob", async (req, reply) => {
      const t = readToken((req.query as { token?: string }).token ?? "", "view");
      if (!t) throw new Problem(403, "That link has run out. Open the post again.");
      const file = localFile(t.key), { size } = await stat(file).catch(() => { throw new Problem(404, "That file isn't here any more."); });
      const m = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range ?? "");
      const start = m ? (m[1] ? +m[1] : Math.max(0, size - +m[2])) : 0, end = m && m[1] && m[2] ? Math.min(+m[2], size - 1) : size - 1;
      if (m && (start > end || start >= size)) return reply.code(416).header("content-range", `bytes */${size}`).send();
      if (m) reply.code(206).header("content-range", `bytes ${start}-${end}/${size}`);
      return reply.headers({ "content-type": t.type || "application/octet-stream", "content-disposition": disposition(t.name, t.type || null), "content-length": end - start + 1, "accept-ranges": "bytes", "cache-control": "private, max-age=600", "cross-origin-resource-policy": "same-origin" }).send(createReadStream(file, { start, end }));
    });
  });

  app.get("/api/health", async () => { await db.one(sql`select 1`); return { ok: true }; });
  app.get("/api/me", async (req) => ({ ...(await read.me(await viewerFrom(req.headers))), dev: !production, providers, stripeKey: env.STRIPE_PUBLISHABLE_KEY ?? null }));
  app.get("/api/s/explore", async (req) => read.explore(await viewerFrom(req.headers)));
  app.get("/api/s/creator/:id", async (req) => read.creatorPage(await viewerFrom(req.headers), params(idParam, req.params).id, params(paged, req.query).before));
  app.get("/api/s/collection/:id", async (req) => read.collectionPage(await viewerFrom(req.headers), params(idParam, req.params).id, params(paged, req.query).before));
  app.get("/api/s/post/:id", async (req) => read.postPage(await viewerFrom(req.headers), params(idParam, req.params).id));
  app.get("/api/s/feed", async (req) => read.feed(await asViewer(req), params(paged, req.query)));
  app.get("/api/s/memberships", async (req) => read.membershipsPage(await asViewer(req)));
  app.get("/api/s/bill/:id", async (req) => read.billPage(await asViewer(req), params(idParam, req.params).id));
  app.get("/api/s/threads", async (req) => read.threads(await asViewer(req)));
  app.get("/api/s/thread/:id", async (req) => read.threads(await asViewer(req), params(idParam, req.params).id));
  app.get("/api/s/notices", async (req) => read.notices(await asViewer(req)));
  app.get("/api/s/studio", async (req) => read.studio(await asViewer(req)));
  app.get("/api/s/studio/post/:id", async (req) => read.studioPost(await asViewer(req), params(idParam, req.params).id));
  app.get("/api/s/orders", async (req) => read.ordersPage(await asViewer(req)));
  app.get("/api/s/order/:id", async (req) => read.orderPage(await asViewer(req), params(idParam, req.params).id));
  app.get("/api/order-files/:id", async (req, reply) => reply.redirect(await uploads.orderFileLink(await asViewer(req), params(idParam, req.params).id), 302));
  app.get("/api/s/admin", async (req) => read.admin(await asViewer(req)));
  app.get("/api/export", async (req, reply) => reply.header("content-disposition", 'attachment; filename="my-data.json"').type("application/json").send(JSON.stringify(await read.exportData(await asViewer(req)), null, 2)));
  app.get("/api/live", async (req, reply) => subscribe((await asViewer(req)).id, reply));
  app.get("/api/files/:id", async (req, reply) => reply.redirect(await uploads.fileLink(await viewerFrom(req.headers), params(idParam, req.params).id), 302));

  app.post("/api/a/:name", { config: { rateLimit: { max: 120, timeWindow: "1 minute" } } }, async (req): Promise<Slice> => {
    const { name } = params(z.object({ name: z.string() }), req.params);
    if (!Object.hasOwn(actions, name)) throw new Problem(404, "There's nothing here.");
    const v = await asViewer(req), a = actions[name as ActionName];
    if (!v.name && name !== "updateUser" && name !== "deleteAccount") throw new Problem(400, "Add your name first, so people know who you are.");
    return (await a.run(v, a.schema.parse(req.body ?? {}) as never)) ?? {};
  });

  const part = z.object({ number: z.number().int().min(1).max(10_000), etag: z.string().max(200) });
  app.post("/api/uploads", async (req) => { const v = await asViewer(req), b = params(z.object({ name: z.string().trim().min(1).max(200), size: z.number().int().min(1), commission: z.boolean().default(false) }), req.body); return uploads.startUpload(v, b.name, b.size, b.commission); });
  app.post("/api/uploads/:id/parts", async (req) => { const v = await asViewer(req); return uploads.partUrls(v, params(idParam, req.params).id, params(z.object({ numbers: z.array(z.number().int()).min(1).max(100) }), req.body).numbers); });
  app.post("/api/uploads/:id/finish", async (req) => { const v = await asViewer(req); return uploads.finishUpload(v, params(idParam, req.params).id, params(z.object({ parts: z.array(part).min(1).max(10_000) }), req.body).parts); });
  app.delete("/api/uploads/:id", async (req) => { const v = await asViewer(req); await uploads.cancelUpload(v, params(idParam, req.params).id); return {}; });

  if (!production) app.get("/api/dev/emails", async () => latestEmails());
  return app;
}

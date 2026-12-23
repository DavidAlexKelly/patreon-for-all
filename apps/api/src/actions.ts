import { z } from "zod";
import { commissionRules, limits, pricing } from "@app/shared/config";
import { excerptOf } from "@app/shared/doc";
import { moneyExact, safeUrl, slugify } from "@app/shared/format";
import type { DocNode, Slice } from "@app/shared/types";
import * as billing from "./billing";
import { type Db, db, isConflict, json, newId, sql, tx } from "./db";
import * as orders from "./orders";
import { Problem, missing } from "./problem";
import * as read from "./read";
import { kindOfType } from "./storage";
import { announce, ping, tell } from "./tell";
import { payments } from "./payments";
import { accountPage, addMethod, forget, methodFrom, refreshAccount } from "./stripe";
import { type Viewer, needCreator, needRecent, needStaff } from "./viewer";

const id = z.string().min(1).max(64);
const text = (max: number) => z.string().trim().min(1).max(max);
const optional = (max: number) => z.string().trim().max(max);
const interval = z.enum(["month", "quarter", "year"]);
const method = z.enum(["card", "wallet", "debit"]);
const kind = z.enum(["text", "image", "audio", "video", "file", "link"]);

const files = z.array(id).max(commissionRules.files, `Send up to ${commissionRules.files} files at a time.`).default([]);
const terms = {
  pricePence: z.number().int().min(commissionRules.minPence, `The lowest price is ${moneyExact(commissionRules.minPence)}.`).max(commissionRules.maxPence, `The highest price is ${moneyExact(commissionRules.maxPence)}.`),
  days: z.number().int().min(1, "Allow at least a day.").max(commissionRules.maxDays, `Allow up to ${commissionRules.maxDays} days.`), changes: z.number().int().min(0).max(commissionRules.maxChanges),
};

const nodeTypes = ["doc", "paragraph", "heading", "bulletList", "orderedList", "listItem", "blockquote", "horizontalRule", "hardBreak", "text"] as const;
const node: z.ZodType<DocNode> = z.lazy(() => z.object({
  type: z.enum(nodeTypes), text: z.string().max(100_000).optional(), attrs: z.record(z.string(), z.unknown()).optional(),
  marks: z.array(z.object({ type: z.string().max(20), attrs: z.record(z.string(), z.unknown()).optional() })).max(10).optional(), content: z.array(node).max(5000).optional(),
}));
/** Refuses text nested so deeply that reading it could exhaust the server. */
const depth = (v: unknown, n = 0): number => (n > 40 || typeof v !== "object" || v === null ? n : Math.max(n, ...Object.values(v).map((x) => depth(x, n + 1))));
const body = z.unknown().refine((v) => depth(v) <= 40, "That text is nested too deeply.").pipe(node);
const access = z.discriminatedUnion("type", [z.object({ type: z.enum(["public", "free", "paid"]) }), z.object({ type: z.literal("tiers"), tierIds: z.array(id).min(1, "Choose at least one tier.").max(50) })]);
const post = z.object({
  id: id.optional(), title: text(120), kind, body, access, status: z.enum(["draft", "scheduled", "published"]), date: z.iso.datetime(), collectionId: id.nullable(),
  comments: z.enum(["everyone", "members", "off"]), fileId: id.nullish(), linkUrl: z.string().max(2000).optional(),
});
type PostData = z.infer<typeof post>;
const link = z.string().max(2000).refine((u) => safeUrl(u), "Use a full web address, such as https://example.com");

const slug = async (v: Viewer) => (await read.studio(v));
const tierOwned = async (q: Db, creatorId: string, ids: string[]) => (await q.one(sql`select count(*) as n from tiers where creator_id = ${creatorId} and id = any(${[...new Set(ids)]})`))!.n === new Set(ids).size;

async function savePost(q: Db, creatorId: string, p: PostData) {
  if (p.access.type === "tiers" && !(await tierOwned(q, creatorId, p.access.tierIds))) throw new Problem(400, "One of those tiers isn't yours.");
  if (p.collectionId && !(await q.one(sql`select 1 from collections where id = ${p.collectionId} and creator_id = ${creatorId}`))) throw new Problem(400, "That collection doesn't exist any more.");
  const old = p.id ? await q.one(sql`select * from posts where id = ${p.id} and creator_id = ${creatorId} for update`) : undefined;
  if (p.id && !old) throw missing("That post");
  if (old?.taken_down && p.status !== "draft") throw new Problem(403, "Staff took this post down. Contact support to appeal before publishing it again.");
  const fileId = p.kind === "text" || p.kind === "link" ? null : p.fileId === undefined ? (old?.file_id ?? null) : p.fileId;
  if (fileId) {
    const f = await q.one(sql`select f.*, (select id from posts where file_id = f.id) as used from files f where id = ${fileId} and creator_id = ${creatorId} and status = 'ready'`);
    if (!f || (f.used && f.used !== p.id)) throw new Problem(400, "Upload that file again, then save.");
    if (p.kind !== "file" && kindOfType(f.type) !== p.kind) throw new Problem(400, `${f.name} isn't ${{ image: "a picture", audio: "audio", video: "a video" }[p.kind as "image"]} we can show. Post it as a file instead.`);
  } else if (p.status !== "draft" && !["text", "link"].includes(p.kind)) throw new Problem(400, "Add a file before publishing.");
  const url = p.kind === "link" ? safeUrl(p.linkUrl ?? "") : null;
  if (p.kind === "link" && p.status !== "draft" && !url) throw new Problem(400, "Use a full web address, such as https://example.com");
  const now = new Date();
  let at = new Date(p.date), status = p.status;
  if (status === "scheduled" && at <= now) status = "published";
  if (status === "published" && (at > now || old?.status !== "published")) at = old?.status === "published" ? old.publish_at : at > now ? now : at;
  const tierIds = p.access.type === "tiers" ? p.access.tierIds : [], content = json(p.body), excerpt = excerptOf(p.body), postId = old?.id ?? newId();
  if (old) await q.run(sql`update posts set title = ${p.title}, kind = ${p.kind}, body = ${content}, excerpt = ${excerpt}, access = ${p.access.type}, tier_ids = ${tierIds}, status = ${status}, publish_at = ${at}, collection_id = ${p.collectionId}, comments = ${p.comments}, file_id = ${fileId}, link_url = ${url} where id = ${postId}`);
  else await q.run(sql`insert into posts (id, creator_id, title, kind, body, excerpt, access, tier_ids, status, publish_at, collection_id, comments, file_id, link_url) values (${postId}, ${creatorId}, ${p.title}, ${p.kind}, ${content}, ${excerpt}, ${p.access.type}, ${tierIds}, ${status}, ${at}, ${p.collectionId}, ${p.comments}, ${fileId}, ${url})`);
  return { id: postId as string, published: status === "published" };
}

const audit = (q: Db, v: Viewer, action: string) => q.run(sql`insert into audit_log (who, user_id, action) values (${v.name}, ${v.id}, ${action})`);
/** Loads a post the viewer can open, or says it isn't there. */
async function openPost(v: Viewer, postId: string) {
  const { posts } = await read.postPage(v, postId);
  if (!posts![0].open) throw new Problem(403, "Join this creator to do that.");
  return posts![0];
}
async function inThread(v: Viewer, threadId: string) {
  const t = (await read.threads(v, threadId)).threads![0];
  return t;
}

/** Turns the outcome of a payment into what the page needs, or a plain reason it didn't work. */
function told(r: billing.Paid): Slice {
  if (r.status === "paid") return { id: r.invoiceId };
  if (r.secret) return { id: r.invoiceId, secret: r.secret };
  if (r.waiting) return { id: r.invoiceId, waiting: true };
  if (r.status === "failed" || r.reason) throw new Problem(402, r.reason ?? "Your payment was declined. Try another way to pay.");
  throw new Problem(409, "We're still checking your payment. Look at your memberships in a few minutes before trying again.");
}
type Handler = (v: Viewer, input: never) => Promise<Slice | void>;
const on = <S extends z.ZodType>(schema: S, run: (v: Viewer, input: z.infer<S>) => Promise<Slice | void>) => ({ schema, run: run as Handler });
const none = z.object({});

export const actions = {
  updateUser: on(z.object({ name: text(60), bio: optional(300), billingDay: z.number().int().min(1).max(31), paymentMethod: method, notify: z.record(z.enum(["newPosts", "comments", "messages", "billing"]), z.object({ email: z.boolean(), site: z.boolean() })) }).partial(), async (v, i) => {
    if (i.name !== undefined) await db.run(sql`update "user" set name = ${i.name}, "updatedAt" = now() where id = ${v.id}`);
    if (i.bio !== undefined) await db.run(sql`update profiles set bio = ${i.bio} where user_id = ${v.id}`);
    if (i.paymentMethod && payments.mode === "test") await db.run(sql`update profiles set payment_method = ${i.paymentMethod} where user_id = ${v.id}`);
    if (i.notify) await db.run(sql`update profiles set notify = notify || ${json(i.notify)}::jsonb where user_id = ${v.id}`);
    if (i.billingDay) await billing.setBillingDay(v.id, i.billingDay);
  }),
  deleteAccount: on(none, async (v) => {
    needRecent(v);
    const customer = (await db.one(sql`select stripe_customer from profiles where user_id = ${v.id}`))?.stripe_customer ?? null;
    await tx(async (q) => {
      await billing.dropBills(q, v.id);
      await orders.leave(q, v.id, v.creatorId);
      if (v.creatorId) {
        const paying = (await q.one(sql`select count(*) as n from memberships where creator_id = ${v.creatorId} and status in ('active', 'past_due', 'ending', 'paused') and paid_until > now()`))!.n;
        if (paying) throw new Problem(409, `People have paid to be members of your page (${paying}). Contact support, so we can end or refund those memberships first.`);
        await q.run(sql`delete from posts where creator_id = ${v.creatorId}`); // the worker clears the files
        await q.run(sql`delete from invited_members where creator_id = ${v.creatorId}`);
        await q.run(sql`update creators set closed_at = now(), about = '', links = '[]', slug = ${`closed-${newId()}`} where id = ${v.creatorId}`);
      }
      await q.run(sql`update memberships set status = 'ended' where user_id = ${v.id} and status <> 'ended'`);
      await q.run(sql`delete from comments where user_id = ${v.id}`);
      await q.run(sql`delete from messages where from_id = ${v.id}`);
      await q.run(sql`delete from emails where recipient = ${v.email}`);
      for (const t of ["follows", "likes", "notices", "blocks", "thread_reads"]) await q.run({ strings: [`delete from ${t} where user_id = `, ""], values: [v.id] } as never);
      for (const t of ["session", "account", "passkey"]) await q.run({ strings: [`delete from "${t}" where "userId" = `, ""], values: [v.id] } as never);
      await q.run(sql`update profiles set deleted_at = now(), bio = '', role = 'fan', next_bill_on = null, stripe_customer = null, stripe_method = null, method_label = null where user_id = ${v.id}`);
      await q.run(sql`update "user" set name = 'Deleted account', email = ${`deleted-${v.id}@deleted.invalid`}, "emailVerified" = false, image = null where id = ${v.id}`);
    });
    await forget(customer);
  }),

  follow: on(z.object({ creatorId: id, on: z.boolean() }), async (v, i) => {
    if (!i.on) return void (await db.run(sql`delete from follows where user_id = ${v.id} and creator_id = ${i.creatorId}`));
    const c = (await read.getCreators(sql`c.id = ${i.creatorId} and c.closed_at is null and pr.suspended_at is null`))[0];
    if (!c) throw missing("That creator");
    if (await db.one(sql`select 1 from blocks where user_id = ${c.userId} and blocked_id = ${v.id}`)) throw new Problem(403, "You can't join this creator.");
    await db.run(sql`insert into follows (user_id, creator_id) values (${v.id}, ${i.creatorId}) on conflict do nothing`);
  }),
  join: on(z.object({ creatorId: id, tierId: id, interval, method, key: z.uuid(), token: z.string().max(200).optional() }), async (v, i) => told(await billing.join(v.id, i))),
  /** After someone has approved a payment with their bank, or closed that step. */
  checkPayment: on(z.object({ id, stopped: z.boolean().default(false) }), async (v, i) => {
    if (!(await db.one(sql`select 1 from invoices where id = ${i.id} and user_id = ${v.id}`))) throw missing("That bill");
    return told(await billing.recheck(i.id, new Date(), i.stopped));
  }),
  payBill: on(z.object({ id }), async (v, i) => told(await billing.payNow(v.id, i.id))),
  /** Saves a new card with Stripe. The token stands for details that went straight from the browser to Stripe. */
  addMethod: on(z.object({ token: z.string().max(200) }), async (v, i) => { const r = await addMethod(v.id, i.token); if (!r.secret) await billing.retrySoon(v.id); return r; }),
  checkMethod: on(z.object({ id: z.string().max(200) }), async (v, i) => { const r = await methodFrom(v.id, i.id); if (!r.secret) await billing.retrySoon(v.id); return r; }),
  changePlan: on(z.object({ membershipId: id, tierId: id, interval }), async (v, i) => { await billing.changePlan(v.id, i.membershipId, i.tierId, i.interval); return read.membershipsPage(v); }),
  setMembership: on(z.object({ membershipId: id, status: z.enum(["active", "paused", "ending", "refund"]) }), async (v, i) => { await billing.setMembership(v.id, i.membershipId, i.status); return read.membershipsPage(v); }),
  like: on(z.object({ postId: id, on: z.boolean() }), async (v, i) => {
    await openPost(v, i.postId);
    await db.run(i.on ? sql`insert into likes (post_id, user_id) values (${i.postId}, ${v.id}) on conflict do nothing` : sql`delete from likes where post_id = ${i.postId} and user_id = ${v.id}`);
    return { posts: await read.getPosts(v, sql`p.id = ${i.postId}`) };
  }),
  comment: on(z.object({ postId: id, text: text(limits.commentLength), parentId: id.optional() }), async (v, i) => {
    const p = await openPost(v, i.postId);
    const c = (await db.one(sql`select user_id from creators where id = ${p.creatorId}`))!, r = v.reader(p.creatorId);
    if (p.comments === "off") throw new Problem(403, "Comments are turned off for this post.");
    if (p.comments === "members" && !r.privileged && !r.follows && !r.membership) throw new Problem(403, "Join this creator to comment.");
    if (await db.one(sql`select 1 from blocks where user_id = ${c.user_id} and blocked_id = ${v.id}`)) throw new Problem(403, "You can't comment here.");
    const parent = i.parentId ? await db.one(sql`select * from comments where id = ${i.parentId} and post_id = ${i.postId} and parent_id is null`) : undefined;
    if (i.parentId && !parent) throw missing("That comment");
    await tx(async (q) => {
      await q.run(sql`insert into comments (id, post_id, parent_id, user_id, text) values (${newId()}, ${i.postId}, ${i.parentId ?? null}, ${v.id}, ${i.text})`);
      const n = { type: "comment" as const, topic: "comments" as const, href: `/p/${i.postId}` };
      if (c.user_id !== v.id) await tell(q, c.user_id, { ...n, text: `${v.name} commented on “${p.title}”` });
      if (parent?.user_id && parent.user_id !== v.id && parent.user_id !== c.user_id) await tell(q, parent.user_id, { ...n, text: `${v.name} replied to your comment` });
    });
    return { ...(await read.comments(v, i.postId)), posts: await read.getPosts(v, sql`p.id = ${i.postId}`) };
  }),
  deleteComment: on(z.object({ commentId: id }), async (v, i) => {
    const c = await db.one(sql`select c.*, p.creator_id from comments c join posts p on p.id = c.post_id where c.id = ${i.commentId}`);
    if (!c || (c.user_id !== v.id && c.creator_id !== v.creatorId)) throw missing("That comment");
    const gone = (await db.all(sql`select id from comments where id = ${c.id} or parent_id = ${c.id}`)).map((r) => r.id);
    await db.run(sql`delete from comments where id = ${c.id}`);
    return { gone, posts: await read.getPosts(v, sql`p.id = ${c.post_id}`) };
  }),
  openThread: on(z.object({ creatorId: id }), async (v, i) => {
    const c = (await read.getCreators(sql`c.id = ${i.creatorId} and c.closed_at is null and pr.suspended_at is null`))[0], r = v.reader(i.creatorId);
    if (!c || c.userId === v.id) throw missing("That creator");
    const [a, b] = [v.id, c.userId].sort();
    const old = await db.one(sql`select id from threads where user_a = ${a} and user_b = ${b}`);
    if (old) return { id: old.id };
    if (c.messagesFrom === "nobody" || (c.messagesFrom === "members" && !r.follows && !r.membership)) throw new Problem(403, `${c.person} only takes messages from members.`);
    const made = await db.one(sql`insert into threads (id, user_a, user_b) values (${newId()}, ${a}, ${b}) on conflict (user_a, user_b) do update set user_a = excluded.user_a returning id`);
    return { id: made!.id };
  }),
  send: on(z.object({ threadId: id, text: text(limits.messageLength) }), async (v, i) => {
    const t = await inThread(v, i.threadId);
    if (t.closed || !t.otherId) throw new Problem(403, "You can't send messages to this person.");
    await tx(async (q) => {
      const first = !(await q.one(sql`select 1 from messages where thread_id = ${t.id} and from_id = ${v.id} and created_at > now() - interval '1 hour'`));
      await q.run(sql`insert into messages (id, thread_id, from_id, text) values (${newId()}, ${t.id}, ${v.id}, ${i.text})`);
      await q.run(sql`insert into thread_reads (thread_id, user_id, read_at) values (${t.id}, ${v.id}, clock_timestamp()) on conflict (thread_id, user_id) do update set read_at = excluded.read_at`);
      if (first) await tell(q, t.otherId!, { type: "message", topic: "messages", text: `${v.name} sent you a message`, href: `/messages?t=${t.id}` }); // one notice an hour, not one per line
      await ping(q, t.otherId!, "message", t.id);
    });
    return read.threads(v, t.id);
  }),
  markRead: on(z.object({ threadId: id }), async (v, i) => {
    await inThread(v, i.threadId);
    await db.run(sql`insert into thread_reads (thread_id, user_id, read_at) values (${i.threadId}, ${v.id}, clock_timestamp()) on conflict (thread_id, user_id) do update set read_at = excluded.read_at`);
    await db.run(sql`update notices set read = true where user_id = ${v.id} and href = ${`/messages?t=${i.threadId}`} and not read`);
    return read.threads(v, i.threadId);
  }),
  block: on(z.object({ threadId: id, on: z.boolean() }), async (v, i) => {
    const t = await inThread(v, i.threadId);
    if (!t.otherId) throw missing("That person");
    await db.run(i.on ? sql`insert into blocks (user_id, blocked_id) values (${v.id}, ${t.otherId}) on conflict do nothing` : sql`delete from blocks where user_id = ${v.id} and blocked_id = ${t.otherId}`);
    return read.threads(v, t.id);
  }),
  readNotices: on(none, async (v) => { await db.run(sql`update notices set read = true where user_id = ${v.id} and not read`); return read.notices(v); }),
  report: on(z.object({ targetType: z.enum(["post", "comment", "creator", "message", "order"]), targetId: id, reason: text(60), detail: optional(1000) }), async (v, i) => {
    // The label comes from our own records, so a report can't be made to look like something else.
    const target = i.targetType === "post" ? await db.one(sql`select title as label, '/p/' || id as href from posts where id = ${i.targetId} and status = 'published'`)
      : i.targetType === "comment" ? await db.one(sql`select 'Comment: ' || left(c.text, 80) as label, '/p/' || c.post_id as href from comments c where id = ${i.targetId}`)
      : i.targetType === "creator" ? await db.one(sql`select name as label, '/c/' || slug as href from creators where id = ${i.targetId} and closed_at is null`)
      : i.targetType === "order" ? await db.one(sql`select 'Commission: ' || o.title as label, '/commissions/' || o.id as href from orders o join creators c on c.id = o.creator_id where o.id = ${i.targetId} and ${v.id} in (o.user_id, c.user_id)`)
      : await db.one(sql`select 'Conversation between ' || a.name || ' and ' || b.name as label, '/admin' as href from threads t join "user" a on a.id = t.user_a join "user" b on b.id = t.user_b where t.id = ${i.targetId} and ${v.id} in (t.user_a, t.user_b)`);
    if (!target) throw missing();
    if (await db.one(sql`select 1 from reports where user_id = ${v.id} and target_type = ${i.targetType} and target_id = ${i.targetId} and status = 'open'`)) return;
    await db.run(sql`insert into reports (id, target_type, target_id, target_label, href, reason, detail, user_id) values (${newId()}, ${i.targetType}, ${i.targetId}, ${target.label}, ${target.href}, ${i.reason}, ${i.detail}, ${v.id})`);
  }),

  requestOrder: on(z.object({ offerId: id, brief: text(commissionRules.briefLength), files }), async (v, i) => { const made = await orders.request(v, i); return { ...(await read.orderPage(v, made)), id: made }; }),
  quoteOrder: on(z.object({ id, ...terms, note: optional(1000) }), async (v, i) => { await orders.quote(v, i); return read.orderPage(v, i.id); }),
  declineOrder: on(z.object({ id, note: optional(1000) }), async (v, i) => { await orders.decline(v, i); return read.orderPage(v, i.id); }),
  payOrder: on(z.object({ id, pricePence: z.number().int(), method, key: z.uuid(), token: z.string().max(200).optional() }), async (v, i) => told(await orders.pay(v.id, i))),
  messageOrder: on(z.object({ id, text: optional(limits.messageLength), files }).refine((i) => i.text || i.files.length, "Write something, or add a file."), async (v, i) => { await orders.message(v, i); return read.orderPage(v, i.id); }),
  deliverOrder: on(z.object({ id, text: optional(limits.messageLength), files }), async (v, i) => { await orders.deliver(v, i); return read.orderPage(v, i.id); }),
  askChanges: on(z.object({ id, text: text(limits.messageLength), files }), async (v, i) => { await orders.askChanges(v, i); return read.orderPage(v, i.id); }),
  approveOrder: on(z.object({ id }), async (v, i) => { await orders.approve(v, i); return read.orderPage(v, i.id); }),
  endOrder: on(z.object({ id, refundPence: z.number().int().min(0) }), async (v, i) => { await orders.propose(v, i); return read.orderPage(v, i.id); }),
  answerEnd: on(z.object({ id, accept: z.boolean(), refundPence: z.number().int().min(0) }), async (v, i) => { await orders.answerProposal(v, i); return read.orderPage(v, i.id); }),
  reportOrder: on(z.object({ id, text: text(limits.messageLength) }), async (v, i) => { await orders.report(v, i); return read.orderPage(v, i.id); }),
  settleOrder: on(z.object({ id, refundPence: z.number().int().min(0), note: text(1000) }), async (v, i) => {
    needStaff(v);
    await orders.staffDecide(v, i);
    await audit(db, v, `Decided commission ${i.id}: ${moneyExact(i.refundPence)} back to the client`);
    return read.orderPage(v, i.id);
  }),
  saveOffer: on(z.object({ id: id.optional(), title: text(60), description: optional(600), ...terms, closed: z.boolean().default(false) }), async (v, i) => {
    const c = needCreator(v);
    if (!i.id && (await db.one(sql`select count(*) as n from offers where creator_id = ${c} and not closed`))!.n >= 20) throw new Problem(400, "You can have up to 20 commissions listed. Close one first.");
    const n = i.id ? await db.run(sql`update offers set title = ${i.title}, description = ${i.description}, price_pence = ${i.pricePence}, days = ${i.days}, changes = ${i.changes}, closed = ${i.closed} where id = ${i.id} and creator_id = ${c}`)
      : await db.run(sql`insert into offers (id, creator_id, title, description, price_pence, days, changes) values (${newId()}, ${c}, ${i.title}, ${i.description}, ${i.pricePence}, ${i.days}, ${i.changes})`);
    if (!n) throw missing("That commission");
    const [now] = await read.getCreators(sql`c.id = ${c}`);
    return { offers: await read.getOffers(c, true), creators: [{ ...now, commissions: await orders.stateOf(now) }] };
  }),

  becomeCreator: on(z.object({ name: text(50), category: text(30), tagline: text(90) }), async (v, i) => {
    if (v.creatorId) throw new Problem(409, "You already have a creator page.");
    if (await db.one(sql`select 1 from creators where user_id = ${v.id}`)) throw new Problem(409, "You closed a page before. Contact support to open another.");
    const base = slugify(i.name) || "creator";
    for (let n = 1; n < 50; n++) {
      const s = n === 1 ? base : `${base}-${n}`;
      try {
        await db.run(sql`insert into creators (id, slug, user_id, name, category, tagline) values (${newId()}, ${s}, ${v.id}, ${i.name}, ${i.category}, ${i.tagline})`);
        return { id: s };
      } catch (err) { if (!isConflict(err, "creators_slug_key")) throw err; }
    }
    throw new Problem(409, "That name is taken. Try another.");
  }),
  updateCreator: on(z.object({ name: text(50), tagline: text(90), about: optional(3000), category: text(30), motif: z.enum(["bird", "pot", "bus", "chair", "root", "note"]), links: z.array(z.object({ label: text(40), url: link })).max(10), quarterly: z.boolean(), yearly: z.boolean(), yearlyDiscount: z.number().int().min(0).max(50), messagesFrom: z.enum(["members", "anyone", "nobody"]), commissionsOpen: z.boolean(), commissionsFrom: z.enum(["anyone", "members"]), commissionSlots: z.number().int().min(1).max(50), payoutsReady: z.literal(true) }).partial(), async (v, i) => {
    const c = needCreator(v), n = <T>(x: T | undefined) => x ?? null;
    if (i.payoutsReady && payments.mode !== "test") throw new Problem(403, "Stripe has to check who you are first.");
    if (i.commissionsOpen && (await orders.payingMembers(c)) < commissionRules.minMembers) throw new Problem(403, `You can take commissions once you have ${commissionRules.minMembers} paying members.`);
    await db.run(sql`update creators set name = coalesce(${n(i.name)}, name), tagline = coalesce(${n(i.tagline)}, tagline), about = coalesce(${n(i.about)}, about), category = coalesce(${n(i.category)}, category), motif = coalesce(${n(i.motif)}, motif), links = coalesce(${i.links ? json(i.links) : null}::jsonb, links),
      quarterly = coalesce(${n(i.quarterly)}, quarterly), yearly = coalesce(${n(i.yearly)}, yearly), yearly_discount = coalesce(${n(i.yearlyDiscount)}, yearly_discount), messages_from = coalesce(${n(i.messagesFrom)}, messages_from), payouts_ready = coalesce(${n(i.payoutsReady)}, payouts_ready),
      commissions_open = coalesce(${n(i.commissionsOpen)}, commissions_open), commissions_from = coalesce(${n(i.commissionsFrom)}, commissions_from), commission_slots = coalesce(${n(i.commissionSlots)}, commission_slots) where id = ${c}`);
    const [now] = await read.getCreators(sql`c.id = ${c}`);
    return { creators: [{ ...now, commissions: await orders.stateOf(now) }] };
  }),
  /** Opens Stripe's page for proving who you are and adding a bank account, or for managing them later. */
  payoutPage: on(none, async (v) => ({ url: await accountPage((await db.one(sql`select * from creators where id = ${needCreator(v)}`))!, v.email) })),
  checkPayouts: on(none, async (v) => {
    const c = needCreator(v), account = (await db.one(sql`select stripe_account from creators where id = ${c}`))!.stripe_account;
    if (account) await refreshAccount(account);
    return { creators: await read.getCreators(sql`c.id = ${c}`) };
  }),
  savePost: on(post, async (v, i) => {
    const c = needCreator(v);
    const saved = await tx(async (q) => { const r = await savePost(q, c, i); if (r.published) await announce(q, [r.id]); return r; });
    return { id: saved.id, posts: await read.getPosts(v, sql`p.id = ${saved.id}`, sql``, true) };
  }),
  publishMany: on(z.object({ posts: z.array(post.omit({ id: true })).min(1).max(limits.bulkPosts) }), async (v, i) => {
    const c = needCreator(v);
    await tx(async (q) => {
      const live: string[] = [];
      for (const p of i.posts) { const r = await savePost(q, c, p); if (r.published) live.push(r.id); }
      if (live.length) await announce(q, live);
    });
    return slug(v);
  }),
  updatePosts: on(z.object({ ids: z.array(id).min(1).max(5000), access: access.optional(), collectionId: id.nullish() }), async (v, i) => {
    const c = needCreator(v);
    await tx(async (q) => {
      if (i.access) {
        const tierIds = i.access.type === "tiers" ? i.access.tierIds : [];
        if (tierIds.length && !(await tierOwned(q, c, tierIds))) throw new Problem(400, "One of those tiers isn't yours.");
        await q.run(sql`update posts set access = ${i.access.type}, tier_ids = ${tierIds} where creator_id = ${c} and id = any(${i.ids})`);
      }
      if (i.collectionId !== undefined) {
        if (i.collectionId && !(await q.one(sql`select 1 from collections where id = ${i.collectionId} and creator_id = ${c}`))) throw missing("That collection");
        await q.run(sql`update posts set collection_id = ${i.collectionId} where creator_id = ${c} and id = any(${i.ids})`);
      }
    });
    return { posts: await read.getPosts(v, sql`p.creator_id = ${c} and p.id = any(${i.ids})`) };
  }),
  deletePosts: on(z.object({ ids: z.array(id).min(1).max(5000) }), async (v, i) => ({ gone: (await db.all(sql`delete from posts where creator_id = ${needCreator(v)} and id = any(${i.ids}) returning id`)).map((r) => r.id) })),
  saveCollection: on(z.object({ id: id.optional(), name: text(60), description: optional(200) }), async (v, i) => {
    const c = needCreator(v), cid = i.id ?? newId();
    const n = i.id ? await db.run(sql`update collections set name = ${i.name}, description = ${i.description} where id = ${cid} and creator_id = ${c}`) : await db.run(sql`insert into collections (id, creator_id, name, description) values (${cid}, ${c}, ${i.name}, ${i.description})`);
    if (!n) throw missing("That collection");
    return { id: cid, collections: [{ id: cid, creatorId: c, name: i.name, description: i.description }] };
  }),
  deleteCollection: on(z.object({ id }), async (v, i) => { await db.run(sql`delete from collections where id = ${i.id} and creator_id = ${needCreator(v)}`); return { ...(await slug(v)), gone: [i.id] }; }),
  saveTier: on(z.object({ id: id.optional(), name: text(40), pricePence: z.number().int().min(pricing.minTierPence).max(pricing.maxTierPence), description: optional(100), benefits: z.array(text(120)).max(20), archived: z.boolean().default(false) }), async (v, i) => {
    const c = needCreator(v);
    const n = i.id ? await db.run(sql`update tiers set name = ${i.name}, price_pence = ${i.pricePence}, description = ${i.description}, benefits = ${json(i.benefits)}, archived = ${i.archived} where id = ${i.id} and creator_id = ${c}`)
      : await db.run(sql`insert into tiers (id, creator_id, name, price_pence, description, benefits, position) values (${newId()}, ${c}, ${i.name}, ${i.pricePence}, ${i.description}, ${json(i.benefits)}, (select coalesce(max(position), 0) + 1 from tiers where creator_id = ${c}))`);
    if (!n) throw missing("That tier");
    return { tiers: await read.getTiers([c]) };
  }),
  moveTier: on(z.object({ id, by: z.union([z.literal(1), z.literal(-1)]) }), async (v, i) => {
    const c = needCreator(v);
    await tx(async (q) => {
      const list = await q.all(sql`select id from tiers where creator_id = ${c} and not archived order by position, id for update`);
      const from = list.findIndex((t) => t.id === i.id), to = from + i.by;
      if (from < 0 || !list[to]) return;
      [list[from], list[to]] = [list[to], list[from]];
      for (const [n, t] of list.entries()) await q.run(sql`update tiers set position = ${n + 1} where id = ${t.id}`);
    });
    return { tiers: await read.getTiers([c]) };
  }),
  importMembers: on(z.object({ rows: z.array(z.object({ name: optional(100), email: z.email().max(200) })).min(1).max(20_000) }), async (v, i) => {
    const c = needCreator(v), rows = [...new Map(i.rows.map((r) => [r.email.toLowerCase(), r])).values()];
    await db.run(sql`insert into invited_members (creator_id, email, name) select ${c}, * from unnest(${rows.map((r) => r.email.toLowerCase())}::text[], ${rows.map((r) => r.name || r.email)}::text[]) on conflict do nothing`);
    return { members: await read.membersOf(c) };
  }),

  resolveReport: on(z.object({ id, outcome: z.enum(["dismissed", "removed"]) }), async (v, i) => {
    needStaff(v);
    await tx(async (q) => {
      const r = await q.one(sql`select * from reports where id = ${i.id} and status = 'open' for update`);
      if (!r) throw missing("That report");
      if (i.outcome === "removed") {
        if (r.target_type === "comment") await q.run(sql`delete from comments where id = ${r.target_id}`);
        else if (r.target_type === "post") {
          const p = await q.one(sql`update posts set status = 'draft', taken_down = true where id = ${r.target_id} returning title, creator_id`);
          const owner = p && (await q.one(sql`select user_id from creators where id = ${p.creator_id}`));
          if (owner) await tell(q, owner.user_id, { type: "post", topic: "comments", always: true, text: `Staff took down “${p.title}”`, href: "/studio/posts", email: `It broke our content rules (${r.reason.toLowerCase()}). It's back in your drafts, and only you can see it. Reply to support if you think we got this wrong.` });
        } else throw new Problem(400, "Suspend the account instead.");
      }
      await q.run(sql`update reports set status = ${i.outcome} where target_type = ${r.target_type} and target_id = ${r.target_id} and status = 'open' and (id = ${r.id} or ${i.outcome} = 'removed')`);
      await audit(q, v, `${i.outcome === "removed" ? "Took down" : "Dismissed a report about"} “${r.target_label}”`);
    });
    return read.admin(v);
  }),
  suspend: on(z.object({ userId: id, on: z.boolean() }), async (v, i) => {
    needStaff(v);
    if (i.userId === v.id) throw new Problem(400, "You can't suspend yourself.");
    await tx(async (q) => {
      const u = await q.one(sql`select u.name, c.id as creator_id from "user" u join profiles p on p.user_id = u.id left join creators c on c.user_id = u.id where u.id = ${i.userId} and p.deleted_at is null`);
      if (!u) throw missing("That account");
      await q.run(sql`update profiles set suspended_at = ${i.on ? new Date() : null} where user_id = ${i.userId}`);
      if (i.on) {
        await q.run(sql`delete from session where "userId" = ${i.userId}`);
        // Nobody should keep paying for something they can't use.
        await q.run(sql`update memberships set status = 'ending', next = null where status in ('active', 'paused') and (user_id = ${i.userId} or creator_id = ${u.creator_id ?? null})`);
        await billing.dropBills(q, i.userId, true);
        await orders.freeze(q, i.userId, u.creator_id ?? null);
      }
      await audit(q, v, `${i.on ? "Suspended" : "Restored"} ${u.name}`);
    });
    return read.admin(v);
  }),
  refund: on(z.object({ billId: id }), async (v, i) => { needStaff(v); await billing.refund(i.billId); await audit(db, v, `Refunded bill ${i.billId}`); return read.admin(v); }),
  setRenewalsPaused: on(z.object({ paused: z.boolean() }), async (v, i) => {
    needStaff(v);
    await db.run(sql`update settings set value = ${json(i.paused)} where key = 'renewals_paused'`);
    await audit(db, v, i.paused ? "Paused all payments" : "Restarted payments");
    return read.admin(v);
  }),
};
export type ActionName = keyof typeof actions;

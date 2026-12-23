import { canOpen } from "@app/shared/access";
import { limits } from "@app/shared/config";
import type { Access, Bill, Collection, Comment, Creator, Member, Message, Notice, Offer, Order, Person, Post, Slice, Thread, Tier } from "@app/shared/types";
import { earningsOf, renewalsPaused } from "./billing";
import { type Db, type Row, type Sql, db, sql } from "./db";
import { Problem, missing } from "./problem";
import { eventsOf, listOrders, openOrder, payingMembers, stateOf } from "./orders";
import { type Viewer, needCreator, needStaff, nobody, publicUser, toMembership } from "./viewer";

type V = Viewer | null;
const iso = (d: Date) => d.toISOString();
const byId = <T extends { id: string }>(list: T[]) => [...new Map(list.map((x) => [x.id, x])).values()];

export const toCreator = (r: Row): Creator => ({
  id: r.id, slug: r.slug, userId: r.user_id, name: r.name, person: r.person, tagline: r.tagline, about: r.about, category: r.category, motif: r.motif, links: r.links,
  quarterly: r.quarterly, yearly: r.yearly, yearlyDiscount: r.yearly_discount, messagesFrom: r.messages_from, payoutsReady: r.payouts_ready,
  commissionsOpen: r.commissions_open, commissionsFrom: r.commissions_from, commissionSlots: r.commission_slots,
});
export const toTier = (r: Row): Tier => ({ id: r.id, creatorId: r.creator_id, name: r.name, pricePence: r.price_pence, description: r.description, benefits: r.benefits, archived: r.archived });
export const toCollection = (r: Row): Collection => ({ id: r.id, creatorId: r.creator_id, name: r.name, description: r.description });
export const getOffers = async (creatorId: string, all = false): Promise<Offer[]> => (await db.all(sql`select * from offers where creator_id = ${creatorId} and (${all} or not closed) order by created_at, id`)).map((r) => ({ id: r.id, creatorId: r.creator_id, title: r.title, description: r.description, pricePence: r.price_pence, days: r.days, changes: r.changes, closed: r.closed }));
const maybe = (d: Date | null) => (d ? d.toISOString() : null);
const toOrder = (r: Row): Order => ({
  id: r.id, creatorId: r.creator_id, userId: r.user_id, client: r.client_name, title: r.title, status: r.status, pricePence: r.price_pence, days: r.days, changes: r.changes, changesUsed: r.changes_used, wasDelivered: r.was_delivered,
  createdAt: iso(r.created_at), changedAt: iso(r.changed_at), dueAt: maybe(r.due_at), reviewBy: maybe(r.review_by), releaseAt: maybe(r.release_at), released: !!r.released_at,
  proposal: r.proposal, refundPence: r.refund_pence, billId: r.bill_status === "open" ? null : r.bill_id, busy: !!r.settling || r.bill_status === "open", disputed: r.bill_status === "disputed",
});
const accessOf = (r: Row): Access => (r.access === "tiers" ? { type: "tiers", tierIds: r.tier_ids } : { type: r.access });

/** Turns a row into what this viewer may see. Locked posts lose their text, file and link here. */
export function toPost(r: Row, v: V, full = false): Post {
  const base = { access: accessOf(r), status: r.status };
  const open = canOpen(base, v?.reader(r.creator_id) ?? nobody);
  const p: Post = {
    ...base, id: r.id, creatorId: r.creator_id, title: r.title, kind: r.kind, excerpt: open ? r.excerpt : "", body: open && full ? r.body : null, date: iso(r.publish_at),
    collectionId: r.collection_id, comments: r.comments, open, likes: r.likes, liked: r.liked, commentCount: r.comment_count,
    ...(open && r.file_id ? { file: { id: r.file_id, name: r.file_name, size: r.file_size } } : {}), ...(open && r.link_url ? { linkUrl: r.link_url } : {}),
  };
  if (open && !full) delete (p as Partial<Post>).body; // lets a page keep the text it already has
  return p;
}

const postSelect = (v: V) => sql`select p.*, f.name as file_name, f.size as file_size, (select count(*) from likes where post_id = p.id) as likes, (select count(*) from comments where post_id = p.id) as comment_count,
  exists (select 1 from likes where post_id = p.id and user_id = ${v?.id ?? null}) as liked from posts p left join files f on f.id = p.file_id`;
const visible = sql`c.closed_at is null and pr.suspended_at is null`;
const creatorSelect = sql`select c.*, u.name as person from creators c join "user" u on u.id = c.user_id join profiles pr on pr.user_id = c.user_id`;

export const getPosts = async (v: V, where: Sql, tail: Sql = sql``, full = false, q: Db = db) => (await q.all(sql`${postSelect(v)} where ${where} ${tail}`)).map((r) => toPost(r, v, full));
export const getCreators = async (where: Sql, q: Db = db) => (await q.all(sql`${creatorSelect} where ${where} order by c.created_at, c.id`)).map(toCreator);
export const getTiers = async (creatorIds: string[], q: Db = db) => (await q.all(sql`select * from tiers where creator_id = any(${creatorIds}) order by position, id`)).map(toTier);
const getCollections = async (creatorId: string) => (await db.all(sql`select * from collections where creator_id = ${creatorId} order by name`)).map(toCollection);

/** Pages by date and id together, so posts sharing a date are never skipped. */
function cursor(before?: string) {
  if (!before) return sql`true`;
  const [date, id] = before.split("~");
  if (!id || Number.isNaN(Date.parse(date))) throw new Problem(400, "That page link isn't valid.");
  return sql`(p.publish_at, p.id) < (${date}::timestamptz, ${id})`;
}
function page(posts: Post[], size: number) {
  const shown = posts.slice(0, size), last = shown.at(-1);
  return { posts: shown, list: shown.map((p) => p.id), next: posts.length > size && last ? `${last.date}~${last.id}` : null };
}

export async function me(v: V): Promise<Slice> {
  if (!v) return { viewer: null, unread: { notices: 0, messages: 0 }, follows: [], memberships: [], blocks: [] };
  const [n, m, f, ms, b] = await Promise.all([
    db.one(sql`select count(*) as n from notices where user_id = ${v.id} and not read`),
    db.one(sql`select count(*) as n from threads t where ${v.id} in (t.user_a, t.user_b) and exists (select 1 from messages x left join thread_reads r on r.thread_id = t.id and r.user_id = ${v.id} where x.thread_id = t.id and x.from_id is distinct from ${v.id} and x.created_at > coalesce(r.read_at, '-infinity'))`),
    db.all(sql`select creator_id from follows where user_id = ${v.id}`),
    db.all(sql`select * from memberships where user_id = ${v.id} and status <> 'ended' order by started_at`),
    db.all(sql`select blocked_id from blocks where user_id = ${v.id}`),
  ]);
  return { viewer: publicUser(v), unread: { notices: n!.n, messages: m!.n }, follows: f.map((x) => x.creator_id), memberships: ms.map(toMembership), blocks: b.map((x) => x.blocked_id) };
}

export async function explore(v: V): Promise<Slice> {
  const creators = await getCreators(sql`${visible} and exists (select 1 from posts p where p.creator_id = c.id and p.status = 'published')`);
  return { creators, tiers: (await getTiers(creators.map((c) => c.id))).filter((t) => !t.archived) };
}

export async function creatorPage(v: V, slug: string, before?: string): Promise<Slice> {
  const [c] = await getCreators(sql`c.slug = ${slug} and ${visible}`);
  if (!c) throw missing("That creator");
  const posts = page(await getPosts(v, sql`p.creator_id = ${c.id} and p.status = 'published' and ${cursor(before)}`, sql`order by p.publish_at desc, p.id desc limit ${limits.pageSize + 1}`), limits.pageSize);
  return { creators: [{ ...c, commissions: await stateOf(c) }], offers: await getOffers(c.id), tiers: (await getTiers([c.id])).filter((t) => !t.archived || v?.reader(c.id).membership?.tierId === t.id), collections: await getCollections(c.id), ...posts };
}
export async function collectionPage(v: V, id: string, before?: string): Promise<Slice> {
  return page(await getPosts(v, sql`p.collection_id = ${id} and p.status = 'published' and ${cursor(before)}`, sql`order by p.publish_at desc, p.id desc limit ${limits.pageSize + 1}`), limits.pageSize);
}

export async function comments(v: V, postId: string): Promise<{ comments: Comment[]; people: Person[] }> {
  const rows = await db.all(sql`select c.*, u.name, p.deleted_at from comments c left join "user" u on u.id = c.user_id left join profiles p on p.user_id = c.user_id where c.post_id = ${postId} and not exists (select 1 from blocks b where b.user_id = ${v?.id ?? null} and b.blocked_id = c.user_id) order by c.created_at limit 1000`);
  return {
    comments: rows.map((r) => ({ id: r.id, postId, userId: r.deleted_at ? null : r.user_id, text: r.text, at: iso(r.created_at), ...(r.parent_id ? { parentId: r.parent_id } : {}) })),
    people: byId(rows.filter((r) => r.user_id && !r.deleted_at).map((r) => ({ id: r.user_id, name: r.name }))),
  };
}
export async function postPage(v: V, id: string): Promise<Slice> {
  const [p] = await getPosts(v, sql`p.id = ${id}`, sql``, true);
  if (!p || (p.status !== "published" && !p.open)) throw missing("That post");
  const [c] = await getCreators(sql`c.id = ${p.creatorId} and ${v?.role === "admin" ? sql`true` : visible}`);
  if (!c) throw missing("That post");
  return { creators: [c], tiers: await getTiers([c.id]), posts: [p], ...(p.open ? await comments(v, id) : {}) };
}

export async function feed(v: Viewer, f: { before?: string; creator?: string; kind?: string }): Promise<Slice> {
  const creators = await getCreators(sql`${visible} and (c.id in (select creator_id from follows where user_id = ${v.id}) or c.id in (select creator_id from memberships where user_id = ${v.id} and status <> 'ended'))`);
  const ids = creators.map((c) => c.id).filter((id) => !f.creator || id === f.creator);
  const posts = page(await getPosts(v, sql`p.creator_id = any(${ids}) and p.status = 'published' and (${f.kind ?? null}::text is null or p.kind = ${f.kind ?? null}) and ${cursor(f.before)}`, sql`order by p.publish_at desc, p.id desc limit ${limits.pageSize + 1}`), limits.pageSize);
  return { creators, tiers: await getTiers(creators.map((c) => c.id)), ...posts };
}

async function bills(where: Sql, limit = 200): Promise<Bill[]> {
  const rows = await db.all(sql`select i.*, (select json_agg(json_build_object('creatorId', l.creator_id, 'label', l.label, 'pence', l.pence) order by l.id) from invoice_lines l where l.invoice_id = i.id) as lines from invoices i where ${where} order by i.created_at desc limit ${limit}`);
  return rows.map((r) => ({ id: r.id, userId: r.user_id, date: iso(r.created_at), lines: r.lines ?? [], vatPence: r.vat_pence, method: r.method, feePence: r.fee_pence, refundPence: r.refund_pence, status: r.status }));
}
const creatorsIn = (list: Bill[], extra: string[] = []) => getCreators(sql`c.id = any(${[...new Set([...extra, ...list.flatMap((b) => b.lines.map((l) => l.creatorId))])]})`);

export async function membershipsPage(v: Viewer): Promise<Slice> {
  const [mine, list, paused] = await Promise.all([me(v), bills(sql`i.user_id = ${v.id} and i.status <> 'failed'`, 60), renewalsPaused()]);
  const ids = [...mine.follows!, ...mine.memberships!.map((m) => m.creatorId)];
  return { ...mine, bills: list, creators: await creatorsIn(list, ids), tiers: await getTiers(mine.memberships!.map((m) => m.creatorId)), renewalsPaused: paused };
}
export async function billPage(v: Viewer, id: string): Promise<Slice> {
  const list = await bills(sql`i.id = ${id} and i.user_id = ${v.id}`);
  if (!list.length) throw missing("That bill");
  return { bills: list, creators: await creatorsIn(list) };
}

export async function ordersPage(v: Viewer): Promise<Slice> {
  const rows = await listOrders(sql`o.user_id = ${v.id}`);
  return { orders: rows.map(toOrder), creators: await getCreators(sql`c.id = any(${[...new Set(rows.map((r) => r.creator_id as string))]})`) };
}
export async function orderPage(v: Viewer, id: string): Promise<Slice> {
  const { o } = await openOrder(v, id), [events, creators] = await Promise.all([eventsOf(id), getCreators(sql`c.id = ${o.creator_id}`)]);
  const people = await db.all(sql`select id, name from "user" where id = any(${[...new Set([o.user_id, o.owner_id, ...events.map((e) => e.from).filter((x): x is string => !!x)])]})`);
  return { orders: [{ ...toOrder(o), events }], creators, people: people.map((p) => ({ id: p.id, name: p.name })) };
}

export async function threads(v: Viewer, id?: string): Promise<Slice> {
  const rows = await db.all(sql`select t.*, o.id as other_id, o.name, l.text as last_text, l.created_at as last_at, l.from_id as last_from, r.read_at,
      exists (select 1 from blocks where user_id = ${v.id} and blocked_id = o.id) as i_blocked, (o.id is null or exists (select 1 from blocks where user_id = o.id and blocked_id = ${v.id})) as they_blocked,
      exists (select 1 from messages x where x.thread_id = t.id and x.from_id is distinct from ${v.id} and x.created_at > coalesce(r.read_at, '-infinity')) as unread
    from threads t left join "user" o on o.id = case when t.user_a = ${v.id} then t.user_b else t.user_a end and not exists (select 1 from profiles d where d.user_id = o.id and d.deleted_at is not null)
    left join lateral (select * from messages where thread_id = t.id order by created_at desc limit 1) l on true left join thread_reads r on r.thread_id = t.id and r.user_id = ${v.id}
    where ${v.id} in (t.user_a, t.user_b) and (l.id is not null or t.id = ${id ?? null}) and (${id ?? null}::text is null or t.id = ${id ?? null}) order by coalesce(l.created_at, t.created_at) desc limit 200`);
  if (id && !rows.length) throw missing("That conversation");
  const messages: Message[] = id ? (await db.all(sql`select * from (select * from messages where thread_id = ${id} order by created_at desc limit 200) x order by created_at`)).map((m) => ({ id: m.id, from: m.from_id ?? "", text: m.text, at: iso(m.created_at) })) : [];
  return {
    threads: rows.map((r): Thread => {
      const t: Thread = { id: r.id, otherId: r.other_id, messages, last: r.last_at ? { text: r.last_text, at: iso(r.last_at) } : null, unread: r.unread, closed: r.i_blocked ? "you_blocked" : r.they_blocked ? "blocked" : null };
      if (!id) delete (t as Partial<Thread>).messages;
      return t;
    }),
    people: rows.filter((r) => r.other_id).map((r) => ({ id: r.other_id, name: r.name })),
  };
}

export async function notices(v: Viewer): Promise<Slice> {
  return { notices: (await db.all(sql`select * from notices where user_id = ${v.id} order by created_at desc, id limit 100`)).map((r): Notice => ({ id: r.id, type: r.type, text: r.text, href: r.href, at: iso(r.created_at), read: r.read })) };
}

export async function membersOf(creatorId: string): Promise<Member[]> {
  const rows = await db.all(sql`
    select coalesce(m.id, 'free-' || u.id) as id, u.name, u.email, m.tier_id, m.interval, coalesce(m.started_at, f.created_at) as joined, coalesce(m.status, 'free') as status,
      (select coalesce(sum(l.pence), 0) from invoice_lines l join invoices i on i.id = l.invoice_id where i.user_id = u.id and i.status = 'paid' and l.creator_id = ${creatorId}) as total
    from "user" u join profiles p on p.user_id = u.id left join memberships m on m.user_id = u.id and m.creator_id = ${creatorId} and m.status <> 'ended' left join follows f on f.user_id = u.id and f.creator_id = ${creatorId}
    where p.deleted_at is null and (m.id is not null or f.user_id is not null)
    union all select 'invited-' || i.email, i.name, i.email, null, null, i.created_at, 'invited', 0 from invited_members i where i.creator_id = ${creatorId}
      and not exists (select 1 from "user" u join follows f on f.user_id = u.id where lower(u.email) = i.email and f.creator_id = ${creatorId})
    order by joined desc`);
  return rows.map((r) => ({ id: r.id, name: r.name, email: r.email, tierId: r.tier_id, interval: r.interval, joined: iso(r.joined), totalPence: r.total, status: r.status === "paused" ? "ending" : r.status }));
}

export async function studio(v: Viewer): Promise<Slice> {
  const id = needCreator(v);
  const [[creator], tiers, collections, posts, members, earnings, offers, orders, paying, recent] = await Promise.all([
    getCreators(sql`c.id = ${id}`), getTiers([id]), getCollections(id), getPosts(v, sql`p.creator_id = ${id}`, sql`order by p.publish_at desc, p.id desc limit 5000`), membersOf(id), earningsOf(id), getOffers(id, true), listOrders(sql`o.creator_id = ${id}`), payingMembers(id),
    db.all(sql`select c.*, u.name from comments c join posts p on p.id = c.post_id join "user" u on u.id = c.user_id where p.creator_id = ${id} and c.user_id <> ${v.id} order by c.created_at desc limit 5`),
  ]);
  return { creators: [{ ...creator, commissions: await stateOf(creator), payingMembers: paying }], offers, orders: orders.map(toOrder), tiers, collections, posts, members, earnings, list: recent.map((r) => r.id), comments: recent.map((r) => ({ id: r.id, postId: r.post_id, userId: r.user_id, text: r.text, at: iso(r.created_at), ...(r.parent_id ? { parentId: r.parent_id } : {}) })), people: byId(recent.map((r) => ({ id: r.user_id, name: r.name }))) };
}
export async function studioPost(v: Viewer, id: string): Promise<Slice> {
  const creatorId = needCreator(v);
  const posts = await getPosts(v, sql`p.id = ${id} and p.creator_id = ${creatorId}`, sql``, true);
  if (!posts.length) throw missing("That post");
  return { posts };
}

export async function admin(v: Viewer): Promise<Slice> {
  needStaff(v);
  const [people, reports, list, audit, paused, problems] = await Promise.all([
    db.all(sql`select u.id, u.name, u.email, p.role, p.suspended_at, c.id as creator_id from "user" u join profiles p on p.user_id = u.id left join creators c on c.user_id = u.id where p.deleted_at is null order by u."createdAt" desc limit 1000`),
    db.all(sql`select * from reports where status = 'open' order by created_at desc limit 200`), bills(sql`i.status <> 'failed'`), db.all(sql`select * from audit_log order by id desc limit 200`), renewalsPaused(), listOrders(sql`o.status = 'problem'`),
  ]);
  const reported = reports.filter((r) => r.target_type === "message").map((r) => r.target_id);
  const msgs = await db.all(sql`select * from messages where thread_id = any(${reported}) order by created_at desc limit 500`);
  return {
    people: people.map((r) => ({ id: r.id, name: r.name, email: r.email, role: r.role === "admin" ? "admin" : r.creator_id ? "creator" : "fan", suspended: !!r.suspended_at })),
    reports: reports.map((r) => ({ id: r.id, targetType: r.target_type, targetId: r.target_id, targetLabel: r.target_label, href: r.href, reason: r.reason, detail: r.detail, by: r.user_id, at: iso(r.created_at), status: r.status, ...(r.target_type === "message" ? { messages: msgs.filter((m) => m.thread_id === r.target_id).slice(0, 30).reverse().map((m) => ({ id: m.id, from: m.from_id ?? "", text: m.text, at: iso(m.created_at) })) } : {}) })),
    orders: problems.map(toOrder), creators: await getCreators(sql`c.id = any(${problems.map((o) => o.creator_id as string)})`),
    bills: list, audit: audit.map((a) => ({ id: String(a.id), at: iso(a.created_at), who: a.who, action: a.action })), renewalsPaused: paused,
  };
}

/** Everything we hold about someone, for the download in Settings. */
export async function exportData(v: Viewer) {
  const id = v.id;
  const [profile, commentRows, messageRows, ms, billRows, follows, commissions, commissionMessages, posts] = await Promise.all([
    me(v), db.all(sql`select post_id, text, created_at from comments where user_id = ${id}`), db.all(sql`select thread_id, text, created_at from messages where from_id = ${id}`), db.all(sql`select * from memberships where user_id = ${id}`),
    bills(sql`i.user_id = ${id}`, 10_000), db.all(sql`select creator_id, created_at from follows where user_id = ${id}`),
    listOrders(sql`o.user_id = ${id} or c.user_id = ${id}`, 10_000), db.all(sql`select order_id, kind, text, created_at from order_events where from_id = ${id}`), v.creatorId ? db.all(sql`select title, kind, body, access, status, publish_at from posts where creator_id = ${v.creatorId}`) : [],
  ]);
  return { account: profile.viewer, comments: commentRows, messages: messageRows, memberships: ms, bills: billRows, joined: follows, commissions: commissions.map(toOrder), commissionMessages, posts };
}

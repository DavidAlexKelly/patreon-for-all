import type { NotificationKey, Notice } from "@app/shared/types";
import { type Db, newId, sql } from "./db";
import { env } from "./env";
import { queueEmail } from "./mail";

/** Wakes any open pages belonging to a person. */
export const ping = (q: Db, userId: string, what: "notice" | "message" | "order", id = "") => q.run(sql`select pg_notify('live', ${JSON.stringify({ to: userId, what, id })})`);

export async function tell(q: Db, userId: string, n: { type: Notice["type"]; text: string; href: string; topic: NotificationKey; always?: boolean; email?: string }) {
  const p = await q.one(sql`select u.email, p.notify from profiles p join "user" u on u.id = p.user_id where p.user_id = ${userId} and p.deleted_at is null and p.suspended_at is null`);
  if (!p) return;
  const want = p.notify[n.topic];
  if (n.always || want.site) {
    await q.run(sql`insert into notices (id, user_id, type, text, href) values (${newId()}, ${userId}, ${n.type}, ${n.text}, ${n.href})`);
    await ping(q, userId, "notice");
  }
  if (n.always || want.email) await queueEmail(q, p.email, n.text, `${n.email ?? n.text}\n\n${env.WEB_URL}${n.href}${n.always ? "" : `\n\nChoose what we email you about: ${env.WEB_URL}/settings?tab=notifications`}`);
}

/** For things only staff can sort out. */
export async function tellStaff(q: Db, text: string, email?: string) {
  for (const s of await q.all(sql`select user_id from profiles where role = 'admin' and deleted_at is null`)) await tell(q, s.user_id, { type: "billing", topic: "billing", always: true, text, email, href: "/admin" });
}

/** Tells members about newly published posts, once. Only people who can open a post hear about it. */
export async function announce(q: Db, ids: string[]) {
  const posts = await q.all(sql`update posts set announced = true where id = any(${ids}) and status = 'published' and not announced returning *`);
  if (!posts.length) return;
  const c = (await q.one(sql`select id, slug, name from creators where id = ${posts[0].creator_id}`))!;
  const one = posts.length === 1 ? posts[0] : null;
  const text = one ? `${c.name} posted “${one.title}”` : `${c.name} added ${posts.length} new posts`;
  const href = one ? `/p/${one.id}` : `/c/${c.slug}`;
  const allowed = !one || one.access === "public" || one.access === "free" ? sql`true`
    : sql`exists (select 1 from memberships m where m.user_id = f.user_id and m.creator_id = f.creator_id and m.status in ('active', 'past_due', 'ending') and (${one.access} = 'paid' or m.tier_id = any(${one.tier_ids})))`;
  const people = await q.all(sql`select u.id, u.email, p.notify from follows f join "user" u on u.id = f.user_id join profiles p on p.user_id = u.id where f.creator_id = ${c.id} and p.deleted_at is null and p.suspended_at is null and ${allowed}`);
  const site = people.filter((p) => p.notify.newPosts.site), mail = people.filter((p) => p.notify.newPosts.email);
  await q.run(sql`insert into notices (id, user_id, type, text, href) select * from unnest(${site.map(newId)}::text[], ${site.map((p) => p.id)}::text[]) as x(id, user_id), lateral (values ('post', ${text}::text, ${href}::text)) as v`);
  await q.run(sql`insert into emails (recipient, subject, body) select e, ${text}::text, ${`${text}\n\n${env.WEB_URL}${href}\n\nChoose what we email you about: ${env.WEB_URL}/settings?tab=notifications`}::text from unnest(${mail.map((p) => p.email)}::text[]) as e`);
  for (const p of site) await ping(q, p.id, "notice");
}

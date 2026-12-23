import { commissionRules, limits } from "@app/shared/config";
import { fileSize } from "@app/shared/format";
import { db, newId, sql, tx } from "./db";
import { Problem, missing } from "./problem";
import { type Part, kindOfType, sniff, storage } from "./storage";
import { type Viewer, needCreator, nobody } from "./viewer";
import { canOpen } from "@app/shared/access";

export async function startUpload(v: Viewer, name: string, size: number, forOrder = false) {
  if (forOrder) return startOrderUpload(v, name, size);
  const creatorId = needCreator(v);
  if (size > limits.uploadBytes) throw new Problem(400, `${name} is over ${fileSize(limits.uploadBytes)}.`);
  const id = newId(), key = `${creatorId}/${id}`;
  await tx(async (q) => {
    await q.one(sql`select 1 from creators where id = ${creatorId} for update`); // so parallel uploads can't slip past the limit
    const used = (await q.one(sql`select coalesce(sum(size), 0) as n from files where creator_id = ${creatorId}`))!.n;
    if (used + size > limits.storageBytes) throw new Problem(400, `That would take you over your ${fileSize(limits.storageBytes)} of storage. Delete some files first.`);
    await q.run(sql`insert into files (id, creator_id, key, name, size) values (${id}, ${creatorId}, ${key}, ${name}, ${size})`);
  });
  const uploadId = await storage.start(key);
  await db.run(sql`update files set upload_id = ${uploadId} where id = ${id}`);
  return { id, partBytes: limits.partBytes, parts: Math.ceil(size / limits.partBytes) };
}

/** A file for a commission, from either person. It belongs to them, not to a creator page. */
async function startOrderUpload(v: Viewer, name: string, size: number) {
  if (size > commissionRules.fileBytes) throw new Problem(400, `${name} is over ${fileSize(commissionRules.fileBytes)}.`);
  const id = newId(), key = `commissions/${v.id}/${id}`;
  await tx(async (q) => {
    await q.one(sql`select 1 from profiles where user_id = ${v.id} for update`);
    const used = (await q.one(sql`select coalesce(sum(size), 0) as n from files where user_id = ${v.id}`))!.n;
    if (used + size > commissionRules.storageBytes) throw new Problem(400, `That would take you over ${fileSize(commissionRules.storageBytes)} of commission files.`);
    await q.run(sql`insert into files (id, user_id, key, name, size) values (${id}, ${v.id}, ${key}, ${name}, ${size})`);
  });
  await db.run(sql`update files set upload_id = ${await storage.start(key)} where id = ${id}`);
  return { id, partBytes: limits.partBytes, parts: Math.ceil(size / limits.partBytes) };
}

async function mine(v: Viewer, id: string) {
  const f = await db.one(sql`select * from files where id = ${id} and (user_id = ${v.id} or creator_id = ${v.creatorId ?? null})`);
  if (!f) throw missing("That upload");
  return f;
}
/** Links are handed out in batches, so a long upload never runs on stale ones. */
export async function partUrls(v: Viewer, id: string, numbers: number[]) {
  const f = await mine(v, id);
  const max = Math.ceil(f.size / limits.partBytes);
  if (f.status !== "uploading" || numbers.some((n) => n < 1 || n > max)) throw new Problem(400, "That upload has already finished.");
  return { urls: await storage.partUrls(f.key, f.upload_id, numbers) };
}
export async function finishUpload(v: Viewer, id: string, parts: Part[]) {
  const f = await mine(v, id);
  if (f.status === "ready") return { id, kind: kindOfType(f.type) };
  if (parts.length !== Math.ceil(f.size / limits.partBytes) || new Set(parts.map((p) => p.number)).size !== parts.length) throw new Problem(400, "Some of that file is missing. Try uploading it again.");
  await storage.finish(f.key, f.upload_id, parts);
  const { size, head } = await storage.inspect(f.key);
  if (size !== f.size) {
    await dropFile(f.id, f.key);
    throw new Problem(400, "That file didn't arrive complete. Try uploading it again.");
  }
  const type = sniff(head);
  await db.run(sql`update files set status = 'ready', type = ${type}, upload_id = null where id = ${id}`);
  return { id, kind: kindOfType(type) };
}
export async function cancelUpload(v: Viewer, id: string) {
  const f = await mine(v, id);
  if (await db.one(sql`select 1 from posts where file_id = ${id}`)) throw new Problem(409, "A post is using that file.");
  if (f.event_id) throw new Problem(409, "That file has already been sent.");
  if (f.upload_id) await storage.cancel(f.key, f.upload_id);
  await dropFile(id, f.key);
}
async function dropFile(id: string, key: string) {
  await storage.remove(key);
  await db.run(sql`delete from files where id = ${id}`);
}

/** A short-lived link to a post's file, only for people who can open the post. */
export async function fileLink(v: Viewer | null, postId: string) {
  const p = await db.one(sql`select p.creator_id, p.access, p.tier_ids, p.status, f.key, f.name, f.type from posts p join files f on f.id = p.file_id join creators c on c.id = p.creator_id join profiles pr on pr.user_id = c.user_id
    where p.id = ${postId} and f.status = 'ready' and (c.closed_at is null and pr.suspended_at is null or ${v?.role === "admin"})`);
  if (!p || !canOpen({ status: p.status, access: p.access === "tiers" ? { type: "tiers", tierIds: p.tier_ids } : { type: p.access } }, v?.reader(p.creator_id) ?? nobody)) throw missing("That file");
  return storage.link(p.key, p.name, p.type);
}

/** A short-lived link to a file sent in a commission, for the two people in it and staff. */
export async function orderFileLink(v: Viewer, id: string) {
  const f = await db.one(sql`select f.* from files f join order_events e on e.id = f.event_id join orders o on o.id = e.order_id join creators c on c.id = o.creator_id where f.id = ${id} and f.status = 'ready' and (${v.id} in (o.user_id, c.user_id) or ${v.role === "admin"})`);
  if (!f) throw missing("That file");
  return storage.link(f.key, f.name, f.type);
}

/** Removes files no post uses, once they're a day old. */
export async function cleanFiles() {
  const old = await db.all(sql`select * from files f where created_at < now() - interval '1 day' and event_id is null and not exists (select 1 from posts where file_id = f.id) limit 500`);
  for (const f of old) {
    if (f.upload_id) await storage.cancel(f.key, f.upload_id);
    await dropFile(f.id, f.key);
  }
  return old.length;
}

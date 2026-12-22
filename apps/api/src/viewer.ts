import type { IncomingHttpHeaders } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import type { Reader } from "@app/shared/access";
import type { Membership, User } from "@app/shared/types";
import { auth } from "./auth";
import { type Db, type Row, db, sql } from "./db";
import { env } from "./env";
import { Problem } from "./problem";

export interface Viewer extends User { reader: (creatorId: string) => Reader }

const iso = (d: Date) => d.toISOString();
export const toMembership = (r: Row): Membership => ({
  id: r.id, userId: r.user_id, creatorId: r.creator_id, tierId: r.tier_id, interval: r.interval, pricePence: r.price_pence,
  startedAt: iso(r.started_at), paidUntil: iso(r.paid_until), status: r.status, ...(r.next ? { next: r.next } : {}),
});

export async function loadViewer(userId: string, q: Db = db): Promise<Viewer | null> {
  const [u, members, follows] = await Promise.all([
    q.one(sql`select u.id, u.name, u.email, u."twoFactorEnabled", p.*, c.id as creator_id from "user" u join profiles p on p.user_id = u.id left join creators c on c.user_id = u.id and c.closed_at is null where u.id = ${userId} and p.suspended_at is null and p.deleted_at is null`),
    q.all(sql`select * from memberships where user_id = ${userId} and status <> 'ended'`),
    q.all(sql`select creator_id from follows where user_id = ${userId}`),
  ]);
  if (!u) return null;
  const byCreator = new Map(members.map((m) => [m.creator_id as string, toMembership(m)]));
  const joined = new Set(follows.map((f) => f.creator_id));
  return {
    id: u.id, name: u.name, email: u.email, bio: u.bio, role: u.role === "admin" ? "admin" : u.creator_id ? "creator" : "fan", creatorId: u.creator_id ?? undefined,
    twoFactor: !!u.twoFactorEnabled, billingDay: u.billing_day, paymentMethod: u.payment_method, notify: u.notify,
    reader: (creatorId) => ({ privileged: u.role === "admin" || u.creator_id === creatorId, follows: joined.has(creatorId), membership: byCreator.get(creatorId) }),
  };
}

export async function viewerFrom(headers: IncomingHttpHeaders) {
  if (!headers.cookie) return null;
  const s = await auth.api.getSession({ headers: fromNodeHeaders(headers) });
  return s ? loadViewer(s.user.id) : null;
}
export const nobody: Reader = { privileged: false, follows: false };
export const publicUser = ({ reader: _reader, ...user }: Viewer): User => user;

export function needStaff(v: Viewer) {
  if (v.role !== "admin") throw new Problem(403, "This area is for staff.");
  if (env.REQUIRE_STAFF_2FA && !v.twoFactor) throw new Problem(403, "Turn on two-step sign-in in Settings before using the staff area.");
}
export function needCreator(v: Viewer, creatorId?: string) {
  if (!v.creatorId || (creatorId && creatorId !== v.creatorId)) throw new Problem(403, "You can only change your own page.");
  return v.creatorId;
}

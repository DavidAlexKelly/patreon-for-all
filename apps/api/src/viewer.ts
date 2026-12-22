import type { IncomingHttpHeaders } from "node:http";
import { fromNodeHeaders } from "better-auth/node";
import type { Reader } from "@app/shared/access";
import type { Membership, User } from "@app/shared/types";
import { auth } from "./auth";
import { type Db, type Row, db, sql } from "./db";
import { env } from "./env";
import { Problem } from "./problem";

export interface Viewer extends User { signedInAt: Date; passkey: boolean; reader: (creatorId: string) => Reader }

const iso = (d: Date) => d.toISOString();
export const toMembership = (r: Row): Membership => ({
  id: r.id, userId: r.user_id, creatorId: r.creator_id, tierId: r.tier_id, interval: r.interval, pricePence: r.price_pence,
  startedAt: iso(r.started_at), paidUntil: iso(r.paid_until), status: r.status, ...(r.next ? { next: r.next } : {}),
});

export async function loadViewer(userId: string, session: { createdAt: Date; method?: string | null }, q: Db = db): Promise<Viewer | null> {
  const [u, members, follows] = await Promise.all([
    q.one(sql`select u.id, u.name, u.email, p.*, c.id as creator_id from "user" u join profiles p on p.user_id = u.id left join creators c on c.user_id = u.id and c.closed_at is null where u.id = ${userId} and p.suspended_at is null and p.deleted_at is null`),
    q.all(sql`select * from memberships where user_id = ${userId} and status <> 'ended'`),
    q.all(sql`select creator_id from follows where user_id = ${userId}`),
  ]);
  if (!u) return null;
  const byCreator = new Map(members.map((m) => [m.creator_id as string, toMembership(m)]));
  const joined = new Set(follows.map((f) => f.creator_id));
  return {
    id: u.id, name: u.name, email: u.email, bio: u.bio, role: u.role === "admin" ? "admin" : u.creator_id ? "creator" : "fan", creatorId: u.creator_id ?? undefined,
    signedInAt: new Date(session.createdAt), passkey: session.method === "passkey", billingDay: u.billing_day, paymentMethod: u.payment_method, methodLabel: u.stripe_method ? u.method_label : null, notify: u.notify,
    reader: (creatorId) => ({ privileged: u.role === "admin" || u.creator_id === creatorId, follows: joined.has(creatorId), membership: byCreator.get(creatorId) }),
  };
}

export async function viewerFrom(headers: IncomingHttpHeaders) {
  if (!headers.cookie) return null;
  const s = await auth.api.getSession({ headers: fromNodeHeaders(headers) });
  return s ? loadViewer(s.user.id, s.session as { createdAt: Date; method?: string }) : null;
}
export const nobody: Reader = { privileged: false, follows: false };
export const publicUser = ({ reader: _reader, signedInAt: _at, passkey: _passkey, ...user }: Viewer): User => user;

export function needStaff(v: Viewer) {
  if (v.role !== "admin") throw new Problem(403, "This area is for staff.");
  if (env.REQUIRE_STAFF_PASSKEY && !v.passkey) throw new Problem(403, "The staff area only opens when you sign in with a passkey. Add one in Settings, sign out, then sign in with it.");
}
export function needCreator(v: Viewer, creatorId?: string) {
  if (!v.creatorId || (creatorId && creatorId !== v.creatorId)) throw new Problem(403, "You can only change your own page.");
  return v.creatorId;
}

const RECENT = 15 * 60_000;
/** For things that can't be undone. Stops someone who finds an unlocked computer from doing them. */
export function needRecent(v: Viewer) {
  if (Date.now() - v.signedInAt.getTime() > RECENT) throw new Problem(403, "To protect your account, sign in again before doing this.", true);
}

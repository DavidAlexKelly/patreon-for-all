import { pricing } from "@/config";
import type { Split } from "./billing";
import type { Access, EarningsMonth, Member, State } from "./types";

/** Sample members plus anyone who joined during this demo. */
export function membersOf(s: State, creatorId: string): Member[] {
  const paying = s.memberships.filter((m) => m.creatorId === creatorId);
  const joined = paying.flatMap((m): Member[] => {
    const u = s.users.find((x) => x.id === m.userId);
    if (!u) return [];
    const totalPence = s.bills.filter((b) => b.userId === u.id && b.status === "paid").flatMap((b) => b.lines).filter((l) => l.creatorId === creatorId).reduce((a, l) => a + l.pence, 0);
    return [{ id: m.id, creatorId, name: u.name, email: u.email, tierId: m.tierId, interval: m.interval, joined: m.startedAt, totalPence, status: m.status === "paused" ? "ending" : m.status }];
  });
  const free = s.follows.filter((f) => f.creatorId === creatorId && !paying.some((m) => m.userId === f.userId)).flatMap((f): Member[] => {
    const u = s.users.find((x) => x.id === f.userId);
    return u ? [{ id: `free-${u.id}`, creatorId, name: u.name, email: u.email, tierId: null, interval: null, joined: "2026-12-01T00:00:00.000Z", totalPence: 0, status: "free" }] : [];
  });
  return [...joined, ...free, ...s.members.filter((m) => m.creatorId === creatorId)];
}

export interface MonthRow extends EarningsMonth {
  split: Split;
}

export function earningsOf(s: State, creatorId: string): MonthRow[] {
  const months = new Map(s.earnings.filter((e) => e.creatorId === creatorId).map((e) => [e.month, { ...e }]));
  // Bills made during the demo have a dash in their id.
  for (const b of s.bills.filter((x) => x.id.includes("-"))) {
    const pence = b.lines.filter((l) => l.creatorId === creatorId).reduce((a, l) => a + l.pence, 0);
    if (!pence) continue;
    const month = `${b.date.slice(0, 7)}-01`;
    const row = months.get(month) ?? { creatorId, month, grossPence: 0, charges: 0, refundsPence: 0, payoutDate: null };
    row.grossPence += pence;
    row.charges += 1;
    if (b.status === "refunded") row.refundsPence += pence;
    months.set(month, row);
  }
  return [...months.values()].sort((a, b) => b.month.localeCompare(a.month)).map((e) => {
    const net = Math.max(0, e.grossPence - e.refundsPence);
    const processing = Math.min(net, Math.round(e.grossPence * (1 + pricing.vatRate) * pricing.cardRate) + e.charges * pricing.cardFixedPence);
    const platform = Math.min(net - processing, Math.round(net * pricing.platformRate));
    return { ...e, split: { processing, platform, creator: net - processing - platform } };
  });
}

/** Short codes for access, used in menus and CSV files. */
export function accessCode(a: Access) {
  return a.type === "tiers" ? (a.tierIds.length === 1 ? `tier:${a.tierIds[0]}` : "several") : a.type;
}
export function accessFrom(code: string): Access {
  if (code.startsWith("tier:")) return { type: "tiers", tierIds: [code.slice(5)] };
  return code === "public" || code === "free" ? { type: code } : { type: "paid" };
}

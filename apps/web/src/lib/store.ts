"use client";

import { useSyncExternalStore } from "react";
import { addMonths, monthsIn, priceFor, withVat } from "./billing";
import { excerptOf } from "./doc";
import { intervalName, moneyExact, slugify } from "./format";
import { seed } from "./seed";
import type { Collection, Creator, Interval, Notice, PaymentMethod, Post, Report, State, Tier, User } from "./types";

/**
 * Stands in for the API. State starts from the sample data and is saved in this
 * browser only. Each function in `actions` matches one future API call, so the
 * pages won't need to change when a real server replaces this file.
 */

const KEY = "tuppence-demo";
let state: State = seed;
let loaded = false;
const listeners = new Set<() => void>();

function snapshot() {
  if (!loaded && typeof window !== "undefined") {
    loaded = true;
    try {
      const saved = JSON.parse(localStorage.getItem(KEY) ?? "null") as State | null;
      if (saved?.version === seed.version) state = refresh(saved);
    } catch {
      // Storage can be blocked or damaged. The sample data still works.
    }
  }
  return state;
}

/** Drops links to files that only lived in the last page view, and publishes anything now due. */
function refresh(s: State): State {
  const at = new Date().toISOString();
  return {
    ...s,
    posts: s.posts.map((p) => ({
      ...p,
      file: p.file?.src?.startsWith("blob:") ? { name: p.file.name, size: p.file.size } : p.file,
      status: p.status === "scheduled" && p.date <= at ? ("published" as const) : p.status,
    })),
  };
}

function subscribe(fn: () => void) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

function update(change: (draft: State) => void) {
  const draft = structuredClone(snapshot());
  change(draft);
  state = draft;
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    // Carry on in memory.
  }
  listeners.forEach((l) => l());
}

export const useStore = () => useSyncExternalStore(subscribe, snapshot, () => seed);
export const getState = () => snapshot();

const never = () => () => {};
/** False while the server-rendered page is being taken over by the browser. */
export const useReady = () => useSyncExternalStore(never, () => true, () => false);

export function useViewer() {
  const s = useStore();
  return s.users.find((u) => u.id === s.viewerId) ?? null;
}

const id = (prefix: string) => `${prefix}-${crypto.randomUUID().slice(0, 8)}`;
const now = () => new Date().toISOString();

function viewerOf(d: State) {
  const u = d.users.find((x) => x.id === d.viewerId);
  if (!u) throw new Error("Sign in first");
  return u;
}
function tell(d: State, userId: string, n: Pick<Notice, "type" | "text" | "href">) {
  d.notices.unshift({ ...n, id: id("n"), userId, at: now(), read: false });
}
function audit(d: State, action: string) {
  d.audit.unshift({ id: id("a"), at: now(), who: viewerOf(d).name, action });
}

export const actions = {
  // Accounts
  signInAs: (userId: string) => update((d) => void (d.viewerId = userId)),
  /** Demo sign-in. Matches a sample account by email and never looks at the password. */
  signIn(email: string) {
    const u = snapshot().users.find((x) => x.email.toLowerCase() === email.trim().toLowerCase());
    if (!u) return "No account uses that email. Check it, or create an account.";
    if (u.suspended) return "This account is suspended. Contact support to appeal.";
    update((d) => void (d.viewerId = u.id));
    return null;
  },
  signUp(name: string, email: string) {
    if (snapshot().users.some((u) => u.email.toLowerCase() === email.trim().toLowerCase())) return "An account already uses that email. Sign in instead.";
    update((d) => {
      const u: User = { ...structuredClone(seed.users[0]), id: id("u"), name: name.trim(), email: email.trim(), bio: "", passkeys: [] };
      d.users.push(u);
      d.viewerId = u.id;
    });
    return null;
  },
  signOut: () => update((d) => void (d.viewerId = null)),
  updateUser: (patch: Partial<User>) => update((d) => void Object.assign(viewerOf(d), patch)),
  deleteAccount: () =>
    update((d) => {
      const u = viewerOf(d);
      d.users = d.users.filter((x) => x.id !== u.id);
      d.comments = d.comments.filter((c) => c.userId !== u.id);
      d.memberships = d.memberships.filter((m) => m.userId !== u.id);
      d.follows = d.follows.filter((f) => f.userId !== u.id);
      d.threads = d.threads.filter((t) => !t.users.includes(u.id));
      if (u.creatorId) {
        d.creators = d.creators.filter((c) => c.id !== u.creatorId);
        d.posts = d.posts.filter((p) => p.creatorId !== u.creatorId);
        d.memberships = d.memberships.filter((m) => m.creatorId !== u.creatorId);
        d.follows = d.follows.filter((f) => f.creatorId !== u.creatorId);
      }
      d.viewerId = null;
    }),
  reset: () => update((d) => void Object.assign(d, structuredClone(seed), { viewerId: d.viewerId && seed.users.some((u) => u.id === d.viewerId) ? d.viewerId : null })),

  // Fans
  toggleFollow: (creatorId: string) =>
    update((d) => {
      const u = viewerOf(d);
      const i = d.follows.findIndex((f) => f.userId === u.id && f.creatorId === creatorId);
      if (i >= 0) d.follows.splice(i, 1);
      else d.follows.push({ userId: u.id, creatorId });
    }),
  join(input: { creatorId: string; tierId: string; interval: Interval; method: PaymentMethod }) {
    const billId = id("b");
    update((d) => {
      const u = viewerOf(d);
      const c = d.creators.find((x) => x.id === input.creatorId)!;
      const t = d.tiers.find((x) => x.id === input.tierId)!;
      const pence = priceFor(t.pricePence, input.interval, c.yearlyDiscount);
      const start = new Date();
      d.memberships = d.memberships.filter((m) => !(m.userId === u.id && m.creatorId === c.id));
      d.memberships.push({
        id: id("ms"), userId: u.id, creatorId: c.id, tierId: t.id, interval: input.interval, pricePence: pence,
        startedAt: start.toISOString(), paidUntil: addMonths(start, monthsIn[input.interval]).toISOString(), status: "active",
      });
      if (!d.follows.some((f) => f.userId === u.id && f.creatorId === c.id)) d.follows.push({ userId: u.id, creatorId: c.id });
      u.paymentMethod = input.method;
      d.bills.unshift({
        id: billId, userId: u.id, date: start.toISOString(), method: input.method, status: "paid",
        lines: [{ creatorId: c.id, label: `${t.name}, ${intervalName[input.interval].toLowerCase()}`, pence }],
      });
      tell(d, u.id, { type: "billing", text: `You joined ${c.name}. Paid ${moneyExact(withVat(pence))}`, href: `/memberships/bills/${billId}` });
      tell(d, c.userId, { type: "member", text: `${u.name} joined ${t.name}`, href: "/studio/members" });
    });
    return billId;
  },
  /** Changes take effect at the next bill, so nobody is charged part-way through. */
  changePlan: (membershipId: string, tierId: string, interval: Interval) =>
    update((d) => {
      const m = d.memberships.find((x) => x.id === membershipId)!;
      const c = d.creators.find((x) => x.id === m.creatorId)!;
      const same = m.tierId === tierId && m.interval === interval;
      m.next = same ? undefined : { tierId, interval, pricePence: priceFor(d.tiers.find((t) => t.id === tierId)!.pricePence, interval, c.yearlyDiscount) };
    }),
  setMembership: (membershipId: string, status: "active" | "paused" | "ending") =>
    update((d) => void (d.memberships.find((x) => x.id === membershipId)!.status = status)),
  toggleLike: (postId: string) =>
    update((d) => {
      const u = viewerOf(d);
      const i = d.likes.findIndex((l) => l.userId === u.id && l.postId === postId);
      if (i >= 0) d.likes.splice(i, 1);
      else d.likes.push({ userId: u.id, postId });
    }),
  comment: (postId: string, text: string, parentId?: string) =>
    update((d) => {
      const u = viewerOf(d);
      d.comments.push({ id: id("c"), postId, userId: u.id, text: text.trim(), at: now(), parentId });
      const p = d.posts.find((x) => x.id === postId)!;
      const owner = d.creators.find((c) => c.id === p.creatorId)!.userId;
      if (owner !== u.id) tell(d, owner, { type: "comment", text: `${u.name} commented on “${p.title}”`, href: `/p/${postId}` });
    }),
  deleteComment: (commentId: string) => update((d) => void (d.comments = d.comments.filter((c) => c.id !== commentId && c.parentId !== commentId))),
  openThread(otherId: string) {
    const me = snapshot().viewerId!;
    const found = snapshot().threads.find((t) => t.users.includes(me) && t.users.includes(otherId));
    if (found) return found.id;
    const threadId = id("th");
    update((d) => void d.threads.unshift({ id: threadId, users: [me, otherId], messages: [], readBy: {} }));
    return threadId;
  },
  send: (threadId: string, text: string) =>
    update((d) => {
      const u = viewerOf(d);
      const t = d.threads.find((x) => x.id === threadId)!;
      t.messages.push({ id: id("x"), from: u.id, text: text.trim(), at: now() });
      t.readBy[u.id] = t.messages.length;
      tell(d, t.users.find((x) => x !== u.id)!, { type: "message", text: `${u.name} sent you a message`, href: `/messages?t=${threadId}` });
    }),
  markRead: (threadId: string) =>
    update((d) => {
      const t = d.threads.find((x) => x.id === threadId);
      if (t && d.viewerId) t.readBy[d.viewerId] = t.messages.length;
    }),
  toggleBlock: (userId: string) =>
    update((d) => {
      const u = viewerOf(d);
      const i = d.blocks.findIndex((b) => b.by === u.id && b.userId === userId);
      if (i >= 0) d.blocks.splice(i, 1);
      else d.blocks.push({ by: u.id, userId });
    }),
  readNotices: () => update((d) => d.notices.forEach((x) => void (x.userId === d.viewerId && (x.read = true)))),
  report: (r: Pick<Report, "targetType" | "targetId" | "targetLabel" | "href" | "reason" | "detail">) =>
    update((d) => void d.reports.unshift({ ...r, id: id("r"), by: viewerOf(d).id, at: now(), status: "open" })),

  // Creators
  becomeCreator(name: string, category: string, tagline: string) {
    const taken = new Set(snapshot().creators.map((c) => c.slug));
    const base = slugify(name) || "creator";
    let slug = base;
    for (let i = 2; taken.has(slug); i++) slug = `${base}-${i}`;
    update((d) => {
      const u = viewerOf(d);
      const c: Creator = {
        id: slug, slug, userId: u.id, name: name.trim(), person: u.name, tagline: tagline.trim(), about: "", category, motif: "note", links: [],
        quarterly: true, yearly: true, yearlyDiscount: 10, messagesFrom: "members", discord: null, payoutsReady: false,
      };
      d.creators.push(c);
      u.creatorId = c.id;
      if (u.role === "fan") u.role = "creator";
    });
    return slug;
  },
  updateCreator: (creatorId: string, patch: Partial<Creator>) => update((d) => void Object.assign(d.creators.find((c) => c.id === creatorId)!, patch)),
  savePost(input: Omit<Post, "id" | "excerpt" | "baseLikes"> & { id?: string }) {
    const postId = input.id ?? id("p");
    update((d) => {
      const old = d.posts.find((p) => p.id === postId);
      const next: Post = { ...input, id: postId, excerpt: excerptOf(input.body), baseLikes: old?.baseLikes ?? 0 };
      if (old) Object.assign(old, next);
      else d.posts.unshift(next);
      if (next.status === "published" && old?.status !== "published") {
        const c = d.creators.find((x) => x.id === next.creatorId)!;
        d.follows.filter((f) => f.creatorId === c.id).forEach((f) => tell(d, f.userId, { type: "post", text: `${c.name} posted “${next.title}”`, href: `/p/${postId}` }));
      }
    });
    return postId;
  },
  /** Saves a bulk upload in one go and tells members once, not once per file. */
  publishMany: (creatorId: string, posts: Omit<Post, "id" | "excerpt" | "baseLikes">[]) =>
    update((d) => {
      d.posts.unshift(...posts.map((p) => ({ ...p, id: id("p"), excerpt: excerptOf(p.body), baseLikes: 0 })));
      const live = posts.filter((p) => p.status === "published").length;
      const c = d.creators.find((x) => x.id === creatorId)!;
      if (live) d.follows.filter((f) => f.creatorId === c.id).forEach((f) => tell(d, f.userId, { type: "post", text: `${c.name} added ${live} new ${live === 1 ? "post" : "posts"}`, href: `/c/${c.slug}` }));
    }),
  updatePosts: (ids: string[], patch: Partial<Post>) => update((d) => d.posts.forEach((p) => void (ids.includes(p.id) && Object.assign(p, patch)))),
  deletePosts: (ids: string[]) =>
    update((d) => {
      d.posts = d.posts.filter((p) => !ids.includes(p.id));
      d.comments = d.comments.filter((c) => !ids.includes(c.postId));
    }),
  saveCollection(input: Omit<Collection, "id"> & { id?: string }) {
    const cid = input.id ?? id("col");
    update((d) => {
      const old = d.collections.find((c) => c.id === cid);
      if (old) Object.assign(old, input);
      else d.collections.push({ ...input, id: cid });
    });
    return cid;
  },
  deleteCollection: (cid: string) =>
    update((d) => {
      d.collections = d.collections.filter((c) => c.id !== cid);
      d.posts.forEach((p) => void (p.collectionId === cid && (p.collectionId = null)));
    }),
  saveTier: (input: Omit<Tier, "id"> & { id?: string }) =>
    update((d) => {
      const old = d.tiers.find((t) => t.id === input.id);
      if (old) Object.assign(old, input);
      else d.tiers.push({ ...input, id: id("t") });
    }),
  moveTier: (tierId: string, by: -1 | 1) =>
    update((d) => {
      const t = d.tiers.find((x) => x.id === tierId)!;
      const mine = d.tiers.filter((x) => x.creatorId === t.creatorId && !x.archived);
      const other = mine[mine.indexOf(t) + by];
      if (!other) return;
      const a = d.tiers.indexOf(t);
      const b = d.tiers.indexOf(other);
      [d.tiers[a], d.tiers[b]] = [d.tiers[b], d.tiers[a]];
    }),
  importMembers: (creatorId: string, rows: { name: string; email: string }[]) =>
    update((d) => {
      const have = new Set(d.members.filter((m) => m.creatorId === creatorId).map((m) => m.email.toLowerCase()));
      for (const r of rows) {
        if (have.has(r.email.toLowerCase())) continue;
        have.add(r.email.toLowerCase());
        d.members.push({ id: id("mem"), creatorId, name: r.name, email: r.email, tierId: null, interval: null, joined: now(), totalPence: 0, status: "free" });
      }
    }),

  // Staff
  resolveReport: (reportId: string, outcome: "dismissed" | "removed") =>
    update((d) => {
      const r = d.reports.find((x) => x.id === reportId)!;
      r.status = outcome;
      if (outcome === "removed") {
        if (r.targetType === "comment") d.comments = d.comments.filter((c) => c.id !== r.targetId && c.parentId !== r.targetId);
        if (r.targetType === "post") d.posts.forEach((p) => void (p.id === r.targetId && (p.status = "draft")));
      }
      audit(d, `${outcome === "removed" ? "Took down" : "Dismissed a report about"} “${r.targetLabel}”`);
    }),
  toggleSuspend: (userId: string) =>
    update((d) => {
      const u = d.users.find((x) => x.id === userId)!;
      u.suspended = !u.suspended;
      audit(d, `${u.suspended ? "Suspended" : "Restored"} ${u.name}`);
    }),
  refund: (billId: string) =>
    update((d) => {
      const b = d.bills.find((x) => x.id === billId)!;
      b.status = "refunded";
      audit(d, `Refunded bill ${b.id}`);
      tell(d, b.userId, { type: "billing", text: "We refunded one of your bills", href: `/memberships/bills/${b.id}` });
    }),
  setRenewalsPaused: (paused: boolean) =>
    update((d) => {
      d.renewalsPaused = paused;
      audit(d, paused ? "Paused all renewals" : "Restarted renewals");
    }),
};

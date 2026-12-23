"use client";

import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo, useSyncExternalStore } from "react";
import type { Creator, Interval, Offer, PaymentMethod, PostInput, Report, Slice, State, Tier, User } from "@app/shared/types";
import { approve } from "./pay";
import { say } from "./toast";

/**
 * The browser's copy of what the server has sent. Pages ask for a slice with
 * `useSlice`, slices merge into one store, and `useStore` reads from it.
 */
type Status = "ok" | "missing" | "denied" | "error";
export type Provider = "google" | "apple";
interface Local extends State {
  /** False until we know whether anyone is signed in. */
  ready: boolean;
  dev: boolean;
  /** Which sign-in buttons the server is set up for. */
  providers: Provider[];
  /** Stripe's public key. Null while payments are pretend. */
  stripeKey: string | null;
  status: Record<string, Status>;
  message: Record<string, string>;
  lists: Record<string, { ids: string[]; next: string | null }>;
  /** Goes up when someone signs in or out, so every open page reloads. */
  epoch: number;
}
const blank: Local = {
  viewer: null, unread: { notices: 0, messages: 0 }, people: [], creators: [], tiers: [], offers: [], orders: [], collections: [], posts: [], comments: [], follows: [], memberships: [], bills: [], threads: [], blocks: [],
  notices: [], members: [], earnings: [], reports: [], audit: [], renewalsPaused: false, ready: false, dev: false, providers: [], stripeKey: null, status: {}, message: {}, lists: {}, epoch: 0,
};
let state = blank;
const listeners = new Set<() => void>();
const set = (next: Local) => { state = next; listeners.forEach((l) => l()); };
const subscribe = (fn: () => void) => { listeners.add(fn); return () => listeners.delete(fn); };

/** These merge by id. Everything else in a slice replaces what was there. */
const merged = ["people", "creators", "tiers", "offers", "orders", "collections", "posts", "comments", "bills", "threads"] as const;
function merge(s: Local, slice: Slice, key = ""): Local {
  const { list: _l, next: _n, gone, id: _i, ...data } = slice;
  let base = s;
  const post = slice.comments && (key.startsWith("post/") || key === "comment") ? slice.posts?.[0]?.id : undefined;
  if (post) base = { ...base, comments: base.comments.filter((c) => c.postId !== post) };
  if (key === "studio") {
    // Drops anything deleted elsewhere, but keeps what's still there, including text already loaded for editing.
    const mine = slice.creators?.[0]?.id;
    const keep = <T extends { id: string; creatorId: string }>(old: T[], now: T[] = []) => { const ids = new Set(now.map((x) => x.id)); return old.filter((x) => x.creatorId !== mine || ids.has(x.id)); };
    base = { ...base, posts: keep(base.posts, slice.posts), tiers: keep(base.tiers, slice.tiers), collections: keep(base.collections, slice.collections) };
  }
  const out: Local = { ...base, ...data };
  const dead = new Set(gone);
  for (const k of merged) {
    const map = new Map<string, { id: string }>(base[k].map((x) => [x.id, x]));
    for (const x of slice[k] ?? []) map.set(x.id, { ...map.get(x.id), ...x });
    dead.forEach((x) => map.delete(x));
    Object.assign(out, { [k]: [...map.values()] });
  }
  if (dead.size) out.lists = Object.fromEntries(Object.entries(out.lists).map(([k, l]) => [k, { ...l, ids: l.ids.filter((x) => !dead.has(x)) }]));
  return out;
}

export class Refused extends Error {
  /** `again` means signing in again will fix it. */
  constructor(readonly status: number, message: string, readonly again = false) { super(message); }
}
export async function call<T = Slice>(method: string, path: string, body?: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetch(`/api/${path}`, { method, headers: body === undefined ? {} : { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch {
    throw new Refused(0, "You seem to be offline. Check your connection and try again.");
  }
  const data = await r.json().catch(() => null);
  if (!r.ok || !data) throw new Refused(r.status, data?.error ?? "The site isn't responding. Try again in a minute.", !!data?.again);
  return data as T;
}

const withBefore = (key: string, before: string) => `${key}${key.includes("?") ? "&" : "?"}before=${encodeURIComponent(before)}`;
async function load(key: string, before?: string) {
  const epoch = state.epoch;
  try {
    const slice = await call<Slice>("GET", `s/${before ? withBefore(key, before) : key}`);
    if (epoch !== state.epoch) return;
    const old = before ? (state.lists[key]?.ids ?? []) : [];
    const next = merge(state, slice, key);
    set({ ...next, status: { ...next.status, [key]: "ok" }, lists: slice.list ? { ...next.lists, [key]: { ids: [...new Set([...old, ...slice.list])], next: slice.next ?? null } } : next.lists });
  } catch (err) {
    if (epoch !== state.epoch) return;
    const status = err instanceof Refused ? err.status : 0, text = err instanceof Error ? err.message : "";
    if (before || (state.status[key] === "ok" && status !== 404 && status !== 403)) return void (before && say(text)); // keep showing what we have
    set({ ...state, status: { ...state.status, [key]: status === 404 ? "missing" : status === 401 || status === 403 ? "denied" : "error" }, message: { ...state.message, [key]: text } });
  }
}
/** Tries a few times, so one lost or refused request doesn't make someone look signed out. */
async function patiently<T>(ask: () => Promise<T>): Promise<T> {
  for (const wait of [500, 2000, 6000, 15_000]) {
    try { return await ask(); } catch (err) { if (err instanceof Refused && err.status > 0 && err.status < 500 && err.status !== 429) throw err; }
    await new Promise((r) => setTimeout(r, wait));
  }
  return ask();
}
let booting: Promise<void> | null = null;
export function loadMe() {
  return (booting ??= patiently(() => call<Slice & { dev: boolean; providers: Provider[]; stripeKey: string | null }>("GET", "me")).then((m) => set({ ...merge(state, m), ready: true }), () => set({ ...state, ready: true })).finally(() => { booting = null; }));
}
/** Forgets everything after signing in or out, so one person never sees another's data. */
export async function changedAccount() {
  set({ ...blank, epoch: state.epoch + 1 });
  booting = null;
  await loadMe();
}

const Given = createContext<{ key: string; slice: Slice } | null>(null);
/** Passes public data made on the server to the page, for its first draw. */
export const Give = ({ of, slice, children }: { of: string; slice: Slice | null; children: ReactNode }) => <Given.Provider value={useMemo(() => (slice ? { key: of, slice } : null), [of, slice])}>{children}</Given.Provider>;

export function useStore(): Local {
  const s = useSyncExternalStore(subscribe, () => state, () => blank), given = useContext(Given);
  return useMemo(() => (given && !s.status[given.key] ? merge(s, given.slice, given.key) : s), [s, given]);
}
export const useViewer = () => useStore().viewer;
export const useReady = () => useStore().ready;
export const joined = (s: State, creatorId: string) => s.memberships.find((m) => m.creatorId === creatorId);

/** Loads one page's data, and keeps it fresh each time the page opens. */
export function useSlice(key: string | null) {
  const s = useStore(), given = useContext(Given), epoch = s.epoch;
  useEffect(() => { if (key) void load(key); }, [key, epoch]);
  const live = key ? s.status[key] : undefined, early = !live && given?.key === key ? given?.slice : undefined;
  const list = key ? (s.lists[key] ?? (early?.list ? { ids: early.list, next: early.next ?? null } : undefined)) : undefined;
  const next = list?.next;
  const more = useCallback(() => (key && next ? load(key, next) : Promise.resolve()), [key, next]);
  const retry = useCallback(() => (key ? load(key) : Promise.resolve()), [key]);
  return { status: live ?? (early ? ("ok" as const) : ("loading" as const)), fresh: !!live, message: key ? s.message[key] : undefined, ids: list?.ids ?? [], hasMore: !!next, more, retry };
}
export const refresh = (key: string) => load(key);

/** Listens for changes made elsewhere, such as a reply arriving. */
export function useLive() {
  const id = useViewer()?.id;
  useEffect(() => {
    if (!id) return;
    const source = new EventSource("/api/live");
    let first = true;
    const reload = (keys: string[]) => keys.filter((k) => state.status[k] === "ok").forEach((k) => void load(k));
    source.onopen = () => { if (!first) { void loadMe(); reload(Object.keys(state.status).filter((k) => k.startsWith("thread") || k.startsWith("order") || k === "notices")); } first = false; };
    source.onmessage = (e) => {
      const { what, id: thread } = JSON.parse(e.data) as { what: string; id: string };
      void loadMe();
      reload(what === "message" ? ["threads", `thread/${thread}`] : what === "order" ? ["orders", `order/${thread}`, "studio"] : ["notices"]);
    };
    return () => source.close();
  }, [id]);
}

/** Sends a change. Returns what came back, or null after showing what went wrong. */
async function act(name: string, input: unknown = {}, key = name): Promise<Slice | null> {
  try {
    return await tryAct(name, input, key);
  } catch (err) {
    say(err instanceof Error ? err.message : "That didn't work. Try again.");
    return null;
  }
}
async function tryAct(name: string, input: unknown = {}, key = name): Promise<Slice> {
  const epoch = state.epoch;
  try {
    const slice = await call<Slice>("POST", `a/${name}`, input);
    if (epoch === state.epoch) set(merge(state, slice, key));
    return slice;
  } catch (err) {
    if (err instanceof Refused && err.status === 401) void changedAccount();
    throw err;
  }
}
const thenMe = async (p: Promise<Slice | null>) => { const r = await p; if (r) await loadMe(); return r; };

const checkPayment = (id: string, stopped: boolean) => tryAct("checkPayment", { id, stopped });
const paidUp = async (r: Slice) => { await loadMe(); return r; };

type TierInput = Omit<Tier, "id" | "creatorId"> & { id?: string };
export const actions = {
  updateUser: (patch: Partial<Pick<User, "name" | "bio" | "billingDay" | "paymentMethod" | "notify">>) => thenMe(act("updateUser", patch)),
  deleteAccount: () => tryAct("deleteAccount"),
  follow: (creatorId: string, on: boolean) => thenMe(act("follow", { creatorId, on })),
  join: async (input: { creatorId: string; tierId: string; interval: Interval; method: PaymentMethod; key: string; token?: string }) => paidUp(await approve(state.stripeKey, await tryAct("join", input), checkPayment)),
  payBill: async (id: string) => { const r = await approve(state.stripeKey, await tryAct("payBill", { id }), checkPayment); await load("memberships"); return r; },
  addMethod: async (token: string) => { const r = await approve(state.stripeKey, await tryAct("addMethod", { token }), (id) => tryAct("checkMethod", { id })); await loadMe(); return r; },
  saveOffer: (o: Omit<Offer, "id" | "creatorId"> & { id?: string }) => act("saveOffer", o),
  requestOrder: (offerId: string, brief: string, files: string[]) => act("requestOrder", { offerId, brief, files }),
  quoteOrder: (i: { id: string; pricePence: number; days: number; changes: number; note: string }) => act("quoteOrder", i),
  declineOrder: (id: string, note: string) => act("declineOrder", { id, note }),
  payOrder: async (i: { id: string; pricePence: number; method: PaymentMethod; key: string; token?: string }) => { try { return await paidUp(await approve(state.stripeKey, await tryAct("payOrder", i), checkPayment)); } finally { await load(`order/${i.id}`); } },
  messageOrder: (id: string, text: string, files: string[]) => act("messageOrder", { id, text, files }),
  deliverOrder: (id: string, text: string, files: string[]) => act("deliverOrder", { id, text, files }),
  askChanges: (id: string, text: string, files: string[]) => act("askChanges", { id, text, files }),
  approveOrder: (id: string) => act("approveOrder", { id }),
  endOrder: (id: string, refundPence: number) => act("endOrder", { id, refundPence }),
  answerEnd: (id: string, accept: boolean, refundPence: number) => act("answerEnd", { id, accept, refundPence }),
  reportOrder: (id: string, text: string) => act("reportOrder", { id, text }),
  settleOrder: (id: string, refundPence: number, note: string) => act("settleOrder", { id, refundPence, note }),
  payoutPage: () => act("payoutPage"),
  checkPayouts: () => act("checkPayouts"),
  changePlan: (membershipId: string, tierId: string, interval: Interval) => act("changePlan", { membershipId, tierId, interval }),
  setMembership: (membershipId: string, status: "active" | "paused" | "ending" | "refund") => act("setMembership", { membershipId, status }),
  like: (postId: string, on: boolean) => act("like", { postId, on }),
  comment: (postId: string, text: string, parentId?: string) => act("comment", { postId, text, parentId }),
  deleteComment: (commentId: string) => act("deleteComment", { commentId }),
  openThread: (creatorId: string) => act("openThread", { creatorId }),
  send: (threadId: string, text: string) => act("send", { threadId, text }),
  markRead: (threadId: string) => thenMe(act("markRead", { threadId })),
  block: (threadId: string, on: boolean) => act("block", { threadId, on }),
  readNotices: () => thenMe(act("readNotices")),
  report: (r: Pick<Report, "targetType" | "targetId" | "reason" | "detail">) => act("report", r),
  becomeCreator: (name: string, category: string, tagline: string) => thenMe(act("becomeCreator", { name, category, tagline })),
  updateCreator: (patch: Partial<Omit<Creator, "id" | "slug" | "userId" | "person">>) => act("updateCreator", patch),
  savePost: (p: PostInput) => tryAct("savePost", p),
  publishMany: (posts: Omit<PostInput, "id">[]) => act("publishMany", { posts }, "studio"),
  updatePosts: (ids: string[], patch: Partial<Pick<PostInput, "access" | "collectionId">>) => act("updatePosts", { ids, ...patch }),
  deletePosts: (ids: string[]) => act("deletePosts", { ids }),
  saveCollection: (c: { id?: string; name: string; description: string }) => act("saveCollection", { id: c.id, name: c.name, description: c.description }),
  deleteCollection: (id: string) => act("deleteCollection", { id }, "studio"),
  saveTier: ({ id, name, pricePence, description, benefits, archived }: TierInput) => act("saveTier", { id, name, pricePence, description, benefits, archived }),
  moveTier: (id: string, by: -1 | 1) => act("moveTier", { id, by }),
  importMembers: (rows: { name: string; email: string }[]) => act("importMembers", { rows }),
  resolveReport: (id: string, outcome: "dismissed" | "removed") => act("resolveReport", { id, outcome }),
  suspend: (userId: string, on: boolean) => act("suspend", { userId, on }),
  refund: (billId: string) => act("refund", { billId }),
  setRenewalsPaused: (paused: boolean) => act("setRenewalsPaused", { paused }),
};

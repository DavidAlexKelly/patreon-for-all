import type { Membership, Post, State, Tier } from "./types";

/** Memberships that still give access, including ones that end later. */
export function hasPaidAccess(m: Membership, now: Date) {
  if (m.status === "paused") return new Date(m.paidUntil) > now;
  if (m.status === "ending") return new Date(m.paidUntil) > now;
  return true; // active, or past due and inside the grace period
}

export function membershipFor(state: State, creatorId: string, userId = state.viewerId) {
  if (!userId) return undefined;
  return state.memberships.find((m) => m.userId === userId && m.creatorId === creatorId);
}

/**
 * Decides whether the viewer can open a post. This copy only controls what the
 * page draws. The API must make the same check and never send locked content.
 */
export function canOpen(state: State, post: Post, now = new Date()) {
  const viewer = state.users.find((u) => u.id === state.viewerId);
  if (viewer?.creatorId === post.creatorId || viewer?.role === "admin") return true;
  if (post.status !== "published") return false;
  if (post.access.type === "public") return true;
  if (!viewer) return false;
  const m = membershipFor(state, post.creatorId);
  const paid = m && hasPaidAccess(m, now) ? m : undefined;
  if (post.access.type === "free") {
    return !!paid || state.follows.some((f) => f.userId === viewer.id && f.creatorId === post.creatorId);
  }
  if (!paid) return false;
  return post.access.type === "paid" || post.access.tierIds.includes(paid.tierId);
}

export function accessLabel(post: Pick<Post, "access">, tiers: Tier[]) {
  switch (post.access.type) {
    case "public":
      return "Public";
    case "free":
      return "Free members";
    case "paid":
      return "All paid members";
    case "tiers": {
      const ids = post.access.tierIds;
      const names = tiers.filter((t) => ids.includes(t.id)).map((t) => t.name);
      return names.length ? names.join(", ") : "Chosen tiers";
    }
  }
}

/** The cheapest tier that opens a post, for the "join to read" prompt. */
export function cheapestTierFor(post: Post, tiers: Tier[]) {
  const access = post.access;
  return tiers
    .filter((t) => t.creatorId === post.creatorId && !t.archived)
    .filter((t) => access.type !== "tiers" || access.tierIds.includes(t.id))
    .sort((a, b) => a.pricePence - b.pricePence)[0];
}

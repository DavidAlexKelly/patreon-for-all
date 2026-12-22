import type { Membership, Post, Tier } from "./types";

type Paid = Pick<Membership, "status" | "paidUntil" | "tierId">;

/** Whether a membership still gives access, including one that ends later. */
export function hasPaidAccess(m: Pick<Membership, "status" | "paidUntil">, now: Date) {
  if (m.status === "ended") return false;
  if (m.status === "paused" || m.status === "ending") return new Date(m.paidUntil) > now;
  return true; // active, or past due and inside the retry period
}

export interface Reader {
  /** Runs the page the post belongs to, or is staff. */
  privileged: boolean;
  /** Has joined for free. */
  follows: boolean;
  membership?: Paid;
}

/** The one rule for who can open a post. The server calls this for every post it sends. */
export function canOpen(post: Pick<Post, "status" | "access">, reader: Reader, now = new Date()) {
  if (reader.privileged) return true;
  if (post.status !== "published") return false;
  if (post.access.type === "public") return true;
  const paid = reader.membership && hasPaidAccess(reader.membership, now) ? reader.membership : undefined;
  if (post.access.type === "free") return !!paid || reader.follows;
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

import { describe, expect, it } from "vitest";
import { canOpen } from "./access";
import { seed } from "./seed";
import type { Access, Membership, Post } from "./types";

const base = seed.posts[0];
const post = (access: Access, over: Partial<Post> = {}): Post => ({ ...base, access, ...over });
const now = new Date("2026-12-22");
const as = (viewerId: string | null, memberships: Partial<Membership>[] = [], follows = false) => ({
  ...seed, viewerId, memberships: memberships.map((m) => ({ ...seed.memberships[0], userId: viewerId!, ...m })),
  follows: follows ? [{ userId: viewerId!, creatorId: base.creatorId }] : [],
});
const [t1, t2] = ["night-bus-t1", "night-bus-t2"];

describe("canOpen", () => {
  const all: Access[] = [{ type: "public" }, { type: "free" }, { type: "paid" }, { type: "tiers", tierIds: [t2] }];
  const opens = (s: ReturnType<typeof as>) => all.map((a) => canOpen(s, post(a), now));

  it("covers every mix of viewer and access", () => {
    expect(opens(as(null))).toEqual([true, false, false, false]);
    expect(opens(as("ben"))).toEqual([true, false, false, false]);
    expect(opens(as("ben", [], true))).toEqual([true, true, false, false]);
    expect(opens(as("ben", [{ tierId: t1 }]))).toEqual([true, true, true, false]);
    expect(opens(as("ben", [{ tierId: t2 }]))).toEqual([true, true, true, true]);
    expect(opens(as("noor"))).toEqual([true, true, true, true]);
    expect(opens(as("wren"))).toEqual([true, false, false, false]);
  });
  it("keeps access until the paid period ends, then stops", () => {
    for (const status of ["ending", "paused"] as const) {
      expect(canOpen(as("ben", [{ status, paidUntil: "2027-01-01" }]), post({ type: "paid" }), now)).toBe(true);
      expect(canOpen(as("ben", [{ status, paidUntil: "2026-12-01" }]), post({ type: "paid" }), now)).toBe(false);
    }
  });
  it("hides drafts and scheduled posts from everyone but the creator", () => {
    for (const status of ["draft", "scheduled"] as const) {
      expect(canOpen(as("ben", [{ tierId: t1 }]), post({ type: "public" }, { status }), now)).toBe(false);
      expect(canOpen(as("noor"), post({ type: "public" }, { status }), now)).toBe(true);
    }
  });
});

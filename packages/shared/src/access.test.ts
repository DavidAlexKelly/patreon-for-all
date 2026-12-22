import { describe, expect, it } from "vitest";
import { type Reader, canOpen } from "./access";
import type { Access, Post } from "./types";

const now = new Date("2026-12-22");
const post = (access: Access, status: Post["status"] = "published") => ({ access, status });
const reader = (over: Partial<Reader> = {}): Reader => ({ privileged: false, follows: false, ...over });
const paid = (tierId: string, status: "active" | "ending" | "paused" | "past_due" | "ended" = "active", paidUntil = "2027-01-01") => ({ membership: { tierId, status, paidUntil } });
const all: Access[] = [{ type: "public" }, { type: "free" }, { type: "paid" }, { type: "tiers", tierIds: ["t2"] }];
const opens = (r: Reader) => all.map((a) => canOpen(post(a), r, now));

describe("canOpen", () => {
  it("covers every mix of reader and access", () => {
    expect(opens(reader())).toEqual([true, false, false, false]);
    expect(opens(reader({ follows: true }))).toEqual([true, true, false, false]);
    expect(opens(reader(paid("t1")))).toEqual([true, true, true, false]);
    expect(opens(reader(paid("t2")))).toEqual([true, true, true, true]);
    expect(opens(reader(paid("t2", "past_due")))).toEqual([true, true, true, true]);
    expect(opens(reader(paid("t2", "ended")))).toEqual([true, false, false, false]);
    expect(opens(reader({ privileged: true }))).toEqual([true, true, true, true]);
  });
  it("keeps access until the paid period ends, then stops", () => {
    for (const status of ["ending", "paused"] as const) {
      expect(opens(reader(paid("t2", status)))).toEqual([true, true, true, true]);
      expect(opens(reader(paid("t2", status, "2026-12-01")))).toEqual([true, false, false, false]);
    }
  });
  it("hides drafts and scheduled posts from everyone but the creator and staff", () => {
    for (const status of ["draft", "scheduled"] as const) {
      expect(canOpen(post({ type: "public" }, status), reader(paid("t2")), now)).toBe(false);
      expect(canOpen(post({ type: "public" }, status), reader({ privileged: true }), now)).toBe(true);
    }
  });
});

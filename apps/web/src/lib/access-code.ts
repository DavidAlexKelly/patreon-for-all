import type { Access } from "@app/shared/types";

/** Short codes for access, used in menus and CSV files. */
export function accessCode(a: Access) {
  return a.type === "tiers" ? (a.tierIds.length === 1 ? `tier:${a.tierIds[0]}` : "several") : a.type;
}
export function accessFrom(code: string): Access {
  if (code.startsWith("tier:")) return { type: "tiers", tierIds: [code.slice(5)] };
  return code === "public" || code === "free" ? { type: code } : { type: "paid" };
}

import "server-only";
import { cache } from "react";
import type { Slice } from "@app/shared/types";

const base = process.env.API_URL ?? "http://127.0.0.1:4000";

/**
 * Loads public data while a page is being made on the server, so it arrives
 * complete and search engines can read it. It's always fetched as a signed-out
 * visitor. The browser then asks again for the signed-in version.
 */
export const publicSlice = cache(async (key: string): Promise<Slice | null> => {
  try {
    const r = await fetch(`${base}/api/s/${key}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    return r.ok ? ((await r.json()) as Slice) : null;
  } catch {
    return null; // The browser will try for itself and show what's wrong.
  }
});

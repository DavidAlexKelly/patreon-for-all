"use client";

import { loadStripe } from "@stripe/stripe-js/pure";
import type { Stripe } from "@stripe/stripe-js";
import type { Slice } from "@app/shared/types";

/** Stripe's code only loads on pages that take a payment, and always straight from Stripe. */
let loading: Promise<Stripe> | null = null;
export function getStripe(key: string): Promise<Stripe> {
  return (loading ??= loadStripe(key, { developerTools: { assistant: { enabled: false } } }).then((s) => { if (!s) throw new Error("no Stripe"); return s; }).catch((err) => { loading = null; throw err; }));
}

/**
 * Some banks want the person to approve a payment. This shows that step, then
 * asks our server what really happened. It never trusts the browser's answer.
 */
export async function approve(key: string | null, first: Slice, check: (id: string, stopped: boolean) => Promise<Slice>): Promise<Slice> {
  if (!first.secret || !first.id || !key) return first;
  const { error } = await (await getStripe(key)).handleNextAction({ clientSecret: first.secret });
  const now = await check(first.id, !!error);
  if (now.secret) throw new Error("Your bank didn't approve that. Try again, or use another card.");
  return now;
}

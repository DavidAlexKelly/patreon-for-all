"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import { magicLinkClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";
import type { Provider } from "./store";

export const auth = createAuthClient({ plugins: [magicLinkClient(), passkeyClient()] });
export const providerName: Record<Provider, string> = { google: "Google", apple: "Apple" };

/** Plain words for the sign-in errors people actually meet. */
const words: Record<string, string> = {
  INVALID_TOKEN: "That link has run out or been used. Ask for a new one.",
  SUSPENDED: "This account is suspended. Contact support to appeal.",
  SESSION_NOT_FRESH: "To protect your account, sign in again before doing this.",
  access_denied: "You cancelled, so nothing changed.",
  user_cancelled_authorize: "You cancelled, so nothing changed.",
  account_not_linked: "We couldn't match that to your account. Use an email link, then connect it in Settings.",
  unable_to_link_account: "We couldn't connect that account. Try again.",
  account_already_linked_to_different_user: "That account is already connected to someone else here.",
  email_not_verified: "That account's email hasn't been confirmed. Use an email link instead.",
  email_not_found: "That account didn't share an email address. Use an email link instead.",
};
const other = "That didn't work. Try again, or use an email link.";
export const problem = (e: { code?: string; message?: string } | null | undefined) => (e ? (e.code && words[e.code]) || e.message || other : null);
/** For codes that arrive in the page's address. Unknown ones are never shown, because anyone can write a link. */
export const failure = (code?: string) => (code ? words[code] ?? other : null);

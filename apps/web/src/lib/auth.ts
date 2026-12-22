"use client";

import { passkeyClient } from "@better-auth/passkey/client";
import { twoFactorClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

export const auth = createAuthClient({ plugins: [twoFactorClient(), passkeyClient()] });

/** Plain words for the sign-in errors people actually meet. */
const words: Record<string, string> = {
  INVALID_EMAIL_OR_PASSWORD: "That email and password don't match. Check both and try again.",
  EMAIL_NOT_VERIFIED: "Confirm your email first. We've just sent you a new link.",
  PASSWORD_TOO_SHORT: "Use at least 10 characters for your password.",
  USER_ALREADY_EXISTS: "An account already uses that email. Sign in instead.",
  USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL: "An account already uses that email. Sign in instead.",
  INVALID_PASSWORD: "That password isn't right.",
  INVALID_CODE: "That code isn't right. Codes change every 30 seconds, so try the latest one.",
  INVALID_BACKUP_CODE: "That backup code isn't right, or it's been used.",
  INVALID_TOKEN: "That link has run out or been used. Ask for a new one.",
};
export const problem = (e: { code?: string; message?: string } | null | undefined) => (e ? (e.code && words[e.code]) || e.message || "That didn't work. Try again." : null);

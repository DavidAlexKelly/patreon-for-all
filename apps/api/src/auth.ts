import { createPrivateKey, sign } from "node:crypto";
import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError, createAuthMiddleware, getSessionFromCtx } from "better-auth/api";
import { magicLink } from "better-auth/plugins";
import { site } from "@app/shared/config";
import { db, pool, sql } from "./db";
import { env, production, withApple, withGoogle } from "./env";
import { queueEmail } from "./mail";

/** Which buttons the website should show. */
export const providers = [...(withGoogle ? ["google" as const] : []), ...(withApple ? ["apple" as const] : [])];

/** Apple wants a signed note instead of a fixed secret. It lasts six months at most, so each start makes a new one. */
export function appleSecret(now = Date.now()) {
  const part = (v: object) => Buffer.from(JSON.stringify(v)).toString("base64url"), at = Math.floor(now / 1000);
  const text = `${part({ alg: "ES256", kid: env.APPLE_KEY_ID })}.${part({ iss: env.APPLE_TEAM_ID, iat: at, exp: at + 180 * 86_400, aud: "https://appleid.apple.com", sub: env.APPLE_CLIENT_ID })}`;
  const key = createPrivateKey(env.APPLE_PRIVATE_KEY!.replaceAll("\\n", "\n"));
  return `${text}.${sign("sha256", Buffer.from(text), { key, dsaEncoding: "ieee-p1363" }).toString("base64url")}`;
}

const LINK_MINUTES = 15, FRESH = 15 * 60;
const onSite = (path: unknown) => (typeof path === "string" && /^\/(?![/\\])/.test(path) ? path : "/feed");
/** We only need to know who someone is, so the keys Google and Apple hand over are thrown away. */
const noTokens = { accessToken: null, refreshToken: null, idToken: null, accessTokenExpiresAt: null, refreshTokenExpiresAt: null };

export const auth = betterAuth({
  appName: site.name,
  baseURL: env.WEB_URL,
  basePath: "/api/auth",
  secret: env.AUTH_SECRET,
  database: pool,
  trustedOrigins: [env.WEB_ORIGIN, ...(withApple ? ["https://appleid.apple.com"] : [])],
  telemetry: { enabled: false },
  onAPIError: { errorURL: `${env.WEB_URL}/signin` },
  socialProviders: {
    ...(withGoogle ? { google: { clientId: env.GOOGLE_CLIENT_ID!, clientSecret: env.GOOGLE_CLIENT_SECRET!, prompt: "select_account" as const } } : {}),
    ...(withApple ? { apple: { clientId: env.APPLE_CLIENT_ID!, clientSecret: appleSecret() } } : {}),
  },
  account: {
    // Matching emails join up by themselves only when both sides have proved the address.
    // From Settings, people can also connect an account whose email differs, such as Apple's hidden ones.
    accountLinking: { enabled: true, allowDifferentEmails: true, allowUnlinkingAll: true },
  },
  emailVerification: {
    sendVerificationEmail: async ({ user, url }) => { await queueEmail(db, user.email, "Confirm your email", `Confirm that this address is yours:\n\n${url}`); },
  },
  user: {
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await queueEmail(db, user.email, "Confirm your new email address", `Someone signed in to your account asked to change its email to ${newEmail}. If that was you, confirm it here:\n\n${url}\n\nIf it wasn't you, sign in and choose Settings, then sign out the devices you don't recognise.`);
      },
    },
  },
  session: {
    expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24, freshAge: FRESH,
    additionalFields: { method: { type: "string", required: false, input: false, defaultValue: "other" } },
  },
  rateLimit: { enabled: production, storage: "database", window: 60, max: 100 },
  // The library skips address checks under test. Tests should meet the same rules as the live site.
  advanced: { useSecureCookies: env.WEB_URL.startsWith("https:"), disableOriginCheck: false },
  hooks: {
    before: createAuthMiddleware(async (ctx) => {
      // Connecting a Google account is a lasting way in, so an unlocked computer isn't enough. The library already asks this for passkeys.
      if (ctx.path !== "/link-social") return;
      const s = await getSessionFromCtx(ctx);
      if (s && Date.now() - new Date(s.session.createdAt).getTime() > FRESH * 1000) throw new APIError("FORBIDDEN", { code: "SESSION_NOT_FRESH", message: "Sign in again first." });
    }),
  },
  databaseHooks: {
    user: {
      create: {
        before: async (user) => {
          if (!user.emailVerified) throw new APIError("FORBIDDEN", { code: "email_not_verified", message: "That account's email hasn't been confirmed." });
          return { data: { ...user, name: (user.name ?? "").trim().slice(0, 60) } };
        },
        after: async (user) => { await db.run(sql`insert into profiles (user_id) values (${user.id}) on conflict do nothing`); },
      },
    },
    account: {
      create: { before: async (account) => ({ data: { ...account, ...noTokens } }) },
      update: { before: async (account) => ({ data: { ...account, ...noTokens } }) },
    },
    session: {
      create: {
        before: async (session, ctx) => {
          const p = await db.one(sql`select suspended_at from profiles where user_id = ${session.userId}`);
          if (p?.suspended_at) throw new APIError("FORBIDDEN", { code: "SUSPENDED", message: "This account is suspended. Contact support to appeal." });
          return { data: { ...session, method: ctx?.path === "/passkey/verify-authentication" ? "passkey" : "other" } };
        },
      },
    },
  },
  plugins: [
    magicLink({
      expiresIn: LINK_MINUTES * 60,
      storeToken: "hashed",
      sendMagicLink: async ({ email, token, url }) => {
        // Stops someone filling a stranger's inbox. The page says the same thing either way.
        const recent = await db.one(sql`select count(*) as n from emails where lower(recipient) = ${email.toLowerCase()} and subject = 'Your sign-in link' and created_at > now() - interval '15 minutes'`);
        if (production && recent!.n >= 5) return;
        // The link opens a page with a button. Mail scanners open links, and that would use this one up.
        const next = onSite(new URL(url).searchParams.get("callbackURL"));
        await queueEmail(db, email, "Your sign-in link", `Open this link to sign in. It works once, for ${LINK_MINUTES} minutes.\n\n${env.WEB_URL}/signin/link?token=${encodeURIComponent(token)}&next=${encodeURIComponent(next)}\n\nIf you didn't ask for it, you can ignore this email. Nobody can sign in without the link.`);
      },
    }),
    passkey({ rpID: new URL(env.WEB_URL).hostname, rpName: site.name, origin: env.WEB_ORIGIN }),
  ],
});

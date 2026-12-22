import { passkey } from "@better-auth/passkey";
import { betterAuth } from "better-auth";
import { APIError } from "better-auth/api";
import { twoFactor } from "better-auth/plugins";
import { site } from "@app/shared/config";
import { db, pool, sql } from "./db";
import { env, production } from "./env";
import { queueEmail } from "./mail";

export const auth = betterAuth({
  appName: site.name,
  baseURL: env.WEB_URL,
  basePath: "/api/auth",
  secret: env.AUTH_SECRET,
  database: pool,
  trustedOrigins: [env.WEB_ORIGIN],
  telemetry: { enabled: false },
  emailAndPassword: {
    enabled: true,
    requireEmailVerification: true,
    minPasswordLength: 10,
    maxPasswordLength: 200,
    revokeSessionsOnPasswordReset: true,
    sendResetPassword: async ({ user, url }) => {
      await queueEmail(db, user.email, "Reset your password", `Choose a new password here. The link works for one hour.\n\n${url}\n\nIf you didn't ask for this, you can ignore it.`);
    },
  },
  emailVerification: {
    sendOnSignUp: true,
    sendOnSignIn: true,
    autoSignInAfterVerification: true,
    sendVerificationEmail: async ({ user, url }) => {
      await queueEmail(db, user.email, "Confirm your email", `Confirm that this address is yours:\n\n${url}`);
    },
  },
  user: {
    changeEmail: {
      enabled: true,
      sendChangeEmailConfirmation: async ({ user, newEmail, url }) => {
        await queueEmail(db, user.email, "Confirm your new email address", `Someone signed in to your account asked to change its email to ${newEmail}. If that was you, confirm it here:\n\n${url}\n\nIf it wasn't you, change your password now.`);
      },
    },
  },
  session: { expiresIn: 60 * 60 * 24 * 30, updateAge: 60 * 60 * 24 },
  rateLimit: { enabled: production, storage: "database", window: 60, max: 100 },
  advanced: { useSecureCookies: env.WEB_URL.startsWith("https:") },
  databaseHooks: {
    user: { create: { after: async (user) => { await db.run(sql`insert into profiles (user_id) values (${user.id}) on conflict do nothing`); } } },
    session: {
      create: {
        before: async (session) => {
          const p = await db.one(sql`select suspended_at from profiles where user_id = ${session.userId}`);
          if (p?.suspended_at) throw new APIError("FORBIDDEN", { message: "This account is suspended. Contact support to appeal." });
        },
      },
    },
  },
  plugins: [twoFactor({ issuer: site.name }), passkey({ rpID: new URL(env.WEB_URL).hostname, rpName: site.name, origin: env.WEB_ORIGIN })],
});

import { z } from "zod";

const bool = z.enum(["true", "false"]).transform((v) => v === "true");
const schema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  DATABASE_URL: z.string().default("postgres://app:app@localhost:5432/app"),
  WEB_URL: z.url().default("http://localhost:3000"),
  PORT: z.coerce.number().default(4000),
  HOST: z.string().default("127.0.0.1"),
  AUTH_SECRET: z.string().min(32).optional(),
  STORAGE: z.enum(["local", "s3"]).default("local"),
  STORAGE_DIR: z.string().default(".storage"),
  S3_ENDPOINT: z.string().optional(),
  S3_REGION: z.string().default("auto"),
  S3_BUCKET: z.string().optional(),
  S3_ACCESS_KEY_ID: z.string().optional(),
  S3_SECRET_ACCESS_KEY: z.string().optional(),
  SMTP_URL: z.string().optional(),
  MAIL_FROM: z.string().default("hello@localhost"),
  ALLOW_TEST_PAYMENTS: bool.default(false),
  /** Lets a live Stripe key take real money. */
  ALLOW_REAL_MONEY: bool.default(false),
  STRIPE_SECRET_KEY: z.string().regex(/^(sk|rk)_(test|live)_/, "STRIPE_SECRET_KEY should start with sk_test_.").optional(),
  STRIPE_PUBLISHABLE_KEY: z.string().regex(/^pk_(test|live)_/, "STRIPE_PUBLISHABLE_KEY should start with pk_test_.").optional(),
  /** One secret for each place Stripe sends events, separated by commas. */
  STRIPE_WEBHOOK_SECRET: z.string().optional(),
  /** A stand-in for Stripe, for our own tests. */
  STRIPE_API_URL: z.url().optional(),
  REQUIRE_STAFF_PASSKEY: bool.optional(),
  GOOGLE_CLIENT_ID: z.string().optional(),
  GOOGLE_CLIENT_SECRET: z.string().optional(),
  APPLE_CLIENT_ID: z.string().optional(),
  APPLE_TEAM_ID: z.string().optional(),
  APPLE_KEY_ID: z.string().optional(),
  /** The contents of the .p8 file. Line breaks can be written as \\n. */
  APPLE_PRIVATE_KEY: z.string().optional(),
});

// A blank line in .env means "not set".
const e = schema.parse(Object.fromEntries(Object.entries(process.env).filter(([, v]) => v !== "")));
/** Catches a half-finished set-up when the server starts, not when someone presses the button. */
function whole(name: string, parts: (string | undefined)[]) {
  const n = parts.filter(Boolean).length;
  if (n && n < parts.length) throw new Error(`${name} is only partly set up. See .env.example.`);
  return n > 0;
}
export const withGoogle = whole("Google sign-in", [e.GOOGLE_CLIENT_ID, e.GOOGLE_CLIENT_SECRET]);
export const withApple = whole("Apple sign-in", [e.APPLE_CLIENT_ID, e.APPLE_TEAM_ID, e.APPLE_KEY_ID, e.APPLE_PRIVATE_KEY]);
export const withStripe = whole("Stripe", [e.STRIPE_SECRET_KEY, e.STRIPE_PUBLISHABLE_KEY]);
export const production = e.NODE_ENV === "production";
const realMoney = !!e.STRIPE_SECRET_KEY?.includes("_live_");
if (withStripe && realMoney !== e.STRIPE_PUBLISHABLE_KEY!.includes("_live_")) throw new Error("One Stripe key is live and the other is a test key. Use a matching pair.");
if (realMoney && !(production && e.ALLOW_REAL_MONEY)) throw new Error("That's a live Stripe key, which takes real money. Use test keys, or set ALLOW_REAL_MONEY=true in production.");

if (production) {
  const missing: string[] = [];
  if (!e.AUTH_SECRET) missing.push("AUTH_SECRET");
  if (!e.SMTP_URL) missing.push("SMTP_URL");
  if (missing.length) throw new Error(`Set ${missing.join(" and ")} before running in production.`);
  if (withStripe && !e.STRIPE_WEBHOOK_SECRET) throw new Error("Set STRIPE_WEBHOOK_SECRET, so Stripe can tell us about disputes and late payments.");
  if (!realMoney && !e.ALLOW_TEST_PAYMENTS) throw new Error("Payments are in test mode. Set ALLOW_TEST_PAYMENTS=true to run without taking real money.");
  if (e.STRIPE_API_URL) throw new Error("STRIPE_API_URL is only for tests.");
}
if (e.STORAGE === "s3" && !(e.S3_BUCKET && e.S3_ACCESS_KEY_ID && e.S3_SECRET_ACCESS_KEY)) throw new Error("S3 storage needs S3_BUCKET, S3_ACCESS_KEY_ID and S3_SECRET_ACCESS_KEY.");

export const env = {
  ...e,
  WEB_ORIGIN: new URL(e.WEB_URL).origin,
  AUTH_SECRET: e.AUTH_SECRET ?? "development-only-secret-do-not-use-in-production",
  REQUIRE_STAFF_PASSKEY: e.REQUIRE_STAFF_PASSKEY ?? production,
};

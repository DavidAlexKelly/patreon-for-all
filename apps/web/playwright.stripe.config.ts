import { defineConfig } from "@playwright/test";
import base from "./playwright.config";

const web = 3100, api = 4100, fake = 4242;
const env = {
  DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgres://app:app@localhost:5432/app_e2e", WEB_URL: `http://localhost:${web}`, API_URL: `http://127.0.0.1:${api}`, STORAGE_DIR: ".storage-e2e",
  // Made up. The keys point at a stand-in for Stripe that runs on this machine.
  STRIPE_SECRET_KEY: "sk_test_fake", STRIPE_PUBLISHABLE_KEY: "pk_test_fake", STRIPE_WEBHOOK_SECRET: "whsec_test", STRIPE_API_URL: `http://127.0.0.1:${fake}`,
};
/** The same site with Stripe switched on. */
export default defineConfig({
  ...base,
  testMatch: "stripe.spec.ts",
  webServer: [
    { command: `npx tsx test/fake-stripe.ts ${fake}`, cwd: "../api", port: fake, reuseExistingServer: false },
    { command: "npm run cli -- fresh && node dist/main.js", cwd: "../api", port: api, env: { ...env, PORT: String(api) }, reuseExistingServer: false, stdout: "pipe" },
    { command: `node ../../node_modules/next/dist/bin/next start -p ${web}`, port: web, env, reuseExistingServer: false },
  ],
});

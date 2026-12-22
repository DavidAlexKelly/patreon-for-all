import { defineConfig, devices } from "@playwright/test";

const web = 3100, api = 4100;
const env = {
  DATABASE_URL: process.env.E2E_DATABASE_URL ?? "postgres://app:app@localhost:5432/app_e2e",
  WEB_URL: `http://localhost:${web}`, API_URL: `http://127.0.0.1:${api}`, STORAGE_DIR: ".storage-e2e",
  // Made up. The Google test answers in Google's place.
  GOOGLE_CLIENT_ID: "test-google-id", GOOGLE_CLIENT_SECRET: "test-google-secret",
};
/** Starts a real server on its own freshly made database. Build both apps first. */
export default defineConfig({
  testDir: "e2e",
  testMatch: "site.spec.ts",
  workers: 1,
  reporter: "list",
  timeout: 60_000,
  use: { baseURL: env.WEB_URL, channel: "chrome", trace: "retain-on-failure" },
  projects: [
    { name: "desktop", use: { viewport: { width: 1280, height: 900 } } },
    { name: "phone", use: { ...devices["Pixel 7"], channel: "chrome" } },
  ],
  webServer: [
    { command: "npm run cli -- fresh && node dist/main.js", cwd: "../api", port: api, env: { ...env, PORT: String(api) }, reuseExistingServer: false, stdout: "pipe" },
    { command: `node ../../node_modules/next/dist/bin/next start -p ${web}`, port: web, env, reuseExistingServer: false },
  ],
});

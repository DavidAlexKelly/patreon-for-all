import { defineConfig } from "vitest/config";

process.env.NODE_ENV = "test";
process.env.DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://app:app@localhost:5432/app_test";
process.env.STORAGE_DIR ??= ".storage-test";
export default defineConfig({ test: { globalSetup: "test/setup.ts", fileParallelism: false, testTimeout: 60_000, env: { NODE_ENV: "test", GOOGLE_CLIENT_ID: "test-google-id", GOOGLE_CLIENT_SECRET: "test-google-secret", DATABASE_URL: process.env.DATABASE_URL, STORAGE_DIR: process.env.STORAGE_DIR } } });

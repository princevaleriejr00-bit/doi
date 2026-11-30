import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests/e2e",
  timeout: 60_000,
  expect: {
    timeout: 12_000,
  },
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: "list",
  globalSetup: "./tests/e2e/global-setup.ts",
  globalTeardown: "./tests/e2e/global-teardown.ts",
  use: {
    baseURL: "http://127.0.0.1:3100",
    trace: "retain-on-failure",
  },
  webServer: {
    command: "npx next start -p 3100 -H 127.0.0.1",
    url: "http://127.0.0.1:3100/login",
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      TURSO_DATABASE_URL: "file:./.tmp-e2e.db",
      TURSO_AUTH_TOKEN: "",
      SESSION_SECRET: "e2e-playwright-test-secret-key-32-chars!!",
      GEMINI_API_KEY_1: "",
      GEMINI_API_KEY_2: "",
      GEMINI_API_KEY_3: "",
      OPENROUTER_API_KEY_1: "",
      OPENROUTER_API_KEY_2: "",
      OPENROUTER_API_KEY_3: "",
      AI_TIMEOUT_MS: "2000",
    },
  },
});

import { defineConfig } from "@playwright/test";

/**
 * One happy path through the real web app and API: run `pnpm test:e2e` at the repo root.
 * Uses the installed Chrome and its own ports. Every external service is switched off, so it never
 * uses the keys in .env. It rebuilds .next against the test API, so rebuild before `next start`.
 */
const API_PORT = 4100;
const WEB_PORT = 3100;
const web = `http://localhost:${WEB_PORT}`;
const api = `http://localhost:${API_PORT}`;

export default defineConfig({
  testDir: "e2e",
  timeout: 60_000,
  use: { baseURL: web, channel: "chrome", trace: "retain-on-failure" },
  webServer: [
    {
      command: "node ../api/dist/main.js",
      url: `${api}/api/health`,
      env: {
        PORT: String(API_PORT),
        ALLOWED_ORIGIN: web,
        APPROVER_KEYS: "e2e:e2e-approver-key-0123456789",
        MEMORY_BACKEND: "memory",
        SEED_ON_BOOT: "true",
        BAND_MODE: "off",
        LLM_API_KEY: "",
        FIREBASE_PROJECT_ID: "",
      },
    },
    {
      command: `pnpm run build && pnpm exec next start -p ${WEB_PORT}`,
      url: web,
      timeout: 180_000,
      env: { NEXT_PUBLIC_API_URL: api },
    },
  ],
});

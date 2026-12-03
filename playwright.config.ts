import { defineConfig } from "@playwright/test";
import { e2eDatabaseUrl } from "./e2e/env";

/**
 * End-to-end tests (Playwright, free). They run a second Next.js dev server on port 3200 against a
 * dedicated SYNTHETIC database (zps_oms_e2e, recreated and seeded by global setup), so the dev data is untouched.
 * The installed Microsoft Edge is used (channel "msedge"), so no browser download is needed.
 */
export default defineConfig({
  testDir: "e2e",
  testMatch: /.*\.spec\.ts/,
  globalSetup: "./e2e/global-setup.ts",
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [["list"], ["html", { open: "never", outputFolder: "docs/evidence/playwright-report" }]],
  use: {
    baseURL: "http://localhost:3200",
    channel: process.env.PW_CHANNEL ?? "msedge",
    viewport: { width: 1366, height: 900 },
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    // E2E_PROD=1 runs the full regression against a PRODUCTION build (build first: NEXT_DIST_DIR=.next-prod npm run build),
    // which removes development-mode compilation delays from the timings; the default is the development server.
    command: process.env.E2E_PROD === "1" ? "npx next start -p 3200" : "npx next dev -p 3200",
    // A page that does not query the database: global setup creates zps_oms_e2e after the server is up.
    url: "http://localhost:3200/about",
    timeout: 240_000,
    reuseExistingServer: false,
    // Server output goes to the run log, so a stalled request can be traced to its server-side cause.
    stdout: "pipe",
    stderr: "pipe",
    env: { DATABASE_URL: e2eDatabaseUrl(), NEXT_DIST_DIR: process.env.E2E_PROD === "1" ? ".next-prod" : ".next-e2e", ZPS_AUTOMATION: "off",
      // Configured public origin for canonical URLs, robots.txt and the sitemap (DEC-116, e2e/seo.spec.ts).
      ZPS_PUBLIC_BASE_URL: "http://localhost:3200" },
  },
});

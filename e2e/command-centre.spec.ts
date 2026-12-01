/**
 * Superadmin Command Centre in a real browser (v0.25): the Superadmin sees the Command Centre with live panels; another
 * role keeps its own dashboard; an alert is acknowledged without being resolved; the account's own layout is saved and
 * applied; the audit chain is verified on request. axe-core WCAG 2.2 AA on the three pages. Synthetic data only.
 */
import fs from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import mysql from "mysql2/promise";
import { DEV_PASSWORD, e2eDatabaseUrl, serviceNumberOf } from "./env";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axe = async (page: Page) => (await new AxeBuilder({ page }).withTags(TAGS).exclude("nextjs-portal").analyze()).violations.map((v) => `${v.id}: ${v.nodes[0]?.target}`);

async function signIn(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByPlaceholder("Service number").fill(await serviceNumberOf(username));
  await page.getByPlaceholder("Password").fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Sign In to ZPS-OMS" }).click();
  await page.waitForURL(/\/app(\/|$|\?)/);
  await page.waitForLoadState("networkidle");
}

test.describe.configure({ mode: "serial" });

test.beforeAll(async () => {
  // Start from a known layout for the synthetic Superadmin.
  const db = await mysql.createConnection({ uri: e2eDatabaseUrl() });
  await db.query("DELETE FROM dashboard_preferences WHERE user_id = 'u_plat'");
  await db.end();
});

test("the Superadmin sees the Command Centre with live panels", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, "demo.platform.admin");
  await expect(page.getByRole("heading", { name: /Superadmin Command Centre/ })).toBeVisible();
  for (const panel of ["Alerts and incidents", "System health", "Security operations", "Account provisioning and access", "Email, SMS and OTP", "Automation and background jobs", "Audit and compliance", "Infrastructure and resources", "Key activity trends", "ZPS-OMS system modules", "Workspace details and release status"]) {
    await expect(page.getByRole("heading", { name: new RegExp(`^${panel}`) })).toBeVisible();
  }
  // Honest values: availability is not invented.
  await expect(page.getByText("No monitoring source")).toBeVisible();
  await expect(page.getByText("Separation of duties", { exact: true })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  fs.mkdirSync("docs/evidence/command-centre", { recursive: true });
  await page.screenshot({ path: "docs/evidence/command-centre/command-centre-desktop.png", fullPage: true });
  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(1);
  await page.screenshot({ path: "docs/evidence/command-centre/command-centre-phone.png", fullPage: true });
});

test("another role keeps its own dashboard and cannot open the Command Centre pages", async ({ page }) => {
  test.setTimeout(180_000);
  await signIn(page, "demo.dig.exec");
  await expect(page.getByRole("heading", { name: /Command Centre/ })).toHaveCount(0);
  for (const path of ["/app/platform/alerts", "/app/platform/studio"]) {
    await page.goto(path);
    await expect(page.getByText(/not authorised|do not have access|access denied/i).first()).toBeVisible();
  }
});

test("an alert is acknowledged without resolving it, and the audit chain is verified on request", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, "demo.platform.admin");
  await page.goto("/app/platform/alerts");
  await page.getByRole("button", { name: "Check conditions now" }).click();
  await expect(page.getByText(/Alerts refreshed/)).toBeVisible();
  const first = page.locator("table a[href*='/app/platform/alerts?id=']").first();
  await expect(first).toBeVisible();
  await first.click();
  // The newest refresh opened every alert as NEW: acknowledge the first one from its detail panel.
  await expect(page.getByRole("heading", { name: "Lifecycle" })).toBeVisible();
  await page.getByRole("button", { name: "Acknowledge" }).click();
  // The acknowledge form is replaced by the next lifecycle steps once the page refreshes.
  await expect(page.getByRole("button", { name: "Start investigating" })).toBeVisible();
  // The detail now shows the new status, and the condition is still reported as holding.
  await expect(page.getByText("acknowledged", { exact: true }).first()).toBeVisible();
  await expect(page.getByText("Still holds")).toBeVisible();
  expect(await axe(page)).toEqual([]);

  await page.goto("/app");
  await page.getByRole("button", { name: "Verify audit chain" }).click();
  await expect(page.getByText(/Audit chain verified: [\d,]+ events, no break/)).toBeVisible();
});

test("the Superadmin's own layout is saved and applied, then reset", async ({ page }) => {
  test.setTimeout(240_000);
  await signIn(page, "demo.platform.admin");
  await page.goto("/app/platform/studio#layout");
  await expect(page.getByRole("heading", { name: "Developer & Design Studio" })).toBeVisible();
  expect(await axe(page)).toEqual([]);
  await page.locator("input[name='hidden'][value='infrastructure']").check();
  await page.getByRole("button", { name: "Save my layout" }).click();
  await expect(page.getByText(/applies to your account only/)).toBeVisible();
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: /^Infrastructure and resources/ })).toHaveCount(0);
  await expect(page.getByRole("heading", { name: /^System health/ })).toBeVisible();
  await page.goto("/app/platform/studio#layout");
  await page.getByRole("button", { name: "Reset to the default layout" }).click();
  await expect(page.getByText(/reset to the default/)).toBeVisible();
  await page.goto("/app");
  await expect(page.getByRole("heading", { name: /^Infrastructure and resources/ })).toBeVisible();
});

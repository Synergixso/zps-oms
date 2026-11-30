/**
 * Daily Incident Report in a real browser (DEC-108): a Constable submits the day's report; the Sergeant's office
 * acknowledges it, sees it in its coverage and forwards it; the Inspector's office receives it. axe-core WCAG 2.2 AA on
 * every DIR page visited; writes docs/evidence/accessibility-dir.md. Synthetic data only.
 */
import fs from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { DEV_PASSWORD, serviceNumberOf } from "./env";

async function login(page: Page, username: string) {
  await page.context().clearCookies();
  await page.goto("/login");
  await page.waitForLoadState("networkidle");
  await page.getByPlaceholder("Service number").fill(await serviceNumberOf(username));
  await page.getByPlaceholder("Password").fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Sign In to ZPS-OMS" }).click();
  await page.waitForURL(/\/app(\/|$)/);
}
const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const rows: string[] = [];
const violations: Array<{ path: string; id: string }> = [];
async function scan(page: Page, who: string) {
  await page.waitForLoadState("networkidle");
  const path = page.url().replace(/^https?:\/\/[^/]+/, "").split("?")[0];
  const r = await new AxeBuilder({ page }).withTags(TAGS).exclude("nextjs-portal").analyze();
  for (const v of r.violations) violations.push({ path, id: v.id });
  rows.push(`| \`${path.replace(/dyr_[0-9a-f]+/, "dyr_[id]")}\` | ${who} | ${r.violations.length} | ${r.violations.map((v) => `\`${v.id}\``).join(", ") || "—"} |`);
}

test.describe.configure({ mode: "serial" });
let reportPath = "";

test("Constable submits a Daily Incident Report to the Sergeant's office", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, "demo.mu.constable");
  await page.goto("/app/dir");
  await expect(page.getByRole("heading", { name: "Daily Incident Reports" })).toBeVisible();
  await expect(page.getByText("Sergeant, 1 Section", { exact: false }).first()).toBeVisible();
  await scan(page, "Constable");
  await page.getByLabel("Outcome").selectOption("INCIDENTS");
  await page.getByLabel("Classification").selectOption("UNCLASSIFIED");
  await page.getByLabel("Daily incident summary").fill("Demo administrative summary of the day (synthetic).");
  await page.getByRole("button", { name: "Submit report" }).click();
  await page.waitForURL(/\/app\/dir\/dyr_/);
  reportPath = new URL(page.url()).pathname;
  await expect(page.getByText("Submitted").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Sergeant, 1 Section" }).first()).toBeVisible();
  // DEC-111: the send is tracked per channel; the DIR inbox delivery is recorded at once.
  await expect(page.getByRole("heading", { name: "Delivery by channel" })).toBeVisible();
  await expect(page.getByText("In the recipient's DIR inbox").first()).toBeVisible();
  await scan(page, "Constable");
});

test("Sergeant acknowledges, sees coverage, and forwards to the Inspector's office", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, "demo.mu.sergeant");
  await page.goto("/app/dir/inbox");
  await expect(page.getByRole("link", { name: /^DIR-/ }).first()).toBeVisible();
  await scan(page, "Sergeant");
  await page.goto(reportPath);
  await page.waitForLoadState("networkidle");
  await page.getByRole("button", { name: "Acknowledge receipt" }).click();
  await expect(page.getByText("Receipt acknowledged.")).toBeVisible();
  await page.reload();
  await page.waitForLoadState("networkidle");
  await scan(page, "Sergeant");
  await page.getByLabel("Note, correction requested, reason or decision").fill("Noted; forwarded to the Inspector.");
  await page.getByRole("button", { name: "Forward upward" }).click();
  // Once the office has acted, its action card (and the confirmation inside it) is replaced by the recorded state.
  await expect(page.getByText("Forwarded upward").first()).toBeVisible();
  await expect(page.getByRole("cell", { name: "Inspector, 1 Section" }).first()).toBeVisible();
  await page.goto("/app/dir/coverage");
  await expect(page.getByRole("heading", { name: "Daily reporting coverage" })).toBeVisible();
  await expect(page.getByText("Reported").first()).toBeVisible();
  await scan(page, "Sergeant");
});

test("Inspector's office receives the forwarded report; settings refused to an operational officer", async ({ page }) => {
  test.setTimeout(240_000);
  await login(page, "demo.mu.sec.commander");
  await page.goto(reportPath);
  await expect(page.getByRole("button", { name: "Acknowledge receipt" })).toBeVisible();
  await page.goto("/app/dir/settings");
  await expect(page.getByText(/not authorised|access/i).first()).toBeVisible();
  fs.mkdirSync("docs/evidence", { recursive: true });
  fs.writeFileSync("docs/evidence/accessibility-dir.md", ["# Accessibility scan — Daily Incident Report pages (axe-core, WCAG 2.0/2.1/2.2 A and AA)", "",
    `Generated ${new Date().toISOString()}. Synthetic data only.`, "", "| Page | Signed in as | Violations | Rules |", "|---|---|--:|---|", ...rows, ""].join("\n"));
  expect(violations, JSON.stringify(violations)).toEqual([]);
});

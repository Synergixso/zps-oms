/**
 * Officer self-registration in a real browser (DEC-112): the sign-in page links to registration; the form shows the
 * work-location selectors only as needed and narrows them to the real organisation tree; a synthetic Police Station
 * registration is submitted and its status page shows the reference. axe-core WCAG 2.2 AA on both pages.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axe = async (page: import("@playwright/test").Page) => (await new AxeBuilder({ page }).withTags(TAGS).exclude("nextjs-portal").analyze()).violations.map((v) => v.id);

test("an officer registers from the sign-in page and sees the registration status", async ({ page }) => {
  test.setTimeout(240_000);
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByRole("link", { name: "Create an account (Officer Registration)" }).click();
  await page.waitForURL(/\/register$/);
  await page.waitForLoadState("networkidle");
  expect(await axe(page)).toEqual([]);

  // The ten fields in the prescribed order.
  const labels = await page.locator("form label[for^='f-']").allInnerTexts();
  const order = ["Service Number", "Rank", "Full Names", "Position", "Formation", "Cellphone Number", "Employee Number", "Password", "Confirm Password"].map((l) => labels.findIndex((x) => x.startsWith(l)));
  expect(order.every((v, i) => v >= 0 && (i === 0 || v > order[i - 1]))).toBe(true);

  const n = String(Date.now()).slice(-6);
  await page.getByLabel("Service Number").fill(`SYN-${n}`);
  await page.locator("#f-rankCode").selectOption("PC");
  await page.getByLabel("Full Names").fill("Demo Mwila Phiri");
  await page.getByLabel("Position").fill("General Duties Constable");
  // Service Headquarters needs no Division; a Police Station needs Division → District → Station, each narrowed.
  await page.getByRole("radio", { name: "Service Headquarters" }).check();
  await expect(page.locator("#f-divisionId")).toHaveCount(0);
  await page.getByRole("radio", { name: "Police Station" }).check();
  await page.locator("#f-divisionId").selectOption("org_cb");
  await expect(page.locator("#f-districtId option")).toHaveText(["Select the District Command", "Kitwe District Command (synthetic)", "Mufulira District Command (synthetic)"]);
  await page.locator("#f-districtId").selectOption("org_cb_kitwe");
  await page.locator("#f-stationId").selectOption("org_cb_kitwe_central");
  await page.getByLabel("Cellphone Number").fill("0971234567");
  await page.getByLabel("Employee Number").fill(`SYN-EMP-${n}`);
  await page.locator("#f-password").fill("Synthetic#Reg2026");
  await page.locator("#f-confirmPassword").fill("Synthetic#Reg2026");
  await expect(page.getByText("Passwords match.")).toBeVisible();
  await page.locator("input[name=acceptTerms]").check();
  await page.getByRole("button", { name: "Submit registration" }).click();
  await page.waitForURL(/\/register\/status$/, { timeout: 120_000 });
  await expect(page.getByText(/^REG-\d{4}-\d{6}$/)).toBeVisible();
  await expect(page.getByText("Awaiting review by an authorised officer")).toBeVisible();
  expect(await axe(page)).toEqual([]);
});

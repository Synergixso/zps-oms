/**
 * Officer registration in a real browser (DEC-113): the sign-in page links to "Create ZPS-OMS Account"; the twelve
 * fields appear in the prescribed order; Station lists only the chosen Division's units; Role lists only roles for the
 * chosen Station; a synthetic registration is submitted and its status page shows the reference. axe-core WCAG 2.2 AA
 * on the registration, status, Terms of Use and Data Policy pages.
 */
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";

const TAGS = ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"];
const axe = async (page: Page) => (await new AxeBuilder({ page }).withTags(TAGS).exclude("nextjs-portal").analyze()).violations.map((v) => v.id);

test("an officer creates a ZPS-OMS account request from the sign-in page", async ({ page }) => {
  test.setTimeout(240_000);
  await page.context().clearCookies();
  await page.goto("/login");
  await page.getByRole("link", { name: "Create an account (Officer Registration)" }).click();
  await page.waitForURL(/\/register$/);
  await page.waitForLoadState("networkidle");
  await expect(page.getByRole("heading", { name: "Create ZPS-OMS Account" })).toBeVisible();
  expect(await axe(page)).toEqual([]);

  // The twelve fields, in the prescribed order.
  const ids = await page.locator("form [id^='f-']").evaluateAll((els) => els.map((e) => e.id));
  expect(ids).toEqual(["f-serviceNumber", "f-rankCode", "f-fullNames", "f-employeeNumber", "f-position", "f-divisionId", "f-phone", "f-stationId", "f-email", "f-requestedRole", "f-password", "f-confirmPassword"]);

  const n = String(Date.now()).slice(-6);
  await page.locator("#f-serviceNumber").fill(`SYN-${n}`);
  await page.locator("#f-rankCode").fill("Constable");
  await page.locator("#f-fullNames").fill("Demo Mwila Phiri");
  await page.locator("#f-employeeNumber").fill(`SYN-EMP-${n}`);
  await page.locator("#f-position").fill("General Duties Constable");
  await page.locator("#f-divisionId").selectOption("org_cb");
  // Station suggestions are only the Copperbelt Division's units, including the official Police Districts.
  const stations = await page.locator("datalist option").evaluateAll((els) => els.map((e) => (e as HTMLOptionElement).value));
  expect(stations.some((s) => s.includes("Ndola Police District"))).toBe(true);
  expect(stations.some((s) => s.includes("Lusaka"))).toBe(false);
  const kitwe = stations.find((s) => s.includes("Kitwe Central Police Station"))!;
  await page.locator("#f-phone").fill("0971234567");
  await page.locator("#f-stationId").fill(kitwe);
  await page.locator("#f-email").fill("demo.officer@example.test");
  await expect(page.locator("#f-requestedRole option", { hasText: "Officer-in-Charge" })).toHaveCount(1);
  await expect(page.locator("#f-requestedRole option", { hasText: "Officer Commanding" })).toHaveCount(0);
  await page.locator("#f-requestedRole").selectOption("NONE");
  await page.locator("#f-password").fill("Synthetic#Reg2026");
  await page.locator("#f-confirmPassword").fill("Synthetic#Reg2026");
  await page.getByRole("button", { name: "Show create password" }).click();
  await expect(page.locator("#f-password")).toHaveAttribute("type", "text");
  await page.locator("input[name=acceptTerms]").check();
  await page.getByRole("button", { name: "Create Account" }).click();
  await page.waitForURL(/\/register\/status$/, { timeout: 120_000 });
  await expect(page.getByText(/^REG-\d{4}-\d{6}$/)).toBeVisible();
  await expect(page.getByText("Pending approval by a System Administrator")).toBeVisible();
  expect(await axe(page)).toEqual([]);
  for (const path of ["/terms", "/data-policy"]) {
    await page.goto(path);
    await page.waitForLoadState("networkidle");
    expect(await axe(page)).toEqual([]);
  }
});

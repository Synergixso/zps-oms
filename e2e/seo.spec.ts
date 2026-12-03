/**
 * Search-engine optimisation in the browser (DEC-116). Run against the production build
 * (NEXT_DIST_DIR=.next-prod npm run build, then E2E_PROD=1 npx playwright test e2e/seo.spec.ts); the e2e server is
 * given ZPS_PUBLIC_BASE_URL=http://localhost:3200 (playwright.config.ts).
 * Public pages: title, description, canonical, Open Graph / Twitter, index robots, JSON-LD under the CSP nonce.
 * Back office, API, set-up, registration status and sign-in: X-Robots-Tag noindex and a noindex robots meta tag;
 * disallowed in robots.txt and absent from the sitemap. Synthetic data only.
 */
import { expect, test, type Page } from "@playwright/test";
import { DEV_PASSWORD, serviceNumberOf } from "./env";

const ORIGIN = "http://localhost:3200";
const PUBLIC: Array<[string, RegExp]> = [
  ["/", /^Zambia Police Service Operations Management System \(ZPS-OMS\)$/],
  ["/about", /^About the Platform · ZPS-OMS$/],
  ["/features", /^Features and Modules · ZPS-OMS$/],
  ["/technical-team", /^Technical Team · ZPS-OMS$/],
  ["/how-it-works", /^How It Works · ZPS-OMS$/],
  ["/contact", /^Contact · ZPS-OMS$/],
  ["/terms", /^Terms of Use · ZPS-OMS$/],
  ["/data-policy", /^Data Policy · ZPS-OMS$/],
];

const meta = (page: Page, sel: string) => page.locator(`head ${sel}`).first().getAttribute("content");

test("public pages carry titles, descriptions, canonical URLs, social cards and index robots", async ({ page, request }) => {
  test.setTimeout(240_000);
  const titles = new Set<string>();
  for (const [path, title] of PUBLIC) {
    const res = await page.goto(path);
    expect(res?.status(), path).toBe(200);
    expect(res?.headers()["x-robots-tag"], path).toBeUndefined();
    await expect(page).toHaveTitle(title);
    titles.add(await page.title());
    expect(await page.locator("html").getAttribute("lang")).toBe("en-GB");
    expect((await meta(page, 'meta[name="description"]'))?.length, path).toBeGreaterThan(50);
    const canonical = await page.locator('head link[rel="canonical"]').getAttribute("href");
    expect(new URL(canonical!).href, path).toBe(new URL(path, ORIGIN).href);
    expect(await meta(page, 'meta[name="robots"]'), path).toBe("index, follow");
    expect(new URL((await meta(page, 'meta[property="og:url"]'))!).href, path).toBe(new URL(path, ORIGIN).href);
    expect(await meta(page, 'meta[property="og:type"]')).toBe("website");
    expect(await meta(page, 'meta[property="og:locale"]')).toBe("en_GB");
    expect(await meta(page, 'meta[property="og:title"]')).toBeTruthy();
    expect(await meta(page, 'meta[property="og:image:alt"]')).toMatch(/crest/i);
    expect(await meta(page, 'meta[name="twitter:card"]')).toBe("summary_large_image");
    // Exactly one h1, and every image has an alt attribute (decorative images use alt="").
    await expect(page.locator("main h1")).toHaveCount(1);
    expect(await page.locator("img:not([alt])").count(), path).toBe(0);
  }
  expect(titles.size).toBe(PUBLIC.length);

  // The social card images exist and are PNGs served from the configured origin.
  await page.goto("/about");
  for (const sel of ['meta[property="og:image"]', 'meta[name="twitter:image"]']) {
    const url = (await meta(page, sel))!;
    expect(url.startsWith(`${ORIGIN}/`), sel).toBe(true);
    const img = await request.get(url.replace(ORIGIN, ""));
    expect(img.status()).toBe(200);
    expect(img.headers()["content-type"]).toBe("image/png");
    expect((await img.body()).length).toBeGreaterThan(10_000);
  }
});

test("home page JSON-LD carries the CSP nonce and only the organisation and website", async ({ page }) => {
  const violations: string[] = [];
  page.on("console", (m) => { if (/Content Security Policy|Refused to/i.test(m.text())) violations.push(m.text()); });
  const res = await page.goto("/");
  await page.waitForLoadState("networkidle");
  const nonce = (res!.headers()["content-security-policy"] ?? "").match(/'nonce-([^']+)'/)![1];
  const html = await res!.text();
  const tag = html.match(/<script type="application\/ld\+json"[^>]*>/)?.[0] ?? "";
  expect(tag).toContain(`nonce="${nonce}"`);
  const ld = JSON.parse((await page.locator('script[type="application/ld+json"]').textContent())!);
  const types = ld["@graph"].map((n: { "@type": string }) => n["@type"]);
  expect(types).toEqual(["GovernmentOrganization", "WebSite"]);
  expect(ld["@graph"][0].name).toBe("Zambia Police Service");
  expect(ld["@graph"][1].url).toBe(`${ORIGIN}/`);
  expect(violations).toEqual([]);
  // The server sends no inline style attribute or <style> element (style-src 'self').
  expect(html).not.toMatch(/<[a-z][^>]*\sstyle=/i);
  expect(html).not.toMatch(/<style[\s>]/i);
});

test("robots.txt and the sitemap expose only the public pages", async ({ request }) => {
  const robots = await (await request.get("/robots.txt")).text();
  expect(robots).toMatch(/User-Agent: \*/i);
  expect(robots).toContain("Allow: /");
  for (const p of ["/app", "/api", "/setup", "/register/status", "/maintenance"]) expect(robots).toContain(`Disallow: ${p}\n`);
  expect(robots).toContain(`Sitemap: ${ORIGIN}/sitemap.xml`);

  const sitemap = await request.get("/sitemap.xml");
  expect(sitemap.status()).toBe(200);
  const locs = [...(await sitemap.text()).matchAll(/<loc>([^<]+)<\/loc>/g)].map((m) => new URL(m[1]).pathname);
  expect(locs).toEqual(PUBLIC.map(([p]) => p));
  for (const l of locs) expect(l).not.toMatch(/^\/(app|api|setup|register|login|maintenance)/);
});

test("back-office, API, set-up and sign-in routes are never indexed", async ({ page, request }) => {
  test.setTimeout(240_000);
  // Headers on the first response (before any redirect) and on the page finally served.
  for (const path of ["/app", "/app/personnel", "/setup", "/register/status", "/login", "/register", "/maintenance", "/no-such-page"]) {
    const first = await request.get(path, { maxRedirects: 0 });
    expect(first.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
    const res = await page.goto(path);
    expect(res?.headers()["x-robots-tag"], `${path} → ${page.url()}`).toBe("noindex, nofollow");
    expect(await meta(page, 'meta[name="robots"]'), path).toMatch(/noindex/);
  }
  for (const path of ["/api/health?probe=live", "/api/health"]) {
    const res = await request.get(path);
    expect(res.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
  }

  // Signed in, back-office pages are noindex too, and carry no canonical link or social card.
  await page.goto("/login");
  await page.getByPlaceholder("Service number").fill(await serviceNumberOf("demo.cb.staffops"));
  await page.getByPlaceholder("Password").fill(DEV_PASSWORD);
  await page.getByRole("button", { name: "Sign In to ZPS-OMS" }).click();
  await page.waitForURL(/\/app(\/|$)/);
  for (const path of ["/app", "/app/notifications"]) {
    const res = await page.goto(path);
    expect(res?.headers()["x-robots-tag"], path).toBe("noindex, nofollow");
    expect(await meta(page, 'meta[name="robots"]'), path).toMatch(/^noindex, nofollow/);
    await expect(page.locator('head link[rel="canonical"]')).toHaveCount(0);
    await expect(page.locator('head meta[property="og:image"]')).toHaveCount(0);
  }
});

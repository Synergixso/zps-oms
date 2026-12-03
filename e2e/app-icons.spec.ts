/**
 * Website and web-app icons: every page links the crest icons and the web app manifest, and each icon address returns a
 * square PNG of the advertised size. Public routes only; no sign-in needed.
 */
import { expect, test } from "@playwright/test";

test("pages link the crest icons and the manifest, and every icon is a PNG of the advertised size", async ({ page, request }) => {
  test.setTimeout(180_000);
  for (const path of ["/", "/login"]) {
    await page.goto(path);
    const links = await page.locator("link[rel='icon'], link[rel='apple-touch-icon'], link[rel='manifest']").evaluateAll((els) =>
      els.map((e) => ({ rel: e.getAttribute("rel"), href: e.getAttribute("href"), sizes: e.getAttribute("sizes") })));
    expect(links.filter((l) => l.rel === "icon").map((l) => l.sizes)).toEqual(["32x32", "192x192", "512x512"]);
    expect(links.some((l) => l.rel === "apple-touch-icon" && l.sizes === "180x180")).toBe(true);
    expect(links.some((l) => l.rel === "manifest")).toBe(true);
    for (const l of links.filter((x) => x.rel !== "manifest")) {
      const res = await request.get(l.href!);
      expect(res.status(), l.href!).toBe(200);
      expect(res.headers()["content-type"]).toBe("image/png");
      const png = await res.body();
      // PNG signature, then the IHDR width and height (big-endian) at bytes 16–23.
      expect(png.subarray(1, 4).toString()).toBe("PNG");
      const [w, h] = (l.sizes ?? "").split("x").map(Number);
      expect([png.readUInt32BE(16), png.readUInt32BE(20)]).toEqual([w, h]);
    }
  }
  const fav = await request.get("/favicon.ico");
  expect(fav.status()).toBe(200);
  expect((await fav.body()).subarray(1, 4).toString()).toBe("PNG");
  const manifest = await (await request.get("/manifest.webmanifest")).json();
  expect(manifest).toMatchObject({ short_name: "ZPS-OMS", start_url: "/app", display: "standalone" });
  for (const icon of manifest.icons) expect((await request.get(icon.src)).status(), icon.src).toBe(200);
});

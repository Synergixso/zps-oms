/**
 * Search-engine rules (DEC-116): only the listed public pages are indexable, the back office / API / set-up are
 * disallowed in robots.txt, sent with X-Robots-Tag noindex and left out of the sitemap, and nothing is indexable
 * until a public origin is configured. Synthetic configuration only.
 */
import { describe, expect, it } from "vitest";
import { NextRequest } from "next/server";
import { run } from "@/server/db/connection";
import { publicSiteUrl } from "@/server/domain/site";
import {
  PRIVATE_PREFIXES, PUBLIC_PAGES, SOCIAL_CARD, X_ROBOTS_NOINDEX, absoluteUrl, homeJsonLd, isIndexablePath, isPrivatePath, pickSiteUrl, robotsFor, serializeJsonLd, sitemapFor,
} from "@/server/lib/seo";
import { proxy } from "@/proxy";
import nextConfig from "../next.config";
import { withDb } from "./helpers";

const SITE = new URL("https://zps-oms.example/");
const PUBLIC = ["/", "/about", "/features", "/technical-team", "/how-it-works", "/contact", "/terms", "/data-policy"];
const PRIVATE = ["/app", "/app/personnel", "/app/correspondence/files/x", "/api/health", "/setup", "/register/status", "/maintenance"];

describe("indexable and private paths", () => {
  it("indexes exactly the public information pages", () => {
    expect(PUBLIC_PAGES.map((p) => p.path)).toEqual(PUBLIC);
    for (const p of PUBLIC) expect(isIndexablePath(p)).toBe(true);
    expect(isIndexablePath("/about/")).toBe(true);
    expect(isIndexablePath("/contact?subject=SUPPORT")).toBe(true);
  });

  it("never indexes the back office, the API, set-up, sign-in or registration", () => {
    for (const p of [...PRIVATE, "/login", "/register", "/app/admin/users", "/does-not-exist"]) expect(isIndexablePath(p)).toBe(false);
    for (const p of PRIVATE) expect(isPrivatePath(p)).toBe(true);
    // Segment boundary: /register itself is a public (unindexed) page, not a private area.
    for (const p of ["/register", "/apply", "/", "/about"]) expect(isPrivatePath(p)).toBe(false);
  });

  it("gives every public page its own title and a description from the page", () => {
    expect(new Set(PUBLIC_PAGES.map((p) => p.title)).size).toBe(PUBLIC_PAGES.length);
    for (const p of PUBLIC_PAGES) {
      expect(p.description.length).toBeGreaterThan(50);
      expect(p.description.length).toBeLessThanOrEqual(220);
    }
  });
});

describe("configured origin", () => {
  it("accepts only http(s) URLs without credentials and prefers the environment", () => {
    expect(pickSiteUrl("https://a.example", "https://b.example")?.toString()).toBe("https://a.example/");
    expect(pickSiteUrl("", "https://b.example/oms?x=1#y")?.toString()).toBe("https://b.example/oms/");
    expect(pickSiteUrl("javascript:alert(1)", "")).toBeNull();
    expect(pickSiteUrl("https://user:pw@a.example", null)).toBeNull();
    expect(pickSiteUrl("not a url", "ftp://x.example")).toBeNull();
    expect(pickSiteUrl(undefined, undefined)).toBeNull();
    expect(absoluteUrl(new URL("https://b.example/oms/"), "/about")).toBe("https://b.example/oms/about");
  });

  it("reads the notify.app_base_url setting when no environment value is set", () => withDb(async (db) => {
    await run(db, "UPDATE app_settings SET value = '' WHERE `key` = 'notify.app_base_url'");
    expect(await publicSiteUrl(db, "")).toBeNull();
    await run(db, "UPDATE app_settings SET value = 'https://zps-oms.example' WHERE `key` = 'notify.app_base_url'");
    expect((await publicSiteUrl(db, ""))?.toString()).toBe("https://zps-oms.example/");
    expect((await publicSiteUrl(db, "https://env.example"))?.toString()).toBe("https://env.example/");
    expect(await publicSiteUrl(null, undefined)).toBeNull();
  }));
});

describe("robots.txt and sitemap", () => {
  it("allows the public site and disallows every private area", () => {
    const r = robotsFor(SITE);
    expect(r.rules).toHaveLength(1);
    expect(r.rules[0].userAgent).toBe("*");
    expect(r.rules[0].allow).toBe("/");
    expect(r.rules[0].disallow).toEqual([...PRIVATE_PREFIXES]);
    for (const p of ["/app", "/api", "/setup", "/register/status"]) expect(r.rules[0].disallow).toContain(p);
    expect(r.sitemap).toBe("https://zps-oms.example/sitemap.xml");
    // The social card stays fetchable for link previews.
    expect(isPrivatePath(SOCIAL_CARD.path)).toBe(false);
  });

  it("disallows everything when no origin is configured", () => {
    expect(robotsFor(null)).toEqual({ rules: [{ userAgent: "*", disallow: "/" }] });
    expect(sitemapFor(null)).toEqual([]);
  });

  it("lists the public pages only, as absolute URLs", () => {
    const urls = sitemapFor(SITE).map((e) => e.url);
    expect(urls).toEqual(PUBLIC.map((p) => `https://zps-oms.example${p}`));
    for (const u of urls) {
      const path = new URL(u).pathname;
      expect(isPrivatePath(path)).toBe(false);
      expect(path).not.toMatch(/^\/(login|register)/);
    }
  });
});

describe("noindex headers", () => {
  const xRobots = (path: string) => proxy(new NextRequest(new URL(path, "http://localhost:3100"))).headers.get("x-robots-tag");

  it("the proxy sends X-Robots-Tag noindex on every non-public page and none on public pages", () => {
    expect(X_ROBOTS_NOINDEX).toBe("noindex, nofollow");
    for (const p of [...PRIVATE.filter((p) => !p.startsWith("/api")), "/login", "/register", "/nope"]) expect(xRobots(p), p).toBe("noindex, nofollow");
    for (const p of PUBLIC) expect(xRobots(p), p).toBeNull();
  });

  it("next.config sends X-Robots-Tag noindex on API responses", async () => {
    const rules = await nextConfig.headers!();
    const api = rules.find((r) => r.source === "/api/:path*" && r.headers.some((h) => h.key === "X-Robots-Tag"));
    expect(api?.headers.find((h) => h.key === "X-Robots-Tag")?.value).toBe("noindex, nofollow");
  });
});

describe("structured data", () => {
  it("states only the organisation and website facts already on the site", () => {
    const ld = homeJsonLd(SITE) as { "@graph": Array<Record<string, unknown>> };
    const [org, web] = ld["@graph"];
    expect(org["@type"]).toBe("GovernmentOrganization");
    expect(org.name).toBe("Zambia Police Service");
    expect(Object.keys(org).sort()).toEqual(["@id", "@type", "areaServed", "logo", "name"]);
    expect(web).toMatchObject({ "@type": "WebSite", url: "https://zps-oms.example/", name: "ZPS-OMS", inLanguage: "en-GB" });
    expect(JSON.stringify(ld)).not.toMatch(/telephone|email|address|geo|member|employee/i);
  });

  it("cannot break out of its script element", () => {
    const s = serializeJsonLd({ x: "</script><script>alert(1)</script>&" });
    expect(s).not.toMatch(/[<>&]/);
    expect(JSON.parse(s)).toEqual({ x: "</script><script>alert(1)</script>&" });
  });
});

/**
 * Search-engine rules for the public website (DEC-116). Pure and dependency-free, so next.config.ts, the proxy,
 * robots.ts, sitemap.ts and the page metadata all share one list.
 *
 * Fail-closed: a page is indexable only if it is listed in PUBLIC_PAGES AND a public base URL is configured.
 * Everything else (the back office, the API, set-up, registration status, sign-in, 404s) carries
 * `X-Robots-Tag: noindex, nofollow` and a noindex robots meta tag; the private areas are also disallowed in
 * robots.txt and never appear in the sitemap.
 */

export interface PublicPage {
  path: string;
  /** Page <title>; the root layout template adds " · ZPS-OMS" unless `absolute` is set. */
  title: string;
  absolute?: boolean;
  /** Taken from the text the page already shows: no new claims. */
  description: string;
  changeFrequency: "monthly" | "yearly";
  priority: number;
}

export const SITE_NAME = "ZPS-OMS";
export const SITE_FULL_NAME = "Zambia Police Service Operations Management System";
export const SITE_LOCALE = "en_GB";
export const X_ROBOTS_NOINDEX = "noindex, nofollow";
/** Social sharing card (src/app/(public)/social-card.png/route.ts, src/server/lib/og-card.tsx). */
export const SOCIAL_CARD = {
  path: "/social-card.png",
  width: 1200,
  height: 630,
  alt: "Zambia Police Service crest with the title ZPS-OMS, Zambia Police Service Operations Management System",
} as const;

/** The only pages search engines may index. */
export const PUBLIC_PAGES: readonly PublicPage[] = [
  {
    path: "/",
    title: `${SITE_FULL_NAME} (${SITE_NAME})`,
    absolute: true,
    description:
      "A secure, integrated and modern platform for operational efficiency, resource coordination and accountability across the DIG Operations, Provincial Divisions and Divisional Units of the Zambia Police Service.",
    changeFrequency: "monthly",
    priority: 1,
  },
  {
    path: "/about",
    title: "About the Platform",
    description:
      "A dedicated digital operations platform for the Zambia Police Service to enhance coordination, resource management and operational effectiveness nationwide.",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  {
    path: "/features",
    title: "Features and Modules",
    description:
      "Integrated, role-based modules that work together to manage operations, resources, personnel and assets across all Provincial Divisions and Divisional Units.",
    changeFrequency: "monthly",
    priority: 0.8,
  },
  {
    path: "/technical-team",
    title: "Technical Team",
    description:
      "Supporting the technical and administrative services that help the Kamfinsa Mobile Unit maintain its facilities, equipment, vehicles and information technology.",
    changeFrequency: "monthly",
    priority: 0.6,
  },
  {
    path: "/how-it-works",
    title: "How It Works",
    description:
      "A simple, secure and structured process that connects Service Headquarters, Provincial Divisions and Operations Divisional Units to manage Operations administrative matters across Zambia.",
    changeFrequency: "monthly",
    priority: 0.7,
  },
  {
    path: "/contact",
    title: "Contact",
    description:
      "Enquiries, technical support, system access and general information about the ZPS-OMS platform of the Zambia Police Service.",
    changeFrequency: "monthly",
    priority: 0.6,
  },
  {
    path: "/terms",
    title: "Terms of Use",
    description: "The conditions of use of ZPS-OMS, an administrative system of the Zambia Police Service for verified serving officers.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
  {
    path: "/data-policy",
    title: "Data Policy",
    description: "What ZPS-OMS collects at registration, why it is collected, how it is protected and how it is corrected.",
    changeFrequency: "yearly",
    priority: 0.3,
  },
];

/**
 * Areas crawlers must not request: disallowed in robots.txt and always sent with X-Robots-Tag noindex.
 * Prefix match on a path-segment boundary (so "/app" covers "/app/..." but not "/apply").
 */
export const PRIVATE_PREFIXES: readonly string[] = ["/app", "/api", "/setup", "/register/status", "/maintenance"];

const INDEXABLE = new Set(PUBLIC_PAGES.map((p) => p.path));

/** Removes a trailing slash (except for "/") and any query or fragment. */
function normalisePath(path: string): string {
  const p = path.split(/[?#]/)[0] || "/";
  return p.length > 1 && p.endsWith("/") ? p.slice(0, -1) : p;
}

export function isPrivatePath(path: string): boolean {
  const p = normalisePath(path);
  return PRIVATE_PREFIXES.some((pre) => p === pre || p.startsWith(`${pre}/`));
}

export function isIndexablePath(path: string): boolean {
  return INDEXABLE.has(normalisePath(path));
}

export function publicPage(path: string): PublicPage {
  const page = PUBLIC_PAGES.find((p) => p.path === path);
  if (!page) throw new Error(`not a public page: ${path}`);
  return page;
}

/**
 * The public origin from configuration: the ZPS_PUBLIC_BASE_URL environment variable, else the
 * `notify.app_base_url` setting. Only http(s) URLs with no credentials are accepted; query and fragment are dropped.
 * Returns null when nothing valid is configured, which keeps the whole site out of search engines.
 */
export function pickSiteUrl(envValue: string | undefined | null, settingValue: string | undefined | null): URL | null {
  for (const raw of [envValue, settingValue]) {
    const v = raw?.trim();
    if (!v) continue;
    try {
      const u = new URL(v);
      if ((u.protocol !== "https:" && u.protocol !== "http:") || u.username || u.password) continue;
      u.search = "";
      u.hash = "";
      if (!u.pathname.endsWith("/")) u.pathname += "/";
      return u;
    } catch {
      continue;
    }
  }
  return null;
}

/** An absolute URL for a site path (keeps any base path of the configured origin). */
export function absoluteUrl(site: URL, path: string): string {
  return new URL(path.replace(/^\//, ""), site).toString();
}

export interface RobotsFile {
  rules: Array<{ userAgent: string; allow?: string | string[]; disallow: string | string[] }>;
  sitemap?: string;
}

/** robots.txt: the public pages are allowed, the private areas are not; with no configured origin, nothing is. */
export function robotsFor(site: URL | null): RobotsFile {
  if (!site) return { rules: [{ userAgent: "*", disallow: "/" }] };
  return {
    rules: [{ userAgent: "*", allow: "/", disallow: [...PRIVATE_PREFIXES] }],
    sitemap: absoluteUrl(site, "/sitemap.xml"),
  };
}

export interface SitemapEntry {
  url: string;
  changeFrequency: PublicPage["changeFrequency"];
  priority: number;
}

/** sitemap.xml: the indexable public pages only; empty when no origin is configured. */
export function sitemapFor(site: URL | null): SitemapEntry[] {
  if (!site) return [];
  return PUBLIC_PAGES.map((p) => ({ url: absoluteUrl(site, p.path), changeFrequency: p.changeFrequency, priority: p.priority }));
}

/** next.config.ts header sources for routes the proxy does not see (API routes). */
export const NOINDEX_HEADER_SOURCES: readonly string[] = ["/api/:path*"];

/**
 * JSON-LD for the home page: the Zambia Police Service as a GovernmentOrganization and ZPS-OMS as its WebSite.
 * Only facts the site already states (names, country, language, crest); no contact details, people or places.
 */
export function homeJsonLd(site: URL): Record<string, unknown> {
  const home = absoluteUrl(site, "/");
  const orgId = `${home}#organization`;
  return {
    "@context": "https://schema.org",
    "@graph": [
      {
        "@type": "GovernmentOrganization",
        "@id": orgId,
        name: "Zambia Police Service",
        logo: absoluteUrl(site, "/brand/zambia-police-service-crest.png"),
        areaServed: { "@type": "Country", name: "Zambia" },
      },
      {
        "@type": "WebSite",
        "@id": `${home}#website`,
        url: home,
        name: SITE_NAME,
        alternateName: SITE_FULL_NAME,
        description: PUBLIC_PAGES[0].description,
        inLanguage: "en-GB",
        publisher: { "@id": orgId },
      },
    ],
  };
}

/** Serialises JSON-LD for a <script> element: "<", ">" and "&" are escaped so the data cannot close the element. */
export function serializeJsonLd(data: unknown): string {
  return JSON.stringify(data).replace(/</g, "\\u003c").replace(/>/g, "\\u003e").replace(/&/g, "\\u0026");
}

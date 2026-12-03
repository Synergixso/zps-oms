/**
 * Page metadata for the public website (DEC-116): title, description, canonical URL, Open Graph, Twitter card and
 * the robots directive. A page is indexable only when it is a listed public page and a public origin is configured;
 * the root layout's default for every other route is noindex.
 */
import "server-only";
import { cache } from "react";
import type { Metadata } from "next";
import { getDb } from "@/server/db/connection";
import { publicSiteUrl } from "@/server/domain/site";
import { SITE_FULL_NAME, SITE_LOCALE, SITE_NAME, publicPage } from "@/server/lib/seo";

/** Once per request. getDb() throws when DATABASE_URL is missing; that is treated as "not configured". */
export const siteUrl = cache(async (): Promise<URL | null> => {
  let db = null;
  try {
    db = getDb();
  } catch {
    db = null;
  }
  return publicSiteUrl(db);
});

export const NOINDEX: Metadata["robots"] = { index: false, follow: false, nocache: true, googleBot: { index: false, follow: false, noimageindex: true } };

/** Metadata for a listed public page (src/server/lib/seo.ts PUBLIC_PAGES). */
export async function publicPageMetadata(path: string): Promise<Metadata> {
  const page = publicPage(path);
  const site = await siteUrl();
  const title = page.absolute ? { absolute: page.title } : page.title;
  const socialTitle = page.absolute ? page.title : `${page.title} · ${SITE_NAME}`;
  return {
    title,
    description: page.description,
    alternates: { canonical: path },
    robots: site ? { index: true, follow: true } : NOINDEX,
    openGraph: {
      type: "website",
      siteName: `${SITE_NAME} — ${SITE_FULL_NAME}`,
      locale: SITE_LOCALE,
      url: path,
      title: socialTitle,
      description: page.description,
    },
    twitter: { card: "summary_large_image", title: socialTitle, description: page.description },
  };
}

/** Metadata for a public page that must stay out of search results (sign-in, registration). */
export function unindexedPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: NOINDEX };
}

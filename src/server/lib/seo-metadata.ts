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
import { SITE_FULL_NAME, SITE_LOCALE, SITE_NAME, SOCIAL_CARD, publicPage } from "@/server/lib/seo";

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
    ...(site ? { alternates: { canonical: path } } : {}),
    robots: site ? { index: true, follow: true } : NOINDEX,
    openGraph: {
      type: "website",
      siteName: `${SITE_NAME} — ${SITE_FULL_NAME}`,
      locale: SITE_LOCALE,
      ...(site ? { url: path } : {}),
      title: socialTitle,
      description: page.description,
      // Without a configured origin there is no absolute URL for the card (and the page is noindex).
      ...(site ? { images: [{ url: SOCIAL_CARD.path, width: SOCIAL_CARD.width, height: SOCIAL_CARD.height, alt: SOCIAL_CARD.alt, type: "image/png" }] } : {}),
    },
    twitter: { card: "summary_large_image", title: socialTitle, description: page.description, ...(site ? { images: [{ url: SOCIAL_CARD.path, alt: SOCIAL_CARD.alt }] } : {}) },
  };
}

/** Metadata for a public page that must stay out of search results (sign-in, registration). */
export function unindexedPageMetadata(title: string, description: string): Metadata {
  return { title, description, robots: NOINDEX };
}

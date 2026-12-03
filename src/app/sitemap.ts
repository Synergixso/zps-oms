import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/server/lib/seo-metadata";
import { sitemapFor } from "@/server/lib/seo";

/** sitemap.xml (DEC-116): the indexable public pages only; empty without a configured origin. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  await connection();
  return sitemapFor(await siteUrl());
}

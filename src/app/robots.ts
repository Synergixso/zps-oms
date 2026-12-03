import type { MetadataRoute } from "next";
import { connection } from "next/server";
import { siteUrl } from "@/server/lib/seo-metadata";
import { robotsFor } from "@/server/lib/seo";

/** robots.txt (DEC-116): public pages allowed, back office / API / set-up disallowed; nothing allowed without a configured origin. */
export default async function robots(): Promise<MetadataRoute.Robots> {
  await connection(); // read the configured origin per request, not at build time
  return robotsFor(await siteUrl());
}

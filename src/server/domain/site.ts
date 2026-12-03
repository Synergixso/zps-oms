/**
 * Public site origin (DEC-116). A public, unauthenticated read of one configuration value used only to build
 * canonical URLs, Open Graph URLs, robots.txt and the sitemap. It discloses nothing that the public pages do not.
 * Order: ZPS_PUBLIC_BASE_URL environment variable, then the `notify.app_base_url` setting. If neither holds a valid
 * http(s) URL the result is null and the whole site stays out of search engines (fail closed).
 */
import { one, type DB } from "@/server/db/connection";
import { pickSiteUrl } from "@/server/lib/seo";

export async function publicSiteUrl(db: DB | null, env: string | undefined = process.env.ZPS_PUBLIC_BASE_URL): Promise<URL | null> {
  const fromEnv = pickSiteUrl(env, null);
  if (fromEnv || !db) return fromEnv;
  try {
    const setting = (await one<{ value: string }>(db, "SELECT value FROM app_settings WHERE `key` = 'notify.app_base_url'"))?.value;
    return pickSiteUrl(null, setting);
  } catch {
    // Database unavailable (e.g. before the first migration): the public pages still render, unindexed.
    return null;
  }
}

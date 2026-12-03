import { headers } from "next/headers";
import { serializeJsonLd } from "@/server/lib/seo";

/**
 * Structured data (DEC-116). A JSON-LD block is data, not executable script, but it still carries the request's
 * CSP nonce (src/proxy.ts) so the page policy never has to relax. The content is escaped by serializeJsonLd.
 */
export async function JsonLd({ data }: { data: unknown }) {
  const nonce = (await headers()).get("x-nonce") ?? undefined;
  return <script type="application/ld+json" nonce={nonce} dangerouslySetInnerHTML={{ __html: serializeJsonLd(data) }} />;
}

import { renderOgCard } from "@/server/lib/og-card";

/**
 * GET /social-card.png: the Open Graph / Twitter card image for the public pages (DEC-116), built once at build time.
 * A fixed path (not the opengraph-image file convention) because each public page sets its own openGraph metadata,
 * which would otherwise drop a segment-level image.
 */
export const dynamic = "force-static";

export function GET() {
  return renderOgCard();
}

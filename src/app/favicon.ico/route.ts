/**
 * /favicon.ico, which browsers and crawlers request directly: the same 32 px crest icon as /icon/favicon (PNG data,
 * which every current browser accepts at this address). See src/server/lib/app-icon.tsx.
 */
import { ICON_SIZES, renderAppIcon } from "@/server/lib/app-icon";

export const dynamic = "force-static";

export async function GET() {
  const img = await renderAppIcon(ICON_SIZES.favicon, 0.02);
  return new Response(await img.arrayBuffer(), { headers: { "Content-Type": "image/png", "Cache-Control": "public, max-age=86400" } });
}

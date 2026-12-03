/**
 * Browser and web-app icons (Next.js `icon` convention): the approved crest on a white square, at 32 px for browser
 * tabs and 192 / 512 px for bookmarks, installed apps and the web app manifest. See src/server/lib/app-icon.tsx.
 */
import { ICON_SIZES, renderAppIcon } from "@/server/lib/app-icon";

export const contentType = "image/png";

export function generateImageMetadata() {
  return [
    { id: "favicon", contentType, size: { width: ICON_SIZES.favicon, height: ICON_SIZES.favicon } },
    { id: "app", contentType, size: { width: ICON_SIZES.app, height: ICON_SIZES.app } },
    { id: "large", contentType, size: { width: ICON_SIZES.large, height: ICON_SIZES.large } },
  ];
}

export default async function Icon({ id }: { id: Promise<string | number> }) {
  const key = String(await id) as "favicon" | "app" | "large";
  // The tiny tab icon uses a slimmer margin so the crest stays as large as possible.
  return renderAppIcon(ICON_SIZES[key] ?? ICON_SIZES.favicon, key === "favicon" ? 0.02 : 0.06);
}

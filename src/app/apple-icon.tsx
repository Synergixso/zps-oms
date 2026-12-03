/** Phone home-screen icon (Next.js `apple-icon` convention): the approved crest on a white square, 180 px. */
import { ICON_SIZES, renderAppIcon } from "@/server/lib/app-icon";

export const size = { width: ICON_SIZES.apple, height: ICON_SIZES.apple };
export const contentType = "image/png";

export default async function AppleIcon() {
  return renderAppIcon(ICON_SIZES.apple, 0.08);
}

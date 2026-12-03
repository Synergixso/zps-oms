/**
 * Website and web-app icons (browser tab, bookmarks, phone home screen, installed app), rendered to PNG by next/og.
 *
 * The icon is the approved crest file, public/brand/zambia-police-service-crest.png, embedded byte-for-byte and shown
 * at its own 339:197 aspect ratio ("contain") centred on a white square, as ASSET_AND_BRANDING_NOTES.md requires: never
 * stretched, cropped, recoloured, traced or redrawn, and always on a light background. This is an image, not a page:
 * its inline styles never reach a browser document, so the page CSP (style-src 'self') is unaffected.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

const CREST_RATIO = 197 / 339;

/** The available icon sizes, in pixels (square). */
export const ICON_SIZES = { favicon: 32, app: 192, large: 512, apple: 180 } as const;

export async function crestPng(): Promise<Buffer> {
  return readFile(join(process.cwd(), "public/brand/zambia-police-service-crest.png"));
}

/** A square icon of `size` px: white background, the crest contained within `margin` (fraction of the side). */
export async function renderAppIcon(size: number, margin = 0.06): Promise<ImageResponse> {
  const src = `data:image/png;base64,${(await crestPng()).toString("base64")}`;
  const w = Math.round(size * (1 - 2 * margin));
  const h = Math.round(w * CREST_RATIO);
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center", background: "#ffffff" }}>
        {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
        <img src={src} width={w} height={h} />
      </div>
    ),
    { width: size, height: size },
  );
}

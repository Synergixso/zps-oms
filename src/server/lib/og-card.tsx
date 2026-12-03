/**
 * Social sharing card for the public website (DEC-116), rendered to PNG by next/og at build time.
 * Uses the approved crest file unaltered (public/brand/zambia-police-service-crest.png, shown at its own 339:197
 * aspect ratio) and the green / white / blue band. This is an image, not a page: its inline styles never reach a
 * browser document, so the page CSP (style-src 'self') is unaffected.
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";

export const OG_SIZE = { width: 1200, height: 630 };
export const OG_ALT = "Zambia Police Service crest with the title ZPS-OMS, Zambia Police Service Operations Management System";

export async function renderOgCard(): Promise<ImageResponse> {
  const crest = await readFile(join(process.cwd(), "public/brand/zambia-police-service-crest.png"));
  const crestSrc = `data:image/png;base64,${crest.toString("base64")}`;
  const band = (color: string) => <div style={{ flex: 1, background: color }} />;
  return new ImageResponse(
    (
      <div style={{ width: "100%", height: "100%", display: "flex", flexDirection: "column", background: "#ffffff" }}>
        <div style={{ display: "flex", height: 18 }}>
          {band("#16823b")}
          {band("#ffffff")}
          {band("#133f91")}
        </div>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", padding: "0 60px" }}>
          {/* eslint-disable-next-line @next/next/no-img-element, jsx-a11y/alt-text */}
          <img src={crestSrc} width={407} height={236} />
          <div style={{ marginTop: 28, fontSize: 52, fontWeight: 800, letterSpacing: 6, color: "#0d2149" }}>ZAMBIA POLICE SERVICE</div>
          <div style={{ marginTop: 8, fontSize: 30, fontWeight: 600, letterSpacing: 3, color: "#52667b" }}>OPERATIONS MANAGEMENT SYSTEM</div>
          <div style={{ marginTop: 26, display: "flex", borderRadius: 999, background: "#16823b", color: "#ffffff", fontSize: 30, fontWeight: 800, letterSpacing: 4, padding: "8px 34px" }}>ZPS-OMS</div>
        </div>
        <div style={{ display: "flex", height: 70, alignItems: "center", justifyContent: "center", background: "#0d2149", color: "#ffffff", fontSize: 24, letterSpacing: 2 }}>
          Operations • Coordination • Readiness • Accountability
        </div>
      </div>
    ),
    OG_SIZE,
  );
}

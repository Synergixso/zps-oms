import { renderOgCard } from "@/server/lib/og-card";

// Literal values: Next.js reads these route exports statically.
export const alt = "Zambia Police Service crest with the title ZPS-OMS, Zambia Police Service Operations Management System";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function Image() {
  return renderOgCard();
}

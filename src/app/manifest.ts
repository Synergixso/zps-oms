/**
 * Web app manifest: lets the ZPS-OMS web app be added to a phone or desktop with its name and the crest icon.
 * Installing it grants nothing: the app still requires sign-in, and every page keeps its own authorisation.
 */
import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "ZPS-OMS — Zambia Police Service Operations Management System",
    short_name: "ZPS-OMS",
    description: "Zambia Police Service Operations Management System.",
    start_url: "/app",
    scope: "/",
    display: "standalone",
    background_color: "#ffffff",
    theme_color: "#0d2149",
    icons: [
      { src: "/icon/app", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icon/large", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}

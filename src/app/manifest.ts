import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Pill Dispenser",
    short_name: "Pills",
    description: "Live status, alarm and alerts for the smart pill dispenser",
    start_url: "/",
    display: "standalone",
    background_color: "#f3faf6",
    theme_color: "#00a86b",
    icons: [
      { src: "/icon", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/apple-icon", sizes: "180x180", type: "image/png" },
    ],
  };
}

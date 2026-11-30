import type { MetadataRoute } from "next";

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "AI Dungeon Master",
    short_name: "Dungeon Master",
    description:
      "A text adventure where Claude is the dungeon master. Type what you do; the world responds.",
    start_url: "/",
    display: "standalone",
    background_color: "#0a0907",
    theme_color: "#0a0907",
    // PNGs rendered from app/icon.svg (qlmanage); iOS uses app/apple-icon.png.
    icons: [
      { src: "/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icon-512.png", sizes: "512x512", type: "image/png" },
      { src: "/icon.svg", sizes: "any", type: "image/svg+xml" },
    ],
  };
}

import type { MetadataRoute } from "next";

// /share/* stays crawlable so link-preview bots read its OG tags; the page itself is noindex.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: "https://ai-dungeon-master-zeta.vercel.app/sitemap.xml",
  };
}

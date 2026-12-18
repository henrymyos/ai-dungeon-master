import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// /share/* stays crawlable so link-preview bots read its OG tags; the page itself is noindex.
export default function robots(): MetadataRoute.Robots {
  return {
    rules: { userAgent: "*", allow: "/", disallow: "/api/" },
    sitemap: `${SITE_URL}/sitemap.xml`,
  };
}

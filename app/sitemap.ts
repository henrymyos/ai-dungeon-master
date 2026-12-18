import type { MetadataRoute } from "next";
import { SITE_URL } from "@/lib/site";

// One public page; campaigns are per-browser and shares are unlisted.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: `${SITE_URL}/`, changeFrequency: "monthly", priority: 1 }];
}

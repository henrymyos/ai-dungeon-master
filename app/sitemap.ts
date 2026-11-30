import type { MetadataRoute } from "next";

// One public page; campaigns are per-browser and shares are unlisted.
export default function sitemap(): MetadataRoute.Sitemap {
  return [{ url: "https://ai-dungeon-master-zeta.vercel.app/", changeFrequency: "monthly", priority: 1 }];
}

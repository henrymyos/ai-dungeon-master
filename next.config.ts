import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  poweredByHeader: false,
  // next/og traces sharp into every function that draws a link preview, but draws PNGs without it:
  // about 19 MB of each stored deploy.
  outputFileTracingExcludes: { "/*": ["node_modules/@img/**", "node_modules/sharp/**"] },
  async headers() {
    // Baseline hardening: no MIME sniffing, no framing by other sites (nothing embeds this app).
    return [
      {
        source: "/:path*",
        headers: [
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "X-Frame-Options", value: "SAMEORIGIN" },
        ],
      },
    ];
  },
};

export default nextConfig;

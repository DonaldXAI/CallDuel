import type { NextConfig } from "next";

const FRAME_ANCESTORS =
  "frame-ancestors 'self' https://chat.cherry.fun https://cherry.fun https://*.cherry.fun";

const nextConfig: NextConfig = {
  cacheComponents: true,
  partialPrefetching: true,
  serverExternalPackages: ["@electric-sql/pglite"],
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
  async headers() {
    return [
      {
        source: "/:path*",
        headers: [{ key: "Content-Security-Policy", value: FRAME_ANCESTORS }],
      },
      {
        source: "/.well-known/cherry-app.json",
        headers: [
          { key: "Content-Type", value: "application/json" },
          { key: "Cache-Control", value: "no-store" },
          { key: "Content-Security-Policy", value: FRAME_ANCESTORS },
        ],
      },
    ];
  },
};

export default nextConfig;

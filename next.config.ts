import type { NextConfig } from "next";
import { FRAME_ANCESTORS } from "./src/lib/cherry";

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

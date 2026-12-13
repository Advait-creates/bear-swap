import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A standalone server.js is what the Docker image runs. better-sqlite3
  // stays external so the native addon is loaded from node_modules.
  output: "standalone",
  serverExternalPackages: ["better-sqlite3"],
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;

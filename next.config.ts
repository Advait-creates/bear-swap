import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // A standalone server.js is what the Docker image runs.
  output: "standalone",
  // PGlite ships a WASM Postgres. Keep it and the Neon driver outside the
  // Next bundle so the server can load them from node_modules.
  serverExternalPackages: ["@electric-sql/pglite", "@neondatabase/serverless"],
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

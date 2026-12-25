import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [react()],
  resolve: {
    tsconfigPaths: true,
  },
  test: {
    environment: "jsdom",
    include: ["src/**/*.test.ts", "src/**/*.test.tsx"],
    // PGlite starts a real Postgres in process. On a busy CI runner that can
    // take a few seconds per test, so the default 5s limit is too tight.
    testTimeout: 30_000,
    hookTimeout: 30_000,
  },
});

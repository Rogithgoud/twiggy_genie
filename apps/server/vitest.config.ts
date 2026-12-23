import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Starting PGlite takes several seconds on a busy computer.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});

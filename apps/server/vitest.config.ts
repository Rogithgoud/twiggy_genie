import { existsSync } from "node:fs";
import { defineConfig } from "vitest/config";

if (!existsSync(new URL("../../data/official/restaurants.json", import.meta.url))) {
  console.warn("data/official is missing, so the tests of the organisers' files are skipped. See Data in the README.");
}

export default defineConfig({
  test: {
    include: ["src/**/*.test.ts"],
    // Starting PGlite takes several seconds on a busy computer.
    hookTimeout: 30_000,
    testTimeout: 30_000,
  },
});

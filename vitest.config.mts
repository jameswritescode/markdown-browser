import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    exclude: ["test/page/**", "test/smoke/**", "**/node_modules/**"],
  },
});

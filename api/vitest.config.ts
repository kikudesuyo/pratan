import { defineConfig } from "vitest/config";

export default defineConfig({
  css: { postcss: { plugins: [] } },
  test: { include: ["test/**/*.test.ts"], testTimeout: 30000, hookTimeout: 30000 },
});

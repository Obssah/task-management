import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    include: ["tests/integration/**/*.test.ts"],
    environment: "node",
    testTimeout: 20_000,
    fileParallelism: false,
    // Tests change data and read reports straight back; kpi.test.ts turns the cache on itself.
    env: { KPI_CACHE_SECONDS: "0", FEATURE_FLAGS: "*" },
  },
});

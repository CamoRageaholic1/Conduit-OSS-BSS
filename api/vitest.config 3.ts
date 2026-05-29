import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    globals: false,
    include: ["src/**/*.test.ts"],
    // Tests touch a shared Postgres DB. Running them sequentially avoids
    // truncate-vs-insert races between files. Faster engineering wins
    // over the modest perf cost.
    fileParallelism: false,
    testTimeout: 15000,
    setupFiles: ["./src/test-helpers/setup.ts"],
  },
});

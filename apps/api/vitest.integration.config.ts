import { defineConfig } from "vitest/config";

// Opt-in suite against a real Postgres: pnpm --filter ./apps/api test:integration
// (requires TEST_DATABASE_URL). The default vitest.config.ts never includes it.
export default defineConfig({
  test: {
    environment: "node",
    include: ["test/integration/**/*.test.ts"],
    globalSetup: ["test/integration/globalSetup.ts"],
    pool: "forks",
    poolOptions: { forks: { singleFork: true } },
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 120_000,
  },
});

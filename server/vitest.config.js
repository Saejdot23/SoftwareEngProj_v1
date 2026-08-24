import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    environment: "node",
    // Each test file spins up its own ephemeral MongoMemoryServer via
    // src/config/db.js. Forks keep the native mongod handles cleanly separated
    // between files.
    pool: "forks",
    // The first run on a clean machine (or CI cache miss) downloads a mongod
    // binary before any hook can finish.
    testTimeout: 30_000,
    hookTimeout: 120_000,
    include: ["src/**/*.test.js"],
  },
});

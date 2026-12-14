import { resolve } from "node:path";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@hermes365/contracts": resolve(__dirname, "packages/contracts/src/index.ts"),
      "@hermes365/persistence": resolve(__dirname, "packages/persistence/src/index.ts"),
      "@hermes365/auth": resolve(__dirname, "packages/auth/src/index.ts"),
      "@hermes365/hermes-client": resolve(__dirname, "packages/hermes-client/src/index.ts"),
      "@hermes365/microsoft-graph": resolve(__dirname, "packages/microsoft-graph/src/index.ts"),
      "@hermes365/project-management": resolve(__dirname, "packages/project-management/src/index.ts"),
      "@hermes365/teams-adapter": resolve(__dirname, "packages/teams-adapter/src/index.ts"),
      "@hermes365/ui": resolve(__dirname, "packages/ui/src/index.ts"),
      jose: resolve(__dirname, "packages/auth/node_modules/jose"),
    },
  },
  test: {
    environment: "node",
    include: ["packages/**/src/**/*.test.ts", "services/**/src/**/*.test.ts", "tests/**/*.test.ts"],
    globals: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});

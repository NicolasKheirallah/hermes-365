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
      react: resolve(__dirname, "apps/web/node_modules/react"),
      "react-dom": resolve(__dirname, "apps/web/node_modules/react-dom"),
      "react/jsx-runtime": resolve(__dirname, "apps/web/node_modules/react/jsx-runtime.js"),
      "react/jsx-dev-runtime": resolve(
        __dirname,
        "apps/web/node_modules/react/jsx-dev-runtime.js"
      ),
    },
  },
  test: {
    coverage: {
      provider: "v8",
      reporter: ["text-summary"],
      thresholds: {
        // Global ratchet (measured 61.3/54.0/59.8/63.2 at Round-48 raise;
        // 59.0/52.1/56.8/61.0 at Round-60 raise;
        // 54.4/46.2/50.2/55.9 at Round-19; originally 48.6/40.7/47.3/50.1).
        statements: 57,
        branches: 50,
        functions: 55,
        lines: 59,
        // Per-package floors, each ~4pts below the measured actual
        // (Round-60 re-measure, lines/branches): auth 92.5/75.9, contracts
        // 100/100, hermes-client 82.6/57.6, microsoft-graph 84.6/63.4,
        // persistence 87.8/69.3, project-management 65.3/54.4,
        // teams-adapter 69.2/53.7, ui 68.1/48.1, integration 46.3/40.8.
        // (Round-19 floors kept where they were already within 4pts:
        // persistence, contracts.)
        // apps/web floor from Round audit re-measure (audit TEST-3): web code
        // is exercised mainly via Playwright fixtures, so unit coverage is
        // incidental — the floor ratchets that incidental base instead of
        // leaving the largest surface unfloored.
        "apps/web/**": { statements: 18, branches: 17, functions: 9, lines: 20 },
        "packages/auth/**": { statements: 88, branches: 71, functions: 96, lines: 88 },
        "packages/contracts/**": { statements: 95, branches: 95, functions: 95, lines: 95 },
        "packages/hermes-client/**": { statements: 71, branches: 53, functions: 66, lines: 78 },
        "packages/microsoft-graph/**": { statements: 75, branches: 59, functions: 63, lines: 80 },
        "packages/persistence/**": { statements: 82, branches: 65, functions: 84, lines: 84 },
        "packages/project-management/**": { statements: 58, branches: 50, functions: 56, lines: 61 },
        "packages/teams-adapter/**": { statements: 63, branches: 49, functions: 69, lines: 65 },
        "packages/ui/**": { statements: 62, branches: 44, functions: 62, lines: 64 },
        // Raised at audit re-measure (statements/branches/functions/lines
        // 51.7/44.7/54.0/52.6 measured; floors ~4pts below).
        "services/integration/**": { statements: 47, branches: 40, functions: 50, lines: 48 },
      },
    },
    environment: "node",
    include: [
      "packages/**/src/**/*.test.ts",
      "services/**/src/**/*.test.ts",
      "tests/**/*.test.ts",
      "tests/**/*.test.tsx",
    ],
    globals: false,
    testTimeout: 15000,
    hookTimeout: 15000,
  },
});

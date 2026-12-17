import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "jsdom", include: [process.env.QTRADE_TESTNET === "1" ? "tools/tests/testnet-smoke.test.ts" : "tools/tests/production-smoke.test.ts"], testTimeout: 15000, restoreMocks: true } });

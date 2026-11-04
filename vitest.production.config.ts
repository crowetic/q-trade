import { defineConfig } from "vitest/config";
export default defineConfig({ test: { environment: "jsdom", include: ["tools/tests/production-smoke.test.ts"], testTimeout: 15000, restoreMocks: true } });

import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react()
  ],
  
    base: "",
    build: {
      assetsInlineLimit(file) {
        // Keep coin icons in the app bundle, ready before the first dropdown open.
        const normalized = file.replace(/\\/g, "/");
        if (/\/src\/assets\/img\/(?:arrr|btc|dgb|doge|ltc|qort|rvn)\.png$/.test(normalized)) return true;
      },
      rollupOptions: {
        output: {
          manualChunks(id) {
            // Keep shared React/CommonJS helpers together; separating them can create an initialization cycle.
            if (id.includes("/ag-grid-")) return "trade-grid";
            if (id.includes("node_modules") || id.includes("commonjsHelpers")) return "vendor";
          },
        },
      },
    },
})

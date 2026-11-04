import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react()
  ],
  
    base: "",
    build: {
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

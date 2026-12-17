import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    // Select a separate entry at build time. No order or signing code is
    // imported into the read-only stagenet application.
    mode === 'trading-next' && {
      name: 'trading-testnet',
      transformIndexHtml: {
        order: 'pre',
        handler(html) {
          const entry = '<script type="module" src="/src/main.tsx"></script>'
          const title = '<title>Q-Trade</title>'
          if (html.split(entry).length !== 2 || html.split(title).length !== 2 ||
              html.match(/<script\b/gi)?.length !== 1)
            throw new Error('Unexpected Q-Trade entry. Refusing testnet build.')
          return html.replace(entry, '<script type="module" src="/src/testnet/main.tsx"></script>')
            .replace(title, '<title>Q-Trade · Testnet</title>')
            .replace('<link rel="manifest" href="/manifest.json" />', '')
        }
      }
    }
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
}))

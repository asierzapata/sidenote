import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react()],
  server: {
    port: 5173,
    // The Rust server owns the API. In development Vite serves the app and forwards /api.
    // SIDENOTE_API points it at another server, such as the isolated one scripts/verify-stack.sh runs.
    proxy: {
      '/api':
        (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
          ?.SIDENOTE_API ?? 'http://127.0.0.1:3000',
    },
  },
  build: {
    // Keep every script external, so the server's CSP needs no exceptions.
    modulePreload: { polyfill: false },
    assetsInlineLimit: 0,
  },
})

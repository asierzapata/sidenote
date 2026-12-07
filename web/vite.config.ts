import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import type { Plugin } from 'vite'

// Each build gets an id, compiled into the app and written to /version.json, so an open
// window can tell that the server now serves a newer build (see src/lib/update.ts).
const build = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`

const versionFile: Plugin = {
  name: 'sidenote-version',
  apply: 'build',
  generateBundle() {
    this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ build }) })
  },
}

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), versionFile],
  define: { __SIDENOTE_BUILD__: JSON.stringify(build) },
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

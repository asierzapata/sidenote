/// <reference types="vitest/config" />
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import { tanstackRouter } from '@tanstack/router-plugin/vite'
import type { Plugin } from 'vite'
import { storybookTest } from '@storybook/addon-vitest/vitest-plugin'
import { playwright } from '@vitest/browser-playwright'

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

// public/sw.js is copied as is; this gives each build its own copy that names the build and
// every file the app shell needs, so the worker saves them and the browser sees it changed.
const workerFile: Plugin = {
  name: 'sidenote-worker',
  apply: 'build',
  writeBundle(options, bundle) {
    const file = join(options.dir ?? 'dist', 'sw.js')
    const files = Object.keys(bundle)
      .filter((name) => name !== 'version.json')
      .map((name) => `/${name}`)
    const list = ['/manifest.webmanifest', '/icon.svg', '/icon-192.png', '/icon-512.png', '/apple-touch-icon.png', ...files]
    const source = readFileSync(file, 'utf8')
      .replace(/'__BUILD__'/, JSON.stringify(build))
      .replace(/'__PRECACHE__'/, list.map((p) => JSON.stringify(p)).join(', '))
    writeFileSync(file, source)
  },
}

// Story screenshots are compared only on macOS, where every reference in .storybook/screenshots
// was recorded: the app's fonts are system stacks, so Linux Chromium renders other glyphs and no
// one reference fits both. Elsewhere stories still render and pass axe, and nothing is written.
const platform = (globalThis as { process?: { platform?: string } }).process?.platform
const compareScreenshots = platform === 'darwin'

export default defineConfig({
  plugins: [tanstackRouter({ target: 'react', autoCodeSplitting: true }), react(), versionFile, workerFile],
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
  test: {
    projects: [
      {
        extends: true,
        plugins: [
          // Every story is a test: it renders, runs its play function and the a11y checks.
          storybookTest({ configDir: join(import.meta.dirname, '.storybook') }),
        ],
        test: {
          name: 'storybook',
          // server.host exposes the dev server to phones, which turns off Vitest's file
          // writes; the test browser stays on this machine, so it may write screenshots.
          api: { host: '127.0.0.1', allowWrite: true },
          provide: { compareScreenshots },
          browser: {
            enabled: true,
            headless: true,
            provider: playwright({}),
            expect: {
              toMatchScreenshot: {
                resolveScreenshotPath: ({ arg, ext, root }) => join(root, '.storybook/screenshots', `${arg}${ext}`),
              },
            },
            // Contrast is checked in both themes: tokens.css follows prefers-color-scheme.
            instances: [
              { browser: 'chromium', name: 'light' },
              { browser: 'chromium', name: 'dark', provider: playwright({ contextOptions: { colorScheme: 'dark' } }) },
            ],
          },
        },
      },
    ],
  },
})

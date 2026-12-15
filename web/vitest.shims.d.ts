/// <reference types="@vitest/browser-playwright" />

export {}

declare module 'vitest' {
  export interface ProvidedContext {
    // Set in vite.config.ts: story screenshots are compared on macOS only.
    compareScreenshots: boolean
  }
}

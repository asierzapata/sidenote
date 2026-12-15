import { definePreview } from '@storybook/react-vite'
import addonDocs from '@storybook/addon-docs'
import addonA11y from '@storybook/addon-a11y'

// The app's own styles, in the order src/main.tsx loads them, so stories render with the
// real tokens and base rules.
import '@ui-sdk/core/web.css'
import '../src/styles/tokens.css'
import '../src/styles/base.css'

export default definePreview({
  addons: [addonDocs(), addonA11y()],
  // An accessibility violation fails the story's test, in Storybook and in verify.sh.
  parameters: { a11y: { test: 'error' } },
  tags: ['autodocs'],
  // Under Vitest, each story's final state is compared with its committed screenshot, so a
  // change to a token or a shared rule that moves a component shows up as a failing story.
  // References are macOS renders; on other platforms vite.config.ts turns the comparison off.
  async afterEach({ canvasElement, id, parameters }) {
    if (!('__vitest_browser__' in globalThis)) return
    const [{ page }, { expect, inject }] = await Promise.all([import('vitest/browser'), import('vitest')])
    if (!inject('compareScreenshots')) return
    const scheme = matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'
    // Overlays sit in a portal fixed to the viewport, outside the story's root: their stories
    // set `screenshot: 'page'` to capture the whole page instead.
    const target = parameters.screenshot === 'page' ? canvasElement.ownerDocument.body : canvasElement
    await expect.element(page.elementLocator(target)).toMatchScreenshot(`${id}--${scheme}`)
  },
  // Stories sit on the app's page colour, so components read in light and dark.
  decorators: [
    (Story) => (
      <div style={{ background: 'var(--color-surface)', color: 'var(--color-text)', padding: 'var(--space-24)' }}>
        <Story />
      </div>
    ),
  ],
})

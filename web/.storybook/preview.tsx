import { definePreview } from '@storybook/react-vite'
import addonDocs from '@storybook/addon-docs'

// The app's own styles, in the order src/main.tsx loads them, so stories render with the
// real tokens and base rules.
import '@ui-sdk/core/web.css'
import '../src/styles/tokens.css'
import '../src/styles/base.css'

export default definePreview({
  addons: [addonDocs()],
  // Stories sit on the app's page colour, so components read in light and dark.
  decorators: [
    (Story) => (
      <div style={{ background: 'var(--color-surface)', color: 'var(--color-text)', padding: 'var(--space-24)' }}>
        <Story />
      </div>
    ),
  ],
})

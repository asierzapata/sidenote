import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from './Button'

const meta = preview.meta({
  component: Button,
  args: { children: 'Save changes', onClick: fn() },
})

export const Secondary = meta.story({
  play: async ({ canvas, userEvent, args }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Save changes' }))
    await expect(args.onClick).toHaveBeenCalledOnce()
  },
})

export const Primary = meta.story({ args: { variant: 'primary', children: 'Create agent' } })

export const Quiet = meta.story({ args: { variant: 'quiet', children: 'Cancel' } })

export const Danger = meta.story({ args: { tone: 'danger', children: 'Revoke token' } })

export const QuietDanger = meta.story({ args: { variant: 'quiet', tone: 'danger', children: 'Delete' } })

export const Small = meta.story({
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-8)' }}>
      <Button {...args} size="sm">Snooze</Button>
      <Button {...args} size="sm" variant="primary">Done</Button>
      <Button {...args} size="sm" variant="quiet">Dismiss</Button>
    </div>
  ),
})

/** A control that should recede, like attach or clear: tertiary ink, the text color on hover. */
export const Muted = meta.story({
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-8)', alignItems: 'center' }}>
      <Button {...args} variant="quiet" tone="muted" size="sm" voice="label">Clear</Button>
      <Button {...args} variant="quiet" tone="muted" size="sm" iconOnly aria-label="Attach image">
        <Plus />
      </Button>
    </div>
  ),
})

/** On a phone, row actions grow to the touch height so a thumb hits them. */
export const Touch = meta.story({
  beforeEach: async () => {
    if (!('__vitest_browser__' in globalThis)) return
    const { page } = await import('vitest/browser')
    await page.viewport(390, 844)
  },
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-8)' }}>
      <Button {...args} size="sm" touch variant="primary">Done</Button>
      <Button {...args} size="sm" touch>Snooze</Button>
      <Button {...args} size="sm" touch variant="quiet">Dismiss</Button>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Done' }).getBoundingClientRect().height).toBe(40)
  },
})

export const LabelVoice = meta.story({
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-8)', alignItems: 'center' }}>
      <Button {...args} variant="quiet" size="sm" voice="label">Check for updates</Button>
      <Button {...args} variant="quiet" size="sm" voice="label" tone="danger">Forget key</Button>
      <Button {...args} variant="quiet" voice="label">Open entry</Button>
    </div>
  ),
})

const Plus = () => (
  <svg width={16} height={16} viewBox="0 0 16 16" aria-hidden="true">
    <path d="M8 3v10M3 8h10" stroke="currentColor" strokeWidth={1.5} strokeLinecap="round" />
  </svg>
)

export const IconOnly = meta.story({
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-8)', alignItems: 'center' }}>
      <Button {...args} variant="quiet" iconOnly aria-label="Add">
        <Plus />
      </Button>
      <Button {...args} iconOnly aria-label="Add">
        <Plus />
      </Button>
      <Button {...args} size="sm" variant="quiet" iconOnly aria-label="Add">
        <Plus />
      </Button>
    </div>
  ),
})

/** A round button on the canvas with the floating shadow: use it over content, like a scroll-to-top. */
export const Float = meta.story({
  render: (args) => (
    <div style={{ display: 'flex', gap: 'var(--space-12)', alignItems: 'center', padding: 'var(--space-16)' }}>
      <Button {...args} variant="float" iconOnly aria-label="Add">
        <Plus />
      </Button>
      <Button {...args} variant="float" iconOnly size="sm" aria-label="Add small">
        <Plus />
      </Button>
      <Button {...args} variant="float">Jump to latest</Button>
    </div>
  ),
})

export const Disabled = meta.story({
  args: { disabled: true },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'Save changes' })).toBeDisabled()
  },
})

export const Pending = meta.story({
  args: {
    variant: 'primary',
    onClick: fn(() => new Promise<void>((resolve) => setTimeout(resolve, 1500))),
  },
  play: async ({ canvas, userEvent, args }) => {
    const button = canvas.getByRole('button', { name: 'Save changes' })
    await userEvent.click(button)
    await expect(button).toHaveAttribute('aria-busy', 'true')
    await userEvent.click(button)
    await expect(args.onClick).toHaveBeenCalledOnce()
  },
})

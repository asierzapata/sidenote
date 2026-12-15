import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Checkbox } from './Checkbox'

const meta = preview.meta({ component: Checkbox })

export const Task = meta.story({
  render: () => (
    <div style={{ display: 'flex', gap: 'var(--space-8)', alignItems: 'center' }}>
      <Checkbox aria-label="Complete Book the passport appointment" />
      <span>Book the passport appointment</span>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    const box = canvas.getByRole('checkbox', { name: 'Complete Book the passport appointment' })
    await userEvent.click(box)
    await expect(box).toBeChecked()
  },
})

export const Done = meta.story({ render: () => <Checkbox aria-label="Reopen Send Q4 numbers" defaultChecked /> })

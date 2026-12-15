import { expect, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from '../Button/Button'
import { Popover, PopoverContent, PopoverDescription, PopoverTitle, PopoverTrigger } from './Popover'

const meta = preview.meta({
  component: PopoverContent,
  decorators: [(Story) => <div style={{ minHeight: 180 }}><Story /></div>],
})

export const Anchored = meta.story({
  render: () => (
    <Popover>
      <PopoverTrigger render={<Button size="sm" />}>Reading display</PopoverTrigger>
      <PopoverContent style={{ width: 268 }}>
        <PopoverTitle className="eyebrow">Reading display</PopoverTitle>
        <PopoverDescription>Type size and line length apply to every entry you open.</PopoverDescription>
      </PopoverContent>
    </Popover>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Reading display' }))
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Reading display' })
    await expect(dialog).toHaveClass('popup')
  },
})

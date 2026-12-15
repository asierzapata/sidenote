import { expect, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Field, FieldLabel } from '../Field/Field'
import { Select, SelectContent, SelectItem, SelectTrigger } from './Select'

const cadence = [
  { value: 'hour', label: 'Every hour' },
  { value: 'day', label: 'Every day' },
  { value: 'none', label: 'Whenever it has something' },
]

const labels = [
  { value: 'any', label: 'Any label' },
  { value: 'brief', label: '#brief', count: 12 },
  { value: 'deploys', label: '#deploys', count: 3 },
]

const meta = preview.meta({ component: Select })

export const InAField = meta.story({
  render: () => (
    <div style={{ maxWidth: 320 }}>
      <Field>
        <FieldLabel>Expected cadence</FieldLabel>
        <Select items={cadence} defaultValue="day">
          <SelectTrigger />
          <SelectContent>
            {cadence.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </Field>
    </div>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    const trigger = canvas.getByRole('combobox', { name: 'Expected cadence' })
    await expect(trigger).toHaveTextContent('Every day')
    await userEvent.click(trigger)
    const list = within(canvasElement.ownerDocument.body)
    await userEvent.click(await list.findByRole('option', { name: 'Every hour' }))
    await expect(trigger).toHaveTextContent('Every hour')
  },
})

export const Filter = meta.story({
  render: () => (
    <Select items={labels} defaultValue="brief">
      <SelectTrigger size="sm" active aria-label="Filter by label" />
      <SelectContent>
        {labels.map((o) => (
          <SelectItem key={o.value} value={o.value} meta={o.count}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('combobox', { name: 'Filter by label' })).toHaveAttribute('data-active')
  },
})

export const WithIcons = meta.story({
  // Room for the open list, which the screenshot of the canvas would otherwise clip.
  decorators: [(Story) => <div style={{ minHeight: 140 }}><Story /></div>],
  render: () => (
    <Select items={[{ value: 'brief', label: 'daily-brief' }, { value: 'ci', label: 'skyframe-ci' }]} defaultValue="brief" defaultOpen>
      <SelectTrigger size="sm" aria-label="Filter by author" />
      <SelectContent>
        <SelectItem value="brief" icon={<span style={{ width: 7, height: 7, borderRadius: 999, background: '#3b6fd8' }} />}>
          daily-brief
        </SelectItem>
        <SelectItem value="ci" icon={<span style={{ width: 7, height: 7, borderRadius: 999, background: '#7a5cc4' }} />}>
          skyframe-ci
        </SelectItem>
      </SelectContent>
    </Select>
  ),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement.ownerDocument.body).findByRole('option', { name: 'daily-brief' })).toHaveAttribute('aria-selected', 'true')
  },
})

import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Property, PropertyList } from './PropertyList'

const meta = preview.meta({ component: PropertyList })

export const Facts = meta.story({
  render: () => (
    <div style={{ maxWidth: 320 }}>
      <PropertyList>
        <Property label="State" tone="needs">
          Missed a run
        </Property>
        <Property label="Last seen">3 h ago</Property>
        <Property label="Lives in">A very long connected app name that gets cut off</Property>
      </PropertyList>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByText('Missed a run')).toHaveAttribute('data-tone', 'needs')
  },
})

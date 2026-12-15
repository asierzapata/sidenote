import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Section, SectionMeta } from './Section'

const meta = preview.meta({ component: Section })

export const WithMeta = meta.story({
  render: () => (
    <div style={{ maxWidth: 320 }}>
      <Section title="Your tasks" meta={<SectionMeta>5 open</SectionMeta>}>
        <p style={{ margin: 0 }}>Book the passport appointment</p>
      </Section>
    </div>
  ),
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('region', { name: 'Your tasks' })).toBeInTheDocument()
  },
})

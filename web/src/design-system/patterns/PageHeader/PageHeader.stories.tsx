import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from '../../primitives/Button/Button'
import { SegmentedControl, SegmentedControlItem } from '../../primitives/SegmentedControl/SegmentedControl'
import { PageHeader, PageHeaderActions, PageHeaderLeading, PageHeaderMeta, PageHeaderTitle } from './PageHeader'

const meta = preview.meta({
  component: PageHeader,
  decorators: [(Story) => <div style={{ margin: 'calc(-1 * var(--space-24))' }}><Story /></div>],
})

export const TitleOnly = meta.story({
  args: {
    children: (
      <PageHeaderLeading>
        <PageHeaderTitle>Labels</PageHeaderTitle>
      </PageHeaderLeading>
    ),
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('heading', { level: 1, name: 'Labels' })).toBeVisible()
  },
})

export const WithMetaAndActions = meta.story({
  args: {
    children: [
      <PageHeaderLeading key="leading">
        <PageHeaderTitle>Archive</PageHeaderTitle>
        <PageHeaderMeta>14 entries</PageHeaderMeta>
      </PageHeaderLeading>,
      <PageHeaderActions key="actions">
        <SegmentedControl aria-label="Show" defaultValue="all">
          <SegmentedControlItem value="all">All</SegmentedControlItem>
          <SegmentedControlItem value="open">Open tasks</SegmentedControlItem>
        </SegmentedControl>
        <Button variant="primary" size="sm">New</Button>
      </PageHeaderActions>,
    ],
  },
})

export const LongTitleTruncates = meta.story({
  decorators: [(Story) => <div style={{ width: 360 }}><Story /></div>],
  args: {
    children: [
      <PageHeaderLeading key="leading">
        <PageHeaderTitle>Wednesday, 9 December 2026</PageHeaderTitle>
        <PageHeaderMeta>3 asking · 2 overdue · 11 read</PageHeaderMeta>
      </PageHeaderLeading>,
      <PageHeaderActions key="actions">
        <Button variant="primary" size="sm">New</Button>
      </PageHeaderActions>,
    ],
  },
  play: async ({ canvas }) => {
    await expect(canvas.getByRole('button', { name: 'New' })).toBeVisible()
  },
})

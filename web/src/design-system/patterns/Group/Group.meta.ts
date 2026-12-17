import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'Group',
  kind: 'pattern',
  use: 'An inset list of rows on a gray fill (`Group`, with an optional `label` caption above and `footnote` below). Each `GroupRow` has a `lead` icon or mark, a `title`, a `description`, then a `value`, a `control` such as a Switch, or a chevron. `href`, `render` or `onClick` makes a row a link or a button. Hairlines between rows start at the text.',
  whenNotToUse: [
    { when: 'Rows that open an entry in a feed or a list beside a pane', why: 'Those need selection state and the feed rhythm, not a fill.', instead: '`ListRow`' },
    { when: 'Facts in a narrow side column, with no icons or controls', why: 'A fill is too heavy for a few label and value lines. Group is the heavier cousin of `PropertyList`: use it when rows carry icons, controls or links, or sit alone on a settings page.', instead: '`PropertyList` inside a `Section`' },
    { when: 'Fields the person types into', why: 'A Group row holds one value or control, not a labelled input with a hint and an error.', instead: '`Form` with `Field`' },
  ],
  restyle: {
    Group: ['layout', 'motion', 'container'],
    GroupRow: ['layout', 'motion'],
  },
  example: '<Group label="Schedule" footnote="Runs in your time zone."><GroupRow lead={<AgentMark color="blue" />} title="Daily brief" description="Every day at 7:00" value="On" href="/agents/brief" /></Group>',
} satisfies ComponentMeta

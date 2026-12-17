import { expect, fn } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { AgentMark } from '../../primitives/AgentMark/AgentMark'
import { Avatar } from '../../primitives/Avatar/Avatar'
import { Switch } from '../../primitives/Switch/Switch'
import { Group, GroupRow } from './Group'

const meta = preview.meta({ component: Group })

const frame = { maxWidth: 420 } as const

export const Settings = meta.story({
  render: () => (
    <div style={frame}>
      <Group label="Daily brief" footnote="Runs in your time zone. Changes apply from the next run.">
        <GroupRow lead={<AgentMark color="blue" shape="squircle" />} title="Agent" value="Daily brief" href="#agent" />
        <GroupRow title="Cadence" description="How often it posts" value="Every day" href="#cadence" />
        <GroupRow title="Sunday summary" control={<Switch aria-label="Sunday summary" defaultChecked />} />
        <GroupRow title="Delete agent" tone="danger" onClick={() => {}} />
      </Group>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('list', { name: 'Daily brief' })).toBeInTheDocument()
    const toggle = canvas.getByRole('switch', { name: 'Sunday summary' })
    await userEvent.click(toggle)
    await expect(toggle).not.toBeChecked()
  },
})

export const RowKinds = meta.story({
  render: () => (
    <div style={frame}>
      <Group label="Rows">
        <GroupRow lead={<Avatar name="Asier Zapata" />} title="Static row" description="Not a link, not a button" value="Owner" />
        <GroupRow lead={<AgentMark color="green" shape="drop" />} title="Link row" href="#link" />
        <GroupRow lead={<AgentMark color="pink" shape="cloud" />} title="Button row" onClick={fn()} chevron />
        <GroupRow title="Disabled row" onClick={fn()} disabled value="Off" />
      </Group>
    </div>
  ),
  play: async ({ canvas, userEvent }) => {
    await expect(canvas.getByRole('link', { name: /Link row/ })).toHaveAttribute('href', '#link')
    await expect(canvas.getByRole('button', { name: /Button row/ })).toBeInTheDocument()
    await expect(canvas.getByRole('button', { name: /Disabled row/ })).toBeDisabled()
    await userEvent.tab()
    await expect(canvas.getByRole('link', { name: /Link row/ })).toHaveFocus()
  },
})

export const WithoutCaption = meta.story({
  render: () => (
    <div style={frame}>
      <Group>
        <GroupRow title="Notifications" value="On" href="#n" />
        <GroupRow title="Appearance" value="System" href="#a" />
      </Group>
    </div>
  ),
})

export const WorstCase = meta.story({
  render: () => (
    <div style={{ maxWidth: 320 }}>
      <Group
        label="A caption that is long enough that it has to wrap onto a second line on a phone"
        footnote="A footnote that goes on and on, explaining several things the person should know before they change this setting."
      >
        <GroupRow
          lead={<AgentMark color="purple" shape="blob" />}
          title="An agent name that is very long indeed and keeps going Antidisestablishmentarianism"
          description="A description that is just as long, to see how two lines of small text wrap beside a value and a chevron"
          value="A value that is far too long to fit"
          href="#long"
        />
        <GroupRow title="Unbreakable-value-row" value="averyveryveryverylongunbrokenvalue@example.com" onClick={fn()} />
        <GroupRow lead={<AgentMark color="gray" />} title="No data" value={null} />
      </Group>
    </div>
  ),
})

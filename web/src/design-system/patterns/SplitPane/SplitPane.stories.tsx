import preview from '../../../../.storybook/preview'
import { Button } from '../../primitives/Button/Button'
import { Eyebrow } from '../../primitives/Eyebrow/Eyebrow'
import { Group, GroupRow } from '../Group/Group'
import { Property, PropertyList } from '../PropertyList/PropertyList'
import { PaneHeader, PaneLede, PaneSection, SplitPane, SplitPaneInspector, SplitPaneList } from './SplitPane'

const meta = preview.meta({
  component: SplitPane,
  parameters: { layout: 'fullscreen' },
  decorators: [(Story) => <div style={{ height: 360, display: 'flex' }}><Story /></div>],
})

/** The inspector is flat, so a Group inside it keeps its own fill. */
export const ListAndInspector = meta.story({
  render: () => (
    <SplitPane>
      <SplitPaneList aria-label="Agents">
        <p style={{ margin: 'var(--space-20)' }}>daily-brief</p>
      </SplitPaneList>
      <SplitPaneInspector aria-label="Agent details">
        <PaneSection>
          <PaneHeader title="daily-brief" actions={<Button size="sm" variant="quiet">View entries</Button>} />
          <PropertyList>
            <Property label="State">Checking in</Property>
            <Property label="Last seen">12 min ago</Property>
          </PropertyList>
          <PaneLede>Posts a summary of the day every morning at 08:00.</PaneLede>
          <Group label="Schedule">
            <GroupRow title="Runs at" value="08:00" />
            <GroupRow title="Time zone" value="Local" />
          </Group>
        </PaneSection>
      </SplitPaneInspector>
    </SplitPane>
  ),
})

export const Creating = meta.story({
  render: () => (
    <SplitPaneInspector aria-label="New agent" style={{ width: 360 }}>
      <PaneSection>
        <PaneHeader overline={<Eyebrow>New correspondent</Eyebrow>} title="Create agent" actions={<Button variant="quiet">Cancel</Button>} />
        <PaneLede>An agent on your machine posts with its own token.</PaneLede>
      </PaneSection>
    </SplitPaneInspector>
  ),
})

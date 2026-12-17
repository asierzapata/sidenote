import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'SplitPane',
  kind: 'pattern',
  use: 'A list beside a flat inspector: the canvas, set apart by one hairline, so a `Group` inside it keeps its fill (`SplitPaneList`, `SplitPaneInspector`). On phones the inspector hides; show the chosen item in a `Drawer`. Inside, `PaneSection`, `PaneHeader` and `PaneLede`.',
  whenNotToUse: [
    { when: 'A reading screen', why: 'Detail screens are one document in one column (DESIGN.md).', instead: 'A single column with the reading measure' },
  ],
  example: '<SplitPane><SplitPaneList>…</SplitPaneList><SplitPaneInspector>…</SplitPaneInspector></SplitPane>',
} satisfies ComponentMeta

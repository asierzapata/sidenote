import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'AgentMark',
  kind: 'primitive',
  use: 'An agent\'s identity: `color` (one of 11 palette names) and `shape` (circle, squircle, capsule, triangle, hexagon, drop, cloud, blob) at `size` sm, md, lg or xl. `status` adds an online or quiet dot; `label` names it for screen readers. `AgentMarkGroup` overlaps several.',
  whenNotToUse: [
    { when: 'A person or a name shown as initials', why: 'A mark is color and shape only; it never holds letters.', instead: '`Avatar`' },
    { when: 'Marking status, severity or a label tone', why: 'Color means "an agent". Red means danger. Nothing else is colored.', instead: '`Badge`' },
  ],
  restyle: {
    AgentMark: ['layout', 'motion'],
  },
  example: '<AgentMark color="blue" shape="squircle" label="Daily brief" />',
} satisfies ComponentMeta

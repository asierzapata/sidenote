import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'SegmentedControl',
  kind: 'primitive',
  use: 'Picking one of a few views or filters that apply at once (`SegmentedControlItem` for each): a pill track on a fill, the checked item a strong-fill pill.',
  whenNotToUse: [
    { when: 'More than about five options, or options that grow with data', why: 'The thumb row overflows and stops reading as one choice.', instead: '`Select`' },
  ],
  example: '<SegmentedControl aria-label="View" value={view} onValueChange={pickView}>…</SegmentedControl>',
} satisfies ComponentMeta

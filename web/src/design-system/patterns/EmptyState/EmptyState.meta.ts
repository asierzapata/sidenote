import type { ComponentMeta } from '../../meta'

export const meta = {
  component: 'EmptyState',
  kind: 'pattern',
  use: 'What an empty pane says: what is missing, why, and the way out.',
  whenNotToUse: [
    { when: 'Loading or an error', why: 'An empty state says there is nothing; while loading that isn\'t known yet.', instead: 'A skeleton or the error\'s own message' },
  ],
  example: '<EmptyState title="No agents yet" action={<Button onClick={openCreate}>New agent</Button>}>…</EmptyState>',
} satisfies ComponentMeta

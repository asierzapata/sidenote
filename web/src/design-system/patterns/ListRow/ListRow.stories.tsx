import { useState } from 'react'
import { expect } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { List, ListItem, ListRow, ListRowBody, ListRowDescription, ListRowTitle, ListRowTop } from './ListRow'

const rows = [
  { id: 'brief', gutter: '2m', title: 'daily-brief', description: 'Every morning · last seen 2 minutes ago' },
  { id: 'monitor', gutter: '1h', title: 'prod-monitor', description: 'Every hour · last seen an hour ago' },
  { id: 'triage', gutter: '3d', title: 'inbox-triage-with-a-name-long-enough-to-cut', description: 'Every day · last seen three days ago, which is longer than it should have been' },
]

function Roster({ initial }: { initial?: string }) {
  const [selected, setSelected] = useState(initial)
  return (
    <List style={{ maxWidth: 520 }}>
      {rows.map((r) => (
        <ListItem key={r.id}>
          <ListRow selected={selected === r.id} onClick={() => setSelected(r.id)}>
            <span style={{ font: 'var(--type-data)', color: 'var(--color-text-tertiary)' }}>{r.gutter}</span>
            <ListRowBody>
              <ListRowTop>
                <ListRowTitle>{r.title}</ListRowTitle>
              </ListRowTop>
              <ListRowDescription>{r.description}</ListRowDescription>
            </ListRowBody>
          </ListRow>
        </ListItem>
      ))}
    </List>
  )
}

const meta = preview.meta({ component: ListRow })

export const Default = meta.story({ render: () => <Roster /> })

export const Selected = meta.story({ render: () => <Roster initial="monitor" /> })

export const SelectOnClick = meta.story({
  render: () => <Roster />,
  play: async ({ canvas, userEvent }) => {
    const row = canvas.getByRole('button', { name: /prod-monitor/ })
    await userEvent.click(row)
    await expect(row).toHaveAttribute('data-selected')
    await expect(canvas.getByRole('button', { name: /daily-brief/ })).not.toHaveAttribute('data-selected')
  },
})

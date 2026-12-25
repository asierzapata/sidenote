import { useState } from 'react'
import { expect, fn } from 'storybook/test'

import preview from '../../.storybook/preview'
import '../styles/agents.css'
import { Button } from '../design-system/primitives/Button/Button'
import { ConnectionsHeader, type ConnectionsView } from './ConnectionsHeader'

const meta = preview.meta({ component: ConnectionsHeader, args: { view: 'agents', onView: fn() } })

export const Agents = meta.story({
  render: (args) => {
    const [view, setView] = useState<ConnectionsView>(args.view)
    return (
      <ConnectionsHeader
        view={view}
        onView={(next) => {
          args.onView(next)
          setView(next)
        }}
      >
        <Button variant="primary" size="sm">
          New agent
        </Button>
      </ConnectionsHeader>
    )
  },
  play: async ({ args, canvas, userEvent }) => {
    await userEvent.click(canvas.getByRole('radio', { name: 'Destinations' }))
    await expect(args.onView).toHaveBeenCalledWith('destinations')
    await expect(canvas.getByRole('radio', { name: 'Destinations' })).toBeChecked()
  },
})

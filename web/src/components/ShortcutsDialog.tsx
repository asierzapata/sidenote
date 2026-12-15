import { Dialog, DialogBackdrop, DialogClose, DialogContent, DialogTitle } from '@ui-sdk/react/dialog'

import { Close } from '../design-system/icons/Icons'
import { Button } from '../design-system/primitives/Button/Button'

interface ShortcutRow {
  keys: string[]
  label: string
}

interface ShortcutGroup {
  title: string
  items: ShortcutRow[]
}

const GROUPS: ShortcutGroup[] = [
  {
    title: 'Global',
    items: [
      { keys: ['⌘K', '/'], label: 'Open command palette' },
      { keys: ['?'], label: 'Keyboard shortcuts' },
    ],
  },
  {
    title: 'Today',
    items: [
      { keys: ['J', 'K'], label: 'Move selection down / up' },
      { keys: ['↵'], label: 'Open selected entry' },
      { keys: ['N'], label: 'Quick capture' },
      { keys: ['U'], label: 'Toggle read / unread' },
      { keys: ['S'], label: 'Snooze selected ask' },
      { keys: ['D'], label: 'Dismiss selected ask' },
    ],
  },
  {
    title: 'Reader',
    items: [
      { keys: ['J', 'K'], label: 'Next / previous entry in list' },
      { keys: ['Esc', 'U'], label: 'Back to previous view' },
      { keys: ['E'], label: 'Edit title and body' },
      { keys: ['D'], label: 'Toggle done / dismiss ask' },
      { keys: ['S'], label: 'Snooze' },
      { keys: ['L'], label: 'Edit labels' },
      { keys: ['F'], label: 'Flag: needs you' },
      { keys: ['N'], label: 'Margin note (or quote selection)' },
      { keys: ['O'], label: 'Outline' },
      { keys: ['H'], label: 'History' },
      { keys: ['[', ']'], label: 'Previous / next change' },
    ],
  },
  {
    title: 'Days',
    items: [
      { keys: ['←', '→'], label: 'Previous / next day' },
      { keys: ['T'], label: 'Jump to today' },
    ],
  },
]

export function ShortcutsDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange} presentation="auto">
      <DialogBackdrop className="cp-backdrop" />
      <DialogContent className="sc-dialog">
        <div className="sc-head">
          <DialogTitle className="sc-title">Keyboard shortcuts</DialogTitle>
          <DialogClose className="cp-close" render={<Button variant="quiet" size="sm" iconOnly />} aria-label="Close shortcuts">
            <Close size={14} />
          </DialogClose>
        </div>

        <div className="sc-body">
          {GROUPS.map((group) => (
            <section key={group.title} className="sc-group">
              <h2 className="sc-group-title">{group.title}</h2>
              <ul className="sc-list">
                {group.items.map((item) => (
                  <li key={item.label} className="sc-row">
                    <span className="sc-label">{item.label}</span>
                    <span className="sc-keys">
                      {item.keys.map((k) => (
                        <kbd key={k} className="sc-kbd">
                          {k}
                        </kbd>
                      ))}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      </DialogContent>
    </Dialog>
  )
}

import { Button } from '../design-system/primitives/Button/Button'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuTrigger } from '../design-system/primitives/Menu/Menu'
import { Clock, MoreIcon } from '../design-system/icons/Icons'

/** For a task an agent keeps up to date: its date is the agent's, but putting it aside is mine. */
export function LaterMenu({ title, onLater, triggerClassName }: { title: string; onLater: () => void; triggerClassName?: string }) {
  return (
    <Menu presentation="auto" onAction={onLater}>
      <MenuTrigger className={triggerClassName} render={<Button variant="quiet" iconOnly />} aria-label={`Actions for ${title}`}>
        <MoreIcon size={13} />
      </MenuTrigger>
      <MenuContent align="end">
        <MenuItem value="later">
          <MenuItemIcon>
            <Clock size={13} />
          </MenuItemIcon>
          <span>Later</span>
        </MenuItem>
      </MenuContent>
    </Menu>
  )
}

import { expect, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { MoreIcon, Pencil, TrashIcon } from '../../icons/Icons'
import { Button } from '../Button/Button'
import { Menu, MenuContent, MenuItem, MenuItemIcon, MenuSeparator, MenuTrigger } from './Menu'

const meta = preview.meta({
  component: MenuContent,
  decorators: [(Story) => <div style={{ minHeight: 200, display: 'flex', justifyContent: 'flex-end' }}><Story /></div>],
})

export const Actions = meta.story({
  render: () => (
    <Menu defaultOpen>
      <MenuTrigger render={<Button variant="quiet" iconOnly />} aria-label="More actions">
        <MoreIcon size={15} />
      </MenuTrigger>
      <MenuContent align="end">
        <MenuItem value="edit">
          <MenuItemIcon>
            <Pencil size={14} />
          </MenuItemIcon>
          <span>Edit title and text</span>
        </MenuItem>
        <MenuItem value="flag">Flag: needs you</MenuItem>
        <MenuSeparator />
        <MenuItem value="delete" destructive>
          <MenuItemIcon>
            <TrashIcon size={14} />
          </MenuItemIcon>
          <span>Delete entry</span>
        </MenuItem>
      </MenuContent>
    </Menu>
  ),
  play: async ({ canvasElement }) => {
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByRole('menuitem', { name: 'Delete entry' })).toHaveAttribute('data-destructive')
  },
})

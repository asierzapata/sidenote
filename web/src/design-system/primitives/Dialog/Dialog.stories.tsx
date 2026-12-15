import { expect, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Button } from '../Button/Button'
import { AlertDialog, AlertDialogActions, AlertDialogBackdrop, AlertDialogClose, AlertDialogContent, AlertDialogDescription, AlertDialogTitle } from './AlertDialog'
import { Dialog, DialogBackdrop, DialogCloseButton, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from './Dialog'

const meta = preview.meta({
  component: DialogContent,
  parameters: { layout: 'fullscreen', screenshot: 'page' },
})

export const Panel = meta.story({
  render: () => (
    <Dialog>
      <DialogTrigger render={<Button />}>Keyboard shortcuts</DialogTrigger>
      <DialogBackdrop />
      <DialogContent>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <DialogTitle>Keyboard shortcuts</DialogTitle>
          <DialogCloseButton />
        </div>
        <DialogDescription>Press ? anywhere to open this list.</DialogDescription>
      </DialogContent>
    </Dialog>
  ),
  play: async ({ canvas, canvasElement, userEvent }) => {
    await userEvent.click(canvas.getByRole('button', { name: 'Keyboard shortcuts' }))
    const body = within(canvasElement.ownerDocument.body)
    const dialog = await body.findByRole('dialog', { name: 'Keyboard shortcuts' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Close' }))
    await expect(body.queryByRole('dialog')).not.toBeInTheDocument()
  },
})

export const Confirm = meta.story({
  render: () => (
    <AlertDialog defaultOpen>
      <AlertDialogBackdrop />
      <AlertDialogContent>
        <AlertDialogTitle>Revoke Deploy watcher?</AlertDialogTitle>
        <AlertDialogDescription>Its token stops working immediately. Entries it already wrote stay in Sidenote.</AlertDialogDescription>
        <AlertDialogActions>
          <AlertDialogClose render={<Button variant="quiet" size="sm" />}>Cancel</AlertDialogClose>
          <AlertDialogClose render={<Button size="sm" tone="danger" />}>Revoke</AlertDialogClose>
        </AlertDialogActions>
      </AlertDialogContent>
    </AlertDialog>
  ),
  play: async ({ canvasElement }) => {
    const dialog = await within(canvasElement.ownerDocument.body).findByRole('alertdialog', { name: 'Revoke Deploy watcher?' })
    await expect(within(dialog).getByRole('button', { name: 'Revoke' })).toBeEnabled()
  },
})

import { expect, within } from 'storybook/test'
import preview from '../../../../.storybook/preview'
import { Drawer, DrawerBackdrop, DrawerBody, DrawerCloseButton, DrawerContent, DrawerDescription, DrawerHeader, DrawerTitle } from './Drawer'

const meta = preview.meta({
  component: DrawerContent,
  parameters: { layout: 'fullscreen', screenshot: 'page' },
})

function Example({ side }: { side: 'bottom' | 'right' }) {
  return (
    <Drawer side={side} defaultOpen>
      <DrawerBackdrop />
      <DrawerContent initialFocus="content">
        <DrawerHeader>
          <DrawerTitle>Deploy watcher</DrawerTitle>
          <DrawerDescription className="visually-hidden">Configure the agent</DrawerDescription>
          <DrawerCloseButton />
        </DrawerHeader>
        <DrawerBody>
          <p style={{ margin: 0 }}>Posts a note after every production deploy.</p>
        </DrawerBody>
      </DrawerContent>
    </Drawer>
  )
}

export const Sheet = meta.story({
  render: () => <Example side="bottom" />,
  play: async ({ canvasElement }) => {
    const sheet = await within(canvasElement.ownerDocument.body).findByRole('dialog', { name: 'Deploy watcher' })
    await expect(sheet).toHaveAttribute('data-side', 'bottom')
  },
})

export const Side = meta.story({ render: () => <Example side="right" /> })

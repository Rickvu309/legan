import { Input } from '../../components/forms/Input/Input.jsx'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { Dialog } from './Dialog.jsx'
import { openDialog } from '../OverlayHost/OverlayHost.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

const open = onSave => openDialog(close => (
  <Dialog title="Save view" onClose={close} width={440} footer={<><Button kind="ghost" onClick={close}>Cancel</Button><Button kind="primary" onClick={() => { onSave(); close() }}>Save</Button></>}>
    <div className="dialog-body"><Input autoFocus placeholder="View name" /></div>
  </Dialog>
))

export default {
  title: 'Organisms/Overlays/Dialog',
  id: 'overlays-dialog',
  component: Dialog,
  args: { onSave: fn() },
  render: args => <Button onClick={() => open(args.onSave)}>Open dialog</Button>,
  parameters: { docs: { description: { component: 'Opened with openDialog(close => <Dialog …/>). Focus goes to the first field and returns to the trigger on close. Esc or a click on the scrim closes it.' } } },
}

export const Playground = {}
export const SaveView = {}
export const EscCloses = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open dialog' }))
    await expect(await screen.findByRole('dialog', { name: 'Save view' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save view' })).not.toBeInTheDocument())
  },
}

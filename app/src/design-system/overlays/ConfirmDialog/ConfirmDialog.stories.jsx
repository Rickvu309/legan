import { useState } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Stack } from '../../components/primitives/Stack/Stack.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import { ConfirmDialog, confirmDialog } from './ConfirmDialog.jsx'

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))

function DeleteTemplate({ trigger, delay, fails, onConfirm, ...args }) {
  const [result, setResult] = useState('')
  async function open() {
    const confirmed = await confirmDialog({
      ...args,
      onConfirm: async () => {
        onConfirm()
        if (delay) await wait(delay)
        if (fails) throw new Error('3 drafts still use this template. Move them to another template, then delete it.')
      },
    })
    setResult(confirmed ? 'Confirmed' : 'Kept')
  }
  return (
    <Stack align="center" gap={3}>
      <Button kind={args.danger ? 'danger' : 'secondary'} onClick={open}>{trigger}</Button>
      <Text role="status" tone="muted">{result || 'Nothing changed yet'}</Text>
    </Stack>
  )
}

export default {
  title: 'Organisms/Overlays/Confirm dialog',
  id: 'overlays-confirm-dialog',
  component: ConfirmDialog,
  args: {
    trigger: 'Archive project',
    title: 'Archive Q1 launch?',
    body: 'The project leaves the sidebar and project lists. You can restore it from the Archived view.',
    confirm: 'Archive',
    cancel: 'Cancel',
    danger: false,
    width: 440,
    delay: 0,
    fails: false,
    onConfirm: fn(),
  },
  argTypes: {
    title: { control: 'text' },
    body: { control: 'text', table: { type: { summary: 'ReactNode' } }, description: 'Consequence of the action. Children work too.' },
    confirm: { control: 'text', description: 'Label of the confirming action. Name the action, such as Delete template.' },
    cancel: { control: 'text' },
    danger: { control: 'boolean', description: 'Red confirm button, alertdialog role and initial focus on Cancel.' },
    width: { control: { type: 'range', min: 320, max: 640, step: 20 } },
    onConfirm: { control: false, description: 'Runs on confirm. Return a promise to show a pending button and keep the dialog open until it settles. A rejection shows its message and keeps the dialog open.' },
    onClose: { control: false, description: 'Called with true after confirming or false after cancelling.' },
    top: { control: 'number' },
    trigger: { name: 'Trigger label', table: { category: 'Example' } },
    delay: { name: 'Confirm takes (ms)', control: { type: 'range', min: 0, max: 3000, step: 100 }, table: { category: 'Example' } },
    fails: { name: 'Confirm fails', control: 'boolean', table: { category: 'Example' } },
  },
  parameters: { docs: { description: { component: 'Ask before an action that is hard to undo. Call confirmDialog(options) from any handler: it resolves to true or false. Enter confirms, Command or Control with Enter confirms from any control, and Escape cancels.' } } },
  render: args => <DeleteTemplate {...args} />,
}

export const Playground = {}

export const Default = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Archive project' }))
    const dialog = await screen.findByRole('dialog', { name: 'Archive Q1 launch?' })
    await expect(dialog).toHaveAccessibleDescription(/leaves the sidebar/)
    await expect(screen.getByRole('button', { name: 'Archive' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('Confirmed'))
    await expect(args.onConfirm).toHaveBeenCalledTimes(1)
  },
}

export const Danger = {
  args: {
    trigger: 'Delete template',
    title: 'Delete “Engagement letter”?',
    body: 'Issues and drafts already made from it stay as they are.',
    confirm: 'Delete template',
    danger: true,
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Delete template' })
    await userEvent.click(trigger)
    await screen.findByRole('alertdialog', { name: 'Delete “Engagement letter”?' })
    await expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await expect(c.getByRole('status')).toHaveTextContent('Kept')
    await expect(args.onConfirm).not.toHaveBeenCalled()
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

export const Pending = {
  args: {
    trigger: 'Disconnect Gmail',
    title: 'Disconnect Gmail?',
    body: 'Legan stops reading new mail from this inbox. Messages already imported stay in their issues.',
    confirm: 'Disconnect',
    danger: true,
    delay: 1200,
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Disconnect Gmail' }))
    await screen.findByRole('alertdialog', { name: 'Disconnect Gmail?' })
    const confirm = screen.getByRole('button', { name: 'Disconnect' })
    await userEvent.click(confirm)
    await waitFor(() => expect(confirm).toHaveAttribute('aria-busy', 'true'))
    await userEvent.keyboard('{Escape}')
    await expect(screen.getByRole('alertdialog', { name: 'Disconnect Gmail?' })).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument(), { timeout: 3000 })
    await expect(c.getByRole('status')).toHaveTextContent('Confirmed')
  },
}

export const Failed = {
  args: {
    trigger: 'Delete template',
    title: 'Delete “Engagement letter”?',
    body: 'Issues and drafts already made from it stay as they are.',
    confirm: 'Delete template',
    danger: true,
    delay: 300,
    fails: true,
  },
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Delete template' }))
    const dialog = within(await screen.findByRole('alertdialog'))
    await userEvent.click(dialog.getByRole('button', { name: 'Delete template' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Move them to another template')
    const again = dialog.getByRole('button', { name: 'Delete template' })
    await expect(again).not.toHaveAttribute('aria-busy')
    await expect(again).toBeEnabled()
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Delete template' })).toHaveFocus())
  },
}

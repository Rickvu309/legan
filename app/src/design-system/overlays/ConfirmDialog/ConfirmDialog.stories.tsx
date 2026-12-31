import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { ConfirmDialog, confirmDialog, type ConfirmDialogProps } from './ConfirmDialog.tsx'

const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

interface DeleteTemplateProps extends ConfirmDialogProps {
  trigger: string
  delay: number
  fails: boolean
  onConfirm: () => void
}

function DeleteTemplate({ trigger, delay, fails, onConfirm, ...args }: DeleteTemplateProps) {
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
      <Button kind={args.tone === 'danger' ? 'danger' : 'secondary'} onClick={open}>{trigger}</Button>
      <Text role="status" tone="muted">{result || 'Nothing changed yet'}</Text>
    </Stack>
  )
}

const meta = {
  title: 'Organisms/Overlays/Confirm dialog',
  id: 'overlays-confirm-dialog',
  component: ConfirmDialog,
  args: {
    trigger: 'Archive project',
    title: 'Archive Tax alert?',
    body: 'The project leaves the sidebar and project lists. You can restore it from the Archived view.',
    confirm: 'Archive',
    cancel: 'Cancel',
    tone: 'neutral',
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
    tone: { control: 'inline-radio', options: ['neutral', 'danger'], description: 'Danger uses a red confirm button, the alertdialog role and initial focus on Cancel.' },
    afterFailure: { control: 'object', description: 'After onConfirm fails, the confirm button takes the retry label, and a second button closes the dialog as confirmed without calling onConfirm again.' },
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
} satisfies Meta<DeleteTemplateProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Default: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    c.getByRole('button', { name: 'Archive project' }).focus()
    await userEvent.keyboard('{Enter}')
    const dialog = await screen.findByRole('dialog', { name: 'Archive Tax alert?' })
    await expect(dialog).toHaveAccessibleDescription(/leaves the sidebar/)
    const confirm = within(dialog).getByRole('button', { name: 'Archive' })
    await expect(confirm).toHaveClass('btn', 'primary')
    await expect(confirm).toHaveFocus()
    await expect(await fireEvent.keyDown(confirm, { key: 'Enter', repeat: true })).toBe(false)
    await expect(args.onConfirm).not.toHaveBeenCalled()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('Confirmed'))
    await expect(args.onConfirm).toHaveBeenCalledTimes(1)
  },
}

export const Danger: Story = {
  args: {
    trigger: 'Delete template',
    title: 'Delete “Engagement letter”?',
    body: 'Issues and drafts already made from it stay as they are.',
    confirm: 'Delete template',
    tone: 'danger',
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Delete template' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('alertdialog', { name: 'Delete “Engagement letter”?' })
    await expect(within(dialog).getByRole('button', { name: 'Delete template' })).toHaveClass('btn', 'danger')
    await expect(screen.getByRole('button', { name: 'Cancel' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    await expect(c.getByRole('status')).toHaveTextContent('Kept')
    await expect(args.onConfirm).not.toHaveBeenCalled()
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}

function WhereAfterwards() {
  const [found, setFound] = useState('')
  return (
    <Stack align="center" gap={3}>
      <Button onClick={async ({ currentTarget }) => {
        await confirmDialog({ title: 'Archive Tax alert?', confirm: 'Archive', onConfirm: async () => {} })
        const open = document.querySelector('[role=dialog]') ? 'still open' : 'closed'
        setFound(`The dialog is ${open}. The button ${document.activeElement === currentTarget ? 'has' : 'doesn’t have'} the focus.`)
      }}>Archive project</Button>
      <Text role="status" tone="muted">{found}</Text>
    </Stack>
  )
}

export const ClosedBeforeTheAnswer: Story = {
  name: 'The dialog is closed when the answer arrives',
  render: () => <WhereAfterwards />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Archive project' }))
    await screen.findByRole('dialog', { name: 'Archive Tax alert?' })
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('The dialog is closed. The button has the focus.'))
  },
}

export const Pending: Story = {
  args: {
    trigger: 'Disconnect Gmail',
    title: 'Disconnect Gmail?',
    body: 'Legan stops reading new mail from this inbox. Messages already imported stay in their issues.',
    confirm: 'Disconnect',
    tone: 'danger',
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

export const Failed: Story = {
  args: {
    trigger: 'Delete template',
    title: 'Delete “Engagement letter”?',
    body: 'Issues and drafts already made from it stay as they are.',
    confirm: 'Delete template',
    tone: 'danger',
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

export const TypingVietnamese: Story = {
  args: { body: <Input aria-label="Reason" /> },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Archive project' }))
    const reason = await screen.findByRole('textbox', { name: 'Reason' })
    await userEvent.click(reason)
    fireEvent.compositionStart(reason)
    fireEvent.input(reason, { target: { value: 'Đã xong' }, isComposing: true })
    fireEvent.keyDown(reason, { key: 'Enter', isComposing: true })
    fireEvent.compositionEnd(reason, { data: 'xong' })
    await expect(args.onConfirm, 'Enter that ends a word confirms nothing').not.toHaveBeenCalled()
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Archive Tax alert?' })).toBeVisible())
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('Confirmed'))
    await expect(args.onConfirm).toHaveBeenCalledTimes(1)
  },
}

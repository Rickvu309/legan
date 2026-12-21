import { useId, useState, type FormEvent } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Field } from '../../components/forms/Field/Field.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Dialog, type DialogProps } from './Dialog.tsx'

interface SaveViewDialogProps extends DialogProps {
  onSave: (name: string) => void
  onClose: () => void
}

function SaveViewDialog({ onSave, onClose, ...args }: SaveViewDialogProps) {
  const id = useId()
  const [draft, setDraft] = useState<string | null>(null)
  const [saved, setSaved] = useState('')
  const close = () => { setDraft(null); onClose() }
  function save(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    if (!draft!.trim()) return
    setSaved(draft!.trim())
    onSave(draft!.trim())
    close()
  }
  return (
    <Stack align="center" gap={3}>
      <Button onClick={() => setDraft(saved)}>Open dialog</Button>
      {saved && <Text role="status">{saved} saved</Text>}
      {draft !== null && (
        <Dialog {...args} onClose={close} footer={<>
          <Button kind="ghost" onClick={close}>Cancel</Button>
          <Button form={id} type="submit" kind="primary" disabled={!draft.trim()}>Save</Button>
        </>}>
          <form id={id} className="dialog-body" onSubmit={save}>
            <Field label="View name" required>
              <Input autoFocus value={draft} onChange={event => setDraft(event.target.value)} />
            </Field>
          </form>
        </Dialog>
      )}
    </Stack>
  )
}

const meta = {
  title: 'Organisms/Overlays/Dialog',
  id: 'overlays-dialog',
  component: Dialog,
  args: { title: 'Save view', width: 440, onSave: fn(), onClose: fn() },
  argTypes: {
    onSave: { table: { disable: true } },
    title: { control: 'text' },
    width: { control: { type: 'range', min: 320, max: 800, step: 20 } },
    onClose: { control: false },
    children: { control: false, table: { type: { summary: 'ReactNode' } } },
    footer: { control: false, table: { type: { summary: 'ReactNode' } } },
    label: { control: false, table: { type: { summary: 'string' } }, description: 'Accessible name when there is no title.' },
    top: { control: 'number' },
    initialFocus: { control: false, table: { type: { summary: 'RefObject' } } },
  },
  render: args => <SaveViewDialog {...args} />,
} satisfies Meta<SaveViewDialogProps>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const SaveView: Story = {
  name: 'Save view',
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Open dialog' })
    await userEvent.click(trigger)
    const input = await screen.findByRole('textbox', { name: 'View name' })
    await expect(input).toHaveFocus()
    await expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled()
    await userEvent.type(input, 'My open issues{Enter}')
    await expect(c.getByRole('status')).toHaveTextContent('My open issues')
    await expect(args.onSave).toHaveBeenCalledWith('My open issues')
    await waitFor(() => expect(trigger).toHaveFocus())
  },
}
export const EscCloses: Story = {
  name: 'Close with Escape',
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Open dialog' })
    await userEvent.click(trigger)
    await expect(await screen.findByRole('dialog', { name: 'Save view' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Save view' })).not.toBeInTheDocument())
    await expect(args.onSave).not.toHaveBeenCalled()
    await expect(trigger).toHaveFocus()
  },
}

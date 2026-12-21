import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { FormDialog, type FormDialogProps } from './FormDialog.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Field } from '../../components/forms/Field/Field.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Select } from '../../components/forms/Select/Select.tsx'

interface FormDialogStoryArgs extends Omit<FormDialogProps, 'onSubmit' | 'onClose'> {
  onSubmit: FormDialogProps['onSubmit'] & ((name: string, sharing: string) => void)
  onClose: () => void
}

const meta = {
  title: 'Templates/Form dialog',
  component: FormDialog,
  args: { title: 'New view', submitLabel: 'Save view', width: 440, loading: false, onSubmit: fn(), onClose: fn() },
  argTypes: {
    title: { description: 'Dialog heading and accessible name.' },
    submitLabel: { description: 'Primary action. Enter submits through the same form.' },
    loading: { description: 'Prevent duplicate submission and indicate that saving is in progress.' },
    onSubmit: { description: 'Receives the form event. The caller validates, saves and closes.' },
    onClose: { description: 'Cancel, scrim click or Escape.' },
  },
  render: function Example(args) {
    const [open, setOpen] = useState(false)
    const [name, setName] = useState('')
    const [sharing, setSharing] = useState('Only me')
    const [error, setError] = useState('')
    return <>
      <Button onClick={() => { setOpen(true); setError(''); setName(''); setSharing('Only me') }}>Create view</Button>
      {open && <FormDialog {...args} onClose={() => { setOpen(false); args.onClose() }} onSubmit={() => {
        if (!name.trim()) { setError('Enter a name.'); return }
        args.onSubmit(name, sharing)
        setOpen(false)
      }}>
        <Field label="Name" required error={error}>
          <Input value={name} autoFocus onChange={e => { setName(e.target.value); setError('') }} />
        </Field>
        <Field label="Shared with">
          <Select variant="field" options={['Only me', 'Workspace']} value={sharing} onChange={setSharing} />
        </Field>
      </FormDialog>}
    </>
  },
} satisfies Meta<FormDialogStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Saving: Story = { args: { loading: true } }
export const ValidateAndSave: Story = {
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Create view' })
    await userEvent.click(trigger)
    const field = await screen.findByRole('textbox', { name: /Name/ })
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(field).toHaveAccessibleDescription('Enter a name.')
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await userEvent.type(field, 'Due this week{Enter}')
    await expect(args.onSubmit).toHaveBeenCalledWith('Due this week', 'Only me')
    await expect(trigger).toHaveFocus()
  },
}

export const NestedMenu: Story = {
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Create view' })
    await userEvent.click(trigger)
    const dialog = await screen.findByRole('dialog', { name: 'New view' })
    const select = within(dialog).getByLabelText('Shared with')
    await userEvent.click(select)
    await expect(await screen.findByRole('menu')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('menu')).toBeNull()
    await expect(dialog).toBeInTheDocument()
    await expect(select).toHaveFocus()
    await expect(args.onClose).not.toHaveBeenCalled()
    await userEvent.click(select)
    await userEvent.keyboard('{End}{Enter}')
    await expect(select).toHaveTextContent('Workspace')
    await expect(select).toHaveFocus()
    await userEvent.tab()
    await userEvent.tab()
    await expect(within(dialog).getByRole('button', { name: 'Save view' })).toHaveFocus()
    await userEvent.tab()
    await expect(within(dialog).getByRole('button', { name: 'Close' })).toHaveFocus()
    await userEvent.tab({ shift: true })
    await expect(within(dialog).getByRole('button', { name: 'Save view' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(args.onClose).toHaveBeenCalledTimes(1)
    await expect(trigger).toHaveFocus()
  },
}

import { useState } from 'react'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { FormDialog } from './FormDialog.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { Field } from '../../components/forms/Field/Field.jsx'
import { Input } from '../../components/forms/Input/Input.jsx'
import { Select } from '../../components/forms/Select/Select.jsx'

export default {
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
}

export const Playground = {}
export const Saving = { args: { loading: true } }
export const ValidateAndSave = {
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

export const NestedMenu = {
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

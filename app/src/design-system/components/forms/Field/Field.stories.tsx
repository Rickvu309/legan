import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, userEvent, within } from 'storybook/test'
import { Field } from './Field.tsx'
import { Input, Textarea } from '../Input/Input.tsx'
import { PrefixInput } from '../PrefixInput/PrefixInput.tsx'
import { Stack } from '../../primitives/Stack/Stack.tsx'

const meta = {
  title: 'Molecules/Forms/Field',
  id: 'components-forms-field',
  component: Field,
  args: { label: 'Workspace name', description: 'Shown in the sidebar and email headers.', required: true, error: '', children: <Input defaultValue="Kestrel Co" /> },
  argTypes: {
    label: { description: 'Visible label for the single control.' },
    description: { description: 'Hint announced with the field.' },
    required: { description: 'Marks both the label and the control as required.' },
    error: { description: 'Replaces the hint in place and marks the control invalid. Pass it while empty too (undefined or false): the field then keeps one line for it, so an error never moves the fields below.' },
    htmlFor: { description: 'Optional id. A child with its own id takes precedence.' },
  },
  decorators: [Story => <div style={{ width: 'min(320px, 85vw)' }}><Story /></div>],
  render: args => <Field {...args}><Input defaultValue="Kestrel Co" /></Field>,
} satisfies Meta<typeof Field>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Invalid: Story = { args: { label: 'Work email', error: 'Enter a valid email address.' },
  render: args => <Field {...args}><Input type="email" defaultValue="lan@" /></Field> }
export const RelatedControls: Story = {
  render: () => (
    <Stack gap={4}>
      <Field label="Workspace URL" description="Use lowercase letters and numbers.">
        <PrefixInput prefix="office.legan.app/" defaultValue="minh" />
      </Field>
      <Field label="About"><Textarea bordered rows={3} placeholder="Describe your workspace" /></Field>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByText('Workspace URL'))
    await expect(c.getByRole('textbox', { name: 'Workspace URL' })).toHaveFocus()
    await expect(c.getByRole('textbox', { name: 'About' })).not.toHaveAttribute('aria-describedby')
  },
}
export const Validation: Story = {
  render: function Example() {
    const [name, setName] = useState('Launch')
    return <>
      <span id="workspace-help">Visible to your team.</span>
      <Field label="Name" required description="Use a short name." error={!name && 'Enter a name.'}>
        <Input id="workspace-name" aria-describedby="workspace-help" value={name} onChange={e => setName(e.target.value)} />
      </Field>
    </>
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const input = c.getByLabelText(/Name/)
    await expect(input).toBeRequired()
    await expect(input).toHaveAccessibleDescription('Visible to your team. Use a short name.')
    await userEvent.clear(input)
    await expect(input).toBeInvalid()
    await expect(c.getByRole('alert')).toHaveTextContent('Enter a name.')
    await expect(input).toHaveAccessibleDescription('Visible to your team. Enter a name.')
    await userEvent.type(input, 'Advisory')
    await expect(input).toBeValid()
    await expect(c.queryByRole('alert')).toBeNull()
  },
}

function TeamForm({ start = 'Launch' }) {
  const [name, setName] = useState(start)
  return (
    <Stack gap={4}>
      <Field label="Team name" required error={name ? undefined : 'Enter a team name.'}>
        <Input value={name} onChange={e => setName(e.target.value)} />
      </Field>
      <Field label="Identifier" description="Two to five letters.">
        <Input defaultValue="LAU" />
      </Field>
    </Stack>
  )
}

const top = (el: Element) => el.getBoundingClientRect().top

export const ErrorKeepsPlace: Story = {
  render: () => <TeamForm />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const next = c.getByRole('textbox', { name: 'Identifier' })
    const rest = top(next)
    await userEvent.clear(c.getByRole('textbox', { name: /Team name/ }))
    await expect(c.getByRole('alert')).toHaveTextContent('Enter a team name.')
    await expect(Math.abs(top(next) - rest)).toBeLessThanOrEqual(1)
    await userEvent.type(c.getByRole('textbox', { name: /Team name/ }), 'Advisory')
    await expect(c.queryByRole('alert')).toBeNull()
    await expect(Math.abs(top(next) - rest)).toBeLessThanOrEqual(1)
  },
}
export const ErrorKeepsPlaceAtRest: Story = {
  decorators: [Story => <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 12, alignItems: 'start' }}><Story /></div>],
  render: () => <><TeamForm /><TeamForm start="" /></>,
}

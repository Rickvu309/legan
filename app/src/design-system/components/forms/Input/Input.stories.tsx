import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Input, Textarea } from './Input.tsx'

const meta = {
  title: 'Atoms/Forms/Input',
  id: 'components-forms-input',
  component: Input,
  subcomponents: { Textarea },
  parameters: { docs: { description: { component: 'Use Input for one line and Textarea for multiple lines. With autoSize, the textarea fits its content again after edits, font loading or a width change. Set rows for the minimum and CSS max-height for the limit.' } } },
  argTypes: {
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
    pill: { control: 'boolean' },
    invalid: { control: 'boolean' },
    placeholder: { control: 'text' },
  },
  args: { size: 'md', pill: false, invalid: false, placeholder: 'Issue title' },
  render: args => <div style={{ width: 'min(320px, 80vw)' }}><Input {...args} aria-label={args.placeholder || 'Input'} /></div>,
} satisfies Meta<typeof Input>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const inp = c.getByRole('textbox')
    await userEvent.type(inp, 'Draft email')
    await expect(inp).toHaveValue('Draft email')
  },
}
export const Large: Story = { args: { size: 'lg' } }
export const Pill: Story = { args: { pill: true, placeholder: 'Find people…' } }
export const Error: Story = { args: { invalid: true, placeholder: 'lan@' } }
export const Multiline: Story = {
  render: () => <div style={{ width: 'min(320px, 80vw)' }}><Textarea bordered autoSize rows={2} placeholder="Add description…" aria-label="Description" /></div>,
  play: async ({ canvasElement }) => {
    const field = within(canvasElement).getByRole('textbox', { name: 'Description' })
    const initial = field.clientHeight
    await userEvent.type(field, 'Plan{Enter}Review{Enter}Launch')
    await waitFor(() => expect(field.clientHeight).toBeGreaterThan(initial))
    await expect(field.scrollHeight).toBe(field.clientHeight)
    await userEvent.clear(field)
    await waitFor(() => expect(field.clientHeight).toBe(initial))
  },
}

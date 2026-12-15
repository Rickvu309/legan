import { expect, userEvent, within } from 'storybook/test'
import { Input, Textarea } from './Input.jsx'

export default {
  title: 'Components/Forms/Input',
  component: Input,
  parameters: { docs: { description: { component: 'Atomic text input and textarea controls with forwardRef, sizes, pill variant, and invalid states.' } } },
  argTypes: {
    size: { control: 'inline-radio', options: ['sm', 'md', 'lg'] },
    pill: { control: 'boolean' },
    invalid: { control: 'boolean' },
    placeholder: { control: 'text' },
  },
  args: { size: 'md', pill: false, invalid: false, placeholder: 'Issue title' },
  render: args => <div style={{ width: 320 }}><Input {...args} aria-label={args.placeholder || 'Input'} /></div>,
}

export const Playground = {
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const inp = c.getByRole('textbox')
    await userEvent.type(inp, 'Draft email')
    await expect(inp).toHaveValue('Draft email')
  },
}
export const Large = { args: { size: 'lg' } }
export const Pill = { args: { pill: true, placeholder: 'Find people…' } }
export const Error = { args: { invalid: true, placeholder: 'lan@' } }
export const Multiline = {
  render: () => <div style={{ width: 320 }}><Textarea bordered rows={3} placeholder="Add description…" aria-label="Description" /></div>,
}

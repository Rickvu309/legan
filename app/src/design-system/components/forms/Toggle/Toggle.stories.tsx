import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { Toggle } from './Toggle.tsx'

const meta = {
  title: 'Atoms/Forms/Toggle',
  id: 'components-forms-toggle',
  component: Toggle,
  args: { checked: true, label: 'Notifications', size: 'md', disabled: false, onChange: fn() },
  parameters: { docs: { description: { component: 'Switch a setting on or off immediately. Inside a SettingsRow a default switch takes the large size.' } } },
  argTypes: {
    size: { control: 'radio', options: ['sm', 'md', 'lg'], description: 'sm 22×14 for dense panels, md 28×16, lg 30×20 for settings rows.' },
    label: { control: 'text', description: 'Name the setting independently of its current value.' },
    checked: { control: 'boolean' },
    disabled: { control: 'boolean' },
    onChange: { description: 'Receives the new boolean when the setting changes.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <Toggle {...args} onChange={v => { updateArgs({ checked: v }); args.onChange!(v) }} />
  },
} satisfies Meta<typeof Toggle>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const On: Story = {}
export const Off: Story = { args: { checked: false } }
export const Small: Story = { args: { size: 'sm' } }
export const Large: Story = { args: { size: 'lg' } }
export const Disabled: Story = { args: { disabled: true } }
export const Flip: Story = {
  args: { checked: false },
  play: async ({ canvasElement, args }) => {
    const sw = within(canvasElement).getByRole('switch')
    await userEvent.click(sw)
    await waitFor(() => expect(sw).toHaveAttribute('aria-checked', 'true'))
    await expect(args.onChange).toHaveBeenCalledWith(true)
  },
}

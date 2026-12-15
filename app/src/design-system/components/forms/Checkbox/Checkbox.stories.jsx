import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { Checkbox } from './Checkbox.jsx'

export default {
  title: 'Atoms/Forms/Checkbox',
  id: 'components-forms-checkbox',
  component: Checkbox,
  args: { checked: false, label: 'Select MKT-1', disabled: false, onChange: fn() },
  parameters: { docs: { description: { component: 'Select a record independently of opening it. Space toggles the focused checkbox. The second change argument carries modifier keys for range selection.' } } },
  argTypes: {
    checked: { control: 'boolean', description: 'Current selection, controlled by the parent.' },
    label: { control: 'text', description: 'Accessible name that identifies the record.' },
    disabled: { control: 'boolean' },
    onChange: { description: 'Receives (checked, event) when activated by keyboard or pointer.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <Checkbox {...args} onChange={(v, event) => { updateArgs({ checked: v }); args.onChange(v, event) }} />
  },
}

export const Playground = {}
export const Unchecked = {}
export const Checked = { args: { checked: true } }
export const Disabled = { args: { disabled: true, checked: true } }
export const Check = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('checkbox')
    await userEvent.click(box)
    await waitFor(() => expect(box).toHaveAttribute('aria-checked', 'true'))
  },
}

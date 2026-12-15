import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Checkbox } from './Checkbox.jsx'

export default {
  title: 'Components/Forms/Checkbox',
  component: Checkbox,
  args: { checked: false, label: 'Select MKT-1', onChange: fn() },
  render: function Render(args) {
    const [on, setOn] = useState(args.checked)
    return <Checkbox {...args} checked={on} onChange={v => { setOn(v); args.onChange(v) }} />
  },
}

export const Playground = {}
export const Unchecked = {}
export const Checked = { args: { checked: true } }
export const Check = {
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('checkbox')
    await userEvent.click(box)
    await expect(box).toHaveAttribute('aria-checked', 'true')
  },
}

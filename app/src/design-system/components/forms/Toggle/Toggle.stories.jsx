import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Toggle } from './Toggle.jsx'

export default {
  title: 'Components/Forms/Toggle',
  component: Toggle,
  args: { checked: true, label: 'Notifications', onChange: fn() },
  render: function Render(args) {
    const [on, setOn] = useState(args.checked)
    return <Toggle {...args} checked={on} onChange={v => { setOn(v); args.onChange(v) }} />
  },
}

export const Playground = {}
export const On = {}
export const Off = { args: { checked: false } }
export const Flip = {
  args: { checked: false },
  play: async ({ canvasElement, args }) => {
    const sw = within(canvasElement).getByRole('switch')
    await userEvent.click(sw)
    await expect(sw).toHaveAttribute('aria-checked', 'true')
    await expect(args.onChange).toHaveBeenCalledWith(true)
  },
}

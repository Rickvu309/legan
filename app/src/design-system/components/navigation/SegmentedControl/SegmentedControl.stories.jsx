import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { SegmentedControl } from './SegmentedControl.jsx'

const VIEWS = [{ id: 'reading', label: 'Reading' }, { id: 'layout', label: 'Layout' }]

export default {
  title: 'Components/Navigation/Segmented control',
  component: SegmentedControl,
  args: { options: VIEWS, value: 'reading', label: 'View', onChange: fn() },
  render: function Render(args) {
    const [v, setV] = useState(args.value)
    return <SegmentedControl {...args} value={v} onChange={x => { setV(x); args.onChange(x) }} />
  },
  parameters: { docs: { description: { component: 'Switches between views of the same content. The chosen option is a raised white segment on a gray track. Arrow keys move between options.' } } },
}

export const Playground = {}
export const Reading = {}
export const Layout = { args: { value: 'layout' } }
export const ClickAndArrows = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Layout' }))
    await expect(c.getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true')
    await expect(args.onChange).toHaveBeenCalledWith('layout')
    await userEvent.keyboard('{ArrowLeft}')
    await expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true')
  },
}

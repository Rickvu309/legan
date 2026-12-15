import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { Tabs } from './Tabs.jsx'

const TABS = [{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }]

export default {
  title: 'Components/Navigation/Tabs',
  component: Tabs,
  args: { tabs: TABS, value: 'all', onChange: fn() },
  render: function Render(args) {
    const [value, setValue] = useState(args.value)
    return <Tabs {...args} value={value} onChange={v => { setValue(v); args.onChange(v) }} />
  },
}

export const Playground = {}
export const SwitchTab = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('tab', { name: /Active/ }))
    await expect(c.getByRole('tab', { name: /Active/ })).toHaveAttribute('aria-selected', 'true')
    await expect(args.onChange).toHaveBeenCalledWith('active')
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, userEvent, within } from 'storybook/test'
import { Tabs, type TabItem } from './Tabs.tsx'

const TABS = [{ id: 'all', label: 'All issues' }, { id: 'active', label: 'Active', count: 4 }, { id: 'backlog', label: 'Backlog' }] as const satisfies readonly TabItem[]

const meta = {
  title: 'Molecules/Navigation/Tabs',
  id: 'components-navigation-tabs',
  component: Tabs,
  args: { tabs: TABS, value: 'all', label: 'Issues', variant: 'default', onChange: fn() },
  argTypes: {
    variant: { control: 'inline-radio', options: ['default', 'compact', 'sidebar', 'line'] },
    value: { control: 'select', options: TABS.map(tab => tab.id) },
    label: { description: 'Accessible name of this set of tabs.' },
    panelId: { description: 'Connect each tab to a shared results panel.' },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    return <Tabs {...args} onChange={v => { updateArgs({ value: v }); args.onChange!(v) }} />
  },
} satisfies Meta<typeof Tabs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const Compact: Story = { args: { variant: 'compact' } }
export const Sidebar: Story = { args: { variant: 'sidebar' } }
export const Line: Story = { args: { variant: 'line' } }
export const SwitchTab: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('tab', { name: /Active/ }))
    await waitFor(() => expect(c.getByRole('tab', { name: /Active/ })).toHaveAttribute('aria-selected', 'true'))
    await expect(args.onChange).toHaveBeenCalledWith('active')
  },
}

export const Keyboard: Story = {
  args: { label: 'Issues', tabs: [TABS[0], { ...TABS[1], disabled: true }, TABS[2]] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const first = c.getByRole('tab', { name: 'All issues' })
    const last = c.getByRole('tab', { name: 'Backlog' })
    first.focus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(last).toHaveFocus()
    await waitFor(() => expect(last).toHaveAttribute('aria-selected', 'true'))
    await userEvent.keyboard('{ArrowRight}')
    await expect(first).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(last).toHaveFocus()
    await userEvent.keyboard('{Home}')
    await expect(first).toHaveFocus()
    await expect(args.onChange).not.toHaveBeenCalledWith('active')
  },
}

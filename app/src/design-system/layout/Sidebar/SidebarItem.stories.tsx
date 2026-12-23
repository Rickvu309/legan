import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { SidebarItem } from './SidebarItem.tsx'

const meta = {
  title: 'Organisms/Layout/Sidebar/SidebarItem',
  id: 'layout-sidebar-item',
  component: SidebarItem,
  args: { icon: 'documents', children: 'Requirements', current: false, count: 3, countLabel: 'suggestions', onClick: fn() },
  argTypes: {
    icon: { control: 'text', description: 'An icon name, drawn 14 px wide.' },
    children: { control: 'text', description: 'The name. It truncates, and the full name shows in a tooltip only when it is cut.' },
    to: { control: 'text', description: 'An app address. The row is then a real link; without one it is a button.' },
    onClick: { control: false, description: 'Runs on click. Works on links too.' },
    current: { control: 'boolean', description: 'The page that is open.' },
    count: { control: 'number', description: 'A number at the end of the row. Zero is left out.' },
    countLabel: { control: 'text', description: 'What the number counts, for screen readers.' },
    keys: { control: 'text', description: 'A shortcut shown at the end of the row.' },
    end: { control: false, description: 'Anything else at the end, such as a caret.' },
    className: { table: { disable: true } },
    ref: { table: { disable: true } },
  },
  decorators: [Story => <nav aria-label="Project" style={{ width: 220 }}><Story /></nav>],
  parameters: { docs: { description: { component: 'One row of a sidebar: a page to open, or a button such as Search. Use Tree for documents that nest.' } } },
} satisfies Meta<typeof SidebarItem>

export default meta

type Story = StoryObj<typeof meta>

const Rows = ({ children }: { children?: ReactNode }) => <div>{children}</div>

export const Playground: Story = {}

export const Links: Story = {
  render: function Example() {
    const [current, setCurrent] = useState('requirements')
    const row = (id: string, icon: string, label: string, more = {}) => (
      <SidebarItem icon={icon} to={'/' + id} current={current === id} onClick={event => { event.preventDefault(); setCurrent(id) }} {...more}>{label}</SidebarItem>
    )
    return <Rows>
      <SidebarItem icon="search" keys="⌘K" onClick={() => {}}>Search</SidebarItem>
      {row('requirements', 'documents', 'Requirements', { count: 12, countLabel: 'suggestions' })}
      {row('blueprints', 'projects', 'Blueprints')}
      {row('work-orders', 'issues', 'Work orders', { count: 4, countLabel: 'blocked' })}
    </Rows>
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('link', { name: 'Requirements 12 suggestions' })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(c.getByRole('link', { name: 'Blueprints' }))
    await expect(c.getByRole('link', { name: 'Blueprints' })).toHaveAttribute('aria-current', 'page')
    await expect(c.getByRole('link', { name: /^Requirements/ })).not.toHaveAttribute('aria-current')
  },
}

export const LongText: Story = {
  render: () => <Rows>
    <SidebarItem icon="documents" onClick={() => {}} count={1204} countLabel="suggestions">Yêu cầu dành cho khách hàng và đối tác thanh toán</SidebarItem>
    <SidebarItem icon="documents" onClick={() => {}}>Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft</SidebarItem>
    <SidebarItem onClick={() => {}}>Q</SidebarItem>
  </Rows>,
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation')
    await expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth)
    await expect(within(nav).getByText('1204')).toBeVisible()
  },
}

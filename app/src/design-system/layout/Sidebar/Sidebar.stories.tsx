import { useState, type ReactNode } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Icon } from '../../icons/Icon.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import { Frame } from '../../templates/Frame/Frame.tsx'
import { Panel } from '../Panel/Panel.tsx'
import { Sidebar } from './Sidebar.tsx'
import type { SidebarProps } from './Sidebar.tsx'
import { SidebarItem } from './SidebarItem.tsx'
import { SidebarSection } from './SidebarSection.tsx'

const meta = {
  title: 'Organisms/Layout/Sidebar',
  id: 'layout-sidebar',
  component: Sidebar,
  subcomponents: { SidebarItem },
  args: { id: 'story', label: 'Home' },
  argTypes: {
    id: { control: false, description: 'Storage key for width and visibility.' },
    label: { control: 'text' },
    initial: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '244' } } },
    min: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '180' } } },
    max: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '360' } } },
    navigation: { control: 'boolean', table: { defaultValue: { summary: 'false' } }, description: 'Marks the app\'s main navigation. Like Linear\'s, it becomes a drawer below 900px; other sidebars wait until 760px.' },
    page: { control: 'boolean', table: { type: { summary: 'boolean | number' }, defaultValue: { summary: 'false' } }, description: 'Marks a list that is the page itself, like the Inbox. Set to true, it fills the frame below 760px; set to a width such as 1100, it fills below that window width. While it fills, it sits in place instead of becoming a drawer, carries the side-page class, and is the main landmark of the page, so there is no toggle, no resize edge, and [ does nothing. The page decides when to hide it for an open item, and hides its own Panel while the list shows.' },
    children: { control: false, table: { type: { summary: 'ReactNode' } } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Resizable, hideable sidebar: hovering the right edge shows a faint line with a dark band that follows the pointer. Drag the edge to resize (200 to 480px): it follows the pointer and stops at either limit. Keep dragging toward the rail and, once the width you ask for falls under 48px, the sidebar slides away under the rail; drag back out and it slides in again. Letting go keeps what you see. Or press [. While hidden, the Panel header shows a toggle: hover to peek, click to dock. Arrow keys on the focused edge, double-click to reset. Width and hidden state are remembered per id. Items are 28px, 1px apart; a section head never fills on hover, its label and caret only darken. The header stays put while the list scrolls; its 8px fade appears only once the list has scrolled under it, so the first row is drawn whole at the top. Below 760px every sidebar becomes a drawer, unless it is marked page; a navigation sidebar does so below 900px. The drawer is 330px wide and runs the full height beside the rail.' } } },
} satisfies Meta<typeof Sidebar>

export default meta

type Story = StoryObj<typeof meta>

interface SidebarDemoProps extends SidebarProps {
  start?: string
  height?: number
  width?: number
  alone?: boolean
}

const NAV: [id: string, label: string][] = [['home', 'Home'], ['initiatives', 'Initiatives'], ['projects', 'Projects'], ['views', 'Views'], ['automations', 'Automations']]

function SidebarDemo({ start = 'projects', height = 420, width, alone = false, ...args }: SidebarDemoProps) {
  const [current, setCurrent] = useState(start)
  const [open, setOpen] = useState(true)
  return (
    <Frame style={{ height, width }}>
      <Sidebar {...args}>
        <div className="side-head"><span className="side-title">{args.label}</span></div>
        <button className="nav-item" aria-current={current === 'issues' ? 'page' : undefined} onClick={() => setCurrent('issues')}><Icon name="issues" />Issues</button>
        <button className="side-section" aria-expanded={open} onClick={() => setOpen(o => !o)}>Workspace <Icon name="caretDown" className={'chev' + (open ? '' : ' shut')} /></button>
        <Collapse open={open}>{NAV.map(([id, label]) => <button key={id} className="nav-item" aria-current={current === id ? 'page' : undefined} onClick={() => setCurrent(id)}><Icon name={id} />{label}</button>)}</Collapse>
      </Sidebar>
      {!alone && <Panel title={current === 'issues' ? 'Issues' : NAV.find(item => item[0] === current)?.[1]} />}
    </Frame>
  )
}

export const Playground: Story = { render: args => <SidebarDemo {...args} /> }
export const Navigation: Story = {
  ...Playground,
  args: { id: 'story-navigation', navigation: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const expand = c.queryByRole('button', { name: 'Expand navigation sidebar' })
    if (expand) await userEvent.click(expand)
    const items = expand ? within(document.body) : c
    const views = await items.findByRole('button', { name: 'Views' })
    if (expand?.classList.contains('compact')) {
      const drawer = items.getByRole('dialog', { name: 'Home' })
      await expect(drawer).toHaveClass('side', 'side-peek')
      await expect(drawer).toHaveAttribute('aria-modal', 'true')
      await expect(drawer).toHaveAttribute('tabindex', '-1')
    }
    await userEvent.click(views)
    await expect(within(c.getByRole('main')).getByText('Views')).toBeVisible()
  },
}
export const FirstRow: Story = {
  render: args => <SidebarDemo {...args} start="issues" height={220} />,
  args: { id: 'story-first-row', label: 'Team' },
  parameters: { docs: { description: { story: 'The first row sits right under the header. At the top of the list it is drawn whole, whether selected, hovered or focused. The header\'s 8px fade appears only once the list scrolls under it.' } } },
  play: async ({ canvasElement }) => {
    const side = within(canvasElement).getByRole('complementary', { name: 'Team' })
    const fade = () => getComputedStyle(side, '::before').opacity
    await expect(within(side).getByRole('button', { name: 'Issues' })).toHaveAttribute('aria-current', 'page')
    await waitFor(() => expect(fade()).toBe('0'))
    side.scrollTop = 24
    await waitFor(() => expect(fade()).toBe('1'))
    side.scrollTop = 0
    await waitFor(() => expect(fade()).toBe('0'))
  },
}
export const PageAtCompactWidth: Story = {
  render: args => <SidebarDemo {...args} width={360} alone />,
  args: { id: 'story-page', label: 'Inbox', page: true },
  parameters: { docs: { description: { story: 'A sidebar marked page, in a 360px frame: it fills the frame in place of a drawer, with no toggle and no resize edge, and it is the main landmark rather than a complementary one. The page hides it when an item opens.' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const side = await c.findByRole('main', { name: 'Inbox' })
    await expect(side).toBeVisible()
    await expect(c.queryByRole('complementary', { name: 'Inbox' })).toBeNull()
    await expect(side.getBoundingClientRect().width).toBeGreaterThan(300)
    await expect(c.queryByRole('button', { name: 'Expand navigation sidebar' })).toBeNull()
    await expect(c.queryByRole('separator', { name: 'Resize Inbox' })).toBeNull()
    await userEvent.click(within(side).getByRole('button', { name: 'Views' }))
    await expect(within(side).getByRole('button', { name: 'Views' })).toHaveAttribute('aria-current', 'page')
  },
}

const ItemRows = ({ children }: { children?: ReactNode }) => <nav aria-label="Project" style={{ width: 220 }}>{children}</nav>

export const Items: Story = {
  parameters: { layout: 'padded' },
  render: function Example() {
    const [current, setCurrent] = useState('requirements')
    const row = (id: string, icon: string, label: string, more = {}) => (
      <SidebarItem icon={icon} to={'/' + id} current={current === id} onClick={event => { event.preventDefault(); setCurrent(id) }} {...more}>{label}</SidebarItem>
    )
    return <ItemRows>
      <SidebarItem icon="search" keys="⌘K" onClick={() => {}}>Search</SidebarItem>
      {row('requirements', 'documents', 'Requirements', { count: 12, countLabel: 'suggestions' })}
      {row('blueprints', 'projects', 'Blueprints')}
      {row('work-orders', 'issues', 'Work orders', { count: 4, countLabel: 'blocked' })}
    </ItemRows>
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('link', { name: 'Requirements 12 suggestions' })).toHaveAttribute('aria-current', 'page')
    await userEvent.click(c.getByRole('link', { name: 'Blueprints' }))
    await expect(c.getByRole('link', { name: 'Blueprints' })).toHaveAttribute('aria-current', 'page')
    await expect(c.getByRole('link', { name: /^Requirements/ })).not.toHaveAttribute('aria-current')
  },
}

export const ItemsWithLongText: Story = {
  parameters: { layout: 'padded' },
  render: () => <ItemRows>
    <SidebarItem icon="documents" onClick={() => {}} count={1204} countLabel="suggestions">Yêu cầu dành cho khách hàng và đối tác thanh toán</SidebarItem>
    <SidebarItem icon="documents" onClick={() => {}}>Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft</SidebarItem>
    <SidebarItem onClick={() => {}}>Q</SidebarItem>
  </ItemRows>,
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation')
    await expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth)
    await expect(within(nav).getByText('1204')).toBeVisible()
  },
}

const LONG_SECTIONS = ['Yêu cầu dành cho khách hàng và đối tác thanh toán ở khu vực phía Nam', 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', 'Q']

export const SectionsWithLongText: Story = {
  name: 'A section with a long name keeps one line, and its arrow stays in view',
  parameters: { layout: 'padded' },
  render: () => <ItemRows>
    {LONG_SECTIONS.map(name => <div key={name}>
      <SidebarSection open onToggle={() => {}}>{name}</SidebarSection>
      <SidebarItem icon="documents" onClick={() => {}}>Documents</SidebarItem>
    </div>)}
  </ItemRows>,
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation')
    const frame = nav.getBoundingClientRect()
    const arrowOf = (name: string) => within(nav).getByRole('button', { name }).lastElementChild!.getBoundingClientRect()
    for (const name of LONG_SECTIONS) {
      const section = within(nav).getByRole('button', { name })
      const row = section.getBoundingClientRect()
      const text = document.createRange()
      text.selectNodeContents(section)
      const words = text.getBoundingClientRect()
      await expect(words.top, `${name}: the words start inside their row`).toBeGreaterThanOrEqual(row.top)
      await expect(words.bottom, `${name}: the words end inside their row`).toBeLessThanOrEqual(row.bottom)
      const arrow = arrowOf(name)
      await expect(arrow.width, `${name}: the arrow keeps its size`).toBeCloseTo(arrowOf('Q').width, 1)
      await expect(arrow.right, `${name}: the arrow stays in the sidebar`).toBeLessThanOrEqual(frame.right)
      await expect(within(section).queryByTitle(name), `${name}: the whole name shows on hover`).not.toBeNull()
    }
    await expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth)
  },
}

export const ItemsWithDetail: Story = {
  parameters: { layout: 'padded', docs: { description: { story: 'An item with a detail has a second, quieter line. The name shares the first line with what stands at its end; the detail has the whole width under it. Items without a detail keep their height.' } } },
  render: () => <ItemRows>
    <SidebarItem icon="documents" to="/plain">Plain</SidebarItem>
    <SidebarItem icon="documents" to="/short" detail="for Desktop" end={<>{' '}<span>Doesn’t answer</span></>}>Mira’s hub</SidebarItem>
    <SidebarItem icon="documents" to="/long" current detail="for Desktop" end={<>{' '}<span>Doesn’t answer</span></>}>Donaudampfschifffahrtselektrizitätenhauptbetriebswerk</SidebarItem>
    <SidebarItem icon="documents" onClick={() => {}} detail="for ProductionAndPublishingWorkstationWithALongName" count={12} countLabel="suggestions">Requirements</SidebarItem>
    <SidebarItem to="/no-icon" detail="for Laptop">Without an icon</SidebarItem>
  </ItemRows>,
  play: async ({ canvasElement }) => {
    const nav = within(canvasElement).getByRole('navigation')
    const c = within(nav)
    const plain = c.getByRole('link', { name: 'Plain' })
    const probe = document.createElement('div')
    probe.style.height = 'var(--control-md)'
    nav.append(probe)
    await expect(plain.getBoundingClientRect().height).toBe(probe.getBoundingClientRect().height)
    probe.remove()
    await expect(c.getByRole('link', { name: 'Mira’s hub for Desktop Doesn’t answer' })).toBeVisible()
    await expect(c.getByRole('button', { name: 'Requirements for ProductionAndPublishingWorkstationWithALongName 12 suggestions' })).toBeVisible()
    await expect(nav.scrollWidth).toBeLessThanOrEqual(nav.clientWidth)
    for (const [role, title, detail, end] of [
      ['link', 'Mira’s hub', 'for Desktop', 'Doesn’t answer'],
      ['link', 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerk', 'for Desktop', 'Doesn’t answer'],
      ['button', 'Requirements', 'for ProductionAndPublishingWorkstationWithALongName', '12'],
      ['link', 'Without an icon', 'for Laptop', null],
    ] as const) {
      const row = c.getByRole(role, { name: name => name.startsWith(title) })
      const box = (text: string) => within(row).getByText(text).getBoundingClientRect()
      const [first, second] = [box(title), box(detail)]
      await expect(row.getBoundingClientRect().height, title).toBeGreaterThan(plain.getBoundingClientRect().height)
      await expect(second.left, title).toBe(first.left)
      await expect(second.top, title).toBeGreaterThanOrEqual(first.bottom)
      if (end === null) continue
      await expect(box(end).left, title).toBeGreaterThanOrEqual(first.right)
      await expect(box(end).bottom, title).toBeLessThanOrEqual(second.top)
    }
    for (const one of c.getAllByText('for Desktop')) await expect(one.scrollWidth).toBeLessThanOrEqual(one.clientWidth)
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type MouseEvent } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Frame } from '../../templates/Frame/Frame.tsx'
import { Panel, Crumbs, type PanelProps } from './Panel.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Tabs } from '../../components/navigation/Tabs/Tabs.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { StatusIcon, statusLabel } from '../../components/data-display/Status/Status.tsx'
import { PriorityIcon, PRIORITIES, priorityLabel } from '../../components/data-display/Priority/Priority.tsx'
import { Stack, Inline } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { IssueRow } from '../IssueRow/IssueRow.tsx'
import { Menu } from '../../overlays/Menu/Menu.tsx'
import { usePopover } from '../../overlays/Popover/Popover.tsx'
import { NewIssueDialog } from '../../docs/IssueActions.tsx'
import { openDialog, toast } from '../../overlays/OverlayHost/OverlayHost.tsx'

interface PanelIssue {
  id: string
  title: string
  status: string
  priority: string
  assignee: string | null
  created: number
}

interface IssueView {
  label: string
  test: (issue: PanelIssue) => boolean
}

interface IssueOrder {
  label: string
  compare: (a: PanelIssue, b: PanelIssue) => number
}

interface IssuesPanelProps {
  title?: string
  initialOpen?: string | null
  onCreate?: (issue: PanelIssue) => void
  onOpen?: (id: string) => void
}

interface PanelStoryArgs extends PanelProps, Omit<IssuesPanelProps, 'title'> {
  title?: string
}

const ISSUES: PanelIssue[] = [
  { id: 'ADV-1', title: 'Draft the client tax alert', status: 'in-review', priority: 'urgent', assignee: 'mv', created: 3 },
  { id: 'ADV-82', title: 'Review the client FAQ', status: 'in-progress', priority: 'high', assignee: 'ln', created: 6 },
  { id: 'ADV-84', title: 'Clean up the client mailing list', status: 'todo', priority: 'high', assignee: 'mv', created: 7 },
  { id: 'ADV-85', title: 'Prepare the tax briefing slides', status: 'todo', priority: 'medium', assignee: 'hp', created: 8 },
  { id: 'ADV-96', title: 'Plan the spring newsletter', status: 'backlog', priority: 'low', assignee: 'ln', created: 9 },
  { id: 'ADV-90', title: 'Pick the launch date', status: 'done', priority: 'medium', assignee: 'mv', created: 1 },
]
const VIEWS: Record<string, IssueView> = {
  all: { label: 'All issues', test: () => true },
  active: { label: 'Active', test: i => ['todo', 'in-progress', 'in-review'].includes(i.status) },
  backlog: { label: 'Backlog', test: i => i.status === 'backlog' },
}
const PRIORITY_RANK = Object.fromEntries(['urgent', 'high', 'medium', 'low', 'none'].map((id, i) => [id, i]))
const ORDERS: Record<string, IssueOrder> = {
  priority: { label: 'Priority', compare: (a, b) => PRIORITY_RANK[a.priority]! - PRIORITY_RANK[b.priority]! },
  created: { label: 'Newest first', compare: (a, b) => b.created - a.created },
  title: { label: 'Title', compare: (a, b) => a.title.localeCompare(b.title) },
}

function IssueDetail({ issue }: { issue: PanelIssue }) {
  return (
    <Stack gap={4} padding={6} style={{ maxWidth: 640 }}>
      <Text as="h2" variant="title" tone="heading">{issue.title}</Text>
      <Inline gap={4} wrap>
        <Inline gap={1.5}><StatusIcon status={issue.status} /><Text tone="muted">{statusLabel(issue.status)}</Text></Inline>
        <Inline gap={1.5}><PriorityIcon priority={issue.priority} /><Text tone="muted">{priorityLabel(issue.priority)}</Text></Inline>
        {issue.assignee && <Inline gap={1.5}><Avatar id={issue.assignee} size={16} /><Text tone="muted">Assigned</Text></Inline>}
      </Inline>
    </Stack>
  )
}

function IssuesPanel({ title = 'Issues', initialOpen = null, onCreate, onOpen }: IssuesPanelProps) {
  const [issues, setIssues] = useState(ISSUES)
  const [view, setView] = useState('all')
  const [priorities, setPriorities] = useState<string[]>([])
  const [order, setOrder] = useState('priority')
  const [showId, setShowId] = useState(true)
  const [openId, setOpenId] = useState(initialOpen)
  const [recent, setRecent] = useState<string | null>(null)
  const filterMenu = usePopover<HTMLButtonElement>()
  const displayMenu = usePopover<HTMLButtonElement>()

  const filtered = issues.filter(i => !priorities.length || priorities.includes(i.priority))
  const visible = filtered.filter(VIEWS[view]!.test).sort(ORDERS[order]!.compare)
  const tabs = Object.entries(VIEWS).map(([id, v]) => ({ id, label: v.label, count: filtered.filter(v.test).length }))
  const open = issues.find(i => i.id === openId)

  const togglePriority = (id: string) => setPriorities(list => list.includes(id) ? list.filter(x => x !== id) : [...list, id])
  const create = (name: string) => {
    const next = Math.max(...issues.map(i => Number(i.id.split('-')[1]))) + 1
    const issue: PanelIssue = { id: 'ADV-' + next, title: name, status: 'todo', priority: 'none', assignee: null, created: 100 + next }
    setIssues(list => [issue, ...list])
    setView('all')
    setPriorities([])
    setRecent(issue.id)
    onCreate?.(issue)
    toast(`Created ${issue.id}`)
  }
  const openIssue = (id: string) => { setOpenId(id); onOpen?.(id) }
  const followCrumb = (e: MouseEvent<HTMLElement>) => {
    if (!(e.target as Element).closest('.crumb a')) return
    e.preventDefault()
    setOpenId(null)
  }

  const filterLabel = priorities.length ? `Filter, ${priorities.length} active` : 'Filter'
  const toolbar = open ? undefined : <>
    <Tabs label="Issue views" tabs={tabs} value={view} onChange={setView} variant="compact" />
    <span className="spacer" />
    <IconButton ref={filterMenu.ref} icon="filter" label={filterLabel} kind={priorities.length ? 'tinted' : 'secondary'}
      aria-haspopup="menu" aria-expanded={filterMenu.open} onClick={filterMenu.toggle} />
    <IconButton ref={displayMenu.ref} icon="display" label="Display" kind="secondary"
      aria-haspopup="menu" aria-expanded={displayMenu.open} onClick={displayMenu.toggle} />
  </>

  return (
    <Panel as="section" aria-label={open ? open.id : title} onClickCapture={followCrumb}
      title={open ? <Crumbs items={[{ label: title, to: '/issues' }, { label: open.id }]} /> : title}
      actions={<Button kind="ghost" icon="plus" onClick={() => openDialog(close => <NewIssueDialog close={close} onCreate={create} />)}>New issue</Button>}
      toolbar={toolbar}>
      {open ? <IssueDetail issue={open} /> : visible.length ? (
        <div role="list" aria-label={VIEWS[view]!.label} style={{ padding: 'var(--space-1) var(--space-2)' }}>
          {visible.map(i => (
            <IssueRow key={i.id} role="listitem" {...i} id={i.id} showId={showId} selected={recent === i.id}
              onOpen={() => openIssue(i.id)} />
          ))}
        </div>
      ) : (
        <EmptyState title="No matching issues" text="Change the view or clear the priority filter.">
          {priorities.length > 0 && <Button onClick={() => setPriorities([])}>Clear filter</Button>}
        </EmptyState>
      )}
      {filterMenu.open && <Menu anchor={filterMenu.anchor} onClose={filterMenu.close} label="Filter by priority" width={200} items={[
        { header: 'Priority' },
        ...PRIORITIES.map(p => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, checked: priorities.includes(p.id), keepOpen: true, onSelect: () => togglePriority(p.id) })),
        { separator: true },
        { id: 'clear', label: 'Clear filter', icon: 'close', disabled: !priorities.length, onSelect: () => setPriorities([]) },
      ]} />}
      {displayMenu.open && <Menu anchor={displayMenu.anchor} onClose={displayMenu.close} label="Display options" width={200} items={[
        { header: 'Order by' },
        ...Object.entries(ORDERS).map(([id, o]) => ({ id, label: o.label, radio: true, checked: order === id, onSelect: () => setOrder(id) })),
        { separator: true },
        { id: 'show-id', label: 'Show ID', checked: showId, keepOpen: true, onSelect: () => setShowId(s => !s) },
      ]} />}
    </Panel>
  )
}

const meta = {
  title: 'Organisms/Layout/Panel',
  id: 'layout-panel',
  component: Panel,
  args: { title: 'Issues', onCreate: fn(), onOpen: fn() },
  argTypes: {
    title: { control: 'text', description: 'Header title. Pass Crumbs for a nested page. Linked crumbs have at least a 24px target height.' },
    actions: { control: false, description: 'Controls at the end of the header, such as New issue.' },
    toolbar: { control: false, description: 'Optional 44px row for tabs, Filter and Display.' },
    as: { control: false, description: 'Landmark element. Use main once per page; use section for a nested or repeated panel.' },
    children: { table: { disable: true } }, className: { table: { disable: true } }, bodyClassName: { table: { disable: true } },
    bodyRef: { table: { disable: true } }, style: { table: { disable: true } },
    onCreate: { table: { category: 'Story events' }, description: 'Story helper: receives the issue New issue creates.' },
    onOpen: { table: { category: 'Story events' }, description: 'Story helper: receives the id of the issue you open.' },
  },
  parameters: {
    layout: 'fullscreen',
    docs: { description: { component: 'The main content card: a 44px header with the title and actions, an optional 44px toolbar and a scrolling body. Try it: switch tabs, filter by priority, change the order, create an issue, then open one and use the breadcrumb to return.' } },
  },
  decorators: [Story => <Frame style={{ height: 460 }}><Story /></Frame>],
  render: args => <IssuesPanel {...args} />,
} satisfies Meta<PanelStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const WithToolbar: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const tab = (name: string) => c.getByRole('tab', { name: new RegExp('^' + name) })
    const rows = () => within(c.getByRole('list')).getAllByRole('listitem')
    await expect(tab('All issues')).toHaveTextContent('6')
    await userEvent.click(tab('Active'))
    await expect(rows()).toHaveLength(4)
    await expect(tab('Active')).toHaveTextContent('4')

    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'High' }))
    await userEvent.keyboard('{Escape}')
    await expect(rows()).toHaveLength(2)
    await expect(tab('Active')).toHaveTextContent('2')
    await expect(c.getByRole('button', { name: 'Filter, 1 active' })).toBeInTheDocument()
    await userEvent.click(tab('Backlog'))
    await expect(c.getByText('No matching issues')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Clear filter' }))
    await expect(rows()).toHaveLength(1)

    await userEvent.click(tab('All issues'))
    await userEvent.click(c.getByRole('button', { name: 'Display' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Title' }))
    await expect(rows()[0]).toHaveTextContent('Clean up the client mailing list')
    await expect(rows()[5]).toHaveTextContent('Review the client FAQ')

    await userEvent.click(c.getByRole('button', { name: 'New issue' }))
    const dialog = await screen.findByRole('dialog', { name: 'New issue' })
    await expect(within(dialog).getByRole('button', { name: 'Create issue' })).toBeDisabled()
    await userEvent.type(within(dialog).getByRole('textbox', { name: 'Issue title' }), 'Book the launch venue{Enter}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'New issue' })).not.toBeInTheDocument())
    await expect(args.onCreate).toHaveBeenCalledWith(expect.objectContaining({ id: 'ADV-97', title: 'Book the launch venue' }))
    await expect(tab('All issues')).toHaveTextContent('7')
    await expect(rows().find(row => row.textContent.includes('Book the launch venue'))).toHaveAttribute('data-selected', 'true')
  },
}

export const WithBreadcrumbs: Story = {
  args: { initialOpen: 'ADV-1' },
  argTypes: { initialOpen: { table: { disable: true } } },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('heading', { name: 'Draft the client tax alert' })).toBeVisible()
    await expect(c.getByText('ADV-1', { selector: '[aria-current=page]' })).toBeInTheDocument()
    await userEvent.click(c.getByRole('link', { name: 'Issues' }))
    await expect(c.getAllByRole('listitem')).toHaveLength(6)
    await userEvent.click(c.getByRole('button', { name: /Review the client FAQ/ }))
    await expect(args.onOpen).toHaveBeenCalledWith('ADV-82')
    await expect(c.getByRole('heading', { name: 'Review the client FAQ' })).toBeVisible()
  },
}

export const BreadcrumbTooltip: Story = {
  name: 'With breadcrumbs, an item names itself in a tooltip',
  render: () => (
    <Panel title={<Crumbs items={[{ label: 'Mkt', to: '/team/mkt', tooltip: 'Advisory' }, { label: 'Issues', to: '/issues' }, { label: 'ADV-1' }]} />}>
      <EmptyState title="Breadcrumb tooltips" text="Hover or tab to the first crumb." />
    </Panel>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const named = c.getByRole('link', { name: 'Mkt' })
    await userEvent.hover(named)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Advisory'))
    await userEvent.unhover(named)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.hover(c.getByRole('link', { name: 'Issues' }))
    await new Promise(done => setTimeout(done, 900))
    await expect(screen.queryByRole('tooltip'), 'an item without a tooltip shows none').toBeNull()
    await userEvent.unhover(c.getByRole('link', { name: 'Issues' }))
    for (let i = 0; i < 10 && document.activeElement !== named; i++) await userEvent.tab()
    await expect(named).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Advisory'))
    await userEvent.tab()
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  },
}

export const BreadcrumbFocusBox: Story = {
  name: 'With breadcrumbs, a focused crumb link has a padded round box and a long one fits or ends in an ellipsis',
  render: () => (
    <Panel title={<Crumbs items={[{ label: 'Advisory', to: '/team/mkt' }, { label: 'Spring launch for the new customer portal, its help pages, the onboarding emails, the pricing page and the partner programme', to: '/projects/spring' }, { label: 'ADV-1' }]} />}>
      <EmptyState title="Breadcrumb focus" text="Tab to a crumb." />
    </Panel>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const team = c.getByRole('link', { name: 'Advisory' })
    const text = (el: Element) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect() }
    const crumb = team.closest('.crumb')!.getBoundingClientRect()
    await expect(Math.abs(text(team).left - crumb.left) <= .5, 'the first crumb text starts where the crumbs start').toBe(true)
    for (let i = 0; i < 10 && document.activeElement !== team; i++) await userEvent.tab()
    await expect(team).toHaveFocus()
    const ring = team.getBoundingClientRect(), words = text(team)
    await expect(ring.height).toBeGreaterThanOrEqual(24)
    await expect(ring.left <= words.left - 4 && ring.right >= words.right + 4, 'the focus ring box is at least 4px wider than the text on each side: ' + [ring.left, words.left, words.right, ring.right].join(' ')).toBe(true)
    await expect(getComputedStyle(team).borderRadius, 'the focus ring box is rounded like a menu item').toBe(getComputedStyle(document.documentElement).getPropertyValue('--r-item').trim())
    const long = c.getByRole('link', { name: /Spring launch/ })
    await expect(long.scrollWidth <= long.clientWidth || getComputedStyle(long).textOverflow === 'ellipsis', 'a long crumb fits whole or ends in an ellipsis').toBe(true)
    await expect(long.getBoundingClientRect().right, 'a long crumb stays inside the header').toBeLessThanOrEqual(long.closest('.panel-head')!.getBoundingClientRect().right)
  },
}

const wholeText = (el: Element) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  const style = getComputedStyle(el)
  const room = el.getBoundingClientRect().width - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
  return range.getBoundingClientRect().width <= room + .01
}

export const BreadcrumbPhone: Story = {
  render: () => (
    <Frame style={{ width: 390, maxWidth: '100%' }}>
      <Panel title={<Crumbs items={[{ label: 'Router', to: '/router' }, { label: 'Máy tính của Phòng Kinh doanh và Chăm sóc khách hàng khu vực miền Nam' }]} />} />
    </Frame>
  ),
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    const c = within(canvasElement)
    const router = c.getByRole('link', { name: 'Router' })
    const computer = c.getByText(/^Máy tính/, { selector: '[aria-current=page]' })
    const head = router.closest('.panel-head')!
    await expect(wholeText(router)).toBe(true)
    await expect(computer.clientWidth).toBeGreaterThan(0)
    await expect(computer.scrollWidth).toBeGreaterThan(computer.clientWidth)
    await expect(getComputedStyle(computer).textOverflow).toBe('ellipsis')
    await expect(head.scrollWidth).toBeLessThanOrEqual(head.clientWidth)
  },
}

export const BreadcrumbPhoneDark: Story = { ...BreadcrumbPhone, globals: { theme: 'dark' } }

export const BreadcrumbNarrowPanel: Story = {
  name: 'With breadcrumbs, a long parent crumb in a narrow panel inside a wide window shrinks first and leaves the current crumb whole',
  render: () => (
    <div style={{ width: 352 }}>
      <Panel title={<Crumbs items={[{ label: 'Phòng Kinh doanh và Chăm sóc khách hàng', to: '/team/sales' }, { label: 'Issues' }]} />}>
        <EmptyState title="Narrow panel" text="The window is wide, the panel is not." />
      </Panel>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const link = c.getByRole('link', { name: /Phòng Kinh doanh/ })
    const head = link.closest('.panel-head')!
    await expect(window.innerWidth, 'the window is wide').toBeGreaterThan(900)
    await expect(head.scrollWidth, 'the header does not overflow').toBeLessThanOrEqual(head.clientWidth)
    const last = c.getByText('Issues', { selector: '[aria-current=page]' })
    await expect(wholeText(last), 'the current crumb shows whole').toBe(true)
    const spacer = [...head.children].find(el => el.classList.contains('spacer'))
    await expect(spacer!.getBoundingClientRect().width, 'the parent is cut only when the row has no room left').toBeLessThanOrEqual(1)
    await expect(link.scrollWidth > link.clientWidth && getComputedStyle(link).textOverflow === 'ellipsis', 'the cut parent crumb ends in an ellipsis').toBe(true)
    await expect(c.getByText('Issues', { selector: '[aria-current=page]' }).getBoundingClientRect().right, 'the last crumb stays inside the header').toBeLessThanOrEqual(head.getBoundingClientRect().right)
  },
}

export const BreadcrumbWidePanelLongParent: Story = {
  name: 'With breadcrumbs, a long parent crumb in a full-width panel stays whole while the row has room',
  render: () => (
    <Panel title={<Crumbs items={[{ label: 'Phòng Kinh doanh và Chăm sóc khách hàng khu vực miền Nam và các tỉnh Tây Nguyên', to: '/team/sales' }, { label: 'Issues' }]} />}>
      <EmptyState title="Wide panel" text="The row has room for the whole name." />
    </Panel>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const link = c.getByRole('link', { name: /Phòng Kinh doanh/ })
    await expect(window.innerWidth, 'the window is wide').toBeGreaterThan(1200)
    await expect(wholeText(link), 'the long parent shows whole').toBe(true)
    const last = c.getByText('Issues', { selector: '[aria-current=page]' })
    await expect(wholeText(last), 'the current crumb shows whole').toBe(true)
  },
}

export const Narrow: Story = {
  decorators: [Story => <div style={{ display: 'flex', width: 'min(320px, 100%)', height: 460 }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const panel = c.getByRole('region', { name: 'Issues' })
    await expect(panel.scrollWidth).toBeLessThanOrEqual(panel.clientWidth)
    const tools = c.getByRole('tablist', { name: 'Issue views' }).parentElement!
    await expect(tools.scrollWidth).toBeLessThanOrEqual(tools.clientWidth)
    for (const name of ['New issue', 'Filter', 'Display']) {
      const box = c.getByRole('button', { name }).getBoundingClientRect()
      await expect(box.right).toBeLessThanOrEqual(panel.getBoundingClientRect().right)
    }
    c.getByRole('tab', { name: /^All issues/ }).focus()
    await userEvent.keyboard('{ArrowRight}')
    await expect(c.getByRole('tab', { name: /^Active/ })).toHaveAttribute('aria-selected', 'true')
  },
}

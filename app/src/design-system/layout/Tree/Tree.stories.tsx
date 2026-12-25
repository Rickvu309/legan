import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Frame } from '../../templates/Frame/Frame.tsx'
import { Panel } from '../Panel/Panel.tsx'
import { Sidebar } from '../Sidebar/Sidebar.tsx'
import { SidebarItem } from '../Sidebar/SidebarItem.tsx'
import { Tree, type TreeItem, type TreeMove, type TreeProps, type TreeSection } from './Tree.tsx'

const dark = { globals: { theme: 'dark' } }

const doc = (id: string, label: string, more: Partial<TreeItem> = {}): TreeItem => ({ id, label, icon: 'docRow', ...more })

const REQUIREMENTS: TreeSection[] = [
  { id: 'overview', label: 'Product overview', addLabel: 'New overview page', items: [
    doc('problem', 'Problem to solve'), doc('today', 'How clients pay today'), doc('people', 'Who uses the portal'), doc('measures', 'Measures of success'), doc('limits', 'Technical limits'),
  ] },
  { id: 'features', label: 'Features', addLabel: 'New feature', items: [
    doc('invoices', 'Invoices', { count: 3, countLabel: 'suggestions', children: [
      doc('invoice-list', 'Invoice list'),
      doc('reopen', 'Reopen a paid invoice', { count: 12, countLabel: 'suggestions' }),
      doc('partial', 'Partial payments', { count: 1, countLabel: 'open comment', unread: true, children: [doc('deposit', 'Deposits'), doc('plans', 'Payment plans', { unread: true })] }),
    ] }),
    doc('reminders', 'Reminder emails', { count: 2, countLabel: 'open comments', unread: true, children: [doc('schedule', 'Reminder schedule'), doc('tone', 'Wording for late payers')] }),
    doc('sign-in', 'Client sign in'),
  ] },
]

function moveItem(sections: TreeSection[], move: TreeMove): TreeSection[] {
  let moved: TreeItem | undefined
  const take = (items: TreeItem[]): TreeItem[] => items.flatMap(item => {
    if (item.id === move.id) { moved = item; return [] }
    return [item.children ? { ...item, children: take(item.children) } : item]
  })
  const rest = sections.map(section => ({ ...section, items: take(section.items) }))
  if (!moved) return sections
  const item = moved
  const put = (items: TreeItem[]) => {
    const at = move.before == null ? items.length : items.findIndex(other => other.id === move.before)
    return [...items.slice(0, at), item, ...items.slice(at)]
  }
  const into = (items: TreeItem[]): TreeItem[] => items.map(other => other.id === move.parent ? { ...other, children: put(other.children ?? []) }
    : other.children ? { ...other, children: into(other.children) } : other)
  return rest.map(section => section.id !== move.section ? section : { ...section, items: move.parent == null ? put(section.items) : into(section.items) })
}

const mapItems = (sections: TreeSection[], change: (item: TreeItem) => TreeItem | null): TreeSection[] => {
  const visit = (items: TreeItem[]): TreeItem[] => items.flatMap(item => {
    const next = change(item)
    return next ? [next.children ? { ...next, children: visit(next.children) } : next] : []
  })
  return sections.map(section => ({ ...section, items: visit(section.items) }))
}

function Demo({ sections: initial, selected: first = null, width, height = 620, ...args }: TreeProps & { width?: number, height?: number }) {
  const [sections, setSections] = useState(initial)
  const [selected, setSelected] = useState(first)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [made, setMade] = useState(1)
  const add: TreeProps['onAdd'] = ({ section, parent }) => {
    const id = 'new-' + made
    setMade(made + 1)
    setSections(moveItem([{ id: '', items: [doc(id, 'Untitled')] }, ...sections], { id, section, parent, before: null }).slice(1))
    setSelected(id)
    setRenaming(id)
  }
  return (
    <Frame style={{ height, width }}>
      <Sidebar id="tree-story" label="Requirements">
        <div className="side-head"><span className="side-title">Requirements</span></div>
        <Tree {...args} sections={sections} selected={selected} onOpen={id => { setSelected(id); args.onOpen?.(id) }} onAdd={add}
          renaming={renaming} onRenamingChange={setRenaming}
          onRename={(id, label) => { setSections(mapItems(sections, item => item.id === id ? { ...item, label } : item)); args.onRename?.(id, label) }}
          onMove={move => { setSections(moveItem(sections, move)); args.onMove?.(move) }}
          menu={item => [
            { label: 'Rename', icon: 'pencil', shortcut: 'F2', onSelect: () => setRenaming(item.id) },
            { label: 'Copy link', icon: 'link' },
            { separator: true },
            { label: 'Delete', icon: 'trash', danger: true, onSelect: () => setSections(mapItems(sections, other => other.id === item.id ? null : other)) },
          ]} />
      </Sidebar>
      <Panel title="Client portal" />
    </Frame>
  )
}

const meta = {
  title: 'Organisms/Layout/Tree',
  id: 'layout-tree',
  component: Tree,
  args: { id: 'story-tree', label: 'Requirements', selected: 'reopen', sections: REQUIREMENTS },
  argTypes: {
    id: { control: false, description: 'Storage key. The tree remembers what is collapsed under it.' },
    label: { control: 'text', description: 'What the tree lists, for screen readers.' },
    sections: { control: false, description: 'Sections with their items. Leave the section label out for a plain list. addLabel names its + button, empty shows when it has no items.' },
    selected: { control: 'text', description: 'The open item. Its parents open by themselves.' },
    onOpen: { control: false, description: 'Click or Enter on a row. Rows with a to are links as well.' },
    onAdd: { control: false, description: 'Turns on + on sections and rows.' },
    menu: { control: false, description: 'Actions for a row: its … button, right click and Shift+F10. A Move submenu joins them when the tree can be reordered.' },
    onRename: { control: false, description: 'Turns on renaming in place with F2.' },
    renaming: { control: false, description: 'The row being renamed, when the caller decides, such as right after adding one.' },
    onRenamingChange: { control: false, description: 'Called when renaming starts or ends.' },
    onMove: { control: false, description: 'Turns on dragging and Alt+arrows. before is null for the last place.' },
    canMove: { control: false, description: 'Return false to refuse a place.' },
  },
  render: args => <Demo {...args} />,
  parameters: { layout: 'fullscreen', docs: { description: { component: 'Nested documents in a sidebar. Drag a row between two others to reorder it, onto one to nest it, or sideways at the end of a branch to choose the level. Alt with the arrow keys does the same.' } } },
} satisfies Meta<typeof Tree>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

const rowNamed = (root: HTMLElement, name: string | RegExp) => within(root).getByRole('treeitem', { name })
const order = (root: HTMLElement) => within(root).getAllByRole('treeitem').map(row => row.getAttribute('aria-level') + ' ' + row.dataset['row'])
const countIn = (row: HTMLElement) => row.querySelector<HTMLElement>('.tree-count, .count')!
const partOf = (row: HTMLElement, part: string) => row.querySelector<HTMLElement>(part)!
const tokenColor = (root: HTMLElement, name: string) => {
  const probe = document.createElement('i')
  probe.style.color = `var(${name})`
  root.append(probe)
  const { color } = getComputedStyle(probe)
  probe.remove()
  return color
}
const ghost = () => document.querySelector('.tree-ghost')
const frame = () => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))

async function dragTo(from: HTMLElement, to: HTMLElement, at: number, { dx = 0, drop = true, wait = 0 }: { dx?: number, drop?: boolean, wait?: number } = {}) {
  const a = from.getBoundingClientRect()
  const point = { pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse' }
  const x = a.left + 60
  fireEvent.pointerDown(from.querySelector('.tree-link')!, { ...point, clientX: x, clientY: a.top + 14 })
  fireEvent.pointerMove(from, { ...point, clientX: x + 8, clientY: a.top + 14 })
  await frame()
  const b = to.getBoundingClientRect()
  fireEvent.pointerMove(from, { ...point, clientX: x + dx, clientY: b.top + b.height * at })
  await frame()
  if (wait) await new Promise(resolve => setTimeout(resolve, wait))
  if (drop) fireEvent.pointerUp(from, { ...point, clientX: x + dx, clientY: b.top + b.height * at })
  await new Promise(resolve => setTimeout(resolve, 50))
}

const start = (id: string) => { localStorage.removeItem('legan.tree.' + id); return {} }

export const Links: Story = {
  args: { id: 'story-tree-links', selected: 'plans', sections: mapItems(REQUIREMENTS, item => ({ ...item, to: '/requirements/' + item.id })) },
  parameters: { docs: { description: { story: 'Rows with an address are real links, so a middle click opens a new tab. Selecting a nested page opens its parents.' } } },
  loaders: [() => start('story-tree-links')],
  play: async ({ canvasElement }) => {
    const row = rowNamed(canvasElement, 'Payment plans, unread')
    await expect(row).toHaveAttribute('aria-selected', 'true')
    await expect(row).toHaveAttribute('aria-level', '4')
    await expect(within(row).getByText('Payment plans').closest('a')!.getAttribute('href')).toContain('/requirements/plans')
  },
}

export const Keyboard: Story = {
  args: { id: 'story-tree-keys', selected: null, onOpen: fn() },
  loaders: [() => start('story-tree-keys')],
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    await expect(within(tree).getAllByRole('treeitem').filter(row => row.tabIndex === 0)).toHaveLength(1)
    rowNamed(tree, 'Product overview').focus()
    await userEvent.keyboard('{ArrowDown}')
    const passed = fn((event: KeyboardEvent) => event.defaultPrevented)
    document.addEventListener('keydown', passed, { once: true })
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', ctrlKey: true })
    await expect(passed).toHaveReturnedWith(false)
    await expect(args.onOpen).not.toHaveBeenCalled()
    await expect(rowNamed(tree, 'Problem to solve')).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}{ArrowLeft}')
    await expect(rowNamed(tree, 'Product overview')).toHaveAttribute('aria-expanded', 'false')
    await expect(within(tree).queryByRole('treeitem', { name: 'Problem to solve' })).toBeNull()
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await expect(rowNamed(tree, 'Problem to solve')).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(rowNamed(tree, 'Client sign in')).toHaveFocus()
    await userEvent.keyboard('{Home}')
    await expect(rowNamed(tree, 'Product overview')).toHaveFocus()
    await userEvent.keyboard('reo')
    await expect(rowNamed(tree, /^Reopen/)).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onOpen).toHaveBeenLastCalledWith('reopen')
    await waitFor(() => expect(rowNamed(tree, /^Reopen/)).toHaveAttribute('aria-selected', 'true'))
    await userEvent.tab()
    await expect(within(rowNamed(tree, /^Reopen/)).getByRole('button', { name: 'Add inside Reopen a paid invoice' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(rowNamed(tree, /^Reopen/)).toHaveFocus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await waitFor(() => expect(screen.getByRole('menu')).toHaveFocus())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(rowNamed(tree, /^Reopen/)).toHaveFocus())
  },
}

export const Rename: Story = {
  args: { id: 'story-tree-rename', selected: 'today', onRename: fn() },
  loaders: [() => start('story-tree-rename')],
  parameters: { docs: { description: { story: 'F2 edits the name where it stands. Enter and clicking away save, Escape puts it back, and an empty name is refused.' } } },
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    const row = () => rowNamed(tree, /How clients pay|Paying today/)
    const label = within(row()).getByText(/^How clients pay/).getBoundingClientRect()
    const height = tree.getBoundingClientRect().height
    row().focus()
    await userEvent.keyboard('{F2}')
    const field = () => within(tree).getByRole<HTMLInputElement>('textbox')
    await expect(field()).toHaveFocus()
    const box = field().getBoundingClientRect()
    await expect(box.left).toBe(label.left)
    await expect(box.top + box.height / 2).toBeCloseTo(label.top + label.height / 2, 0)
    await expect(tree.getBoundingClientRect().height).toBe(height)
    await userEvent.clear(field())
    await userEvent.keyboard('{Enter}')
    await expect(field()).toHaveAttribute('aria-invalid', 'true')
    await userEvent.keyboard('Paying')
    fireEvent.keyDown(field(), { key: 'Enter', isComposing: true })
    await expect(field()).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(args.onRename).not.toHaveBeenCalled()
    await waitFor(() => expect(row()).toHaveFocus())
    await userEvent.keyboard('{F2}Paying today{Enter}')
    await expect(args.onRename).toHaveBeenLastCalledWith('today', 'Paying today')
    await waitFor(() => expect(row()).toHaveFocus())
    await userEvent.keyboard('{F2}How clients pay now')
    await userEvent.click(rowNamed(tree, 'Technical limits'))
    await expect(args.onRename).toHaveBeenCalledTimes(2)
    await waitFor(() => expect(within(tree).queryByRole('textbox')).toBeNull())
  },
}

export const AddAndName: Story = {
  args: { id: 'story-tree-add', selected: 'schedule' },
  loaders: [() => start('story-tree-add')],
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    await userEvent.click(within(tree).getByRole('button', { name: 'New feature' }))
    const field = await within(tree).findByRole('textbox')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('Payment receipts{Enter}')
    await waitFor(() => expect(rowNamed(tree, 'Payment receipts')).toHaveFocus())
    await expect(order(tree).at(-1)).toBe('2 new-1')
  },
}

export const MoveByKeyboard: Story = {
  args: { id: 'story-tree-move', selected: 'reminders', onMove: fn() },
  loaders: [() => start('story-tree-move')],
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    const row = () => rowNamed(tree, /^Client sign in/)
    row().focus()
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'sign-in', section: 'features', parent: null, before: 'reminders' })
    await waitFor(() => expect(row()).toHaveFocus())
    await expect(within(canvasElement).getByText('Client sign in moved to 2 of 3 in Features')).toBeInTheDocument()
    await userEvent.keyboard('{Alt>}{ArrowRight}{/Alt}')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'sign-in', section: 'features', parent: 'invoices', before: null })
    await waitFor(() => expect(row()).toHaveAttribute('aria-level', '3'))
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'sign-in', section: 'features', parent: null, before: 'reminders' })
    await userEvent.keyboard('{Alt>}{ArrowUp}{ArrowUp}{/Alt}')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'sign-in', section: 'overview', parent: null, before: null })
    await userEvent.keyboard('{Alt>}{ArrowLeft}{/Alt}')
    await expect(within(canvasElement).getByText('Client sign in can’t move out of here')).toBeInTheDocument()
    await expect(args.onMove).toHaveBeenCalledTimes(5)
  },
}

export const Drag: Story = {
  args: { id: 'story-tree-drag', selected: 'today', onMove: fn(), onOpen: fn(), canMove: move => move.parent !== 'sign-in' },
  loaders: [() => start('story-tree-drag')],
  parameters: { docs: { description: { story: 'Edges of a row reorder, its middle nests. Client sign in refuses children here, so its middle falls back to the nearer edge.' } } },
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    const row = (name: RegExp) => rowNamed(tree, name)
    await dragTo(row(/^Technical/), row(/^Problem/), .1)
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'limits', section: 'overview', parent: null, before: 'problem' })
    await dragTo(row(/^Technical/), row(/^Who uses/), .5)
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'limits', section: 'overview', parent: 'people', before: null })
    await waitFor(() => expect(row(/^Technical/)).toHaveAttribute('aria-level', '3'))
    await dragTo(row(/^Technical/), row(/^Technical/), .9, { dx: -20 })
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'limits', section: 'overview', parent: null, before: 'measures' })
    const calls = (args.onMove as ReturnType<typeof fn>).mock.calls.length
    await dragTo(row(/^Invoices/), row(/^Payment plans/), .5)
    await expect(args.onMove).toHaveBeenCalledTimes(calls)
    await dragTo(row(/^Problem/), row(/^Client sign in/), .4)
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'problem', section: 'features', parent: null, before: 'sign-in' })
    await dragTo(row(/^How clients/), row(/^Reminder emails/), .5, { drop: false })
    await expect(ghost()).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await expect(ghost()).toBeNull()
    await expect(document.documentElement).not.toHaveAttribute('data-tree-drag')
    const point = { pointerId: 2, isPrimary: true, button: 0, pointerType: 'mouse', clientX: 60, clientY: 60 }
    fireEvent.pointerDown(within(row(/^Client sign in/)).getByText('Client sign in'), point)
    fireEvent.pointerUp(row(/^Client sign in/), point)
    await expect(document.documentElement).not.toHaveAttribute('data-tree-drag')
    fireEvent.pointerUp(tree, { pointerId: 1 })
    await expect(args.onMove).toHaveBeenCalledTimes(calls + 1)
    await expect(args.onOpen).not.toHaveBeenCalled()
    await userEvent.click(within(row(/^Reminder emails/)).getByRole('button', { name: /^Collapse/, hidden: true }))
    await expect(row(/^Reminder emails/)).toHaveAttribute('aria-expanded', 'false')
    await dragTo(row(/^How clients/), row(/^Reminder emails/), .5, { wait: 800 })
    await expect(row(/^Reminder emails/)).toHaveAttribute('aria-expanded', 'true')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'today', section: 'features', parent: 'reminders', before: null })
  },
}

export const WithSidebarItems: Story = {
  args: { id: 'story-tree-beside', selected: 'one', onOpen: fn(), sections: [{ id: 'pages', items: [doc('one', 'Invoices', { count: 3, countLabel: 'suggestions' }), doc('two', 'Client sign in')] }] },
  render: args => (
    <div style={{ width: 220 }}>
      <SidebarItem icon="docRow" current count={3} countLabel="suggestions" onClick={() => {}}>Invoices</SidebarItem>
      <SidebarItem icon="docRow" onClick={() => {}}>Client sign in</SidebarItem>
      <Tree {...args} />
    </div>
  ),
  parameters: { layout: 'padded', docs: { description: { story: 'A plain list has no section label. Its rows are the same as SidebarItem, so both can share a sidebar.' } } },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const item = c.getByRole('button', { name: 'Invoices 3 suggestions' }), row = rowNamed(canvasElement, 'Invoices, 3 suggestions')
    const at = (el: HTMLElement, part: HTMLElement) => { const r = part.getBoundingClientRect(), box = el.getBoundingClientRect(); return [r.left - box.left, r.top - box.top].map(Math.round) }
    await expect(row.getBoundingClientRect().height).toBe(item.getBoundingClientRect().height)
    await expect(at(row, within(row).getByText('Invoices'))).toEqual(at(item, within(item).getByText('Invoices')))
    await expect(at(row, countIn(row))).toEqual(at(item, countIn(item)))
  },
}

export const Collapsed: Story = {
  args: { id: 'story-tree-collapsed', selected: 'today' },
  loaders: [() => { localStorage.setItem('legan.tree.story-tree-collapsed', JSON.stringify(['invoices', 'section:overview'])); return {} }],
  parameters: { docs: { description: { story: 'What is collapsed comes back next time, except around the open page. A closed parent keeps a dot when something inside is unread.' } } },
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    await expect(rowNamed(tree, 'Product overview')).toHaveAttribute('aria-expanded', 'true')
    await expect(rowNamed(tree, 'Invoices, 3 suggestions, unread inside')).toHaveAttribute('aria-expanded', 'false')
  },
}

export const Counts: Story = {
  args: { id: 'story-tree-counts', selected: 'reopen', sections: [{ id: 'features', label: 'Features', addLabel: 'New feature', items: [
    doc('invoices', 'Invoices', { counts: [{ icon: 'edit', count: 3, label: 'suggestions' }, { icon: 'chat', count: 2, label: 'comments' }] }),
    doc('reopen', 'Reopen a paid invoice', { counts: [{ icon: 'edit', count: 12, label: 'suggestions' }, { icon: 'chat', count: 1, label: 'comment' }], unread: true }),
    doc('reminders', 'Reminder emails', { counts: [{ icon: 'edit', count: 0, label: 'suggestions' }, { icon: 'chat', count: 4, label: 'comments' }] }),
    doc('sign-in', 'Client sign in', { count: 7, countLabel: 'suggestions' }),
  ] }] },
  loaders: [() => start('story-tree-counts')],
  parameters: { docs: { description: { story: 'Suggestions and comments side by side, each with its own icon. The numbers stay while the actions show, are read out with the name, and are spelled out in the tooltip. Zero is left out.' } } },
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    const row = rowNamed(tree, 'Invoices, 3 suggestions, 2 comments')
    await expect(rowNamed(tree, 'Reminder emails, 4 comments')).toBeVisible()
    rowNamed(tree, 'Features').focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(row).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible())
    await expect(screen.getByRole('tooltip')).toHaveTextContent('3 suggestions, 2 comments')
    await expect(countIn(row)).toBeVisible()
  },
}

export const LongText: Story = {
  args: { id: 'story-tree-long', selected: 'l4', sections: [{ id: 'long', label: 'Yêu cầu dành cho khách hàng và đối tác thanh toán', items: [
    doc('l0', 'Nhắc khách hàng thanh toán hóa đơn quá hạn qua thư điện tử', { count: 1204, countLabel: 'suggestions', unread: true }),
    doc('l1', 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaften', { children: [
      doc('l2', 'Reopening an invoice after a partial refund', { children: [doc('l3', 'Who may reopen it', { children: [doc('l5', 'Only the owner', { children: [doc('l6', 'Unless they left', { children: [doc('l4', 'Then the finance lead takes over', { count: 7, countLabel: 'open comments', unread: true })] })] })] })] }),
    ] }),
    doc('l7', 'Q'),
  ] }] },
  render: args => <div style={{ width: 320, padding: '0 var(--space-3)', background: 'var(--shell)' }}><Tree {...args} onAdd={() => {}} menu={() => [{ label: 'Rename', icon: 'pencil' }]} /></div>,
  loaders: [() => start('story-tree-long')],
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    await expect(tree.scrollWidth).toBeLessThanOrEqual(tree.clientWidth)
    rowNamed(tree, /^Q$/).focus()
    await userEvent.keyboard('{ArrowUp}{ArrowUp}{Home}{ArrowDown}')
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Nhắc khách hàng'))
    await userEvent.keyboard('{End}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  },
}

export const ManyItems: Story = {
  args: { id: 'story-tree-many', selected: 'WO-388', onMove: undefined, sections: [{ id: 'orders', label: 'Work orders', addLabel: 'New work order', items: Array.from({ length: 100 }, (_, i) => doc('G-' + i, 'Release ' + (i + 1), {
    children: Array.from({ length: 4 }, (_, j) => doc('WO-' + (i * 4 + j + 1), `Work order ${i * 4 + j + 1}`, j === 1 ? { count: i + 1, countLabel: 'comments' } : {})),
  })) }] },
  loaders: [() => start('story-tree-many')],
  play: async ({ canvasElement }) => {
    const seen = (row: Element) => { const r = row.getBoundingClientRect(), s = row.closest('.side')!.getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom }
    const row = within(canvasElement).getByText('Work order 388').closest<HTMLElement>('[role=treeitem]')!
    await expect(seen(row)).toBe(true)
    row.focus()
    await userEvent.keyboard('{Home}')
    await expect(document.activeElement).toHaveAttribute('data-row', 'section:orders')
    await expect(seen(document.activeElement!)).toBe(true)
    await userEvent.keyboard('{End}')
    await expect(document.activeElement).toHaveAttribute('data-row', 'WO-400')
    await expect(seen(document.activeElement!)).toBe(true)
  },
}

const THOUSANDS: TreeSection[] = [
  { id: 'overview', label: 'Overview', addLabel: 'New page', items: Array.from({ length: 3 }, (_, i) => doc('O-' + i, 'Page ' + i)) },
  { id: 'features', label: 'Features', addLabel: 'New feature', items: Array.from({ length: 300 }, (_, i) => doc('F-' + i, 'Feature ' + i, { children: Array.from({ length: 9 }, (_, j) => doc(`F-${i}-${j}`, `Part ${i}.${j}`)) })) },
]
const drawnIn = (tree: HTMLElement) => within(tree).getAllByRole('treeitem')
const inSight = (row: Element) => { const r = row.getBoundingClientRect(), s = row.closest('.side')!.getBoundingClientRect(); return r.top >= s.top && r.bottom <= s.bottom }
const places = (row: Element) => ['aria-level', 'aria-posinset', 'aria-setsize'].map(name => Number(row.getAttribute(name)))
const gapsInSight = (tree: HTMLElement) => [...tree.querySelectorAll('.tree-gap')].filter(gap => { const r = gap.getBoundingClientRect(), s = gap.closest('.side')!.getBoundingClientRect(); return r.bottom > s.top + 1 && r.top < s.bottom - 1 })

export const Thousands: Story = {
  args: { id: 'story-tree-thousands', selected: 'F-150-4', onMove: fn(), onRename: fn(), sections: THOUSANDS },
  loaders: [() => start('story-tree-thousands')],
  parameters: { docs: { description: { story: 'Past a hundred rows only the rows near the view are in the page. The rest keep their room, so the scrollbar is right. Every key reaches every row, and each row says its real level and place. The browser’s own find does not reach rows out of view, so give a long tree a filter.' } } },
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    const side = tree.closest('.side')!
    const here = () => document.activeElement!
    await expect(drawnIn(tree).length).toBeLessThan(200)
    const open = rowNamed(tree, 'Part 150.4')
    await expect(inSight(open)).toBe(true)
    await expect(places(open)).toEqual([3, 5, 9])
    open.focus()
    await userEvent.keyboard('{End}')
    await expect(here()).toHaveAttribute('data-row', 'F-299-8')
    await expect(inSight(here())).toBe(true)
    await expect(places(here())).toEqual([3, 9, 9])
    await userEvent.keyboard('{ArrowLeft}')
    await expect(here()).toHaveAttribute('data-row', 'F-299')
    await expect(places(here())).toEqual([2, 300, 300])
    await userEvent.keyboard('{Home}{ArrowDown}')
    await expect(here()).toHaveAttribute('data-row', 'O-0')
    await userEvent.keyboard('feature 200')
    await expect(here()).toHaveAttribute('data-row', 'F-200')
    await expect(inSight(here())).toBe(true)
    side.scrollTop = 0
    await waitFor(() => expect(gapsInSight(tree)).toHaveLength(0))
    await expect(here(), 'the row keeps the focus out of view').toHaveAttribute('data-row', 'F-200')
    await userEvent.keyboard('{ArrowLeft}')
    await expect(here()).toHaveAttribute('aria-expanded', 'false')
    await userEvent.keyboard('{ArrowDown}')
    await expect(here()).toHaveAttribute('data-row', 'F-201')
    await expect(inSight(here())).toBe(true)
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'F-201', section: 'features', parent: null, before: 'F-200' })
    await waitFor(() => expect(here()).toHaveAttribute('aria-posinset', '201'))
    await expect(here()).toHaveAttribute('data-row', 'F-201')
    await userEvent.keyboard('{F2}Renamed far down{Enter}')
    await expect(args.onRename).toHaveBeenLastCalledWith('F-201', 'Renamed far down')
    await waitFor(() => expect(rowNamed(tree, 'Renamed far down')).toHaveFocus())
    for (const at of [.1, .9, .3]) {
      side.scrollTop = side.scrollHeight * at
      await waitFor(() => expect(gapsInSight(tree), `at ${at}`).toHaveLength(0))
    }
  },
}

export const DragInThousands: Story = {
  args: { id: 'story-tree-drag-thousands', selected: 'F-150', onMove: fn(), sections: THOUSANDS },
  loaders: [() => start('story-tree-drag-thousands')],
  play: async ({ canvasElement, args }) => {
    const tree = within(canvasElement).getByRole('tree')
    await dragTo(rowNamed(tree, 'Feature 150'), rowNamed(tree, 'Part 149.7'), .1)
    await expect(args.onMove).toHaveBeenLastCalledWith({ id: 'F-150', section: 'features', parent: 'F-149', before: 'F-149-7' })
    await waitFor(() => expect(rowNamed(tree, 'Feature 150')).toHaveAttribute('aria-level', '3'))
    const side = tree.closest('.side')!, top = side.scrollTop
    const from = rowNamed(tree, 'Feature 148'), a = from.getBoundingClientRect(), b = side.getBoundingClientRect()
    const point = { pointerId: 1, isPrimary: true, button: 0, pointerType: 'mouse', clientX: a.left + 60 }
    fireEvent.pointerDown(within(from).getByText('Feature 148'), { ...point, clientY: a.top + 14 })
    fireEvent.pointerMove(from, { ...point, clientY: a.top + 30 })
    fireEvent.pointerMove(from, { ...point, clientY: b.bottom - 4 })
    await waitFor(() => expect(side.scrollTop, 'the edge scrolls').toBeGreaterThan(top + 2500), { timeout: 10_000 })
    await expect(ghost()).toBeInTheDocument()
    await expect(gapsInSight(tree)).toHaveLength(0)
    fireEvent.pointerMove(from, { ...point, clientY: (b.top + b.bottom) / 2 })
    await frame()
    fireEvent.pointerUp(from, { ...point, clientY: (b.top + b.bottom) / 2 })
    await waitFor(() => expect(args.onMove).toHaveBeenCalledTimes(2))
    await waitFor(() => expect(inSight(rowNamed(tree, 'Feature 148'))).toBe(true))
  },
}

export const Empty: Story = {
  args: { id: 'story-tree-empty', selected: null, sections: [{ id: 'overview', label: 'Product overview', addLabel: 'New overview page', items: [], empty: 'No pages' }, { id: 'features', label: 'Features', addLabel: 'New feature', items: [], empty: 'No features' }] },
  loaders: [() => start('story-tree-empty')],
  play: async ({ canvasElement }) => {
    await expect(rowNamed(canvasElement, 'Features')).toHaveAccessibleDescription('No features')
  },
}

export const ItemStatus: Story = {
  args: { id: 'story-tree-status', selected: 'signed', sections: [{ id: 'plans', label: 'Plans', items: [
    doc('signed', 'Client sign in', { status: { icon: 'check', tone: 'success', label: 'Approved', attention: false } }),
    doc('changed', 'Reminder schedule', { count: 2, countLabel: 'open comments', status: { icon: 'alert', tone: 'warning', label: 'Changed since approval', attention: true } }),
    doc('waiting', 'Payment plans', { count: 1, countLabel: 'suggestion', status: { icon: 'clock', tone: 'info', label: 'Needs a decision', attention: true, priority: true } }),
    doc('plain', 'Invoices', { count: 3, countLabel: 'suggestions' }),
  ] }] },
  loaders: [() => start('story-tree-status')],
  parameters: { docs: { description: { story: 'A status puts a small mark on the icon in its own color. A row that needs attention shows its count in the accent color, and one that needs a decision shows a warning instead of the count.' } } },
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    const row = (name: RegExp) => rowNamed(tree, name)
    const ink = (name: RegExp, part: string) => getComputedStyle(partOf(row(name), part)).color
    const token = (name: string) => tokenColor(tree, name)
    await expect(ink(/^Client sign in/, '.tree-state .ico')).toBe(token('--tone-success-text'))
    await expect(ink(/^Reminder schedule/, '.tree-state .ico')).toBe(token('--tone-warning-text'))
    await expect(ink(/^Payment plans/, '.tree-state .ico')).toBe(token('--tone-info-text'))
    await expect(ink(/^Reminder schedule/, '.tree-count')).toBe(token('--accent-text'))
    await expect(ink(/^Payment plans/, '.tree-status .ico')).toBe(token('--accent-text'))
    await expect(ink(/^Invoices/, '.tree-count')).not.toBe(token('--accent-text'))
    const icon = partOf(row(/^Client sign in/), '.tree-icon').getBoundingClientRect()
    const mark = partOf(row(/^Client sign in/), '.tree-state').getBoundingClientRect()
    await expect(mark.right).toBeGreaterThan(icon.right)
    await expect(mark.bottom).toBeGreaterThan(icon.bottom)
  },
}

export const Narrow: Story = {
  args: { id: 'story-tree-narrow', selected: 'reopen', sections: [...REQUIREMENTS, ...ItemStatus.args!.sections!] },
  render: args => <div style={{ boxSizing: 'border-box', width: 200, padding: '0 var(--space-3)', background: 'var(--shell)' }}><Tree {...args} onAdd={() => {}} menu={() => [{ label: 'Rename', icon: 'pencil' }]} /></div>,
  loaders: [() => start('story-tree-narrow')],
  parameters: { docs: { description: { story: 'The narrowest a person can drag the sidebar. The name gives way, and the actions of the row with the focus stay inside it.' } } },
  play: async ({ canvasElement }) => {
    const tree = within(canvasElement).getByRole('tree')
    await expect(tree.scrollWidth).toBeLessThanOrEqual(tree.clientWidth)
    const edge = tree.getBoundingClientRect().right
    rowNamed(tree, 'Product overview').focus()
    await userEvent.keyboard('{Home}')
    for (const row of drawnIn(tree)) {
      await expect(row).toHaveFocus()
      await expect(partOf(row, '.tree-label').getBoundingClientRect().width, row.dataset['row']).toBeGreaterThanOrEqual(24)
      for (const action of within(row).getAllByRole('button', { name: /^(Add|New|Actions)/ })) {
        await expect(action).toBeVisible()
        await expect(action.getBoundingClientRect().right).toBeLessThanOrEqual(edge)
      }
      await userEvent.keyboard('{ArrowDown}')
    }
    await userEvent.keyboard('{Home}')
  },
}

export const Dark: Story = {
  ...dark,
  args: { id: 'story-tree-dark', selected: 'reopen', sections: [...Counts.args!.sections!, ...ItemStatus.args!.sections!, { id: 'overview', label: 'Product overview', addLabel: 'New overview page', items: [], empty: 'No pages' }] },
  loaders: [() => start('story-tree-dark')],
}

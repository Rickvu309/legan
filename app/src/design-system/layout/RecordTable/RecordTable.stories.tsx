import type { Meta, StoryObj } from '@storybook/react-vite'
import { useMemo, useState, type ReactNode } from 'react'
import { expect, fireEvent, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { CellText, RecordTable, type RecordTableColumn, type RecordTableLayout, type RecordTableMove, type RecordTableProps } from './RecordTable.tsx'
import type { DataTableGroup, DataTableKey, DataTableSort } from '../DataTable/DataTable.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { Avatar, usePerson } from '../../components/data-display/Avatar/Avatar.tsx'
import { PriorityIcon, priorityLabel } from '../../components/data-display/Priority/Priority.tsx'
import { Tag, type Tone } from '../../components/data-display/Tag/Tag.tsx'
import type { MenuItem } from '../../overlays/Menu/Menu.tsx'

const dark = { globals: { theme: 'dark' } }

type State = 'backlog' | 'ready' | 'building' | 'review' | 'blocked' | 'done'
type Level = 'urgent' | 'high' | 'medium' | 'low'

interface WorkOrder {
  id: string
  name: string
  phase: 'p1' | 'p2' | 'p3'
  state: State
  level: Level
  owner: string
  due: string
  criteria: number
  parent?: string
}

const STATES: Record<State, { label: string, tone: Tone, icon: string }> = {
  backlog: { label: 'Backlog', tone: 'neutral', icon: 'clock' },
  ready: { label: 'Ready', tone: 'info', icon: 'statusTodo' },
  building: { label: 'In progress', tone: 'progress', icon: 'statusInProgress' },
  review: { label: 'In review', tone: 'review', icon: 'statusInReview' },
  blocked: { label: 'Blocked', tone: 'danger', icon: 'xCircle' },
  done: { label: 'Completed', tone: 'success', icon: 'checkCircle' },
}
const STATE_IDS = Object.keys(STATES) as State[]
const LEVELS: Level[] = ['urgent', 'high', 'medium', 'low']
const OWNERS = ['ln', 'hp', 'tn']
const PHASES = [
  { id: 'p3', label: 'Phase 3', meta: 'Dec 13 to Jan 9' },
  { id: 'p2', label: 'Phase 2', meta: 'Nov 15 to Dec 12', badge: <Tag>Current</Tag> },
  { id: 'p1', label: 'Phase 1', meta: 'Oct 18 to Nov 14' },
] as const

const ORDERS: WorkOrder[] = [
  { id: 'WO-14', name: 'Keep card details for the next invoice', phase: 'p3', state: 'backlog', level: 'medium', owner: 'ln', due: 'Jan 8', criteria: 3 },
  { id: 'WO-4', name: 'Add a pay button to overdue invoices', phase: 'p2', state: 'building', level: 'high', owner: 'ln', due: 'Dec 2', criteria: 5 },
  { id: 'WO-6', name: 'Show which invoice lines changed since the client approved the estimate', phase: 'p2', state: 'ready', level: 'medium', owner: 'hp', due: 'Dec 4', criteria: 4 },
  { id: 'WO-7', name: 'Say why a payment did not go through', phase: 'p2', state: 'blocked', level: 'medium', owner: 'ln', due: 'Dec 5', criteria: 2 },
  { id: 'WO-13', name: 'Match the reminder time to the help page', phase: 'p2', state: 'ready', level: 'low', owner: 'tn', due: 'Dec 9', criteria: 1 },
  { id: 'WO-17', name: 'Count reminder emails per client', phase: 'p2', state: 'review', level: 'low', owner: 'hp', due: 'Dec 11', criteria: 3 },
  { id: 'WO-1', name: 'Add reminder tables to the invoice database', phase: 'p1', state: 'done', level: 'high', owner: 'ln', due: 'Oct 24', criteria: 6 },
  { id: 'WO-11', name: 'One download link per invoice', phase: 'p1', state: 'done', level: 'medium', owner: 'tn', due: 'Nov 12', criteria: 2 },
]

const many = (count: number): WorkOrder[] => Array.from({ length: count }, (_, i) => ({
  ...ORDERS[i % ORDERS.length]!, id: 'WO-' + (i + 1), phase: i < count / 5 ? 'p3' : i < count * .6 ? 'p2' : 'p1', state: STATE_IDS[i % 6]!, level: LEVELS[i % 4]!, owner: OWNERS[i % 3]!,
}))

function Owner({ id }: { id: string }) {
  const person = usePerson(id)
  return <><Avatar id={id} size={18} /><CellText>{person?.name}</CellText></>
}
const StateTag = ({ state }: { state: State }) => <Tag tone={STATES[state].tone} icon={STATES[state].icon}>{STATES[state].label}</Tag>
const LevelTag = ({ level }: { level: Level }) => <Tag iconNode={<PriorityIcon priority={level} />}>{priorityLabel(level)}</Tag>

type Change = (id: string, next: Partial<WorkOrder>) => void

const columnsFor = (change: Change): RecordTableColumn<WorkOrder>[] => [
  { key: 'name', label: 'Name', sortable: true, render: order => <CellText trail={order.id}>{order.name}</CellText> },
  { key: 'state', label: 'Status', width: 148, sortable: true, render: order => <StateTag state={order.state} />, menu: order => ({
    label: 'Status', items: STATE_IDS.map(id => ({ id, label: STATES[id].label, icon: STATES[id].icon, radio: true, checked: order.state === id, onSelect: () => change(order.id, { state: id }) })),
  }) },
  { key: 'level', label: 'Priority', width: 124, sortable: true, foldBelow: 560, render: order => <LevelTag level={order.level} />, menu: order => ({
    label: 'Priority', items: LEVELS.map(id => ({ id, label: priorityLabel(id), iconNode: <PriorityIcon priority={id} />, radio: true, checked: order.level === id, onSelect: () => change(order.id, { level: id }) })),
  }) },
  { key: 'owner', label: 'Assignee', width: 164, sortable: true, foldBelow: 760, render: order => <Owner id={order.owner} />, menu: order => ({
    label: 'Assignee', search: true, placeholder: 'Assign to…', items: OWNERS.map(id => ({ id, label: <Named id={id} />, searchText: id, iconNode: <Avatar id={id} size={16} />, radio: true, checked: order.owner === id, onSelect: () => change(order.id, { owner: id }) })),
  }) },
]
function Named({ id }: { id: string }) {
  return <>{usePerson(id)?.name}</>
}
const MORE_COLUMNS: RecordTableColumn<WorkOrder>[] = [
  { key: 'due', label: 'Due', width: 104, sortable: true, foldBelow: 900 },
  { key: 'criteria', label: 'Criteria', width: 96, align: 'right', sortable: true, foldBelow: 900 },
]

const valueOf = (order: WorkOrder, key: string) => key === 'state' ? STATE_IDS.indexOf(order.state) : key === 'level' ? LEVELS.indexOf(order.level) : key === 'criteria' ? order.criteria : String(order[key as keyof WorkOrder])
function sorted(orders: WorkOrder[], sort: DataTableSort | null) {
  if (!sort) return orders
  const dir = sort.dir === 'desc' ? -1 : 1
  return [...orders].sort((a, b) => { const x = valueOf(a, sort.key), y = valueOf(b, sort.key); return (x < y ? -1 : x > y ? 1 : 0) * dir })
}

function moved(orders: WorkOrder[], { id, group, before }: RecordTableMove) {
  const order = orders.find(each => each.id === id)
  if (!order) return orders
  const rest = orders.filter(each => each.id !== id)
  const spot = before == null ? rest.length : rest.findIndex(each => each.id === before)
  return [...rest.slice(0, spot), { ...order, phase: PHASES.find(phase => phase.id === group)?.id ?? order.phase }, ...rest.slice(spot)]
}

type Args = Partial<RecordTableProps<WorkOrder>> & { orders?: WorkOrder[], grouped?: boolean, byState?: boolean, more?: boolean, onAdd?: (phase: string) => void }

function WorkOrders({ orders: initial = ORDERS, grouped = true, byState = false, more = false, onAdd, ...args }: Args) {
  const [orders, setOrders] = useState(initial)
  const [sort, setSort] = useState<DataTableSort | null>(null)
  const [layout, setLayout] = useState<RecordTableLayout>(args.layout ?? {})
  const [selected, setSelected] = useState<DataTableKey[]>([...(args.selectedIds ?? [])])
  const [openId, setOpenId] = useState<DataTableKey | null>(args.openId ?? null)
  const [closed, setClosed] = useState<string[]>([])
  const columns = useMemo(() => {
    const base = columnsFor((id, next) => setOrders(list => list.map(order => order.id === id ? { ...order, ...next } : order)))
    return more ? [...base, ...MORE_COLUMNS] : base
  }, [more])
  const shown = useMemo(() => sorted(orders, sort), [orders, sort])
  const groups = useMemo(() => byState ? STATE_IDS.map((id): DataTableGroup<WorkOrder> => ({ id, label: STATES[id].label, rows: shown.filter(order => order.state === id) })) : grouped ? PHASES.map((phase): DataTableGroup<WorkOrder> => ({
    ...phase, glyph: <Icon name="calendar" />, rows: shown.filter(order => order.phase === phase.id), open: !closed.includes(phase.id), keepEmpty: initial.length > 0,
    onToggle: () => setClosed(list => list.includes(phase.id) ? list.filter(id => id !== phase.id) : [...list, phase.id]),
    addLabel: 'Add work order…', onAdd: () => onAdd?.(phase.id),
  })) : null, [byState, grouped, shown, closed, initial.length, onAdd])
  return (
    <RecordTable<WorkOrder> label="Work orders" footer={`${orders.length.toLocaleString('en')} work orders`} fill {...args} columns={columns} rows={shown} groups={groups}
      sort={sort} onSort={next => { setSort(next); args.onSort?.(next) }} {...(args.onSortClear && { onSortClear: () => { setSort(null); args.onSortClear?.() } })}
      layout={layout} {...(args.onLayoutChange && { onLayoutChange: next => { setLayout(next); args.onLayoutChange?.(next) } })}
      selectedIds={selected} {...(args.onSelect && { onSelect: ids => { setSelected(ids); args.onSelect?.(ids) } })}
      {...(args.onRowMove && { onRowMove: move => { setOrders(list => moved(list, move)); args.onRowMove?.(move) } })}
      openId={openId} {...(args.onRowClick && { onRowClick: (order, event) => { setOpenId(order.id); args.onRowClick?.(order, event) } })} />
  )
}

const actionsOf = (order: WorkOrder): MenuItem[] => [
  { id: 'open', label: 'Open ' + order.id, icon: 'openOut', onSelect: () => {} },
  { id: 'copy', label: 'Copy link', icon: 'link', onSelect: () => {} },
  { separator: true },
  { id: 'delete', label: 'Delete…', icon: 'trash', danger: true, onSelect: () => {} },
]

const Screen = ({ children, width, height = 560 }: { children?: ReactNode, width?: number | undefined, height?: number }) => <div style={{ display: 'flex', width, height, background: 'var(--panel)' }}>{children}</div>

const meta = {
  title: 'Organisms/Layout/Record table',
  id: 'layout-recordtable',
  component: RecordTable as never,
  args: { onRowClick: fn(), onSort: fn(), onSortClear: fn(), onLayoutChange: fn(), onSelect: fn(), onAdd: fn() },
  argTypes: {
    label: { control: 'text', description: 'Accessible name of the table.' },
    columns: { table: { type: { summary: 'RecordTableColumn[]' } }, control: false, description: 'As in Data table, plus name, minWidth, fixed, foldBelow (hide under this table width) and menu (the cell opens a menu). Keep it in a constant or useMemo.' },
    rows: { table: { type: { summary: 'Row[]' } }, control: false, description: 'Rows in display order. The table never sorts them.' },
    groups: { table: { type: { summary: 'DataTableGroup[]' } }, control: false, description: 'Sections: id, label, rows, glyph, meta, badge, open, onToggle, onAdd.' },
    rowKey: { table: { type: { summary: 'string | ((row, index) => string | number)' } }, control: false, description: 'Field or function that gives each row a stable key. Default "id".' },
    sort: { table: { type: { summary: '{ key, dir } | null' } }, control: 'object', description: 'The current sort: key and dir.' },
    onSort: { table: { type: { summary: '(sort: { key, dir }) => void' } }, description: 'A press on a head sorts up, then down. The head menu sets a direction.' },
    onSortClear: { table: { type: { summary: '() => void' } }, description: 'For a list with an order of its own. The third press on a head, or choosing the direction that is on, calls it. Without it a head goes up and down.' },
    layout: { table: { type: { summary: '{ order, hidden, widths }' } }, control: 'object', description: 'What the person changed: order, hidden and widths. Save it as it is.' },
    onLayoutChange: { table: { type: { summary: '(layout) => void' } }, description: 'Turns on resize, move and hide in the head.' },
    fill: { control: 'boolean', description: 'Fills its parent and scrolls by itself, with a sticky head, group heads and first column, and virtual rows.' },
    growOnPhone: { control: 'boolean', description: 'For a table whose rows carry text a person must read in full on a phone. There a row grows to fit its cells. Render that text outside CellText and let it wrap, because CellText stops after three lines.' },
    selectedIds: { table: { type: { summary: '(string | number)[] | Set' } }, control: 'object', description: 'Keys of the selected rows.' },
    onSelect: { table: { type: { summary: '(ids) => void' } }, description: 'Turns on the checkboxes. Shift picks a range.' },
    openId: { table: { type: { summary: 'string | number | null' } }, control: 'text', description: 'The row whose record is open beside or over the table.' },
    onRowClick: { table: { type: { summary: '(row, event) => void' } }, description: 'Click or Enter on a row.' },
    rowActions: { table: { type: { summary: '(row) => MenuItem[]' } }, control: false, description: 'Menu items for a row, by its button, right click or Shift+F10.' },
    onRowMove: { table: { type: { summary: '({ id, group, before }) => void' } }, description: 'Turns on dragging a row. before is the row it goes in front of, or null for last. While a sort is on a row can only go to another group.' },
    canRowMove: { table: { type: { summary: '({ id, group, before }) => true | string' } }, control: false, description: 'A string refuses the move and is shown beside the pointer.' },
    showActions: { control: 'boolean', description: 'Show the row menu button. On by default when there are row actions.' },
    depth: { table: { type: { summary: '(row) => number' } }, control: false, description: 'How deep a row is nested. Each level indents the name.' },
    footer: { table: { type: { summary: 'ReactNode' } }, control: 'text', description: 'A quiet line under the rows, such as a count.' },
    empty: { table: { type: { summary: 'ReactNode' } }, control: 'text', description: 'Shown when there are no rows.' },
    minWidth: { table: { type: { summary: 'number | string' } }, control: 'number', description: 'The table scrolls sideways under this width.' },
    className: { table: { disable: true } },
    orders: { table: { disable: true } }, grouped: { table: { disable: true } }, byState: { table: { disable: true } }, more: { table: { disable: true } }, onAdd: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'The full table for a screen of records: grouped, virtual, with menus in the cells and columns a person can size, move and hide. Use Data table for a short list in settings. Try it: click a status to change it, hover a row for its checkbox, drag the edge of a head to resize and a head to move it, and use J and K, Enter and X from the keyboard.' } } },
  render: args => <Screen><WorkOrders {...args} /></Screen>,
} satisfies Meta<Args>

export default meta

type Story = StoryObj<Args>

const rowNamed = (canvas: HTMLElement, name: RegExp) => within(canvas).getByRole('row', { name })

const pointer = (x: number, y: number) => ({ clientX: x, clientY: y, pointerId: 1, isPrimary: true, button: 0, buttons: 1 })
const center = (node: Element) => {
  const box = node.getBoundingClientRect()
  return { x: box.left + box.width / 2, y: box.top + box.height / 2 }
}
const frames = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))

const withPointer = (kind: 'mouse' | 'touch') => () => {
  const real = window.matchMedia
  window.matchMedia = query => query === 'not all and (hover: hover) and (pointer: fine)'
    ? Object.assign(new EventTarget(), { matches: kind === 'touch', media: query }) as MediaQueryList
    : real.call(window, query)
  return () => { window.matchMedia = real }
}

export const Playground: Story = { args: { more: true, rowActions: actionsOf } }

export const Dark: Story = { ...dark, args: { more: true, rowActions: actionsOf, openId: 'WO-7', selectedIds: ['WO-13'] } }

export const GroupedByPhase: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const group = c.getByRole('rowgroup', { name: 'Phase 2' })
    await expect(within(group).getByRole('button', { name: /Phase 2.*Nov 15 to Dec 12.*Current/ })).toHaveAttribute('aria-expanded', 'true')
    await expect(within(group).getAllByRole('row')).toHaveLength(6)
    await userEvent.click(within(group).getByRole('button', { name: /^Phase 2/ }))
    await expect(within(group).getAllByRole('row')).toHaveLength(1)
    await userEvent.click(within(group).getByRole('button', { name: /^Phase 2/ }))
    await userEvent.click(within(group).getByRole('button', { name: 'Add work order to Phase 2' }))
    await expect(args.onAdd).toHaveBeenCalledWith('p2')
    await expect(c.getByRole('table', { name: 'Work orders' })).toHaveAttribute('aria-rowcount', '12')
  },
}

export const CellMenus: Story = {
  play: async ({ canvasElement, args }) => {
    const row = rowNamed(canvasElement, /pay button/)
    await userEvent.click(within(row).getByRole('button', { name: 'Status In progress' }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'In progress' })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Blocked' }))
    await expect(within(row).getByRole('button', { name: 'Status Blocked' })).toHaveFocus()
    await expect(args.onRowClick).not.toHaveBeenCalled()
    await userEvent.click(within(row).getByText('WO-4'))
    await expect(args.onRowClick).toHaveBeenCalledTimes(1)
    await expect(row).toHaveAttribute('aria-current', 'true')
  },
}

export const RowMovesToAnotherGroup: Story = {
  args: { byState: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(within(rowNamed(canvasElement, /pay button/)).getByRole('button', { name: 'Status In progress' }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Completed' })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Completed' }))
    await expect(c.queryByRole('rowgroup', { name: 'In progress' })).toBeNull()
    await waitFor(() => expect(within(c.getByRole('rowgroup', { name: 'Completed' })).getByRole('row', { name: /pay button/ })).toHaveFocus())
  },
}

export const Selecting: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const name = c.getByText('Say why a payment did not go through')
    const left = name.getBoundingClientRect().left
    await userEvent.click(c.getByRole('checkbox', { name: /^Select Add a pay button/ }))
    await expect(args.onSelect).toHaveBeenLastCalledWith(['WO-4'])
    await expect(c.getByRole('checkbox', { name: 'Select all' })).toHaveAttribute('aria-checked', 'mixed')
    const user = userEvent.setup()
    await user.keyboard('{Shift>}')
    await user.click(c.getByRole('checkbox', { name: /^Select Match the reminder/ }))
    await user.keyboard('{/Shift}')
    await expect(args.onSelect).toHaveBeenLastCalledWith(['WO-4', 'WO-6', 'WO-7', 'WO-13'])
    await expect(name.getBoundingClientRect().left).toBe(left)
    await expect(args.onRowClick).not.toHaveBeenCalled()
  },
}

export const Keyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const row = (name: RegExp) => rowNamed(canvasElement, name)
    await userEvent.keyboard('j')
    await expect(row(/WO-14/)).toHaveFocus()
    await expect(getComputedStyle(row(/WO-14/), '::after').borderTopColor).not.toBe(getComputedStyle(row(/WO-4 /), '::after').borderTopColor)
    await userEvent.keyboard('{ArrowDown}j')
    await expect(row(/WO-6/)).toHaveFocus()
    await userEvent.keyboard('k')
    await expect(row(/WO-4 /)).toHaveFocus()
    fireEvent.keyDown(document.activeElement!, { key: 'Enter', metaKey: true })
    await expect(args.onRowClick).not.toHaveBeenCalled()
    await userEvent.keyboard('x')
    await expect(args.onSelect).toHaveBeenLastCalledWith(['WO-4'])
    await userEvent.keyboard('{Shift>}{ArrowDown}{/Shift}')
    await expect(args.onSelect).toHaveBeenLastCalledWith(['WO-4', 'WO-6'])
    await userEvent.keyboard(' ')
    await expect(args.onSelect).toHaveBeenLastCalledWith(['WO-4'])
    await userEvent.tab()
    await expect(within(row(/WO-6/)).getByRole('checkbox')).toHaveFocus()
    await userEvent.tab()
    const status = within(row(/WO-6/)).getByRole('button', { name: 'Status Ready' })
    await expect(status).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(within(row(/WO-7/)).getByRole('button', { name: 'Status Blocked' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Ready' })).toBeVisible())
    await userEvent.keyboard('{ArrowUp}{Escape}')
    await waitFor(() => expect(within(row(/WO-7/)).getByRole('button', { name: 'Status Blocked' })).toHaveFocus())
    await expect(args.onRowClick).not.toHaveBeenCalled()
    await userEvent.keyboard('{ArrowUp}')
    row(/WO-6/).focus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onRowClick).toHaveBeenCalledTimes(1)
    await userEvent.keyboard('{End}')
    await expect(row(/WO-11/)).toHaveFocus()
    await expect(c.getAllByRole('row').filter(each => each.tabIndex === 0)).toHaveLength(1)
  },
}

async function lift(node: Element, to: { x: number, y: number }) {
  const from = center(node)
  await fireEvent.pointerDown(node, pointer(from.x, from.y))
  await fireEvent.pointerMove(node, pointer(from.x, from.y + 6))
  await fireEvent.pointerMove(node, pointer(to.x, to.y))
  await frames()
}
const letGo = (to: { x: number, y: number }) => fireEvent.pointerUp(window, { ...pointer(to.x, to.y), buttons: 0 })

export const MovingRows: Story = {
  args: { onRowMove: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const above = (name: RegExp) => {
      const { x, y } = center(rowNamed(canvasElement, name))
      return { x, y: y - 14 }
    }
    let to = above(/WO-4 /)
    await lift(c.getByText('Match the reminder time to the help page'), to)
    await letGo(to)
    await expect(args.onRowMove).toHaveBeenLastCalledWith({ id: 'WO-13', group: 'p2', before: 'WO-4' })
    await expect(args.onRowClick).not.toHaveBeenCalled()
    await expect(within(c.getByRole('rowgroup', { name: 'Phase 2' })).getAllByRole('row')[1]).toHaveTextContent('WO-13')
    await expect(c.getByRole('status')).toHaveTextContent('Match the reminder time to the help page moved to Phase 2')

    await userEvent.click(c.getByRole('button', { name: /^Phase 1/ }))
    to = center(c.getByRole('button', { name: /^Phase 1/ }))
    await lift(c.getByText('Say why a payment did not go through'), to)
    await letGo(to)
    await expect(args.onRowMove).toHaveBeenLastCalledWith({ id: 'WO-7', group: 'p1', before: null })

    const calls = 2
    await lift(c.getByText('Count reminder emails per client'), above(/WO-14/))
    await userEvent.keyboard('{Escape}')
    await letGo(above(/WO-14/))
    await lift(within(rowNamed(canvasElement, /WO-6 /)).getByRole('button', { name: 'Status Ready' }), above(/WO-14/))
    await letGo(above(/WO-14/))
    await expect(args.onRowMove).toHaveBeenCalledTimes(calls)

    await userEvent.click(c.getByText('Count reminder emails per client'))
    await expect(args.onRowClick).toHaveBeenCalledTimes(1)
  },
}

export const MovingWhileSorted: Story = {
  beforeEach: withPointer('mouse'),
  args: { onRowMove: fn() },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Name' }))
    const other = center(rowNamed(canvasElement, /WO-11/))
    await lift(c.getByText('Match the reminder time to the help page'), other)
    await letGo(other)
    await expect(args.onRowMove).toHaveBeenLastCalledWith({ id: 'WO-13', group: 'p1', before: null })
    const same = center(rowNamed(canvasElement, /WO-4 /))
    await lift(c.getByText('Count reminder emails per client'), same)
    await letGo(same)
    await expect(args.onRowMove).toHaveBeenCalledTimes(1)
  },
}

export const RefusedMove: Story = {
  args: { onRowMove: fn(), canRowMove: move => move.group !== 'p1' || 'Phase 1 is closed. Reopen it to add work.' },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const to = center(rowNamed(canvasElement, /WO-11/))
    await lift(c.getByText('Match the reminder time to the help page'), to)
    await waitFor(() => expect(screen.getByText('Phase 1 is closed. Reopen it to add work.')).toBeVisible())
    await letGo(to)
    await expect(args.onRowMove).not.toHaveBeenCalled()
    await expect(c.getByRole('status')).toHaveTextContent('Phase 1 is closed')
  },
}

export const ThirdPressClearsTheSort: Story = {
  beforeEach: withPointer('mouse'),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const head = c.getByRole('columnheader', { name: 'Status' })
    const button = c.getByRole('button', { name: 'Status' })
    await userEvent.click(button)
    await userEvent.click(button)
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'state', dir: 'desc' })
    await userEvent.click(button)
    await expect(args.onSortClear).toHaveBeenCalledTimes(1)
    await expect(head).not.toHaveAttribute('aria-sort')
    const choose = async () => {
      button.focus()
      await userEvent.keyboard('{Shift>}{F10}{/Shift}')
      await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Sort descending' })).toBeVisible())
      await userEvent.click(screen.getByRole('menuitemradio', { name: 'Sort descending' }))
    }
    await choose()
    await expect(head).toHaveAttribute('aria-sort', 'descending')
    await choose()
    await expect(head).not.toHaveAttribute('aria-sort')
  },
}

export const TouchHeads: Story = {
  beforeEach: withPointer('touch'),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const head = c.getByRole('columnheader', { name: 'Status' })
    const button = c.getByRole('button', { name: 'Status' })
    await expect(button).toHaveAttribute('aria-haspopup', 'menu')
    await expect(c.queryByRole('button', { name: 'Options for Status' })).toBeNull()
    const choose = async () => {
      await userEvent.click(button)
      await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Sort ascending' })).toBeVisible())
      await expect(screen.getByRole('menuitem', { name: 'Hide' })).toBeVisible()
      await userEvent.click(screen.getByRole('menuitemradio', { name: 'Sort ascending' }))
    }
    await choose()
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'state', dir: 'asc' })
    await expect(head).toHaveAttribute('aria-sort', 'ascending')
    await choose()
    await expect(args.onSortClear).toHaveBeenCalledTimes(1)
    await expect(head).not.toHaveAttribute('aria-sort')
  },
}

export const KeysAfterADialog: Story = {
  render: args => <><button type="button">New work order</button><Screen><WorkOrders {...args} /></Screen></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    c.getByRole('button', { name: 'New work order' }).focus()
    await userEvent.keyboard('{ArrowDown}')
    await expect(c.getByRole('button', { name: 'New work order' })).toHaveFocus()
    await userEvent.keyboard('j')
    const row = rowNamed(canvasElement, /WO-14/)
    await expect(row).toHaveFocus()
    await expect(getComputedStyle(row, '::after').borderTopColor).not.toBe('rgba(0, 0, 0, 0)')
  },
}

function BesideARecord(args: Args) {
  const [at, setAt] = useState(0)
  useHotkey('j', () => setAt(now => now + 1))
  return <><p>Record {at + 1}</p><Screen><WorkOrders {...args} /></Screen></>
}

export const KeysWithARecordOpen: Story = {
  args: { openId: 'WO-6' },
  parameters: { docs: { description: { story: 'While a record is open, J and K belong to the page, which goes to the next or previous record.' } } },
  render: args => <BesideARecord {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.keyboard('j')
    await expect(c.getByText('Record 2')).toBeVisible()
    await expect(canvasElement.contains(document.activeElement)).toBe(false)
  },
}

export const ColumnsFromTheHead: Story = {
  beforeEach: withPointer('mouse'),
  args: { more: true },
  render: args => <Screen width={1100}><WorkOrders {...args} /></Screen>,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const names = () => c.getAllByRole('columnheader').map(head => head.getAttribute('aria-label'))
    const width = (name: string) => c.getByRole('columnheader', { name }).offsetWidth
    await userEvent.click(c.getByRole('button', { name: 'Priority' }))
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'level', dir: 'asc' })
    await expect(c.getByRole('columnheader', { name: 'Priority' })).toHaveAttribute('aria-sort', 'ascending')
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Sort descending' })).toBeVisible())
    await expect(screen.getByRole('menuitemradio', { name: 'Sort ascending' })).toHaveAttribute('aria-checked', 'true')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Move left' }))
    await expect(names()).toEqual(['Name', 'Priority', 'Status', 'Assignee', 'Due', 'Criteria'])
    await waitFor(() => expect(c.getByRole('button', { name: 'Priority' })).toHaveFocus())
    await expect(screen.getByText('Priority is column 2 of 6')).toBeInTheDocument()
    await userEvent.tab()
    const edge = c.getByRole('separator', { name: 'Resize Priority' })
    await expect(edge).toHaveFocus()
    const before = width('Priority')
    await userEvent.keyboard('{ArrowRight}{ArrowRight}')
    await expect(width('Priority')).toBe(before + 16)
    await expect(edge).toHaveAttribute('aria-valuenow', String(before + 16))
    await userEvent.dblClick(edge)
    await expect(width('Priority')).toBe(before)
    await userEvent.click(c.getByRole('button', { name: 'Options for Due' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Hide' })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: 'Hide' }))
    await expect(names()).toEqual(['Name', 'Priority', 'Status', 'Assignee', 'Criteria'])
    await waitFor(() => expect(c.getByRole('button', { name: 'Criteria' })).toHaveFocus())
    await userEvent.click(c.getByRole('button', { name: 'Options for Name' }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Sort ascending' })).toBeVisible())
    await expect(screen.queryByRole('menuitem', { name: 'Hide' })).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}

const FIVE_THOUSAND = many(5000)

const reachesTheEnd = (count: number): NonNullable<Story['play']> => async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(c.getByRole('table')).toHaveAttribute('aria-rowcount', String(count + 4))
  await expect(c.getAllByRole('row').length).toBeLessThan(60)
  const box = c.getByRole('table').parentElement!
  box.scrollTop = box.scrollHeight / 2
  const middle = center(box)
  await waitFor(() => expect(c.getAllByRole('row').some(row => Math.abs(center(row).y - middle.y) < row.offsetHeight)).toBe(true))
  await userEvent.keyboard('j{End}')
  const last = c.getAllByRole('row').find(row => row === document.activeElement)!
  await expect(last).toHaveAttribute('aria-rowindex', String(count + 4))
  await waitFor(() => expect(c.getAllByRole('row').length).toBeGreaterThan(10))
  const table = c.getByRole('table').parentElement!.getBoundingClientRect()
  await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(table.bottom)
  await userEvent.keyboard('{Home}')
  await waitFor(() => expect(c.getByRole('row', { name: /WO-1 / })).toHaveFocus())
}

export const FiveThousandRows: Story = { args: { orders: FIVE_THOUSAND, rowActions: actionsOf, more: true }, play: reachesTheEnd(5000) }

export const SidewaysScroll: Story = {
  args: { more: true, rowActions: actionsOf, layout: { widths: { name: 320, state: 220, owner: 260 } } },
  render: args => <Screen width={940}><WorkOrders {...args} /></Screen>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = c.getByRole('table').parentElement!
    box.scrollLeft = 200
    const name = c.getByRole('rowheader', { name: /WO-6/ })
    await waitFor(() => expect(name.getBoundingClientRect().left).toBe(box.getBoundingClientRect().left))
    await expect(c.getByRole('button', { name: 'Add work order to Phase 2' }).getBoundingClientRect().right).toBeLessThanOrEqual(box.getBoundingClientRect().right)
  },
}

export const ChildRows: Story = {
  args: { grouped: false, depth: order => order.parent ? (order.parent === 'WO-4' ? 1 : 2) : 0, orders: [
    ORDERS[1]!, { ...ORDERS[2]!, parent: 'WO-4' }, { ...ORDERS[3]!, parent: 'WO-6' }, { ...ORDERS[4]!, parent: 'WO-4' }, ORDERS[5]!, ORDERS[6]!,
  ], rowActions: actionsOf, openId: 'WO-7', selectedIds: ['WO-13'] },
}

export const Phone: Story = {
  args: { more: true, rowActions: actionsOf, layout: { widths: { name: 700 } } },
  render: args => <div style={{ maxWidth: 320 }}><Screen><WorkOrders {...args} /></Screen></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const box = c.getByRole('table').parentElement!
    await expect(box.scrollWidth).toBeLessThanOrEqual(box.clientWidth)
    await expect(c.queryByRole('columnheader', { name: 'Priority' })).toBeNull()
    const name = c.getByText('Add a pay button to overdue invoices')
    await expect(name.scrollHeight).toBeLessThanOrEqual(name.clientHeight)
    await userEvent.click(within(rowNamed(canvasElement, /WO-7/)).getByRole('button', { name: /^Status/ }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Ready' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
  },
}

interface Wait {
  id: string
  name: string
  why: string
}

const WAITS: Wait[] = [
  { id: 'WO-4', name: 'Pay button', why: 'Ready to start' },
  { id: 'WO-6', name: 'Changed lines', why: 'The pull request of the work order before this one was closed without a merge. Build this one anyway, or take it out of the line and choose what it should wait for.' },
  { id: 'WO-7', name: 'Failed payments', why: 'Ready to start' },
  { id: 'WO-13', name: 'Reminder time', why: 'Waits for a review' },
]
const WAIT_COLUMNS: RecordTableColumn<Wait>[] = [
  { key: 'name', label: 'Name' },
  { key: 'why', label: 'Why it waits', width: 200, render: ({ why }) => <span data-why style={{ display: 'block', minWidth: 0, paddingBlock: 'var(--space-2)', whiteSpace: 'normal', overflowWrap: 'anywhere', lineHeight: 1.4 }}>{why}</span> },
]

export const GrowOnPhone: Story = {
  args: { onRowClick: fn() },
  render: ({ onRowClick }) => <div style={{ maxWidth: 390 }}><Screen><RecordTable<Wait> label="Waiting work orders" ruled fill growOnPhone columns={WAIT_COLUMNS} rows={WAITS} onRowClick={(_, event) => onRowClick?.(ORDERS[0]!, event)} /></Screen></div>,
  play: async ({ canvasElement }) => {
    await waitFor(() => {
      const rows = [...canvasElement.querySelectorAll<HTMLElement>('[data-row]')]
      expect(rows).toHaveLength(WAITS.length)
      const boxes = rows.map(row => row.getBoundingClientRect())
      expect(boxes[1]!.height).toBeGreaterThan(boxes[0]!.height)
      expect(boxes[2]!.height).toBe(boxes[0]!.height)
      for (const [i, row] of rows.entries()) {
        const why = row.querySelector<HTMLElement>('[data-why]')!
        const text = why.getBoundingClientRect()
        expect(why.scrollHeight, 'the text is not cut').toBeLessThanOrEqual(why.clientHeight)
        expect(why.scrollWidth, 'the text is not cut at the side').toBeLessThanOrEqual(why.clientWidth)
        expect(text.top, 'the text stays in its row').toBeGreaterThanOrEqual(boxes[i]!.top)
        expect(text.bottom, 'the text stays in its row').toBeLessThanOrEqual(boxes[i]!.bottom)
        if (i) expect(boxes[i]!.top, 'the rows do not overlap').toBeGreaterThanOrEqual(boxes[i - 1]!.bottom - .5)
      }
    })
  },
}

export const GrowOnPhoneDark: Story = { ...GrowOnPhone, globals: { theme: 'dark' } }

export const LongWords: Story = {
  args: { orders: [
    { ...ORDERS[1]!, name: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschafter' },
    { ...ORDERS[2]!, id: 'WO-10482', name: 'Đừng gửi email nhắc nợ cho khách hàng đã thanh toán hóa đơn trong vòng bảy ngày qua' },
    { ...ORDERS[3]!, name: 'X' },
  ], rowActions: actionsOf },
  render: args => <Screen width={640} height={380}><WorkOrders {...args} /></Screen>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const user = userEvent.setup()
    await user.hover(c.getByText(/^Donaudampf/))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(/gesellschafter$/))
    await user.hover(c.getByText('X'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  },
}

export const Empty: Story = { args: { orders: [], empty: 'No work orders match these filters' } }

export const InThePage: Story = {
  args: { fill: false, grouped: false },
  render: args => <Screen height={440}><WorkOrders {...args} /></Screen>,
}

export const Ruled: Story = {
  args: { ruled: true, rowActions: actionsOf, openId: 'WO-7', footer: '9 work orders' },
  parameters: { docs: { description: { story: 'A ruled table draws its frame and a line under every row, and a row fills the whole width.' } } },
  play: async ({ canvasElement }) => {
    const table = within(canvasElement).getByRole('table')
    const row = rowNamed(canvasElement, /WO-7/)
    await expect(getComputedStyle(table.parentElement!).borderTopWidth).toBe('1px')
    await expect(getComputedStyle(row).borderBottomWidth).toBe('1px')
    await expect(getComputedStyle(row, '::before').insetInlineStart).toBe('0px')
  },
}

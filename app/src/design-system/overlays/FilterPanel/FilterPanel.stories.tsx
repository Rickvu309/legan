import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { FilterPanel, type FilterPanelDirection, type FilterPanelOption, type FilterPanelProps } from './FilterPanel.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { PriorityIcon } from '../../components/data-display/Priority/Priority.tsx'

const dark = { globals: { theme: 'dark' } }

const named = (...labels: string[]): FilterPanelOption[] => labels.map(label => ({ id: label.toLowerCase(), label }))
const person = (label: string, count: number): FilterPanelOption => ({ id: label, label, count, iconNode: <Avatar person={{ name: label, initials: label.split(' ').map(w => w[0]).join('').slice(0, 2) }} size={16} /> })

const VIEWS = named('Table', 'Board', 'Roadmap')
const GROUPS = named('Phase', 'Status', 'Assignee', 'Priority', 'Type', 'None')
const SORTS = named('Manual', 'Priority', 'Updated', 'Created', 'Name')
const CHILDREN = named('Show all children', 'Show matching children', 'Hide children')
const COLUMNS = named('Key', 'Status', 'Priority', 'Assignee', 'Phase', 'Type', 'Labels', 'Updated', 'Created', 'Estimate')
const STATUSES: FilterPanelOption[] = [
  { id: 'draft', label: 'Draft', icon: 'clock', count: 4 }, { id: 'ready', label: 'Ready', icon: 'statusTodo', count: 5 },
  { id: 'building', label: 'Building', icon: 'statusInProgress', count: 3 }, { id: 'review', label: 'In review', icon: 'statusInReview', count: 2 },
  { id: 'blocked', label: 'Blocked', icon: 'xCircle', count: 1 }, { id: 'delivered', label: 'Delivered', icon: 'checkCircle', count: 5 },
]
const PEOPLE = [person('Hana Sato', 3), person('Jonas Weber', 6), person('Linh Nguyễn', 8), person('Mateo Ruiz', 1), person('Đặng Thu Hà', 2)]
const PHASES: FilterPanelOption[] = [
  { id: 'current', label: 'Current phase', count: 9 }, { id: 'next', label: 'Next phase', count: 6 }, { id: 'previous', label: 'Previous phase', count: 5 },
  { id: 'invoices', label: 'Invoices', count: 9 }, { id: 'reminders', label: 'Reminder emails', count: 6 }, { id: 'sign-in', label: 'Client sign-in', count: 5 },
]
const RELATIONS = named('Has a parent', 'Has children', 'Is blocked', 'Blocks others')
const TYPES = named('Feature', 'Fix', 'Chore', 'Research')
const PRIORITIES: FilterPanelOption[] = (['urgent', 'high', 'medium', 'low'] as const).map(id => ({ id, label: id[0]!.toUpperCase() + id.slice(1), iconNode: <PriorityIcon priority={id} /> }))

interface StoryArgs extends FilterPanelProps {
  people?: FilterPanelOption[]
  labels?: FilterPanelOption[]
  statuses?: string[]
  onStatus?: (ids: string[]) => void
  onGroup?: (id: string) => void
  onView?: (id: string) => void
  align?: 'start' | 'end'
}

const START = { group: 'phase', sort: 'manual', direction: 'asc' as FilterPanelDirection, children: 'show all children', columns: COLUMNS.slice(0, 8).map(o => o.id) }

function Demo({ people = PEOPLE, labels = [], statuses = [], onStatus, onGroup, onView, onClear, onReset, align = 'start' }: StoryArgs) {
  const trigger = usePopover<HTMLButtonElement>()
  const [view, setView] = useState('table')
  const [display, setDisplay] = useState(START)
  const [on, setOn] = useState<Record<string, string[]>>({ status: statuses })
  const checks = (id: string, label: string, icon: string, options: FilterPanelOption[]) => ({
    id, label, icon, options, values: on[id] ?? [],
    onChange: (values: string[]) => { setOn(old => ({ ...old, [id]: values })); if (id === 'status') onStatus?.(values) },
  })
  const count = Object.values(on).filter(ids => ids.length).length
  const changed = view !== 'table' || JSON.stringify(display) !== JSON.stringify(START)
  return (
    <div style={{ display: 'flex', justifyContent: align === 'end' ? 'flex-end' : 'flex-start', minHeight: 640 }}>
      <IconButton ref={trigger.ref} kind="secondary" icon="filter" label="Display and filters" count={count} countLabel="filters on" aria-expanded={trigger.open} onClick={trigger.toggle} />
      {trigger.open && (
        <FilterPanel anchor={trigger.anchor} onClose={trigger.close}
          view={{ value: view, options: VIEWS, onChange: id => { setView(id); onView?.(id) } }}
          display={[
            { id: 'group', label: 'Group by', icon: 'rows', options: GROUPS, value: display.group, onChange: group => { setDisplay(d => ({ ...d, group })); onGroup?.(group) } },
            { id: 'sort', label: 'Sort', icon: 'sortArrows', options: SORTS, value: display.sort, onChange: sort => setDisplay(d => ({ ...d, sort })),
              ...(display.sort === 'manual' ? {} : { direction: display.direction, onDirectionChange: (direction: FilterPanelDirection) => setDisplay(d => ({ ...d, direction })) }) },
            { id: 'columns', label: 'Columns', icon: 'columns', options: COLUMNS, values: display.columns, onChange: columns => setDisplay(d => ({ ...d, columns })) },
            { id: 'children', label: 'Children', icon: 'children', options: CHILDREN, value: display.children, onChange: children => setDisplay(d => ({ ...d, children })) },
          ]}
          filters={[
            checks('status', 'Status', 'dashedCircle', STATUSES), checks('assignee', 'Assignee', 'person2', people), checks('phase', 'Phase', 'calendar', PHASES),
            checks('priority', 'Priority', 'bars', PRIORITIES), checks('relation', 'Relation', 'hierarchy', RELATIONS), checks('type', 'Type', 'shapes', TYPES), checks('labels', 'Labels', 'tag', labels),
          ]}
          onClear={() => { setOn({}); onClear?.() }}
          {...(changed ? { onReset: () => { setView('table'); setDisplay(START); onReset?.() } } : {})} />
      )}
    </div>
  )
}

const TRIGGER = /^Display and filters/
const panel = () => screen.getByRole('dialog', { name: 'Display and filters' })
const inPanel = () => within(panel())
const topSearch = () => inPanel().getByRole('textbox', { name: 'Search display and filters' })
async function openPanel(canvasElement: HTMLElement) {
  const trigger = within(canvasElement).getByRole('button', { name: TRIGGER })
  await userEvent.click(trigger)
  await waitFor(() => expect(panel()).toBeVisible())
  return trigger
}
const drill = async (name: RegExp) => { await userEvent.click(inPanel().getByRole('button', { name })) }

const meta = {
  title: 'Organisms/Overlays/Filter panel',
  id: 'overlays-filterpanel',
  component: FilterPanel,
  args: { onStatus: fn(), onGroup: fn(), onView: fn(), onClear: fn(), onReset: fn() },
  argTypes: {
    anchor: { control: false, description: 'The button it opens from, from usePopover.' },
    onClose: { control: false, description: 'Called by Close, Escape at the top level and a click outside.' },
    view: { control: false, description: 'How the list is drawn: { value, options, onChange }. Leave out for a list with one view.' },
    display: { control: false, description: 'Rows that change how the list looks. A choice has value, a row with several checks has values. Give a choice direction and onDirectionChange to add Ascending and Descending.' },
    filters: { control: false, description: 'Rows that narrow the list. Each keeps the ids that are on in values.' },
    onClear: { description: 'Turns every filter off. The button shows while a filter is on.' },
    onReset: { description: 'Puts the display back. Pass it only while the display differs from its default.' },
    people: { table: { disable: true } }, labels: { table: { disable: true } }, statuses: { table: { disable: true } }, align: { table: { disable: true } },
    onStatus: { table: { disable: true } }, onGroup: { table: { disable: true } }, onView: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Everything that decides what a list shows and how, behind one filter button. A row opens its choices inside the same panel, and every change applies at once.' } } },
  render: args => <Demo {...args} />,
} satisfies Meta<StoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  play: async ({ canvasElement, args }) => {
    await openPanel(canvasElement)
    await expect(topSearch()).toHaveFocus()
    await expect(inPanel().getByRole('button', { name: 'Group by Phase' })).toBeVisible()
    await expect(inPanel().getByRole('button', { name: 'Columns 8 of 10' })).toBeVisible()
    const edges = ['Group by Phase', 'Children Show all children', 'Status'].map(name => inPanel().getByRole('button', { name }).lastElementChild!.getBoundingClientRect().right)
    await expect(Math.max(...edges) - Math.min(...edges)).toBeLessThan(1)
    await userEvent.click(inPanel().getByRole('radio', { name: 'Board' }))
    await expect(args.onView).toHaveBeenCalledWith('board')
    await userEvent.click(inPanel().getByRole('button', { name: 'Reset display' }))
    await expect(inPanel().getByRole('radio', { name: 'Table' })).toBeChecked()
  },
}

export const FiltersOn: Story = {
  args: { statuses: ['ready', 'blocked'] },
  play: async ({ canvasElement, args }) => {
    await openPanel(canvasElement)
    await expect(inPanel().getByRole('button', { name: 'Status Ready, Blocked' })).toBeVisible()
    await drill(/^Status/)
    await userEvent.click(inPanel().getByRole('checkbox', { name: 'Draft 4' }))
    await expect(args.onStatus).toHaveBeenLastCalledWith(['ready', 'blocked', 'draft'])
    await userEvent.click(inPanel().getByRole('button', { name: /back to/ }))
    const row = inPanel().getByRole('button', { name: 'Status 3 selected' })
    await expect(row).toHaveFocus()
    await userEvent.click(inPanel().getByRole('button', { name: 'Clear Status' }))
    await expect(inPanel().getByRole('button', { name: 'Status' })).toHaveFocus()
    await expect(inPanel().queryByRole('button', { name: 'Clear filters' })).toBeNull()
  },
}

export const Dark: Story = {
  ...dark,
  args: { statuses: ['ready', 'blocked'] },
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await userEvent.click(inPanel().getByRole('radio', { name: 'Board' }))
    await expect(inPanel().getByRole('button', { name: 'Status Ready, Blocked' })).toBeVisible()
    await expect(inPanel().getByRole('button', { name: 'Reset display' })).toBeVisible()
  },
}

export const OneLevelDown: Story = {
  args: { statuses: ['ready', 'blocked'] },
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await drill(/^Status/)
    const list = inPanel().getByRole('group', { name: 'Status' })
    await expect(within(list).getAllByRole('checkbox', { checked: true })).toHaveLength(2)
    await expect(inPanel().queryByRole('textbox')).toBeNull()
  },
}

export const SortDirection: Story = {
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await drill(/^Sort/)
    const list = inPanel().getByRole('radiogroup', { name: 'Sort' })
    await waitFor(() => expect(document.getAnimations().filter(a => a.playState === 'running')).toHaveLength(0))
    const before = within(list).getByRole('radio', { name: 'Updated' }).getBoundingClientRect().top
    await userEvent.click(within(list).getByRole('radio', { name: 'Updated' }))
    await userEvent.click(inPanel().getByRole('radio', { name: 'Descending' }))
    await expect(within(list).getByRole('radio', { name: 'Updated' }).getBoundingClientRect().top).toBeCloseTo(before, 0)
    await userEvent.click(inPanel().getByRole('button', { name: /back to/ }))
    await expect(inPanel().getByRole('button', { name: 'Sort Updated descending' })).toHaveFocus()
  },
}

export const SearchFindsAnOption: Story = {
  play: async ({ canvasElement, args }) => {
    await openPanel(canvasElement)
    await userEvent.type(topSearch(), 'blocked')
    await expect(inPanel().getByRole('checkbox', { name: 'Status: Blocked 1' })).toBeVisible()
    await userEvent.keyboard('{Enter}')
    await expect(args.onStatus).toHaveBeenLastCalledWith(['blocked'])
    await expect(inPanel().getByRole('checkbox', { name: 'Status: Blocked 1' })).toBeChecked()
    await expect(topSearch()).toHaveFocus()
  },
}

export const SearchFindsNothing: Story = {
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await userEvent.type(topSearch(), 'warehouse')
    await expect(inPanel().getByText('No matches for “warehouse”')).toBeVisible()
    await expect(inPanel().getByRole('status')).toHaveTextContent('No matches')
  },
}

export const Keyboard: Story = {
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: TRIGGER })
    trigger.focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(topSearch()).toHaveFocus())
    await userEvent.keyboard('{ArrowDown}')
    await expect(inPanel().getByRole('button', { name: /^Group by/ })).toHaveFocus()
    await userEvent.keyboard('{End}')
    await expect(inPanel().getByRole('button', { name: 'Labels' })).toHaveFocus()
    await userEvent.keyboard('{Home}{ArrowRight}')
    await expect(inPanel().getByRole('radio', { name: 'Phase' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(args.onGroup).toHaveBeenLastCalledWith('status')
    await userEvent.keyboard('{ArrowLeft}')
    await expect(inPanel().getByRole('button', { name: 'Group by Status' })).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(inPanel().getByRole('textbox', { name: 'Search Columns' })).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(inPanel().getByRole('button', { name: 'Columns 8 of 10' })).toHaveFocus()
    await userEvent.keyboard('blo')
    await expect(topSearch()).toHaveValue('blo')
    await userEvent.keyboard('{Enter}')
    await expect(args.onStatus).toHaveBeenLastCalledWith(['blocked'])
    await userEvent.clear(topSearch())
    for (let i = 0; i < 5; i++) await userEvent.keyboard('{ArrowDown}')
    await expect(inPanel().getByRole('button', { name: 'Status Blocked' })).toHaveFocus()
    await userEvent.keyboard('{Delete}')
    await expect(args.onStatus).toHaveBeenLastCalledWith([])
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(trigger).toHaveFocus()
  },
}

const FAMILY = ['Nguyễn', 'Weber', 'Okafor', 'Sato', 'Ruiz', 'Lindqvist', 'Đặng', 'Haddad', 'Moreau', 'Kowalczyk']
const GIVEN = ['Linh', 'Jonas', 'Ada', 'Hana', 'Mateo', 'Freja', 'Hà', 'Omar', 'Chloé', 'Aleksandra']
const CROWD = Array.from({ length: 500 }, (_, i) => ({ id: 'p' + i, label: `${GIVEN[i % 10]} ${FAMILY[Math.floor(i / 10) % 10]} ${Math.floor(i / 100) + 1}`, count: (i * 7) % 23 }))

export const FiveHundredOptions: Story = {
  args: { people: CROWD },
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await userEvent.type(topSearch(), 'dang')
    await drill(/^Show all 50 in Assignee/)
    await expect(inPanel().getByRole('textbox', { name: 'Search Assignee' })).toHaveValue('dang')
    await expect(inPanel().getAllByRole('checkbox')).toHaveLength(50)
    await userEvent.click(inPanel().getByRole('button', { name: 'Clear search' }))
    await expect(inPanel().getAllByRole('checkbox')).toHaveLength(500)
    await expect(panel().getBoundingClientRect().bottom).toBeLessThanOrEqual(innerHeight - 8)
    const head = inPanel().getByRole('button', { name: /back to/ })
    const top = head.getBoundingClientRect().top
    await userEvent.keyboard('{ArrowDown}{End}')
    const last = inPanel().getByRole('checkbox', { name: /Aleksandra Kowalczyk 5/ })
    await expect(last).toHaveFocus()
    await expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(panel().getBoundingClientRect().bottom)
    await expect(head.getBoundingClientRect().top).toBeCloseTo(top, 1)
  },
}

export const NoOptions: Story = {
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await drill(/^Labels/)
    await waitFor(() => expect(inPanel().getByText('No options in Labels yet')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await expect(inPanel().getByRole('button', { name: 'Labels' })).toHaveFocus()
  },
}

const LONG: FilterPanelOption[] = [
  { id: 'vi', label: 'Đang chờ khách hàng xác nhận phương án thanh toán cho hoá đơn quá hạn', count: 1284 },
  { id: 'de', label: 'Donaudampfschifffahrtselektrizitätenhauptbetriebswerkbauunterbeamtengesellschaft', count: 7 },
  { id: 'jo', label: 'Jo', count: 0 },
]

export const LongText: Story = {
  args: { labels: LONG },
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    await drill(/^Labels/)
    await expect(inPanel().getByRole('checkbox', { name: /1,284$/ })).toBeInTheDocument()
    for (const option of inPanel().getAllByRole('checkbox')) {
      await userEvent.click(option)
      await expect(option.scrollWidth).toBeLessThanOrEqual(option.clientWidth)
      if (option.textContent!.startsWith('Donau')) break
    }
  },
}

export const LongTextInARow: Story = {
  args: { labels: LONG },
  play: async context => {
    await LongText.play!(context)
    await userEvent.click(inPanel().getByRole('button', { name: /back to/ }))
    const row = inPanel().getByRole('button', { name: /^Labels Đang/ })
    await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  },
}

export const Phone: Story = {
  args: { statuses: ['ready', 'blocked'], align: 'end' },
  parameters: { viewport: { defaultViewport: 'mobile1' } },
  play: async ({ canvasElement }) => {
    await openPanel(canvasElement)
    if (innerWidth > 480) return
    await waitFor(() => expect(panel().getBoundingClientRect().left).toBe(16))
    await expect(panel().getBoundingClientRect().right).toBe(innerWidth - 16)
    await expect(inPanel().getByRole('button', { name: /^Group by/ }).getBoundingClientRect().height).toBe(40)
  },
}

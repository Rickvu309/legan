import type { Meta, StoryObj } from '@storybook/react-vite'
import { useLayoutEffect, useRef, useState, type CSSProperties, type RefObject } from 'react'
import { useArgs } from 'storybook/preview-api'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { DataTable, ColumnHeader, type DataTableColumn, type DataTableKey, type DataTableProps, type DataTableRowEvent, type DataTableSort } from './DataTable.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Avatar, usePerson } from '../../components/data-display/Avatar/Avatar.tsx'
import { HealthBadge, HEALTH_STATES, healthLabel, type HealthId } from '../../components/data-display/HealthBadge/HealthBadge.tsx'
import { PriorityIcon, priorityLabel } from '../../components/data-display/Priority/Priority.tsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import type { MenuItem } from '../../overlays/Menu/Menu.tsx'

type Priority = 'urgent' | 'high' | 'medium' | 'low' | 'none'

interface Project {
  id: string
  name: string
  health: HealthId
  priority: Priority
  lead: string
  target: string
  targetSort: number
  issues: number
  done: number
}

interface DataTableStoryArgs extends DataTableProps<Project> {
  rows: Project[]
  selectedIds?: DataTableKey[]
}

interface Moved {
  name: string
}

const PROJECTS: Project[] = [
  { id: 'q1-launch', name: 'Tax alert', health: 'on-track', priority: 'high', lead: 'ln', target: 'Jan 15', targetSort: 15, issues: 8, done: 2 },
  { id: 'q1-webinar', name: 'Client tax briefing', health: 'on-track', priority: 'medium', lead: 'hp', target: 'Jan 19', targetSort: 19, issues: 4, done: 2 },
  { id: 'brand-voice', name: 'House style refresh', health: 'on-track', priority: 'low', lead: 'ln', target: 'Mar 2', targetSort: 61, issues: 8, done: 6 },
  { id: 'invoices', name: 'Invoice follow-ups', health: 'at-risk', priority: 'high', lead: 'hp', target: 'Jan 31', targetSort: 31, issues: 4, done: 1 },
  { id: 'onboarding', name: 'Client onboarding guide', health: 'no-updates', priority: 'none', lead: 'tn', target: 'Feb 14', targetSort: 45, issues: 3, done: 0 },
]
const progressOf = (p: Project) => Math.round(p.done / p.issues * 100)
const cell: CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 'var(--space-2)', verticalAlign: 'middle' }

function Lead({ id }: { id: string }) {
  const person = usePerson(id)
  return <span style={cell}><Avatar id={id} size={18} /><span className="sr-only">{person?.name}</span></span>
}

const COLUMNS: DataTableColumn<Project>[] = [
  { key: 'name', label: 'Name', sortable: true, render: p => <span style={cell}><Icon name="project" color="var(--pending)" /><span style={{ fontWeight: 'var(--weight-medium)' }}>{p.name}</span></span> },
  { key: 'health', label: 'Health', width: 136, render: p => <HealthBadge health={p.health} dotSize={10} /> },
  { key: 'priority', label: 'Priority', width: 88, sortable: true, render: p => <span style={{ ...cell, color: 'var(--muted)' }} role="img" aria-label={'Priority: ' + priorityLabel(p.priority)}><PriorityIcon priority={p.priority} /></span> },
  { key: 'lead', label: 'Lead', width: 64, render: p => <Lead id={p.lead} /> },
  { key: 'target', label: 'Target date', width: 104, sortable: true, render: p => <span style={{ color: 'var(--muted)' }}>{p.target}</span> },
  { key: 'issues', label: 'Issues', width: 72, align: 'right', sortable: true },
  { key: 'progress', label: 'Progress', width: 96, align: 'right', sortable: true, render: p => <span style={{ color: 'var(--muted)' }}>{progressOf(p)}%</span> },
]
const PRIORITY_RANK: Record<Priority, number> = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const sortValue = (row: Project, key: string): string | number => key === 'priority' ? PRIORITY_RANK[row.priority] : key === 'target' ? row.targetSort
  : key === 'progress' ? progressOf(row) : key === 'name' ? row.name.toLowerCase() : row[key as keyof Project]
function sortRows(rows: Project[], sort: DataTableSort | null | undefined) {
  if (!sort?.key) return rows
  const dir = sort.dir === 'desc' ? -1 : 1
  return [...rows].sort((a, b) => {
    const x = sortValue(a, sort.key), y = sortValue(b, sort.key)
    return ((x < y ? -1 : x > y ? 1 : 0) * dir) || a.name.localeCompare(b.name)
  })
}

const healthActions = (row: Project, setHealth: (row: Project, health: HealthId) => void): MenuItem[] => [
  { header: 'Health' },
  ...HEALTH_STATES.map(h => ({ id: h.id, label: 'Mark ' + h.label.toLowerCase(), radio: true, checked: row.health === h.id, onSelect: () => setHealth(row, h.id) })),
]

function useProjects(args: DataTableStoryArgs, initialSort: DataTableSort | null = null) {
  const [projects, setProjects] = useState(PROJECTS)
  const [sort, setSort] = useState(initialSort)
  const [selected, setSelected] = useState(args.selectedIds || [])
  const [moved, setMoved] = useState<Moved | null>(null)
  return {
    projects, setProjects, sort, selected, moved,
    rows: sortRows(projects, sort),
    onSort: (next: DataTableSort) => { setSort(next); args.onSort?.(next) },
    onRowClick: (row: Project, event: DataTableRowEvent) => { setSelected(s => s.includes(row.id) ? s.filter(x => x !== row.id) : [...s, row.id]); args.onRowClick?.(row, event) },
    setHealth: (row: Project, health: HealthId) => { setProjects(list => list.map(p => p.id === row.id ? { ...p, health } : p)); setMoved({ name: row.name }) },
  }
}

function useRefocus(box: RefObject<HTMLDivElement | null>, moved: Moved | null) {
  useLayoutEffect(() => {
    if (!moved) return
    const row = [...box.current!.querySelectorAll<HTMLTableRowElement>('tr.dtable-row')].find(tr => tr.textContent.includes(moved.name))
    row?.focus({ preventScroll: true })
  }, [box, moved])
}

const meta = {
  title: 'Organisms/Layout/Data table',
  id: 'layout-datatable',
  component: DataTable,
  subcomponents: { ColumnHeader },
  args: { label: 'Projects', columns: COLUMNS, rows: PROJECTS, rowKey: 'id', stackOnNarrow: true, onRowClick: fn(), onSort: fn() },
  argTypes: {
    label: { control: 'text', description: 'Accessible name for the table.' },
    minWidth: { control: 'number', description: 'Minimum table width. Smaller containers scroll horizontally.' },
    groups: { control: false, table: { type: { summary: 'RowGroup[]' } }, description: 'Sections with a label, rows and an optional toggle.' },
    stackOnNarrow: { control: 'boolean', description: 'At 680px and below, show each record with its column labels and a reachable action menu.' },
    compactSort: { control: 'boolean', description: 'On a stacked table, replace the row of sort buttons with a single menu for the column and direction.' },
    showActions: { control: 'boolean', description: 'Also reveal the row menu on hover and keyboard focus.' },
    rowActions: { control: false, table: { type: { summary: '(row) => MenuItem[]' } } },
    columns: { control: false, description: 'Column specs: { key, label, width, align: left | right, sortable, render(row, index) }.' },
    rows: { control: false, description: 'Rows in display order; the table does not sort them.' },
    rowKey: { control: false, description: 'Field (or function) giving each row a stable key and selection id. Default "id".' },
    sort: { control: 'object', description: 'Current sort { key, dir: asc | desc }; shows the direction caret on that header.' },
    onSort: { description: 'Called with the next { key, dir } when a sortable header is clicked.' },
    onRowClick: { description: 'Makes rows pressable (click or Enter); called with (row, event).' },
    selectedIds: { control: 'object', description: 'Keys of Selected rows (array or Set), drawn in the Accent tint.' },
    empty: { control: 'text', description: 'Shown in one full-width row when there are no rows.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A table for records that share columns, such as projects in Workspace and Settings. The page sorts the rows and owns selection and actions. Try it: sort by a header, select rows with a click or Enter, and right-click a row (or press Shift+F10) to change its health. Use ColumnHeader alone for custom layouts such as expandable document lists.' } } },
  decorators: [Story => <div style={{ padding: 'var(--space-2) 0', background: 'var(--panel)', minHeight: 360 }}><Story /></div>],
} satisfies Meta<DataTableStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  args: { sort: { key: 'name', dir: 'asc' }, selectedIds: [] },
  argTypes: { empty: { table: { disable: true } } },
  render: function PlaygroundTable(args) {
    const [, updateArgs] = useArgs<DataTableStoryArgs>()
    return <ProjectTablePreview args={args} updateArgs={updateArgs} />
  },
}

interface ProjectTablePreviewProps {
  args: DataTableStoryArgs
  updateArgs: (next: Partial<DataTableStoryArgs>) => void
}

function ProjectTablePreview({ args, updateArgs }: ProjectTablePreviewProps) {
  const [projects, setProjects] = useState(PROJECTS)
  const ids = ([] as DataTableKey[]).concat(args.selectedIds || [])
  return (
    <DataTable {...args} rows={sortRows(projects, args.sort)} selectedIds={ids}
      onSort={next => { updateArgs({ sort: next }); args.onSort?.(next) }}
      onRowClick={(row, event) => { updateArgs({ selectedIds: ids.includes(row.id) ? ids.filter(x => x !== row.id) : [...ids, row.id] }); args.onRowClick?.(row, event) }}
      rowActions={row => healthActions(row, (r, health) => setProjects(list => list.map(p => p.id === r.id ? { ...p, health } : p)))} />
  )
}

export const Sortable: Story = {
  args: { onRowClick: undefined },
  render: function Render(args) {
    const [sort, setSort] = useState<DataTableSort>({ key: 'name', dir: 'asc' })
    return <DataTable {...args} rows={sortRows(args.rows, sort)} sort={sort} onSort={s => { setSort(s); args.onSort?.(s) }} />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const names = () => c.getAllByRole('row').slice(1).map(r => within(r).getAllByRole('cell')[0]!.textContent.trim())
    await expect(names()[0]).toBe('Client onboarding guide')
    await userEvent.click(c.getByRole('button', { name: 'Issues' }))
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'issues', dir: 'asc' })
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'ascending')
    await expect(names()[0]).toBe('Client onboarding guide')
    await userEvent.click(c.getByRole('button', { name: 'Issues' }))
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'issues', dir: 'desc' })
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'descending')
    await expect(names().slice(0, 2)).toEqual(['House style refresh', 'Tax alert'])
    c.getByRole('button', { name: 'Progress' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(names()).toEqual(['Client onboarding guide', 'Invoice follow-ups', 'Tax alert', 'Client tax briefing', 'House style refresh'])
  },
}

export const Selectable: Story = {
  render: function Render(args) {
    const table = useProjects({ ...args, selectedIds: ['q1-webinar'] })
    return <DataTable {...args} rows={table.rows} selectedIds={table.selected} onRowClick={table.onRowClick} />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const row = c.getByRole('row', { name: /Invoice follow-ups/ })
    await userEvent.click(row)
    await expect(args.onRowClick).toHaveBeenCalled()
    await expect(row).toHaveAttribute('data-selected', 'true')
    await userEvent.click(row)
    await expect(row).not.toHaveAttribute('data-selected')
    const webinar = c.getByRole('row', { name: /Client tax briefing/ })
    webinar.focus()
    await userEvent.keyboard('{Enter}')
    await expect(webinar).not.toHaveAttribute('data-selected')
  },
}

export const Empty: Story = {
  args: { rows: [], onRowClick: undefined, onSort: undefined },
  render: function EmptyTable(args) {
    const [rows, setRows] = useState(args.rows)
    const empty = <EmptyState title="No projects" text="Projects you create show up here.">
      <Button kind="primary" icon="plus" onClick={() => setRows(PROJECTS.slice(0, 1))}>Add Tax alert</Button>
    </EmptyState>
    return <DataTable {...args} rows={rows} empty={empty} />
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByText('No projects')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Add Tax alert' }))
    await expect(c.getByRole('row', { name: /Tax alert/ })).toBeVisible()
  },
}

export const Grouped: Story = {
  render: function Render(args) {
    const box = useRef<HTMLDivElement>(null)
    const table = useProjects(args)
    const [closed, setClosed] = useState<HealthId[]>([])
    useRefocus(box, table.moved)
    const groups = HEALTH_STATES.map(h => ({
      id: h.id, label: h.label, rows: table.rows.filter(p => p.health === h.id), open: !closed.includes(h.id),
      onToggle: () => setClosed(c => c.includes(h.id) ? c.filter(x => x !== h.id) : [...c, h.id]),
    }))
    return <div ref={box}><DataTable {...args} groups={groups} selectedIds={table.selected} onRowClick={table.onRowClick}
      rowActions={row => healthActions(row, table.setHealth)} /></div>
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const group = (name: string) => c.getByRole('button', { name: new RegExp('^' + name) })
    await expect(group('On track')).toHaveTextContent('3')
    await expect(c.queryByRole('button', { name: /^Off track/ })).toBeNull()
    await userEvent.click(group('On track'))
    await expect(group('On track')).toHaveAttribute('aria-expanded', 'false')
    await expect(c.queryByRole('row', { name: /Tax alert/ })).toBeNull()
    await userEvent.click(group('On track'))
    const row = c.getByRole('row', { name: /Tax alert/ })
    row.focus()
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: 'Mark at risk' })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Mark at risk' }))
    await expect(group('On track')).toHaveTextContent('2')
    await expect(group('At risk')).toHaveTextContent('2')
    const atRisk = c.getByRole('rowgroup', { name: 'At risk' })
    await waitFor(() => expect(within(atRisk).getByRole('row', { name: /Tax alert/ })).toHaveFocus())
    await expect(within(within(atRisk).getByRole('row', { name: /Tax alert/ })).getByText('At risk')).toBeInTheDocument()
  },
}

const fadesOf = (box: Element) => {
  const style = getComputedStyle(box)
  const [slid = '0'] = style.maskPosition.split(', ')
  const [, spare = '0'] = /calc\(100% \+ ([\d.]+)px\)/.exec(style.maskSize.split(', ')[1] ?? '') ?? []
  const drawn = style.maskImage !== 'none'
  return { drawn, left: drawn ? Math.round(32 + parseFloat(slid)) : 0, right: drawn ? Math.round(32 - parseFloat(spare)) : 0 }
}
const NO_FADE = { drawn: false, left: 0, right: 0 }

export const ScrollsSideways: Story = {
  name: 'A table wider than its box fades each edge that hides columns, and no edge while the focus is inside or when it fits',
  args: { stackOnNarrow: false, minWidth: 870 },
  render: args => (
    <div style={{ width: 320 }}>
      <DataTable {...args} />
      <DataTable {...args} label="Short projects" columns={COLUMNS.slice(0, 2)} minWidth={undefined} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const table = c.getByRole('table', { name: 'Projects' })
    const box = table.parentElement!
    const short = c.getByRole('table', { name: 'Short projects' }).parentElement!
    await expect(getComputedStyle(box).position, 'the box holds the hidden texts of its cells').toBe('relative')
    await expect(short.scrollWidth, 'the short table fits its box').toBeLessThanOrEqual(short.clientWidth)
    await waitFor(() => expect(fadesOf(box), 'at the start only the right edge fades').toEqual({ drawn: true, left: 0, right: 32 }))
    await expect(fadesOf(short), 'a table that fits has no fade').toEqual(NO_FADE)
    box.scrollLeft = 200
    await waitFor(() => expect(fadesOf(box), 'in the middle both edges fade').toEqual({ drawn: true, left: 32, right: 32 }))
    const row = within(table).getByRole('row', { name: /Tax alert/ })
    row.focus({ preventScroll: true })
    await waitFor(() => expect(fadesOf(box), 'with a row in focus no edge fades').toEqual(NO_FADE))
    row.blur()
    box.scrollLeft = box.scrollWidth
    await waitFor(() => expect(fadesOf(box), 'at the end only the left edge fades').toEqual({ drawn: true, left: 32, right: 0 }))
  },
}

export const Narrow: Story = {
  args: { stackOnNarrow: true, minWidth: 870, showActions: true },
  render: function NarrowTable(args) {
    const table = useProjects(args)
    return (
      <div style={{ maxWidth: 320 }}>
        <DataTable {...args} rows={table.rows} sort={table.sort} onSort={table.onSort} selectedIds={table.selected} onRowClick={table.onRowClick}
          rowActions={row => healthActions(row, table.setHealth)} />
      </div>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const table = c.getByRole('table', { name: 'Projects' })
    await expect(table.parentElement!.scrollWidth).toBeLessThanOrEqual(table.parentElement!.clientWidth)
    await userEvent.click(c.getByRole('button', { name: 'Issues' }))
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'ascending')
    await expect(c.getAllByRole('row')[1]).toHaveTextContent('Client onboarding guide')
    const more = c.getByRole('button', { name: 'More for Invoice follow-ups' })
    await userEvent.click(more)
    await expect(args.onRowClick).not.toHaveBeenCalled()
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Mark on track' }))
    await expect(c.getByRole('row', { name: /Invoice follow-ups/ })).toHaveTextContent(healthLabel('on-track'))
    await waitFor(() => expect(more).toHaveFocus())
  },
}

export const CompactSort: Story = {
  ...Narrow,
  args: { ...Narrow.args, compactSort: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const trigger = c.getByRole('button', { name: 'Sort by column' })
    await userEvent.click(trigger)
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Issues' }))
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'ascending')
    await expect(c.queryByRole('button', { name: 'Issues' })).toBeNull()
    await expect(c.getAllByRole('row')[1]).toHaveTextContent('Client onboarding guide')
    await waitFor(() => expect(trigger).toHaveFocus())
    await userEvent.keyboard('{Enter}')
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Descending' }))
    await expect(c.getAllByRole('row')[1]).toHaveTextContent('House style refresh')
    await expect(c.getAllByRole('row').at(-1)).toHaveTextContent('Client onboarding guide')
    await expect(trigger).toHaveAccessibleName('Sort by Issues Descending')
  },
}

import { useMemo, useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { DataTable } from './DataTable.jsx'
import { Icon } from '../../icons/Icon.jsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.jsx'
import { PriorityIcon } from '../../components/data-display/Priority/Priority.jsx'
import { EmptyState } from '../../components/feedback/EmptyState/EmptyState.jsx'

const PROJECTS = [
  { id: 'q1-launch', name: 'Q1 launch', health: 'On track', priority: 'high', lead: 'ln', target: 'Jan 15', targetSort: 15, issues: 8, progress: 25 },
  { id: 'q1-webinar', name: 'Q1 webinar', health: 'On track', priority: 'medium', lead: 'hp', target: 'Jan 19', targetSort: 19, issues: 4, progress: 50 },
  { id: 'brand-voice', name: 'Brand voice refresh', health: 'On track', priority: 'low', lead: 'ln', target: 'Mar 2', targetSort: 61, issues: 8, progress: 75 },
  { id: 'invoices', name: 'Invoice follow-ups', health: 'At risk', priority: 'high', lead: 'hp', target: 'Jan 31', targetSort: 31, issues: 4, progress: 25 },
  { id: 'onboarding', name: 'Client onboarding guide', health: 'No updates', priority: 'none', lead: 'tn', target: 'Feb 14', targetSort: 45, issues: 3, progress: 0 },
]
const HEALTH_COLOR = { 'On track': 'var(--review)', 'At risk': 'var(--pending)' }
const cell = { display: 'inline-flex', alignItems: 'center', gap: 8, verticalAlign: 'middle' }

const COLUMNS = [
  { key: 'name', label: 'Name', sortable: true, render: p => <span style={cell}><Icon name="project" color="var(--pending)" /><span style={{ fontWeight: 500 }}>{p.name}</span></span> },
  { key: 'health', label: 'Health', width: 136, render: p => <span style={{ ...cell, color: 'var(--muted)' }}><span style={{ width: 10, height: 10, borderRadius: '50%', boxSizing: 'border-box', ...(HEALTH_COLOR[p.health] ? { background: HEALTH_COLOR[p.health] } : { border: '1px dashed var(--status)' }) }} />{p.health}</span> },
  { key: 'priority', label: 'Priority', width: 88, sortable: true, render: p => <span style={{ ...cell, color: 'var(--muted)' }} aria-label={'Priority ' + p.priority}><PriorityIcon priority={p.priority} /></span> },
  { key: 'lead', label: 'Lead', width: 64, render: p => <span style={cell}><Avatar id={p.lead} size={18} /></span> },
  { key: 'target', label: 'Target date', width: 104, sortable: true, render: p => <span style={{ color: 'var(--muted)' }}>{p.target}</span> },
  { key: 'issues', label: 'Issues', width: 72, align: 'right', sortable: true },
  { key: 'progress', label: 'Status', width: 96, align: 'right', sortable: true, render: p => <span style={{ color: 'var(--muted)' }}>{p.progress}%</span> },
]
const PRIORITY_RANK = { urgent: 0, high: 1, medium: 2, low: 3, none: 4 }
const sortValue = (row, key) => key === 'priority' ? PRIORITY_RANK[row.priority] : key === 'target' ? row.targetSort : row[key]
function sortRows(rows, sort) {
  if (!sort) return rows
  const dir = sort.dir === 'asc' ? 1 : -1
  return [...rows].sort((a, b) => { const x = sortValue(a, sort.key), y = sortValue(b, sort.key); return (x < y ? -1 : x > y ? 1 : 0) * dir })
}

export default {
  title: 'Layout/DataTable',
  component: DataTable,
  args: { columns: COLUMNS, rows: PROJECTS, rowKey: 'id', onRowClick: fn(), onSort: fn() },
  argTypes: {
    columns: { control: false, description: 'Column specs: { key, label, width, align: left | right, sortable, render(row, index) }.' },
    rows: { control: false, description: 'Rows in display order; the table does not sort them.' },
    rowKey: { control: 'text', description: 'Field (or function) giving each row a stable key and selection id. Default "id".' },
    sort: { control: 'object', description: 'Current sort { key, dir: asc | desc }; shows the direction caret on that header.' },
    onSort: { description: 'Called with the next { key, dir } when a sortable header is clicked.' },
    onRowClick: { description: 'Makes rows pressable (click or Enter); called with (row, event).' },
    selectedIds: { control: 'object', description: 'Keys of Selected rows (array or Set), drawn in the Accent tint.' },
    empty: { control: 'text', description: 'Shown in one full-width row when there are no rows.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A borderless table for Projects and Documents: caption-colored headers that sort on click, 44px rows with the Row hover overlay and the Selected tint.' } } },
  decorators: [Story => <div style={{ padding: '8px 0', background: 'var(--panel)', minHeight: 360 }}><Story /></div>],
}

export const Playground = {}

export const Sortable = {
  args: { onRowClick: undefined },
  render: function Render(args) {
    const [sort, setSort] = useState({ key: 'name', dir: 'asc' })
    const rows = useMemo(() => sortRows(args.rows, sort), [args.rows, sort])
    return <DataTable {...args} rows={rows} sort={sort} onSort={s => { setSort(s); args.onSort(s) }} />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const firstName = () => within(c.getAllByRole('row')[1]).getAllByRole('cell')[0].textContent.trim()
    await expect(firstName()).toBe('Brand voice refresh')
    await userEvent.click(c.getByRole('button', { name: 'Issues' }))
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'issues', dir: 'asc' })
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'ascending')
    await expect(firstName()).toBe('Client onboarding guide')
    await userEvent.click(c.getByRole('button', { name: 'Issues' }))
    await expect(args.onSort).toHaveBeenLastCalledWith({ key: 'issues', dir: 'desc' })
    await expect(c.getByRole('columnheader', { name: 'Issues' })).toHaveAttribute('aria-sort', 'descending')
  },
}

export const Selectable = {
  render: function Render(args) {
    const [ids, setIds] = useState(['q1-webinar'])
    const toggle = row => { setIds(s => s.includes(row.id) ? s.filter(x => x !== row.id) : [...s, row.id]); args.onRowClick(row) }
    return <DataTable {...args} selectedIds={ids} onRowClick={toggle} />
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const row = c.getByRole('row', { name: /Invoice follow-ups/ })
    await userEvent.click(row)
    await expect(args.onRowClick).toHaveBeenCalled()
    await expect(row).toHaveAttribute('data-selected', 'true')
    await userEvent.click(row)
    await expect(row).not.toHaveAttribute('data-selected')
  },
}

export const Empty = {
  args: { rows: [], empty: <EmptyState icon="projects" title="No projects" text="Projects you create show up here." /> },
}

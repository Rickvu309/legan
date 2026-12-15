import { useState } from 'react'
import { expect, fn, screen, userEvent, within } from 'storybook/test'
import { FilterBar } from './FilterBar.jsx'
import { StatusIcon, STATUSES } from '../../data-display/Status/Status.jsx'
import { PriorityIcon, PRIORITIES } from '../../data-display/Priority/Priority.jsx'

const AVAILABLE = [
  { id: 'status', label: 'Status', icon: 'statusInProgress', options: STATUSES.map(s => ({ value: s.id, label: s.label, iconNode: <StatusIcon status={s.id} /> })) },
  { id: 'priority', label: 'Priority', icon: 'priorityHigh', options: PRIORITIES.map(p => ({ value: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} /> })) },
  { id: 'assignee', label: 'Assignee', icon: 'user', options: [{ value: 'me', label: 'Me', icon: 'user' }, { value: 'agent', label: 'Legan agent', icon: 'agent' }] },
  { id: 'label', label: 'Labels', icon: 'tag', options: ['Bug', 'Feature', 'Design', 'Research'].map(l => ({ value: l.toLowerCase(), label: l, icon: 'tag' })) },
  { id: 'subscribed', label: 'Subscribed', icon: 'star', defaultValue: 'Yes' },
]

const ACTIVE = [
  { id: 'status:in-progress', field: 'Status', fieldIcon: 'statusInProgress', operator: 'is', value: 'In Progress', valueNode: <StatusIcon status="in-progress" /> },
  { id: 'priority:urgent', field: 'Priority', fieldIcon: 'priorityHigh', operator: 'is not', value: 'Urgent', valueNode: <PriorityIcon priority="urgent" /> },
  { id: 'label:design', field: 'Labels', fieldIcon: 'tag', operator: 'includes', value: 'Design' },
]

export default {
  title: 'Components/Forms/FilterBar',
  component: FilterBar,
  args: { filters: ACTIVE, availableFilters: AVAILABLE, onAdd: fn(), onRemove: fn(), onToggleOperator: fn(), onClear: fn() },
  argTypes: {
    filters: { control: false, description: '[{ id, field, fieldIcon, operator: "is" | "is not" | "includes", value, valueNode }]' },
    availableFilters: { control: false, description: '[{ id, label, icon, defaultValue, options: [{ value, label, icon | iconNode }] }]: what the Filter menu offers; options open as a submenu.' },
    onAdd: { description: 'Called with (filter, definition, option): filter is ready to insert, with id "definition:value".' },
    onRemove: { description: 'Called with the filter id from its × button.' },
    onToggleOperator: { description: 'Called with (id, nextOperator): is ↔ is not, includes ↔ does not include.' },
    onClear: { description: 'Called from Clear all.' },
    className: { table: { disable: true } },
  },
  render: function Render(args) {
    const [filters, setFilters] = useState(args.filters)
    return (
      <FilterBar {...args} filters={filters}
        onAdd={(f, ...rest) => { setFilters(fs => fs.some(x => x.id === f.id) ? fs : [...fs, f]); args.onAdd(f, ...rest) }}
        onRemove={id => { setFilters(fs => fs.filter(f => f.id !== id)); args.onRemove(id) }}
        onToggleOperator={(id, op) => { setFilters(fs => fs.map(f => f.id === id ? { ...f, operator: op } : f)); args.onToggleOperator(id, op) }}
        onClear={() => { setFilters([]); args.onClear() }} />
    )
  },
  parameters: { layout: 'padded', docs: { description: { component: 'The Filter button opens a searchable Menu of fields, each with a submenu of values. Every active filter is one pill: field, an operator you click to negate, the value, and ×.' } } },
  decorators: [Story => <div style={{ minHeight: 320 }}><Story /></div>],
}

export const Playground = { args: { filters: ACTIVE.slice(0, 1) } }

export const ActiveFilters = {}

export const Empty = { args: { filters: [] } }

export const Interactive = {
  args: { filters: [] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)

    // add Status: In Progress from the submenu
    await userEvent.click(c.getByRole('button', { name: 'Filter' }))
    await userEvent.hover(await screen.findByRole('menuitem', { name: 'Status' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'In Progress' }))
    await expect(args.onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'status:in-progress', field: 'Status', operator: 'is', value: 'In Progress' }), expect.anything(), expect.anything())
    const status = c.getByRole('group', { name: 'Status filter' })
    await expect(status).toHaveTextContent('In Progress')

    // negate it
    await userEvent.click(within(status).getByRole('button', { name: 'is' }))
    await expect(args.onToggleOperator).toHaveBeenCalledWith('status:in-progress', 'is not')
    await expect(within(status).getByRole('button', { name: 'is not' })).toBeInTheDocument()

    // add a filter without options, then remove it
    await userEvent.click(c.getByRole('button', { name: 'Add filter' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Subscribed' }))
    await expect(c.getByRole('group', { name: 'Subscribed filter' })).toHaveTextContent('Yes')
    await userEvent.click(c.getByRole('button', { name: 'Remove Subscribed filter' }))
    await expect(args.onRemove).toHaveBeenCalledWith('subscribed:Yes')
    await expect(c.queryByRole('group', { name: 'Subscribed filter' })).not.toBeInTheDocument()

    // clear everything
    await userEvent.click(c.getByRole('button', { name: 'Clear all' }))
    await expect(args.onClear).toHaveBeenCalled()
    await expect(c.queryAllByRole('group')).toHaveLength(0)
    await expect(c.getByRole('button', { name: 'Filter' })).toBeInTheDocument()
  },
}

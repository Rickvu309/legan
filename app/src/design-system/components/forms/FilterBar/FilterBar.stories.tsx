import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { useArgs } from 'storybook/preview-api'
import { expect, waitFor, fn, screen, userEvent, within } from 'storybook/test'
import { FilterBar, type FilterBarFilter } from './FilterBar.tsx'
import { StatusIcon, STATUSES } from '../../data-display/Status/Status.tsx'
import { PriorityIcon, PRIORITIES } from '../../data-display/Priority/Priority.tsx'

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

const meta = {
  title: 'Organisms/Forms/Filter bar',
  id: 'components-forms-filterbar',
  component: FilterBar,
  args: { filters: ACTIVE, availableFilters: AVAILABLE, onAdd: fn(), onRemove: fn(), onToggleOperator: fn(), onClear: fn() },
  argTypes: {
    filters: { control: false, description: '[{ id, field, fieldIcon, operator: "is" | "is not" | "includes", value, valueNode }]' },
    availableFilters: { control: false, description: '[{ id, label, icon, defaultValue, options: [{ value, label, icon | iconNode }] }]: what the Filter menu offers; options open as a submenu.' },
    onAdd: { description: 'Called with (filter, definition, option): filter is ready to insert, with id "definition:value".' },
    onText: { description: 'Offer a text filter when the search has no matching fields.' },
    onEdit: { description: 'Receives (id, value) from a filter with editable set to true.' },
    onRemove: { description: 'Called with the filter id from its × button.' },
    onToggleOperator: { description: 'Called with (id, nextOperator): is ↔ is not, includes ↔ does not include.' },
    onClear: { description: 'Called from Clear filters.' },
    className: { table: { disable: true } },
  },
  render: function Render(args) {
    const [, updateArgs] = useArgs()
    const { filters } = args
    return (
      <FilterBar {...args}
        onAdd={(f, ...rest) => { if (!filters!.some(x => x.id === f.id)) updateArgs({ filters: [...filters!, f] }); args.onAdd!(f, ...rest) }}
        onRemove={id => { updateArgs({ filters: filters!.filter(f => f.id !== id) }); args.onRemove!(id) }}
        onToggleOperator={(id, op) => { updateArgs({ filters: filters!.map(f => f.id === id ? { ...f, operator: op } : f) }); args.onToggleOperator!(id, op) }}
        onClear={() => { updateArgs({ filters: [] }); args.onClear!() }} />
    )
  },
  parameters: { layout: 'padded', docs: { description: { component: 'The Add filter button opens a searchable Menu of fields, each with a submenu of values. Every active filter is one pill: field, an operator you click to negate, the value, and ×.' } } },
  decorators: [Story => <div style={{ minHeight: 320 }}><Story /></div>],
} satisfies Meta<typeof FilterBar>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = { args: { filters: ACTIVE.slice(0, 1) } }

export const ActiveFilters: Story = {}

export const Empty: Story = { args: { filters: [] } }

export const Interactive: Story = {
  args: { filters: [] },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)

    const add = c.getByRole('button', { name: 'Add filter' })
    await expect(add).toHaveTextContent('Add filter')
    await userEvent.click(add)
    await userEvent.hover(await screen.findByRole('menuitem', { name: 'Status' }))
    await userEvent.click(await screen.findByRole('menuitemcheckbox', { name: 'In Progress' }))
    await expect(args.onAdd).toHaveBeenCalledWith(expect.objectContaining({ id: 'status:in-progress', field: 'Status', operator: 'is', value: 'In Progress' }), expect.anything(), expect.anything())
    const status = await c.findByRole('group', { name: 'Status filter' })
    await expect(status).toHaveTextContent('In Progress')

    await userEvent.click(within(status).getByRole('button', { name: 'is' }))
    await expect(args.onToggleOperator).toHaveBeenCalledWith('status:in-progress', 'is not')
    await waitFor(() => expect(within(status).getByRole('button', { name: 'is not' })).toBeInTheDocument())

    const compact = c.getByRole('button', { name: 'Add filter' })
    await expect(compact).toBe(add)
    await userEvent.hover(compact)
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Add filter')
    await userEvent.click(compact)
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Subscribed' }))
    await expect(c.getByRole('group', { name: 'Subscribed filter' })).toHaveTextContent('Yes')
    await userEvent.click(c.getByRole('button', { name: 'Remove Subscribed filter' }))
    await expect(args.onRemove).toHaveBeenCalledWith('subscribed:Yes')
    await waitFor(() => expect(c.queryByRole('group', { name: 'Subscribed filter' })).not.toBeInTheDocument())

    const clear = c.getByRole('button', { name: 'Clear filters' })
    await expect(clear).toHaveTextContent('Clear filters')
    await userEvent.click(clear)
    await expect(args.onClear).toHaveBeenCalled()
    await waitFor(() => expect(c.queryAllByRole('group')).toHaveLength(0))
    await expect(c.getByRole('button', { name: 'Add filter' })).toHaveTextContent('Add filter')
  },
}

interface TextFilterInFormProps {
  onSubmit: () => void
  onKey: (key: string) => void
}

function TextFilterInForm({ onSubmit, onKey }: TextFilterInFormProps) {
  const [filters, setFilters] = useState<FilterBarFilter[]>([{ id: 'title', field: 'Title', fieldIcon: 'search', operator: 'contains', value: '', editable: true }])
  return (
    <div onKeyDown={e => onKey(e.key)}>
      <form aria-label="Saved view" onSubmit={e => { e.preventDefault(); onSubmit() }}>
        <FilterBar filters={filters} availableFilters={AVAILABLE}
          onEdit={(id, value) => setFilters(filters.map(f => f.id === id ? { ...f, value } : f))}
          onRemove={id => setFilters(filters.filter(f => f.id !== id))} onClear={() => setFilters([])} />
        <button type="submit">Save view</button>
      </form>
    </div>
  )
}

export const EnterCommitsTextFilter: StoryObj<typeof TextFilterInForm> = {
  args: { onSubmit: fn(), onKey: fn() },
  render: args => <TextFilterInForm onSubmit={args.onSubmit} onKey={args.onKey} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const text = c.getByRole('textbox', { name: 'Title contains' })
    await userEvent.click(text)
    await userEvent.type(text, 'launch{Enter}')
    await expect(args.onSubmit).not.toHaveBeenCalled()
    await expect(args.onKey).not.toHaveBeenCalledWith('Enter')
    await expect(text).not.toHaveFocus()
    await expect(c.getByRole('group', { name: 'Title filter' })).toBeInTheDocument()
    await expect(text).toHaveValue('launch')
  },
}

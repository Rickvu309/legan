import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { DisplayPopover } from './DisplayPopover.jsx'
import { Popover, usePopover } from '../Popover/Popover.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'

const GROUPING = [{ id: 'status', label: 'Status' }, { id: 'priority', label: 'Priority' }, { id: 'assignee', label: 'Assignee' }, { id: 'project', label: 'Project' }, { id: 'none', label: 'No grouping' }]
const ORDERING = [{ id: 'manual', label: 'Manual' }, { id: 'priority', label: 'Priority' }, { id: 'updated', label: 'Updated' }, { id: 'created', label: 'Created' }]
const PROPERTIES = [
  { id: 'id', label: 'ID', visible: true }, { id: 'priority', label: 'Priority', visible: true }, { id: 'status', label: 'Status', visible: true },
  { id: 'labels', label: 'Labels', visible: true }, { id: 'project', label: 'Project', visible: false }, { id: 'assignee', label: 'Assignee', visible: true },
  { id: 'created', label: 'Created', visible: false }, { id: 'subIssues', label: 'Sub-issues', visible: false },
]
const TOGGLES = [{ id: 'subIssues', label: 'Show sub-issues', checked: true }, { id: 'emptyGroups', label: 'Show empty groups', checked: false }]
const DEFAULTS = { view: 'list', grouping: 'status', ordering: 'priority', properties: PROPERTIES, toggles: TOGGLES }

// Holds every option in state, so the story behaves like real use and still reports each change through fn().
function useDisplay(args) {
  const [s, set] = useState({ view: args.view, grouping: args.grouping, ordering: args.ordering, properties: args.properties, toggles: args.toggles })
  return {
    ...args, ...s,
    onViewChange: v => { set(x => ({ ...x, view: v })); args.onViewChange(v) },
    onGroupingChange: v => { set(x => ({ ...x, grouping: v })); args.onGroupingChange(v) },
    onOrderingChange: v => { set(x => ({ ...x, ordering: v })); args.onOrderingChange(v) },
    onToggleProperty: (id, v) => { set(x => ({ ...x, properties: x.properties.map(p => p.id === id ? { ...p, visible: v } : p) })); args.onToggleProperty(id, v) },
    onToggleOption: (id, v) => { set(x => ({ ...x, toggles: x.toggles.map(t => t.id === id ? { ...t, checked: v } : t) })); args.onToggleOption(id, v) },
    onReset: args.onReset && (() => { set({ ...DEFAULTS }); args.onReset() }),
  }
}

export default {
  title: 'Organisms/Overlays/Display popover',
  id: 'overlays-displaypopover',
  component: DisplayPopover,
  args: {
    ...DEFAULTS, groupingOptions: GROUPING, orderingOptions: ORDERING, inline: true,
    onViewChange: fn(), onGroupingChange: fn(), onOrderingChange: fn(), onToggleProperty: fn(), onToggleOption: fn(), onReset: fn(),
  },
  argTypes: {
    view: { description: 'Pass null for a table with a fixed layout.', control: 'inline-radio', options: ['list', 'board', null] },
    grouping: { description: 'Field the rows are grouped by', control: 'select', options: GROUPING.map(o => o.id) },
    ordering: { description: 'Field the rows are ordered by inside a group', control: 'select', options: ORDERING.map(o => o.id) },
    groupingOptions: { description: 'Choices for Grouping: [{ id, label }] or strings' },
    orderingOptions: { description: 'Choices for Ordering: [{ id, label }] or strings' },
    properties: { description: 'Display properties shown as pressable chips: [{ id, label, visible }]' },
    toggles: { description: 'View options shown as Toggles: [{ id, label, checked }]' },
    inline: { description: 'Draw its own Raised card; turn off inside a Popover', control: 'boolean' },
    onViewChange: { description: 'Called with the new view' },
    onGroupingChange: { description: 'Called with the new grouping id' },
    onOrderingChange: { description: 'Called with the new ordering id' },
    onToggleProperty: { description: 'Called with (id, visible)' },
    onToggleOption: { description: 'Called with (id, checked)' },
    onReset: { description: 'Shows Reset to default when given' },
    className: { table: { disable: true } },
  },
  render: function Render(args) { return <DisplayPopover {...useDisplay(args)} /> },
}

export const Playground = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('radio', { name: 'Board' }))
    await expect(c.getByRole('radio', { name: 'Board' })).toHaveAttribute('aria-checked', 'true')
    await expect(args.onViewChange).toHaveBeenCalledWith('board')

    const project = c.getByRole('button', { name: 'Project' })
    await userEvent.click(project)
    await expect(project).toHaveAttribute('aria-pressed', 'true')
    await expect(args.onToggleProperty).toHaveBeenCalledWith('project', true)

    const empty = c.getByRole('switch', { name: 'Show empty groups' })
    await userEvent.click(empty)
    await expect(empty).toHaveAttribute('aria-checked', 'true')
    await expect(args.onToggleOption).toHaveBeenCalledWith('emptyGroups', true)

    await userEvent.click(c.getByRole('button', { name: 'Reset to default' }))
    await expect(args.onReset).toHaveBeenCalled()
    await expect(c.getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByRole('button', { name: 'Project' })).toHaveAttribute('aria-pressed', 'false')
    await expect(c.getByRole('switch', { name: 'Show empty groups' })).toHaveAttribute('aria-checked', 'false')
  },
}

export const Board = { args: { view: 'board', grouping: 'assignee' } }

export const InsidePopover = {
  args: { inline: false },
  decorators: [Story => <div style={{ minHeight: 520, width: 'min(412px, 100%)', padding: 'var(--space-6)', textAlign: 'right' }}><Story /></div>],
  render: function Render(args) {
    const p = usePopover()
    const props = useDisplay(args)
    return (
      <>
        <IconButton ref={p.ref} icon="display" label="Display options" kind="secondary" pressed={p.open} aria-expanded={p.open} onClick={p.toggle} />
        {p.open && <Popover anchor={p.anchor} onClose={p.close} align="end" width={320}><DisplayPopover {...props} inline={false} /></Popover>}
      </>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Display options' }))
    const body = within(canvasElement.ownerDocument.body)
    await expect(await body.findByRole('radiogroup', { name: 'Layout' })).toBeInTheDocument()
  },
}

export const Documents = {
  args: {
    view: null, grouping: 'recency', groupingOptions: ['recency', 'owner', 'none'].map(id => ({ id, label: id[0].toUpperCase() + id.slice(1) })),
    ordering: 'updated', orderingOptions: [{ id: 'updated', label: 'Last edited' }, { id: 'name', label: 'Name' }],
    properties: [{ id: 'owner', label: 'Owner', visible: true }, { id: 'updated', label: 'Last edited', visible: true }],
    toggles: [], onReset: undefined,
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('radiogroup', { name: 'Layout' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Owner' }))
    await expect(args.onToggleProperty).toHaveBeenCalledWith('owner', false)
  },
}

import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within } from 'storybook/test'
import { DisplayPopover, type DisplayDirection, type DisplayOption, type DisplayPopoverProps, type DisplayProperty, type DisplayView } from './DisplayPopover.tsx'
import { Popover, usePopover } from '../Popover/Popover.tsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.tsx'

const GROUPING = [{ id: 'status', label: 'Status' }, { id: 'priority', label: 'Priority' }, { id: 'assignee', label: 'Assignee' }, { id: 'project', label: 'Project' }, { id: 'none', label: 'No grouping' }]
const ORDERING = [{ id: 'manual', label: 'Manual' }, { id: 'priority', label: 'Priority' }, { id: 'updated', label: 'Updated' }, { id: 'created', label: 'Created' }]
const PROPERTIES: DisplayProperty[] = [
  { id: 'id', label: 'ID', visible: true }, { id: 'priority', label: 'Priority', visible: true }, { id: 'status', label: 'Status', visible: true },
  { id: 'labels', label: 'Labels', visible: true }, { id: 'project', label: 'Project', visible: false }, { id: 'assignee', label: 'Assignee', visible: true },
  { id: 'created', label: 'Created', visible: false }, { id: 'subIssues', label: 'Sub-issues', visible: false },
]
const WINDOWS = [{ id: 'all', label: 'All' }, { id: 'day', label: 'Past day' }, { id: 'week', label: 'Past week' }, { id: 'month', label: 'Past month' }, { id: 'none', label: 'None' }]
const TOGGLES: DisplayOption[] = [{ id: 'completed', label: 'Completed issues', value: 'all', options: WINDOWS }, { id: 'subIssues', label: 'Show sub-issues', checked: true }]
const ORDERING_TOGGLES: DisplayOption[] = [{ id: 'recency', label: 'Order completed by recency', checked: false }]
const LIST_OPTIONS: DisplayOption[] = [
  { id: 'nested', label: 'Nested sub-issues', value: 'matching', options: [{ id: 'all', label: 'Show all' }, { id: 'matching', label: 'Show matching' }, { id: 'hide', label: 'Hide' }] },
  { id: 'emptyGroups', label: 'Show empty groups', checked: false },
]
interface DisplayState {
  view: DisplayView | null
  grouping: string
  subGrouping: string
  ordering: string
  orderingDirection: DisplayDirection | undefined
  properties: DisplayProperty[]
  toggles: DisplayOption[]
  orderingToggles: DisplayOption[]
  listOptions: DisplayOption[]
}

interface DisplayStoryArgs extends DisplayPopoverProps {
  view: DisplayView | null
  grouping: string
  subGrouping: string
  ordering: string
  properties: DisplayProperty[]
  toggles: DisplayOption[]
  orderingToggles: DisplayOption[]
  listOptions: DisplayOption[]
  onViewChange: (view: DisplayView) => void
  onGroupingChange: (grouping: string) => void
  onSubGroupingChange: (subGrouping: string) => void
  onOrderingChange: (ordering: string) => void
  onToggleProperty: (id: string, visible: boolean) => void
  onToggleOption: (id: string, value: string | boolean) => void
}

const DEFAULTS: DisplayState = {
  view: 'list', grouping: 'status', subGrouping: 'none', ordering: 'priority', orderingDirection: 'asc',
  properties: PROPERTIES, toggles: TOGGLES, orderingToggles: ORDERING_TOGGLES, listOptions: LIST_OPTIONS,
}
const setRow = (rows: DisplayOption[], id: string, v: string | boolean) => rows.map((t): DisplayOption => t.id !== id ? t : t.options ? { ...t, value: v as string } : { ...t, checked: v as boolean })

function useDisplay(args: DisplayStoryArgs): DisplayPopoverProps {
  const [s, set] = useState<DisplayState>({
    view: args.view, grouping: args.grouping, subGrouping: args.subGrouping, ordering: args.ordering, orderingDirection: args.orderingDirection,
    properties: args.properties, toggles: args.toggles, orderingToggles: args.orderingToggles, listOptions: args.listOptions,
  })
  return {
    ...args, ...s,
    onViewChange: v => { set(x => ({ ...x, view: v })); args.onViewChange(v) },
    onGroupingChange: v => { set(x => ({ ...x, grouping: v })); args.onGroupingChange(v) },
    onSubGroupingChange: v => { set(x => ({ ...x, subGrouping: v })); args.onSubGroupingChange(v) },
    onOrderingChange: v => { set(x => ({ ...x, ordering: v })); args.onOrderingChange(v) },
    onOrderingDirectionChange: args.onOrderingDirectionChange && (v => { set(x => ({ ...x, orderingDirection: v })); args.onOrderingDirectionChange!(v) }),
    onToggleProperty: (id, v) => { set(x => ({ ...x, properties: x.properties.map(p => p.id === id ? { ...p, visible: v } : p) })); args.onToggleProperty(id, v) },
    onToggleOption: (id, v) => {
      set(x => ({ ...x, toggles: setRow(x.toggles, id, v), orderingToggles: setRow(x.orderingToggles, id, v), listOptions: setRow(x.listOptions, id, v) }))
      args.onToggleOption(id, v)
    },
    onReset: args.onReset && (() => { set({ ...DEFAULTS }); args.onReset!() }),
  }
}

const meta = {
  title: 'Organisms/Overlays/Display popover',
  id: 'overlays-displaypopover',
  component: DisplayPopover,
  args: {
    ...DEFAULTS, groupingOptions: GROUPING, subGroupingOptions: GROUPING.filter(o => o.id !== 'status'), orderingOptions: ORDERING, inline: true,
    onViewChange: fn(), onGroupingChange: fn(), onSubGroupingChange: fn(), onOrderingChange: fn(), onOrderingDirectionChange: fn(),
    onToggleProperty: fn(), onToggleOption: fn(), onReset: fn(),
  },
  argTypes: {
    view: { description: 'Pass null for a table with a fixed layout.', control: 'inline-radio', options: ['list', 'board', null] },
    grouping: { description: 'Field the rows are grouped by', control: 'select', options: GROUPING.map(o => o.id) },
    ordering: { description: 'Field the rows are ordered by inside a group', control: 'select', options: ORDERING.map(o => o.id) },
    groupingOptions: { description: 'Choices for Grouping: [{ id, label }] or strings' },
    subGrouping: { description: 'Field the rows are grouped by inside each group', control: 'select', options: GROUPING.map(o => o.id) },
    subGroupingOptions: { description: 'Choices for Sub-grouping; leave empty to hide the row (for example while Grouping is none)' },
    orderingDirection: { description: 'asc or desc; shown as an icon button before the Ordering select', control: 'inline-radio', options: ['asc', 'desc'] },
    orderingOptions: { description: 'Choices for Ordering: [{ id, label }] or strings' },
    properties: { description: 'Display properties shown as pressable chips: [{ id, label, visible }]' },
    propertiesLabel: { description: 'Heading over the chips, such as List properties in Work', control: 'text' },
    toggles: { description: 'View options: a Toggle [{ id, label, checked }] or, with options, a Select [{ id, label, value, options }]' },
    orderingToggles: { description: 'Options in the same shape, shown under Ordering (Linear: Order completed by recency)' },
    listOptions: { description: 'Options in the same shape under a List options heading, followed by Display properties' },
    inline: { description: 'Draw its own Raised card; turn off inside a Popover', control: 'boolean' },
    onViewChange: { description: 'Called with the new view' },
    onGroupingChange: { description: 'Called with the new grouping id' },
    onSubGroupingChange: { description: 'Called with the new sub-grouping id' },
    onOrderingChange: { description: 'Called with the new ordering id' },
    onOrderingDirectionChange: { description: 'Called with asc or desc; omit to hide the direction button' },
    onToggleProperty: { description: 'Called with (id, visible)' },
    onToggleOption: { description: 'Called with (id, checked) for a Toggle or (id, value) for a Select' },
    onReset: { description: 'Shows Reset to default when given; pass it only while the options differ from the defaults, like Linear' },
    className: { table: { disable: true } },
  },
  render: function Render(args) { return <DisplayPopover {...useDisplay(args)} /> },
} satisfies Meta<DisplayStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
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

    await userEvent.click(c.getByRole('button', { name: 'Ascending' }))
    await expect(args.onOrderingDirectionChange).toHaveBeenCalledWith('desc')
    await expect(c.getByRole('button', { name: 'Descending' })).toBeVisible()

    await userEvent.click(c.getByRole('button', { name: 'Completed issues: All' }))
    const body = within(canvasElement.ownerDocument.body)
    await userEvent.click(await body.findByRole('menuitemradio', { name: 'Past week' }))
    await expect(args.onToggleOption).toHaveBeenCalledWith('completed', 'week')
    await expect(c.getByRole('button', { name: 'Completed issues: Past week' })).toBeVisible()
    await expect(c.getByText('List options')).toBeVisible()

    await userEvent.click(c.getByRole('button', { name: 'Reset to default' }))
    await expect(args.onReset).toHaveBeenCalled()
    await expect(c.getByRole('radio', { name: 'List' })).toHaveAttribute('aria-checked', 'true')
    await expect(c.getByRole('button', { name: 'Project' })).toHaveAttribute('aria-pressed', 'false')
    await expect(c.getByRole('switch', { name: 'Show empty groups' })).toHaveAttribute('aria-checked', 'false')
    await expect(c.getByRole('button', { name: 'Completed issues: All' })).toBeVisible()
  },
}

export const Board: Story = { args: { view: 'board', grouping: 'assignee', subGroupingOptions: [], listOptions: [] } }

export const InsidePopover: Story = {
  args: { inline: false },
  decorators: [Story => <div style={{ minHeight: 520, width: 'min(412px, 100%)', padding: 'var(--space-6)', textAlign: 'right' }}><Story /></div>],
  render: function Render(args) {
    const p = usePopover<HTMLButtonElement>()
    const props = useDisplay(args)
    return (
      <>
        <IconButton ref={p.ref} icon="display" label="Display options" kind="secondary" pressed={p.open} aria-expanded={p.open} onClick={p.toggle} />
        {p.open && <Popover anchor={p.anchor} onClose={p.close} align="end" width={300}><DisplayPopover {...props} inline={false} /></Popover>}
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

export const Documents: Story = {
  args: {
    view: null, grouping: 'recency', groupingOptions: ['recency', 'owner', 'none'].map(id => ({ id, label: id[0]!.toUpperCase() + id.slice(1) })),
    ordering: 'updated', orderingOptions: [{ id: 'updated', label: 'Last edited' }, { id: 'name', label: 'Name' }],
    properties: [{ id: 'owner', label: 'Owner', visible: true }, { id: 'updated', label: 'Last edited', visible: true }],
    subGroupingOptions: [], orderingDirection: undefined, onOrderingDirectionChange: undefined,
    toggles: [], orderingToggles: [], listOptions: [], onReset: undefined,
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('radiogroup', { name: 'Layout' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Owner' }))
    await expect(args.onToggleProperty).toHaveBeenCalledWith('owner', false)
  },
}

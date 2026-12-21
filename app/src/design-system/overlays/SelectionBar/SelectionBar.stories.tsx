import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { useArgs } from 'storybook/preview-api'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { SelectionBar, type SelectionBarAction, type SelectionBarProps } from './SelectionBar.tsx'
import { IssueRow } from '../../layout/IssueRow/IssueRow.tsx'
import { Menu } from '../Menu/Menu.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { STATUSES, statusLabel } from '../../components/data-display/Status/Status.tsx'
import { PRIORITIES, priorityLabel } from '../../components/data-display/Priority/Priority.tsx'
import { toast } from '../OverlayHost/OverlayHost.tsx'

const issues = [
  { id: 'MKT-1', title: 'Draft the launch announcement', priority: 'high', status: 'in-review' },
  { id: 'MKT-2', title: 'Record the walkthrough', priority: 'medium', status: 'in-progress' },
  { id: 'MKT-3', title: 'Update the pricing page', priority: 'low', status: 'todo' },
  { id: 'MKT-4', title: 'Plan the customer webinar', priority: 'none', status: 'backlog' },
]

interface SelectionBarStoryArgs extends SelectionBarProps {
  onAction: (key: string, value?: string) => void
  onClear: () => void
}

interface BulkEditProps extends SelectionBarStoryArgs {
  onCount: (count: number) => void
}

interface BulkMenu {
  key: 'status' | 'priority'
  anchor: HTMLElement
}

function BulkEdit({ count, onCount, onAction, onClear, ...args }: BulkEditProps) {
  const [rows, setRows] = useState(issues)
  const [selected, setSelected] = useState<string[]>([])
  const [menu, setMenu] = useState<BulkMenu | null>(null)
  const picked = selected.length === count ? selected : rows.slice(0, count).map(row => row.id)
  function select(ids: string[]) {
    setSelected(ids)
    onCount(ids.length)
  }
  function change(value: string) {
    const { key } = menu!
    setRows(rows.map(row => picked.includes(row.id) ? { ...row, [key]: value } : row))
    onAction(key, value)
  }
  function remove() {
    const previous = rows
    setRows(rows.filter(row => !picked.includes(row.id)))
    select([])
    onAction('delete')
    toast(picked.length === 1 ? 'Issue deleted' : picked.length + ' issues deleted', {
      action: 'Undo', onAction: () => { setRows(previous); select(picked) },
    })
  }
  const actions: SelectionBarAction[] = [
    { id: 'status', label: 'Status', icon: 'statusTodo', onClick: event => setMenu({ key: 'status', anchor: event.currentTarget }) },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', onClick: event => setMenu({ key: 'priority', anchor: event.currentTarget }) },
    { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: remove },
  ]
  return (
    <Stack gap={3} style={{ width: 'min(560px, 100%)' }}>
      <Stack gap={0}>
        {rows.map(issue =>
          <IssueRow key={issue.id} {...issue} selecting selected={picked.includes(issue.id)}
            aria-label={issue.id + ', ' + statusLabel(issue.status) + ', ' + priorityLabel(issue.priority)}
            role="group" onSelect={checked => select(checked ? [...picked, issue.id] : picked.filter(id => id !== issue.id))} />
        )}
        {!rows.length && <Button onClick={() => setRows(issues)}>Restore issues</Button>}
      </Stack>
      <Stack align="center">
        <SelectionBar {...args} count={picked.length} actions={actions}
          onClear={() => { select([]); onClear() }} />
      </Stack>
      {menu && <Menu anchor={menu.anchor} onClose={() => setMenu(null)}
        items={(menu.key === 'status' ? STATUSES : PRIORITIES).map(item => ({
          ...item, radio: true, checked: rows.every(row => !picked.includes(row.id) || row[menu.key] === item.id),
          onSelect: () => change(item.id),
        }))} />}
    </Stack>
  )
}

const meta = {
  title: 'Organisms/Overlays/Selection bar',
  id: 'overlays-selectionbar',
  component: SelectionBar,
  parameters: { docs: { description: { component: 'Apply an action to the selected rows. Escape clears the selection.' } } },
  args: { count: 3, inline: true, onClear: fn(), onAction: fn() },
  argTypes: {
    count: { control: { type: 'number', min: 0, max: issues.length }, description: 'Hidden at zero.' },
    actions: { control: false, table: { type: { summary: 'Action[]' } } },
    inline: { control: 'boolean', description: 'Place the bar beside the list.' },
    noun: { control: 'text' },
    onClear: { control: false },
    onAction: { table: { disable: true } },
    className: { table: { disable: true } },
  },
  render: function Example(args) {
    const [, updateArgs] = useArgs<SelectionBarStoryArgs>()
    return <BulkEdit {...args} onCount={count => updateArgs({ count })} />
  },
} satisfies Meta<SelectionBarStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const SingleSelected: Story = { args: { count: 1 } }
export const Interactive: Story = {
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const bar = c.getByRole('toolbar', { name: 'Bulk actions' })
    await expect(bar).toHaveTextContent('3 selected')
    await userEvent.click(within(bar).getByRole('button', { name: 'Priority' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Urgent' }))
    await expect(args.onAction).toHaveBeenCalledWith('priority', 'urgent')
    await expect(c.getAllByRole('group', { name: /Urgent$/ })).toHaveLength(3)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(c.queryByRole('toolbar')).toBeNull())
    await expect(args.onClear).toHaveBeenCalledTimes(1)
    await userEvent.click(c.getByRole('checkbox', { name: 'Select MKT-2' }))
    await userEvent.click(await c.findByRole('button', { name: 'Delete' }))
    await expect(c.queryByText('Record the walkthrough')).toBeNull()
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(c.getByRole('checkbox', { name: 'Select MKT-2' })).toBeChecked())
    await expect(c.getByRole('toolbar')).toHaveTextContent('1 selected')
  },
}

export const ActionsMenu: Story = {
  args: { count: 2 },
  render: function ActionsMenu(args) {
    const [anchor, setAnchor] = useState<HTMLElement | null>(null)
    return (
      <>
        <SelectionBar {...args} onActions={button => setAnchor(open => open ? null : button)} actionsOpen={!!anchor} />
        {anchor && <Menu anchor={anchor} side="top" align="center" width={188} onClose={() => setAnchor(null)} items={[
          { id: 'status', label: 'Status', icon: 'issue', shortcut: 'S', onSelect: () => args.onAction('status') },
          { id: 'priority', label: 'Priority', icon: 'priorityHigh', shortcut: 'P', onSelect: () => args.onAction('priority') },
          { separator: true },
          { id: 'delete', label: 'Delete', icon: 'trash', shortcut: '⌘ ⌫', onSelect: () => args.onAction('delete') },
        ]} />}
      </>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const actions = c.getByRole('button', { name: 'Actions' })
    await userEvent.click(actions)
    await expect(actions).toHaveAttribute('aria-expanded', 'true')
    await userEvent.click(await screen.findByRole('menuitem', { name: /Priority/ }))
    await expect(args.onAction).toHaveBeenCalledWith('priority')
    await waitFor(() => expect(actions).toHaveAttribute('aria-expanded', 'false'))
  },
}

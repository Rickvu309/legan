import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { SelectionBar } from './SelectionBar.jsx'
import { Checkbox } from '../../components/forms/Checkbox/Checkbox.jsx'

const ACTIONS = on => [
  { id: 'status', label: 'Status', icon: 'statusTodo', shortcut: 'S', onClick: () => on('status') },
  { id: 'priority', label: 'Priority', icon: 'priorityHigh', shortcut: 'P', onClick: () => on('priority') },
  { id: 'assignee', label: 'Assignee', icon: 'user', shortcut: 'A', onClick: () => on('assignee') },
  { id: 'label', label: 'Label', icon: 'tag', shortcut: 'L', onClick: () => on('label') },
  { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onClick: () => on('delete') },
]

export default {
  title: 'Organisms/Overlays/Selection bar',
  id: 'overlays-selectionbar',
  component: SelectionBar,
  parameters: { docs: { description: { component: 'Linear\'s bulk-action bar. While one or more rows are Selected it floats at the bottom center with the count, a clear button (Escape also clears) and the actions. inline renders it in place for previews.' } } },
  args: { count: 3, inline: true, onClear: fn(), onAction: fn() },
  argTypes: {
    count: { control: { type: 'number', min: 0 }, description: 'How many rows are selected; 0 hides the bar' },
    actions: { control: false, description: '[{ id, label, icon, shortcut, danger, disabled, onClick }]' },
    inline: { control: 'boolean', description: 'Render in place instead of fixed to the bottom of the viewport' },
    noun: { control: 'text', description: 'Word after the count' },
    onClear: { table: { disable: true } },
    onAction: { table: { disable: true } },
    className: { table: { disable: true } },
  },
  render: ({ onAction, ...args }) => <SelectionBar {...args} actions={ACTIONS(onAction)} />,
}

export const Playground = {}

export const SingleSelected = { args: { count: 1 } }

const ISSUES = [
  { id: 'MKT-1', title: 'Draft the launch announcement' },
  { id: 'MKT-2', title: 'Record the Work view walkthrough' },
  { id: 'MKT-3', title: 'Update pricing page copy' },
  { id: 'MKT-4', title: 'Plan the customer webinar' },
]

export const Interactive = {
  args: { inline: true },
  render: function Render({ onAction, onClear, inline }) {
    const [picked, setPicked] = useState(new Set(['MKT-1', 'MKT-2', 'MKT-3']))
    const flip = id => setPicked(s => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n })
    return (
      <div style={{ width: 'min(420px, 100%)', display: 'flex', flexDirection: 'column', gap: 16 }}>
        <ul style={{ listStyle: 'none', margin: 0, padding: 0 }}>
          {ISSUES.map(i => (
            <li key={i.id} style={{ display: 'flex', alignItems: 'center', gap: 10, height: 36, padding: '0 8px', borderRadius: 8, fontSize: 13, color: 'var(--heading)', background: picked.has(i.id) ? 'var(--selected)' : undefined }}>
              <Checkbox checked={picked.has(i.id)} onChange={() => flip(i.id)} label={i.title} />
              <span style={{ color: 'var(--caption)' }}>{i.id}</span>{i.title}
            </li>
          ))}
        </ul>
        <div style={{ minHeight: 40 }}>
          <SelectionBar inline={inline} count={picked.size} actions={ACTIONS(onAction)} onClear={() => { setPicked(new Set()); onClear() }} />
        </div>
      </div>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const bar = c.getByRole('toolbar', { name: 'Bulk actions' })
    await expect(bar).toHaveTextContent('3 selected')
    await userEvent.click(within(bar).getByRole('button', { name: 'Priority' }))
    await expect(args.onAction).toHaveBeenCalledWith('priority')
    await userEvent.click(within(bar).getByRole('button', { name: 'Clear selection' }))
    await expect(args.onClear).toHaveBeenCalledTimes(1)
    await expect(c.queryByRole('toolbar', { name: 'Bulk actions' })).toBeNull()
  },
}

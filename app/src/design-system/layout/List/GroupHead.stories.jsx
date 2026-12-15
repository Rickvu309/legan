import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { GroupHead } from './GroupHead.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon } from '../../components/data-display/Priority/Priority.jsx'
import { LabelChip } from '../../components/data-display/Chip/Chip.jsx'

export default {
  title: 'Layout/List',
  component: GroupHead,
  args: { label: 'In Review', count: 3, addLabel: 'Add issue…', onAdd: fn() },
  argTypes: {
    label: { description: 'Group name.' }, count: { description: 'Items in the group.' },
    glyph: { control: false, description: 'Icon or avatar before the label.' },
    open: { description: 'Expanded state; the caret rotates.' }, onToggle: { description: 'Called on click, Enter or Space.' },
    onAdd: { description: 'Shows the round add button and is called when it is clicked.' }, addLabel: { description: 'Tooltip of the add button.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A 36px group head with a round add button 8px from its edge, then 44px rows. Sub-issues nest with a connector (row-child). Click the head to collapse.' } } },
  decorators: [Story => <div style={{ padding: '16px 0', width: 900 }}><Story /></div>],
}

const ROWS = [['MKT-1', 'in-review', 'Draft the Q1 launch email', 0], ['MKT-92', 'in-progress', 'Confirm the 248 recipients', 1], ['MKT-93', 'todo', 'Get final approval', 1]]
function Rows() {
  return ROWS.map(([id, st, title, depth], i) => (
    <div key={id} className={'row' + (depth ? ' row-child' + (i === ROWS.length - 1 ? ' last' : '') : '')} style={{ gap: 0, paddingRight: 20, ...(depth ? { paddingLeft: 60, '--tree': '44px' } : {}) }}>
      <button className="list-cell list-priority halo sq" aria-label="Priority"><PriorityIcon priority="none" /></button>
      <span className="id" style={{ width: 52, marginRight: 10 }}>{id}</span>
      <button className="list-cell list-status halo" aria-label="Status"><StatusIcon status={st} /></button>
      <span className="title">{title}</span>
      <LabelChip id="email" />
    </div>
  ))
}

export const Playground = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
export const Head = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
export const GroupWithRows = {
  render: function Render(args) {
    const [open, setOpen] = useState(true)
    return <><GroupHead {...args} glyph={<StatusIcon status="in-review" />} open={open} onToggle={() => setOpen(o => !o)} /><Collapse open={open}><Rows /></Collapse></>
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Add issue to In Review/ }))
    await expect(args.onAdd).toHaveBeenCalled()
    await userEvent.click(c.getByRole('button', { name: /In Review/, expanded: true }))
    await waitFor(() => expect(c.getByRole('button', { expanded: false })).toBeInTheDocument())
  },
}

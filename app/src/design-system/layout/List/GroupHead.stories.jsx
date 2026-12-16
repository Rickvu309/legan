import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { GroupHead } from './GroupHead.jsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.jsx'
import { StatusIcon } from '../../components/data-display/Status/Status.jsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.jsx'
import { IssueRow } from '../IssueRow/IssueRow.jsx'

export default {
  title: 'Molecules/Layout/Group head',
  id: 'layout-list',
  component: GroupHead,
  args: { label: 'In Review', count: 3, addLabel: 'Add issue…', onAdd: fn() },
  argTypes: {
    label: { description: 'Group name.' }, count: { description: 'Items in the group.' },
    glyph: { control: false, description: 'Icon or avatar before the label.' },
    tint: { control: 'text', description: 'A status color. It washes the left of the head and colors the caret, count and add button.' },
    open: { description: 'Expanded state; the caret rotates.' }, onToggle: { description: 'Called on click, Enter or Space.' },
    onAdd: { description: 'Shows the round add button and is called when it is clicked.' }, addLabel: { description: 'Tooltip of the add button.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A 36px group head with a round add button 8px from its edge, then 44px rows. Sub-issues nest with a connector (row-child). Click the head to collapse.' } } },
  decorators: [Story => <div style={{ padding: '16px 0', maxWidth: 900 }}><Story /></div>],
}

const ROWS = [['MKT-1', 'in-review', 'Draft the Q1 launch email', 0], ['MKT-92', 'in-progress', 'Confirm the 248 recipients', 1], ['MKT-93', 'todo', 'Get final approval', 1]]
function Rows() {
  return ROWS.map(([id, st, title, depth], i) => (
    <IssueRow key={id} id={id} title={title} status={st} priority="none" depth={depth} last={i === ROWS.length - 1}
      labels={[{ name: 'Email', color: 'var(--email)' }]} />
  ))
}

export const Playground = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
export const Head = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
// Linear's status groups: a trace of the status hue on the left, and a caret, count and add button in that hue
export const Tinted = {
  render: args => ['in-review', 'in-progress', 'todo', 'done'].map(status => (
    <GroupHead key={status} {...args} label={{ 'in-review': 'In Review', 'in-progress': 'In Progress', todo: 'Todo', done: 'Done' }[status]}
      glyph={<StatusIcon status={status} />} tint={{ 'in-review': 'var(--review)', 'in-progress': 'var(--pending)', todo: 'var(--status-todo)', done: 'var(--accent)' }[status]} onToggle={fn()} />
  )),
}
// An avatar keeps the same 9px gap to the name as a status icon
export const PersonGroup = { args: { label: 'Lan Nguyen', count: 2, glyph: <Avatar id="ln" size={16} />, open: true, onToggle: fn() } }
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

import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import { GroupHead } from './GroupHead.tsx'
import { Collapse } from '../../components/disclosure/Collapse/Collapse.tsx'
import { StatusIcon } from '../../components/data-display/Status/Status.tsx'
import { Tag } from '../../components/data-display/Tag/Tag.tsx'
import { Icon } from '../../icons/Icon.tsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.tsx'
import { IssueRow } from '../IssueRow/IssueRow.tsx'

const meta = {
  title: 'Molecules/Layout/Group head',
  id: 'layout-list',
  component: GroupHead,
  args: { label: 'In Review', count: 3, addLabel: 'Add issue…', onAdd: fn() },
  argTypes: {
    label: { description: 'Group name.' }, count: { description: 'Items in the group.' },
    meta: { control: 'text', description: 'A quiet fact after the name, such as the dates of a phase. It is the first to be cut.' },
    badge: { control: false, description: 'A Tag after the name, such as Current.' },
    glyph: { control: false, description: 'Icon or avatar before the label.' },
    tint: { control: 'text', description: 'A status color. It washes the left of the head and colors the caret, count and add button.' },
    open: { description: 'Expanded state; the caret rotates.' }, onToggle: { description: 'Called on click, Enter or Space.' },
    onAdd: { description: 'Shows the round add button and is called when it is clicked.' }, addLabel: { description: 'Tooltip of the add button.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A 36px group head with a round add button 8px from its edge, then 44px rows. Sub-issues nest with a connector (row-child). Click the head to collapse.' } } },
  decorators: [Story => <div style={{ padding: '16px 0', maxWidth: 900 }}><Story /></div>],
} satisfies Meta<typeof GroupHead>

export default meta

type Story = StoryObj<typeof meta>

const ROWS: [string, string, string, number][] = [['ADV-1', 'in-review', 'Draft the client tax alert', 0], ['ADV-92', 'in-progress', 'Confirm the 248 recipients', 1], ['ADV-93', 'todo', 'Get final approval', 1]]
function Rows() {
  return ROWS.map(([id, st, title, depth], i) => (
    <IssueRow key={id} id={id} title={title} status={st} priority="none" depth={depth} last={i === ROWS.length - 1}
      labels={[{ name: 'Email', color: 'var(--email)' }]} />
  ))
}

export const Playground: Story = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
export const Head: Story = { args: { glyph: <StatusIcon status="in-review" />, open: true, onToggle: fn() } }
export const Tinted: Story = {
  render: args => <>{(['in-review', 'in-progress', 'todo', 'done'] as const).map(status => (
    <GroupHead key={status} {...args} label={{ 'in-review': 'In Review', 'in-progress': 'In Progress', todo: 'Todo', done: 'Done' }[status]}
      glyph={<StatusIcon status={status} />} tint={{ 'in-review': 'var(--review)', 'in-progress': 'var(--pending)', todo: 'var(--status-todo)', done: 'var(--accent)' }[status]} onToggle={fn()} />
  ))}</>,
}
export const PersonGroup: Story = { args: { label: 'Lan Nguyễn', count: 2, glyph: <Avatar id="ln" size={16} />, open: true, onToggle: fn() } }
export const DatesAndBadge: Story = {
  args: { label: 'Phase 2', meta: 'Nov 15 to Dec 12', badge: <Tag>Current</Tag>, count: 5, glyph: <Icon name="calendar" />, open: true, onToggle: fn(), addLabel: 'Add work order…' },
  render: args => <><GroupHead {...args} /><div style={{ width: 280 }}><GroupHead {...args} label="Phase 3 with the reminder emails" /></div></>,
  play: async ({ canvasElement }) => {
    const heads = within(canvasElement).getAllByRole('button', { expanded: true })
    await expect(heads[0]).toHaveAccessibleName(/Phase 2.*Nov 15 to Dec 12.*Current/)
    await expect(heads[1]!.scrollWidth).toBeLessThanOrEqual(heads[1]!.clientWidth)
  },
}
export const GroupWithRows: Story = {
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

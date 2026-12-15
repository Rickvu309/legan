import { useState } from 'react'
import { expect, fn, userEvent, within } from 'storybook/test'
import { PropertyList, PropertySection, PropertyRow } from './PropertyList.jsx'
import { StatusIcon, statusLabel } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon, priorityLabel } from '../../components/data-display/Priority/Priority.jsx'
import { Avatar } from '../../components/data-display/Avatar/Avatar.jsx'
import { LabelChip } from '../../components/data-display/Chip/Chip.jsx'
import { IconButton } from '../../components/actions/IconButton/IconButton.jsx'

export default {
  title: 'Organisms/Layout/Property list',
  id: 'layout-propertylist',
  component: PropertyRow,
  subcomponents: { PropertyList, PropertySection },
  args: { icon: 'calendar', label: 'Due date', placeholder: 'Set due date', children: '', chevron: false, onClick: fn() },
  argTypes: {
    icon: { control: 'text', description: 'Leading icon: an icon name, or a node such as a StatusIcon or Avatar.' },
    label: { description: 'Property name, read by screen readers before the value.' },
    children: { control: 'text', description: 'The value. When empty, the placeholder shows in Muted.' },
    placeholder: { description: 'Muted text for an empty value ("Set priority", "Add label").' },
    trailing: { control: 'text', description: 'Node at the end of the row (a shortcut, a count).' },
    chevron: { description: 'Shows a caret on hover, for rows that open a menu.' },
    onClick: { description: 'Makes the row a button with the Row hover overlay.' },
    disabled: { description: 'Disables an interactive row.' },
    className: { table: { disable: true } },
  },
  parameters: { docs: { description: { component: 'Group related properties under a muted heading. The inspector puts 4px between 28px rows. Pass onClick to open a picker and placeholder to explain how to set an empty value.' } } },
  decorators: [Story => <div style={{ width: 260, padding: 16, background: 'var(--panel)' }}><Story /></div>],
}

export const Playground = {
  render: args => (
    <PropertyList>
      <PropertySection title="Properties">
        <PropertyRow icon={<StatusIcon status="todo" />} label="Status" onClick={args.onClick}>Todo</PropertyRow>
        <PropertyRow icon={<PriorityIcon priority="none" />} label="Priority" placeholder="Set priority" onClick={args.onClick} />
        <PropertyRow icon={<Avatar id="mv" size={16} />} label="Assignee" onClick={args.onClick}>Minh Quân Vũ</PropertyRow>
        <PropertyRow {...args} />
      </PropertySection>
      <PropertySection title="Labels" action={<IconButton icon="plusSmall" label="Add label" size="sm" onClick={args.onClick} />}>
        <PropertyRow icon="tag" label="Labels" placeholder="Add label" onClick={args.onClick} />
      </PropertySection>
      <PropertySection title="Project">
        <PropertyRow icon="project" label="Project" onClick={args.onClick} chevron>Q1 launch</PropertyRow>
      </PropertySection>
    </PropertyList>
  ),
}

export const Static = {
  render: () => (
    <PropertyList>
      <PropertySection title="Details">
        <PropertyRow icon="clock" label="Created" trailing="9:00 AM">Jan 3</PropertyRow>
        <PropertyRow icon="user" label="Creator">Minh Quân Vũ</PropertyRow>
      </PropertySection>
    </PropertyList>
  ),
}

const cycle = (list, v) => list[(list.indexOf(v) + 1) % list.length]
export const Interactive = {
  render: function Render(args) {
    const [status, setStatus] = useState('todo')
    const [priority, setPriority] = useState(null)
    const [labels, setLabels] = useState([])
    return (
      <PropertyList>
        <PropertySection title="Properties">
          <PropertyRow icon={<StatusIcon status={status} />} label="Status" chevron
            onClick={() => { setStatus(s => cycle(['todo', 'in-progress', 'in-review', 'done'], s)); args.onClick('status') }}>{statusLabel(status)}</PropertyRow>
          <PropertyRow icon={<PriorityIcon priority={priority ?? 'none'} />} label="Priority" placeholder="Set priority" chevron
            onClick={() => { setPriority(p => cycle(['high', 'medium', 'low'], p)); args.onClick('priority') }}>{priority && priorityLabel(priority)}</PropertyRow>
        </PropertySection>
        <PropertySection title="Labels">
          {labels.length > 0 && <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, padding: '4px 8px' }}>{labels.map(id => <LabelChip key={id} id={id} />)}</div>}
          <PropertyRow icon="tag" label="Labels" placeholder="Add label"
            onClick={() => { setLabels(l => l.includes('email') ? l : [...l, 'email']); args.onClick('label') }} />
        </PropertySection>
      </PropertyList>
    )
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /Status: Todo/ }))
    await expect(c.getByRole('button', { name: /Status: In Progress/ })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: /Priority: Set priority/ }))
    await expect(c.getByRole('button', { name: /Priority: High/ })).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: /Labels: Add label/ }))
    await expect(c.getByText('Email')).toBeInTheDocument()
    await expect(args.onClick).toHaveBeenCalledTimes(3)
  },
}

import { useState } from 'react'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { useArgs } from 'storybook/preview-api'
import { PropertyList, PropertySection, PropertyRow } from './PropertyList.jsx'
import {
  Avatar, DatePopover, IconButton, Inline, LabelChip, Menu, PRIORITIES, PriorityIcon,
  STATUSES, StatusIcon, formatDate, priorityLabel, statusLabel, useDesignSystem, usePopover,
} from '../../index.js'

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
    href: { control: 'text', description: 'Makes the row a link to another page, with the same hover overlay.' },
    disabled: { control: 'boolean' },
    className: { table: { disable: true } },
  },
  decorators: [Story => <div style={{ width: 'min(276px, 100%)', padding: 12 }}><Story /></div>],
}

function Choice({ label, options, value, onChange, children, ...props }) {
  const menu = usePopover()
  return <>
    <PropertyRow {...props} ref={menu.ref} label={label} aria-expanded={menu.open} aria-haspopup="menu" chevron
      onClick={menu.toggle}>{children}</PropertyRow>
    {menu.open && <Menu label={label} anchor={menu.anchor} onClose={menu.close}
      items={options.map(item => ({
        ...item, checked: item.id === value, radio: true, onSelect: () => onChange(item.id),
      }))} />}
  </>
}

function Inspector({ row, setDate }) {
  const { people, labels } = useDesignSystem()
  const [status, setStatus] = useState('todo')
  const [priority, setPriority] = useState('none')
  const [assignee, assign] = useState('mv')
  const [project, move] = useState('Q1 launch')
  const [selected, setSelected] = useState([])
  const [anchor, setAnchor] = useState(null)
  const date = usePopover()
  const person = people.find(p => p.id === assignee)
  const toggle = id => setSelected(ids => ids.includes(id) ? ids.filter(x => x !== id) : [...ids, id])
  const editLabels = event => setAnchor(anchor === event.currentTarget ? null : event.currentTarget)
  return (
    <PropertyList>
      <PropertySection title="Properties">
        <Choice icon={<StatusIcon status={status} />} label="Status" value={status} options={STATUSES}
          onChange={setStatus}>{statusLabel(status)}</Choice>
        <Choice icon={<PriorityIcon priority={priority} />} label="Priority" value={priority} options={PRIORITIES}
          placeholder="Set priority" onChange={setPriority}>{priority !== 'none' && priorityLabel(priority)}</Choice>
        <Choice label="Assignee" icon={person ? <span aria-hidden="true"><Avatar id={assignee} size={16} /></span> : 'user'}
          value={assignee} placeholder="Unassigned" onChange={assign} options={[
            { id: null, label: 'Unassigned', icon: 'user' },
            ...people.map(p => ({ id: p.id, label: p.name, iconNode: <Avatar id={p.id} size={16} /> })),
          ]}>{person?.name}</Choice>
        <PropertyRow {...row} ref={date.ref} aria-expanded={date.open} aria-haspopup="dialog"
          onClick={event => { date.toggle(); row.onClick(event) }} />
        {date.open && <DatePopover anchor={date.anchor} onClose={date.close} confirm={false}
          value={row.children || null} onChange={setDate} />}
      </PropertySection>
      <PropertySection title="Labels" action={<IconButton icon="plusSmall" label="Edit labels" size="sm"
        aria-haspopup="menu" aria-expanded={!!anchor} onClick={editLabels} />}>
        {selected.length > 0 && (
          <Inline wrap gap={1.5} padding={2}>{selected.map(id => <LabelChip key={id} id={id} />)}</Inline>
        )}
        <PropertyRow icon="tag" label="Labels" placeholder={selected.length ? 'Edit labels' : 'Add label'}
          aria-haspopup="menu" aria-expanded={!!anchor} onClick={editLabels} />
        {anchor && <Menu label="Labels" anchor={anchor} onClose={() => setAnchor(null)}
          items={labels.map(l => ({ id: l.id, label: l.name, checked: selected.includes(l.id),
            keepOpen: true, onSelect: () => toggle(l.id) }))} />}
      </PropertySection>
      <PropertySection title="Project">
        <Choice icon="project" label="Project" value={project} onChange={move}
          options={['Q1 launch', 'Q1 webinar'].map(label => ({ id: label, label }))}>{project}</Choice>
      </PropertySection>
    </PropertyList>
  )
}

function RenderInspector(args) {
  const [, update] = useArgs()
  return <Inspector row={args} setDate={day => update({ children: day ? formatDate(day) : '' })} />
}

export const Playground = { render: RenderInspector }

export const Static = {
  render: () => (
    <PropertyList>
      <PropertySection title="Details">
        <PropertyRow icon="clock" label="Created" trailing="9:00 AM">Jan 3</PropertyRow>
        <PropertyRow icon="user" label="Creator">Tuấn Đỗ</PropertyRow>
      </PropertySection>
    </PropertyList>
  ),
}

export const Interactive = {
  render: RenderInspector,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    async function choose(name, option) {
      await userEvent.click(c.getByRole('button', { name }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: option }))
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
    await choose(/Status: Todo/, 'In Progress')
    await expect(c.getByRole('button', { name: /Status: In Progress/ })).toBeVisible()
    await choose(/Priority: Set priority/, 'High')
    await expect(c.getByRole('button', { name: /Priority: High/ })).toBeVisible()
    await choose(/Assignee: Tuấn/, 'Unassigned')
    await expect(c.getByRole('button', { name: /Assignee: Unassigned/ })).toBeVisible()
    await choose(/Project: Q1 launch/, 'Q1 webinar')
    await expect(c.getByRole('button', { name: /Project: Q1 webinar/ })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /Labels: Add label/ }))
    const email = await screen.findByRole('menuitemcheckbox', { name: 'Email' })
    await userEvent.click(email)
    await expect(c.getByText('Email')).toBeVisible()
    await userEvent.click(email)
    await expect(c.queryByText('Email')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: /Due date: Set due date/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Tomorrow/ }))
    await waitFor(() => expect(c.queryByText('Set due date')).toBeNull())
  },
}

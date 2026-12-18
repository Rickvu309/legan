import { useState } from 'react'
import { expect, fn, userEvent, within, screen } from 'storybook/test'
import { copyWithToast } from '../OverlayHost/OverlayHost.jsx'
import { Inline, Stack } from '../../components/primitives/Stack/Stack.jsx'
import { Text } from '../../components/primitives/Text/Text.jsx'
import { Menu } from './Menu.jsx'
import { usePopover } from '../Popover/Popover.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { StatusIcon, STATUSES } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon, PRIORITIES } from '../../components/data-display/Priority/Priority.jsx'

function StatusPicker({ onSelect, ...args }) {
  const p = usePopover()
  const [status, setStatus] = useState('todo')
  const [priority, setPriority] = useState('high')
  const items = [
    ...STATUSES.map((s, i) => ({
      ...s, shortcut: String(i + 1), radio: true, checked: s.id === status,
      onSelect: () => { setStatus(s.id); onSelect(s.id) },
    })),
    { separator: true },
    { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: PRIORITIES.map(item => ({
      ...item, radio: true, checked: item.id === priority,
      onSelect: () => { setPriority(item.id); onSelect(item.id) },
    })) },
  ]
  return (
    <Stack gap={3}>
      <Inline gap={2} role="status" wrap>
        <PriorityIcon priority={priority} />
        <Text variant="id" tone="muted">MKT-17</Text>
        <StatusIcon status={status} />
        <Text>{STATUSES.find(item => item.id === status).label}</Text>
        <Text size="xs" tone="muted">{PRIORITIES.find(item => item.id === priority).label}</Text>
      </Inline>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Change status</Button>
      {p.open && <Menu {...args} anchor={p.anchor} onClose={p.close} items={items} />}
    </Stack>
  )
}

export default {
  title: 'Molecules/Overlays/Menu',
  id: 'overlays-menu',
  component: Menu,
  args: { search: true, placeholder: 'Change status…', width: 240, onSelect: fn() },
  argTypes: {
    search: { control: 'boolean', description: 'Filter items as you type.' },
    autoHighlight: { control: 'boolean', if: { arg: 'search' }, description: 'Highlight the first result before you type.', table: { type: { summary: 'boolean' } } },
    placeholder: { control: 'text', if: { arg: 'search' } },
    width: { control: { type: 'range', min: 184, max: 400, step: 4 }, description: 'Width in pixels. Pass null to fit the widest row, as Linear’s destination menu does.' },
    onSelect: { table: { disable: true } },
    inline: { control: false, table: { type: { summary: 'boolean' } }, description: 'Render in place without moving focus.' },
    create: { control: false, table: { type: { summary: '{ label, onCreate, keepOpen?, header? }' } } },
    searchShortcut: { control: 'text', if: { arg: 'search' }, description: 'Key hint beside the search field.' },
    checkboxes: { control: false, table: { type: { summary: 'boolean' } }, description: 'Show a leading box on checkable rows, for menus that pick several values.' },
    items: { control: false, table: { type: { summary: 'MenuItem[]' } }, description: 'Actions, dividers, headings and submenus. A checkable item with `switch` shows a switch instead of a check.' },
    anchor: { control: false, table: { type: { summary: 'Element' } } },
    onClose: { control: false },
  },
  render: args => <StatusPicker {...args} />,
  parameters: { docs: { description: { component: 'Choose a status or open the priority submenu.' } } },
}

export const Playground = {}
export const WithSearch = { name: 'With search' }
export const Plain = { args: { search: false } }
export const FilterAndChoose = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Change status' }))
    await userEvent.type(await screen.findByPlaceholderText('Change status…'), 'done')
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Done')
  },
}

export const NumberKeys = {
  name: 'Number keys',
  args: { searchShortcut: 'S' },
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Change status' })
    await userEvent.click(trigger)
    const field = await screen.findByPlaceholderText('Change status…')
    await expect(field).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitemradio', { name: /^Todo/ }).id)
    await userEvent.type(field, 'in 6')
    await expect(field).toHaveValue('in 6')
    await expect(args.onSelect).not.toHaveBeenCalled()
    await userEvent.clear(field)
    await userEvent.keyboard('6')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Done')
    await expect(screen.queryByRole('menu')).toBeNull()
  },
}

export const NestedKeyboard = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    const [team, setTeam] = useState('Design')
    return <Stack align="center">
      <Text role="status">MKT-17 {team}</Text>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Actions</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[
        { header: 'Actions' },
        { label: 'Archive', disabled: true },
        { label: 'Move to', submenu: [
          { label: 'Engineering', disabled: true },
          { label: 'Marketing', onSelect: () => { setTeam('Marketing'); onSelect('Marketing') } },
        ] },
        { label: 'Copy', onSelect: () => { copyWithToast('MKT-17', 'Issue ID copied'); onSelect('Copy') } },
      ]} />}
    </Stack>
  },
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' })
    await userEvent.click(trigger)
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.keyboard('{ArrowUp}')
    await expect(menu).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: 'Copy' }).id)
    await userEvent.keyboard('{ArrowDown}{ArrowRight}')
    await expect(await screen.findByRole('menu', { name: 'Move to' })).toHaveFocus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect(menu).toHaveFocus()
    await userEvent.keyboard('{Enter}{Escape}')
    await expect(menu).toHaveFocus()
    await userEvent.keyboard('{ArrowRight}{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('Marketing')
    await expect(args.onSelect).toHaveBeenCalledTimes(1)
    await expect(screen.queryByRole('menu')).toBeNull()
    await expect(trigger).toHaveFocus()
  },
}

export const PickerFlyout = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    const [status, setStatus] = useState('todo')
    const picker = STATUSES.map((s, i) => ({
      id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, shortcut: String(i + 1), radio: true, checked: s.id === status,
      onSelect: () => { setStatus(s.id); onSelect(s.id) },
    }))
    return <Stack align="center">
      <Text role="status">MKT-17 {STATUSES.find(s => s.id === status).label}</Text>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Issue actions</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={188} items={[
        { id: 'status', label: 'Status', icon: 'issue', shortcut: 'S', submenu: picker, submenuWidth: 230,
          submenuProps: { search: true, placeholder: 'Change status…', searchShortcut: 'S' } },
        { id: 'copy', label: 'Copy ID', icon: 'copy', onSelect: () => onSelect('copy') },
      ]} />}
    </Stack>
  },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Issue actions' }))
    await screen.findByRole('menu', { name: 'Issue actions' })
    await userEvent.keyboard('s')
    const field = await screen.findByRole('textbox', { name: 'Change status…' })
    await expect(field).toHaveFocus()
    const row = screen.getByRole('menuitem', { name: /^Status/ }).getBoundingClientRect().top
    const first = screen.getAllByRole('menuitemradio')[0].getBoundingClientRect().top
    await expect(Math.abs(row - first)).toBeLessThan(1)
    await userEvent.keyboard('don{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
    await expect(screen.queryByRole('menu')).toBeNull()
  },
}

function LabelPicker({ onSelect }) {
  const p = usePopover()
  const [labels, setLabels] = useState(['Email'])
  const [active, setActive] = useState([])
  function toggle(label) {
    setActive(values => values.includes(label) ? values.filter(item => item !== label) : [...values, label])
    onSelect(label)
  }
  return (
    <Stack align="center">
      <Button ref={p.ref} onClick={p.toggle} aria-haspopup="menu" aria-expanded={p.open}>Apply labels</Button>
      <Text role="status" tone="muted" size="xs">{active.join(', ') || 'No labels'}</Text>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} placeholder="Find labels" width={250} checkboxes
        items={labels.map(label => ({
          label, checked: active.includes(label), keepOpen: true, onSelect: () => toggle(label),
        }))}
        create={{ label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: name => {
          setLabels(values => [...values, name])
          toggle(name)
        } }} />}
    </Stack>
  )
}

export const CreateOption = {
  name: 'Create option',
  render: args => <LabelPicker {...args} />,
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Apply labels' })
    await userEvent.click(trigger)
    const field = await screen.findByRole('textbox', { name: 'Find labels' })
    await userEvent.type(field, 'email')
    await expect(screen.queryByText(/Create label/)).toBeNull()
    await userEvent.clear(field)
    await userEvent.click(screen.getByRole('menuitem', { name: 'Create label' }))
    await expect(field).toHaveAccessibleName('Label name')
    await userEvent.type(field, 'Launch{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('Launch')
    await expect(screen.getByRole('menuitemcheckbox', { name: 'Launch' })).toBeChecked()
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('Launch')
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(trigger).toHaveFocus()
  },
}

const COMPUTERS = [{ id: 'studio', name: 'Studio Mac' }, { id: 'thinkpad', name: 'ThinkPad', offline: true }]

function ComputerPicker({ onSelect }) {
  const p = usePopover()
  const [chosen, setChosen] = useState('studio')
  return (
    <Stack align="center">
      <Button ref={p.ref} icon="server" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>{COMPUTERS.find(c => c.id === chosen).name}</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={null} label="Computers" items={[
        { header: 'Computers' },
        ...COMPUTERS.map(c => ({
          id: c.id, label: c.name, icon: 'server', radio: true, checked: c.id === chosen, trail: c.offline ? 'Offline' : undefined,
          onSelect: () => { setChosen(c.id); onSelect(c.id) },
        })),
        { id: 'add', label: 'Add computer…', icon: 'computerAdd', onSelect: () => onSelect('add') },
      ]} />}
    </Stack>
  )
}

export const SingleChoice = {
  name: 'Single choice',
  render: args => <ComputerPicker {...args} />,
  parameters: { docs: { description: { story: 'Rows with `radio` are one choice: picking a row moves the check to it. Keep `switch` for a row that turns its own setting on or off, never for picking one of several.' } } },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Studio Mac' }))
    const menu = within(await screen.findByRole('menu', { name: 'Computers' }))
    await expect(menu.getByRole('menuitemradio', { name: 'Studio Mac' })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByRole('menuitemradio', { name: /^ThinkPad/ })).toHaveTextContent('Offline')
    await userEvent.keyboard('{ArrowDown}{ArrowDown}{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('thinkpad')
    await expect(within(canvasElement).getByRole('button', { name: 'ThinkPad' })).toBeVisible()
  },
}

function ModMenu({ onSelect }) {
  const p = usePopover()
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Share</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[
        { id: 'link', label: 'Copy link', icon: 'link', shortcut: 'Mod K', onSelect: () => onSelect('link') },
        { id: 'id', label: 'Copy ID', icon: 'copy', shortcut: 'Mod ⇧ K', onSelect: () => onSelect('id') },
      ]} />}
    </Stack>
  )
}

export const ModShortcut = {
  name: 'Mod shortcut',
  render: args => <ModMenu onSelect={args.onSelect} />,
  play: async ({ canvasElement, args }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Share' })
    await userEvent.click(trigger)
    await screen.findByRole('menu')
    await userEvent.keyboard('{Control>}k{/Control}')
    await expect(args.onSelect).toHaveBeenLastCalledWith('link')
    await userEvent.click(trigger)
    await screen.findByRole('menu')
    await userEvent.keyboard('{Meta>}k{/Meta}')
    await expect(args.onSelect).toHaveBeenCalledTimes(2)
    await expect(args.onSelect).toHaveBeenLastCalledWith('link')
  },
}

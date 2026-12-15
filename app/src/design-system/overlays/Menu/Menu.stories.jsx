import { expect, fn, userEvent, within, screen } from 'storybook/test'
import { Menu } from './Menu.jsx'
import { usePopover } from '../Popover/Popover.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { StatusIcon, STATUSES } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon, PRIORITIES } from '../../components/data-display/Priority/Priority.jsx'

const ITEMS = onSelect => [
  { header: 'Status' },
  ...STATUSES.map(s => ({ id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, checked: s.id === 'todo', onSelect: () => onSelect(s.id) })),
  { separator: true },
  { id: 'priority', label: 'Priority', icon: 'priorityHigh', submenu: PRIORITIES.map(p => ({ id: p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, onSelect: () => onSelect(p.id) })) },
  { id: 'copy', label: 'Copy link', icon: 'link', shortcut: '⌘ L', onSelect: () => onSelect('copy') },
  { id: 'delete', label: 'Delete', icon: 'trash', danger: true, onSelect: () => onSelect('delete') },
]

function Demo({ search, onSelect }) {
  const p = usePopover()
  return (
    <>
      <Button ref={p.ref} aria-expanded={p.open} onClick={p.toggle}>Change status</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={ITEMS(onSelect)} search={search} placeholder="Change status…" width={220} />}
    </>
  )
}

export default {
  title: 'Molecules/Overlays/Menu',
  id: 'overlays-menu',
  component: Menu,
  args: { search: true, onSelect: fn() },
  argTypes: {
    create: { control: false, description: 'Optional inline creation. Pass label, placeholder, onCreate(name) and keepOpen.' },
    search: { description: 'Adds a type-to-filter field; the first match is active.' },
    onSelect: { description: 'Story helper: receives the chosen item id.' },
    items: { control: false, description: '[{ id, label, icon | iconNode, shortcut, checked, danger, disabled, submenu, keepOpen, onSelect } | { separator } | { header }]' },
    anchor: { control: false, description: 'Trigger element (from usePopover).' }, onClose: { control: false },
  },
  render: args => <Demo {...args} />,
  parameters: { layout: 'padded', docs: { description: { component: 'Anchored 4px from its trigger and scaled in from it. 32px rows, type to filter, arrows and Enter, Esc closes, submenus open to the side. Opened from the keyboard it appears at once.' } } },
  decorators: [Story => <div style={{ minHeight: 360 }}><Story /></div>],
}

export const Playground = {}
export const WithSearch = {}
export const Plain = { args: { search: false } }
export const FilterAndChoose = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Change status' }))
    await userEvent.type(await screen.findByPlaceholderText('Change status…'), 'done')
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
  },
}

export const NestedKeyboard = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    return <>
      <Button ref={p.ref} onClick={p.toggle}>Actions</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[
        { header: 'Actions' },
        { label: 'Archive', disabled: true },
        { label: 'Move to', submenu: [
          { label: 'Engineering', disabled: true },
          { label: 'Marketing', onSelect: () => onSelect('Marketing') },
        ] },
        { label: 'Copy', onSelect: () => onSelect('Copy') },
      ]} />}
    </>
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

export const CreateOption = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    return <>
      <Button ref={p.ref} onClick={p.toggle}>Apply labels</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} placeholder="Find labels" width={250}
        items={[{ id: 'email', label: 'Email' }]}
        create={{ label: 'Create label', placeholder: 'Label name', keepOpen: true, onCreate: onSelect }} />}
    </>
  },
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
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(trigger).toHaveFocus()
  },
}

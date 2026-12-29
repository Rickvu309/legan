import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState } from 'react'
import { expect, fireEvent, fn, userEvent, waitFor, within, screen } from 'storybook/test'
import { copyWithToast } from '../OverlayHost/OverlayHost.tsx'
import { Inline, Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Menu, type MenuItem, type MenuProps } from './Menu.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { StatusIcon, STATUSES } from '../../components/data-display/Status/Status.tsx'
import { PriorityIcon, PRIORITIES } from '../../components/data-display/Priority/Priority.tsx'
import { settled, withReducedMotion } from '../../testing/motion.ts'
import { DURATION } from '../../foundations/motion.ts'

interface MenuStoryArgs extends Partial<MenuProps> {
  onSelect: (value: string) => void
}

interface PickerProps {
  onSelect: (value: string) => void
}

function StatusPicker({ onSelect, ...args }: MenuStoryArgs) {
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
        <Text variant="id" tone="muted">ADV-17</Text>
        <StatusIcon status={status} />
        <Text>{STATUSES.find(item => item.id === status)!.label}</Text>
        <Text size="xs" tone="muted">{PRIORITIES.find(item => item.id === priority)!.label}</Text>
      </Inline>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Change status</Button>
      {p.open && <Menu {...args} anchor={p.anchor} onClose={p.close} items={items} />}
    </Stack>
  )
}

const meta = {
  title: 'Molecules/Overlays/Menu',
  id: 'overlays-menu',
  component: Menu,
  args: { search: true, placeholder: 'Change status…', width: 240, onSelect: fn() },
  argTypes: {
    search: { control: 'boolean', description: 'Filter items as you type.' },
    autoHighlight: { control: 'boolean', if: { arg: 'search' }, description: 'Highlight the first result before you type.', table: { type: { summary: 'boolean' } } },
    placeholder: { control: 'text', if: { arg: 'search' } },
    width: { control: { type: 'range', min: 184, max: 400, step: 4 }, description: 'The width the menu opens at, in pixels. It is never narrower than 229px and grows to fit its longest label, up to 400px or the viewport.' },
    room: { control: 'text', description: 'The most room the menu may take, as a CSS length. It defaults to the viewport less 16px; a menu inside a panel passes the panel’s inner width so it never spills past it.' },
    onSelect: { table: { disable: true } },
    inline: { control: false, table: { type: { summary: 'boolean' } }, description: 'Render in place without moving focus.' },
    create: { control: false, table: { type: { summary: '{ label, onCreate, keepOpen?, header? }' } } },
    searchShortcut: { control: 'text', if: { arg: 'search' }, description: 'Key hint beside the search field.' },
    checkboxes: { control: false, table: { type: { summary: 'boolean' } }, description: 'Show a leading box on checkable rows, for menus that pick several values.' },
    oneLine: { control: false, table: { type: { summary: 'boolean' } }, description: 'Keep each label on one line and end it in an ellipsis. Without it a label takes up to two lines.' },
    items: { control: false, table: { type: { summary: 'MenuItem[] | (query) => MenuItem[]' } }, description: 'Actions, dividers, headings and submenus. A checkable item with `switch` shows a switch instead of a check. Pass a function of the typed query for a long list: it returns the rows to show, and the menu filters nothing itself, so the list can open on a short default and show the first matches while typing.' },
    anchor: { control: false, table: { type: { summary: 'Element' } } },
    onClose: { control: false },
  },
  render: args => <StatusPicker {...args} />,
  parameters: { docs: { description: { component: 'Choose a status or open the priority submenu.' } } },
} satisfies Meta<MenuStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const WithSearch: Story = { name: 'With search' }
export const Plain: Story = { args: { search: false } }
export const KeyboardEdge: Story = {
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Change status' }))
    const field = await screen.findByPlaceholderText('Change status…')
    const todo = screen.getByRole('menuitemradio', { name: /^Todo/ })
    const backlog = screen.getByRole('menuitemradio', { name: /^Backlog/ })
    await expect(field).toHaveAttribute('aria-activedescendant', todo.id)
    await expect(getComputedStyle(todo).outlineStyle).toBe('none')
    await userEvent.hover(backlog)
    await expect(field).toHaveAttribute('aria-activedescendant', backlog.id)
    await expect(getComputedStyle(backlog).outlineStyle).toBe('none')
    await userEvent.keyboard('{ArrowDown}')
    await expect(field).toHaveAttribute('aria-activedescendant', todo.id)
    const edge = getComputedStyle(todo)
    await expect(edge.outlineStyle).toBe('solid')
    await expect(edge.outlineWidth).toBe('1px')
    await expect(edge.outlineOffset).toBe('-1px')
    await expect(getComputedStyle(backlog).outlineStyle).toBe('none')
  },
}

export const KeyboardEdgeWithoutSearch: Story = {
  name: 'Without a search field the outline is on the menu until a row is chosen, then on the row alone',
  args: { search: false },
  play: async ({ canvasElement }) => {
    within(canvasElement).getByRole('button', { name: 'Change status' }).focus()
    await userEvent.keyboard('{Enter}')
    const menu = await screen.findByRole('menu', { name: 'Change status' })
    await expect(menu).toHaveFocus()
    await expect(menu).not.toHaveAttribute('aria-activedescendant')
    await expect(getComputedStyle(menu).outlineStyle, 'no row is chosen, so the menu has the outline').toBe('solid')
    await userEvent.keyboard('{ArrowDown}')
    const row = screen.getByRole('menuitemradio', { name: /^Triage/ })
    await expect(menu).toHaveAttribute('aria-activedescendant', row.id)
    await expect(getComputedStyle(row).outlineStyle, 'the chosen row has the outline').toBe('solid')
    await expect(getComputedStyle(menu).outlineStyle, 'the menu around it has none').toBe('none')
  },
}

export const FilterAndChoose: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Change status' }))
    await userEvent.type(await screen.findByPlaceholderText('Change status…'), 'done')
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
  },
}

export const NumberKeys: Story = {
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
    await expect(screen.queryByRole('menu')).toBeNull()
  },
}

export const NestedKeyboard: Story = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    const [team, setTeam] = useState('Design')
    return <Stack align="center">
      <Text role="status">ADV-17 {team}</Text>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Actions</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[
        { header: 'Actions' },
        { label: 'Archive', disabled: true },
        { label: 'Move to', submenu: [
          { label: 'Engineering', disabled: true },
          { label: 'Advisory', onSelect: () => { setTeam('Advisory'); onSelect('Advisory') } },
        ] },
        { label: 'Copy', onSelect: () => { copyWithToast('ADV-17', 'Issue ID copied'); onSelect('Copy') } },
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
    await expect(args.onSelect).toHaveBeenCalledWith('Advisory')
    await expect(args.onSelect).toHaveBeenCalledTimes(1)
    await expect(screen.queryByRole('menu')).toBeNull()
    await expect(trigger).toHaveFocus()
  },
}

export const PickerFlyout: Story = {
  render: function Example({ onSelect }) {
    const p = usePopover()
    const [status, setStatus] = useState('todo')
    const picker = STATUSES.map((s, i) => ({
      id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, shortcut: String(i + 1), radio: true, checked: s.id === status,
      onSelect: () => { setStatus(s.id); onSelect(s.id) },
    }))
    return <Stack align="center">
      <Text role="status">ADV-17 {STATUSES.find(s => s.id === status)!.label}</Text>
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
    const first = screen.getAllByRole('menuitemradio')[0]!.getBoundingClientRect().top
    await expect(Math.abs(row - first)).toBeLessThan(1)
    await userEvent.keyboard('don{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
    await expect(screen.queryByRole('menu')).toBeNull()
  },
}

function LabelPicker({ onSelect }: PickerProps) {
  const p = usePopover()
  const [labels, setLabels] = useState(['Email'])
  const [active, setActive] = useState<string[]>([])
  function toggle(label: string) {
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

export const CreateOption: Story = {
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
    await expect(field).toHaveValue('')
    await expect(field).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await expect(trigger).toHaveFocus()
  },
}

const COMPUTERS = [{ id: 'studio', name: 'Studio Mac' }, { id: 'thinkpad', name: 'ThinkPad', offline: true }]

function ComputerPicker({ onSelect }: PickerProps) {
  const p = usePopover()
  const [chosen, setChosen] = useState('studio')
  return (
    <Stack align="center">
      <Button ref={p.ref} icon="server" aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>{COMPUTERS.find(c => c.id === chosen)!.name}</Button>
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

export const SingleChoice: Story = {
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
  },
}

function ModMenu({ onSelect }: PickerProps) {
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

export const ModShortcut: Story = {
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

const MANY = Array.from({ length: 300 }, (_, i) => ({ id: 'mkt-' + (i + 1), label: `ADV-${i + 1} Issue number ${i + 1}`, radio: true }))

function IssuePicker({ onSelect }: PickerProps) {
  const p = usePopover()
  const [picked, setPicked] = useState('mkt-250')
  const row = (item: (typeof MANY)[number]): MenuItem => ({ ...item, checked: item.id === picked, onSelect: () => { setPicked(item.id); onSelect(item.id) } })
  const items = (query: string): MenuItem[] => {
    const chosen = MANY.find(item => item.id === picked)
    if (query) {
      const words = query.toLowerCase()
      return MANY.filter(item => item.label.toLowerCase().includes(words)).slice(0, 50).map(row)
    }
    const rest = MANY.filter(item => item !== chosen).slice(0, 30)
    return [{ header: 'Selected' }, row(chosen!), { header: 'Other issues' }, ...rest.map(row), { id: 'more', label: 'Type to search all issues', disabled: true }]
  }
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Pick an issue</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} items={items} search placeholder="Search issues…" width={280} />}
    </Stack>
  )
}

export const ItemsFromTheQuery: Story = {
  name: 'Items from the query',
  parameters: { controls: { disable: true }, docs: { description: { story: 'Three hundred issues. With no query the menu shows the selected one, thirty others and a hint; while typing, the first fifty matches.' } } },
  render: args => <IssuePicker onSelect={args.onSelect} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Pick an issue' }))
    const menu = await screen.findByRole('menu')
    const rows = () => within(menu).queryAllByRole('menuitemradio')
    await expect(rows()).toHaveLength(31)
    await expect(within(menu).getByRole('menuitemradio', { name: /^ADV-250 / })).toHaveAttribute('aria-checked', 'true')
    await expect(within(menu).getByRole('menuitem', { name: 'Type to search all issues' })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.type(screen.getByRole('textbox', { name: 'Search issues…' }), '1')
    await expect(rows()).toHaveLength(50)
    await userEvent.type(screen.getByRole('textbox', { name: 'Search issues…' }), '99')
    await expect(rows()).toHaveLength(1)
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('mkt-199')
  },
}

function TemplatePicker({ onSelect }: PickerProps) {
  const p = usePopover()
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Templates</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} search label="Templates" placeholder="Search templates…"
        items={['Biên bản', 'Bao gia', 'Báo giá', 'Công văn'].map(label => ({ id: label, label, icon: 'docRow', onSelect: () => onSelect(label) }))} />}
    </Stack>
  )
}

export const SearchWithoutAccents: Story = {
  name: 'Search without accents',
  parameters: { controls: { disable: true }, docs: { description: { story: 'The search ignores accents and reads đ as d. The field keeps what was typed, and the highlight starts on the first row that holds the letters as typed.' } } },
  render: args => <TemplatePicker onSelect={args.onSelect} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Templates' }))
    const menu = within(await screen.findByRole('menu', { name: 'Templates' }))
    const field = screen.getByRole('textbox', { name: 'Search templates…' })
    const names = () => menu.queryAllByRole('menuitem').map(row => row.textContent.trim())
    await userEvent.type(field, 'Báo giá')
    await expect(field).toHaveValue('Báo giá')
    await expect(names()).toEqual(['Bao gia', 'Báo giá'])
    await expect(field).toHaveAttribute('aria-activedescendant', menu.getByRole('menuitem', { name: 'Báo giá' }).id)
    await userEvent.clear(field)
    await userEvent.type(field, 'cong ty')
    await expect(names()).toEqual([])
    await expect(screen.getByRole('status')).toHaveTextContent('No results')
    await userEvent.clear(field)
    await userEvent.type(field, 'cong van')
    await expect(field).toHaveValue('cong van')
    await expect(names()).toEqual(['Công văn'])
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('Công văn')
  },
}

const workspaceItems = (onSelect: (value: string) => void): MenuItem[] => {
  const row = (id: string, label: string, icon: string, shortcut?: string) => ({ id, label, icon, shortcut, onSelect: () => onSelect(id) })
  return [
    row('settings', 'Workspace settings', 'gear', 'G S'),
    row('invite', 'Invite people to this workspace', 'members'),
    { separator: true },
    row('customize', 'Customize sidebar…', 'customize'),
    row('move', 'Move to another team', 'teams', 'Mod ⇧ M'),
  ]
}

function SidebarTitleMenu({ onSelect }: PickerProps) {
  const p = usePopover()
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Workspace</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={184} label="Workspace" items={workspaceItems(onSelect)} />}
    </Stack>
  )
}

const cut = (menu: HTMLElement) => [...menu.getElementsByClassName('menu-item-label')].filter(label => label.scrollWidth > label.clientWidth || label.scrollHeight > label.clientHeight).map(label => label.textContent)

export const LabelsFit: Story = {
  name: 'Labels fit',
  parameters: { controls: { disable: true }, docs: { description: { story: 'A page asks for 184px, but the menu is never narrower than 229px and grows to its longest label, so no label is cut.' } } },
  render: args => <SidebarTitleMenu onSelect={args.onSelect} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Workspace' }))
    const menu = await screen.findByRole('menu', { name: 'Workspace' })
    await expect(menu.closest<HTMLElement>('.popover')!.offsetWidth).toBeGreaterThanOrEqual(229)
    await expect(cut(menu)).toEqual([])
    await userEvent.click(within(menu).getByRole('menuitem', { name: /^Invite people to this workspace/ }))
    await expect(args.onSelect).toHaveBeenCalledWith('invite')
  },
}

const FRACTIONS = [0, 0.25, 0.5, 0.75]

function FractionMenu({ fraction }: { fraction: number }) {
  const p = usePopover()
  const name = 'Actions ' + fraction
  return (
    <>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>{name}</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} label={name} items={[{ id: 'switch', label: 'Switch product', trail: <span style={{ width: 160 + fraction }} /> }]} />}
    </>
  )
}

export const LabelsFitFractions: Story = {
  name: 'Labels fit, a fraction of a pixel',
  parameters: { controls: { disable: true }, docs: { description: { story: 'The width a menu takes when it opens is rounded up, so a label that needs a fraction of a pixel is not cut.' } } },
  render: () => <Inline gap={2} wrap>{FRACTIONS.map(fraction => <FractionMenu key={fraction} fraction={fraction} />)}</Inline>,
  play: async ({ canvasElement }) => {
    await document.fonts.ready
    for (const fraction of FRACTIONS) {
      const name = 'Actions ' + fraction
      await userEvent.click(within(canvasElement).getByRole('button', { name }))
      const card = (await screen.findByRole('menu', { name })).closest<HTMLElement>('.popover')!
      const opened = parseFloat(getComputedStyle(card).width)
      const width = card.style.width
      card.style.width = 'max-content'
      const needed = parseFloat(getComputedStyle(card).width)
      card.style.width = width
      await expect(needed, 'wider than the least width').toBeGreaterThan(229)
      await expect(opened).toBeGreaterThanOrEqual(needed)
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    }
  },
}

function SortMenu({ onSelect }: PickerProps) {
  const p = usePopover()
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Sort</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={160} label="Sort" items={['Name', 'Date'].map(id => ({ id, label: id, onSelect: () => onSelect(id) }))} />}
    </Stack>
  )
}

export const ShortMenu: Story = {
  name: 'Short labels',
  parameters: { controls: { disable: true } },
  render: args => <SortMenu onSelect={args.onSelect} />,

  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Sort' }))
    const menu = await screen.findByRole('menu', { name: 'Sort' })
    await expect(menu.closest<HTMLElement>('.popover')!.offsetWidth).toBe(229)
  },
}

export const LabelsFitInline: Story = {
  name: 'Labels fit, in place',
  parameters: { controls: { disable: true } },
  render: args => <Menu inline width={184} label="Workspace" items={workspaceItems(args.onSelect)} />,
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement).getByRole('menu', { name: 'Workspace' })
    await expect(menu.closest<HTMLElement>('.menu-inline')!.offsetWidth).toBeGreaterThanOrEqual(229)
    await expect(cut(menu)).toEqual([])
  },
}

function WorkspacePicker({ onSelect }: PickerProps) {
  const p = usePopover()
  return (
    <Stack gap={3}>
      <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Find an action</Button>
      {p.open && <Menu anchor={p.anchor} onClose={p.close} width={184} label="Actions" search placeholder="Find an action…" items={workspaceItems(onSelect)} />}
    </Stack>
  )
}

export const FilterKeepsWidth: Story = {
  name: 'Filtering keeps the width',
  parameters: { controls: { disable: true }, docs: { description: { story: 'The menu takes its width once, when it opens, so typing a filter never moves its edge.' } } },
  render: args => <WorkspacePicker onSelect={args.onSelect} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Find an action' }))
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    const card = menu.closest<HTMLElement>('.popover')!
    const opened = card.offsetWidth
    await expect(opened).toBeGreaterThan(229)
    await userEvent.type(screen.getByPlaceholderText('Find an action…'), 'move')
    await waitFor(() => expect(within(menu).getAllByRole('menuitem')).toHaveLength(1))
    await expect(card.offsetWidth).toBe(opened)
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('move')
  },
}

const FILES = [
  { id: 'old', label: 'Old ledger.xls', icon: 'attach', trail: <Text size="xs" tone="error">Couldn’t read</Text> },
  { id: 'long', label: 'Northwind quarterly supplier reconciliation, March final.xlsx', icon: 'attach', trail: <Text size="xs" tone="error">Too large</Text> },
  { id: 'plan', label: 'Launch plan.pdf', icon: 'attach', trail: 'PDF' },
]
const gapBefore = (trail: Element) => trail.getBoundingClientRect().left - trail.previousElementSibling!.getBoundingClientRect().right
const trails = (menu: HTMLElement) => [...menu.getElementsByClassName('trail')]
const whole = (el: Element) => el.scrollWidth <= el.clientWidth

const FILE_NAMES: Record<string, string> = { long: 'Northwind quarterly supplier reconciliation, March final.xlsx', old: 'Old ledger.xls' }
const linesOf = (menu: HTMLElement, id: string) => {
  const label = within(menu).getByText(FILE_NAMES[id]!)
  const text = document.createRange()
  text.selectNodeContents(label)
  return new Set([...text.getClientRects()].map(({ top }) => Math.round(top))).size
}

const fileMenu = (args: MenuStoryArgs, files: (MenuItem & { id: string })[]) => <div style={{ width: 480 }}><Menu inline label="Files" items={files.map(f => ({ ...f, onSelect: () => args.onSelect(f.id) }))} /></div>
const trailsKeepRoom = async (menu: HTMLElement) => {
  for (const trail of trails(menu)) {
    await expect(whole(trail)).toBe(true)
    await expect(gapBefore(trail)).toBeGreaterThanOrEqual(12)
  }
}

export const TrailKeepsRoom: Story = {
  name: 'Trail keeps its room',
  parameters: { controls: { disable: true }, docs: { description: { story: 'The menu grows to its content, up to 400px, so a short name stays whole beside its trail. A name too long for the widest menu takes a second line. A trail that is a part of its own, not plain text, never shrinks, and 12px sits between them.' } } },
  render: args => fileMenu(args, FILES),
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement).getByRole('menu', { name: 'Files' })
    await expect(menu.closest<HTMLElement>('.menu-inline')!.offsetWidth).toBe(400)
    await expect(cut(menu)).toEqual([])
    await expect(linesOf(menu, 'long')).toBe(2)
    await expect(linesOf(menu, 'old')).toBe(1)
    await trailsKeepRoom(menu)
  },
}

const LONG_BOTH = [
  { id: 'long', label: 'Northwind quarterly supplier reconciliation, March final.xlsx', icon: 'attach', trail: <Text size="xs" tone="error">Couldn’t read this file</Text> },
  { id: 'old', label: 'Old ledger.xls', icon: 'attach', trail: <Text size="xs" tone="error">Couldn’t read</Text> },
]

export const LongNameAndLongTrail: Story = {
  name: 'Long name and long trail',
  parameters: { controls: { disable: true }, docs: { description: { story: 'At the widest menu, a long name and a long reason meet. The name takes a second line and the reason stays whole.' } } },
  render: args => fileMenu(args, LONG_BOTH),
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement).getByRole('menu', { name: 'Files' })
    await expect(menu.closest<HTMLElement>('.menu-inline')!.offsetWidth).toBe(400)
    await expect(cut(menu)).toEqual([])
    await expect(linesOf(menu, 'long')).toBe(2)
    await expect(linesOf(menu, 'old')).toBe(1)
    await trailsKeepRoom(menu)
  },
}

const LONG_TEXTS = [
  { id: 'long', label: `${FILE_NAMES['long']}, checked by the finance team before the board meeting in April`, icon: 'attach', trail: 'Runs on the design team laptop in the meeting room on the second floor' },
  { id: 'old', label: FILE_NAMES['old']!, icon: 'attach', trail: 'Read in full, 14 pages and 3 tables' },
]

export const LongNameAndLongText: Story = {
  name: 'Long name and long text',
  parameters: { controls: { disable: true }, docs: { description: { story: 'Plain text beside a long name gives way first, and keeps 40% of the row. The name takes two lines. Text that is cut shows whole on hover. Beside a short name the text stays whole.' } } },
  render: args => fileMenu(args, LONG_TEXTS),
  play: async ({ canvasElement }) => {
    const menu = within(canvasElement).getByRole('menu', { name: 'Files' })
    const [long, old] = within(menu).getAllByRole('menuitem')
    const label = within(long!).getByText(LONG_TEXTS[0]!.label)
    const text = within(long!).getByText(LONG_TEXTS[0]!.trail)
    const { paddingLeft, paddingRight } = getComputedStyle(long!)
    const row = long!.clientWidth - parseFloat(paddingLeft) - parseFloat(paddingRight)
    await expect(Math.abs(text.offsetWidth - row * 0.4), 'the text keeps 40% of the row').toBeLessThanOrEqual(1)
    await expect(label.offsetWidth, 'the name is wider than the text').toBeGreaterThan(text.offsetWidth)
    await expect(whole(within(old!).getByText(LONG_TEXTS[1]!.trail))).toBe(true)
    await expect(old!.offsetHeight, 'a row with one line keeps its height').toBe(32)
    await userEvent.hover(label)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(label.textContent))
    await userEvent.unhover(label)
    await userEvent.hover(text)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text.textContent))
  },
}

function TeamMenu({ onSelect }: PickerProps) {
  const p = usePopover()
  const [team, setTeam] = useState('Design')
  const [status, setStatus] = useState('todo')
  return <Stack align="center">
    <Text role="status">ADV-17 {team} {STATUSES.find(s => s.id === status)!.label}</Text>
    <Button ref={p.ref} aria-haspopup="menu" aria-expanded={p.open} onClick={p.toggle}>Actions</Button>
    {p.open && <Menu anchor={p.anchor} onClose={p.close} items={[
      { label: 'Archive', disabled: true },
      { id: 'move', label: 'Move to', icon: 'arrowRight', submenu: [
        { label: 'Engineering', disabled: true },
        { label: 'Advisory', onSelect: () => { setTeam('Advisory'); onSelect('Advisory') } },
        { label: 'Sales', onSelect: () => { setTeam('Sales'); onSelect('Sales') } },
      ] },
      { id: 'status', label: 'Status', icon: 'issue', submenu: STATUSES.map(s => ({
        id: s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, radio: true, checked: s.id === status,
        onSelect: () => { setStatus(s.id); onSelect(s.id) },
      })), submenuWidth: 230, submenuProps: { search: true, placeholder: 'Change status…' } },
      { label: 'Copy', onSelect: () => onSelect('Copy') },
    ]} />}
  </Stack>
}

async function narrow(width: number, play: (resize: (w: number) => void) => Promise<void>) {
  const own = Object.getOwnPropertyDescriptor(window, 'innerWidth')
  const set = (w: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, get: () => w })
    window.dispatchEvent(new Event('resize'))
  }
  set(width)
  try {
    await play(set)
  } finally {
    if (own) Object.defineProperty(window, 'innerWidth', own)
    else delete (window as { innerWidth?: number }).innerWidth
    window.dispatchEvent(new Event('resize'))
  }
}

const menuNamed = (name: string) => screen.queryByRole('menu', { name })
const backRow = () => screen.queryByRole('menuitem', { name: 'Move to, back to Actions' })
const beside = (menu: HTMLElement, flyout: HTMLElement) => {
  const parent = menu.closest('.popover')!.getBoundingClientRect()
  const child = flyout.closest('.popover')!.getBoundingClientRect()
  return {
    gap: Math.min(Math.abs(child.right - parent.left), Math.abs(child.left - parent.right)),
    seen: `menu ${parent.left.toFixed(1)}–${parent.right.toFixed(1)}, flyout ${child.left.toFixed(1)}–${child.right.toFixed(1)}`,
  }
}
const within8 = (el: HTMLElement, width: number) => {
  const box = el.closest('.popover')!.getBoundingClientRect()
  return box.left >= 8 && box.right <= width - 8
}

export const DrillInAt390: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement, args }) => narrow(390, async resize => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' })
    await userEvent.click(trigger)
    await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    const level = await screen.findByRole('menu', { name: 'Move to' })
    await expect(menuNamed('Actions')).toBeNull()
    await waitFor(() => expect(backRow()).toBeVisible())
    await expect(level).toHaveFocus()
    await expect(level).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: 'Advisory' }).id)
    await waitFor(() => expect(within8(level, 390)).toBe(true))
    await expect(screen.getAllByRole('menu')).toHaveLength(1)
    resize(768)
    await new Promise(done => requestAnimationFrame(done))
    await waitFor(() => expect(backRow()).toBeVisible())
    await expect(menuNamed('Actions')).toBeNull()
    await userEvent.keyboard('{Escape}')
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    await expect(menu).toHaveFocus()
    await expect(menu).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: /^Move to/ }).id)
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('menu')).toBeNull()
    await expect(trigger).toHaveFocus()
    await expect(args.onSelect).not.toHaveBeenCalled()
  }),
}

export const DrillInKeysAt320: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement, args }) => narrow(320, async () => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' })
    await userEvent.click(trigger)
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.keyboard('{ArrowDown}')
    await expect(menu).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: /^Move to/ }).id)
    await userEvent.keyboard('{ArrowRight}')
    const level = await screen.findByRole('menu', { name: 'Move to' })
    await expect(level).toHaveFocus()
    await waitFor(() => expect(backRow()).toBeVisible())
    await userEvent.keyboard('{ArrowLeft}')
    await expect(await screen.findByRole('menu', { name: 'Actions' })).toHaveFocus()
    await expect(backRow()).toBeNull()
    await userEvent.keyboard('{Enter}')
    await screen.findByRole('menu', { name: 'Move to' })
    await userEvent.keyboard('{ArrowUp}')
    await expect(screen.getByRole('menu', { name: 'Move to' })).toHaveAttribute('aria-activedescendant', backRow()!.id)
    await userEvent.keyboard('{Enter}')
    await expect(await screen.findByRole('menu', { name: 'Actions' })).toHaveFocus()
    await userEvent.keyboard('{Enter}{ArrowDown}{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('Sales')
    await expect(args.onSelect).toHaveBeenCalledTimes(1)
    await expect(screen.queryByRole('menu')).toBeNull()
    await expect(trigger).toHaveFocus()
  }),
}

export const DrillInSearchAt390: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement, args }) => narrow(390, async () => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
    await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.click(screen.getByRole('menuitem', { name: /^Status/ }))
    const field = await screen.findByRole('textbox', { name: 'Change status…' })
    await expect(field).toHaveFocus()
    await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Status, back to Actions' })).toBeVisible())
    await userEvent.keyboard('don')
    const level = screen.getByRole('menu', { name: 'Status' })
    await expect(within(level).getAllByRole('menuitemradio').map(row => row.textContent)).toEqual(['Done'])
    await expect(field).toHaveAttribute('aria-activedescendant', within(level).getByRole('menuitemradio').id)
    await expect(within(level).getByRole('menuitem', { name: 'Status, back to Actions' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    await expect(menu).toHaveFocus()
    await expect(menu).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: /^Status/ }).id)
    await userEvent.keyboard('{Enter}')
    await expect(await screen.findByRole('textbox', { name: 'Change status…' })).toHaveValue('')
    await userEvent.keyboard('don{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('done')
    await expect(screen.queryByRole('menu')).toBeNull()
  }),
}

export const DrillInTapsAt390: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement }) => narrow(390, async () => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Actions' })
    await userEvent.click(trigger)
    await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.hover(screen.getByRole('menuitem', { name: /^Move to/ }))
    await new Promise(done => setTimeout(done, 250))
    await expect(menuNamed('Move to')).toBeNull()
    await waitFor(() => expect(screen.getByRole('menu', { name: 'Actions' })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    await screen.findByRole('menu', { name: 'Move to' })
    await userEvent.click(backRow()!)
    await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    await screen.findByRole('menu', { name: 'Move to' })
    await userEvent.click(within(canvasElement).getByRole('status'))
    await expect(screen.queryByRole('menu')).toBeNull()
  }),
}

export const FlyoutAt768: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement }) => narrow(768, async () => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    await waitFor(() => expect(within8(menu, 768)).toBe(true))
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    const flyout = await screen.findByRole('menu', { name: 'Move to' })
    await waitFor(() => expect(menu).toBeVisible())
    await expect(backRow()).toBeNull()
    await settled(document.body, { subtree: true })
    const { gap, seen } = beside(menu, flyout)
    await expect(gap, 'the flyout sits against its menu: ' + seen).toBeLessThanOrEqual(1)
    await expect(within8(flyout, 768), 'the flyout stays inside the window: ' + seen).toBe(true)
  }),
}

export const FlyoutDuringEntranceAt768: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement }) => narrow(768, async () => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    const entering = menu.closest('.popover')!.getAnimations().some(a => a.playState === 'running')
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    const flyout = await screen.findByRole('menu', { name: 'Move to' })
    await settled(document.body, { subtree: true })
    await expect(entering, 'the tap lands while the menu is still entering').toBe(true)
    await expect(backRow()).toBeNull()
    await waitFor(() => expect(menu).toBeVisible())
    const { gap, seen } = beside(menu, flyout)
    await expect(gap, 'a tap during the entrance puts the flyout where a later tap does: ' + seen).toBeLessThanOrEqual(1)
    await expect(within8(flyout, 768), 'the flyout stays inside the window: ' + seen).toBe(true)
  }),
}

const drillsDuringEntrance = (width: number): Story => ({
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement }) => narrow(width, async () => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
    const menu = await screen.findByRole('menu', { name: 'Actions' })
    const entering = menu.closest('.popover')!.getAnimations().some(a => a.playState === 'running')
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    await settled(document.body, { subtree: true })
    await expect(entering, 'the tap lands while the menu is still entering').toBe(true)
    await waitFor(() => expect(screen.getAllByRole('menu').map(m => m.getAttribute('aria-label')), 'a tap during the entrance drills in, as a later tap does').toEqual(['Move to']))
    await waitFor(() => expect(backRow()).toBeVisible())
    const level = screen.getByRole('menu', { name: 'Move to' })
    await expect(level).toHaveFocus()
    await expect(level).toHaveAttribute('aria-activedescendant', screen.getByRole('menuitem', { name: 'Advisory' }).id)
  }),
})

export const DrillDuringEntranceAt390 = drillsDuringEntrance(390)
export const DrillDuringEntranceAt480 = drillsDuringEntrance(480)

const popOf = (menu: HTMLElement) => menu.closest<HTMLElement>('.popover')!
const xOf = (transform: unknown) => new DOMMatrixReadOnly(String(transform ?? 'none')).m41

interface Slide {
  move: Animation
  leaving: boolean
  from: number
  to: number
  duration: unknown
}

const slides = (pop: HTMLElement): Slide[] => pop.getAnimations({ subtree: true }).flatMap(move => {
  const effect = move.effect as KeyframeEffect
  const leaving = effect.target!.classList.contains('exit-ghost')
  if (!leaving && !effect.target!.classList.contains('menu-stage')) return []
  const frames = effect.getKeyframes()
  return [{ move, leaving, from: xOf(frames[0]!['transform']), to: xOf(frames.at(-1)!['transform']), duration: effect.getTiming().duration }]
})

async function slidesOn(pop: HTMLElement, event: 'click' | 'keydown', act: () => Promise<unknown>) {
  let seen: Slide[] | undefined
  const read = () => setTimeout(() => { seen = slides(pop) })
  document.addEventListener(event, read, { once: true })
  await act()
  await waitFor(() => expect(seen, 'the slides were read right after the ' + event).toBeTruthy())
  return seen!
}

async function slidesTo(moves: Slide[], dir: 1 | -1) {
  const incoming = moves.filter(move => !move.leaving)
  const leaving = moves.filter(move => move.leaving)
  await expect([incoming.length, leaving.length], 'one level comes in and one leaves').toEqual([1, 1])
  await expect([incoming[0]!.from, incoming[0]!.to], 'the new level comes in from the ' + (dir > 0 ? 'right' : 'left')).toEqual([24 * dir, 0])
  await expect(leaving[0]!.to, 'the old level leaves to the ' + (dir > 0 ? 'left' : 'right')).toBe(-24 * dir)
  await expect(moves.map(move => move.duration)).toEqual([DURATION.base, DURATION.base])
}

async function onlyLevel(pop: HTMLElement, name: string) {
  await settled(pop, { subtree: true })
  await waitFor(() => expect([...pop.querySelectorAll('[role=menu]')].map(menu => menu.getAttribute('aria-label')), 'only ' + name + ' is left in the menu').toEqual([name]))
  await expect(pop.scrollLeft).toBe(0)
}

async function openSettled(canvasElement: HTMLElement) {
  await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
  const menu = await screen.findByRole('menu', { name: 'Actions' })
  await settled(popOf(menu), { subtree: true })
  return popOf(menu)
}

const moveRow = () => screen.getByRole('menuitem', { name: /^Move to/ })
const statusRow = () => screen.getByRole('menuitem', { name: /^Status/ })
const activeIs = (menu: HTMLElement, row: HTMLElement) => expect(menu).toHaveAttribute('aria-activedescendant', row.id)

export const DrillSlidesAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 a submenu slides in from the right and back out, and focus moves with it at once',
  play: async ({ canvasElement }) => narrow(390, async () => {
    const pop = await openSettled(canvasElement)
    const forward = await slidesOn(pop, 'click', () => userEvent.click(moveRow()))
    await slidesTo(forward, 1)
    const level = screen.getByRole('menu', { name: 'Move to' })
    await expect(level).toHaveFocus()
    await onlyLevel(pop, 'Move to')
    await activeIs(level, screen.getByRole('menuitem', { name: 'Advisory' }))
    const backward = await slidesOn(pop, 'click', () => userEvent.click(backRow()!))
    await slidesTo(backward, -1)
    await onlyLevel(pop, 'Actions')
    const menu = screen.getByRole('menu', { name: 'Actions' })
    await expect(menu).toHaveFocus()
    await activeIs(menu, moveRow())
  }),
}

export const DrillSearchSlidesAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 a submenu with a search field slides in and the field holds focus',
  play: async ({ canvasElement }) => narrow(390, async () => {
    const pop = await openSettled(canvasElement)
    await slidesTo(await slidesOn(pop, 'click', () => userEvent.click(statusRow())), 1)
    await expect(screen.getByRole('textbox', { name: 'Change status…' })).toHaveFocus()
    await onlyLevel(pop, 'Status')
  }),
}

export const DrillByKeyIsInstantAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 a submenu opened from the keyboard appears at once',
  play: async ({ canvasElement }) => narrow(390, async () => {
    const pop = await openSettled(canvasElement)
    await userEvent.keyboard('{ArrowDown}')
    await expect(await slidesOn(pop, 'keydown', () => userEvent.keyboard('{ArrowRight}'))).toEqual([])
    await expect(screen.getByRole('menu', { name: 'Move to' })).toHaveFocus()
    await expect(await slidesOn(pop, 'keydown', () => userEvent.keyboard('{Escape}'))).toEqual([])
    await onlyLevel(pop, 'Actions')
    await expect(screen.getByRole('menu', { name: 'Actions' })).toHaveFocus()
  }),
}

export const DrillWithReducedMotionAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 with reduced motion a submenu replaces its menu and nothing slides',
  play: async ({ canvasElement }) => narrow(390, () => withReducedMotion(async () => {
    const pop = await openSettled(canvasElement)
    await expect(await slidesOn(pop, 'click', () => userEvent.click(moveRow()))).toEqual([])
    await onlyLevel(pop, 'Move to')
    await expect(screen.getByRole('menu', { name: 'Move to' })).toHaveFocus()
    await expect(await slidesOn(pop, 'click', () => userEvent.click(backRow()!))).toEqual([])
    await onlyLevel(pop, 'Actions')
  })),
}

async function duringSlide(pop: HTMLElement, act: () => Promise<unknown>) {
  let running = false
  document.addEventListener('pointerdown', () => { running = slides(pop).some(({ move }) => move.playState === 'running') }, { once: true, capture: true })
  await act()
  await expect(running, 'the tap lands while the level is still sliding').toBe(true)
}

export const DrillInterruptedAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 a tap during the slide goes back or picks a row, and no old level stays behind',
  play: async ({ canvasElement, args }) => narrow(390, async () => {
    const pop = await openSettled(canvasElement)
    await userEvent.click(moveRow())
    await duringSlide(pop, () => userEvent.click(backRow()!))
    await onlyLevel(pop, 'Actions')
    await expect(screen.getByRole('menu', { name: 'Actions' })).toHaveFocus()
    await userEvent.click(moveRow())
    await duringSlide(pop, () => userEvent.click(screen.getByRole('menuitem', { name: 'Sales' })))
    await expect(args.onSelect).toHaveBeenCalledTimes(1)
    await expect(args.onSelect).toHaveBeenCalledWith('Sales')
    await expect(screen.queryByText('Copy'), 'the closing menu does not show the old level again').toBeNull()
    await expect(within(canvasElement).getByRole('button', { name: 'Actions' })).toHaveFocus()
  }),
}

export const DrillDoubleTapAt390: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'At 390 the second click of a double click picks nothing in the level that just opened',
  play: async ({ canvasElement, args }) => narrow(390, async () => {
    const pop = await openSettled(canvasElement)
    await userEvent.click(moveRow())
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Advisory' }), { detail: 2 })
    await expect(args.onSelect).not.toHaveBeenCalled()
    await fireEvent.click(backRow()!, { detail: 2 })
    await onlyLevel(pop, 'Move to')
    await userEvent.click(backRow()!)
    await fireEvent.click(screen.getByRole('menuitem', { name: 'Copy' }), { detail: 2 })
    await expect(args.onSelect).not.toHaveBeenCalled()
    await onlyLevel(pop, 'Actions')
    await userEvent.click(moveRow())
    await userEvent.click(screen.getByRole('menuitem', { name: 'Sales' }))
    await expect(args.onSelect).toHaveBeenCalledTimes(1)
    await expect(args.onSelect).toHaveBeenCalledWith('Sales')
  }),
}

export const MoveToMidSlide: Story = {
  render: args => <TeamMenu {...args} />,
  name: 'A submenu halfway through its slide',
  play: async ({ canvasElement }) => {
    const pop = await openSettled(canvasElement)
    await userEvent.click(moveRow())
    for (const { move } of slides(pop)) {
      move.pause()
      move.currentTime = 40
    }
  },
}

export const MoveToTapped: Story = {
  render: args => <TeamMenu {...args} />,
  play: async ({ canvasElement }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Actions' }))
    await screen.findByRole('menu', { name: 'Actions' })
    await userEvent.click(screen.getByRole('menuitem', { name: /^Move to/ }))
    await screen.findByRole('menu', { name: 'Move to' })
  },
}

type StorybookWindow = Window & { __STORYBOOK_ADDONS_CHANNEL__?: { last: (event: string) => unknown[] | undefined } }

const framed = (width: number): Story => ({
  render: () => <iframe title={`Actions menu at ${width}`} src="iframe.html?id=overlays-menu--move-to-tapped&viewMode=story"
    style={{ display: 'block', width, maxWidth: '100%', height: 420, border: 0 }} />,
  play: async ({ canvasElement }) => {
    const frame = within(canvasElement).getByTitle<HTMLIFrameElement>('Actions menu at ' + width)
    await waitFor(() => {
      const body = frame.contentDocument?.body
      expect(body?.textContent, 'The menu story inside the frame has not rendered').toContain('ADV-17')
      const page = within(body!)
      expect(page.queryAllByRole('menu').map(menu => menu.getAttribute('aria-label')), 'Menus open inside the frame').toEqual(['Move to'])
      const box = page.getByRole('menuitem', { name: 'Move to, back to Actions' }).closest('.popover')!.getBoundingClientRect()
      expect([Math.round(box.left), Math.round(box.right)].every(x => x >= 8 && x <= width - 8), `The drilled menu spans ${box.left}–${box.right} in a ${width}px frame`).toBe(true)
    }, { timeout: 8000 })
    await waitFor(() => expect((window as StorybookWindow).__STORYBOOK_ADDONS_CHANNEL__?.last('storyRendered')?.[0]).toBe('overlays-menu--move-to-tapped'), { timeout: 8000 })
  },
})

export const MoveToFramedAt320 = framed(320)

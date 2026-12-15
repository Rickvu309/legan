import { useState } from 'react'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { CommandMenu } from './CommandMenu.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'
import { StatusIcon, STATUSES } from '../../components/data-display/Status/Status.jsx'
import { PriorityIcon, PRIORITIES } from '../../components/data-display/Priority/Priority.jsx'

const ITEMS = onSelect => [
  { id: 'new-issue', label: 'Create new issue…', group: 'Issues', icon: 'plus', shortcut: 'C', keywords: ['add', 'task'], onSelect: () => onSelect('new-issue') },
  { id: 'fullscreen', label: 'Create issue in fullscreen…', group: 'Issues', icon: 'plus', shortcut: 'V', onSelect: () => onSelect('fullscreen') },
  { id: 'template', label: 'Create new issue from template…', group: 'Issues', icon: 'plus', shortcut: 'Alt C', onSelect: () => onSelect('template') },
  {
    id: 'status', label: 'Change status…', group: 'Issues', icon: 'statusTodo', keywords: ['state', 'workflow'], placeholder: 'Change status…',
    children: STATUSES.map(s => ({ id: 'status-' + s.id, label: s.label, iconNode: <StatusIcon status={s.id} />, onSelect: () => onSelect('status-' + s.id) })),
  },
  {
    id: 'priority', label: 'Set priority…', group: 'Issues', icon: 'priorityHigh', placeholder: 'Set priority…',
    children: PRIORITIES.map(p => ({ id: 'priority-' + p.id, label: p.label, iconNode: <PriorityIcon priority={p.id} />, onSelect: () => onSelect('priority-' + p.id) })),
  },
  { id: 'label', label: 'Create new label…', group: 'Issues', icon: 'tag', onSelect: () => onSelect('label') },
  { id: 'project', label: 'Create new project…', group: 'Projects', icon: 'projects', shortcut: 'N then P', onSelect: () => onSelect('project') },
  { id: 'document', label: 'Create new document in…', group: 'Documents', icon: 'file', shortcut: 'N then D', onSelect: () => onSelect('document') },
  { id: 'deleted', label: 'View recently deleted documents', group: 'Documents', icon: 'trash', onSelect: () => onSelect('deleted') },
  { id: 'inbox', label: 'Go to inbox', group: 'Navigation', icon: 'railInbox', shortcut: 'G then I', onSelect: () => onSelect('inbox') },
  { id: 'copy', label: 'Copy issue URL', group: 'Navigation', icon: 'link', shortcut: '⌘ ⇧ ,', onSelect: () => onSelect('copy') },
  { id: 'delete', label: 'Delete issue', group: 'Danger zone', icon: 'trash', danger: true, keywords: ['remove'], onSelect: () => onSelect('delete') },
]

const HELP = onSelect => [
  { id: 'docs', label: 'Docs', icon: 'documents', onSelect: () => onSelect('docs') },
  { id: 'contact', label: 'Contact us…', icon: 'mail', onSelect: () => onSelect('contact') },
  { id: 'shortcuts', label: 'Keyboard shortcuts', icon: 'display', shortcut: 'Ctrl /', onSelect: () => onSelect('shortcuts') },
  { id: 'status-page', label: 'Legan status', icon: 'checkCircle', onSelect: () => onSelect('status-page') },
]

function Modal({ onSelect, onClose, ...args }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Open command menu</Button>
      <CommandMenu {...args} open={open} items={ITEMS(onSelect)} onClose={() => { setOpen(false); onClose() }} />
    </>
  )
}

export default {
  title: 'Organisms/Overlays/Command menu',
  id: 'overlays-commandmenu',
  component: CommandMenu,
  args: { open: true, inline: true, placeholder: 'Type a command or search…', emptyText: 'No matching commands', onClose: fn(), onSelect: fn() },
  argTypes: {
    open: { description: 'Shows the palette. Each open starts at the root with an empty query.' },
    inline: { description: 'Renders in place without the scrim, for docs and previews.' },
    placeholder: { control: 'text', description: 'Search field placeholder on the root page. A nested item can set its own `placeholder`.' },
    context: { control: 'text', description: 'First breadcrumb chip, such as an issue key (AIR-86) or Help.' },
    emptyText: { control: 'text', description: 'Shown when nothing matches the query.' },
    onClose: { description: 'Called on Esc at the root, a click on the scrim, or after a command runs.' },
    onSelect: { description: 'Story helper: receives the chosen command id.' },
    items: { control: false, description: '[{ id, label, group, icon | iconNode, shortcut, keywords, children, placeholder, danger, onSelect }]. Items with `children` open a nested page.' },
    className: { table: { disable: true } },
  },
  render: ({ onSelect, ...args }) => <CommandMenu {...args} items={ITEMS(onSelect)} />,
  parameters: { docs: { description: { component: 'Linear\'s ⌘K palette. Type to filter by label, group or keywords; arrows move (wrapping), Enter runs or opens a nested page, Backspace on an empty query or Esc goes back, Esc at the root closes. Shortcuts render as key caps, chords as "N then P".' } } },
}

export const Playground = {}

export const WithContextChip = {
  args: { context: 'Help', placeholder: 'Help' },
  render: ({ onSelect, ...args }) => <CommandMenu {...args} items={HELP(onSelect)} />,
}

export const NestedSubmenu = {
  args: { context: 'AIR-86' },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.click(input)
    await userEvent.type(input, 'status')
    // only the status command and anything keyworded with it remain
    await expect(canvas.getByRole('option', { name: /Change status/ })).toBeInTheDocument()
    await expect(canvas.queryByRole('option', { name: /Create new project/ })).not.toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, 'priority')
    await userEvent.keyboard('{ArrowDown}{ArrowUp}')
    await expect(canvas.getByRole('option', { name: /Set priority/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    // drilled in: breadcrumb shows the page, the list shows its children
    await expect(canvas.getByText('Set priority…', { selector: '.cmdm-chip' })).toBeInTheDocument()
    await expect(canvas.getByRole('option', { name: 'Urgent' })).toBeInTheDocument()
    await expect(input).toHaveValue('')
    await userEvent.keyboard('{ArrowDown}')
    await expect(canvas.getByRole('option', { name: 'Urgent' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Backspace}')
    await expect(canvas.queryByRole('option', { name: 'Urgent' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('option', { name: /Create new issue…/ })).toBeInTheDocument()
    // run a nested command end to end
    await userEvent.type(input, 'change status')
    await userEvent.keyboard('{Enter}')
    await userEvent.type(input, 'done')
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('status-done')
    await expect(args.onClose).toHaveBeenCalled()
  },
}

export const EmptySearch = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.type(input, 'zzqx')
    await expect(canvas.getByText('No matching commands')).toBeInTheDocument()
    await expect(canvas.queryAllByRole('option')).toHaveLength(0)
    await userEvent.clear(input)
    await expect(canvas.getAllByRole('option').length).toBeGreaterThan(5)
  },
}

export const DialogMode = {
  args: { inline: false },
  render: args => <Modal {...args} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open command menu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' })
    await expect(within(dialog).getByRole('combobox')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
    await expect(args.onClose).toHaveBeenCalled()
  },
}

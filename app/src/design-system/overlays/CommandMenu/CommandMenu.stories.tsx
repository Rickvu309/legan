import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { CommandMenu, type CommandItem, type CommandMenuProps } from './CommandMenu.tsx'
import {
  Button, Inline, Stack, Text, Icon, StatusIcon, STATUSES, PRIORITIES, priorityLabel, statusLabel,
  copyWithToast, useHotkey,
} from '../../index.ts'

interface CommandStoryArgs extends CommandMenuProps {
  onSelect: (command: string) => void
  onClose: () => void
}

interface StoryIssue {
  status: string
  priority: string
  starred: boolean
}

interface Choice {
  id: string
  label: string
  icon: string
}

function IssueCommands({ onSelect, onClose, open, ...props }: CommandStoryArgs) {
  const [shown, show] = useState(open)
  const [issue, setIssue] = useState<StoryIssue>({ status: 'todo', priority: 'none', starred: false })
  const title = 'Review the launch brief'
  const change = <K extends keyof StoryIssue>(key: K, value: StoryIssue[K]) => {
    setIssue(current => ({ ...current, [key]: value }))
    onSelect(key + '-' + value)
  }
  const close = () => { show(false); onClose() }
  const choices = (key: 'status' | 'priority', items: readonly Choice[]) => items.map((item): CommandItem => ({
    ...item, id: key + '-' + item.id, onSelect: () => change(key, item.id),
  }))
  const done = () => change('status', issue.status === 'done' ? 'todo' : 'done')
  const favorite = () => change('starred', !issue.starred)
  const copy = (value: string) => () => { copyWithToast(value, 'Copied'); onSelect('copy') }
  useHotkey('alt+m', () => { done(); close() }, { allowInInput: true, inOverlay: true })
  useHotkey('alt+s', () => { favorite(); close() }, { allowInInput: true, inOverlay: true })
  const items: CommandItem[] = [
    { id: 'status', label: 'Change status…', group: 'Issue', icon: 'statusTodo', keywords: ['state'],
      placeholder: 'Change status…', children: choices('status', STATUSES) },
    { id: 'priority', label: 'Set priority…', group: 'Issue', icon: 'priorityHigh',
      placeholder: 'Set priority…', children: choices('priority', PRIORITIES) },
    { id: 'done', label: issue.status === 'done' ? 'Reopen issue' : 'Mark as done', group: 'Issue',
      icon: 'checkCircle', shortcut: 'Alt M', onSelect: done },
    { id: 'favorite', label: issue.starred ? 'Remove from favorites' : 'Add to favorites',
      group: 'Issue', icon: 'star', shortcut: 'Alt S', onSelect: favorite },
    { id: 'id', label: 'Copy issue ID', group: 'Copy', icon: 'copy', onSelect: copy('ADV-17') },
    { id: 'title', label: 'Copy title', group: 'Copy', icon: 'copy', onSelect: copy(title) },
  ]
  return (
    <Stack gap={3} align="center" style={{ width: 'min(720px, 100%)' }}>
      <Inline gap={2} role="status" wrap>
        {issue.starred && <Icon name="star" />}
        <Text variant="id" tone="muted">ADV-17</Text>
        <Text weight="medium" tone="heading">{title}</Text>
        <StatusIcon status={issue.status} />
        <Text>{statusLabel(issue.status)}</Text>
        {issue.priority !== 'none' && <Text tone="muted">{priorityLabel(issue.priority)}</Text>}
        {issue.starred && <span className="sr-only">Favorite</span>}
      </Inline>
      {(!shown || !props.inline) && <Button onClick={() => show(true)}>Open command menu</Button>}
      <CommandMenu {...props} open={shown} items={items} onClose={close} />
    </Stack>
  )
}

const meta = {
  title: 'Organisms/Overlays/Command menu',
  id: 'overlays-commandmenu',
  component: CommandMenu,
  args: { open: true, inline: true, placeholder: 'Type a command or search…', emptyText: 'No matching commands', onClose: fn(), onSelect: fn() },
  argTypes: {
    open: { description: 'Shows the palette. Each open starts at the root with an empty query.' },
    inline: { description: 'Renders in place without the scrim, for docs and previews.' },
    placeholder: { control: 'text', description: 'Search field placeholder on the root page. A nested item can set its own `placeholder`.' },
    context: { control: 'text', description: 'First breadcrumb chip, such as an issue key (ADV-17) or Help.' },
    emptyText: { control: 'text', description: 'Shown when nothing matches the query.' },
    onClose: { description: 'Called on Esc at the root, a click on the scrim, or after a command runs.' },
    onSelect: { table: { disable: true } },
    items: { control: false, table: { type: { summary: 'Command[]' } }, description: 'Use children for nested commands.' },
    className: { table: { disable: true } },
  },
  render: args => <IssueCommands key={String(args.open)} {...args} />,
  parameters: { docs: { description: { component: 'Find an action by name. Use the arrow keys to move and Enter to choose.' } } },
} satisfies Meta<CommandStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const WithContextChip: Story = { args: { context: 'ADV-17' } }

export const NestedSubmenu: Story = {
  args: { context: 'ADV-17' },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.click(input)
    await userEvent.type(input, 'status')
    await expect(canvas.getByRole('option', { name: /Change status/ })).toBeInTheDocument()
    await expect(canvas.queryByRole('option', { name: /Copy title/ })).not.toBeInTheDocument()
    await userEvent.clear(input)
    await userEvent.type(input, 'priority')
    await userEvent.keyboard('{ArrowDown}{ArrowUp}')
    await expect(canvas.getByRole('option', { name: /Set priority/ })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getByText('Set priority…', { selector: '.cmdm-chip' })).toBeInTheDocument()
    await expect(canvas.getByRole('option', { name: 'Urgent' })).toBeInTheDocument()
    await expect(input).toHaveValue('')
    await userEvent.keyboard('{ArrowDown}')
    await expect(canvas.getByRole('option', { name: 'Urgent' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Backspace}')
    await expect(canvas.queryByRole('option', { name: 'Urgent' })).not.toBeInTheDocument()
    await expect(canvas.getByRole('option', { name: /Copy title/ })).toBeInTheDocument()
    await userEvent.type(input, 'change status')
    await userEvent.keyboard('{Enter}')
    await userEvent.type(input, 'done')
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('status-done')
    await expect(canvas.getByRole('status')).toHaveTextContent('Done')
    await userEvent.click(canvas.getByRole('button', { name: 'Open command menu' }))
    await userEvent.click(canvas.getByRole('combobox'))
    await userEvent.keyboard('{Alt>}s{/Alt}')
    await expect(canvas.getByRole('status')).toHaveTextContent('Favorite')
    await expect(args.onClose).toHaveBeenCalled()
  },
}

export const LongSubmenu: Story = {
  name: 'A long submenu keeps the highlighted result in view and searches every row',
  render: ({ onSelect, ...args }) => {
    const children = Array.from({ length: 500 }, (_, i) => {
      const id = 'ADV-' + (i + 1)
      return { id, label: id + (i % 5 < 3 ? ' Review' : ' Sign') + ' the vendor contract', onSelect: () => onSelect(id) }
    })
    return <CommandMenu {...args} items={[{ label: 'Open issue…', children }]} />
  },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    const list = canvas.getByRole('listbox')
    await userEvent.click(input)
    await userEvent.keyboard('{Enter}')
    await expect(canvas.getAllByRole('option').length).toBeLessThan(60)
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => {
      const last = canvas.getByRole('option', { selected: true })
      expect(last).toHaveTextContent('ADV-500')
      expect(last).toHaveAttribute('aria-setsize', '500')
      expect(last).toHaveAttribute('aria-posinset', '500')
      expect(input).toHaveAttribute('aria-activedescendant', last.id)
      expect(last.getBoundingClientRect().top).toBeGreaterThanOrEqual(list.getBoundingClientRect().top - 1)
      expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(list.getBoundingClientRect().bottom + 1)
    })
    await userEvent.keyboard('{ArrowDown}')
    await expect(canvas.getByRole('option', { selected: true })).toHaveAttribute('aria-posinset', '1')
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(canvas.getByRole('option', { selected: true })).toHaveAttribute('aria-posinset', '500'))
    await userEvent.keyboard('review')
    await waitFor(() => {
      const first = canvas.getByRole('option', { selected: true })
      expect(first).toHaveTextContent('ADV-1 Review')
      expect(first).toHaveAttribute('aria-setsize', '300')
      expect(first).toHaveAttribute('aria-posinset', '1')
    })
    await userEvent.clear(input)
    await userEvent.keyboard('ADV-417')
    await expect(canvas.getByRole('option')).toHaveTextContent('ADV-417')
    await expect(input).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('ADV-417')
  },
}

export const NestedQueryIsReported: Story = {
  name: 'Opening or leaving a nested list reports the cleared query',
  args: { onQueryChange: fn() },
  play: async ({ canvasElement, args }) => {
    const input = within(canvasElement).getByRole('combobox')
    await userEvent.type(input, 'priority')
    await expect(args.onQueryChange).toHaveBeenLastCalledWith('priority')
    await userEvent.keyboard('{Enter}')
    await expect(input).toHaveValue('')
    await expect(args.onQueryChange).toHaveBeenLastCalledWith('')
    await userEvent.type(input, 'urgent')
    await userEvent.keyboard('{Escape}')
    await expect(input).toHaveValue('')
    await expect(args.onQueryChange).toHaveBeenLastCalledWith('')
  },
}

export const FillAndRun: Story = {
  name: 'An item that fills the search also runs, and the menu stays open',
  render: ({ onSelect, ...args }) => <CommandMenu {...args} items={[{ id: 'wider', label: 'Search everywhere', fillSearch: 'search', onSelect: () => onSelect('wider') }]} />,
  play: async ({ canvasElement, args }) => {
    const input = within(canvasElement).getByRole('combobox')
    await userEvent.click(input)
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('wider')
    await expect(args.onClose).not.toHaveBeenCalled()
    await expect(input).toHaveValue('search')
    await expect(input).toHaveFocus()
  },
}

export const EmptySearch: Story = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.type(input, 'zzqx')
    await expect(canvas.getByText('No matching commands')).toBeInTheDocument()
    await expect(canvas.queryAllByRole('option')).toHaveLength(0)
    const panel = canvas.getByRole('dialog', { name: 'Command menu' })
    await expect(panel.getBoundingClientRect().height).toBeLessThan(120)
    await userEvent.clear(input)
    await expect(canvas.getAllByRole('option').length).toBeGreaterThan(5)
  },
}

export const NoIssuesYet: Story = {
  name: 'Open issue in an empty workspace says that there is none yet',
  parameters: { controls: { disable: true } },
  render: ({ onSelect, ...args }) => (
    <CommandMenu {...args} items={[
      { id: 'new-issue', group: 'Issues', label: 'Create new issue…', icon: 'plus', onSelect: () => onSelect('new-issue') },
      { id: 'open-issue', group: 'Issues', label: 'Open issue…', icon: 'issues', placeholder: 'Search issues…', empty: 'No issues yet', children: [] },
    ]} />
  ),
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    const status = canvas.getByRole('status')
    await expect(status, 'the status is there before it has words').toBeEmptyDOMElement()
    await expect(input).toHaveAttribute('aria-expanded', 'true')
    await expect(input).toHaveAttribute('aria-controls', canvas.getByRole('listbox').id)
    await userEvent.click(input)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(status).toHaveTextContent('No issues yet')
    await expect(canvas.getByRole('status'), 'the words came into the same status').toBe(status)
    await expect(canvas.queryByRole('listbox'), 'an empty list is not drawn').toBeNull()
    await expect(input).toHaveAttribute('aria-expanded', 'false')
    await expect(input).not.toHaveAttribute('aria-controls')
    await userEvent.keyboard('{Backspace}')
    await expect(status).toBeEmptyDOMElement()
    await expect(canvas.getAllByRole('option')).toHaveLength(2)
    await expect(input).toHaveAttribute('aria-controls', canvas.getByRole('listbox').id)
    await userEvent.keyboard('{ArrowDown}{Enter}')
    await expect(status).toHaveTextContent('No issues yet')
    await expect(args.onClose).not.toHaveBeenCalled()
  },
}

export const SearchWithoutAccents: Story = {
  name: 'Search without accents',
  parameters: { controls: { disable: true }, docs: { description: { story: 'The search ignores accents and reads đ as d. The highlight starts on the first row that holds the letters as typed, else on the first row found.' } } },
  render: ({ onSelect, ...args }) => <CommandMenu {...args} label="People" placeholder="Search people…"
    items={['Do', 'Đỗ', 'Công văn'.normalize('NFD')].map(label => ({ id: label, label, onSelect: () => onSelect(label) }))} />,
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    const names = () => canvas.queryAllByRole('option').map(row => row.textContent.trim().normalize('NFC'))
    const lit = () => canvas.getByRole('option', { selected: true }).textContent.trim()
    await userEvent.type(input, 'cong van')
    await expect(names()).toEqual(['Công văn'])
    await userEvent.clear(input)
    await userEvent.type(input, 'do')
    await expect(names()).toEqual(['Do', 'Đỗ'])
    await expect(lit()).toBe('Do')
    await userEvent.clear(input)
    await userEvent.type(input, 'Đỗ')
    await expect(input).toHaveValue('Đỗ')
    await expect(names()).toEqual(['Do', 'Đỗ'])
    await expect(lit()).toBe('Đỗ')
    await expect(input).toHaveAttribute('aria-activedescendant', canvas.getByRole('option', { name: 'Đỗ' }).id)
    await userEvent.keyboard('{Enter}')
    await expect(args.onSelect).toHaveBeenCalledWith('Đỗ')
  },
}

export const DialogMode: Story = {
  args: { inline: false, open: false },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open command menu' }))
    const dialog = await screen.findByRole('dialog', { name: 'Command menu' })
    await expect(within(dialog).getByRole('combobox')).toHaveFocus()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
    await expect(args.onClose).toHaveBeenCalled()
  },
}

function OpensLater(props: CommandMenuProps) {
  const [open, setOpen] = useState(false)
  return <>
    <Button onClick={() => setTimeout(() => setOpen(true), 0)}>Open later</Button>
    <CommandMenu {...props} open={open} onClose={() => setOpen(false)} />
  </>
}

const LATER_ITEMS: CommandItem[] = [
  { id: 'status', label: 'Change status…', children: [{ id: 'todo', label: 'Todo' }, { id: 'finished', label: 'Done' }] },
  { id: 'id', label: 'Copy issue ID' },
  { id: 'title', label: 'Copy title' },
]

const onFocus = (act: (field: HTMLInputElement) => void) => new Promise<void>(resolve => {
  document.addEventListener('focusin', function hear({ target }) {
    if (!(target instanceof HTMLInputElement)) return
    document.removeEventListener('focusin', hear)
    queueMicrotask(() => { act(target); resolve() })
  })
})

const typeAtOnce = (text: string) => (field: HTMLInputElement) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, text)
  field.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
}

export const TypedAtOnce: Story = {
  name: 'What is typed as soon as the field has focus stays',
  args: { inline: false, open: false, onQueryChange: fn() },
  render: ({ onSelect: _, ...args }) => <OpensLater {...args} items={LATER_ITEMS} />,
  play: async ({ canvasElement, args }) => {
    const opener = within(canvasElement).getByRole('button', { name: 'Open later' })
    const openAnd = async (act: (field: HTMLInputElement) => void) => {
      const acted = onFocus(act)
      await userEvent.click(opener)
      await acted
      await new Promise(resolve => setTimeout(resolve, 50))
      return within(screen.getByRole('dialog', { name: 'Command menu' }))
    }
    const leave = async () => {
      await userEvent.keyboard('{Escape}')
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())
    }

    let menu = await openAnd(typeAtOnce('copy'))
    await expect(menu.getByRole('combobox')).toHaveValue('copy')
    await expect(args.onQueryChange).toHaveBeenLastCalledWith('copy')
    await expect(menu.getAllByRole('option').map(option => option.textContent)).toEqual(['Copy issue ID', 'Copy title'])
    await leave()

    menu = await openAnd(field => { field.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true })) })
    await expect(menu.getByRole('combobox')).toHaveValue('')
    await expect(menu.getByRole('option', { name: 'Copy issue ID' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowUp}{Enter}{ArrowDown}')
    await expect(menu.getByRole('option', { name: 'Done' })).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(screen.getByRole('dialog', { name: 'Command menu' }).parentElement!)
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Command menu' })).not.toBeInTheDocument())

    menu = await openAnd(() => {})
    await expect(menu.getByRole('combobox')).toHaveValue('')
    await expect(menu.queryByRole('option', { name: 'Done' })).not.toBeInTheDocument()
    await expect(menu.getByRole('option', { name: 'Change status…' })).toHaveAttribute('aria-selected', 'true')
    await leave()
  },
}

export const RowsWithLines: Story = {
  render: ({ onSelect: _, ...args }) => <CommandMenu {...args} items={[
    { id: 'one', label: 'Copy link' },
    { id: 'two', label: 'Send a reminder', content: <span className="cmdm-label has-lines">Send a reminder<Text tone="muted">REQ-1, Requirement</Text></span> },
    { id: 'three', label: 'Keep a ledger', content: <span className="cmdm-label has-lines">Keep a ledger<Text tone="muted">BP-5, Blueprint</Text><small>Every reminder is written down once.</small></span> },
  ]} />,
  play: async ({ canvasElement }) => {
    const height = (name: RegExp) => within(canvasElement).getByRole('option', { name }).getBoundingClientRect().height
    await expect(height(/^Send a reminder/)).toBe(50)
    await expect(height(/^Keep a ledger/), 'three lines').toBe(66)
    await expect(height(/^Copy link/)).toBeLessThan(50)
  },
}

const LONG_ISSUE = 'ADV-17 Review the renewal terms for the Đà Nẵng office lease before the board meets in March'
const LEASES = ['Open the signed office lease for Đà Nẵng, floors 4 to 6, first draft', 'Open the signed office lease for Đà Nẵng, floors 4 to 6, second draft']

const atPhoneWidth = (items: CommandItem[]) => (args: CommandStoryArgs) => <div style={{ width: 360, maxWidth: '100%' }}><CommandMenu {...args} items={items} /></div>

const showsWhole = async (cut: HTMLElement, whole: string) => {
  await userEvent.hover(cut)
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(whole), { timeout: 2000 })
  await userEvent.unhover(cut)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
}

export const LongHeading: Story = {
  name: 'A long group heading stays on one line and shows whole on hover at 360 px',
  render: atPhoneWidth([{ id: 'status', label: 'Change status…', group: LONG_ISSUE }, { id: 'copy', label: 'Copy title', group: LONG_ISSUE }]),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(canvas.getByRole('group', { name: LONG_ISSUE }), 'a screen reader hears the whole title').toBeVisible()
    const heading = canvas.getByText(LONG_ISSUE)
    const words = document.createRange()
    words.selectNodeContents(heading)
    const { top, bottom } = words.getBoundingClientRect()
    await expect(bottom - top, 'the words fit in the 30 px of the heading').toBeLessThanOrEqual(30)
    await expect(top).toBeGreaterThanOrEqual(canvas.getByRole('combobox').getBoundingClientRect().bottom)
    await expect(bottom).toBeLessThanOrEqual(canvas.getByRole('option', { name: 'Change status…' }).getBoundingClientRect().top)
    await showsWhole(heading, LONG_ISSUE)
  },
}

export const LongLabels: Story = {
  name: 'Rows that differ only at the end show their whole name on hover at 360 px',
  render: atPhoneWidth(LEASES.map(label => ({ id: label, label, icon: 'file' }))),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    for (const label of LEASES) {
      await expect(canvas.getByRole('option', { name: label })).toBeVisible()
      await showsWhole(canvas.getByText(label), label)
    }
  },
}

export const LongRowsWithLines: Story = {
  name: 'Rows with more lines show all their words on hover at 360 px',
  render: atPhoneWidth(LEASES.map((label, i) => ({ id: label, label, content: <span className="cmdm-label has-lines">{label}<Text tone="muted">REQ-{i + 1}, Requirement</Text></span> }))),
  play: async ({ canvasElement }) => {
    for (const [i, label] of LEASES.entries()) {
      const row = within(canvasElement).getByRole('option', { name: new RegExp(label) })
      await expect(row.getBoundingClientRect().height).toBe(50)
      await showsWhole(within(row).getByText(new RegExp(label)), `${label} REQ-${i + 1}, Requirement`)
    }
  },
}

const rest = () => new Promise(resolve => setTimeout(resolve, 900))

export const KeysShowWhole: Story = {
  name: 'The row chosen with the arrow keys shows its whole name, one hint at a time, and typing takes it away',
  render: atPhoneWidth(LEASES.map(label => ({ id: label, label, icon: 'file' }))),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const tops = () => canvas.getAllByRole('option').map(row => row.getBoundingClientRect().top)
    const hint = (label: string) => waitFor(() => {
      const hints = screen.getAllByRole('tooltip')
      expect(hints).toHaveLength(1)
      expect(hints[0]).toHaveTextContent(label)
    }, { timeout: 2000 })
    const before = tops()
    await userEvent.click(canvas.getByRole('combobox'))
    await rest()
    await expect(screen.queryByRole('tooltip'), 'no hint before a key is pressed').toBeNull()
    await userEvent.keyboard('{ArrowDown}')
    await hint(LEASES[1]!)
    await expect(tops(), 'no row moves').toEqual(before)
    await userEvent.keyboard('{ArrowUp}')
    await expect(screen.queryByRole('tooltip'), 'the next key takes the hint away').toBeNull()
    await hint(LEASES[0]!)
    await userEvent.keyboard('Open')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await rest()
    await expect(screen.queryByRole('tooltip'), 'no hint after typing').toBeNull()
    await userEvent.hover(canvas.getByText(LEASES[0]!))
    await hint(LEASES[0]!)
    await userEvent.keyboard('{ArrowDown}')
    await hint(LEASES[1]!)
    await rest()
    await hint(LEASES[1]!)
  },
}

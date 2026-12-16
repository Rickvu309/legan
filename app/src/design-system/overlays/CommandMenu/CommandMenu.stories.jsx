import { useState } from 'react'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { CommandMenu } from './CommandMenu.jsx'
import {
  Button, Inline, Stack, Text, Icon, StatusIcon, STATUSES, PRIORITIES, priorityLabel, statusLabel,
  copyWithToast, useHotkey,
} from '../../index.js'

function IssueCommands({ onSelect, onClose, open, ...props }) {
  const [shown, show] = useState(open)
  const [issue, setIssue] = useState({ status: 'todo', priority: 'none', starred: false })
  const title = 'Review the launch brief'
  const change = (key, value) => {
    setIssue(current => ({ ...current, [key]: value }))
    onSelect(key + '-' + value)
  }
  const close = () => { show(false); onClose() }
  const choices = (key, items) => items.map(item => ({
    ...item, id: key + '-' + item.id, onSelect: () => change(key, item.id),
  }))
  const done = () => change('status', issue.status === 'done' ? 'todo' : 'done')
  const favorite = () => change('starred', !issue.starred)
  const copy = value => () => { copyWithToast(value, 'Copied'); onSelect('copy') }
  useHotkey('alt+m', () => { done(); close() }, { allowInInput: true, inOverlay: true })
  useHotkey('alt+s', () => { favorite(); close() }, { allowInInput: true, inOverlay: true })
  const items = [
    { id: 'status', label: 'Change status…', group: 'Issue', icon: 'statusTodo', keywords: ['state'],
      placeholder: 'Change status…', children: choices('status', STATUSES) },
    { id: 'priority', label: 'Set priority…', group: 'Issue', icon: 'priorityHigh',
      placeholder: 'Set priority…', children: choices('priority', PRIORITIES) },
    { id: 'done', label: issue.status === 'done' ? 'Reopen issue' : 'Mark as done', group: 'Issue',
      icon: 'checkCircle', shortcut: 'Alt M', onSelect: done },
    { id: 'favorite', label: issue.starred ? 'Remove from favorites' : 'Add to favorites',
      group: 'Issue', icon: 'star', shortcut: 'Alt S', onSelect: favorite },
    { id: 'id', label: 'Copy issue ID', group: 'Copy', icon: 'copy', onSelect: copy('MKT-17') },
    { id: 'title', label: 'Copy title', group: 'Copy', icon: 'copy', onSelect: copy(title) },
  ]
  return (
    <Stack gap={3} align="center" style={{ width: 'min(720px, 100%)' }}>
      <Inline gap={2} role="status" wrap>
        {issue.starred && <Icon name="star" />}
        <Text variant="id" tone="muted">MKT-17</Text>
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

export default {
  title: 'Organisms/Overlays/Command menu',
  id: 'overlays-commandmenu',
  component: CommandMenu,
  args: { open: true, inline: true, placeholder: 'Type a command or search…', emptyText: 'No matching commands', onClose: fn(), onSelect: fn() },
  argTypes: {
    open: { description: 'Shows the palette. Each open starts at the root with an empty query.' },
    inline: { description: 'Renders in place without the scrim, for docs and previews.' },
    placeholder: { control: 'text', description: 'Search field placeholder on the root page. A nested item can set its own `placeholder`.' },
    context: { control: 'text', description: 'First breadcrumb chip, such as an issue key (MKT-17) or Help.' },
    emptyText: { control: 'text', description: 'Shown when nothing matches the query.' },
    onClose: { description: 'Called on Esc at the root, a click on the scrim, or after a command runs.' },
    onSelect: { table: { disable: true } },
    items: { control: false, table: { type: { summary: 'Command[]' } }, description: 'Use children for nested commands.' },
    className: { table: { disable: true } },
  },
  render: args => <IssueCommands key={String(args.open)} {...args} />,
  parameters: { docs: { description: { component: 'Find an action by name. Use the arrow keys to move and Enter to choose.' } } },
}

export const Playground = {}

export const WithContextChip = { args: { context: 'MKT-17' } }

export const NestedSubmenu = {
  args: { context: 'MKT-17' },
  play: async ({ canvasElement, args }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.click(input)
    await userEvent.type(input, 'status')
    // only the status command and anything keyworded with it remain
    await expect(canvas.getByRole('option', { name: /Change status/ })).toBeInTheDocument()
    await expect(canvas.queryByRole('option', { name: /Copy title/ })).not.toBeInTheDocument()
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
    await expect(canvas.getByRole('option', { name: /Copy title/ })).toBeInTheDocument()
    // run a nested command end to end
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

export const EmptySearch = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const input = canvas.getByRole('combobox')
    await userEvent.type(input, 'zzqx')
    await expect(canvas.getByText('No matching commands')).toBeInTheDocument()
    await expect(canvas.queryAllByRole('option')).toHaveLength(0)
    // Like Linear, the palette shrinks to the message instead of keeping an empty 450px box.
    const panel = canvas.getByRole('dialog', { name: 'Command menu' })
    await expect(panel.getBoundingClientRect().height).toBeLessThan(120)
    await userEvent.clear(input)
    await expect(canvas.getAllByRole('option').length).toBeGreaterThan(5)
  },
}

export const DialogMode = {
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

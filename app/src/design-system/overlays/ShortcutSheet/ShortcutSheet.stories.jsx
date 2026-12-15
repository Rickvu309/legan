import { useState } from 'react'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { ShortcutSheet } from './ShortcutSheet.jsx'
import { Button } from '../../components/actions/Button/Button.jsx'

const GROUPS = [
  { title: 'General', items: [
    { label: 'Open command menu', keys: '⌘ K' },
    { label: 'Search', keys: '/' },
    { label: 'Keyboard shortcuts', keys: 'Ctrl /' },
    { label: 'Close or go back', keys: 'Esc' },
  ] },
  { title: 'Navigation', items: [
    { label: 'Go to inbox', keys: 'G then I' },
    { label: 'Go to my issues', keys: 'G then M' },
    { label: 'Go to projects', keys: 'G then P' },
    { label: 'Go to documents', keys: 'G then D' },
  ] },
  { title: 'Issue actions', items: [
    { label: 'Create new issue', keys: 'C' },
    { label: 'Change status', keys: 'S' },
    { label: 'Set priority', keys: 'P' },
    { label: 'Assign to me', keys: 'I' },
    { label: 'Copy issue URL', keys: ['⌘', '⇧', ','] },
  ] },
  { title: 'Editor', items: [
    { label: 'Bold', keys: '⌘ B' },
    { label: 'Italic', keys: '⌘ I' },
    { label: 'Insert link', keys: '⌘ K' },
    { label: 'Code block', keys: '⌘ ⌥ C' },
  ] },
]

function Modal({ onClose, ...args }) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(true)}>Keyboard shortcuts</Button>
      <ShortcutSheet {...args} open={open} onClose={() => { setOpen(false); onClose() }} />
    </>
  )
}

export default {
  title: 'Organisms/Overlays/Shortcut sheet',
  id: 'overlays-shortcutsheet',
  component: ShortcutSheet,
  args: { open: true, inline: true, title: 'Keyboard shortcuts', searchable: true, groups: GROUPS, onClose: fn() },
  argTypes: {
    open: { description: 'Shows the sheet. The search clears each time it opens.' },
    inline: { description: 'Renders in place without the scrim, for docs and previews.' },
    title: { control: 'text', description: 'Heading and accessible name.' },
    searchable: { description: 'Adds a field that filters by shortcut name, key or group title.' },
    groups: { control: 'object', description: '[{ title, items: [{ label, keys }] }]. `keys` is a string like "⌘ K" or "G then I", or an array of keys.' },
    onClose: { description: 'Called on Esc, the close button or a click on the scrim.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear\'s keyboard shortcuts reference: shortcuts grouped by area in two columns (one on narrow screens), searchable, with sequences shown as "G then I". Esc closes it.' } } },
}

export const Playground = {}

export const SearchFilter = {
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const search = canvas.getByRole('searchbox', { name: 'Search shortcuts' })
    await userEvent.type(search, 'go to')
    await expect(canvas.getByText('Go to inbox')).toBeInTheDocument()
    await expect(canvas.getByText('Go to documents')).toBeInTheDocument()
    await expect(canvas.queryByText('Create new issue')).not.toBeInTheDocument()
    await expect(canvas.queryByRole('region', { name: 'Editor' })).not.toBeInTheDocument()
    await userEvent.clear(search)
    await userEvent.type(search, 'nothing like this')
    await expect(canvas.getByRole('status')).toHaveTextContent('No shortcuts match')
    await userEvent.clear(search)
    await expect(canvas.getByText('Bold')).toBeInTheDocument()
  },
}

export const DialogMode = {
  args: { inline: false },
  render: args => <Modal {...args} />,
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Keyboard shortcuts' }))
    const dialog = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(within(dialog).getByText('Go to inbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument())
    await expect(args.onClose).toHaveBeenCalled()
  },
}

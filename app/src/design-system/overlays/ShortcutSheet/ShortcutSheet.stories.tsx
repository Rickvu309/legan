import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, within, screen, waitFor } from 'storybook/test'
import { ShortcutSheet, type ShortcutSheetGroup, type ShortcutSheetProps } from './ShortcutSheet.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'

const GROUPS: ShortcutSheetGroup[] = [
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

function Opener({ onClose, ...args }: ShortcutSheetProps) {
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button onClick={() => setOpen(o => !o)}>Keyboard shortcuts</Button>
      <ShortcutSheet {...args} open={open} onClose={() => { setOpen(false); onClose?.() }} />
    </>
  )
}

const meta = {
  title: 'Organisms/Overlays/Shortcut sheet',
  id: 'overlays-shortcutsheet',
  component: ShortcutSheet,
  args: { open: true, inline: true, title: 'Keyboard shortcuts', searchable: true, groups: GROUPS, onClose: fn() },
  argTypes: {
    open: { description: 'Shows the sheet. The search clears each time it opens.' },
    inline: { description: 'Renders in place, for docs and previews. Otherwise it docks to the right edge of the window.' },
    title: { control: 'text', description: 'Heading and accessible name.' },
    searchable: { description: 'Adds a field that filters by shortcut name, key or group title.' },
    groups: { control: 'object', description: '[{ title, items: [{ label, keys }] }]. `keys` is a string like "⌘ K" or "G then I", or an array of keys.' },
    onClose: { description: 'Called on Esc or the close button. Esc goes to a menu or dialog open in front of it first.' },
    className: { table: { disable: true } },
  },
  parameters: { layout: 'padded', docs: { description: { component: 'Linear\'s keyboard shortcuts panel (Ctrl /): a 360px panel docked to the right edge with no scrim, so the app stays usable beside it. Shortcuts are grouped by area in one column, searchable, with sequences shown as "G then I". The search has focus when it opens; Esc closes it and returns focus to where it was.' } } },
} satisfies Meta<typeof ShortcutSheet>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const SearchFilter: Story = {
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

export const PanelMode: Story = {
  args: { inline: false },
  render: args => <Opener {...args} />,
  play: async ({ canvasElement, args }) => {
    const opener = within(canvasElement).getByRole('button', { name: 'Keyboard shortcuts' })
    await userEvent.click(opener)
    const panel = await screen.findByRole('dialog', { name: 'Keyboard shortcuts' })
    await expect(panel).not.toHaveAttribute('aria-modal')
    await waitFor(() => expect(within(panel).getByRole('searchbox', { name: 'Search shortcuts' })).toHaveFocus())
    await expect(within(panel).getByText('Go to inbox')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument())
    await expect(args.onClose).toHaveBeenCalled()
    await expect(opener).toHaveFocus()
  },
}

function OpensLater({ onClose, fresh, ...args }: ShortcutSheetProps & { fresh: boolean }) {
  const [open, setOpen] = useState(false)
  const close = () => { setOpen(false); onClose?.() }
  return (
    <>
      <Button onClick={() => setTimeout(() => setOpen(true), 0)}>Open later</Button>
      {(open || !fresh) && <ShortcutSheet {...args} open={open} onClose={close} />}
    </>
  )
}

const typeOnFocus = (text: string) => new Promise<void>(resolve => {
  document.addEventListener('focusin', function hear({ target }) {
    if (!(target instanceof HTMLInputElement)) return
    document.removeEventListener('focusin', hear)
    queueMicrotask(() => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(target, text)
      target.dispatchEvent(new InputEvent('input', { bubbles: true, data: text, inputType: 'insertText' }))
      resolve()
    })
  })
})

export const TypedAtOnce: Story = {
  name: 'What is typed as soon as the search has focus stays',
  args: { inline: false },
  render: args => <OpensLater {...args} fresh={false} />,
  play: async ({ canvasElement }) => {
    const opener = within(canvasElement).getByRole('button', { name: 'Open later' })
    const typed = typeOnFocus('inbox')
    await userEvent.click(opener)
    await typed
    await new Promise(resolve => setTimeout(resolve, 50))
    let panel = within(screen.getByRole('dialog', { name: 'Keyboard shortcuts' }))
    await expect(panel.getByRole('searchbox', { name: 'Search shortcuts' })).toHaveValue('inbox')
    await expect(panel.getAllByRole('listitem')).toHaveLength(1)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Keyboard shortcuts' })).not.toBeInTheDocument())
    await userEvent.click(opener)
    panel = within(await screen.findByRole('dialog', { name: 'Keyboard shortcuts' }))
    await expect(panel.getByRole('searchbox', { name: 'Search shortcuts' })).toHaveValue('')
    await expect(panel.getByText('Bold')).toBeInTheDocument()
  },
}

export const TypedAtOnceWhenAdded: Story = {
  ...TypedAtOnce,
  name: 'What is typed at once stays in a sheet that is added as it opens',
  render: args => <OpensLater {...args} fresh />,
}

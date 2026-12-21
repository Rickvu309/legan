import type { Meta, StoryObj } from '@storybook/react-vite'
import { useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../components/actions/Button/Button.tsx'
import { useHotkey } from '../hooks/useHotkey.ts'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Escape closes the part that holds focus. With focus in no part, the part nested deepest closes first, and the page’s own Escape runs last.' } } },
  title: 'Foundations/Escape order',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

interface PartProps {
  name: string
  open: boolean
  onClose: () => void
  portal?: boolean
}

function Part({ name, open, onClose, portal }: PartProps) {
  const node = useRef<HTMLDivElement>(null)
  useHotkey('escape', onClose, { enabled: open, within: node })
  if (!open) return null
  const part = (
    <div ref={node} role="group" aria-label={name} style={{ display: 'flex', gap: 'var(--space-2)', padding: 'var(--space-2)', boxShadow: 'inset 0 0 0 1px var(--rule)', borderRadius: 'var(--r-md)', background: 'var(--panel)' }}>
      <Button size="sm">{name} action</Button>
    </div>
  )
  return portal ? createPortal(<div style={{ position: 'fixed', insetBlockEnd: 'var(--space-4)', insetInlineEnd: 'var(--space-4)' }}>{part}</div>, document.body) : part
}

function Parts() {
  const [docked, setDocked] = useState(true)
  const [floating, setFloating] = useState(true)
  const [left, setLeft] = useState(false)
  useHotkey('escape', () => setLeft(true))
  return (
    <div style={{ display: 'grid', gap: 'var(--space-3)' }}>
      <div><div><div><div><div><Part name="Docked part" open={docked} onClose={() => setDocked(false)} /></div></div></div></div></div>
      <Part name="Floating part" open={floating} onClose={() => setFloating(false)} portal />
      <p role="status">{left ? 'Page closed' : 'Page open'}</p>
    </div>
  )
}

const pressEscape = () => userEvent.keyboard('{Escape}')

export const FocusInFloatingPart: Story = {
  name: 'Focus in a floating part, Escape closes that part',
  render: () => <Parts />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const floating = await within(document.body).findByRole('group', { name: 'Floating part' })
    within(floating).getByRole('button').focus()
    await pressEscape()
    await waitFor(() => expect(within(document.body).queryByRole('group', { name: 'Floating part' })).toBeNull())
    await expect(c.getByRole('group', { name: 'Docked part' })).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('Page open')
  },
}

export const FocusInDockedPart: Story = {
  name: 'Focus in a docked part, Escape closes that part',
  render: () => <Parts />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    within(await c.findByRole('group', { name: 'Docked part' })).getByRole('button').focus()
    await pressEscape()
    await waitFor(() => expect(c.queryByRole('group', { name: 'Docked part' })).toBeNull())
    await expect(within(document.body).getByRole('group', { name: 'Floating part' })).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('Page open')
  },
}

export const FocusInNoPart: Story = {
  name: 'Focus in no part, the deepest part closes, then the page',
  render: () => <Parts />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('group', { name: 'Docked part' })
    ;(document.activeElement as HTMLElement | null)?.blur()
    await pressEscape()
    await waitFor(() => expect(c.queryByRole('group', { name: 'Docked part' })).toBeNull())
    await expect(within(document.body).getByRole('group', { name: 'Floating part' })).toBeVisible()
    await pressEscape()
    await waitFor(() => expect(within(document.body).queryByRole('group', { name: 'Floating part' })).toBeNull())
    await expect(c.getByRole('status')).toHaveTextContent('Page open')
    await pressEscape()
    await waitFor(() => expect(c.getByRole('status')).toHaveTextContent('Page closed'))
  },
}

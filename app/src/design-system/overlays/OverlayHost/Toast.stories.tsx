import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useRef, useState } from 'react'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { withTestClipboard } from '../../docs/withTestClipboard.ts'
import { copyWithToast, toast, useToastClearance, type ToastOptions } from './OverlayHost.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'

interface ToastStoryArgs extends ToastOptions {
  message: string
  onAction: () => void
}

const meta = {
  title: 'Molecules/Overlays/Toast',
  id: 'overlays-toast',
  args: { message: 'MKT-94 created', tone: 'success', action: 'View', onAction: fn() },
  argTypes: {
    message: { control: 'text', description: 'Short feedback on an action the user just took.' },
    tone: { control: 'radio', options: ['success', 'error'] },
    action: { control: 'text', description: 'Optional follow-up action. Omit to show just the message.' },
    onAction: { description: 'Called before the toast leaves.' },
  },
  render: function Notice({ message, onAction, ...options }) {
    const [result, setResult] = useState('')
    const show = () => {
      setResult('')
      toast(message, { ...options, onAction: () => {
        onAction()
        setResult(options.tone === 'error' ? 'Document ready' : 'MKT-94  Send the launch email')
      } })
    }
    return (
      <Stack align="center">
        <Button onClick={show}>Show toast</Button>
        {result && <Text role="status">{result}</Text>}
      </Stack>
    )
  },
  parameters: { docs: { description: { component: 'Confirm a completed action or report a failure. Hover or focus a notification to pause it.' } } },
} satisfies Meta<ToastStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const WithAction: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show toast' }))
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await expect(args.onAction).toHaveBeenCalledTimes(1)
    await expect(within(canvasElement).getByRole('status')).toHaveTextContent('MKT-94')
  },
}
export const MessageOnly: Story = {
  args: { action: undefined, message: 'Saved' },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Show toast' })
    await userEvent.click(trigger)
    const dismiss = await screen.findByRole('button', { name: 'Dismiss notification' })
    await userEvent.tab()
    await expect(dismiss).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(trigger).toHaveFocus()
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull())
  },
}
export const DismissedByHandle: Story = {
  play: async () => {
    const dismiss = toast('Deleted row 2', { action: 'Undo', onAction: () => {}, replaceKey: 'story-handle' })
    const undo = await screen.findByRole('button', { name: 'Undo' })
    const item = undo.closest('.toast')
    await expect(item).not.toHaveAttribute('data-leaving')
    dismiss!()
    await waitFor(() => expect(item).toHaveAttribute('data-leaving'))
    await expect(item).toHaveAttribute('inert')
    await waitFor(() => expect(screen.queryByText('Deleted row 2')).toBeNull())
    await expect(item!.isConnected).toBe(false)
  },
}
export const ErrorMessage: Story = { args: { tone: 'error', action: 'Retry', message: 'Could not download the document.' } }
export const Copy: Story = {
  render: () => <Button icon="copy" onClick={() => copyWithToast('MKT-1', 'ID copied')}>Copy ID</Button>,
  play: async ({ canvasElement }) => {
    await withTestClipboard(async user => {
      await user.click(within(canvasElement).getByRole('button', { name: 'Copy ID' }))
      await waitFor(() => expect(screen.getByText('ID copied')).toBeVisible())
      await expect(await navigator.clipboard.readText()).toBe('MKT-1')
    })
  },
}

interface DockedProps {
  label: string
  height: number
}

function Docked({ label, height }: DockedProps) {
  const ref = useRef<HTMLElement>(null)
  useToastClearance(ref)
  return <section ref={ref} aria-label={label} style={{ position: 'fixed', right: 0, bottom: 0, width: 360, height, background: 'var(--shell)', borderTop: '1px solid var(--separator)' }} />
}

export const ClearsDockedComposers: Story = {
  name: 'Clears docked composers',
  parameters: { controls: { disable: true }, docs: { description: { story: 'useToastClearance(ref) keeps the stack above every element handed to it, the tallest one first. Closing one drops the stack to the next.' } } },
  render: function Clears() {
    const [panel, setPanel] = useState(true)
    return (
      <Stack align="center">
        <Button onClick={() => toast('Link copied')}>Show toast</Button>
        <Button onClick={() => setPanel(false)} disabled={!panel}>Close the panel</Button>
        {panel && <Docked label="Panel reply" height={160} />}
        <Docked label="Page reply" height={96} />
      </Stack>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Show toast' }))
    const toastBox = (await screen.findByText('Link copied')).closest('.toast')
    const above = (name: string) => c.getByRole('region', { name }).getBoundingClientRect().top
    await waitFor(() => expect(toastBox!.getBoundingClientRect().bottom).toBeLessThanOrEqual(above('Panel reply')))
    const page = above('Page reply')
    await userEvent.click(c.getByRole('button', { name: 'Close the panel' }))
    await waitFor(() => expect(toastBox!.getBoundingClientRect().bottom).toBeGreaterThan(page - 40))
    await expect(toastBox!.getBoundingClientRect().bottom).toBeLessThanOrEqual(page)
  },
}

const cards = () => [...document.getElementsByClassName('toast')].filter(card => !card.hasAttribute('data-leaving'))

export const OneColumn: Story = {
  name: 'One column, newest of each kind',
  parameters: { controls: { disable: true }, docs: { description: { story: 'Toasts share one width in one column. A newer toast replaces older plain toasts of its tone, and any toast with the same replaceKey. A toast that offers an action, such as Undo, stays until it times out or is dismissed.' } } },
  render: function Column() {
    return (
      <Stack align="center">
        <Button onClick={() => toast('CL-18 declined')}>Decline</Button>
        <Button onClick={() => toast('CL-17 accepted into Northwind Holdings compliance', { action: 'View' })}>Accept</Button>
        <Button onClick={() => toast('Could not reach the server.', { tone: 'error' })}>Fail</Button>
        <Button onClick={() => toast('MKT-94 created')}>Create</Button>
      </Stack>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Decline' }))
    await userEvent.click(c.getByRole('button', { name: 'Accept' }))
    await waitFor(() => expect(screen.queryByText('CL-18 declined')).toBeNull())
    await expect(screen.getByText(/^CL-17 accepted/)).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Fail' }))
    await waitFor(() => expect(cards()).toHaveLength(2))
    const [first, second] = cards().map(card => card.getBoundingClientRect())
    await expect(Math.abs(first!.width - second!.width)).toBeLessThanOrEqual(0.5)
    await expect(Math.abs(first!.right - second!.right)).toBeLessThanOrEqual(0.5)
    await userEvent.click(c.getByRole('button', { name: 'Create' }))
    await expect(await screen.findByText('MKT-94 created')).toBeInTheDocument()
    await expect(screen.getByRole('button', { name: 'View' })).toBeInTheDocument()
  },
}

export const OneColumnAtRest: Story = {
  name: 'One column, at rest',
  parameters: { controls: { disable: true } },
  render: function AtRest() {
    useEffect(() => {
      toast('CL-17 accepted into Northwind Holdings compliance', { action: 'View', duration: 600000 })
      toast('Could not reach the server.', { tone: 'error', duration: 600000 })
    }, [])
    return <Text tone="muted">Two toasts of different kinds share one width.</Text>
  },
}

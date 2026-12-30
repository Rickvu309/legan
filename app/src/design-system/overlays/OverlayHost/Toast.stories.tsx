import type { Meta, StoryObj } from '@storybook/react-vite'
import { useEffect, useRef, useState } from 'react'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { withTestClipboard } from '../../docs/withTestClipboard.ts'
import { copyWithToast, toast, useToastClearance, type ToastOptions } from './OverlayHost.tsx'
import { Dialog } from '../Dialog/Dialog.tsx'
import { Menu } from '../Menu/Menu.tsx'
import { usePopover } from '../Popover/Popover.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'

interface ToastStoryArgs extends ToastOptions {
  message: string
  onAction: () => void
}

const meta = {
  title: 'Molecules/Overlays/Toast',
  id: 'overlays-toast',
  args: { message: 'ADV-94 created', tone: 'success', action: 'View', onAction: fn() },
  argTypes: {
    message: { control: 'text', description: 'Short feedback on an action the user just took.' },
    tone: { control: 'radio', options: ['running', 'success', 'error'] },
    action: { control: 'text', description: 'Optional follow-up action. Omit to show just the message.' },
    onAction: { description: 'Called before the toast leaves.' },
    undo: { table: { type: { summary: 'function' } }, description: 'Takes the action back. Adds Undo beside the follow-up action.' },
  },
  render: function Notice({ message, onAction, ...options }) {
    const [result, setResult] = useState('')
    const show = () => {
      setResult('')
      toast(message, { ...options, onAction: () => {
        onAction()
        setResult(options.tone === 'error' ? 'Document ready' : 'ADV-94  Send the launch email')
      } })
    }
    return (
      <Stack align="center">
        <Button onClick={show}>Show toast</Button>
        {result && <Text role="status">{result}</Text>}
      </Stack>
    )
  },
  parameters: { docs: { description: { component: 'Show work in progress, confirm a completed action or report a failure. Hover or focus a notification to pause it.' } } },
} satisfies Meta<ToastStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}
export const WithAction: Story = {
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show toast' }))
    await userEvent.click(await screen.findByRole('button', { name: 'View' }))
    await expect(args.onAction).toHaveBeenCalledTimes(1)
  },
}
export const WithActionAndUndo: Story = {
  args: { message: 'ADV-94 accepted', undo: fn() },
  play: async ({ canvasElement, args }) => {
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Show toast' }))
    await expect(await screen.findByRole('button', { name: 'View' })).toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await expect(args.undo).toHaveBeenCalledTimes(1)
    await expect(args.onAction).not.toHaveBeenCalled()
    await waitFor(() => expect(screen.queryByText('ADV-94 accepted')).toBeNull())
  },
}
export const UndoneByKey: Story = {
  args: { message: 'ADV-94 deleted', action: 'Undo' },
  render: ({ message, onAction }) => (
    <Stack align="center">
      <Button onClick={() => { toast(message, { action: 'Undo', onAction }) }}>Show toast</Button>
      <Input aria-label="Title" />
    </Stack>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Show toast' }))
    await screen.findByText('ADV-94 deleted')
    c.getByRole('textbox', { name: 'Title' }).focus()
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(args.onAction, 'a text field keeps the key').not.toHaveBeenCalled()
    c.getByRole('button', { name: 'Show toast' }).focus()
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(args.onAction).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByText('ADV-94 deleted')).toBeNull())
    await userEvent.keyboard('{Control>}z{/Control}')
    await expect(args.onAction).toHaveBeenCalledTimes(1)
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
  render: () => <Button icon="copy" onClick={() => copyWithToast('ADV-1', 'ID copied')}>Copy ID</Button>,
  play: async ({ canvasElement }) => {
    await withTestClipboard(async user => {
      await user.click(within(canvasElement).getByRole('button', { name: 'Copy ID' }))
      await waitFor(() => expect(screen.getByText('ID copied')).toBeVisible())
      await expect(await navigator.clipboard.readText()).toBe('ADV-1')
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
        <Button onClick={() => toast('ADV-94 created')}>Create</Button>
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
    await expect(await screen.findByText('ADV-94 created')).toBeInTheDocument()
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

const LONG_TITLE = 'Kế hoạch mở cửa các điểm bán hàng tại khu vực phía Nam trong dịp Tết Nguyên đán và lịch trực của từng cửa hàng'
const LONG_WORDS = `“${LONG_TITLE}” wasn’t saved. This document is too large to save. Shorten the text or move some sections to another document, then try again.`
const SHORT_WORDS = 'Your edit wasn’t saved'
const TWO_LINES = 'CL-17 accepted into Northwind Holdings compliance'
const LONG_FILE = `${'quarterly-report-'.repeat(6)}final.pdf could not be read.`
const DISCARD = 'Discard changes'

const atRest = (...messages: [string, ToastOptions][]) => function AtRest() {
  useEffect(() => {
    for (const [message, options] of messages) toast(message, { ...options, duration: 600000, replaceKey: message })
  }, [])
  return <Text tone="muted">A message fits a phone.</Text>
}

const parts = async (message: string) => {
  const words = await screen.findByText(message)
  const card = words.closest<HTMLElement>('.toast')!
  await waitFor(() => expect(card.getAnimations(), 'the message has come to rest').toHaveLength(0))
  return { words, card, close: within(card).getByRole('button', { name: 'Dismiss notification' }) }
}

const making = 'Making the file…'
const replaceKey = 'download'

function MakingFile() {
  useEffect(() => {
    toast(making, { tone: 'running', replaceKey })
  }, [])
  return (
    <Stack align="center">
      <Button onClick={() => toast('File ready', { replaceKey })}>Finish</Button>
      <Button onClick={() => toast('Couldn’t make the file', { replaceKey, tone: 'error' })}>Fail</Button>
    </Stack>
  )
}

export const Running: Story = {
  render: MakingFile,
  play: async () => {
    const { card } = await parts(making)
    await expect(card.querySelector('.spin-atom')).toBeVisible()
    await expect(within(card).queryByRole('status')).toBeNull()
    toast('Saved')
    await screen.findByText('Saved')
    await expect(card).toBeVisible()
    toast(making, { tone: 'running', replaceKey })
    await parts(making)
    await expect(screen.getByText('Saved')).toBeVisible()
    await waitFor(() => expect(screen.queryByText('Saved')).toBeNull(), { timeout: 8000 })
    await expect(screen.getByText(making)).toBeVisible()
  },
}

const outcome = (button: string, message: string, tone: string): Story => ({
  render: MakingFile,
  play: async ({ canvasElement }) => {
    const start = await parts(making)
    const width = start.card.firstElementChild!.getBoundingClientRect().width
    await userEvent.click(within(canvasElement).getByRole('button', { name: button }))
    const { card } = await parts(message)
    await expect(cards()).toHaveLength(1)
    await expect(card).toHaveAttribute('data-tone', tone)
    await expect(card.querySelector('.toast-mark .ico')).toBeVisible()
    await expect(card.firstElementChild!.getBoundingClientRect().width).toBe(width)
  },
})

export const Finished = outcome('Finish', 'File ready', 'success')
export const Failed = outcome('Fail', 'Couldn’t make the file', 'error')

const inRoom = async (card: HTMLElement, width: number, check: () => Promise<void>) => {
  const stack = card.closest<HTMLElement>('.toasts')!
  stack.style.setProperty('--toast-room', width + 'px')
  try {
    await expect(card.getBoundingClientRect().width).toBe(Math.min(360, width - 32))
    await check()
  } finally {
    stack.style.removeProperty('--toast-room')
  }
}

const heightBeside = (words: HTMLElement, button: HTMLElement, close: HTMLElement) => {
  const gaps = 24
  const probe = document.createElement('div')
  probe.textContent = words.textContent
  probe.style.font = getComputedStyle(words).font
  probe.style.overflowWrap = 'anywhere'
  probe.style.width = close.getBoundingClientRect().left - words.getBoundingClientRect().left - button.getBoundingClientRect().width - gaps + 'px'
  document.body.append(probe)
  const { height } = probe.getBoundingClientRect()
  probe.remove()
  return height + 16
}

const staysInside = async (card: HTMLElement) => {
  await expect(card.scrollWidth, 'nothing runs out of the message').toBeLessThanOrEqual(card.clientWidth)
  const box = card.getBoundingClientRect()
  for (const button of within(card).getAllByRole('button')) {
    const { left, right, top, bottom } = button.getBoundingClientRect()
    await expect(left >= box.left && right <= box.right && top >= box.top && bottom <= box.bottom, `${button.textContent || 'the close button'} is inside the message`).toBe(true)
  }
}

const closesAtTheCorner = async (card: HTMLElement, close: HTMLElement) => {
  const box = card.getBoundingClientRect()
  const { top, right } = close.getBoundingClientRect()
  await expect(Math.round(top - box.top), 'the close button is at the top').toBe(8)
  await expect(Math.round(box.right - right), 'the close button is at the right').toBe(8)
}

const buttonBelow = async (words: HTMLElement, button: HTMLElement) => {
  await expect(words.getBoundingClientRect().width, 'the words take the full width').toBeGreaterThanOrEqual(200)
  await expect(button.getBoundingClientRect().top, 'the button is under the words').toBeGreaterThanOrEqual(words.getBoundingClientRect().bottom)
}

const buttonBeside = async (words: HTMLElement, button: HTMLElement) => {
  await expect(words.getBoundingClientRect().right, 'the words end before the button').toBeLessThanOrEqual(button.getBoundingClientRect().left)
  await expect(button.getBoundingClientRect().top, 'the button is beside the words').toBeLessThan(words.getBoundingClientRect().bottom)
}

export const LongWordsWithButton: Story = {
  name: 'Long words, button on its own row',
  parameters: { controls: { disable: true }, docs: { description: { story: 'When the words need more than about two lines beside the button, the button moves to its own row and the words take the full width.' } } },
  render: atRest([LONG_WORDS, { tone: 'error', action: DISCARD }]),
  play: async () => {
    const { words, card, close } = await parts(LONG_WORDS)
    const button = within(card).getByRole('button', { name: DISCARD })
    for (const width of [320, 390]) {
      await inRoom(card, width, async () => {
        await buttonBelow(words, button)
        await closesAtTheCorner(card, close)
        await staysInside(card)
        if (width === 320) await expect(card.getBoundingClientRect().height, 'the message is at most half as high as with the button beside the words').toBeLessThanOrEqual(heightBeside(words, button, close) / 2)
      })
    }
    button.focus()
    await userEvent.tab()
    await expect(close).toHaveFocus()
  },
}

export const ShortWordsWithButton: Story = {
  name: 'Short words, one row',
  parameters: { controls: { disable: true } },
  render: atRest([SHORT_WORDS, { tone: 'error', action: DISCARD }]),
  play: async () => {
    const { words, card, close } = await parts(SHORT_WORDS)
    const button = within(card).getByRole('button', { name: DISCARD })
    for (const width of [390, 1000]) {
      await inRoom(card, width, async () => {
        await buttonBeside(words, button)
        await closesAtTheCorner(card, close)
        await expect(card.getBoundingClientRect().height, 'the message is one row high').toBe(40)
      })
    }
  },
}

export const TwoLinesWithButton: Story = {
  name: 'Two lines, button beside the words',
  parameters: { controls: { disable: true } },
  render: atRest([TWO_LINES, { action: 'View' }]),
  play: async () => {
    const { words, card } = await parts(TWO_LINES)
    const button = within(card).getByRole('button', { name: 'View' })
    await inRoom(card, 390, () => buttonBeside(words, button))
  },
}

export const SeveralOnAPhone: Story = {
  name: 'Several messages on a phone',
  parameters: { controls: { disable: true } },
  render: atRest([LONG_WORDS, { tone: 'error', action: DISCARD }], [LONG_FILE, { tone: 'error' }], ['ADV-94 created', { action: 'View' }]),
  play: async () => {
    const all = [await parts(LONG_WORDS), await parts(LONG_FILE), await parts('ADV-94 created')]
    const [long, file, short] = all as [typeof all[0], typeof all[0], typeof all[0]]
    const everyCardFits = async () => {
      for (const { card, words } of all) {
        await staysInside(card)
        await expect(words.scrollWidth, 'a long word breaks').toBeLessThanOrEqual(words.clientWidth)
      }
    }
    await inRoom(long.card, 320, async () => {
      await everyCardFits()
      await buttonBelow(long.words, within(long.card).getByRole('button', { name: DISCARD }))
      await buttonBeside(short.words, within(short.card).getByRole('button', { name: 'View' }))
      await expect(file.words.getBoundingClientRect().width, 'words without a button take the full width').toBeGreaterThanOrEqual(200)
      const boxes = all.map(({ card }) => card.getBoundingClientRect())
      await expect(boxes[0]!.bottom).toBeLessThanOrEqual(boxes[1]!.top)
      await expect(boxes[1]!.bottom).toBeLessThanOrEqual(boxes[2]!.top)
      const stack = long.card.closest<HTMLElement>('.toasts')!
      stack.style.setProperty('--text-sm', '19.5px')
      stack.style.setProperty('--text-xs', '18px')
      try {
        await everyCardFits()
        await buttonBelow(long.words, within(long.card).getByRole('button', { name: DISCARD }))
      } finally {
        stack.style.removeProperty('--text-sm')
        stack.style.removeProperty('--text-xs')
      }
    })
  },
}

export const DialogActions: Story = {
  name: 'Tab reaches both notices and Undo returns focus to the dialog',
  render: function Notices() {
    const [rows, setRows] = useState(['First row', 'Second row'])
    const menu = usePopover()
    const remove = () => {
      setRows([])
      for (const row of rows) {
        toast(`${row} removed`, { action: 'Undo', onAction: () => setRows(current => [...current, row]), duration: 6000 })
      }
    }
    return (
      <Stack align="center">
        <Text>Rows are edited in the dialog</Text>
        <Dialog title="Rows">
          {rows.map(row => <Text key={row}>{row}</Text>)}
          {rows.length > 0 && <Button onClick={remove}>Remove rows</Button>}
          <Button ref={menu.ref} onClick={menu.toggle}>Options</Button>
          {menu.open && <Menu anchor={menu.anchor} onClose={menu.close} items={[{ id: 'add', label: 'Add row' }]} />}
          <Button onClick={() => setRows(['First row', 'Second row'])}>Reset rows</Button>
        </Dialog>
      </Stack>
    )
  },
  play: async () => {
    const dialog = await screen.findByRole('dialog', { name: 'Rows' })
    const close = within(dialog).getByRole('button', { name: 'Close' })
    const options = within(dialog).getByRole('button', { name: 'Options' })
    const reset = within(dialog).getByRole('button', { name: 'Reset rows' })
    await expect(within(dialog).getByRole('button', { name: 'Remove rows' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const undo = await screen.findAllByRole('button', { name: 'Undo' })
    const dismiss = screen.getAllByRole('button', { name: 'Dismiss notification' })
    await userEvent.tab()
    await expect(close).toHaveFocus()
    await userEvent.tab()
    await expect(options).toHaveFocus()
    const round = [options, reset, undo[0], dismiss[0], undo[1], dismiss[1], close]
    for (const button of round.slice(1)) {
      await userEvent.tab()
      await expect(button).toHaveFocus()
    }
    for (const button of round.toReversed().slice(1)) {
      await userEvent.tab({ shift: true })
      await expect(button).toHaveFocus()
    }
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(screen.getByRole('menu')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    await expect(options).toHaveFocus()
    await userEvent.tab()
    await expect(reset).toHaveFocus()
    await userEvent.tab()
    await expect(undo[0]).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await expect(dialog).toHaveFocus()
    await expect(within(dialog).getByText('First row')).toBeVisible()
    await expect(screen.getByText('Second row removed')).toBeVisible()
    await waitFor(() => expect(screen.queryByText('Second row removed')).toBeNull(), { timeout: 8000 })
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { expectMotion } from '../../testing/motion.ts'
import { HoverCard } from './HoverCard.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Stack, Inline } from '../../components/primitives/Stack/Stack.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { StatusIcon } from '../../components/data-display/Status/Status.tsx'
import { Badge } from '../../components/data-display/Badge/Badge.tsx'

const meta = {
  title: 'Molecules/Overlays/Hover card',
  id: 'overlays-hovercard',
  component: HoverCard,
  parameters: { docs: { description: { component: 'Preview a record on hover or keyboard focus (a click does not open it). Escape dismisses the description. Use Popover when a preview needs interactive controls.' } } },
  args: { side: 'bottom', align: 'start', gap: 6, width: 280, openDelay: 60, closeDelay: 120, disabled: false },
  argTypes: {
    side: { control: 'select', options: ['bottom', 'top', 'right'] },
    align: { control: 'select', options: ['start', 'end'] },
    width: { control: { type: 'range', min: 200, max: 440, step: 20 } },
    openDelay: { control: { type: 'number', min: 0, max: 800, step: 20 } },
    closeDelay: { control: { type: 'number', min: 0, max: 800, step: 20 } },
  },
} satisfies Meta<typeof HoverCard>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {
  render: args => (
    <HoverCard {...args}
      content={
        <Stack gap={2}>
          <Inline gap={2}>
            <StatusIcon status="in-review" />
            <Text variant="card-id" tone="muted">ADV-1</Text>
            <Badge size="sm" tone="neutral">In review</Badge>
          </Inline>
          <Text size="sm" weight="medium" tone="heading">Draft the client tax alert</Text>
          <Text size="xs" tone="muted">Send the 2026 tax finalisation alert to 248 active clients on Jan 15.</Text>
        </Stack>
      }
    >
      <Button href="./?path=/story/pages--issue" target="_top">ADV-1</Button>
    </HoverCard>
  ),
}

export const Dismiss: Story = {
  render: Playground.render,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const btn = c.getByRole('link', { name: 'ADV-1' })
    await userEvent.hover(btn)
    const body = within(document.body)
    await expect(await body.findByRole('tooltip')).toHaveTextContent('Draft the client tax alert')
    await userEvent.unhover(btn)
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument())
    await userEvent.tab()
    await expect(btn).toHaveFocus()
    await waitFor(() => expect(btn).toHaveAccessibleDescription(/Draft the client tax alert/))
    await userEvent.keyboard('{Escape}')
    await expect(btn).toHaveFocus()
    await expect(btn).not.toHaveAttribute('aria-describedby')
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
  },
}

const ROWS = [
  { id: 'ADV-1', title: 'Draft the client tax alert' },
  { id: 'ADV-82', title: 'Review the client FAQ' },
  { id: 'FIN-32', title: 'Follow up on invoice 1042' },
]
const frame = () => new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))

function List() {
  return (
    <Stack gap={1} style={{ width: 240 }}>
      {ROWS.map(r => (
        <HoverCard key={r.id} side="right" openDelay={600} content={<Text size="sm" tone="heading">{r.title}</Text>}>
          <Button kind="ghost" href={'#' + r.id}>{r.id}</Button>
        </HoverCard>
      ))}
    </Stack>
  )
}

export const MovingAlongAList: Story = {
  name: 'Moving along a list',
  parameters: { controls: { disable: true } },
  render: () => <List />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const body = within(document.body)
    const [first, second, third] = ROWS.map(r => c.getByRole('link', { name: r.id })) as [HTMLElement, HTMLElement, HTMLElement]
    await userEvent.hover(first)
    await expect(await body.findByRole('tooltip', {}, { timeout: 1500 })).toHaveTextContent('Draft the client tax alert')
    await userEvent.unhover(first)
    await userEvent.hover(second)
    await frame()
    await expect(body.getAllByRole('tooltip')).toHaveLength(1)
    await expect(body.getByRole('tooltip')).toHaveTextContent('Review the client FAQ')
    await expect(body.getByRole('tooltip')).toHaveAttribute('data-instant')
    await userEvent.unhover(second)
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument())
    await new Promise(ok => setTimeout(ok, 400))
    await userEvent.hover(third)
    await new Promise(ok => setTimeout(ok, 300))
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.unhover(third)
  },
}

export const KeysMoveWithoutCards: Story = {
  name: 'j and k move without cards',
  parameters: { controls: { disable: true } },
  render: () => <List />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const body = within(document.body)
    const [first, second] = ROWS.map(r => c.getByRole('link', { name: r.id })) as [HTMLElement, HTMLElement, HTMLElement]
    first.focus()
    await userEvent.keyboard('j')
    second.focus()
    await new Promise(ok => setTimeout(ok, 700))
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.keyboard('{ArrowUp}')
    first.focus()
    await new Promise(ok => setTimeout(ok, 700))
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.tab()
    await expect(second).toHaveFocus()
    await frame()
    await expect(body.getByRole('tooltip')).toHaveTextContent('Review the client FAQ')
  },
}

export const PressCloses: Story = {
  name: 'Pressing the trigger closes it',
  parameters: { controls: { disable: true } },
  render: () => <List />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const body = within(document.body)
    const [first, second] = ROWS.map(r => c.getByRole('link', { name: r.id })) as [HTMLElement, HTMLElement, HTMLElement]
    await userEvent.hover(first)
    await new Promise(ok => setTimeout(ok, 700))
    await expect(body.getByRole('tooltip')).toHaveTextContent('Draft the client tax alert')
    await userEvent.pointer({ keys: '[MouseLeft>]', target: first })
    await frame()
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.pointer({ keys: '[/MouseLeft]', target: first })
    await new Promise(ok => setTimeout(ok, 700))
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await userEvent.unhover(first)
    await userEvent.hover(second)
    await new Promise(ok => setTimeout(ok, 300))
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await new Promise(ok => setTimeout(ok, 400))
    await expect(body.getByRole('tooltip')).toHaveTextContent('Review the client FAQ')
    await userEvent.unhover(second)
  },
}

const at = (el: HTMLElement, type: string, dx = 0) => {
  const r = el.getBoundingClientRect()
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerType: 'mouse', clientX: r.left + 8 + dx, clientY: r.top + 8 }))
}
const pause = (ms: number) => new Promise(done => setTimeout(done, ms))

export const StillPointerOpensNothing: Story = {
  name: 'A trigger that moves under a still pointer opens nothing',
  render: Playground.render,
  play: async ({ canvasElement, args }) => {
    const btn = within(canvasElement).getByRole('link', { name: 'ADV-1' })
    const body = within(document.body)
    at(btn, 'pointerover')
    at(btn, 'pointerenter')
    await pause(args.openDelay! * 5)
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    const start = performance.now()
    at(btn, 'pointermove', 1)
    await expect(await body.findByRole('tooltip')).toHaveTextContent('Draft the client tax alert')
    await expect(performance.now() - start).toBeGreaterThanOrEqual(args.openDelay!)
    at(btn, 'pointerout')
    at(btn, 'pointerleave')
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument())
  },
}

const ghosts = () => [...document.getElementsByClassName('exit-ghost')]

export const LeavesWithAFade: Story = {
  name: 'Leaving fades the card out',
  parameters: { controls: { disable: true } },
  render: () => <List />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const body = within(document.body)
    const [first] = ROWS.map(r => c.getByRole('link', { name: r.id })) as [HTMLElement, HTMLElement, HTMLElement]
    await userEvent.hover(first)
    await waitFor(() => expect(body.getByRole('tooltip')).toBeVisible(), { timeout: 1500 })
    await userEvent.unhover(first)
    await waitFor(() => expect(body.queryByRole('tooltip')).not.toBeInTheDocument())
    const [ghost] = ghosts()
    await expect(ghost).toHaveAttribute('aria-hidden', 'true')
    await expectMotion(ghost!, { property: 'opacity', duration: '--duration-fast', easing: '--ease-out' })
    await waitFor(() => expect(ghosts()).toEqual([]))
  },
}

export const HandoffLeavesNoGhost: Story = {
  name: 'Moving on or pressing leaves no fading copy',
  parameters: { controls: { disable: true } },
  render: () => <List />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const body = within(document.body)
    const [first, second] = ROWS.map(r => c.getByRole('link', { name: r.id })) as [HTMLElement, HTMLElement, HTMLElement]
    await userEvent.hover(first)
    await waitFor(() => expect(body.getByRole('tooltip')).toHaveTextContent('Draft the client tax alert'), { timeout: 1500 })
    await userEvent.unhover(first)
    await userEvent.hover(second)
    await waitFor(() => expect(body.getByRole('tooltip')).toHaveTextContent('Review the client FAQ'))
    await expect(ghosts()).toEqual([])
    await userEvent.pointer({ keys: '[MouseLeft>]', target: second })
    await frame()
    await expect(body.queryByRole('tooltip')).not.toBeInTheDocument()
    await expect(ghosts()).toEqual([])
    await userEvent.pointer({ keys: '[/MouseLeft]', target: second })
  },
}

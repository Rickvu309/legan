import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { SplitView, type SplitViewProps } from './SplitView.tsx'
import { Frame } from '../Frame/Frame.tsx'
import { Panel } from '../../layout/Panel/Panel.tsx'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Text } from '../../components/primitives/Text/Text.tsx'
import { Textarea } from '../../components/forms/Input/Input.tsx'
import { useHotkey } from '../../hooks/useHotkey.ts'

type Turn = [string, string]

interface DocumentProps {
  narrow: boolean
  expanded: boolean
  onExpand: () => void
  onClose: () => void
}

interface SplitStoryArgs extends SplitViewProps {
  turns?: Turn[]
  document?: ComponentType<DocumentProps>
}

const TURNS: Turn[] = [
  ['You', 'Write the spring menu plan for the Linden Street cafe.'],
  ['Legan', 'I drafted the plan with three new drinks, the cost per cup and a tasting week before launch. It is open on the right.'],
  ['You', 'Add a section on which supplier delivers the oat milk.'],
  ['Legan', 'Added section 3. Northfield Dairy delivers on Tuesdays and Fridays, so the plan moves the tasting to a Wednesday.'],
]
const LONG = Array.from({ length: 12 }, (_, round) => TURNS.map(([who, text]): Turn => [who, round ? `${text} Round ${round + 1}.` : text])).flat()

const SECTIONS: Array<[string, string]> = [
  ['1. Summary', 'Three drinks join the menu on April 7: a honey lavender latte, a cold brew tonic and a cardamom oat flat white. Each costs under 1.40 per cup to make.'],
  ['2. Cost per cup', 'The honey lavender latte costs 1.32, the cold brew tonic 1.08 and the cardamom flat white 1.36, using March prices from both suppliers.'],
  ['3. Oat milk supplier', 'Northfield Dairy delivers on Tuesdays and Fridays. Orders close two days before each delivery.'],
  ['4. Tasting week', 'Staff taste each drink on the Wednesday before launch and score sweetness, body and finish from one to five.'],
]

function Thread({ turns }: { turns: Turn[] }) {
  return (
    <Panel title="Spring menu plan">
      <div style={{ height: '100%', display: 'flex', flexDirection: 'column' }}>
        <div role="region" aria-label="Conversation" tabIndex={0} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '12px 20px' }}>
          {turns.map(([who, text], i) => (
            <div key={i} style={{ marginBottom: 16 }}>
              <Text as="div" variant="caption" tone="muted">{who}</Text>
              <Text as="p" variant="reading">{text}</Text>
            </div>
          ))}
        </div>
        <div style={{ padding: '6px 20px 12px' }}>
          <Textarea aria-label="Reply" placeholder="Reply to Legan…" bordered rows={2} />
        </div>
      </div>
    </Panel>
  )
}

function Document({ narrow, expanded, onExpand, onClose }: DocumentProps) {
  return (
    <Panel as="aside" aria-label="Document"
      title={narrow ? <Button variant="ghost" size="sm" icon="arrowLeft" onClick={onClose}>Back to chat</Button> : 'Spring menu plan'}
      actions={<>
        {!narrow && <Button variant="ghost" size="sm" onClick={onExpand}>{expanded ? 'Collapse' : 'Expand'}</Button>}
        {!narrow && <Button variant="ghost" size="sm" onClick={onClose}>Close</Button>}
      </>}>
      <div data-split-hold><div style={{ maxWidth: 640, margin: '0 auto', padding: '24px 28px' }}>
        <Text as="h1" variant="title" tone="heading">Spring menu plan</Text>
        {SECTIONS.map(([heading, body]) => (
          <section key={heading} style={{ marginTop: 20 }}>
            <Text as="h2" variant="section" tone="heading">{heading}</Text>
            <Text as="p" variant="reading">{body}</Text>
          </section>
        ))}
      </div></div>
    </Panel>
  )
}

function ScrollingDocument({ expanded, onExpand }: Pick<DocumentProps, 'expanded' | 'onExpand'>) {
  return (
    <Panel as="aside" aria-label="Document" title="Spring menu plan"
      actions={<Button variant="ghost" size="sm" onClick={onExpand}>{expanded ? 'Collapse' : 'Expand'}</Button>}>
      <div style={{ display: 'flex', flexDirection: 'column', height: 360 }}>
        <div data-split-hold style={{ display: 'flex', flexDirection: 'column', flex: 1, minHeight: 0 }}>
          <div role="region" aria-label="Plan" tabIndex={0} style={{ flex: 1, minHeight: 0, overflow: 'auto', padding: '24px 28px' }}>
            {[...SECTIONS, ...SECTIONS].map(([heading, body], i) => (
              <section key={i} style={{ marginTop: 20 }}>
                <Text as="h2" variant="section" tone="heading">{heading}</Text>
                <Text as="p" variant="reading">{body}</Text>
              </section>
            ))}
          </div>
        </div>
      </div>
    </Panel>
  )
}

function SplitDemo({ turns = TURNS, expanded: start = false, document: Pane = Document, ...args }: SplitStoryArgs) {
  const [expanded, setExpanded] = useState(start)
  const [open, setOpen] = useState(true)
  useEffect(() => { setExpanded(start) }, [start])
  useHotkey('escape', () => expanded ? setExpanded(false) : setOpen(false), { enabled: open })
  return (
    <SplitView {...args} expanded={expanded}
      pane={open && (({ narrow }) => (
        <Pane narrow={narrow} expanded={expanded} onExpand={() => setExpanded(!expanded)} onClose={() => setOpen(false)} />
      ))}>
      <Thread turns={turns} />
    </SplitView>
  )
}

function Remountable(args: SplitStoryArgs) {
  const [round, setRound] = useState(0)
  return (
    <div style={{ display: 'flex', flexDirection: 'column', flex: 1, minWidth: 0 }}>
      <div style={{ padding: '8px 8px 0 0' }}><Button size="sm" onClick={() => setRound(round + 1)}>Remount</Button></div>
      <div style={{ display: 'flex', flex: 1, minHeight: 0 }}><SplitDemo key={round} {...args} /></div>
    </div>
  )
}

const forget = () => {
  for (const key of Object.keys(localStorage)) if (key.startsWith('legan.split.story')) localStorage.removeItem(key)
}
const widthOf = (element: Element) => Math.round(element.getBoundingClientRect().width)

const meta = {
  title: 'Templates/Split view',
  id: 'templates-split-view',
  component: SplitView,
  args: { id: 'story', label: 'document', expanded: false, initial: 570, minMain: 420, minPane: 420, narrowBelow: 804 },
  argTypes: {
    id: { control: false, description: 'Storage key for the main column\'s width.' },
    label: { control: 'text', description: 'Names the Pane in the separator\'s label, "Resize document".' },
    expanded: { control: 'boolean', description: 'The Pane fills the view. The main column is hidden but stays mounted, so its scroll and draft survive. The caller owns this state and its Escape key.' },
    initial: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '570' } }, description: 'Main column width on first open and after a double-click on the separator.' },
    minMain: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '420' } }, description: 'Narrowest main column.' },
    minPane: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '420' } }, description: 'Narrowest Pane; the main column stops growing at this point.' },
    narrowBelow: { control: false, table: { type: { summary: 'number' }, defaultValue: { summary: '804' } }, description: 'Below this width of its own the Pane covers the main column.' },
    pane: { control: false, table: { type: { summary: 'ReactNode | ({ narrow, expanded }) => ReactNode' } }, description: 'The Pane, usually a Panel as="aside". A function gets narrow to show Back to chat. Leave it out to show the main column alone. Mark the part that should not reflow with data-split-hold: it keeps its width and right edge while Expand, Collapse or reset runs, then settles once.' },
    children: { control: false, table: { type: { summary: 'ReactNode' } }, description: 'The main column, usually a Panel.' },
  },
  parameters: { layout: 'fullscreen', docs: { description: { component: 'A main column and a Pane side by side. The main column keeps its width (570px to start) and the Pane takes the rest. Drag the edge between them, or focus it and use the arrow keys (Shift for bigger steps), Home and End; double-click to reset. The width is remembered per id and clamped so the main column stays at least 420px and the Pane at least 420px. Expanded, the Pane fills and the main column slides away under it. Below 804px the Pane covers the main column.' } } },
  decorators: [Story => <Frame style={{ height: 640, paddingLeft: 'var(--panel-gutter)' }}><Story /></Frame>],
  beforeEach: forget,
  render: args => <SplitDemo key={args.id} {...args} />,
} satisfies Meta<SplitStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Default: Story = {
  args: { id: 'story-default' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const separator = c.getByRole('separator', { name: 'Resize document' })
    await expect(separator).toHaveAttribute('aria-valuenow', '570')
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(570))
    await waitFor(() => expect(c.getByRole('complementary', { name: 'Document' })).toBeVisible())
  },
}

export const Expanded: Story = {
  args: { id: 'story-expanded', expanded: true },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('separator')).toBeNull()
    await expect(c.getByRole('main', { hidden: true })).not.toBeVisible()
    await waitFor(() => expect(c.getByRole('button', { name: 'Collapse' })).toBeVisible())
  },
}

export const Narrow: Story = {
  args: { id: 'story-narrow' },
  decorators: [Story => <div style={{ display: 'flex', width: 720, maxWidth: '100%' }}><Story /></div>],
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('separator')).toBeNull()
    await waitFor(() => expect(c.getByRole('button', { name: 'Back to chat' })).toBeVisible())
    await expect(c.getByRole('main', { hidden: true })).not.toBeVisible()
    await expect(c.queryByRole('button', { name: 'Expand' })).toBeNull()
  },
}

export const LongThread: Story = {
  name: 'Long thread',
  args: { id: 'story-long', turns: LONG },
  play: async ({ canvasElement }) => {
    const conversation = within(canvasElement).getByRole('region', { name: 'Conversation' })
    await expect(conversation.scrollHeight).toBeGreaterThan(conversation.clientHeight)
  },
}

export const KeyboardResize: Story = {
  name: 'Keyboard resize',
  args: { id: 'story-keys' },
  render: args => <Remountable {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const separator = () => c.getByRole('separator', { name: 'Resize document' })
    await expect(separator()).toHaveAttribute('aria-valuenow', '570')
    separator().focus()
    await userEvent.keyboard('{ArrowLeft}')
    await expect(separator()).toHaveAttribute('aria-valuenow', '562')
    await userEvent.keyboard('{Shift>}{ArrowRight}{/Shift}')
    await expect(separator()).toHaveAttribute('aria-valuenow', '594')
    await userEvent.keyboard('{End}')
    await expect(separator()).toHaveAttribute('aria-valuenow', separator().getAttribute('aria-valuemax'))
    await userEvent.keyboard('{Home}')
    await expect(separator()).toHaveAttribute('aria-valuenow', '420')
    await userEvent.keyboard('{ArrowRight}{ArrowRight}{ArrowRight}')
    await expect(separator()).toHaveAttribute('aria-valuenow', '444')
    await userEvent.click(c.getByRole('button', { name: 'Remount' }))
    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '444'))
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(444))
    fireEvent.doubleClick(separator())
    await waitFor(() => expect(separator()).toHaveAttribute('aria-valuenow', '570'))
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(570))
  },
}

export const ExpandKeepsThread: Story = {
  name: 'Expand keeps the thread',
  args: { id: 'story-expand', turns: LONG },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const mode = () => root(canvasElement).dataset['mode']
    await waitFor(() => expect(mode()).toBe('split'))
    await userEvent.type(await c.findByRole('textbox', { name: 'Reply' }, { timeout: 5000 }), 'Keep the tasting on Wednesday')
    const conversation = c.getByRole('region', { name: 'Conversation' })
    conversation.scrollTop = 240
    await waitFor(() => expect(conversation.scrollTop).toBe(240))
    await userEvent.click(c.getByRole('button', { name: 'Expand' }))
    await waitFor(() => expect(mode()).toBe('expanded'))
    await waitFor(() => expect(c.getByRole('main', { hidden: true })).not.toBeVisible())
    await expect(c.queryByRole('separator')).toBeNull()
    await expect(c.getByDisplayValue('Keep the tasting on Wednesday')).toBeInTheDocument()
    await userEvent.click(c.getByRole('button', { name: 'Collapse' }))
    await waitFor(() => expect(mode()).toBe('split'))
    await waitFor(() => expect(c.getByRole('main')).toBeVisible())
    await expect(await c.findByRole('textbox', { name: 'Reply' }, { timeout: 5000 })).toHaveValue('Keep the tasting on Wednesday')
    await expect(c.getByRole('region', { name: 'Conversation' }).scrollTop).toBe(240)
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(570))
    await userEvent.click(c.getByRole('button', { name: 'Close' }))
    await waitFor(() => expect(c.queryByRole('complementary', { name: 'Document' })).toBeNull())
    await expect(c.queryByRole('separator')).toBeNull()
  },
}

const pane = (canvasElement: HTMLElement) => within(canvasElement).queryByRole('complementary', { name: 'Document', hidden: true })?.closest<HTMLElement>('.split-pane') ?? null
const root = (canvasElement: HTMLElement) => within(canvasElement).getByRole('main', { hidden: true }).closest<HTMLElement>('.split')!
const revealing = (canvasElement: HTMLElement) => pane(canvasElement)!.getAnimations().some(a => (a.effect as KeyframeEffect | null)?.getKeyframes().some(frame => frame['clipPath']))
const widthMoves = (canvasElement: HTMLElement) => root(canvasElement).getAnimations({ subtree: true }).some(a => (a as CSSTransition).transitionProperty === 'width')

const mainBox = (canvasElement: HTMLElement) => within(canvasElement).getByRole('main', { hidden: true }).closest<HTMLElement>('.split-main')!
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1)
const arrived = async (canvasElement: HTMLElement) => {
  const animations = pane(canvasElement)!.getAnimations()
  const finished = Promise.all(animations.map(a => a.finished))
  await waitFor(() => finished, {
    timeout: 3000,
    onTimeout: error => new Error(`Timed out waiting for the document pane animations. Saw ${animations.map(a => a.playState).join(', ')}`, { cause: error }),
  })
}

export const ExpandHoldsPane: Story = {
  name: 'Expand holds the pane content until it settles',
  args: { id: 'story-hold' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const held = within(c.getByRole('complementary', { name: 'Document' })).getByRole('heading', { level: 1, name: 'Spring menu plan' }).closest<HTMLElement>('[data-split-hold]')!
    await arrived(canvasElement)
    const before = held.getBoundingClientRect()
    const thread = mainBox(canvasElement).getBoundingClientRect()
    await userEvent.click(c.getByRole('button', { name: 'Expand' }))
    await expect(root(canvasElement).dataset['moving']).toBe('true')
    near(held.getBoundingClientRect().width, before.width)
    near(held.getBoundingClientRect().right, before.right)
    near(mainBox(canvasElement).getBoundingClientRect().width, thread.width)
    await expect(getComputedStyle(mainBox(canvasElement)).visibility).toBe('visible')
    await expect(revealing(canvasElement)).toBe(true)
    await expect(widthMoves(canvasElement)).toBe(false)
    await waitFor(() => expect(root(canvasElement).dataset['moving']).toBeUndefined())
    await expect(held.getAnimations()).toHaveLength(0)
    await waitFor(() => expect(held.getBoundingClientRect().width).toBeGreaterThan(before.width))
  },
}

export const ExpandReplaysWhenSeeked: Story = {
  name: 'Expand draws the same first frame when seeked after it settles',
  args: { id: 'story-seek' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const held = within(c.getByRole('complementary', { name: 'Document' })).getByRole('heading', { level: 1, name: 'Spring menu plan' }).closest<HTMLElement>('[data-split-hold]')!
    await arrived(canvasElement)
    const before = held.getBoundingClientRect()
    const thread = mainBox(canvasElement).getBoundingClientRect()
    await userEvent.click(c.getByRole('button', { name: 'Expand' }))
    const moves = root(canvasElement).getAnimations({ subtree: true })
    await expect(moves.length).toBeGreaterThan(2)
    for (const move of moves) move.finish()
    await waitFor(() => expect(root(canvasElement).dataset['moving']).toBeUndefined())
    for (const move of moves) move.currentTime = 0
    try {
      near(mainBox(canvasElement).getBoundingClientRect().width, thread.width)
      await expect(getComputedStyle(mainBox(canvasElement)).visibility).toBe('visible')
      await expect(getComputedStyle(mainBox(canvasElement)).opacity).toBe('1')
      near(held.getBoundingClientRect().width, before.width)
      near(held.getBoundingClientRect().right, before.right)
      await expect(getComputedStyle(held).opacity).toBe('1')
    } finally {
      for (const move of moves) move.cancel()
    }
  },
}

export const ExpandKeepsPaneScroll: Story = {
  name: 'Expand keeps where the held content is scrolled',
  args: { id: 'story-scroll' },
  render: args => <SplitDemo key={args.id} {...args} document={ScrollingDocument} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await arrived(canvasElement)
    const plan = c.getByRole('region', { name: 'Plan' })
    plan.scrollTop = 200
    await waitFor(() => expect(plan.scrollTop).toBe(200))
    const height = plan.getBoundingClientRect().height
    await userEvent.click(c.getByRole('button', { name: 'Expand' }))
    await expect(root(canvasElement).dataset['moving']).toBe('true')
    near(plan.getBoundingClientRect().height, height)
    await expect(plan.scrollTop).toBe(200)
    await waitFor(() => expect(root(canvasElement).dataset['moving']).toBeUndefined())
    await expect(plan.scrollTop).toBeGreaterThan(0)
  },
}

export const CollapseHoldsPane: Story = {
  name: 'Collapse lays the pane content out once, then holds it',
  args: { id: 'story-collapse' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const held = () => within(c.getByRole('complementary', { name: 'Document' })).getByRole('heading', { level: 1, name: 'Spring menu plan' }).closest<HTMLElement>('[data-split-hold]')!
    await arrived(canvasElement)
    const split = held().getBoundingClientRect()
    await userEvent.click(c.getByRole('button', { name: 'Expand' }))
    await waitFor(() => expect(root(canvasElement).dataset['moving']).toBeUndefined())
    const wide = pane(canvasElement)!.getBoundingClientRect()
    await userEvent.click(c.getByRole('button', { name: 'Collapse' }))
    await expect(root(canvasElement).dataset['moving']).toBe('true')
    near(pane(canvasElement)!.getBoundingClientRect().left, wide.left)
    near(pane(canvasElement)!.getBoundingClientRect().width, wide.width)
    near(held().getBoundingClientRect().width, split.width)
    near(held().getBoundingClientRect().right, split.right)
    await expect(revealing(canvasElement)).toBe(true)
    await expect(widthMoves(canvasElement)).toBe(false)
    await waitFor(() => expect(root(canvasElement).dataset['moving']).toBeUndefined())
    near(held().getBoundingClientRect().width, split.width)
    await expect(held().getAnimations()).toHaveLength(0)
  },
}

export const CloseExit: Story = {
  name: 'Close plays its exit',
  args: { id: 'story-exit' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(getComputedStyle(pane(canvasElement)!).animationName).toBe('split-pane-in'))
    await userEvent.click(c.getByRole('button', { name: 'Close' }))
    const leaving = pane(canvasElement)!
    await expect(leaving).toHaveAttribute('data-leaving')
    await expect(leaving).toHaveAttribute('inert')
    await expect(getComputedStyle(leaving).animationName).toBe('split-pane-out')
    await expect(root(canvasElement)).toHaveAttribute('data-mode', 'single')
    await waitFor(() => expect(pane(canvasElement)).toBeNull())
  },
}

export const DragFollowsPointer: Story = {
  name: 'Drag follows the pointer',
  args: { id: 'story-drag' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const separator = c.getByRole('separator')
    const main = c.getByRole('main').closest('.split-main')!
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(570))
    const { left, top } = separator.getBoundingClientRect()
    fireEvent.pointerDown(separator, { button: 0, pointerId: 1, clientX: left, clientY: top + 40 })
    fireEvent.pointerMove(separator, { pointerId: 1, clientX: left - 50, clientY: top + 40 })
    await expect(root(canvasElement)).not.toHaveAttribute('data-moving')
    await expect(getComputedStyle(main).transitionDuration).toBe('0s')
    await expect(widthOf(c.getByRole('main'))).toBe(520)
    fireEvent.pointerUp(separator, { pointerId: 1, clientX: left - 50, clientY: top + 40 })
    await waitFor(() => expect(separator).toHaveAttribute('aria-valuenow', '520'))
    fireEvent.doubleClick(separator)
    await waitFor(() => expect(root(canvasElement)).toHaveAttribute('data-moving'))
    await waitFor(() => expect(widthOf(c.getByRole('main'))).toBe(570))
    await waitFor(() => expect(root(canvasElement)).not.toHaveAttribute('data-moving'))
  },
}

export const ReducedMotion: Story = {
  name: 'Reduced motion expands and closes at once',
  args: { id: 'story-reduced' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const real = window.matchMedia
    window.matchMedia = query => ({ ...real.call(window, query), matches: query.includes('prefers-reduced-motion') || real.call(window, query).matches })
    try {
      await userEvent.click(c.getByRole('button', { name: 'Expand' }))
      await waitFor(() => expect(root(canvasElement).dataset['mode']).toBe('expanded'))
      await expect(root(canvasElement).dataset['moving']).toBeUndefined()
      await userEvent.click(c.getByRole('button', { name: 'Collapse' }))
      await waitFor(() => expect(root(canvasElement).dataset['mode']).toBe('split'))
      await expect(root(canvasElement).dataset['moving']).toBeUndefined()
      await userEvent.click(c.getByRole('button', { name: 'Close' }))
      await expect(pane(canvasElement)).toBeNull()
    } finally {
      window.matchMedia = real
    }
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { useState, type CSSProperties } from 'react'
import { useHotkey } from '../../hooks/useHotkey.ts'
import { useCut, useCutTip } from '../../hooks/useCut.ts'
import { Stack } from '../../components/primitives/Stack/Stack.tsx'
import { IssueList } from '../../docs/IssueList.tsx'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../components/actions/Button/Button.tsx'
import { Input } from '../../components/forms/Input/Input.tsx'
import { Dialog } from '../Dialog/Dialog.tsx'
import { Tooltip, type TooltipProps } from './Tooltip.tsx'
import { ResourceLink } from '../../components/data-display/ResourceLink/ResourceLink.tsx'

interface TooltipStoryArgs extends TooltipProps {
  keys?: string
  onFilter?: () => void
  onOther?: () => void
  onRemove?: () => void
}

function FilterButton({ keys, ...args }: TooltipStoryArgs) {
  const [mine, setMine] = useState(false)
  const toggle = () => setMine(value => !value)
  useHotkey(keys?.toLowerCase() || '', toggle, { enabled: !!keys })
  return (
    <Stack align="center">
      <Tooltip {...args} keys={keys}>
        <Button icon="filter" aria-pressed={mine} onClick={toggle}>Assigned to me</Button>
      </Tooltip>
      <IssueList mine={mine} />
    </Stack>
  )
}

const meta = {
  title: 'Molecules/Overlays/Tooltip',
  id: 'overlays-tooltip',
  component: Tooltip,
  args: { label: 'Filter', keys: 'F', side: 'bottom' },
  argTypes: { side: { control: 'inline-radio', options: ['bottom', 'top', 'right'] } },
  render: args => <FilterButton {...args} />,
  parameters: { docs: { description: { component: 'Waits 0.5s, then neighbours open at once. Hidden after a click until the pointer leaves.' } } },
  decorators: [Story => <div style={{ paddingBlock: 48 }}><Story /></div>],
} satisfies Meta<TooltipStoryArgs>

export default meta

type Story = StoryObj<typeof meta>

export const Playground: Story = {}

export const Keyboard: Story = {
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await expect(trigger).toHaveAccessibleDescription('Filter F')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await expect(trigger).toHaveFocus()
    await userEvent.keyboard('f')
    await waitFor(() => expect(trigger).toHaveAttribute('aria-pressed', 'true'))
    await expect(within(canvasElement).queryByText('Review pricing')).toBeNull()
    await userEvent.click(trigger)
    await expect(trigger).toHaveAttribute('aria-pressed', 'false')
    await expect(within(canvasElement).getByText('Review pricing')).toBeVisible()
  },
}

export const ReturnedFocus: Story = {
  name: 'Focus put back stays quiet, Tab shows it',
  parameters: { controls: { disable: true } },
  play: async ({ canvasElement }) => {
    const trigger = within(canvasElement).getByRole('button', { name: 'Assigned to me' })
    await userEvent.tab()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
    await userEvent.keyboard('{Escape}')
    await expect(screen.queryByRole('tooltip')).toBeNull()
    trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
    trigger.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
    await new Promise(ok => setTimeout(ok, 600))
    await expect(screen.queryByRole('tooltip')).toBeNull()
    await userEvent.tab()
    await userEvent.tab({ shift: true })
    await expect(trigger).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Filter')
  },
}

const LINES = Array.from({ length: 40 }, (_, i) => 'Streamed line ' + (i + 1))

export const ScrollElsewhere: Story = {
  name: 'Scroll elsewhere keeps it open',
  parameters: { controls: { disable: true } },
  render: () => (
    <Stack gap={3} style={{ maxWidth: 320 }}>
      <div role="log" aria-label="Answer" tabIndex={0} style={{ height: 120, overflow: 'auto' }}>
        {LINES.map(line => <p key={line}>{line}</p>)}
      </div>
      <div role="region" aria-label="Controls" style={{ height: 60, overflow: 'auto' }}>
        <div style={{ height: 120 }}>
          <Tooltip label="Stop responding"><Button icon="close">Stop</Button></Tooltip>
        </div>
      </div>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const log = c.getByRole('log', { name: 'Answer' })
    await userEvent.tab()
    await userEvent.tab()
    await expect(c.getByRole('button', { name: 'Stop' })).toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop responding')
    log.scrollTop += 10
    log.dispatchEvent(new Event('scroll'))
    const painted = new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    await waitFor(() => painted, {
      timeout: 3000,
      onTimeout: () => new Error(`Timed out waiting for two frames after scrolling the answer. Saw scrollTop ${log.scrollTop}`),
    })
    await expect(screen.getByRole('tooltip')).toHaveTextContent('Stop responding')
    const controls = c.getByRole('region', { name: 'Controls' })
    controls.scrollTop += 10
    controls.dispatchEvent(new Event('scroll'))
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
  },
}

export const ScrollThatMovesNothing: Story = {
  name: 'A scroll that leaves its button in place keeps it open, one that moves the button closes it',
  parameters: { controls: { disable: true } },
  render: () => (
    <div role="region" aria-label="Controls" style={{ height: 60, overflow: 'auto' }}>
      <div style={{ height: 120 }}>
        <Tooltip label="Stop responding"><Button icon="close">Stop</Button></Tooltip>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const controls = c.getByRole('region', { name: 'Controls' })
    await userEvent.hover(c.getByRole('button', { name: 'Stop' }))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Stop responding'), { timeout: 2000 })
    controls.dispatchEvent(new Event('scroll'))
    await pause(300)
    await expect(screen.getByRole('tooltip'), 'the button has not moved').toHaveTextContent('Stop responding')
    controls.scrollTop += 10
    await waitFor(() => expect(screen.queryByRole('tooltip'), 'the button has moved').toBeNull())
  },
}

export const LeftAndEnteredAtOnce: Story = {
  name: 'A pointer that leaves and comes back at once gets the tooltip again',
  parameters: { controls: { disable: true } },
  render: () => <Tooltip label="Stop responding"><Button icon="close">Stop</Button></Tooltip>,
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', { name: 'Stop' })
    await userEvent.hover(button)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Stop responding'), { timeout: 2000 })
    button.dispatchEvent(new MouseEvent('mouseout', { bubbles: true, relatedTarget: document.body }))
    button.dispatchEvent(new MouseEvent('mouseover', { bubbles: true, relatedTarget: document.body }))
    await pause(300)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Stop responding'))
  },
}

const dialogArrived = async (name: string) => {
  const dialog = await screen.findByRole('dialog', { name })
  const animations = dialog.closest('.scrim')!.getAnimations({ subtree: true })
  const finished = Promise.all(animations.map(a => a.finished))
  await waitFor(() => finished, {
    timeout: 3000,
    onTimeout: error => new Error(`Timed out waiting for the ${name} dialog animations. Saw ${animations.map(a => a.playState).join(', ')}`, { cause: error }),
  })
  return dialog
}

function BehindDialog() {
  const [open, setOpen] = useState(true)
  return (
    <Stack align="center">
      <Tooltip label="Download as PowerPoint">
        <Button icon="filter">Download</Button>
      </Tooltip>
      {open && (
        <Dialog label="Version history" onClose={() => setOpen(false)}>
          <p>Version 2, saved today.</p>
          <Button onClick={() => setOpen(false)}>Keep</Button>
          <Tooltip label="Restore this version"><Button>Restore</Button></Tooltip>
        </Dialog>
      )}
    </Stack>
  )
}

export const EscapeClosesDialogOverTip: Story = {
  name: 'Escape closes a dialog over a showing tip',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async ({ canvasElement }) => {
    await dialogArrived('Version history')
    await userEvent.hover(within(canvasElement).getByRole('button', { name: 'Download', hidden: true }))
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent('Download as PowerPoint')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}

export const EscapeHidesTipInsideDialogFirst: Story = {
  name: 'Escape hides a tip inside a dialog, then closes the dialog',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async () => {
    const dialog = await dialogArrived('Version history')
    const restore = within(dialog).getByRole('button', { name: 'Restore' })
    await waitFor(() => expect(dialog).toContainElement(document.activeElement as HTMLElement | null))
    const buttons = within(dialog).getAllByRole('button')
    for (let i = 0; i < buttons.length; i++) {
      await userEvent.tab()
      if (document.activeElement === restore) break
    }
    await expect(restore, 'Tab reaches Restore within one pass through the Version history buttons').toHaveFocus()
    await expect(await screen.findByRole('tooltip')).toHaveTextContent('Restore this version')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await expect(screen.getByRole('dialog', { name: 'Version history' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
  },
}

export const EscapeClosesDialogUnderPointerTip: Story = {
  name: 'Escape closes a dialog while the pointer rests on a tip inside it',
  parameters: { controls: { disable: true } },
  render: () => <BehindDialog />,
  play: async () => {
    const dialog = await dialogArrived('Version history')
    await userEvent.hover(within(dialog).getByRole('button', { name: 'Restore' }))
    await expect(await screen.findByRole('tooltip', {}, { timeout: 2000 })).toHaveTextContent('Restore this version')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Version history' })).toBeNull())
    await expect(screen.queryByRole('tooltip')).toBeNull()
  },
}

const LONG_NAME = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'
const SHORT_NAME = 'Biên bản'
const FIT_NAME = 'Hợp đồng dịch vụ số 0042'
const nameBox: CSSProperties = { display: 'block', width: 120, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }

interface CutNameProps {
  start: string
  next: string
}

function CutName({ start, next }: CutNameProps) {
  const [name, setName] = useState(start)
  const [ref, cut] = useCut()
  return (
    <Stack align="center">
      <Tooltip label={cut ? name : ''}>
        <Button data-cut={cut}><span ref={ref} style={nameBox}>{name}</span></Button>
      </Tooltip>
      <Button variant="secondary" onClick={() => setName(next)}>Rename</Button>
    </Stack>
  )
}

const pause = (ms: number) => new Promise(done => setTimeout(done, ms))
const named = (canvasElement: HTMLElement) => within(canvasElement).getAllByRole('button')[0]!
const rename = (canvasElement: HTMLElement) => userEvent.click(within(canvasElement).getByRole('button', { name: 'Rename' }))
const tipShown = async (trigger: HTMLElement, text: string) => {
  await userEvent.hover(trigger)
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(text), { timeout: 3000 })
  await userEvent.unhover(trigger)
  await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
}
const noTip = async (trigger: HTMLElement) => {
  await userEvent.hover(trigger)
  await pause(900)
  expect(screen.queryByRole('tooltip')).toBeNull()
  await userEvent.unhover(trigger)
}

export const CutNameRenamedShort: Story = {
  name: 'A cut name renamed to a short one loses its tooltip',
  render: () => <CutName start={LONG_NAME} next={SHORT_NAME} />,
  play: async ({ canvasElement }) => {
    const trigger = named(canvasElement)
    await waitFor(() => expect(trigger).toHaveAttribute('data-cut', 'true'))
    await tipShown(trigger, LONG_NAME)
    await rename(canvasElement)
    await waitFor(() => expect(trigger, 'the short name is not cut').toHaveAttribute('data-cut', 'false'))
    await noTip(trigger)
  },
}

export const CutNameRenamedLong: Story = {
  name: 'A short name renamed to a long one gains a tooltip',
  render: () => <CutName start={SHORT_NAME} next={LONG_NAME} />,
  play: async ({ canvasElement }) => {
    const trigger = named(canvasElement)
    await pause(100)
    expect(trigger).toHaveAttribute('data-cut', 'false')
    await rename(canvasElement)
    await waitFor(() => expect(trigger, 'the long name is cut').toHaveAttribute('data-cut', 'true'))
    await tipShown(trigger, LONG_NAME)
  },
}

function RestedName({ start = LONG_NAME }: { start?: string }) {
  const [name, setName] = useState(start)
  const [ref, tip] = useCutTip<HTMLSpanElement>(name)
  useHotkey('r', () => setName(was => was === LONG_NAME ? SHORT_NAME : LONG_NAME))
  return <Tooltip label={tip}><Button><span ref={ref} style={nameBox}>{name}</span></Button></Tooltip>
}

export const RoomChangesUnderPointer: Story = {
  name: 'A name that gets less or more room under a resting pointer gains or loses its tooltip',
  parameters: { controls: { disable: true } },
  render: () => <RestedName start={FIT_NAME} />,
  play: async ({ canvasElement }) => {
    const name = within(canvasElement).getByText(FIT_NAME)
    name.style.width = 'max-content'
    await userEvent.hover(name)
    await pause(900)
    await expect(screen.queryByRole('tooltip'), 'the whole name shows').toBeNull()
    for (let round = 0; round < 2; round++) {
      name.style.width = '120px'
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(FIT_NAME), { timeout: 2000 })
      name.style.width = 'max-content'
      await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    }
  },
}

export const RenamedUnderPointer: Story = {
  name: 'A name that changes under a resting pointer gains or loses its tooltip',
  parameters: { controls: { disable: true } },
  render: () => <RestedName />,
  play: async ({ canvasElement }) => {
    await userEvent.hover(within(canvasElement).getByText(LONG_NAME))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LONG_NAME), { timeout: 2000 })
    await userEvent.keyboard('r')
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.keyboard('r')
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LONG_NAME), { timeout: 2000 })
  },
}

export const OneAtATime: Story = {
  name: 'A button inside something with a tooltip shows only its own',
  parameters: { controls: { disable: true } },
  render: () => (
    <Tooltip label="Engagement letters">
      <div role="group" aria-label="Letters"><Tooltip label="New letter"><Button icon="plus" aria-label="New" /></Tooltip></div>
    </Tooltip>
  ),
  play: async ({ canvasElement }) => {
    const button = within(canvasElement).getByRole('button', { name: 'New' })
    const onlyItsOwn = async () => {
      await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('New letter'), { timeout: 2000 })
      await pause(700)
      await expect(screen.getByRole('tooltip')).toHaveTextContent('New letter')
    }
    await userEvent.hover(button)
    await onlyItsOwn()
    await userEvent.unhover(button)
    await waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
    await userEvent.tab()
    await expect(button).toHaveFocus()
    await onlyItsOwn()
  },
}

const fitBox: CSSProperties = { display: 'block', width: 'fit-content', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', letterSpacing: '0.13px' }

const fittedName = (label: string) => `${FIT_NAME}, ${label}`

interface FittedProps {
  label: string
}

function Fitted({ label }: FittedProps) {
  const [ref, cut] = useCut()
  return (
    <Tooltip label={cut ? FIT_NAME : ''}>
      <Button aria-label={fittedName(label)} data-cut={cut}><span ref={ref} style={fitBox}>{FIT_NAME}</span></Button>
    </Tooltip>
  )
}

const textWidth = (el: Node) => {
  const range = document.createRange()
  range.selectNodeContents(el)
  return range.getBoundingClientRect().width
}

const fitted = async (canvasElement: HTMLElement, label: string, extra: number | null) => {
  await waitFor(() => document.fonts.ready, {
    timeout: 3000,
    onTimeout: () => new Error(`Timed out waiting for fonts before measuring ${label}. Saw ${document.fonts.status}`),
  })
  const trigger = within(canvasElement).getByRole('button', { name: fittedName(label) })
  const name = trigger.firstElementChild as HTMLElement
  const natural = name.getBoundingClientRect().width
  if (extra != null) name.style.width = natural + extra + 'px'
  await pause(150)
  return { trigger, name, natural }
}

export const CutNameJustOver: Story = {
  name: 'A name 0.8px wider than its box ends in an ellipsis and has a tooltip',
  render: () => <Fitted label="just over" />,
  play: async ({ canvasElement }) => {
    const { trigger, name } = await fitted(canvasElement, 'just over', -0.8)
    expect(textWidth(name) - name.getBoundingClientRect().width, 'the text measures wider than its clipped box').toBeGreaterThan(.5)
    expect(name.scrollWidth - name.clientWidth, 'whole pixels hide most of the overflow').toBeLessThanOrEqual(1)
    await waitFor(() => expect(trigger, 'the name is cut').toHaveAttribute('data-cut', 'true'))
    await tipShown(trigger, FIT_NAME)
  },
}

export const CutNameJustUnder: Story = {
  name: 'A name 0.4px narrower than its box is not cut',
  render: () => <Fitted label="just under" />,
  play: async ({ canvasElement }) => {
    const { trigger } = await fitted(canvasElement, 'just under', .4)
    expect(trigger, 'the name is not cut').toHaveAttribute('data-cut', 'false')
    await noTip(trigger)
  },
}

export const CutNameExactFit: Story = {
  name: 'A name whose box fits its fractional width exactly is not cut',
  render: () => <Fitted label="exact fit" />,
  play: async ({ canvasElement }) => {
    const { trigger, natural } = await fitted(canvasElement, 'exact fit', null)
    expect(natural % 1, 'the text width is fractional').not.toBe(0)
    expect(trigger, 'the name is not cut').toHaveAttribute('data-cut', 'false')
    await noTip(trigger)
  },
}

const padBox: CSSProperties = { ...fitBox, padding: '0 12px', textRendering: 'geometricPrecision' }

function ScaledFitted({ label }: FittedProps) {
  const [ref, cut] = useCut()
  return (
    <div style={{ transform: 'scale(.9)', transformOrigin: 'left top' }}>
      <Tooltip label={cut ? FIT_NAME : ''}>
        <Button aria-label={fittedName(label)} data-cut={cut}><span ref={ref} style={padBox}>{FIT_NAME}</span></Button>
      </Tooltip>
    </div>
  )
}

export const CutNameScaled: Story = {
  name: 'In a box scaled to 90%, a padded name that fits is not cut and a shorter box still cuts it',
  render: () => <Stack><ScaledFitted label="scaled fit" /><ScaledFitted label="scaled cut" /></Stack>,
  play: async ({ canvasElement }) => {
    const fit = await fitted(canvasElement, 'scaled fit', null)
    expect(fit.name.getBoundingClientRect().width, 'the box is drawn at 90%').toBeLessThan(fit.name.offsetWidth - 1)
    expect(fit.trigger, 'the fitting name is not cut').toHaveAttribute('data-cut', 'false')
    await noTip(fit.trigger)
    const short = await fitted(canvasElement, 'scaled cut', null)
    short.name.style.width = short.name.offsetWidth - 8 + 'px'
    await waitFor(() => expect(short.trigger, 'the narrowed name is cut').toHaveAttribute('data-cut', 'true'))
    await tipShown(short.trigger, FIT_NAME)
  },
}

function ScrollChild() {
  const [ref, cut] = useCut()
  return (
    <div ref={ref} role="region" aria-label="Wide table" tabIndex={0} data-cut={cut} style={{ width: 200, overflowX: 'auto' }}>
      <div><div style={{ width: 400, height: 24 }} /></div>
    </div>
  )
}

export const CutScrollChild: Story = {
  name: 'A scroll box whose block child holds wider content is cut',
  render: () => <ScrollChild />,
  play: async ({ canvasElement }) => {
    const box = within(canvasElement).getByRole('region', { name: 'Wide table' })
    await pause(150)
    expect(textWidth(box), 'a range over the box sees only the block child').toBeLessThanOrEqual(box.getBoundingClientRect().width + .5)
    await waitFor(() => expect(box, 'the box is cut').toHaveAttribute('data-cut', 'true'))
  },
}

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))
const tipGone = () => waitFor(() => expect(screen.queryByRole('tooltip')).toBeNull())
const noTipAfter = async (ms: number, why: string) => {
  await wait(ms)
  await expect(screen.queryByRole('tooltip'), why).toBeNull()
}

interface PressableProps {
  onFilter?: () => void
  onOther?: () => void
}

function Pressable({ onFilter, onOther }: PressableProps) {
  return (
    <Stack gap={4} align="start">
      <Tooltip label="Filter by assignee">
        <Button icon="filter" onClick={onFilter}>Assigned to me</Button>
      </Tooltip>
      <Button onClick={onOther}>Elsewhere</Button>
      <div data-testid="scroller" role="region" aria-label="Scroll box" tabIndex={0} style={{ height: 60, width: 200, overflow: 'auto' }}>
        <div style={{ height: 240 }}>Scroll me</div>
      </div>
    </Stack>
  )
}

export const LongPressTouch: Story = {
  name: 'A long press on a touch screen opens the tip and keeps the tap from clicking',
  args: { onFilter: fn(), onOther: fn() },
  render: ({ onFilter, onOther }) => <Pressable onFilter={onFilter} onOther={onOther} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const user = userEvent.setup()
    const button = c.getByRole('button', { name: 'Assigned to me' })
    await user.pointer({ keys: '[TouchA>]', target: button })
    await noTipAfter(300, 'a press shorter than half a second shows no tip yet')
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Filter by assignee'), { timeout: 1000 })
    await expect(button).toHaveAttribute('aria-describedby', screen.getByRole('tooltip').id)
    await expect(screen.getByRole('tooltip').getBoundingClientRect().bottom, 'the tip sits above the finger').toBeLessThanOrEqual(button.getBoundingClientRect().top)
    await user.pointer({ keys: '[/TouchA]', target: button })
    button.click()
    await expect(args.onFilter, 'the long press does not click').not.toHaveBeenCalled()
    await wait(300)
    await expect(screen.getByRole('tooltip'), 'the tip stays after the finger lifts').toBeVisible()
    await user.pointer({ keys: '[TouchA]', target: c.getByRole('button', { name: 'Elsewhere' }) })
    await tipGone()
    await expect(args.onOther, 'the next touch still does what it does').toHaveBeenCalledTimes(1)
    await wait(1100)
    await user.pointer({ keys: '[TouchA]', target: button })
    await expect(args.onFilter, 'a short tap clicks').toHaveBeenCalledTimes(1)
    await noTipAfter(800, 'a short tap shows no tip')
    await user.pointer([{ keys: '[TouchA>]', target: button, coords: { x: 10, y: 10 } }, { pointerName: 'TouchA', target: button, coords: { x: 40, y: 10 } }])
    await noTipAfter(800, 'a press that moves is a scroll, not a long press')
    await user.pointer({ keys: '[/TouchA]', target: button, coords: { x: 40, y: 10 } })
    await wait(1100)
    await user.pointer({ keys: '[TouchA>]', target: button })
    await waitFor(() => expect(screen.getByRole('tooltip')).toBeVisible(), { timeout: 1000 })
    await user.pointer({ keys: '[/TouchA]', target: button })
    const scroller = c.getByTestId('scroller')
    scroller.scrollTop = 40
    scroller.dispatchEvent(new Event('scroll'))
    await tipGone()
    await wait(1100)
    await userEvent.hover(button)
    await waitFor(() => expect(screen.getByRole('tooltip'), 'a mouse still opens the tip on hover').toBeVisible(), { timeout: 1500 })
    await userEvent.unhover(button)
    await tipGone()
  },
}

const CHIP_TITLE = 'Biên bản họp hội đồng quản trị về kế hoạch mở rộng thị trường'

export const LongPressCutChip: Story = {
  name: 'A long press on a cut chip names it whole, and its remove button still removes',
  args: { onRemove: fn() },
  render: ({ onRemove }) => (
    <div style={{ display: 'flex', width: 220 }}>
      <ResourceLink title={CHIP_TITLE} icon="docRow" onRemove={onRemove} />
    </div>
  ),
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    const user = userEvent.setup()
    const title = c.getByText(CHIP_TITLE)
    await waitFor(() => expect(title.scrollWidth).toBeGreaterThan(title.clientWidth))
    await user.pointer({ keys: '[TouchA>]', target: title })
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(CHIP_TITLE), { timeout: 1000 })
    await user.pointer({ keys: '[/TouchA]', target: title })
    await user.pointer({ keys: '[TouchA]', target: c.getByRole('button', { name: 'Remove ' + CHIP_TITLE }) })
    await tipGone()
    await expect(args.onRemove).toHaveBeenCalledTimes(1)
  },
}

const WIDE_TITLE = Array.from({ length: 6 }, (_, n) => CHIP_TITLE + ', phần ' + (n + 1)).join('; ')

interface HeldChipProps {
  top: number
  title?: string
  wide?: boolean
}

function HeldChip({ top, title = CHIP_TITLE, wide = false }: HeldChipProps) {
  return (
    <div style={{ position: 'fixed', top, left: 16, display: 'flex', ...(wide ? { right: 16 } : { width: 220 }) }}>
      <ResourceLink title={title} icon="docRow" onRemove={() => {}} />
    </div>
  )
}

async function holdChip(canvasElement: HTMLElement, name = CHIP_TITLE) {
  const user = userEvent.setup()
  const title = within(canvasElement).getByText(name)
  await waitFor(() => expect(title.scrollWidth).toBeGreaterThan(title.clientWidth))
  await user.pointer({ keys: '[TouchA>]', target: title })
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(name), { timeout: 1000 })
  await user.pointer({ keys: '[/TouchA]', target: title })
  await wait(300)
  const tip = screen.getByRole('tooltip')
  await expect(tip, 'the tip stays after the finger lifts').toBeVisible()
  return { tip: tip.getBoundingClientRect(), chip: title.getBoundingClientRect() }
}

export const LongPressTipAbove: Story = {
  name: 'A long-pressed chip shows its tip above, clear of the finger',
  parameters: { controls: { disable: true } },
  render: () => <HeldChip top={120} />,
  play: async ({ canvasElement }) => {
    const { tip, chip } = await holdChip(canvasElement)
    await expect(tip.bottom, 'the tip sits above the chip').toBeLessThanOrEqual(chip.top)
  },
}

export const LongPressTipBelowAtTop: Story = {
  name: 'A long-pressed chip at the top of the screen whose tip fits on neither side shows it below',
  parameters: { controls: { disable: true } },
  render: () => <HeldChip top={8} title={WIDE_TITLE} wide />,
  play: async ({ canvasElement }) => {
    const { tip, chip } = await holdChip(canvasElement, WIDE_TITLE)
    await expect(tip.top, 'the tip falls back below the chip').toBeGreaterThanOrEqual(chip.bottom)
  },
}

export const LongText: Story = {
  name: 'A text of several sentences stands in lines of about 60 characters',
  parameters: { controls: { disable: true } },
  render: () => <Tooltip label={WIDE_TITLE}><Button>Minutes</Button></Tooltip>,
  play: async ({ canvasElement }) => {
    await userEvent.tab()
    await expect(within(canvasElement).getByRole('button', { name: 'Minutes' })).toHaveFocus()
    const tip = await screen.findByRole('tooltip')
    await expect(tip).toHaveTextContent(WIDE_TITLE)
    const words = document.createRange()
    words.selectNodeContents(tip)
    const lines = new Set([...words.getClientRects()].map(one => Math.round(one.top))).size
    await expect(WIDE_TITLE.length / lines, 'characters in a line').toBeLessThanOrEqual(72)
    await expect(WIDE_TITLE.length / lines, 'characters in a line').toBeGreaterThanOrEqual(45)
  },
}

export const LongPressTipBesideAtTop: Story = {
  name: 'A long-pressed icon at the top of the screen shows its tip beside it, clear of the finger',
  parameters: { controls: { disable: true } },
  render: () => (
    <div style={{ position: 'fixed', top: 8, left: 16 }}>
      <Tooltip label="Filter by assignee">
        <Button icon="filter" aria-label="Filter" />
      </Tooltip>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const user = userEvent.setup()
    const button = within(canvasElement).getByRole('button', { name: 'Filter' })
    await user.pointer({ keys: '[TouchA>]', target: button })
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Filter by assignee'), { timeout: 1000 })
    await user.pointer({ keys: '[/TouchA]', target: button })
    const tip = screen.getByRole('tooltip').getBoundingClientRect()
    const target = button.getBoundingClientRect()
    await expect(tip.left, 'the tip sits to the right of the icon').toBeGreaterThanOrEqual(target.right)
    await expect(tip.top < target.bottom && tip.bottom > target.top, 'the tip sits level with the icon, not below it').toBe(true)
  },
}

export const FocusAfterKey: Story = {
  name: 'Enter and a shortcut move the focus ring without opening a tooltip',
  render: () => (
    <Stack onKeyDown={e => {
      if (e.key === 'Enter' || e.ctrlKey && e.key === 'k') e.currentTarget.querySelector('button')?.focus()
    }}>
      <Input bare aria-label="Filter" />
      <Tooltip label="Apply filter"><Button>Apply</Button></Tooltip>
    </Stack>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const field = c.getByRole('textbox')
    const button = c.getByRole('button')
    for (const key of ['{Control>}k{/Control}', '{Enter}']) {
      await userEvent.click(button)
      await expect(getComputedStyle(button).outlineStyle).toBe('none')
      await userEvent.click(field)
      await userEvent.keyboard('j')
      await expect(document.documentElement).not.toHaveAttribute('data-focus', 'key')
      await userEvent.keyboard(key)
      await expect(button).toHaveFocus()
      await expect(getComputedStyle(button).outlineStyle).toBe('solid')
      await expect(screen.queryByRole('tooltip')).toBeNull()
    }
  },
}

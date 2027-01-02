import type { Meta, StoryObj } from '@storybook/react-vite'
import { useLayoutEffect, useRef, useState } from 'react'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { Specimen, Easings, DurationTokens } from '../docs/Specimens.tsx'
import { Button } from '../components/actions/Button/Button.tsx'
import { Chip } from '../components/data-display/Chip/Chip.tsx'
import { Collapse } from '../components/disclosure/Collapse/Collapse.tsx'
import { ShimmerSheen } from './Shimmer.tsx'
import { Icon } from '../icons/Icon.tsx'
import { useArrived } from '../hooks/useArrived.ts'
import { flyFrom, useFlip } from '../hooks/useFlip.ts'
import { expectFocusInside, expectMotion, expectNoEntranceOnLoad, expectNoReplay, withHiddenDocument, withReducedMotion } from '../testing/motion.ts'
import './MotionLab.css'

const meta = {
  parameters: { layout: 'padded', docs: { description: { component: 'Choose a track to play the curve at a common speed. Select a duration to copy its CSS variable.' } } },
  title: 'Foundations/Motion',
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

export const Easing: Story = { render: () => <Specimen title="Easing curves"><Easings /></Specimen> }
export const Durations: Story = { render: () => <Specimen title="Duration tokens"><DurationTokens /></Specimen> }

function Notes() {
  const [notes, setNotes] = useState([{ id: 'n1', text: 'Draft the launch email' }, { id: 'n2', text: 'Review the pricing page' }])
  const [read, setRead] = useState(false)
  const arrived = useArrived(notes.map(n => n.id))
  const add = () => setNotes(list => [...list, { id: 'n' + (list.length + 1), text: 'Note ' + (list.length + 1) }])
  return (
    <section className="mlab-proof" aria-label="Arrivals">
      <div className="mlab-tech-acts">
        <Button size="sm" onClick={add}>Add note</Button>
        <Button size="sm" onClick={() => setRead(true)}>Mark all read</Button>
      </div>
      <ul className="mlab-notes" aria-label="Notes">
        {notes.map(n => <li key={n.id} className={'mlab-flip-row' + (arrived(n.id) ? ' arrived' : '')}>{n.text}{read ? ' (read)' : ''}</li>)}
      </ul>
    </section>
  )
}

const lastNote = (canvas: ReturnType<typeof within>) => canvas.getAllByRole('listitem').at(-1)!

export const Arrivals: Story = {
  render: () => <Notes />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expectNoEntranceOnLoad(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add note' }))
    const added = lastNote(c)
    await expect(added).toHaveTextContent('Note 3')
    await expectMotion(added, { property: 'transform', duration: '--duration-slow', easing: '--ease-quart-out' })
    await expectMotion(added, { property: 'opacity', duration: '--duration-slow', easing: '--ease-quart-out' })
    await expectFocusInside(c.getByRole('region', { name: 'Arrivals' }))
    await expectNoReplay(added, () => userEvent.click(c.getByRole('button', { name: 'Mark all read' })))
    await expect(added).toHaveTextContent('Note 3 (read)')
    await withHiddenDocument(() => userEvent.click(c.getByRole('button', { name: 'Add note' })))
    const joined = lastNote(c)
    await expect(joined).toHaveTextContent('Note 4')
    await expect(joined).not.toHaveClass('arrived')
    await expectNoEntranceOnLoad(joined)
  },
}

const ROWS = [
  { id: 'ADV-1', title: 'Draft the client tax alert' },
  { id: 'ADV-82', title: 'Review the client FAQ' },
  { id: 'ADV-84', title: 'Clean up the client mailing list' },
  { id: 'FIN-32', title: 'Follow up on invoice 1042' },
]

function ExitList() {
  const [rows, setRows] = useState(ROWS)
  const list = useRef<HTMLDivElement>(null)
  useFlip(list, [rows.map(r => r.id).join(',')], { exit: true })
  return (
    <section className="mlab-proof" aria-label="List exit">
      <Button size="sm" onClick={() => setRows(r => r.filter((_, i) => i !== 1))}>Remove second row</Button>
      <div ref={list} className="mlab-flip-list" role="list" aria-label="Rows">
        {rows.map(r => <div key={r.id} role="listitem" data-flip-key={r.id} className="mlab-flip-row"><code>{r.id}</code><span>{r.title}</span></div>)}
      </div>
    </section>
  )
}

export const ListExit: Story = {
  render: () => <ExitList />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const below = c.getAllByRole('listitem')[2]!
    await userEvent.click(c.getByRole('button', { name: 'Remove second row' }))
    await expect(c.getAllByRole('listitem')).toHaveLength(3)
    const ghost = c.getByText('Review the client FAQ').closest<HTMLElement>('[data-flip-key]')!
    await expect(ghost).toHaveClass('exit-ghost')
    await expect(ghost).toHaveAttribute('aria-hidden', 'true')
    await expectMotion(ghost, { property: 'opacity', duration: '--duration-base', easing: '--ease-quad-out' })
    await expectMotion(ghost, { property: 'clip-path', duration: '--duration-base', easing: '--ease-quad-out' })
    await expectMotion(below, { property: 'transform', duration: '--duration-shift', easing: '--ease-list-shift' })
    await expect(below).toHaveAttribute('data-shifting')
    await waitFor(() => expect(c.queryByText('Review the client FAQ')).not.toBeInTheDocument())
    await waitFor(() => expect(below).not.toHaveAttribute('data-shifting'))
  },
}

function ScrolledExitList() {
  const [rows, setRows] = useState(ROWS)
  const list = useRef<HTMLDivElement>(null)
  useFlip(list, [rows.map(r => r.id).join(',')], { exit: true })
  return (
    <section className="mlab-proof" aria-label="List exit after a scroll">
      <Button size="sm" onClick={() => setRows(r => r.filter((_, i) => i !== 1))}>Remove second row</Button>
      <div ref={list} className="mlab-flip-list" role="list" aria-label="Rows" style={{ maxHeight: 96, overflow: 'auto' }}>
        {rows.map(r => <div key={r.id} role="listitem" data-flip-key={r.id} className="mlab-flip-row" style={{ flex: 'none' }}><code>{r.id}</code><span>{r.title}</span></div>)}
      </div>
    </section>
  )
}

export const ListExitAfterScroll: Story = {
  render: () => <ScrolledExitList />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = c.getByRole('list', { name: 'Rows' })
    const [first, second, third] = c.getAllByRole('listitem')
    const step = third!.getBoundingClientRect().top - second!.getBoundingClientRect().top
    list.scrollTop = 12
    await expect(list.scrollTop).toBeGreaterThan(0)
    await userEvent.click(c.getByRole('button', { name: 'Remove second row' }))
    const shifts = (el: Element) => el.getAnimations().filter(a => a.id === 'legan-flip')
    await expect(shifts(first!)).toEqual([])
    const [shift] = shifts(third!)
    await expect((shift!.effect as KeyframeEffect).getKeyframes()[0]!['transform']).toBe(`translate(0px, ${step}px)`)
  },
}

function Fly() {
  const button = useRef<HTMLButtonElement>(null)
  const bubble = useRef<HTMLParagraphElement>(null)
  const origin = useRef<{ x: number; y: number; at: number } | null>(null)
  const [sent, setSent] = useState(0)
  useLayoutEffect(() => {
    if (!sent) return
    flyFrom(origin.current, bubble.current)
    origin.current = null
  }, [sent])
  const send = () => {
    const r = button.current!.getBoundingClientRect()
    origin.current = { x: r.left, y: r.top, at: performance.now() }
    setSent(n => n + 1)
  }
  return (
    <section className="mlab-proof mlab-fly-stage" aria-label="Fly from">
      {sent ? <p key={sent} ref={bubble} className="mlab-fly-bubble">Sent note {sent}</p> : <p className="mlab-fly-bubble">Nothing sent yet</p>}
      <Button ref={button} size="sm" onClick={send}>Send note</Button>
    </section>
  )
}

export const FlyFrom: Story = {
  render: () => <Fly />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const send = c.getByRole('button', { name: 'Send note' })
    await userEvent.click(send)
    const bubble = c.getByText('Sent note 1')
    const fly = await expectMotion(bubble, { property: 'transform', duration: '--duration-slow', easing: '--ease-quart-out', only: true })
    await expect(fly.effect.getKeyframes()[0]!['transform']).toMatch(/^translate\([^)]*\)$/)
    await expect(flyFrom({ x: 0, y: 0, at: performance.now() - 600 }, bubble)).toBeNull()
    await expect(flyFrom(null, bubble)).toBeNull()
    await withReducedMotion(async () => {
      await userEvent.click(send)
      const still = c.getByText('Sent note 2')
      await expect(still.getAnimations()).toEqual([])
    })
  },
}

function Fold() {
  const [open, setOpen] = useState(false)
  return (
    <section className="mlab-proof" aria-label="Fold">
      <Button size="sm" aria-expanded={open} onClick={() => setOpen(o => !o)}>Details <Icon name="chevronDown" className={'chev' + (open ? '' : ' shut')} /></Button>
      <Collapse open={open}><p className="mlab-hl-row">Three files changed in the launch folder</p></Collapse>
    </section>
  )
}

export const FoldClock: Story = {
  render: () => <Fold />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const toggle = c.getByRole('button', { name: 'Details' })
    const fold = c.getByText('Three files changed in the launch folder').closest<HTMLElement>('.collapse')!
    await userEvent.click(toggle)
    await expectMotion(fold, { property: 'opacity', duration: '--duration-base', easing: '--ease-out' })
    await expectMotion(fold, { property: 'transform', duration: '--duration-base', easing: '--ease-out' })
    await expect(fold.getAnimations({ subtree: true }).map(a => (a as CSSTransition).transitionProperty).toSorted()).toEqual(['opacity', 'transform'])
    await expectMotion(toggle, { property: 'transform', duration: '--duration-shift', easing: '--ease-out' })
    await waitFor(() => expect(fold.getAnimations({ subtree: true }).filter(a => a.playState === 'running')).toEqual([]))
    toggle.focus()
    await expectNoReplay(fold, () => userEvent.keyboard('{Enter}'))
    await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  },
}

function HighlightRow() {
  const [active, setActive] = useState(false)
  return (
    <ul className="mlab-proof" aria-label="Highlight">
      <li className="hl mlab-hl-row" data-active={active || undefined} onPointerEnter={() => setActive(true)} onPointerLeave={() => setActive(false)}>Quarterly report</li>
    </ul>
  )
}

export const InstantHover: Story = {
  render: () => <HighlightRow />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const row = c.getByRole('listitem')
    await userEvent.hover(row)
    await expect(row).toHaveAttribute('data-active')
    await expect(row.getAnimations()).toEqual([])
    await userEvent.unhover(row)
    await expectMotion(row, { property: 'background-color', duration: '--speed-highlight-out', easing: '--ease-quad-out' })
  },
}

const LABELS = ['Launch', 'Pricing', 'Survey', 'Invoices', 'Legal review', 'Onboarding', 'Research']

export const SidewaysScrollFade: Story = {
  render: () => (
    <div className="scroll-fade-x mlab-chips" role="region" aria-label="Labels" tabIndex={0}>
      {LABELS.map(label => <Chip key={label}>{label}</Chip>)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const strip = within(canvasElement).getByRole('region', { name: 'Labels' })
    const fade = (side: string) => getComputedStyle(strip, side).opacity
    await waitFor(() => {
      expect(fade('::before')).toBe('0')
      expect(fade('::after')).toBe('1')
    })
    strip.scrollLeft = strip.scrollWidth
    await waitFor(() => {
      expect(fade('::before')).toBe('1')
      expect(fade('::after')).toBe('0')
    })
  },
}

function Shimmer() {
  const [paused, setPaused] = useState(false)
  return (
    <section className="mlab-proof" aria-label="Shimmer" data-sync={paused ? 'paused' : undefined}>
      <span className="mlab-demo-text shimmer">Legan is thinking<ShimmerSheen text="Legan is thinking" /></span>
      <Button size="sm" onClick={() => setPaused(true)}>Pause updates</Button>
    </section>
  )
}

export const ShimmerText: Story = {
  render: () => <Shimmer />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const text = c.getByText('Legan is thinking')
    await expectMotion(text, { property: 'transform', duration: '--shimmer-duration', easing: 'linear' })
    await userEvent.click(c.getByRole('button', { name: 'Pause updates' }))
    await waitFor(() => expect(text.getAnimations({ subtree: true })).toEqual([]))
  },
}

export const ReducedMotion: Story = {
  render: () => <><Notes /><Shimmer /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await withReducedMotion(async () => {
      await userEvent.click(c.getByRole('button', { name: 'Add note' }))
      const added = lastNote(c)
      await expect(added).toHaveClass('arrived')
      await expectMotion(added, { property: 'opacity', duration: '--duration-base', easing: '--ease-out', only: true })
      const text = c.getByText('Legan is thinking')
      await expect(text.getAnimations()).toEqual([])
      await expect(getComputedStyle(text).color).not.toBe('rgba(0, 0, 0, 0)')
    })
  },
}

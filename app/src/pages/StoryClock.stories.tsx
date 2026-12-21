import type { Meta, StoryContext, StoryObj } from '@storybook/react-vite'
import { expect } from 'storybook/test'
import { page, pageParameters } from './StoryPage.tsx'
import { STORY_NOW, atClock, realClock } from '../design-system/testing/clock.ts'

const meta = {
  title: 'Pages/Story clock',
  id: 'pages-story-clock',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type Pin = () => Promise<() => Promise<void>>

const pinned = Date.parse(STORY_NOW)
const near = (at: number, to: number) => Math.abs(at - to) < 60000

export const Pinned: Story = {
  ...page('/workbench', { now: atClock(STORY_NOW) }),
  name: 'A pinned clock starts at its time, moves on, and leaves other dates alone',
  play: async () => {
    await expect(realClock(), 'the page runs on the pinned clock').toBe(false)
    await expect(near(Date.now(), pinned), 'Date.now() starts near the pinned time').toBe(true)
    await expect(near(new Date().getTime(), pinned), 'new Date() starts near the pinned time').toBe(true)
    await expect(new Date(0).getTime(), 'new Date(x) reads x').toBe(0)
    await expect(Date.UTC(2026, 0, 1)).toBe(1767225600000)
    await expect(Date.parse(STORY_NOW)).toBe(pinned)
    await expect(new Date() instanceof Date).toBe(true)
    await expect(new Date(5) instanceof Date).toBe(true)
    await expect(typeof Date()).toBe('string')
    const first = Date.now()
    await new Promise(done => setTimeout(done, 200))
    await expect(Date.now() - first, 'the pinned clock keeps moving').toBeGreaterThanOrEqual(150)
  },
}

export const RealAfterPinned: Story = {
  ...page('/workbench'),
  name: 'Smoke check: a page that runs after a pinned one is on the real Date',
  play: async () => {
    await expect(realClock(), 'the real Date is back once the pinned story ends').toBe(true)
  },
}

let stepSaw: string | null = null
export const PinnedWithItsOwnStep: Story = {
  ...page('/workbench', { now: atClock(STORY_NOW), beforeEach: () => { stepSaw = realClock() ? 'the real Date' : 'the pin' } }),
  name: 'A page with a pinned clock and its own beforeEach runs both, pin first',
  play: async () => {
    await expect(realClock(), 'the page runs on the pinned clock').toBe(false)
    await expect(near(Date.now(), pinned), 'Date.now() starts near the pinned time').toBe(true)
    await expect(stepSaw, 'the story’s own beforeEach ran after the pin').toBe('the pin')
  },
}

export const PinGivesBackRealDate: Story = {
  name: 'The pin gives the real Date back when its story ends, even after a failure',
  render: () => <p>Story clock</p>,
  play: async () => {
    const restore = await (Pinned.beforeEach as Pin)()
    try {
      await expect(realClock()).toBe(false)
      await expect(near(Date.now(), pinned)).toBe(true)
    } finally {
      await restore()
    }
    await expect(realClock(), 'cleanup puts the real Date back').toBe(true)

    const again = await (Pinned.beforeEach as Pin)()
    await expect((async () => { try { throw new Error('a play that fails') } finally { await again() } })()).rejects.toThrow('a play that fails')
    await expect(realClock(), 'cleanup still runs after a failing play').toBe(true)

    const order: string[] = []
    const composed = page('/workbench', { now: atClock(STORY_NOW), beforeEach: [
      () => { order.push('first step on ' + (realClock() ? 'the real Date' : 'the pin')); return () => order.push('first step undone on ' + (realClock() ? 'the real Date' : 'the pin')) },
      () => { order.push('second step'); return () => order.push('second step undone') },
    ] })
    const undo = await composed.beforeEach!({} as StoryContext)
    await expect(realClock(), 'a composed beforeEach pins the clock').toBe(false)
    await undo()
    await expect(order, 'steps run after the pin and are undone in reverse, before the pin is').toEqual(['first step on the pin', 'second step', 'second step undone', 'first step undone on the pin'])
    await expect(realClock(), 'one cleanup undoes the steps and the pin').toBe(true)

    const failing = page('/workbench', { now: atClock(STORY_NOW), beforeEach: () => { throw new Error('a step that fails') } })
    await expect(failing.beforeEach!({} as StoryContext)).rejects.toThrow('a step that fails')
    await expect(realClock(), 'a step that fails still gives the real Date back').toBe(true)

    await expect(() => failing.render(), 'a pinned page whose steps failed does not render').toThrow('did not run')

    const overridden = { ...page('/workbench', { now: atClock(STORY_NOW) }), beforeEach: (() => {}) as (context: object) => void }
    await overridden.beforeEach({})
    await expect(realClock(), 'a beforeEach set after page() drops the pin').toBe(true)
    await expect(() => overridden.render(), 'so the page refuses to render').toThrow('did not run')

    const kept = page('/workbench', { now: atClock(STORY_NOW) })
    const done = await kept.beforeEach!({} as StoryContext)
    await done()
    await expect(() => kept.render(), 'a pinned page whose cleanup ran does not render on the real Date').toThrow('did not run')
  },
}

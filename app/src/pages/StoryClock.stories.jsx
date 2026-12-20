import { expect } from 'storybook/test'
import { STORY_NOW, page, pageParameters, realClock } from './StoryPage.jsx'

export default {
  title: 'Pages/Story clock',
  id: 'pages-story-clock',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const pinned = Date.parse(STORY_NOW)
const near = (at, to) => Math.abs(at - to) < 60000

export const Pinned = {
  ...page('/workbench', { now: STORY_NOW }),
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

export const RealAfterPinned = {
  ...page('/workbench'),
  name: 'A page after a pinned one runs on the real Date',
  play: async () => {
    await expect(realClock(), 'the real Date is back once the pinned story ends').toBe(true)
  },
}

export const PinGivesBackRealDate = {
  name: 'The pin gives the real Date back when its story ends, even after a failure',
  render: () => <p>Story clock</p>,
  play: async () => {
    const restore = await Pinned.beforeEach()
    try {
      await expect(realClock()).toBe(false)
      await expect(near(Date.now(), pinned)).toBe(true)
    } finally {
      restore()
    }
    await expect(realClock(), 'cleanup puts the real Date back').toBe(true)
    const again = await Pinned.beforeEach()
    await expect(() => { try { throw new Error('a play that fails') } finally { again() } }).toThrow('a play that fails')
    await expect(realClock(), 'cleanup still runs after a failing play').toBe(true)
  },
}

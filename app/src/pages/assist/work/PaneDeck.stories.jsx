import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { update } from '../../../lib/store.js'
import { page, pageParameters } from '../../StoryPage.jsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.js'

export default {
  title: 'Pages/Pane deck',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
}

const ago = minutes => new Date(Date.now() - minutes * 60000).toISOString()
const DECK = 'deck-run-1'
const SPLIT = 'legan.split.work-session'
const forgetSplit = () => {
  localStorage.removeItem(SPLIT)
  return () => localStorage.removeItem(SPLIT)
}

function deckSession() {
  addServerDocuments()
  update(s => ({
    agentSessions: [{
      id: 'story-pane-deck', issue: null, document: DECK, documents: [DECK], project: null, title: 'Launch review deck', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-pane-deck', plan: null, folder: 'work-story-pane-deck',
      runs: [{ id: 'run-pane-deck-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-pane-deck-1-ask', runId: 'run-pane-deck-1', at: ago(40), type: 'prompt', body: 'Make a short deck for the launch review.' },
        { id: 'run-pane-deck-1-end', runId: 'run-pane-deck-1', at: ago(30), type: 'response', body: 'The deck is ready.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-pane-deck?pane=' + DECK
}

const chooseView = async (pane, name) => {
  const view = await within(pane).findByRole('radio', { name })
  await userEvent.click(view)
  await waitFor(() => expect(view).toHaveAttribute('aria-checked', 'true'))
}

const inLayout = async pane => {
  const layout = await within(pane).findByRole('radio', { name: 'Layout' })
  if (layout.getAttribute('aria-checked') === 'true') await chooseView(pane, 'Reading')
  await chooseView(pane, 'Layout')
  await waitFor(() => expect(within(pane).getByRole('listbox', { name: 'Slides' })).toBeVisible())
}

const paneAt = async width => {
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  await inLayout(pane)
  const slot = pane.closest('.split-pane')
  await Promise.all(slot.getAnimations().map(a => a.finished))
  screen.getByRole('separator', { name: 'Resize document pane' }).focus()
  await userEvent.keyboard('{End}')
  const narrowest = pane.getBoundingClientRect().width
  const steps = Math.round((width - narrowest) / 8)
  for (let i = 0; i < steps; i++) await userEvent.keyboard('{ArrowLeft}')
  await waitFor(() => expect(Math.abs(pane.getBoundingClientRect().width - width), `pane width`).toBeLessThanOrEqual(4))
  await waitFor(() => expect(within(pane).getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
  return pane
}

const shown = async (slides = true) => {
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  if (slides) await inLayout(pane)
  await Promise.all(pane.closest('.split-pane').getAnimations().map(a => a.finished))
  return pane
}

const part = (root, selector) => {
  const el = root.querySelector(selector)
  expect(el, `${selector} is there`).not.toBeNull()
  return el
}

async function wholeSlideAndNotes(pane, label) {
  await waitFor(() => {
    const stage = part(pane, '.dk-stage')
    const slide = part(stage, '.dk-canvas')
    const notes = within(stage).getByRole('textbox', { name: 'Speaker notes' })
    const view = stage.getBoundingClientRect()
    expect(stage.scrollTop, `${label}: the stage starts at its top`).toBe(0)
    expect(slide.getBoundingClientRect().bottom, `${label}: the slide's bottom is in view`).toBeLessThanOrEqual(view.bottom + 1)
    expect(slide.getBoundingClientRect().top, `${label}: the slide starts under the slide bar`).toBeGreaterThanOrEqual(part(stage, '.dk-slidebar').getBoundingClientRect().bottom)
    expect(notes.getBoundingClientRect().bottom, `${label}: the Speaker notes field is in view`).toBeLessThanOrEqual(view.bottom + 1)
  })
}

async function notesFillPane(width) {
  const pane = await slideFillsStage(width)
  await waitFor(() => expect(Math.abs(part(pane, '.dk-notes').getBoundingClientRect().bottom - part(pane, '.dp-body').getBoundingClientRect().bottom), `the notes run to the pane's bottom at ${width}px`).toBeLessThanOrEqual(1))
}

async function slideFillsStage(width) {
  const pane = await paneAt(width)
  await waitFor(() => {
    const stage = part(pane, '.dk-canvas-wrap')
    const slide = part(stage, '.dk-canvas')
    const pad = getComputedStyle(stage)
    const [top, right, bottom, left] = ['Top', 'Right', 'Bottom', 'Left'].map(side => parseFloat(pad['padding' + side]))
    const s = stage.getBoundingClientRect()
    const box = slide.getBoundingClientRect()
    expect(Math.abs(s.width - left - right - box.width), `the slide fills the stage width at ${width}px`).toBeLessThanOrEqual(1)
    expect(box.top - s.top, `room above the slide at ${width}px`).toBeLessThanOrEqual(top + 1)
    expect(s.bottom - box.bottom, `room below the slide at ${width}px`).toBeLessThanOrEqual(bottom + 1)
  })
  return pane
}

export const PaneDeckExpanded = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck expanded keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await shown()
    await waitFor(() => expect(pane.closest('.split').dataset.mode).toBe('expanded'))
    await wholeSlideAndNotes(pane, 'expanded at 1440x900')
  },
}

async function inWindow(canvasElement, width, height, check) {
  const app = await waitFor(() => part(canvasElement, '.app'))
  Object.assign(app.style, { width: width + 'px', height: height + 'px', flex: 'none' })
  try {
    const pane = await shown(false)
    await waitFor(() => expect(app.getBoundingClientRect().height).toBe(height))
    await inLayout(pane)
    await check(pane)
  } finally {
    Object.assign(app.style, { width: '', height: '', flex: '' })
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
  }
}

export const PaneDeckExpandedWideShort = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck expanded in a 1920x900 window keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: ({ canvasElement }) => inWindow(canvasElement, 1920, 900, async pane => {
    await waitFor(() => expect(pane.closest('.split').dataset.mode).toBe('expanded'))
    await wholeSlideAndNotes(pane, 'expanded in a 1920x900 window')
  }),
}

export const PaneDeckShortWindow = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck in a short window keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: ({ canvasElement }) => inWindow(canvasElement, 1280, 640, pane => wholeSlideAndNotes(pane, 'default pane in a 1280x640 window')),
}

export const PaneDeckFloorInTinyWindow = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck in a tiny window keeps both floors and scrolls',
  beforeEach: forgetSplit,
  play: ({ canvasElement }) => inWindow(canvasElement, 1920, 440, async pane => {
    await waitFor(() => {
      const stage = part(pane, '.dk-stage')
      expect(Math.abs(part(stage, '.dk-canvas').getBoundingClientRect().height - 180), 'the slide stops at its 180px floor').toBeLessThanOrEqual(1)
      expect(stage.scrollHeight, 'the stage scrolls').toBeGreaterThan(stage.clientHeight + 1)
    })
    const stage = part(pane, '.dk-stage')
    const notes = within(stage).getByRole('textbox', { name: 'Speaker notes' })
    await expect(part(stage, '.dk-notes').getBoundingClientRect().height).toBeGreaterThanOrEqual(80)
    await expect(notes.tabIndex).toBe(0)
    notes.focus()
    await waitFor(() => expect(notes.getBoundingClientRect().bottom, 'focus brings the notes into view').toBeLessThanOrEqual(stage.getBoundingClientRect().bottom + 1))
  }),
}

export const PaneDeckSlideFitsAt420 = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck slide fills the pane at 420px',
  beforeEach: forgetSplit,
  play: () => slideFillsStage(420),
}

const fades = body => {
  const seen = []
  const animate = body.animate
  body.animate = (frames, options) => {
    seen.push(frames)
    return animate.call(body, frames, options)
  }
  return { seen, stop: () => { body.animate = animate } }
}

const dragTo = async (pane, wide) => {
  const key = wide ? '{ArrowLeft}' : '{ArrowRight}'
  for (let i = 0; i < 80 && (pane.getBoundingClientRect().width >= 520) !== wide; i++) await userEvent.keyboard(key)
}

export const PaneDeckViewFadesAt520 = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck fades between Reading and Layout when a drag crosses 520px',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await shown(false)
    const separator = screen.getByRole('separator', { name: 'Resize document pane' })
    separator.focus()
    await userEvent.keyboard('{End}')
    const reading = within(pane).getByRole('radio', { name: 'Reading' })
    const layout = within(pane).getByRole('radio', { name: 'Layout' })
    await waitFor(() => expect(reading).toHaveAttribute('aria-checked', 'true'))
    const spy = fades(part(pane, '.ds-body'))
    try {
      await dragTo(pane, true)
      await waitFor(() => expect(layout, 'past 520px the pane shows Layout').toHaveAttribute('aria-checked', 'true'))
      await waitFor(() => expect(spy.seen, 'the flip to Layout fades').toHaveLength(1))
      await expect(spy.seen[0]).toEqual({ opacity: [0, 1] })
      await dragTo(pane, false)
      await waitFor(() => expect(reading, 'under 520px the pane shows Reading').toHaveAttribute('aria-checked', 'true'))
      await waitFor(() => expect(spy.seen, 'the flip back to Reading fades').toHaveLength(2))
      await userEvent.click(layout)
      await waitFor(() => expect(layout).toHaveAttribute('aria-checked', 'true'))
      await new Promise(ok => setTimeout(ok, 200))
      await expect(spy.seen, 'a view picked by hand switches at once').toHaveLength(2)
    } finally {
      spy.stop()
    }
  },
}

const reducedMotion = () => {
  const real = window.matchMedia
  window.matchMedia = query => (query.includes('prefers-reduced-motion') ? { ...real.call(window, query), matches: true, media: query } : real.call(window, query))
  return () => { window.matchMedia = real }
}

export const PaneDeckViewSwitchesAt520WithReducedMotion = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck switches between Reading and Layout at once under reduced motion',
  beforeEach: forgetSplit,
  play: async () => {
    const restore = reducedMotion()
    try {
      const pane = await shown(false)
      screen.getByRole('separator', { name: 'Resize document pane' }).focus()
      await userEvent.keyboard('{End}')
      const reading = within(pane).getByRole('radio', { name: 'Reading' })
      const layout = within(pane).getByRole('radio', { name: 'Layout' })
      await waitFor(() => expect(reading).toHaveAttribute('aria-checked', 'true'))
      const body = part(pane, '.ds-body')
      const spy = fades(body)
      try {
        await dragTo(pane, true)
        await waitFor(() => expect(layout, 'past 520px the pane shows Layout').toHaveAttribute('aria-checked', 'true'))
        await expect(body.getAnimations(), 'no animation runs on the flip to Layout').toHaveLength(0)
        await dragTo(pane, false)
        await waitFor(() => expect(reading, 'under 520px the pane shows Reading').toHaveAttribute('aria-checked', 'true'))
        await expect(body.getAnimations(), 'no animation runs on the flip back').toHaveLength(0)
        await expect(spy.seen, 'no fade starts under reduced motion').toHaveLength(0)
      } finally {
        spy.stop()
      }
    } finally {
      restore()
    }
  },
}

export const PaneDeckSlideFitsAt640 = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck slide fills the pane at 640px',
  beforeEach: forgetSplit,
  play: () => notesFillPane(640),
}


const LONG_POINT = 'Thành phố Hồ Chí Minh và các tỉnh lân cận'
function chartPaneSession() {
  const to = deckSession()
  const chart = { id: 'pane-long-chart', layout: 'chart', title: 'Doanh thu theo vùng', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'tỷ đồng', series: [{ label: LONG_POINT, value: 40 }, { label: 'Hà Nội', value: 70 }] } }
  update(s => ({ documents: s.documents.map(d => d.id === DECK ? { ...d, slides: [chart, ...d.slides] } : d) }))
  return to
}

export const PaneDeckChartLabelEllipsis = {
  ...page('/workbench', { setup: chartPaneSession }),
  name: 'Pane deck at 520 ends an overlong chart point label in an ellipsis',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(520)
    const input = await waitFor(() => {
      const found = pane.querySelector('.dk-data .dk-rows-row [data-field="label"]')
      expect(found, 'the first point label').not.toBeNull()
      return found
    })
    await expect(input).toHaveValue(LONG_POINT)
    await expect(input.scrollWidth).toBeGreaterThan(input.clientWidth)
    await expect(getComputedStyle(input).textOverflow).toBe('ellipsis')
  },
}

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { DocumentVersion, Slide } from '../../../../../shared/index.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { addServerDocuments } from '../../workspace/documents/storySetups.ts'
import { requestReview } from '../../workspace/documents/index.ts'

export default {
  title: 'Pages/Pane deck',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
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
      id: 'story-pane-deck', issue: null, document: DECK, documents: [DECK], project: null, title: 'Land review deck', creator: s.session.me,
      createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-pane-deck', plan: null, folder: 'work-story-pane-deck',
      runs: [{ id: 'run-pane-deck-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-pane-deck-1-ask', runId: 'run-pane-deck-1', at: ago(40), type: 'prompt', body: 'Make a short deck for the land review.' },
        { id: 'run-pane-deck-1-end', runId: 'run-pane-deck-1', at: ago(30), type: 'response', body: 'The deck is ready.' },
      ],
    }, ...s.agentSessions],
  }))
  return '/workbench/story-pane-deck?pane=' + DECK
}

const chooseView = async (pane: HTMLElement, name: string) => {
  const view = await within(pane).findByRole('radio', { name })
  await userEvent.click(view)
  await waitFor(() => expect(view).toHaveAttribute('aria-checked', 'true'))
}

const inLayout = async (pane: HTMLElement) => {
  const layout = await within(pane).findByRole('radio', { name: 'Layout' })
  if (layout.getAttribute('aria-checked') === 'true') await chooseView(pane, 'Reading')
  await chooseView(pane, 'Layout')
  await waitFor(() => expect(within(pane).getByRole('listbox', { name: 'Slides' })).toBeVisible())
}

const paneAt = async (width: number) => {
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  await inLayout(pane)
  const slot = pane.closest('.split-pane')!
  await Promise.all(slot.getAnimations().map(a => a.finished))
  screen.getByRole('separator', { name: 'Resize document pane' }).focus()
  await userEvent.keyboard('{End}')
  const narrowest = pane.getBoundingClientRect().width
  const steps = Math.round((width - narrowest) / 8)
  for (let i = 0; i < steps; i++) await userEvent.keyboard('{ArrowLeft}')
  await waitFor(() => expect(Math.abs(pane.getBoundingClientRect().width - width), `pane width`).toBeLessThanOrEqual(4))
  await waitFor(() => expect(within(pane).getByRole('radio', { name: 'Layout' })).toHaveAttribute('aria-checked', 'true'))
  await waitFor(() => {
    expect(part(pane, '.dk-doc').classList.contains('is-narrow'), `the deck's layout follows the pane at ${width}px`).toBe(width < 560)
    const frame = part(pane, '.dk-canvas .dk-slide')
    const drawn = part(frame, '.dk-slide-canvas').getBoundingClientRect().width
    expect(Math.abs(drawn - frame.clientWidth), `the slide is drawn at its card's width at ${width}px`).toBeLessThanOrEqual(1)
  })
  return pane
}

const shown = async (slides = true): Promise<HTMLElement> => {
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  if (slides) await inLayout(pane)
  await Promise.all(pane.closest('.split-pane')!.getAnimations().map(a => a.finished))
  return pane
}

const part = <E extends Element = HTMLElement>(root: ParentNode, selector: string): E => {
  const el = root.querySelector<E>(selector)
  expect(el, `${selector} is there`).not.toBeNull()
  return el!
}

async function wholeSlideAndNotes(pane: HTMLElement, label: string) {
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

async function notesFillPane(width: number) {
  const pane = await slideFillsStage(width)
  await waitFor(() => expect(Math.abs(part(pane, '.dk-notes').getBoundingClientRect().bottom - part(pane, '.dp-body').getBoundingClientRect().bottom), `the notes run to the pane's bottom at ${width}px`).toBeLessThanOrEqual(1))
}

async function slideFillsStage(width: number) {
  const pane = await paneAt(width)
  await waitFor(() => {
    const stage = part(pane, '.dk-canvas-wrap')
    const slide = part(stage, '.dk-canvas')
    const pad = getComputedStyle(stage)
    const [top, right, bottom, left] = (['Top', 'Right', 'Bottom', 'Left'] as const).map(side => parseFloat(pad[`padding${side}`])) as [number, number, number, number]
    const s = stage.getBoundingClientRect()
    const box = slide.getBoundingClientRect()
    expect(Math.abs(s.width - left - right - box.width), `the slide fills the stage width at ${width}px`).toBeLessThanOrEqual(1)
    expect(box.top - s.top, `room above the slide at ${width}px`).toBeLessThanOrEqual(top + 1)
    expect(s.bottom - box.bottom, `room below the slide at ${width}px`).toBeLessThanOrEqual(bottom + 1)
  })
  return pane
}

export const PaneDeckExpanded: Story = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck expanded keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await shown()
    await waitFor(() => expect(pane.closest<HTMLElement>('.split')!.dataset['mode']).toBe('expanded'))
    await wholeSlideAndNotes(pane, 'expanded at 1440x900')
  },
}

async function inWindow(canvasElement: HTMLElement, width: number, height: number, check: (pane: HTMLElement) => Promise<void>) {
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

export const PaneDeckExpandedWideShort: Story = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck expanded in a 1920x900 window keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: ({ canvasElement }) => inWindow(canvasElement, 1920, 900, async pane => {
    await waitFor(() => expect(pane.closest<HTMLElement>('.split')!.dataset['mode']).toBe('expanded'))
    await wholeSlideAndNotes(pane, 'expanded in a 1920x900 window')
  }),
}

export const PaneDeckShortWindow: Story = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck in a short window keeps the whole slide in view',
  beforeEach: forgetSplit,
  play: ({ canvasElement }) => inWindow(canvasElement, 1280, 640, pane => wholeSlideAndNotes(pane, 'default pane in a 1280x640 window')),
}

export const PaneDeckFloorInTinyWindow: Story = {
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

export const PaneDeckSlideFitsAt420: Story = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck slide fills the pane at 420px',
  beforeEach: forgetSplit,
  play: async () => { await slideFillsStage(420) },
}

const fades = (body: HTMLElement) => {
  const seen: Parameters<HTMLElement['animate']>[0][] = []
  const animate = body.animate
  body.animate = (frames, options) => {
    seen.push(frames)
    return animate.call(body, frames, options)
  }
  return { seen, stop: () => { body.animate = animate } }
}

const dragTo = async (pane: HTMLElement, wide: boolean) => {
  const key = wide ? '{ArrowLeft}' : '{ArrowRight}'
  for (let i = 0; i < 80 && (pane.getBoundingClientRect().width >= 520) !== wide; i++) await userEvent.keyboard(key)
}

export const PaneDeckViewFadesAt520: Story = {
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

export const PaneDeckViewSwitchesAt520WithReducedMotion: Story = {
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
const paneStrip = (width: number): Story => ({
  ...page('/workbench', { setup: deckSession }),
  name: `Pane deck at ${width}px puts the slides in a row between the toolbar and the slide`,
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(width)
    await waitFor(() => {
      const box = (q: string) => part(pane, q).getBoundingClientRect()
      const bar = box('.dk-slidebar'), strip = box('.dk-strip'), canvas = box('.dk-canvas')
      expect(part(pane, '.dk-strip [role=listbox]').getAttribute('aria-orientation'), `${width}px: the slides are a row`).toBe('horizontal')
      expect(strip.top, `${width}px: the slides start under the toolbar`).toBeGreaterThanOrEqual(bar.bottom - 1)
      expect(strip.bottom, `${width}px: the slides end above the slide`).toBeLessThanOrEqual(canvas.top + 1)
      const parts = [...pane.querySelectorAll('.dk-slidebar > *, .dk-slidebar > * > button')].map(c => c.getBoundingClientRect()).filter(r => r.width > 0 && r.height > 0)
      expect(Math.max(...parts.map(r => r.top)), `${width}px: the toolbar is one row`).toBeLessThan(Math.min(...parts.map(r => r.bottom)))
      for (const option of pane.querySelectorAll('.dk-strip [role=option]')) expect(option.getBoundingClientRect().height, `${width}px: a thumbnail is at least 44px tall`).toBeGreaterThanOrEqual(44)
      expect(canvas.width, `${width}px: the slide`).toBeGreaterThanOrEqual(220)
    })
  },
})
export const PaneDeckStripAt420 = paneStrip(420)
export const PaneDeckStripAt520 = paneStrip(520)
export const PaneDeckExpandedKeepsSideStrip: Story = {
  ...page('/workbench', { setup: () => deckSession() + '&expand=1' }),
  name: 'Pane deck expanded keeps the slides in a column beside the slide',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await shown()
    await waitFor(() => expect(pane.closest<HTMLElement>('.split')!.dataset['mode']).toBe('expanded'))
    await waitFor(() => {
      expect(part(pane, '.dk-strip [role=listbox]').getAttribute('aria-orientation')).toBe('vertical')
      expect(part(pane, '.dk-strip').getBoundingClientRect().right).toBeLessThanOrEqual(part(pane, '.dk-canvas').getBoundingClientRect().left)
    })
  },
}

export const PaneDeckSlideFitsAt640: Story = {
  ...page('/workbench', { setup: deckSession }),
  name: 'Pane deck slide fills the pane at 640px',
  beforeEach: forgetSplit,
  play: () => notesFillPane(640),
}


const LONG_POINT = 'Thành phố Hồ Chí Minh và các tỉnh lân cận phía Đông Nam Bộ'
function chartPaneSession() {
  const to = deckSession()
  const chart: Slide = { id: 'pane-long-chart', layout: 'chart', title: 'Doanh thu theo vùng', body: '', notes: '', source: '', chart: { label: 'Doanh thu', unit: 'tỷ đồng', series: [{ label: LONG_POINT, value: 40 }, { label: 'Hà Nội', value: 70 }] } }
  update(s => ({ documents: s.documents.map(d => d.id === DECK ? { ...d, slides: [chart, ...d.slides!] } : d) }))
  return to
}

export const PaneDeckChartLabelEllipsis: Story = {
  ...page('/workbench', { setup: chartPaneSession }),
  name: 'Pane deck at 520 ends an overlong chart point label in an ellipsis',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(520)
    const input = await waitFor(() => {
      const found = pane.querySelector<HTMLInputElement>('.dk-data .dk-rows-row [data-field="label"]')
      expect(found, 'the first point label').not.toBeNull()
      return found!
    })
    await expect(input).toHaveValue(LONG_POINT)
    await expect(input.scrollWidth, `the long point label is cut at 520px (scroll ${input.scrollWidth}, client ${input.clientWidth})`).toBeGreaterThan(input.clientWidth)
    await expect(getComputedStyle(input).textOverflow).toBe('ellipsis')
  },
}

const LONG_PROJECT = 'Northwind partner onboarding and regional pricing review'
const LONG_TEAM = 'Customer success and partner marketing'
const CHIP_MAX = 320
function longScopeSession() {
  const to = deckSession()
  update(s => ({
    projects: s.projects.map(p => p.id === 'q1-launch' ? { ...p, name: LONG_PROJECT } : p),
    teams: s.teams.map(t => t.id === 'mkt' ? { ...t, name: LONG_TEAM } : t),
  }))
  return to
}

export const PaneDeckLongScopeAt420: Story = {
  ...page('/workbench', { setup: longScopeSession }),
  name: 'Pane deck at 420 shows the long team chip whole and cuts the long project chip at the widest a chip can be',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(420)
    await waitFor(() => expect(pane.querySelector('.dk-doc.is-narrow'), 'the pane deck is in its narrow layout').not.toBeNull())
    await new Promise(ok => requestAnimationFrame(() => requestAnimationFrame(ok)))
    const head = part(pane, '.dk-head').getBoundingClientRect()
    for (const [name, cut] of [[LONG_PROJECT, true], [LONG_TEAM, false]] as const) {
      const chip = within(pane).getByRole('button', { name: new RegExp(name) })
      const box = chip.getBoundingClientRect()
      await expect(box.left >= head.left - 1 && box.right <= head.right + 1, `${name} sits inside the head`).toBe(true)
      const label = chip.querySelector<HTMLElement>('.ws-chip-cut')!
      await expect(label, `${name} has a label that can end in an ellipsis`).not.toBeNull()
      await expect(getComputedStyle(label).textOverflow, `${name} ends in an ellipsis`).toBe('ellipsis')
      await expect(label.scrollWidth > label.clientWidth, `${name} is ${cut ? 'cut' : 'whole'} at 420px (scroll ${label.scrollWidth}, client ${label.clientWidth})`).toBe(cut)
      if (!cut) continue
      const row = chip.closest('.ws-doc-chips')!, style = getComputedStyle(row)
      const widest = Math.min(CHIP_MAX, row.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight))
      await expect(Math.round(Math.abs(box.width - widest)), `${name} is cut at 420px only once it is as wide as a chip can be`).toBeLessThanOrEqual(1)
    }
  },
}

const PANE_ROWS = Array.from({ length: 16 }, (_, i) => ['Quận ' + (i + 1), String(100 + i * 10), String(110 + i * 10)])
function tablePaneSession(rows = PANE_ROWS) {
  const to = deckSession()
  const table: Slide = { id: 'pane-long-table', layout: 'table', title: 'The pilot beat plan', body: '', notes: '', source: '', table: { columns: ['Item', 'Plan', 'Actual'], rows } }
  update(s => ({ documents: s.documents.map(d => d.id === DECK ? { ...d, slides: [table, ...d.slides!] } : d) }))
  return to
}
const XS = 12

export const PaneDeckTableOffSlideAt420: Story = {
  ...page('/workbench', { setup: tablePaneSession }),
  name: 'Pane deck at 420 lists the rows past the slide under the card in readable type',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(420)
    const block = await waitFor(() => part(pane, '.dk-off'))
    const blockType = parseFloat(getComputedStyle(block.querySelector('.dk-slide-table')!).fontSize)
    await expect(blockType, 'the block never goes below the extra-small text size').toBeGreaterThanOrEqual(XS - .1)
    const cardCells = [...part<HTMLTableRowElement>(pane, '.dk-canvas .dk-slide-table tbody tr').cells].map(td => td.getBoundingClientRect())
    const blockCells = [...block.querySelector<HTMLTableRowElement>('tbody tr')!.cells].map(td => td.getBoundingClientRect())
    for (let i = 1; i < cardCells.length; i++) await expect(Math.abs(blockCells[i]!.right - cardCells[i]!.right), `column ${i + 1} ends where the card's does`).toBeLessThanOrEqual(2)
    await expect(Math.abs(blockCells[0]!.left - cardCells[0]!.left), 'the first column starts where the card’s does').toBeLessThanOrEqual(2)
    const wrap = part(pane, '.dk-canvas-wrap')
    await expect(wrap.scrollHeight, 'the canvas does not scroll inside the pane').toBeLessThanOrEqual(wrap.clientHeight + 1)
    const narrow = [...block.querySelectorAll('tbody td')].flatMap(td => {
      const field = td.querySelector('textarea')!, look = getComputedStyle(td)
      const room = td.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight)
      const width = field.getBoundingClientRect().width
      return Math.abs(width - room) <= 1 ? [] : [`${field.getAttribute('aria-label')}: ${Math.round(width)} of ${Math.round(room)}`]
    })
    await expect(JSON.stringify(narrow), 'every field in Not on the slide spans its cell at 420').toBe('[]')
  },
}

export const PaneDeckTableTabToLastOffRowAt420: Story = {
  ...page('/workbench', { setup: tablePaneSession }),
  name: 'Pane deck at 420 keeps the row Tab reaches in Not on the slide inside the pane',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(420)
    const block = await waitFor(() => part(pane, '.dk-off'))
    const stage = part(pane, '.dk-stage')
    const rows = block.querySelectorAll('tbody tr')
    const last = rows[rows.length - 1]!.querySelector('textarea')!.getAttribute('aria-label')
    await expect(stage.scrollHeight, 'the pane scrolls, so the last row starts out of view').toBeGreaterThan(stage.clientHeight + 1)
    block.querySelector<HTMLTextAreaElement>('tbody textarea')!.focus()
    for (let i = 0; i < rows.length * 3 && document.activeElement!.getAttribute('aria-label') !== last; i++) await userEvent.tab()
    await expect(document.activeElement!.getAttribute('aria-label'), 'Tab reaches the last row').toBe(last)
    await waitFor(() => {
      const view = stage.getBoundingClientRect(), row = document.activeElement!.closest('tr')!.getBoundingClientRect()
      expect(JSON.stringify({ top: row.top >= view.top - 1, bottom: row.bottom <= view.bottom + 1 }), `the row at ${Math.round(row.top)} to ${Math.round(row.bottom)} sits inside the pane at ${Math.round(view.top)} to ${Math.round(view.bottom)}`).toBe(JSON.stringify({ top: true, bottom: true }))
    })
  },
}

export const PaneDeckTableClickOffRowShowsCaptionAt420: Story = {
  ...page('/workbench', { setup: () => tablePaneSession(Array.from({ length: 40 }, (_, i) => [`Quận ${i + 1}`, String(100 + i * 10), String(110 + i * 10)])) }),
  name: 'Pane deck at 420 scrolls the Not on the slide caption back into view when a row under it is clicked',
  beforeEach: forgetSplit,
  play: async () => {
    const pane = await paneAt(420)
    const block = await waitFor(() => part(pane, '.dk-off'))
    const stage = part(pane, '.dk-stage')
    const field = block.querySelector('tbody textarea')!
    await waitFor(() => {
      stage.scrollTop += field.closest('tr')!.getBoundingClientRect().top - stage.getBoundingClientRect().top
      expect(block.querySelector('caption')!.getBoundingClientRect().bottom, `the caption starts above the pane: scrolled ${stage.scrollTop} of ${stage.scrollHeight - stage.clientHeight}, ${block.querySelectorAll("tbody tr").length} rows in the block`).toBeLessThanOrEqual(stage.getBoundingClientRect().top + 1)
    })
    await userEvent.click(field)
    await waitFor(() => {
      const view = stage.getBoundingClientRect(), caption = block.querySelector('caption')!.getBoundingClientRect()
      expect(Math.round(caption.top - view.top), `the caption at ${Math.round(caption.top)} shows inside the pane from ${Math.round(view.top)}`).toBeGreaterThanOrEqual(-1)
    })
  },
}

const ADDED: Slide = { id: 'run-last-slide', layout: 'action', title: 'What the 2026 filings add', body: 'Pharmacy count by province\nLicensing time by province\nRent per square metre by province', source: '', notes: '' }

function reviewedDeckSession({ retitle = false } = {}) {
  const to = deckSession()
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== DECK) return d
      const kept = retitle ? d.slides!.map((slide, i) => (i === 1 ? { ...slide, title: slide.title + ', checked against the 2026 filings' } : slide)) : d.slides!
      const after = [...kept, ADDED]
      const at = (n: number) => `2026-12-16T09:${10 + n}:00`
      return { ...d, slides: after, versions: [{ n: 3, at: at(3), by: 'legan', note: 'Legan added a slide', slides: after }, { n: 2, at: at(2), by: 'legan', note: 'Saved', slides: d.slides! }, { n: 1, at: at(1), by: 'legan', note: 'Made the deck', slides: d.slides! }] }
    }),
    documentVersions: [1, 2, 3].map(n => ({ id: `ver_${DECK}_${n}`, document: DECK, kind: 'deck', n, rev: n, at: `2026-12-16T09:${10 + n}:00.000Z`, applied: true, bytes: 1200, restoredFrom: null, title: 'Land review deck', reason: n === 3 ? 'agent' : 'edit', run: n === 3 ? 'run-pane-deck-1' : null, by: 'legan' } as DocumentVersion)),
  }))
  requestReview(DECK, 3)
  return to
}

const scrollStill = (box: HTMLElement) => new Promise<void>(ok => {
  let last = -1
  const tick = () => {
    if (box.scrollTop === last) return ok()
    last = box.scrollTop
    requestAnimationFrame(() => requestAnimationFrame(tick))
  }
  tick()
})

async function reviewEndClear(label: string) {
  const pane = await screen.findByRole('complementary', { name: 'Document pane' })
  const bar = await within(pane).findByRole('toolbar', { name: 'Review changes' })
  await waitFor(() => expect(bar).toHaveTextContent('1 of'))
  const slide = await waitFor(() => part(pane, '.ws-reviewing .dr-slide[data-slide="run-last-slide"]'))
  const box = bar.closest<HTMLElement>('.ds-body, .panel-body')!
  await expect(box, `${label}: the step bar sits in the scrolling body`).not.toBeNull()
  const gap = () => box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
  await waitFor(() => {
    expect(slide.getBoundingClientRect().top, `${label}: Review lands with the added slide in view`).toBeGreaterThanOrEqual(box.getBoundingClientRect().top)
    expect(bar.getBoundingClientRect().top - slide.getBoundingClientRect().bottom, `${label}: Review lands with the added slide clear of the step bar`).toBeGreaterThanOrEqual(gap() - 0.5)
  })
  await scrollStill(box)
  box.scrollTop = box.scrollHeight
  await scrollStill(box)
  const end = [...pane.querySelectorAll('.ws-reviewing .dr-slide')].at(-1)!
  await expect(end, `${label}: the added slide is the last one`).toBe(slide)
  const seen = Math.min(box.getBoundingClientRect().bottom, pane.getBoundingClientRect().bottom, innerHeight)
  const facts = `${box.className} ${Math.round(box.getBoundingClientRect().top)}-${Math.round(box.getBoundingClientRect().bottom)}, pane ${Math.round(pane.getBoundingClientRect().width)}x${Math.round(pane.getBoundingClientRect().height)} to ${Math.round(pane.getBoundingClientRect().bottom)}, window ${innerWidth}x${innerHeight}, bar ${Math.round(bar.getBoundingClientRect().top)}-${Math.round(bar.getBoundingClientRect().bottom)}, scroll ${box.scrollTop}/${box.scrollHeight - box.clientHeight}`
  await expect(Math.round(bar.getBoundingClientRect().bottom), `${label}: the step bar is in view (${facts})`).toBeLessThanOrEqual(Math.round(seen))
  const below = box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
  await expect(bar.getBoundingClientRect().top - end.getBoundingClientRect().bottom, `${label}: room above the step bar at the end, at least its ${Math.round(below)}px below (${facts})`).toBeGreaterThanOrEqual(below - 0.5)
}

async function paneWidth(width: number) {
  const pane = await shown(false)
  screen.getByRole('separator', { name: 'Resize document pane' }).focus()
  await userEvent.keyboard('{End}')
  const narrowest = pane.getBoundingClientRect().width
  const steps = Math.round((width - narrowest) / 8)
  for (let i = 0; i < steps; i++) await userEvent.keyboard('{ArrowLeft}')
  await waitFor(() => expect(Math.abs(pane.getBoundingClientRect().width - width), 'pane width').toBeLessThanOrEqual(4))
}

const reviewStory = (name: string, play: () => Promise<void>, query = ''): Story => ({
  ...page('/workbench', { setup: () => reviewedDeckSession() + query }),
  name,
  beforeEach: () => {
    localStorage.removeItem('legan.reviewed.' + DECK)
    return forgetSplit()
  },
  play,
})

export const PaneDeckReviewEndClearOfBar = reviewStory('Pane deck in Review ends above the step bar', async () => {
  await shown(false)
  await reviewEndClear('default pane')
})

export const PaneDeckReviewEndExpanded = reviewStory('Pane deck in Review, expanded, ends above the step bar', async () => {
  await shown(false)
  await reviewEndClear('expanded pane')
}, '&expand=1')

export const PaneDeckReviewEndAt420 = reviewStory('Pane deck in Review at 420px ends above the step bar', async () => {
  await paneWidth(420)
  await reviewEndClear('pane at 420px')
})

export const PaneDeckReviewEndAt520 = reviewStory('Pane deck in Review at 520px ends above the step bar', async () => {
  await paneWidth(520)
  await reviewEndClear('pane at 520px')
})

export const PaneDeckReviewNextToLastAt420: Story = {
  ...page('/workbench', { setup: () => reviewedDeckSession({ retitle: true }) }),
  name: 'Pane deck Review Next reaches the last change clear of the step bar at 420px',
  beforeEach: () => {
    localStorage.removeItem('legan.reviewed.' + DECK)
    return forgetSplit()
  },
  play: async () => {
    await paneWidth(420)
    const pane = await screen.findByRole('complementary', { name: 'Document pane' })
    const bar = await within(pane).findByRole('toolbar', { name: 'Review changes' })
    await waitFor(() => expect(bar).toHaveTextContent('1 of 2'))
    const next = within(bar).getByRole('button', { name: 'Next change' })
    await userEvent.click(next)
    await waitFor(() => expect(bar).toHaveTextContent('2 of 2'))
    await expect(next, 'Next stops at the last change').toBeDisabled()
    const slide = part(pane, '.ws-reviewing .dr-slide[data-slide="run-last-slide"]')
    const box = bar.closest<HTMLElement>('.ds-body, .panel-body')!
    await waitFor(() => {
      const below = box.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom
      expect(slide.getBoundingClientRect().top, 'the last change is in view after Next at 420px').toBeGreaterThanOrEqual(box.getBoundingClientRect().top)
      expect(bar.getBoundingClientRect().top - slide.getBoundingClientRect().bottom, `the last change clears the step bar by its ${Math.round(below)}px below, after Next at 420px`).toBeGreaterThanOrEqual(below - 0.5)
    }, { timeout: 3000 })
    await scrollStill(box)
  },
}

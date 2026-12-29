import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { ActionMenu, OverlayHost } from '../../../design-system/index.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { getDeck, setSlides } from './deckModel.ts'
import { slideFrom } from './deckSlides.ts'
import { downloadItems } from './documentMenu.ts'
import { addDeck } from './storySetups.ts'
import { addPaintedDeck, paintedDoc, paintedSample, paintedVersion, serve } from '../../../lib/remote/testing/paintedDeck.ts'

export default {
  title: 'Pages/Slide deck',
  id: 'pages-slide-deck',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Served = ReturnType<typeof serve>

let server: Served | null = null

const [first, second] = paintedSample.slides as [typeof paintedSample.slides[number], typeof paintedSample.slides[number]]
const SECOND = `Slide 2: ${second.title}`

const deckPage = (id: string, answers: Parameters<typeof serve>[0], { versions, query = '' }: { versions?: Parameters<typeof addPaintedDeck>[1]; query?: string } = {}) => page('/document/' + id + query, {
  setup: () => { addPaintedDeck(id, versions) },
  beforeEach: () => {
    server = serve(answers)
    return () => server?.restore()
  },
})

const textIn = (slide: HTMLElement) => slide.shadowRoot!.querySelector('.page')!.textContent
const canvasOf = (root: HTMLElement) => root.querySelector<HTMLElement>('.dk-canvas .ps')!

export const Opened: Story = {
  ...deckPage('slides-opened', { '/documents/slides-opened/slides': () => ({ body: paintedSample }) }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('group', { name: `Slide 1: ${first.title}` })).toBeVisible()
    const strip = canvas.getByRole('listbox', { name: 'Slides' })
    await userEvent.click(within(strip).getByRole('option', { name: SECOND }))
    const shown = await canvas.findByRole('group', { name: SECOND })
    await expect(textIn(shown)).toContain('$13.4M')
    const box = shown.getBoundingClientRect(), painted = shown.shadowRoot!.querySelector('.page')!.getBoundingClientRect()
    await expect(Math.abs(painted.width - box.width), 'the slide fills its box').toBeLessThan(1)
    await expect(Math.abs(painted.height - box.height), 'the slide keeps its shape').toBeLessThan(1)
    await userEvent.keyboard('{ArrowDown}')
    await expect(await canvas.findByText('Slide 3 of 4')).toBeVisible()
    await userEvent.keyboard('{Home}{ArrowDown}')
    await expect(canvas.getByRole('note', { name: 'Slide 2 speaker notes' })).toHaveTextContent('Revenue was under budget in all five')
    for (const name of ['New slide', 'Duplicate slide', 'Delete slide', 'Save version', /^Layout: /]) await expect(canvas.queryByRole('button', { name })).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Ask Legan about slide 2' }))
    await waitFor(() => expect(screen.getByRole('group', { name: 'Asking about' })).toHaveTextContent('Slide 2'))
  },
}

export const Read: Story = {
  ...deckPage('slides-read', { '/documents/slides-read/slides': () => ({ body: paintedSample }) }, { query: '?view=reading' }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByRole('group', { name: SECOND })).toBeInTheDocument()
    await expect(canvas.getByRole('note', { name: 'Slide 2 speaker notes' })).toBeInTheDocument()
    await userEvent.click(canvas.getByRole('button', { name: 'Open slide 2 in Layout' }))
    await expect(await canvas.findByText('Slide 2 of 4')).toBeVisible()
    await userEvent.click(canvas.getByRole('radio', { name: 'Reading' }))
    await waitFor(() => expect(canvas.getByRole('group', { name: SECOND })).toBeVisible())
  },
}

let release = () => {}

export const Loading: Story = {
  ...deckPage('slides-loading', { '/documents/slides-loading/slides': () => ({ body: paintedSample, wait: new Promise<void>(done => { release = done }) }) }),
  play: async ({ canvasElement, parameters }) => {
    await waitFor(() => expect(canvasElement.querySelector('.pd-held .dk-canvas')).toBeVisible())
    await expect(within(canvasElement).getByText('Loading slides')).toBeVisible()
    if (parameters['held']) return
    const held = canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect()
    release()
    await waitFor(() => expect(canvasOf(canvasElement)).toBeVisible())
    const shown = canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect()
    await expect([shown.left, shown.top, shown.width].map(Math.round), 'the slide lands where its placeholder was').toEqual([held.left, held.top, held.width].map(Math.round))
  },
}

export const LoadingHeld: Story = { ...Loading, parameters: { held: true } }

const LONG_NOTES = Array.from({ length: 8 }, (_, i) => `${i + 1}. Say what changed since the last quarter, then stop for questions.`).join('\n')
const withNotes = { ...paintedSample, slides: paintedSample.slides.map((slide, i) => ({ ...slide, notes: i ? '' : LONG_NOTES })) }

export const NotesArrive: Story = {
  ...deckPage('slides-notes', { '/documents/slides-notes/slides': () => ({ body: withNotes, wait: new Promise<void>(done => { release = done }) }) }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const place = () => {
      const { left, top, width } = canvasElement.querySelector('.dk-canvas')!.getBoundingClientRect()
      return [left, top, width].map(Math.round)
    }
    await waitFor(() => expect(canvasElement.querySelector('.pd-held .dk-canvas')).toBeVisible())
    const held = place()
    release()
    const notes = await canvas.findByRole('note', { name: 'Slide 1 speaker notes' })
    await expect(place(), 'the slide stays where it was when long notes arrive').toEqual(held)
    notes.scrollTop = notes.scrollHeight
    await expect(notes.scrollTop, 'long notes scroll in their own place').toBeGreaterThan(0)
    const strip = within(canvas.getByRole('listbox', { name: 'Slides' }))
    await userEvent.click(strip.getByRole('option', { name: SECOND }))
    await expect(await canvas.findByRole('note', { name: 'Slide 2 speaker notes' })).toHaveTextContent('No notes for this slide.')
    await expect(place(), 'a slide without notes stands in the same place').toEqual(held)
    await userEvent.click(strip.getByRole('option', { name: `Slide 1: ${first.title}` }))
    await expect((await canvas.findByRole('note', { name: 'Slide 1 speaker notes' })).scrollTop, 'the notes of a slide start at their first line').toBe(0)
    await expect(place()).toEqual(held)
  },
}

let reachable = false

export const LoadFailed: Story = {
  ...deckPage('slides-failed', { '/documents/slides-failed/slides': () => (reachable ? { body: paintedSample } : { status: 503, body: { error: { code: 'unavailable' } } }) }),
  play: async ({ canvasElement, parameters }) => {
    reachable = false
    const canvas = within(canvasElement)
    const alert = await canvas.findByRole('alert')
    await expect(alert).toHaveTextContent('Couldn’t load the slidesYour deck is safe. Try again in a moment.')
    await expect(canvas.getByRole('textbox', { name: 'Title' })).toHaveValue(first.title)
    if (parameters['held']) return
    reachable = true
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }))
    await expect(await canvas.findByRole('group', { name: `Slide 1: ${first.title}` })).toBeVisible()
    reachable = false
  },
}

export const LoadFailedHeld: Story = { ...LoadFailed, parameters: { held: true } }

export const DownloadMenu: Story = {
  ...deckPage('slides-download', {
    '/documents/slides-download/slides': () => ({ body: paintedSample }),
    '/documents/slides-download/export': () => ({ file: 'Q3 2026 board update.pptx' }),
    '/documents/slides-download/export?format=pdf': () => ({ file: 'Q3 2026 board update.pdf' }),
  }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('group', { name: `Slide 1: ${first.title}` })
    const saved: string[] = []
    const keep = (e: MouseEvent) => {
      const link = e.target
      if (!(link instanceof HTMLAnchorElement) || !link.download) return
      saved.push(link.download)
      e.preventDefault()
    }
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = function () { keep({ target: this, preventDefault() {} } as unknown as MouseEvent) }
    try {
      const open = () => userEvent.click(canvas.getByRole('button', { name: 'Download' }))
      await open()
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PDF' }))
      await waitFor(() => expect(saved).toEqual(['Q3 2026 board update.pdf']))
      await open()
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
      await waitFor(() => expect(saved).toEqual(['Q3 2026 board update.pdf', 'Q3 2026 board update.pptx']))
      await open()
      await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Download as PDF' })).toBeVisible())
    } finally {
      HTMLAnchorElement.prototype.click = click
    }
  },
}

const refused = (code: string, line: string, button: string | null): Story => {
  const id = 'refused-' + code.replaceAll('_', '-')
  return {
    ...deckPage(id, {
      [`/documents/${id}/slides`]: () => ({ body: paintedSample }),
      [`/documents/${id}/export`]: () => ({ status: code.includes('_too_') ? 422 : 503, body: { error: { code, message: 'internal words' } } }),
    }),
    play: async ({ canvasElement }) => {
      await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Download' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
      const told = (await screen.findByText(line)).closest<HTMLElement>('.toast')!
      await waitFor(() => expect(told).toBeVisible())
      await expect(within(told).queryAllByRole('button').map(each => each.textContent).filter(Boolean)).toEqual(button ? [button] : [])
    },
  }
}

export const DownloadTooLarge = refused('document_too_large', 'Too large to download', 'How to split it')
export const DeckTooLargeForPowerPoint = refused('deck_too_large', 'Too large for PowerPoint', 'Download PDF')
export const DownloadTooSlow = refused('document_too_slow', 'Took too long to make', 'How to split it')
export const DownloadNotMade = refused('file_not_made', 'Couldn’t make the file', 'Try again')
export const DownloadBusy = refused('files_busy', 'Busy. Try again in a minute.', null)

const LONGEST = 'No PDF for some letters'
const { kind: _, ...minutes } = { ...paintedDoc('minutes'), title: 'Minutes' }

export const PdfLettersMenu: Story = {
  render: () => <OverlayHost><ActionMenu label="Download" icon="docRow" align="start" items={downloadItems(minutes, { onPrint: () => {} }) ?? []} /></OverlayHost>,
  beforeEach: () => {
    update(s => ({ documents: [minutes, ...s.documents.filter(d => d.id !== minutes.id)] }))
    server = serve({
      '/documents/minutes/export': () => ({ file: 'Minutes.docx' }),
      '/documents/minutes/export?format=pdf': () => ({ status: 422, body: { error: { code: 'pdf_letters', message: LONGEST } } }),
    })
    return () => {
      server?.restore()
      update(s => ({ documents: s.documents.filter(d => d.id !== minutes.id) }))
    }
  },
}

async function wordInstead(doc: Document, win: Window & typeof globalThis, most: number) {
  const user = userEvent.setup({ document: doc })
  const body = within(doc.body)
  const saved: string[] = []
  const click = win.HTMLAnchorElement.prototype.click
  win.HTMLAnchorElement.prototype.click = function () { saved.push(this.download) }
  try {
    await user.click(body.getByRole('button', { name: 'Download' }))
    await user.click(await body.findByRole('menuitem', { name: 'Download as PDF' }))
    const line = await body.findByText(LONGEST)
    const told = line.closest<HTMLElement>('.toast')!
    await waitFor(() => expect(told).toBeVisible())
    const button = within(told).getByRole('button', { name: 'Download Word' })
    const words = doc.createRange()
    words.selectNodeContents(line)
    await expect(new Set([...words.getClientRects()].map(rect => Math.round(rect.top))).size, 'lines the message takes').toBeLessThanOrEqual(most)
    const [text, press, box] = [words, button, told].map(each => each.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect]
    await expect(text.right, 'the line ends before the button').toBeLessThanOrEqual(press.left)
    await expect(box.left, 'the message starts inside the page').toBeGreaterThanOrEqual(0)
    await expect(Math.max(press.right, box.right), 'the message ends inside the page').toBeLessThanOrEqual(win.innerWidth)
    await expect(saved).toEqual([])
    await user.click(button)
    await waitFor(() => expect(saved).toEqual(['Minutes.docx']))
  } finally {
    win.HTMLAnchorElement.prototype.click = click
  }
}

export const PdfLetters: Story = {
  ...PdfLettersMenu,
  play: async ({ canvasElement }) => {
    await wordInstead(canvasElement.ownerDocument, window, 1)
    await expect(server!.asked).toEqual(['GET /documents/minutes/export?format=pdf', 'GET /documents/minutes/export'])
  },
}

const LETTERS_MENU = 'pages-slide-deck--pdf-letters-menu'

export const PdfLettersAt320: Story = {
  ...inFrame(LETTERS_MENU, 320, 'A refused PDF at 320 px'),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, LETTERS_MENU, found => found.querySelector('button[aria-label="Download"]'))
    await wordInstead(doc, win, 3)
  },
}

const before = { ...paintedSample, rev: 1, slides: paintedSample.slides.slice(0, 3) }

export const History: Story = {
  ...deckPage('slides-history', {
    '/documents/slides-history/slides': () => ({ body: paintedSample }),
    '/documents/slides-history/versions/1/slides': () => ({ body: before }),
    '/documents/slides-history/versions/2/slides': () => ({ body: paintedSample }),
    '/documents/slides-history/versions/1/restore': () => ({ body: { rev: 5 } }),
  }, { versions: [paintedVersion('slides-history', 1), paintedVersion('slides-history', 2)] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('group', { name: `Slide 1: ${first.title}` })
    await userEvent.click(canvas.getByRole('button', { name: 'Version history' }))
    const dialog = within(await screen.findByRole('dialog', { name: /^History for/ }))
    await expect((await dialog.findAllByRole('group', { name: /^Slide 4: / }))[0]).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('option', { name: /version 1/i }))
    await expect(await dialog.findByRole('group', { name: /^Removed slide: / })).toBeInTheDocument()
    await userEvent.click(dialog.getByRole('button', { name: 'Restore version' }))
    await waitFor(() => expect(server!.asked).toContain('POST /documents/slides-history/versions/1/restore'))
  },
}

const storedSlides = ['Plan for July', 'Open on Monday'].map((title, i) => ({ id: `old-${i}`, layout: 'action', title, body: 'Two people at the counter', notes: '', source: '' }))

export const HistoryOfStoredSlides: Story = {
  ...deckPage('slides-stored', {
    '/documents/slides-stored/slides': () => ({ body: paintedSample }),
    '/documents/slides-stored/versions/2/slides': () => ({ body: paintedSample }),
    '/documents/slides-stored/versions/1': () => ({ body: { version: { ...paintedVersion('slides-stored', 1), slides: storedSlides } } }),
  }, { versions: [paintedVersion('slides-stored', 1), paintedVersion('slides-stored', 2)] }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('group', { name: `Slide 1: ${first.title}` })
    await userEvent.click(canvas.getByRole('button', { name: 'Version history' }))
    const dialog = within(await screen.findByRole('dialog', { name: /^History for/ }))
    await userEvent.click(await dialog.findByRole('option', { name: /version 1/i }))
    await expect((await dialog.findAllByText('Open on Monday'))[0]).toBeVisible()
    await expect(server!.asked).toContain('GET /documents/slides-stored/versions/1')
    await expect(dialog.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

const noRequests = () => {
  server = serve({})
  return () => server?.restore()
}

export const DemoDeck: Story = {
  ...page('/document/mekong-dd-view', { beforeEach: noRequests }),
  play: async ({ canvasElement }) => {
    const deck = within(canvasElement)
    await expect(await deck.findByText('Slide 1 of 9')).toBeVisible()
    await userEvent.click(await deck.findByRole('option', { name: /^Slide 4: Recurring EBITDA is 24,5 tỷ đồng/ }))
    await expect(await deck.findByText('Slide 4 of 9')).toBeVisible()
    await expect(textIn(canvasOf(canvasElement))).toContain('27,3')
    await expect(deck.getByRole('note', { name: 'Slide 4 speaker notes' })).toHaveTextContent('The insurance payment came once')
    await expect(deck.getByText('The slides in this demo are read-only.')).toBeVisible()
    await expect(deck.queryByRole('button', { name: 'Version history' })).toBeNull()
    await expect(deck.getByRole('button', { name: 'Download as PowerPoint' })).toBeVisible()
    await userEvent.click(deck.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.ps')?.shadowRoot?.querySelector('.page')).toHaveTextContent('Recurring EBITDA is 24,5'))
    await userEvent.keyboard('{Escape}')
    await expect(server!.asked, 'requests a demo deck tries').toEqual([])
  },
}

export const DemoDeckStill: Story = page('/document/mekong-dd-view', { beforeEach: noRequests })

export const DemoPlanDeck: Story = {
  ...page('/document/q1-launch-plan', { beforeEach: noRequests }),
  play: async ({ canvasElement }) => {
    const deck = within(canvasElement)
    await userEvent.click(await deck.findByRole('option', { name: /^Slide 3: Last year’s alert/ }))
    await waitFor(() => expect(textIn(canvasOf(canvasElement))).toContain('236'))
    await expect(server!.asked, 'requests a demo deck tries').toEqual([])
  },
}

const dataDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, [
    deck.slides![0]!,
    slideFrom({ layout: 'chart', title: 'Sales grew every year', chart: { label: 'Sales', unit: '', series: [{ label: '2025', value: 40 }, { label: '2026', value: 55 }] } }, 'data-chart'),
    slideFrom({ layout: 'table', title: 'The pilot beat its plan', table: { columns: ['Item', 'Plan'], rows: [['Cups', '1000']] } }, 'data-table'),
    slideFrom({ layout: 'action', title: 'Open the second shop', body: 'The lease is ready' }, 'data-text'),
  ])
}

export const DataLeavesWithItsSlide: Story = {
  ...page('/document/market-entry-deck', { setup: dataDeck }),
  name: 'The data under a chart or a table goes away with its slide',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    const open = async (n: number) => userEvent.click(await canvas.findByRole('option', { name: new RegExp(`^Slide ${n},`) }))
    const only = (name: string | null) => waitFor(() => expect(canvas.queryAllByRole('region', { name: /^(Chart data|Table)$/ }).map(one => one.querySelector('h2')!.textContent)).toEqual(name ? [name] : []))
    await open(2)
    await only('Chart data')
    await open(4)
    await canvas.findByRole('button', { name: 'Layout: Action title' })
    await only(null)
    await open(3)
    await only('Table')
    await open(2)
    await only('Chart data')
    await userEvent.click(canvas.getByRole('button', { name: 'Layout: Chart' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Action title' }))
    await canvas.findByRole('button', { name: 'Layout: Action title' })
    await only(null)
  },
}

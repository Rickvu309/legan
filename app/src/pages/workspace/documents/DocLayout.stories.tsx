import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, waitFor, within } from 'storybook/test'
import type { Block } from '../../../../../shared/index.ts'
import { paintedDoc } from '../../../lib/remote/testing/paintedDeck.ts'
import { update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import regular from './fonts/LeganPage-Regular.woff2?url'
import { scrollerOf } from './scroller.ts'

export default {
  title: 'Pages/Document pages',
  id: 'pages-document-pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

const TEXT = 'The shop on the corner sells more coffee in the first hour than in the rest of the morning, so the second counter opens at seven and closes at ten. '.repeat(4).trim()
const body = Array.from({ length: 40 }, (_, i): Block[] => [{ id: `head-${i}`, type: 'h', level: 1, text: `Part ${i + 1}` }, { id: `text-${i}`, type: 'p', text: TEXT }]).flat()
const { design: _design, kind: _kind, ...paper } = paintedDoc('late-font')

const nextFrame = () => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)))

let late: HTMLStyleElement

export const LateFont: StoryObj = {
  ...page('/document/late-font?view=layout', {
    setup: () => { update(s => ({ documents: [{ ...paper, title: 'Two counters', body }, ...s.documents] })) },
    beforeEach: () => {
      late = document.createElement('style')
      late.textContent = `@font-face { font-family: Calibri; src: url("${regular}") format("woff2"); size-adjust: 125%; }`
      return () => late.remove()
    },
  }),
  name: 'Document pages, the text you read stays in place when a font arrives late',
  play: async ({ canvasElement }) => {
    const sheets = () => pagesOf(canvasElement)
    await dividedInItsFont(canvasElement, 5)
    const sheet = sheets()[4]!
    const name = within(sheet).getAllByRole('heading').at(-1)!.textContent
    const heading = () => within(canvasElement).getByRole('heading', { name })
    await expect(heading().getBoundingClientRect().top - sheet.getBoundingClientRect().top, 'the heading is low on its page').toBeGreaterThan(sheet.getBoundingClientRect().height / 2)
    const pane = scrollerOf(heading())!
    const place = () => heading().getBoundingClientRect().top - pane.getBoundingClientRect().top
    pane.scrollTop += place() - 78
    await nextFrame()
    await expect(Math.abs(place() - 78)).toBeLessThan(2)
    const count = sheets().length
    document.head.append(late)
    await document.fonts.load('16px Calibri')
    await waitFor(() => expect(sheets().length, 'the wider font needs more pages').toBeGreaterThan(count))
    await expect(Math.abs(place() - 78), 'the heading stays where it was').toBeLessThan(4)
  },
}

const pagesOf = (canvasElement: HTMLElement) => within(canvasElement).queryAllByRole('region', { name: /^Page \d+ of/ })
const blocksOf = (sheet: HTMLElement) => [...sheet.querySelectorAll<HTMLElement>('[data-block]')]
const READING_LINE = 84

async function divideAgain(canvasElement: HTMLElement) {
  const divided = fn()
  const observer = new MutationObserver(divided)
  observer.observe(canvasElement.ownerDocument.querySelector('.dl-probe')!, { childList: true })
  document.fonts.dispatchEvent(new Event('loadingdone'))
  await waitFor(() => expect(divided, 'the pages are divided again').toHaveBeenCalled())
  observer.disconnect()
  await nextFrame()
}

async function dividedInItsFont(canvasElement: HTMLElement, more: number) {
  await waitFor(() => expect(pagesOf(canvasElement).length).toBeGreaterThan(more))
  await document.fonts.ready
  await divideAgain(canvasElement)
}

export const PageBreakStays: StoryObj = {
  ...page('/document/late-font?view=layout', {
    setup: () => { update(s => ({ documents: [{ ...paper, title: 'Two counters', body }, ...s.documents] })) },
  }),
  name: 'Document pages, the gap between two pages stays in place when fonts finish loading',
  play: async ({ canvasElement }) => {
    await dividedInItsFont(canvasElement, 5)
    const next = pagesOf(canvasElement)[3]!
    const pane = scrollerOf(next)!
    pane.scrollTop += next.getBoundingClientRect().top - pane.getBoundingClientRect().top - READING_LINE - 10
    const before = pane.scrollTop
    const opens = () => blocksOf(pagesOf(canvasElement)[3]!)[0]!.textContent
    const first = opens()
    await nextFrame()
    await divideAgain(canvasElement)
    await expect(opens(), 'the page begins with the same text').toBe(first)
    await expect(Math.abs(pane.scrollTop - before), 'the pages stay where they were').toBeLessThan(1)
  },
}

const lines = Array.from({ length: 200 }, (_, i): Block => ({ id: `line-${i}`, type: 'p', text: `Line ${i + 1}` }))

export const ShortLastPageStays: StoryObj = {
  ...page('/document/late-font?view=layout', {
    setup: () => { update(s => ({ documents: [{ ...paper, title: 'Two counters', body: lines }, ...s.documents] })) },
  }),
  name: 'Document pages, a short last page stays in place when fonts finish loading',
  play: async ({ canvasElement }) => {
    await dividedInItsFont(canvasElement, 2)
    const first = blocksOf(pagesOf(canvasElement)[2]!)[0]!.dataset['block']
    const kept = lines.slice(0, lines.findIndex(one => one.id === first) + 1)
    update(s => ({ documents: s.documents.map(one => (one.id === paper.id ? { ...one, body: kept } : one)) }))
    await waitFor(() => expect(pagesOf(canvasElement)).toHaveLength(3))
    const only = blocksOf(pagesOf(canvasElement)[2]!)
    await expect(only, 'the last page holds one line').toHaveLength(1)
    const pane = scrollerOf(only[0])!
    pane.scrollTop += only[0]!.getBoundingClientRect().bottom - pane.getBoundingClientRect().top - READING_LINE + 10
    const before = pane.scrollTop
    await expect(pane.scrollHeight - pane.clientHeight - before, 'there is room below').toBeGreaterThan(20)
    await nextFrame()
    await divideAgain(canvasElement)
    await expect(Math.abs(pane.scrollTop - before), 'the last page stays where it was').toBeLessThan(1)
  },
}

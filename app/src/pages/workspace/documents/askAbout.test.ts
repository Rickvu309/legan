import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Block, Slide } from '../../../../../shared/index.ts'
import { splitQuote, withQuote } from '../../assist/kit/quote.ts'
import { sectionOf, slideReference, slideText, textReference, tidyLabel, tidyQuote } from './askAbout.ts'

const BLOCKS: Block[] = [
  { id: 'a', type: 'p', text: 'Intro before any heading' },
  { id: 'h1', type: 'h', level: 1, text: 'Plan' },
  { id: 'b', type: 'p', text: 'Plan text' },
  { id: 'h2', type: 'h', text: '  Sales   by month ' },
  { id: 'c', type: 'li', text: 'March' },
  { id: 'h3', type: 'h', text: '' },
  { id: 'd', type: 'p', text: 'Under an empty heading' },
]

test('the label is the nearest heading at or above where the selection starts', () => {
  assert.equal(sectionOf(BLOCKS, 'c'), 'Sales by month')
  assert.equal(sectionOf(BLOCKS, 'h2'), 'Sales by month')
  assert.equal(sectionOf(BLOCKS, 'b'), 'Plan')
})

test('an empty heading is skipped for the one above it', () => {
  assert.equal(sectionOf(BLOCKS, 'd'), 'Sales by month')
})

test('text above every heading is named Selected text, never the document title the attached document already shows', () => {
  assert.deepEqual(textReference({ blocks: BLOCKS, blockId: 'a', text: 'Intro', title: 'Q3 plan' }), { label: 'Selected text', text: 'Intro' })
  assert.deepEqual(textReference({ blocks: BLOCKS, blockId: 'a', text: 'Intro', title: '' }), { label: 'Selected text', text: 'Intro' })
})

test('a heading that repeats the document title does not name the quote', () => {
  assert.deepEqual(textReference({ blocks: BLOCKS, blockId: 'b', text: 'Plan text', title: ' plan ' }), { label: 'Selected text', text: 'Plan text' })
  assert.deepEqual(textReference({ blocks: BLOCKS, blockId: 'c', text: 'March', title: 'Plan' }), { label: 'Sales by month', text: 'March' })
})

test('a selection of only spaces asks about nothing', () => {
  assert.equal(textReference({ blocks: BLOCKS, blockId: 'b', text: ' \n\u200b ', title: 'x' }), null)
})

test('a selection across blocks keeps its line breaks, without runs of blank lines or zero-width spaces', () => {
  assert.equal(tidyQuote('One\u200b\n\n\n\nTwo  \r\nThree'), 'One\n\nTwo\nThree')
})

test('a very long heading and a very long selection are cut with an ellipsis', () => {
  const label = tidyLabel('Word '.repeat(60))
  assert.equal(label.length, 120)
  assert.ok(label.endsWith('…'))
  const quote = tidyQuote('x'.repeat(5000))
  assert.equal(quote.length, 1200)
  assert.ok(quote.endsWith('…'))
})

test('a slide quotes its words under its number and title', () => {
  const slides = [
    { id: 's1', layout: 'title', title: 'Q3 review', body: 'For the board' },
    { id: 's2', layout: 'chart', title: 'Sales doubled', body: 'Mostly March', source: 'Finance', chart: { label: 'Sales', unit: 'k', series: [{ label: 'Jan', value: 4 }, { label: 'Mar', value: 8 }] } },
    { id: 's3', layout: 'table', title: 'Costs', body: '', table: { columns: ['Item', 'Cost'], rows: [['Rent', '3']] } },
    { id: 's4', layout: 'action', title: '', body: '' },
  ] as Slide[]
  assert.deepEqual(slideReference(slides, 's1'), { label: 'Slide 1: Q3 review', text: 'Q3 review\nFor the board' })
  assert.equal(slideText(slides[1]!), 'Sales doubled\nSales\nJan: 4k\nMar: 8k\nMostly March\nFinance')
  assert.equal(slideText(slides[2]!), 'Costs\nItem | Cost\nRent | 3')
  assert.deepEqual(slideReference(slides, 's4'), { label: 'Slide 4', text: '' })
  assert.equal(slideReference(slides, 'gone'), null)
})

const slide = (id: string, title: string): Slide => ({ id, title, layout: 'title', body: 'March', notes: '', source: '' })

test('a slide is named by its number and its title, and by its number alone when it has no title', () => {
  const slides = [slide('a', ''), slide('b', '   '), slide('c', ' Sales   doubled ')]
  assert.equal(slideReference(slides, 'a')?.label, 'Slide 1')
  assert.equal(slideReference(slides, 'b')?.label, 'Slide 2')
  assert.equal(slideReference(slides, 'c')?.label, 'Slide 3: Sales doubled')
})

test("a very long slide title is cut, and the slide's number stays", () => {
  const title = 'x'.repeat(109)
  assert.equal(slideReference([slide('a', title + '🙏 and more')], 'a')?.label, `Slide 1: ${title}…`)
})

test('a quoted slide keeps its words and question when its title contains stars and a line break', () => {
  const quote = slideReference([slide('a', 'Sales **doubled**\nin March')], 'a')
  assert.deepEqual(splitQuote(withQuote(quote, 'Why?')), {
    quote: { label: 'Slide 1: Sales *doubled* in March', text: 'Sales **doubled**\nin March\nMarch' },
    message: 'Why?',
  })
})

test('a long quote or heading is cut between characters, never inside an emoji', () => {
  assert.equal(tidyQuote(`${'x'.repeat(1198)}🙏 and more`), `${'x'.repeat(1198)}…`)
  assert.equal(tidyLabel(`${'x'.repeat(118)}🙏 and more`), `${'x'.repeat(118)}…`)
})

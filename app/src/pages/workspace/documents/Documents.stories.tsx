import { useEffect, useState } from 'react'
import type { ComponentProps, ReactNode } from 'react'
import type { Block, BlockType, ChartPoint, Slide } from '../../../../../shared/index.ts'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, screen, userEvent, waitFor, within } from 'storybook/test'
import { getState, reset, update, useStore } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters, pressing } from '../../StoryPage.tsx'
import { DeckSaveControl } from './DeckDoc.tsx'
import { DeckReading } from './DeckReading.tsx'
import { SlideView } from './SlideView.tsx'
import { Editor } from './Editor.tsx'
import { LAYOUTS, getDeck, makeSlide, restoreVersion, saveVersion, setSlides } from './deckModel.ts'
import chartValueVectors from './chartValues.json' with { type: 'json' }
import { changeLayout, chartValueText, slideFrom } from './deckSlides.ts'
import { addCongVan, addDeck, addServerDocuments } from './storySetups.ts'
import { narrowToolbar } from '../../../design-system/testing/toolbar.ts'

const meta = {
  title: 'Pages/Documents',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Canvas = ReturnType<typeof within>

declare global {
  interface Window {
    __emptyLineHint?: string
  }
}

export const DocumentsHeaderNarrow: Story = {
  ...page('/documents'),
  name: 'Recent, the header holds one row at 390',
  play: async ({ canvasElement }) => { await narrowToolbar(canvasElement, 390) },
}
export const Documents: Story = { ...page('/documents'), name: 'Recent' }
export const MyDocuments: Story = { ...page('/documents?tab=mine'), name: 'My documents' }
export const SharedWithMe: Story = { ...page('/documents?tab=shared'), name: 'Shared with me' }
export const Library: Story = page('/library')
export const EmptyDocuments: Story = { ...page('/documents', { fresh: true }), name: 'Empty documents' }
export const DocumentDetail: Story = { ...page('/document/q1-brief'), name: 'Document detail' }
export const DocumentShare: Story = {
  ...page('/document/q1-brief'), name: 'Document share',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const share = await c.findByRole('button', { name: 'Share' })
    await userEvent.click(share)
    const d = within(await screen.findByRole('dialog', { name: 'Share' }))
    await expect(d.getByRole('combobox', { name: 'Add people' })).toHaveFocus()
    await waitFor(() => expect(d.getByText('Lan Nguyễn')).toBeVisible())
    await expect(d.getByRole('button', { name: /^Move document, currently in Tax alert/ })).toHaveTextContent('Tax alert')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Share' })).toBeNull())
    await expect(share).toHaveFocus()
  },
}
export const PinnedFillStrip: Story = {
  ...page('/documents'), name: 'Pinned documents share the strip in three columns',
  play: async ({ canvasElement }) => {
    const cards = await waitFor(() => { const found = [...canvasElement.querySelectorAll<HTMLElement>('.ws-dgrid .doccard')]; expect(found.length).toBeGreaterThan(1); return found })
    const grid = cards[0]!.parentElement!, style = getComputedStyle(grid)
    await expect(style.gridTemplateColumns.split(' '), 'three columns').toHaveLength(3)
    const inside = grid.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight)
    await expect(cards[0]!.getBoundingClientRect().width, 'a card takes a third of the strip').toBeGreaterThan(inside / 3 - 16)
  },
}

export const DocumentHistory: Story = {
  ...page('/document/q1-brief'), name: 'Document history',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }))
    const d = within(await screen.findByRole('dialog', { name: 'History for Tax alert brief' }))
    await expect(d.getByRole('option', { name: /\s*,\s*Current\s*,/ })).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(d.getByRole('option', { name: /\s*,\s*Current\s*,/ })).toHaveFocus())
    await expect(d.getByRole('button', { name: 'Restore version' })).toBeDisabled()
    await userEvent.click(d.getByRole('option', { name: /^Version 2\b/ }))
    await expect(d.getByRole('radio', { name: 'Current text' })).toHaveAttribute('aria-checked', 'true')
    await waitFor(() => expect(d.getByText(/^Restoring version 2 /)).toBeVisible())
    await userEvent.click(d.getByRole('radio', { name: 'Version 1' }))
    await expect(d.getByRole('toolbar', { name: 'History' })).toHaveTextContent('1 of 3')
    await expect(d.getByRole('button', { name: 'Restore version' })).toBeEnabled()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for Tax alert brief' })).toBeNull())
    await expect(c.getByRole('textbox', { name: 'Title' })).toBeVisible()
  },
}

function addRichText() {
  const me = getState().session.me
  let n = 0
  const b = (type: BlockType, text: string, extra?: object) => ({ id: 'rich-' + ++n, type, text, ...extra }) as Block
  const body = [
    b('callout', 'In one paragraph. Every agent works on its own branch and opens a PR that merges itself into main when checks pass.', { html: '<b>In one paragraph.</b> Every agent works on its own branch and opens a PR that merges itself into <code>main</code> when checks pass.' }),
    b('h', 'Why we need this'),
    b('p', 'Today every agent pushes straight to main. Read the brief first.', { html: 'Today every agent pushes straight to <code>main</code>. Read <a href="https://linear.app">the brief</a> first.' }),
    b('code', 'agent A --push--> main <--push-- agent B\n          nobody checks anything'),
    b('li', 'One bad push breaks main for everyone.', { html: 'One bad push breaks <code>main</code> for everyone.' }),
    b('li', 'Nobody knows which push broke it.'),
    b('h', 'The plan', { level: 3 }),
    b('ol', 'One result to wait for. The PR shows one check called ci.', { html: '<b>One result to wait for.</b> The PR shows one check called <code>ci</code>.' }),
    b('ol', 'Run only what a PR needs.'),
    b('p', 'Marks: bold, italic, underline, strikethrough and inline code.', { html: 'Marks: <b>bold</b>, <i>italic</i>, <u>underline</u>, <s>strikethrough</s> and <code>inline code</code>.' }),
    b('quote', 'A quote keeps the text style and adds a rule on the left.'),
    b('check', 'Merge queue on', { done: true }),
    b('check', 'Flaky test report', { done: false }),
    b('table', '', { rows: [['Check', 'What it catches', 'Time'], ['check:tokens', 'A token that does not exist', '<1s'], ['test:stories', 'A story that fails to render', '515s']] }),
  ]
  update(s => ({ documents: [{
    id: 'rich-text', title: 'Merge on green', owner: me, pinned: false, body, team: 'mkt', visibility: 'Advisory',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}
export const RichTextDocument: Story = {
  ...page('/document/rich-text', { setup: addRichText }), name: 'Rich text document',
  play: async ({ canvasElement }) => {
    const words = await waitFor(() => {
      const el = [...canvasElement.querySelectorAll<HTMLElement>('.ws-editor [data-block]')].find(e => e.textContent.startsWith('Today every agent'))
      if (!el) throw new Error('paragraph not rendered')
      return el
    })
    await expect(words.querySelector('code')).toHaveTextContent('main')
    await expect(words.querySelector('a')).toHaveAttribute('href', 'https://linear.app')
    await expect(canvasElement.querySelector('.ed-callout b')).toHaveTextContent('In one paragraph.')
    await expect(canvasElement.querySelector('.wx-h3')).toHaveTextContent('The plan')
    await expect(canvasElement.querySelectorAll('.ed-code-gutter > div')).toHaveLength(2)
    words.focus()
    const node = words.firstChild as Text, start = node.data.indexOf('agent')
    const range = document.createRange()
    range.setStart(node, start)
    range.setEnd(node, start + 5)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    await userEvent.keyboard('{Control>}b{/Control}')
    await waitFor(() => expect(words.querySelector('b')).toHaveTextContent('agent'))
  },
}
export const RichTextLayout: Story = {
  ...page('/document/rich-text?view=layout', { setup: addRichText }), name: 'Rich text document, layout',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.dl-page b')).toHaveTextContent('In one paragraph.'))
    await expect(canvasElement.querySelector('.dl-page .dl-code')).toHaveTextContent('nobody checks anything')
    await expect(canvasElement.querySelector('.dl-page .dl-h3')).toHaveTextContent('The plan')
  },
}

export const TemplatedDocument: Story = {
  ...page('/document/cong-van-gia-han', { setup: addCongVan }), name: 'Templated document',
}
export const TemplatedDocumentMissingFields: Story = {
  ...page('/document/cong-van-gia-han', { setup: () => addCongVan({ missing: true }) }), name: 'Templated document, missing fields',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as Word' }))
    const d = within(await screen.findByRole('dialog', { name: 'Some required fields are empty' }))
    await expect(d.getByRole('list')).toHaveTextContent('NumberTo')
    await userEvent.click(d.getByRole('button', { name: 'Fill in fields' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Number' })).toHaveFocus())
    await expect(c.getByRole('textbox', { name: 'Number' })).toHaveAttribute('aria-invalid', 'true')
  },
}
export const TemplatedDocumentMissingFieldsOpen: Story = {
  ...page('/document/cong-van-gia-han', { setup: () => addCongVan({ missing: true }) }), name: 'Templated document, missing fields, dialog open',
  decorators: [pressing(/^Document options$/, /^Download$/, /^Download as Word$/)],
  play: async () => {
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Some required fields are empty' })).toBeVisible())
  },
}
const saveState = (el: HTMLElement) => el.querySelector('.dk-save-state')
export const DeckDocument: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await userEvent.click(c.getByRole('button', { name: 'Layout: Action title' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Action title' })).toBeChecked()
    await expect(screen.queryAllByRole('menuitemcheckbox')).toEqual([])
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Two columns' }))
    await c.findByRole('button', { name: 'Layout: Two columns' })
    await expect(saveState(canvasElement)).toHaveTextContent(/^$/)
    await expect(c.queryByText(/Edited since/)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Save version' }))
    const d = within(await screen.findByRole('dialog', { name: 'Save version' }))
    await userEvent.type(d.getByRole('textbox', { name: 'What changed' }), 'Two columns for the answer')
    await userEvent.click(d.getByRole('button', { name: 'Save version' }))
    await waitFor(() => expect(saveState(canvasElement)).toHaveTextContent('Version 3 saved'))
    await expect(c.queryByRole('button', { name: 'Save version' })).toBeNull()
    await waitFor(() => expect(saveState(canvasElement)).toHaveFocus())
    await expect(screen.queryByText('Saved version 3')).toBeNull()
  },
}
const RENT = 'Rent is a third of the cost'
const oneLineDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, body: RENT } : s))
}
const pointValues = (el: HTMLElement) => [...el.querySelectorAll<HTMLInputElement | HTMLTextAreaElement>('.dk-stage textarea, .dk-stage input')].map(f => f.value)
export const DeckLayoutKeepsText: Story = {
  ...page('/document/market-entry-deck', { setup: oneLineDeck }), name: 'Deck, a layout change keeps the text',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await userEvent.click(c.getByRole('button', { name: 'Layout: Action title' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Two columns' }))
    await c.findByRole('button', { name: 'Layout: Two columns' })
    await expect(c.getByRole('textbox', { name: 'Column 1 point 1' })).toHaveValue(RENT)
    await expect(pointValues(canvasElement).filter(v => /Option A|Option B|^Point$/.test(v))).toEqual([])
    await userEvent.click(c.getByRole('button', { name: 'Save version' }))
    const d = within(await screen.findByRole('dialog', { name: 'Save version' }))
    await userEvent.type(d.getByRole('textbox', { name: 'What changed' }), 'Two columns')
    await userEvent.click(d.getByRole('button', { name: 'Save version' }))
    await waitFor(() => expect(saveState(canvasElement)).toHaveTextContent('Version 3 saved'))
    const saved = getDeck('market-entry-deck')!.versions![0]!.slides![1]!
    await expect(saved.layout).toBe('twoColumn')
    await expect(saved.columns![0]!.text).toBe(RENT)
    await userEvent.click(c.getByRole('button', { name: 'Layout: Two columns' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Action title' }))
    await c.findByRole('button', { name: 'Layout: Action title' })
    await expect(pointValues(canvasElement)).toContain(RENT)
  },
}
const SAMPLE_NUMBER = /(^|\D)(40|55|70)(\D|$)/
const sampleTexts = (el: Node) => {
  const walker = document.createTreeWalker(el, NodeFilter.SHOW_TEXT)
  const found: (string | null)[] = []
  for (let node = walker.nextNode(); node; node = walker.nextNode()) if (SAMPLE_NUMBER.test(node.textContent!)) found.push(node.textContent)
  return found
}
const addChartSlide = async (c: Canvas) => {
  await userEvent.click(await c.findByRole('button', { name: 'New slide' }))
  await userEvent.click(await screen.findByRole('menuitem', { name: /^Chart/ }))
  await c.findByRole('button', { name: 'Layout: Chart' })
}
export const DeckNewChartHasNoNumbers: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck, a new chart has no numbers',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const before = new Set(getDeck('market-entry-deck')!.slides!.map(s => s.id))
    await addChartSlide(c)
    await expect(sampleTexts(canvasElement.querySelector('.dk-canvas')!)).toEqual([])
    await expect(canvasElement.querySelectorAll('.dk-canvas .dk-chart-bar')).toHaveLength(0)
    const added = () => getDeck('market-entry-deck')!.slides!.find(s => !before.has(s.id))
    await expect(added()!.chart).toEqual({ label: '', unit: '', series: [] })
    const data = within(c.getByRole('region', { name: 'Chart data' }))
    await userEvent.type(data.getByRole('textbox', { name: 'Chart label' }), 'Cups a day')
    await userEvent.type(data.getByRole('textbox', { name: 'Unit' }), 'cups')
    await userEvent.click(within(canvasElement.querySelector<HTMLElement>('.dk-canvas')!).getByRole('button', { name: 'Add data' }))
    await waitFor(() => expect(data.getByRole('textbox', { name: 'Point 1 label' })).toHaveFocus())
    await userEvent.keyboard('Jan{Tab}{Control>}a{/Control}820{Enter}')
    await waitFor(() => expect(data.getByRole('textbox', { name: 'Point 2 label' })).toHaveFocus())
    await userEvent.keyboard('Feb{Tab}{Control>}a{/Control}1.010')
    await expect(added()!.chart!.series).toEqual([{ label: 'Jan', value: 820 }, { label: 'Feb', value: 1010 }])
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(data.getByRole('textbox', { name: 'Point 1 value' })).toHaveFocus())
    await expect(added()!.chart!.series.map(p => p.label)).toEqual(['Feb', 'Jan'])
    await expect(canvasElement.querySelectorAll('.dk-canvas .dk-chart-bar')).toHaveLength(2)
    await userEvent.click(data.getByRole('button', { name: 'Point 1 actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete point' }))
    await expect(added()!.chart!.series).toEqual([{ label: 'Jan', value: 820 }])
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(added()!.chart!.series.map(p => p.label)).toEqual(['Feb', 'Jan']))
  },
}
const pickSlide = (n: number) => async () => {
  for (let i = 0; i < 200; i++) {
    const thumb = [...document.querySelectorAll<HTMLElement>('.dk-thumb[role="option"]')][n - 1]
    if (thumb) { thumb.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}
const STORED_CHART = { label: 'Metric', unit: '', series: [{ label: '2024', value: 40 }, { label: '2025', value: 55 }, { label: '2026', value: 70 }] }
const storedChartDeck = () => {
  addDeck()
  update(s => ({ documents: s.documents.map(d => d.id === 'market-entry-deck' ? { ...d, slides: d.slides!.map((sl, i) => i === 3 ? { ...sl, chart: structuredClone(STORED_CHART) } : sl) } : d) }))
}
export const DeckStoredChartKeepsNumbers: Story = {
  ...page('/document/market-entry-deck', { setup: storedChartDeck }), name: 'Deck, a stored chart keeps its numbers',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 4,/ }))
    await waitFor(() => expect(canvasElement.querySelectorAll('.dk-canvas .dk-chart-bar')).toHaveLength(3))
    await expect(sampleTexts(canvasElement.querySelector('.dk-canvas')!)).toEqual(['40', '55', '70'])
    await expect(c.getByRole('textbox', { name: 'Point 1 value' })).toHaveValue('40')
    const title = c.getByRole('textbox', { name: 'Slide title' })
    await userEvent.type(title, ' in 2026')
    await expect(getDeck('market-entry-deck')!.slides![3]!.chart).toEqual(STORED_CHART)
  },
}
const localeChartsDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  const point = [{ label: 'Q1', value: 1 }]
  setSlides(deck.id, [
    deck.slides![0]!,
    slideFrom({ layout: 'chart', title: 'Doanh thu quý một', body: '', chart: { label: 'Doanh thu', unit: '', series: point } }, 'story-vi-chart'),
    slideFrom({ layout: 'chart', title: 'Sales reached 12.5 million in March', body: '', chart: { label: 'Sales', unit: '', series: point } }, 'story-en-chart'),
    ...deck.slides!.slice(1),
  ])
}
const typeValue = async (c: Canvas, canvasElement: HTMLElement, typed: string, field: string, bar: string) => {
  const input = c.getByRole('textbox', { name: 'Point 1 value' })
  await userEvent.clear(input)
  await userEvent.type(input, typed)
  await userEvent.tab()
  await expect(input).toHaveValue(field)
  await expect(canvasElement.querySelector('.dk-canvas .dk-chart-value')!.textContent).toBe(bar)
}
export const DeckChartNumbersReadByLocale: Story = {
  ...page('/document/market-entry-deck', { setup: localeChartsDeck }), name: 'Deck, a typed chart number shows how it was read',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await typeValue(c, canvasElement, '1.234', '1234', '1.234')
    await expect(getDeck('market-entry-deck')!.slides![1]!.chart!.series[0]!.value).toBe(1234)
    await typeValue(c, canvasElement, '1,234', '1,234', '1,234')
    await expect(getDeck('market-entry-deck')!.slides![1]!.chart!.series[0]!.value).toBe(1.234)
    await userEvent.click(c.getByRole('option', { name: /^Slide 3,/ }))
    await typeValue(c, canvasElement, '1.234', '1.234', '1.234')
    await expect(getDeck('market-entry-deck')!.slides![2]!.chart!.series[0]!.value).toBe(1.234)
    await typeValue(c, canvasElement, '1,234', '1234', '1,234')
    await expect(getDeck('market-entry-deck')!.slides![2]!.chart!.series[0]!.value).toBe(1234)
  },
}
const tableDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  const table = { columns: ['Item', 'Plan', 'Actual'], rows: [['Cups', '1000', '1240'], ['Margin', '18%', '22%']] }
  setSlides(deck.id, [deck.slides![0]!, slideFrom({ layout: 'table', title: 'The pilot beat plan', table }, 'story-table'), ...deck.slides!.slice(1)])
}
const storyTable = () => getDeck('market-entry-deck')!.slides![1]!.table!
export const DeckTableGrows: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, a table grows and shrinks',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await userEvent.click(c.getByRole('textbox', { name: 'Row 2, Actual' }))
    await userEvent.tab()
    await waitFor(() => expect(storyTable().rows).toHaveLength(3))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 3, Item' })).toHaveFocus())
    await userEvent.keyboard('Staff')
    await expect(storyTable().rows[2]).toEqual(['Staff', '', ''])
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => expect(storyTable().rows.map(r => r[0])).toEqual(['Cups', 'Staff', 'Margin']))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 2, Item' })).toHaveFocus())
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Insert column right' }))
    await waitFor(() => expect(storyTable().columns).toEqual(['Item', '', 'Plan', 'Actual']))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 2, column 2' })).toHaveFocus())
    await userEvent.keyboard('Lan')
    await expect(storyTable().rows.map(r => r.length)).toEqual([4, 4, 4])
    await expect(storyTable().rows[1]).toEqual(['Staff', 'Lan', '', ''])
    const panel = within(c.getByRole('region', { name: 'Table' }))
    await expect(panel.getByText('4 columns, 3 rows')).toBeVisible()
    await userEvent.click(c.getByRole('textbox', { name: 'Row 3, Item' }))
    await userEvent.click(panel.getByRole('button', { name: /^Row 3/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete row' }))
    await waitFor(() => expect(storyTable().rows.map(r => r[0])).toEqual(['Cups', 'Staff']))
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(storyTable().rows.map(r => r[0])).toEqual(['Cups', 'Staff', 'Margin']))
    await userEvent.click(panel.getByRole('button', { name: /^Column 1/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete column' }))
    await waitFor(() => expect(storyTable().columns).toEqual(['', 'Plan', 'Actual']))
    await userEvent.click(panel.getByRole('button', { name: 'Add column' }))
    await waitFor(() => expect(storyTable().columns).toHaveLength(4))
  },
}
const pressIn = (field: HTMLElement, key: string, mods: KeyboardEventInit) => {
  const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mods })
  field.dispatchEvent(e)
  return e.defaultPrevented
}
const TEXT_KEYS: [string, KeyboardEventInit][] = [['ArrowLeft', { altKey: true }], ['ArrowRight', { altKey: true }], ['ArrowLeft', { altKey: true, shiftKey: true }], ['ArrowUp', { altKey: true, shiftKey: true }], ['ArrowDown', { altKey: true, shiftKey: true }]]
export const DeckTableCellShortcutEnter: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, Cmd or Ctrl+Enter in a table cell reaches app shortcuts',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    const cell = c.getByRole('textbox', { name: 'Row 2, Plan' })
    await userEvent.click(cell)
    await expect(pressIn(cell, 'Enter', { metaKey: true }), 'Cmd+Enter is left to app shortcuts').toBe(false)
    await expect(pressIn(cell, 'Enter', { ctrlKey: true }), 'Ctrl+Enter is left to app shortcuts').toBe(false)
    await expect(pressIn(cell, 'Enter', {}), 'a plain Enter adds no line').toBe(true)
    await expect(pressIn(cell, 'Enter', { shiftKey: true }), 'Shift+Enter adds no line').toBe(true)
  },
}
export const DeckTableKeysStayWithText: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, word keys in a table cell edit the text',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    const cell = c.getByRole('textbox', { name: 'Row 2, Plan' })
    await userEvent.click(cell)
    const before = structuredClone(storyTable())
    for (const [key, mods] of TEXT_KEYS) await expect({ key, ...mods, prevented: pressIn(cell, key, mods) }).toEqual({ key, ...mods, prevented: false })
    await new Promise(ok => setTimeout(ok, 50))
    await expect(storyTable()).toEqual(before)
    await expect(pressIn(cell, 'ArrowUp', { altKey: true })).toBe(true)
    await waitFor(() => expect(storyTable().rows.map(r => r[0])).toEqual(['Margin', 'Cups']))
    await userEvent.click(c.getByRole('textbox', { name: 'Row 1, Plan' }))
    await userEvent.keyboard('{Shift>}{F10}{/Shift}')
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Move column right' })).toBeVisible())
    await expect(screen.queryByText('⌥ →')).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}
export const DeckTableUndoKeepsTyping: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, undoing a table delete keeps what was typed since',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    const panel = within(c.getByRole('region', { name: 'Table' }))
    await userEvent.click(c.getByRole('textbox', { name: 'Row 1, Item' }))
    await userEvent.click(panel.getByRole('button', { name: /^Row 1/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete row' }))
    await waitFor(() => expect(storyTable().rows).toEqual([['Margin', '18%', '22%']]))
    await userEvent.type(c.getByRole('textbox', { name: 'Row 1, Actual' }), ' now')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(storyTable().rows).toEqual([['Cups', '1000', '1240'], ['Margin', '18%', '22% now']]))
    await userEvent.click(c.getByRole('textbox', { name: 'Row 1, Plan' }))
    await userEvent.click(panel.getByRole('button', { name: /^Column 2/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete column' }))
    await waitFor(() => expect(storyTable().columns).toEqual(['Item', 'Actual']))
    await userEvent.type(c.getByRole('textbox', { name: 'Row 1, Item' }), ' sold')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(storyTable()).toEqual({ columns: ['Item', 'Plan', 'Actual'], rows: [['Cups sold', '1000', '1240'], ['Margin', '18%', '22% now']] }))
  },
}
const undoGone = () => waitFor(() => expect(screen.queryByRole('button', { name: 'Undo' })).toBeNull())
const tableMenu = async (c: Canvas, cell: string, menu: RegExp, item: string) => {
  await userEvent.click(c.getByRole('textbox', { name: cell }))
  await userEvent.click(within(c.getByRole('region', { name: 'Table' })).getByRole('button', { name: menu }))
  await userEvent.click(await screen.findByRole('menuitem', { name: item }))
}
export const DeckTableUndoEndsOnStructure: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, a row or column edit after a table delete ends its undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await tableMenu(c, 'Row 1, Actual', /^Column 3/, 'Delete column')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
    await tableMenu(c, 'Row 1, Item', /^Row 1/, 'Insert row above')
    await waitFor(() => expect(storyTable().rows).toEqual([['', ''], ['Cups', '1000'], ['Margin', '18%']]))
    await undoGone()
    await expect(storyTable()).toEqual({ columns: ['Item', 'Plan'], rows: [['', ''], ['Cups', '1000'], ['Margin', '18%']] })
    await tableMenu(c, 'Row 2, Item', /^Row 2/, 'Delete row')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
    await tableMenu(c, 'Row 1, Item', /^Row 1/, 'Insert row above')
    await undoGone()
    await expect(storyTable().rows).toEqual([['', ''], ['', ''], ['Margin', '18%']])
    await tableMenu(c, 'Row 3, Item', /^Row 3/, 'Delete row')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
    await tableMenu(c, 'Row 1, Item', /^Column 1/, 'Insert column left')
    await undoGone()
    await expect(storyTable()).toEqual({ columns: ['', 'Item', 'Plan'], rows: [['', '', ''], ['', '', '']] })
  },
}
const deleteRow2 = async (c: Canvas) => {
  await tableMenu(c, 'Row 2, Item', /^Row 2/, 'Delete row')
  await waitFor(() => expect(storyTable().rows).toHaveLength(1))
  await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
}
const withStorySlide = (change: (s: Slide) => Slide[]) => {
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.flatMap(s => s.id === 'story-table' ? change(s) : [s]))
}
export const DeckTableUndoEndsOnLeave: Story = {
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, leaving the slide ends a table delete undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await deleteRow2(c)
    await userEvent.click(c.getByRole('option', { name: /^Slide 3,/ }))
    await undoGone()
    await expect(storyTable().rows).toEqual([['Cups', '1000', '1240']])
  },
}
const outsideChange = (name: string, change: (kept: number) => unknown, after: () => unknown): Story => ({
  ...page('/document/market-entry-deck', { setup: tableDeck }), name: `Deck, ${name} ends a table delete undo`,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    const kept = saveVersion('market-entry-deck', 'Before the delete')
    await deleteRow2(c)
    change(kept)
    await undoGone()
    await after()
  },
})
export const DeckTableUndoEndsOnRun: Story = outsideChange('a run rewriting the table',
  () => withStorySlide(s => [{ ...s, table: { columns: ['Item', 'Plan', 'Actual'], rows: [['Cups', '1100', '1240']] } }]),
  () => expect(storyTable().rows).toEqual([['Cups', '1100', '1240']]))
export const DeckTableUndoEndsOnRestore: Story = outsideChange('a version restore',
  kept => restoreVersion('market-entry-deck', kept),
  () => expect(storyTable().rows).toHaveLength(2))
export const DeckTableUndoEndsOnLayoutChange: Story = outsideChange('a layout change away from table',
  () => withStorySlide(s => [changeLayout(s, 'action')]),
  () => expect(getDeck('market-entry-deck')!.slides![1]!.layout).toBe('action'))
export const DeckTableUndoEndsOnSlideDelete: Story = outsideChange('deleting the slide',
  () => withStorySlide(() => []),
  () => expect(getDeck('market-entry-deck')!.slides!.some(s => s.id === 'story-table')).toBe(false))
const storedSeries = () => getDeck('market-entry-deck')!.slides![3]!.chart!.series
export const DeckChartPointKeysAndUndo: Story = {
  ...page('/document/market-entry-deck', { setup: storedChartDeck }), name: 'Deck, chart point word keys edit the text and undo keeps typing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 4,/ }))
    const data = within(c.getByRole('region', { name: 'Chart data' }))
    const field = data.getByRole('textbox', { name: 'Point 2 label' })
    await userEvent.click(field)
    for (const [key, mods] of TEXT_KEYS) await expect({ key, ...mods, prevented: pressIn(field, key, mods) }).toEqual({ key, ...mods, prevented: false })
    await new Promise(ok => setTimeout(ok, 50))
    await expect(storedSeries().map(p => p.label)).toEqual(['2024', '2025', '2026'])
    await expect(pressIn(field, 'ArrowUp', { altKey: true })).toBe(true)
    await waitFor(() => expect(storedSeries().map(p => p.label)).toEqual(['2025', '2024', '2026']))
    await userEvent.click(data.getByRole('button', { name: 'Point 1 actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete point' }))
    await waitFor(() => expect(storedSeries().map(p => p.label)).toEqual(['2024', '2026']))
    await userEvent.type(data.getByRole('textbox', { name: 'Point 2 label' }), ' plan')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(storedSeries().map(p => p.label)).toEqual(['2025', '2024', '2026 plan']))
  },
}
export const DeckChartUndoEndsOnStructure: Story = {
  ...page('/document/market-entry-deck', { setup: storedChartDeck }), name: 'Deck, a point edit after a chart point delete ends its undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 4,/ }))
    const data = within(c.getByRole('region', { name: 'Chart data' }))
    await userEvent.click(data.getByRole('button', { name: 'Point 2 actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete point' }))
    await waitFor(() => expect(storedSeries().map(p => p.label)).toEqual(['2024', '2026']))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
    await userEvent.click(data.getByRole('button', { name: 'Point 2 actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Move up/ }))
    await waitFor(() => expect(storedSeries().map(p => p.label)).toEqual(['2026', '2024']))
    await undoGone()
    await expect(storedSeries().map(p => p.label)).toEqual(['2026', '2024'])
  },
}
export const DeckChartUndoEndsOnLeave: Story = {
  ...page('/document/market-entry-deck', { setup: storedChartDeck }), name: 'Deck, leaving the slide ends a chart point delete undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 4,/ }))
    const data = within(c.getByRole('region', { name: 'Chart data' }))
    await userEvent.click(data.getByRole('button', { name: 'Point 2 actions' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Delete point' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible())
    await userEvent.click(c.getByRole('option', { name: /^Slide 3,/ }))
    await undoGone()
    await expect(storedSeries().map(p => p.label)).toEqual(['2024', '2026'])
  },
}
const DeckTableStillBase = { ...page('/document/market-entry-deck', { setup: tableDeck }), name: 'Deck, a table in Layout, still' }
export const DeckTableStill: Story = { ...DeckTableStillBase, render: (...args: []) => <>{DeckTableStillBase.render(...args)}<Then run={pickSlide(2)} /></> }
const newChartDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, [deck.slides![0]!, slideFrom({ layout: 'chart' }, 'story-new-chart'), ...deck.slides!.slice(1)])
}
const newChartPage = page('/document/market-entry-deck', { setup: newChartDeck })
export const DeckNewChartStill: Story = {
  ...newChartPage, name: 'Deck, a new chart, still',
  render: (...args: []) => <>{newChartPage.render(...args)}<Then run={pickSlide(2)} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('region', { name: 'Chart data' })).toBeVisible())
    await expect(sampleTexts(canvasElement.querySelector('.dk-canvas')!)).toEqual([])
    await expect(within(canvasElement.querySelector<HTMLElement>('.dk-canvas')!).getByRole('button', { name: 'Add data' })).toBeVisible()
  },
}
const switchedDeck = () => {
  oneLineDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? changeLayout(s, 'twoColumn') : s))
}
function Then({ run }: { run: () => unknown }) {
  useEffect(() => { void run() }, []) // eslint-disable-line react-hooks/exhaustive-deps
  return null
}
const pickSlide2 = pickSlide(2)
const LONG_POINT = 'Thành phố Hồ Chí Minh và các tỉnh lân cận'
const longLabelChartDeck = () => {
  addDeck()
  const chart = { label: 'Doanh thu theo vùng trong năm', unit: 'tỷ đồng', series: [{ label: LONG_POINT, value: 40 }, { label: 'Đà Nẵng', value: 55 }, { label: 'Hà Nội', value: 70 }] }
  update(s => ({ documents: s.documents.map(d => d.id === 'market-entry-deck' ? { ...d, slides: d.slides!.map((sl, i) => i === 3 ? { ...sl, chart } : sl) } : d) }))
}
const longLabelChartPage = page('/document/market-entry-deck', { setup: longLabelChartDeck })
const LONG_LABEL_CHART = 'pages--deck-chart-data-long-labels'
export const DeckChartDataLongLabels: Story = {
  ...longLabelChartPage, name: 'Deck, chart data with long labels',
  render: (...args: []) => <>{longLabelChartPage.render(...args)}<Then run={pickSlide(4)} /></>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByRole('region', { name: 'Chart data' })).toBeVisible())
  },
}
const overlaps = (a: DOMRect, b: DOMRect) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom
const chartDataAt = (width: number): Story => ({
  ...inFrame(LONG_LABEL_CHART, width, 'Chart data at ' + width + 'px'),
  name: 'Deck, chart data in a ' + width + 'px window keeps every label wide enough to read and edit',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, LONG_LABEL_CHART, (found: Document) => !!found.querySelector('.dk-data .dk-rows-row'))
    await waitFor(() => {
      const data = doc.querySelector('.dk-data')!
      const labels = [...data.querySelectorAll('.dk-rows-row [data-field="label"]')]
      expect(labels).toHaveLength(3)
      for (const label of labels) expect(label.getBoundingClientRect().width, label.getAttribute('aria-label') + ' width').toBeGreaterThanOrEqual(96)
      for (const value of data.querySelectorAll('.dk-rows-row [data-field="value"]')) expect(value.getBoundingClientRect().width, 'value width').toBeGreaterThanOrEqual(56)
      const fields = [...data.querySelectorAll('.dk-data-field')]
      for (const field of fields) expect(field.querySelector('input')!.getBoundingClientRect().width, field.firstElementChild!.textContent + ' field width').toBeGreaterThanOrEqual(96)
      const [label, unit] = fields.map(f => f.firstElementChild!.getBoundingClientRect()) as [DOMRect, DOMRect]
      expect(overlaps(label, unit), 'the Chart label and Unit headings overlap').toBe(false)
      for (const row of data.querySelectorAll('.dk-rows-row')) expect(row.getBoundingClientRect().right).toBeLessThanOrEqual(data.getBoundingClientRect().right + 1)
      const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), what).toBeLessThanOrEqual(1)
      const mid = (r: DOMRect) => r.top + r.height / 2
      for (const row of data.querySelectorAll('.dk-rows-row')) {
        const [n, label, value, menu] = ['.dk-rows-n', '[data-field="label"]', '[data-field="value"]', '.dk-rows-menu'].map(q => row.querySelector(q)!.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect, DOMRect]
        const name = row.querySelector('[data-field="label"]')!.getAttribute('aria-label')
        near(n.top, label.top, name + ': the number starts on the label line')
        near(n.height, label.height, name + ': the number is as tall as the label line')
        near(label.left, value.left, name + ': label and value share a left edge')
        near(mid(menu), mid(value), name + ': the menu sits on the value line')
        expect(menu.left, name + ': the menu sits after the value').toBeGreaterThanOrEqual(value.right)
      }
      const [, labelHead, valueHead] = [...data.querySelector('.dk-rows-head')!.children].map(c => c.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect]
      near(labelHead.left, valueHead.left, 'the Label and Value headings share a left edge')
    })
  },
})
export const DeckChartDataAt390: Story = chartDataAt(390)
export const DeckChartDataAt320: Story = chartDataAt(320)
const LONG_CELL = 'Thuê mặt bằng ở các quận trung tâm chiếm gần một phần ba tổng chi phí vận hành mỗi tháng'
const longCellDeck = () => {
  tableDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, table: { ...s.table!, rows: [[LONG_CELL, '1000', '1240'], ...s.table!.rows.slice(1)] } } : s))
}
const shownWhole = (field: HTMLElement, what: string) => {
  expect(field.scrollWidth, what + ' width').toBeLessThanOrEqual(field.clientWidth + 1)
  expect(field.scrollHeight, what + ' height').toBeLessThanOrEqual(field.clientHeight + 1)
}
const DeckTableLongCellBase = page('/document/market-entry-deck', { setup: longCellDeck })
export const DeckTableLongCell: Story = {
  ...DeckTableLongCellBase, name: 'Deck, a long table cell wraps whole and Enter adds no line',
  render: (...args: []) => <>{DeckTableLongCellBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const cell = await c.findByRole('textbox', { name: 'Row 1, Item' })
    await waitFor(() => expect(cell).toHaveValue(LONG_CELL))
    await waitFor(() => shownWhole(cell, 'Row 1, Item'))
    const short = c.getByRole('textbox', { name: 'Row 1, Plan' })
    await expect(short.getBoundingClientRect().height).toBeGreaterThan(0)
    await userEvent.click(cell)
    await userEvent.keyboard('{End}{Enter}')
    await new Promise(ok => setTimeout(ok, 50))
    await expect(cell).toHaveValue(LONG_CELL)
    await expect(storyTable().rows).toHaveLength(2)
    await expect(storyTable().rows[0]![0]).toBe(LONG_CELL)
  },
}
const WRAPPED_CELL = 'Thuê mặt bằng ở các quận trung tâm chiếm gần một phần ba tổng chi phí vận hành mỗi tháng, cao hơn mọi khoản khác kể cả lương nhân viên và tiền nhập hàng'
const wrappedCellDeck = () => {
  tableDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, table: { ...s.table!, rows: [[WRAPPED_CELL, '1000', '1240'], ...s.table!.rows.slice(1)] } } : s))
}
const DeckTableCellWrapsBase = page('/document/market-entry-deck', { setup: wrappedCellDeck })
export const DeckTableCellWrapsInLayout: Story = {
  ...DeckTableCellWrapsBase, name: 'Deck, a cell too long for the slide wraps in Layout and its row grows',
  render: (...args: []) => <>{DeckTableCellWrapsBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const cell = await c.findByRole('textbox', { name: 'Row 1, Item' })
    await waitFor(() => expect(cell).toHaveValue(WRAPPED_CELL))
    await waitFor(() => {
      shownWhole(cell, 'Row 1, Item')
      expect(cell.clientHeight, 'the cell wraps onto two or more lines').toBeGreaterThan(parseFloat(getComputedStyle(cell).lineHeight) * 1.5)
      const [first, second] = [...canvasElement.querySelectorAll('.dk-canvas .dk-slide-table tbody tr')].map(tr => tr.getBoundingClientRect())
      expect(first!.height, 'the wrapped row is taller than the next').toBeGreaterThan(second!.height * 1.4)
      const top = cell.getBoundingClientRect().top
      for (const name of ['Row 1, Plan', 'Row 1, Actual']) expect(Math.abs(c.getByRole('textbox', { name }).getBoundingClientRect().top - top), name + ' starts on the first line').toBeLessThanOrEqual(1)
      expect(canvasElement.querySelector('.dk-canvas .dk-slide-table')!.getBoundingClientRect().right, 'the table stays inside the slide').toBeLessThanOrEqual(canvasElement.querySelector('.dk-canvas .dk-slide')!.getBoundingClientRect().right + 1)
    })
  },
}
export const DeckTableLongCellAt390: Story = {
  ...inFrame('pages--deck-table-long-cell', 390, 'Long table cell at 390px'),
  name: 'Deck, a long table cell wraps whole in a 390px window',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--deck-table-long-cell', (found: Document) => found.querySelector<HTMLTextAreaElement>('.dk-canvas [data-cell="0,0"]')?.value === LONG_CELL)
    await waitFor(() => shownWhole(doc.querySelector<HTMLElement>('.dk-canvas [data-cell="0,0"]')!, 'Row 1, Item'))
  },
}
export const DeckReadingLongCell: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: longCellDeck }), name: 'Deck, reading, a long table cell wraps whole',
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByRole('textbox', { name: /row 1, Item$/ })
    await expect(cell).toHaveValue(LONG_CELL)
    await waitFor(() => shownWhole(cell, 'Reading row 1, Item'))
  },
}
const withoutFieldSizing = () => {
  const style = document.createElement('style')
  style.textContent = '.dk-slide-table textarea, .dr-table textarea { field-sizing: fixed !important; }'
  document.head.append(style)
  return () => style.remove()
}
const wrapsInside = (field: HTMLElement, what: string) => {
  shownWhole(field, what)
  expect(field.clientHeight, what + ' wraps onto more than one line').toBeGreaterThan(parseFloat(getComputedStyle(field).lineHeight) * 1.5)
}
export const DeckTableLongCellWithoutFieldSizing: Story = {
  ...DeckTableLongCellBase, name: 'Deck, a long table cell wraps whole in a browser without field-sizing',
  beforeEach: withoutFieldSizing,
  render: (...args: []) => <>{DeckTableLongCellBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByRole('textbox', { name: 'Row 1, Item' })
    await expect(getComputedStyle(cell).fieldSizing).toBe('fixed')
    await waitFor(() => wrapsInside(cell, 'Row 1, Item'))
  },
}
export const DeckReadingLongCellWithoutFieldSizing: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: longCellDeck }), name: 'Deck, reading, a long table cell wraps whole in a browser without field-sizing',
  beforeEach: withoutFieldSizing,
  play: async ({ canvasElement }) => {
    const cell = await within(canvasElement).findByRole('textbox', { name: /row 1, Item$/ })
    await expect(getComputedStyle(cell).fieldSizing).toBe('fixed')
    await waitFor(() => wrapsInside(cell, 'Reading row 1, Item'))
  },
}
export const DeckTableLongCellReadOnly: Story = {
  ...DeckTableLongCellBase, name: 'Deck, a long table cell shows whole in the slide strip and in Present',
  render: (...args: []) => <>{DeckTableLongCellBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const firstCell = (root: ParentNode) => [...root.querySelectorAll<HTMLElement>('.dk-slide-table td')].find(td => td.textContent === LONG_CELL)!
    await waitFor(() => shownWhole(firstCell(canvasElement.querySelector('.dk-thumb[aria-selected=true]')!), 'the strip thumbnail cell'))
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await expect(within(stage).getByText('2 / 6')).toBeVisible()
    await waitFor(() => shownWhole(firstCell(stage), 'the Present cell'))
    await userEvent.keyboard('{Escape}')
  },
}
const tableRows = (n: number) => Array.from({ length: n }, (_, i) => ['Quận ' + (i + 1), String(100 + i * 10), String(110 + i * 10)])
const rowsDeck = (n: number) => () => {
  tableDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, table: { ...s.table!, rows: tableRows(n) } } : s))
}
const FULL_TYPE = 1280 * .016, FLOOR_TYPE = 1280 * .01
const tableType = (root: ParentNode) => parseFloat(getComputedStyle(root.querySelector('.dk-slide-table')!).fontSize)
const rowsInside = (root: ParentNode, what: string) => {
  const slide = root.querySelector('.dk-slide')!.getBoundingClientRect()
  for (const tr of root.querySelectorAll('.dk-slide-table tr')) expect(tr.getBoundingClientRect().bottom, what + ': a row ends inside the slide').toBeLessThanOrEqual(slide.bottom + 1)
}
const moreRows = (root: ParentNode, what: string, total = 16) => {
  const more = root.querySelector('.dk-slide-more')
  expect(more, what + ' says how many rows are left out').not.toBeNull()
  expect(more!.closest('tfoot'), what + ': +N rows is a note under the table, not a data row').not.toBeNull()
  const n = Number(more!.textContent.match(/^\+(\d+) rows?$/)?.[1])
  expect(n + root.querySelectorAll('.dk-slide-table tbody tr').length, what + ': shown rows and +N add up').toBe(total)
  rowsInside(root, what)
  return n
}
const offCount = (root: ParentNode) => Number(root.querySelector('.dk-off caption .dk-off-count')?.textContent.match(/^(\d+) rows?$/)?.[1] || 0)
const panelCount = (root: ParentNode) => Number(root.querySelector('.dk-data-over')?.textContent.match(/^(\d+) rows? (?:aren’t|isn’t) on this slide/)?.[1] || 0)
const card = (root: ParentNode) => root.querySelector('.dk-canvas')!
const sameCount = (root: ParentNode, total: number, what: string) => {
  const n = moreRows(card(root), what + ', the Layout card', total)
  expect({ block: offCount(root), panel: panelCount(root), blockRows: root.querySelectorAll('.dk-off tbody tr').length }, what + ': one count in three places').toEqual({ block: n, panel: n, blockRows: n })
  return n
}
const slideStill = (root: ParentNode, titleTop: number, what: string) => {
  for (const q of ['.dk-slide', '.dk-slide-canvas', '.dk-slide-page']) expect(card(root).querySelector(q)!.scrollTop, `${what}: ${q} never scrolls`).toBe(0)
  expect(Math.round(card(root).querySelector('.dk-slide-title')!.getBoundingClientRect().top - titleTop), what + ': the title keeps its top').toBe(0)
}
const inWrapView = (field: Element, what: string, withLabel = false) => {
  const view = field.closest('.dk-canvas-wrap')!.getBoundingClientRect(), row = field.closest('tr')!.getBoundingClientRect()
  expect(row.top, what + ': the row is on screen').toBeGreaterThanOrEqual(view.top - 1)
  expect(row.bottom, what + ': the row is on screen').toBeLessThanOrEqual(view.bottom + 1)
  if (withLabel) expect(field.closest('table')!.caption!.getBoundingClientRect().top, what + ': the block label is on screen').toBeGreaterThanOrEqual(view.top - 1)
}
const focused = (name: string) => expect(document.activeElement!.getAttribute('aria-label')).toBe(name)
const DeckTableShrinksBase = page('/document/market-entry-deck', { setup: rowsDeck(10) })
export const DeckTableShrinksToFit: Story = {
  ...DeckTableShrinksBase, name: 'Deck, a table with ten rows shrinks its type to fit the slide',
  render: (...args: []) => <>{DeckTableShrinksBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Row 10, Item' })
    const canvas = canvasElement.querySelector('.dk-canvas')!
    await waitFor(() => {
      const size = tableType(canvas)
      expect(size, 'the table type is smaller than full size').toBeLessThan(FULL_TYPE - .5)
      expect(size, 'the table type stays at or above the floor').toBeGreaterThanOrEqual(FLOOR_TYPE - .1)
      rowsInside(canvas, 'Layout')
    })
    await expect(canvasElement.querySelector('.dk-data-over[role=status]')!.textContent).toBe('')
    await expect(canvasElement.querySelector('.dk-thumb[aria-selected=true] .dk-slide-more')).toBeNull()
  },
}
export const DeckTableLineAppearsPastFloor: Story = {
  ...DeckTableShrinksBase, name: 'Deck, the table panel status says rows do not fit once added rows pass the floor',
  render: (...args: []) => <>{DeckTableShrinksBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 10, Item' })
    const status = canvasElement.querySelector<HTMLElement>('.dk-data-over[role=status]')!
    await expect(status, 'the status line is there before anything overflows').not.toBeNull()
    await waitFor(() => expect(tableType(canvasElement.querySelector('.dk-canvas')!)).toBeLessThan(FULL_TYPE - .5))
    await expect(status.textContent).toBe('')
    await expect(status.getBoundingClientRect().height, 'the empty status line takes no room').toBeLessThanOrEqual(1)
    for (let n = 11; n <= 16; n++) {
      await userEvent.click(c.getByRole('button', { name: 'Add row' }))
      await c.findByRole('textbox', { name: `Row ${n}, Item` })
    }
    await waitFor(() => expect(status.textContent).toMatch(/^\d+ rows? (aren’t|isn’t) on this slide\./))
    await expect(canvasElement.querySelector('.dk-data-over[role=status]'), 'the same status line holds the text').toBe(status)
  },
}
const narrowFields = (block: ParentNode) => [...block.querySelectorAll('tbody td')].flatMap(td => {
  const field = td.querySelector('textarea')!, look = getComputedStyle(td)
  const room = td.clientWidth - parseFloat(look.paddingLeft) - parseFloat(look.paddingRight)
  const width = field.getBoundingClientRect().width
  return Math.abs(width - room) <= 1 ? [] : [`${field.getAttribute('aria-label')}: ${Math.round(width)} of ${Math.round(room)}`]
})
const DeckTableRowsPastSlideBase = page('/document/market-entry-deck', { setup: rowsDeck(16) })
export const DeckTableRowsPastSlide: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, table rows past the slide bottom wait under the card in Not on the slide',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 16, Item' })
    await waitFor(() => expect(Math.abs(tableType(canvasElement.querySelector('.dk-canvas')!) - FLOOR_TYPE), 'the table type is at the floor').toBeLessThanOrEqual(.1))
    await waitFor(() => expect(canvasElement.querySelector('.dk-data-over')).not.toBeNull())
    await expect(JSON.stringify({ status: canvasElement.querySelector('.dk-data-over')!.textContent, button: [...canvasElement.querySelectorAll('.dk-data-overrow button')].map(b => b.textContent) }), 'the status names the count and the button carries the action').toBe(JSON.stringify({ status: '6 rows aren’t on this slide.', button: ['Move 6 rows to a new slide'] }))
    await waitFor(() => {
      const n = sameCount(canvasElement, 16, '16 rows')
      expect(moreRows(canvasElement.querySelector('.dk-thumb[aria-selected=true]')!, 'the strip thumbnail'), 'the thumbnail leaves out as many rows').toBe(n)
    })
    const slide = card(canvasElement).querySelector('.dk-slide')!.getBoundingClientRect()
    const foot = card(canvasElement).querySelector('.dk-slide-foot')!.getBoundingClientRect()
    await expect(foot.bottom, 'the footer sits inside the card').toBeLessThanOrEqual(slide.bottom + 1)
    for (const tr of card(canvasElement).querySelectorAll('.dk-slide-table tr')) await expect(tr.getBoundingClientRect().bottom, 'every card row ends above the footer').toBeLessThanOrEqual(foot.top + 1)
    const source = c.getByRole('textbox', { name: 'Source' })
    const at = source.getBoundingClientRect()
    await expect(document.elementFromPoint(at.left + 4, at.top + at.height / 2), 'the footnote can be clicked').toBe(source)
    await expect(canvasElement.querySelector('.dk-off caption')!.textContent).toMatch(/^Not on the slide \d+ rows$/)
    await expect(c.getByRole('table', { name: /^Not on the slide \d+ rows$/ }), 'the block’s caption names its table').toBe(canvasElement.querySelector('.dk-off table'))
    await expect(canvasElement.querySelector('.dk-canvas-wrap')!.scrollTop, 'at rest the canvas is not scrolled').toBe(0)
    await expect(JSON.stringify(lastRowLook(card(canvasElement).querySelector('.dk-slide-table')!)), 'the last filled row on the card keeps its rule').toBe(RULED)
    await expect(JSON.stringify(narrowFields(canvasElement.querySelector('.dk-off')!)), 'every field in Not on the slide spans its cell at 1440').toBe('[]')
  },
}
const pickers = (root: ParentNode) => [...root.querySelectorAll('.dk-data-bar button')].map(b => b.textContent.trim().match(/^(Row \d+|Heading row|Column \d+)/)?.[1]).filter(Boolean)
export const DeckTablePickersFollowBlock: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, the Row and Column pickers follow a cell in Not on the slide as they do on the card',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 16, Item' })
    await waitFor(() => sameCount(canvasElement, 16, '16 rows'))
    c.getByRole('textbox', { name: 'Row 2, Plan' }).focus()
    await waitFor(() => expect(JSON.stringify(pickers(canvasElement)), 'a card cell sets the pickers').toBe(JSON.stringify(['Row 2', 'Column 2'])))
    c.getByRole('textbox', { name: 'Row 14, Actual' }).focus()
    await expect(document.activeElement!.closest('.dk-off'), 'Row 14 is in the block').not.toBeNull()
    await waitFor(() => expect(JSON.stringify(pickers(canvasElement)), 'a block cell sets the pickers').toBe(JSON.stringify(['Row 14', 'Column 3'])))
    c.getByRole('textbox', { name: 'Row 16, Item' }).focus()
    await waitFor(() => expect(JSON.stringify(pickers(canvasElement)), 'the last block row sets the pickers').toBe(JSON.stringify(['Row 16', 'Column 1'])))
  },
}
const rgb = (text: string) => text.match(/[\d.]+/g)!.slice(0, 4).map(Number)
const luminance = ([r, g, b]: number[]) => [r!, g!, b!].map(v => v / 255).map(v => v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4).reduce((sum, v, i) => sum + v * [.2126, .7152, .0722][i]!, 0)
const backdrop = (node: Element) => {
  for (let at: Element | null = node; at; at = at.parentElement) {
    const bg = rgb(getComputedStyle(at).backgroundColor)
    if (bg.length < 4 || bg[3]! > 0) return bg
  }
  return [255, 255, 255]
}
const contrast = (a: number[], b: number[]) => {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return Math.round((hi! + .05) / (lo! + .05) * 100) / 100
}
const tokenColor = (node: Element, name: string) => {
  const probe = node.ownerDocument.createElement('span')
  probe.style.color = `var(${name})`
  node.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}
const blockQuiet = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('textbox', { name: 'Row 16, Item' })
  await waitFor(() => sameCount(canvasElement, 16, '16 rows'))
  const block = canvasElement.querySelector('.dk-off')!
  const muted = tokenColor(block, '--muted')
  const fields = [...block.querySelectorAll('tbody td textarea')]
  const looks = [...new Set(fields.map(f => `${getComputedStyle(f).fontWeight} ${getComputedStyle(f).color}`))]
  const ratio = contrast(rgb(muted), backdrop(block))
  await expect(JSON.stringify({ looks, ratio: ratio >= 4.5 }), `block cells are regular weight in --muted, which measures ${ratio}:1 on the block`).toBe(JSON.stringify({ looks: [`400 ${muted}`], ratio: true }))
  await expect(getComputedStyle(block.querySelector('caption')!).color, 'the caption keeps its colour').toBe(muted)
}
export const DeckTableBlockQuiet: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Not on the slide sets its rows in regular weight and muted text so the card reads first',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => blockQuiet(canvasElement),
}
export const DeckTableBlockQuietDark: Story = { ...DeckTableBlockQuiet, name: 'Deck, Not on the slide sets its rows in regular weight and muted text, dark', globals: { theme: 'dark' } }
const deckShape = () => getDeck('market-entry-deck')!.slides!.map(slide => slide.layout === 'table' ? `${slide.title}: ${slide.table!.rows.map(r => r[0]).join(' ')}` : slide.layout)
const moveRows = (undo: boolean): Story['play'] => async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 16, Item' })
    await waitFor(() => sameCount(canvasElement, 16, '16 rows'))
    const before = JSON.stringify(deckShape())
    await userEvent.click(c.getByRole('button', { name: 'Move 6 rows to a new slide' }))
    const kept = tableRows(10).map(r => r[0]).join(' ')
    const moved = tableRows(16).slice(10).map(r => r[0]).join(' ')
    await waitFor(() => expect(JSON.stringify(deckShape().slice(1, 3)), 'the rows past the slide move to a continued slide right after it').toBe(JSON.stringify([`The pilot beat plan: ${kept}`, `The pilot beat plan (tiếp theo): ${moved}`])))
    await expect(getDeck('market-entry-deck')!.slides![2]!.table!.columns, 'the new slide keeps the column headings').toEqual(['Item', 'Plan', 'Actual'])
    await waitFor(() => expect(c.getByText(/^Slide 3 of \d+$/), 'the new slide is selected').toBeTruthy())
    await waitFor(() => expect(document.activeElement!.getAttribute('aria-label'), 'focus is on the first moved row').toBe('Row 1, Item'))
    await expect((document.activeElement as HTMLTextAreaElement).value).toBe('Quận 11')
    await expect(canvasElement.querySelector('.dk-off'), 'nothing waits under the card').toBeNull()
    if (!undo) return
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(JSON.stringify(deckShape()), 'Undo puts the deck back in one step').toBe(before))
    await waitFor(() => expect(c.getByText(/^Slide 2 of \d+$/), 'Undo goes back to the table slide').toBeTruthy())
}
export const DeckTableMoveRowsToNewSlide: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Move 6 rows to a new slide puts the rows past the slide on a continued slide right after it, in one undoable step',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: moveRows(true),
}
export const DeckTableMovedRows: Story = {
  ...DeckTableMoveRowsToNewSlide, name: 'Deck, the continued slide right after Move 6 rows to a new slide, with focus on its first row',
  play: moveRows(false),
}
export const DeckMoveRowsUndoKeepsLaterText: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Undo after moving rows to a new slide keeps what was typed since',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 16, Item' })
    await waitFor(() => sameCount(canvasElement, 16, '16 rows'))
    const names = () => getDeck('market-entry-deck')!.slides![1]!.table!.rows.map(r => r[0])
    const [before, count] = [names(), getDeck('market-entry-deck')!.slides!.length]
    await userEvent.click(c.getByRole('button', { name: 'Move 6 rows to a new slide' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Row 1, Item' })).toHaveFocus())
    await userEvent.type(c.getByRole('textbox', { name: 'Row 1, Item' }), ' mới')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(getDeck('market-entry-deck')!.slides).toHaveLength(count))
    await expect(names(), 'the rows are back, with the word typed since').toEqual(before.map((name, i) => i === 10 ? name + ' mới' : name))
  },
}
const atFloor = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('textbox', { name: 'Row 16, Item' })
  await waitFor(() => sameCount(canvasElement, 16, '16 rows'))
  return card(canvasElement).querySelector('.dk-slide-title')!.getBoundingClientRect().top
}
const lastCardRow = (root: ParentNode) => card(root).querySelectorAll('.dk-slide-table tbody tr').length
export const DeckTableTabIntoBlock: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Tab runs from the card’s last row through the footnote into Not on the slide and back',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const titleTop = await atFloor(canvasElement)
    const wrap = canvasElement.querySelector('.dk-canvas-wrap')!
    const k = lastCardRow(canvasElement)
    c.getByRole('textbox', { name: `Row ${k}, Actual` }).focus()
    await userEvent.tab()
    focused('Source')
    await userEvent.tab()
    focused(`Row ${k + 1}, Item`)
    await expect(document.activeElement!.closest('.dk-off'), 'the next row is in the block').not.toBeNull()
    await userEvent.tab({ shift: true })
    focused('Source')
    await userEvent.tab({ shift: true })
    focused(`Row ${k}, Actual`)
    await userEvent.tab()
    await userEvent.tab()
    focused(`Row ${k + 1}, Item`)
    await waitFor(() => inWrapView(document.activeElement!, `Row ${k + 1}`, true))
    await expect(wrap.scrollTop, 'the canvas scrolled to show the row').toBeGreaterThan(0)
    slideStill(canvasElement, titleTop - wrap.scrollTop, 'after Tab into the block')
  },
}
export const DeckTableTabIntoClippedRow: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, tabbing to row 15 scrolls the canvas and never the slide',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const titleTop = await atFloor(canvasElement)
    const wrap = canvasElement.querySelector('.dk-canvas-wrap')!
    c.getByRole('textbox', { name: 'Row 13, Item' }).focus()
    for (let i = 0; i < 6; i++) await userEvent.tab()
    focused('Row 15, Item')
    await waitFor(() => inWrapView(document.activeElement!, 'Row 15'))
    slideStill(canvasElement, titleTop - wrap.scrollTop, 'after Tab to row 15')
  },
}
export const DeckTableTabAddsRowInBlock: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Tab at the last cell adds a row in Not on the slide',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await atFloor(canvasElement)
    c.getByRole('textbox', { name: 'Row 16, Actual' }).focus()
    await userEvent.tab()
    await waitFor(() => focused('Row 17, Item'))
    await expect(document.activeElement!.closest('.dk-off'), 'the new row is in the block').not.toBeNull()
    await waitFor(() => sameCount(canvasElement, 17, '17 rows'))
    await waitFor(() => inWrapView(document.activeElement!, 'Row 17'))
  },
}
export const DeckTableAltMovesAcross: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Alt and the arrows move a row between the card and Not on the slide',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await atFloor(canvasElement)
    const k = lastCardRow(canvasElement)
    const n = sameCount(canvasElement, 16, 'before')
    c.getByRole('textbox', { name: `Row ${k}, Item` }).focus()
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => focused(`Row ${k + 1}, Item`))
    await expect(document.activeElement).toHaveValue(`Quận ${k}`)
    await expect(document.activeElement!.closest('.dk-off'), 'the row moved into the block').not.toBeNull()
    await waitFor(() => expect(sameCount(canvasElement, 16, 'after Alt and down')).toBe(n))
    await userEvent.keyboard('{Alt>}{ArrowUp}{/Alt}')
    await waitFor(() => focused(`Row ${k}, Item`))
    await expect(document.activeElement).toHaveValue(`Quận ${k}`)
    await expect(document.activeElement!.closest('.dk-canvas'), 'the row is back on the card').not.toBeNull()
    await waitFor(() => expect(sameCount(canvasElement, 16, 'after Alt and up')).toBe(n))
  },
}
const FITS_WHOLE = 11
const DeckTableTipBase = page('/document/market-entry-deck', { setup: rowsDeck(FITS_WHOLE) })
const tips = async (canvasElement: HTMLElement, add: (c: Canvas) => Promise<unknown>) => {
  const c = within(canvasElement)
  await c.findByRole('textbox', { name: `Row ${FITS_WHOLE}, Item` })
  await waitFor(() => expect(lastCardRow(canvasElement), `${FITS_WHOLE} rows fit whole`).toBe(FITS_WHOLE))
  await expect(card(canvasElement).querySelector('.dk-slide-more')).toBeNull()
  await expect(canvasElement.querySelector('.dk-off')).toBeNull()
  await add(c)
  await waitFor(() => focused(`Row ${FITS_WHOLE + 1}, Item`))
  await expect(document.activeElement!.closest('.dk-off'), 'the new row is in the block').not.toBeNull()
  await waitFor(() => expect(sameCount(canvasElement, FITS_WHOLE + 1, 'one row past'), 'the card gives up a row for its line').toBe(2))
  await expect(canvasElement.querySelector('.dk-off tbody tr textarea')).toHaveValue(`Quận ${FITS_WHOLE}`)
  await waitFor(() => inWrapView(document.activeElement!, 'the new row', true))
}
export const DeckTableTipsByAddRow: Story = {
  ...DeckTableTipBase, name: 'Deck, adding one row past a full table shows the block label and the new row',
  render: (...args: []) => <>{DeckTableTipBase.render(...args)}<Then run={pickSlide2} /></>,
  play: ({ canvasElement }) => tips(canvasElement, c => userEvent.click(c.getByRole('button', { name: 'Add row' }))),
}
export const DeckTableTipsByTab: Story = {
  ...DeckTableTipBase, name: 'Deck, Tab at the last cell of a full table shows the block label and the new row',
  render: (...args: []) => <>{DeckTableTipBase.render(...args)}<Then run={pickSlide2} /></>,
  play: ({ canvasElement }) => tips(canvasElement, async c => {
    c.getByRole('textbox', { name: `Row ${FITS_WHOLE}, Actual` }).focus()
    await userEvent.tab()
  }),
}
const fitSeen = (doc: Document) => {
  const limitOf = (root: HTMLElement) => {
    const box = root.getBoundingClientRect(), foot = root.querySelector('.dk-slide-foot')
    const scale = box.height / root.offsetHeight || 1
    return box.bottom - parseFloat(getComputedStyle(root).paddingBottom) * scale - (foot ? foot.getBoundingClientRect().height : 0)
  }
  const page = doc.querySelector<HTMLElement>('.dk-canvas .dk-slide-page')!, thumb = doc.querySelector<HTMLElement>('.dk-thumb[aria-selected=true] .dk-slide-page')!
  const cutIn = (root: HTMLElement) => [...root.querySelectorAll('.dk-slide-table tr')].filter(tr => tr.getBoundingClientRect().bottom > limitOf(root) + 1).length
  const more = (root: ParentNode) => Number(root.querySelector('.dk-slide-more')?.textContent.match(/\d+/)?.[0] || 0)
  return {
    cardCut: cutIn(page), thumbCut: cutIn(thumb),
    cardMore: more(page), thumbMore: more(thumb), panel: panelCount(doc), block: offCount(doc),
    cardRows: page.querySelectorAll('.dk-slide-table tbody tr').length + more(page),
  }
}
const fitRows = (n: number): Story => {
  const base = page('/document/market-entry-deck', { setup: rowsDeck(n) })
  return { ...base, name: `Deck, a ${n}-row table`, render: (...args: []) => <>{base.render(...args)}<Then run={pickSlide2} /></> }
}
export const DeckTableFits8: Story = fitRows(8)
export const DeckTableFits11: Story = fitRows(11)
const fitThroughResize = (id: string, n: number): Story => ({
  ...inFrame(id, 1440, `Deck with a ${n}-row table`),
  name: `Deck, a ${n}-row table keeps its fit from 1440 to 390 and back`,
  play: async ({ canvasElement }) => {
    const { frame, doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.dk-thumb[aria-selected=true] .dk-slide-table') && found.querySelectorAll('.dk-canvas .dk-slide-table tbody tr').length === n)
    for (const width of [1440, 390, 1440]) {
      frame.style.width = width + 'px'
      await new Promise(done => setTimeout(done, 800))
      await waitFor(() => expect(JSON.stringify({ width, ...fitSeen(doc) })).toBe(JSON.stringify({ width, cardCut: 0, thumbCut: 0, cardMore: 0, thumbMore: 0, panel: 0, block: 0, cardRows: n })), { timeout: 3000 })
    }
  },
})
export const DeckTableFits8ThroughResize: Story = fitThroughResize('pages--deck-table-fits-8', 8)
export const DeckTableFits11ThroughResize: Story = fitThroughResize('pages--deck-table-fits-11', 11)
export const DeckTableRowsPastSlideInPresent: Story = {
  ...DeckTableRowsPastSlideBase, name: 'Deck, Present ends a table that does not fit with +N rows',
  render: (...args: []) => <>{DeckTableRowsPastSlideBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Row 16, Item' })
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => moreRows(stage, 'Present'))
    await expect(JSON.stringify(lastRowLook(stage.querySelector('.dk-slide-table')!)), 'the last filled row in Present keeps its rule').toBe(RULED)
  },
}
const EMPTY_ROWS = [...tableRows(4), ...Array.from({ length: 12 }, () => ['', '', ''])]
const emptyRowsDeck = () => {
  tableDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, table: { ...s.table!, rows: EMPTY_ROWS } } : s))
}
const leftOut = (root: ParentNode | null) => Number(root?.querySelector('.dk-slide-more')?.textContent.match(/\d+/)?.[0] || 0)
const saysOff = (root: ParentNode) => Number(root.querySelector('.dk-data-over')?.textContent.match(/^(\d+) rows? (?:aren’t on|isn’t on|don’t fit on|doesn’t fit on) this slide/)?.[1] || 0)
const shownRows = (root: ParentNode) => root.querySelectorAll('.dk-slide-table tbody tr:not(.dk-slide-more)').length
const lastRowLook = (table: ParentNode) => {
  const rows = [...table.querySelectorAll<HTMLTableRowElement>('tbody tr')]
  const last = rows.at(-1)!
  const gap = Math.round(last.getBoundingClientRect().height - rows[0]!.getBoundingClientRect().height)
  return { rule: [...last.cells].every(td => parseFloat(getComputedStyle(td).borderBottomWidth) > 0), height: Math.abs(gap) <= 1 ? 0 : gap }
}
const RULED = JSON.stringify({ rule: true, height: 0 })
const DeckTableEmptyRowsBase = page('/document/market-entry-deck', { setup: emptyRowsDeck })
const emptyRowsLayout = async (canvasElement: HTMLElement) => {
  await within(canvasElement).findByRole('textbox', { name: 'Row 16, Item' })
  await new Promise(done => setTimeout(done, 500))
  const thumb = canvasElement.querySelector('.dk-thumb[aria-selected=true]')
  return { layout: saysOff(canvasElement), thumb: leftOut(thumb), thumbShown: shownRows(thumb!) }
}
export const DeckTableEmptyRowsInLayout: Story = {
  ...DeckTableEmptyRowsBase, name: 'Deck, a table of four filled and twelve empty rows fits the same in Layout and the strip',
  render: (...args: []) => <>{DeckTableEmptyRowsBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const seen = await emptyRowsLayout(canvasElement)
    await waitFor(() => sameCount(canvasElement, 16, 'four filled and twelve empty'))
    await expect(JSON.stringify(seen), 'Layout and the strip agree on the rows left out').toBe(JSON.stringify({ layout: seen.thumb, thumb: seen.thumb, thumbShown: 16 - seen.thumb }))
    await expect(JSON.stringify(lastRowLook(card(canvasElement).querySelector('.dk-slide-table')!)), 'the last empty row on the card keeps its rule and a filled row’s height').toBe(RULED)
  },
}
export const DeckTableEmptyRowsInPresent: Story = {
  ...DeckTableEmptyRowsBase, name: 'Deck, Present shows a table of four filled and twelve empty rows as Layout does',
  render: (...args: []) => <>{DeckTableEmptyRowsBase.render(...args)}<Then run={pickSlide2} /></>,
  play: async ({ canvasElement }) => {
    const seen = await emptyRowsLayout(canvasElement)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await new Promise(done => setTimeout(done, 500))
    const present = { left: leftOut(stage), shown: shownRows(stage) }
    await expect(JSON.stringify({ ...seen, present }), 'Present leaves out what Layout says').toBe(JSON.stringify({ ...seen, present: { left: seen.layout, shown: 16 - seen.layout } }))
    await expect(JSON.stringify(lastRowLook(stage.querySelector('.dk-slide-table')!)), 'the last empty row in Present keeps its rule and a filled row’s height').toBe(RULED)
  },
}
const STRIP_TITLES = ['Ba thị trường thử', 'Giá thuê theo quận', 'Kênh bán hàng', 'Đối thủ chính', 'Chi phí mở điểm', 'Lộ trình 18 tháng', 'Rủi ro pháp lý']
const twelveSlideDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, [...deck.slides!, ...STRIP_TITLES.map((title, i) => slideFrom({ layout: 'action', title }, 'strip-' + i))])
}
const visible = (r: DOMRect) => r.width > 0 && r.height > 0
const stripLayout = (root: ParentNode, label: string) => {
  const box = (q: string) => root.querySelector(q)!.getBoundingClientRect()
  const bar = box('.dk-slidebar'), strip = box('.dk-strip'), canvas = box('.dk-canvas')
  expect(root.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation'), label + ': the slides are a row').toBe('horizontal')
  expect(strip.top, label + ': the slides start under the toolbar').toBeGreaterThanOrEqual(bar.bottom - 1)
  expect(strip.bottom, label + ': the slides end above the slide').toBeLessThanOrEqual(canvas.top + 1)
  const parts = [...root.querySelectorAll('.dk-slidebar > *, .dk-slidebar > * > button')].map(c => c.getBoundingClientRect()).filter(visible)
  expect(Math.max(...parts.map(r => r.top)), label + ': the toolbar is one row').toBeLessThan(Math.min(...parts.map(r => r.bottom)))
  for (const option of root.querySelectorAll('.dk-strip [role=option]')) expect(option.getBoundingClientRect().height, label + ': a thumbnail is at least 44px tall').toBeGreaterThanOrEqual(44)
  return canvas
}
const DeckPhoneStripBase = page('/document/market-entry-deck', { setup: twelveSlideDeck })
export const DeckPhoneStrip: Story = {
  ...DeckPhoneStripBase, name: 'Deck with twelve slides on slide 9',
  render: (...args: []) => <>{DeckPhoneStripBase.render(...args)}<Then run={pickSlide(9)} /></>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.dk-strip [role=option]')).toHaveLength(12))
    await waitFor(() => expect(canvasElement.querySelectorAll('.dk-strip [role=option]')[8]!.getAttribute('aria-selected')).toBe('true'))
  },
}
export const DeckPhoneStripMenu: Story = {
  ...DeckPhoneStripBase, name: 'Deck with twelve slides on slide 9, its slide menu open when the window is narrow',
  render: (...args: []) => <>{DeckPhoneStripBase.render(...args)}<Then run={pickSlide(9)} /></>,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelectorAll('.dk-strip [role=option]')).toHaveLength(12))
    const more = canvasElement.querySelector('.dk-doc.is-narrow .dk-slidebar [aria-label$=" actions"]')
    if (!more) return
    await userEvent.click(more)
    await screen.findByRole('menuitem', { name: /Duplicate slide/ })
  },
}
const PHONE = 'pages--deck-phone-strip'
const phoneDeck = (canvasElement: HTMLElement) => frameReady(canvasElement, PHONE, (found: Document) => found.querySelectorAll('.dk-strip [role=option]')[8]?.getAttribute('aria-selected') === 'true')
const currentInView = (doc: Document, label: string) => {
  const list = doc.querySelector('.dk-strip [role=listbox]')!.getBoundingClientRect()
  const at = doc.querySelector('.dk-strip [role=option][aria-selected=true]')!.getBoundingClientRect()
  expect(at.left, label + ': the current slide starts inside the strip').toBeGreaterThanOrEqual(list.left - 1)
  expect(at.right, label + ': the current slide ends inside the strip').toBeLessThanOrEqual(list.right + 1)
}
const phoneStripAt = (width: number): Story => ({
  ...inFrame(PHONE, width, 'Deck at ' + width + 'px'),
  name: `Deck in a ${width}px window puts the slides in a row between the toolbar and the slide`,
  play: async ({ canvasElement }) => {
    const { doc } = await phoneDeck(canvasElement)
    await waitFor(() => {
      const canvas = stripLayout(doc, width + 'px')
      expect(canvas.width, `the slide at ${width}px`).toBeGreaterThanOrEqual(220)
      expect(doc.documentElement.scrollWidth, 'the page does not scroll sideways').toBeLessThanOrEqual(doc.documentElement.clientWidth)
      currentInView(doc, `${width}px, slide 9`)
      const wrap = doc.querySelector('.dk-canvas-wrap')!
      const gap = canvas.top - doc.querySelector('.dk-strip')!.getBoundingClientRect().bottom
      expect(doc.querySelector('.dk-data'), 'slide 9 has no data panel').toBeNull()
      expect(gap, `${width}px: the slide starts right under the slides`).toBeLessThanOrEqual(parseFloat(getComputedStyle(wrap).paddingTop) + 1)
    })
  },
})
export const DeckPhoneStripAt390: Story = phoneStripAt(390)
export const DeckPhoneStripAt320: Story = phoneStripAt(320)
const emptyDeck = () => {
  addDeck()
  setSlides(getDeck('market-entry-deck')!.id, [])
}
const narrowMatchesWidth = (root: ParentNode, what: string) => {
  const doc = root.querySelector('.dk-doc')!
  const narrow = doc.getBoundingClientRect().width < 560
  expect(doc.classList.contains('is-narrow'), `${what}: narrow only when the deck is under 560px`).toBe(narrow)
  expect(root.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation'), what).toBe(narrow ? 'horizontal' : 'vertical')
  return narrow
}
export const DeckEmptyGetsCover: Story = {
  ...page('/document/market-entry-deck', { setup: emptyDeck }), name: 'Deck, an empty deck that gets its cover slide sizes its strip to its own width',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add a cover slide' }))
    await waitFor(() => expect(canvasElement.querySelectorAll('.dk-strip [role=option]')).toHaveLength(1))
    await waitFor(() => narrowMatchesWidth(canvasElement, 'after the cover slide'))
  },
}
export const DeckEmptyGetsCoverAt320: Story = {
  ...inFrame('pages--deck-empty-gets-cover', 320, 'Empty deck at 320px'),
  name: 'Deck in a 320px window, an empty deck that gets its cover slide shows the slide row',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--deck-empty-gets-cover', (found: Document) => found.querySelectorAll('.dk-strip [role=option]').length === 1, 12000)
    await waitFor(() => expect(narrowMatchesWidth(doc, '320px'), 'narrow at 320px').toBe(true))
  },
}
export const DeckStripFocusAcross560: Story = {
  ...inFrame(PHONE, 1000, 'Deck across 560px'),
  name: 'Deck keeps focus on the same slide when the strip moves across 560px',
  play: async ({ canvasElement }) => {
    const { frame, doc } = await phoneDeck(canvasElement)
    const user = userEvent.setup({ document: doc })
    const third = () => doc.querySelectorAll('.dk-strip [role=option]')[2]!
    await waitFor(() => expect(doc.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation')).toBe('vertical'))
    await user.click(third())
    await waitFor(() => expect(doc.activeElement).toBe(third()))
    for (const [width, orientation] of [[390, 'horizontal'], [1000, 'vertical'], [390, 'horizontal']]) {
      frame.style.width = width + 'px'
      await waitFor(() => {
        expect(doc.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation'), `${width}px`).toBe(orientation)
        expect(doc.activeElement, `${width}px: focus stays on slide 3`).toBe(third())
      }, { timeout: 3000 })
    }
  },
}
export const DeckActionsFocusAcross560: Story = {
  ...inFrame(PHONE, 1000, 'Deck actions across 560px'),
  name: 'Deck moves focus between Duplicate slide and the slide menu when the toolbar crosses 560px',
  play: async ({ canvasElement }) => {
    const { frame, doc } = await phoneDeck(canvasElement)
    await waitFor(() => expect(doc.querySelector('.dk-slidebar [aria-label="Duplicate slide"]')).not.toBeNull())
    doc.querySelector<HTMLElement>('.dk-slidebar [aria-label="Duplicate slide"]')!.focus()
    for (const [width, label] of [[390, /^Slide \d+ actions$/], [1000, /^Duplicate slide$/]] as const) {
      frame.style.width = width + 'px'
      await waitFor(() => expect(doc.activeElement!.getAttribute('aria-label') || '', `${width}px`).toMatch(label), { timeout: 3000 })
    }
  },
}
export const DeckActionsMenuFocusAcross560: Story = {
  ...inFrame(PHONE, 390, 'Deck slide menu across 560px'),
  name: 'Deck moves focus from an open slide menu to Duplicate slide when the toolbar widens past 560px',
  play: async ({ canvasElement }) => {
    const { frame, doc } = await phoneDeck(canvasElement)
    const user = userEvent.setup({ document: doc })
    const menu = await waitFor(() => {
      const found = doc.querySelector('.dk-slidebar [aria-haspopup=menu][aria-label$=" actions"]')
      expect(found, 'the slide menu shows at 390px').not.toBeNull()
      return found!
    }, { timeout: 3000 })
    await user.click(menu)
    await waitFor(() => expect(doc.activeElement!.closest('[role=menu]'), 'focus is in the open menu').not.toBeNull())
    frame.style.width = '1000px'
    await waitFor(() => expect(doc.activeElement!.getAttribute('aria-label') || doc.activeElement!.tagName, '1000px').toBe('Duplicate slide'), { timeout: 3000 })
  },
}
const CHART_DECK = 'pages--deck-stored-chart-keeps-numbers'
const reorderStill = (width: number, row: boolean): Story => ({
  ...inFrame(CHART_DECK, width, `Deck reorder at ${width}px`),
  name: `Deck reorders a slide at ${width}px without moving the page away from the chart data`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, CHART_DECK, (found: Document) => !!found.querySelector(`.dk-strip${row ? '.is-row' : ''} [role=option][aria-selected=true]`) && !!found.querySelector('.dk-data'))
    const user = userEvent.setup({ document: doc })
    const list = doc.querySelector<HTMLElement>('.dk-strip [role=listbox]')!
    const selected = () => doc.querySelector<HTMLElement>('.dk-strip [role=option][aria-selected=true]')!
    const options = () => [...doc.querySelectorAll('.dk-strip [role=option]')]
    const from = options().indexOf(selected())
    selected().focus({ preventScroll: true })
    doc.querySelector('.dk-data')!.scrollIntoView({ block: 'start' })
    const scrollers = []
    for (let at = list.parentElement; at; at = at.parentElement) if (at.scrollHeight > at.clientHeight) scrollers.push(at)
    const before = scrollers.map(at => at.scrollTop)
    await expect(before.some(top => top > 0), 'the page is scrolled down to the chart data').toBe(true)
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}')
    await waitFor(() => expect(options().indexOf(selected())).toBe(from + 1))
    await new Promise(done => setTimeout(done, 300))
    await expect(scrollers.map(at => at.scrollTop), 'nothing but the strip scrolls').toEqual(before)
    const box = list.getBoundingClientRect(), at = selected().getBoundingClientRect()
    await expect(at.left >= box.left - 1 && at.right <= box.right + 1 && at.top >= box.top - 1 && at.bottom <= box.bottom + 1, 'the moved slide is inside the strip').toBe(true)
  },
})
export const DeckStripReorderKeepsPageStill: Story = reorderStill(390, true)
export const DeckStripReorderKeepsPageStillWide: Story = {
  ...inFrame(PHONE, 1000, 'Deck reorder in the side strip'),
  name: 'Deck reorders a slide in the side strip by scrolling only the strip',
  play: async ({ canvasElement }) => {
    const { doc } = await phoneDeck(canvasElement)
    const user = userEvent.setup({ document: doc })
    await waitFor(() => expect(doc.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation')).toBe('vertical'))
    const list = doc.querySelector<HTMLElement>('.dk-strip [role=listbox]')!
    const selected = () => doc.querySelector<HTMLElement>('.dk-strip [role=option][aria-selected=true]')!
    const options = () => [...doc.querySelectorAll('.dk-strip [role=option]')]
    selected().focus({ preventScroll: true })
    list.scrollTop = 0
    await expect(selected().getBoundingClientRect().top, 'slide 9 starts below the strip once it is scrolled to the top').toBeGreaterThan(list.getBoundingClientRect().bottom)
    const scrollers = []
    for (let at = list.parentElement; at; at = at.parentElement) scrollers.push(at)
    const before = scrollers.map(at => at.scrollTop)
    await user.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => expect(options().indexOf(selected())).toBe(9))
    await new Promise(done => setTimeout(done, 300))
    await expect(scrollers.map(at => at.scrollTop), 'nothing but the strip scrolls').toEqual(before)
    const box = list.getBoundingClientRect(), at = selected().getBoundingClientRect()
    await expect(at.top >= box.top - 1 && at.bottom <= box.bottom + 1, 'the moved slide is inside the strip').toBe(true)
    await expect(Math.round(at.bottom), 'the strip scrolled just enough').toBeGreaterThanOrEqual(Math.round(box.bottom) - 2)
  },
}
const askAt = (width: number, tip: boolean): Story => ({
  ...inFrame(PHONE, width, `Deck Ask Legan at ${width}px`),
  name: tip ? `Deck in a ${width}px window names Ask Legan in a tooltip while its label is hidden` : `Deck in a ${width}px window shows Ask Legan with its label and no tooltip`,
  play: async ({ canvasElement }) => {
    const { doc } = await phoneDeck(canvasElement)
    const user = userEvent.setup({ document: doc })
    const ask = doc.querySelector('.dk-slidebar [aria-label^="Ask Legan about slide"]')!
    await expect(doc.querySelector('.dk-slidebar-ask')!.getClientRects().length === 0, 'the label is hidden').toBe(tip)
    await user.hover(ask)
    if (tip) {
      const shown = await waitFor(() => {
        const found = doc.querySelector('[role=tooltip]')
        expect(found, 'the tooltip shows').not.toBeNull()
        return found!
      }, { timeout: 2000 })
      await expect(shown.textContent).toBe(ask.getAttribute('aria-label'))
      const box = await waitFor(() => {
        const at = shown.getBoundingClientRect()
        expect(at.bottom, 'the tooltip opens above Ask Legan').toBeLessThanOrEqual(ask.getBoundingClientRect().top)
        return at
      }, { timeout: 2000 })
      const thumb = doc.querySelector('.dk-strip [role=option][aria-selected=true]')!.getBoundingClientRect()
      const overlaps = box.left < thumb.right && box.right > thumb.left && box.top < thumb.bottom && box.bottom > thumb.top
      await expect(overlaps, 'the tooltip leaves the selected slide in view').toBe(false)
    } else {
      await new Promise(done => setTimeout(done, 900))
      await expect(doc.querySelector('[role=tooltip]'), 'no tooltip while the label shows').toBeNull()
    }
  },
})
export const DeckAskTooltipAt320: Story = askAt(320, true)
export const DeckAskNoTooltipAt1440: Story = askAt(1440, false)
export const DeckPhoneStripKeysAt320: Story = {
  ...inFrame(PHONE, 320, 'Deck keys at 320px'),
  name: 'Deck in a 320px window moves, reorders and edits slides by keyboard',
  play: async ({ canvasElement }) => {
    const { doc } = await phoneDeck(canvasElement)
    await waitFor(() => expect(doc.querySelector('.dk-strip [role=listbox]')!.getAttribute('aria-orientation')).toBe('horizontal'))
    const user = userEvent.setup({ document: doc })
    const options = () => [...doc.querySelectorAll<HTMLElement>('.dk-strip [role=option]')]
    const current = () => options().findIndex(o => o.getAttribute('aria-selected') === 'true')
    const titles = () => options().map(o => o.querySelector('.sr-only')!.textContent.replace(/^[^:]*: /, ''))
    const count = () => doc.querySelector('.dk-slidebar-n')!.textContent
    options()[current()]!.focus()
    await user.keyboard('{Home}')
    await waitFor(() => expect(current()).toBe(0))
    await user.keyboard('{ArrowRight}')
    await waitFor(() => expect(current()).toBe(1))
    const start = titles()
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}')
    await waitFor(() => expect(titles()[2]).toBe(start[1]))
    await expect(current()).toBe(2)
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}')
    await waitFor(() => expect(titles()).toEqual(start))
    await user.keyboard('{End}')
    await waitFor(() => expect(current()).toBe(11))
    await waitFor(() => currentInView(doc, 'after End'))
    const actions = () => [...doc.querySelectorAll('.dk-slidebar button')].find(b => (b.getAttribute('aria-label') || '').endsWith(' actions'))
    const choose = async (name: string) => {
      if (doc.activeElement !== actions()) {
        doc.querySelector<HTMLElement>('.dk-slidebar-layout')!.focus()
        for (let i = 0; i < 6 && doc.activeElement !== actions(); i++) await user.tab()
      }
      await expect(doc.activeElement, 'Tab reaches the slide actions').toBe(actions())
      await user.keyboard('{Enter}')
      await waitFor(() => expect(doc.querySelector('[role=menu]')).not.toBeNull())
      const active = () => doc.getElementById(doc.activeElement?.getAttribute('aria-activedescendant') || '')
      for (let i = 0; i < 8 && !active()?.textContent?.includes(name); i++) await user.keyboard('{ArrowDown}')
      await expect(active()?.textContent, 'the arrow keys reach ' + name).toContain(name)
      await user.keyboard('{Enter}')
      await waitFor(() => expect(doc.querySelector('[role=menu]')).toBeNull())
    }
    const end = titles()
    await choose('Move left')
    await waitFor(() => expect(titles()[10]).toBe(end[11]))
    await expect(current()).toBe(10)
    await choose('Move right')
    await waitFor(() => expect(titles()).toEqual(end))
    await choose('Duplicate slide')
    await waitFor(() => expect(count()).toBe('Slide 13 of 13'))
    await choose('Delete slide')
    await waitFor(() => expect(count()).toMatch(/of 12$/))
  },
}
const DeckLayoutKeepsTextStillBase = {
  ...page('/document/market-entry-deck', { setup: switchedDeck }), name: 'Deck, a one-line slide moved to two columns',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Column 1 point 1' })).toHaveValue(RENT))
  },
} satisfies Story
export const DeckLayoutKeepsTextStill: Story = { ...DeckLayoutKeepsTextStillBase, render: (...args: []) => <>{DeckLayoutKeepsTextStillBase.render(...args)}<Then run={pickSlide2} /></> }
const editDeck = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 0 ? { ...s, title: s.title + ' 2027' } : s))
}
export const DeckSaved: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck, saved',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(saveState(canvasElement)).toHaveTextContent('Version 2 saved'))
    await expect(c.queryByRole('button', { name: 'Save version' })).toBeNull()
  },
}
export const DeckEdited: Story = {
  ...page('/document/market-entry-deck', { setup: editDeck }), name: 'Deck, edited since its version',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Save version' })).toBeEnabled())
    await expect(saveState(canvasElement)).toHaveTextContent(/^$/)
    await expect(c.queryByText(/Version \d saved|Edited since/)).toBeNull()
  },
}
const AUTOSAVED_TITLE = 'Thâm nhập chuỗi nhà thuốc bán lẻ, bản cho hội đồng'
const addAutosavedDeck = () => {
  addDeck()
  const me = getState().session.me
  update(s => ({ documents: s.documents.map(d => {
    if (d.id !== 'market-entry-deck') return d
    const slides = d.slides!.map((slide, i) => i === 0 ? { ...slide, title: AUTOSAVED_TITLE } : slide)
    return { ...d, slides, versions: [{ n: 3, at: '2026-12-16T12:40:00', by: me, note: '', kept: false, slides }, ...d.versions!] }
  }) }))
}
export const DeckAutosaveCaughtEveryEdit: Story = {
  ...page('/document/market-entry-deck', { setup: addAutosavedDeck }), name: 'Deck, an autosave caught every edit, Save version keeps it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Save version' })).toBeEnabled())
    await expect(saveState(canvasElement)).toHaveTextContent(/^Saved$/)
    await expect(c.queryByText(/Version \d saved|Edited since/)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Save version' }))
    const d = within(await screen.findByRole('dialog', { name: 'Save version' }))
    await userEvent.type(d.getByRole('textbox', { name: 'What changed' }), 'Board title')
    await userEvent.click(d.getByRole('button', { name: 'Save version' }))
    await waitFor(() => expect(saveState(canvasElement)).toHaveTextContent('Version 3 saved'))
    await expect(c.queryByRole('button', { name: 'Save version' })).toBeNull()
    const versions = getDeck('market-entry-deck')!.versions!
    await expect(versions.map(v => v.n)).toEqual([3, 2, 1])
    await expect(versions[0]).toMatchObject({ kept: true, note: 'Board title' })
    await expect(versions[0]!.slides[0]!.title).toBe(AUTOSAVED_TITLE)
  },
}
export const DeckAutosaveStill: Story = {
  ...page('/document/market-entry-deck', { setup: addAutosavedDeck }), name: 'Deck, an autosave caught every edit',
}
const SaveControlWithoutSave = DeckSaveControl as (props: Omit<ComponentProps<typeof DeckSaveControl>, 'onSave'>) => ReactNode
export const DeckSaveStates: Story = {
  parameters: { layout: 'centered' }, name: 'Deck, save control states',
  render: () => (
    <div style={{ display: 'grid', gap: 12, justifyItems: 'start' }}>
      <SaveControlWithoutSave status={{ text: 'Version 3 saved' }} />
      <SaveControlWithoutSave status={{ save: true }} />
      <SaveControlWithoutSave status={{ save: true }} saving />
      <SaveControlWithoutSave status={{ text: 'Edited since version 3' }} />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const buttons = c.getAllByRole('button', { name: /Save version$/ })
    await expect(buttons).toHaveLength(2)
    await expect(buttons[1]).toHaveAttribute('aria-busy', 'true')
    await expect(buttons[1]!.getBoundingClientRect().width).toBe(buttons[0]!.getBoundingClientRect().width)
    await expect([...canvasElement.querySelectorAll('.dk-save-state')].map(s => s.textContent)).toEqual(['Version 3 saved', '', '', 'Edited since version 3'])
  },
}
export const DeckSlidesScaleAsOneLayer: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck slides scale as one layer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const thumb = await c.findByRole('option', { name: /^Slide 2,/ })
    const small = within(thumb).getByRole('heading', { level: 2, hidden: true })
    await userEvent.click(thumb)
    const large = await c.findByRole('group', { name: /^Slide 2/ })
    for (const frame of [small.closest('.dk-slide')!, large]) {
      const layer = frame.firstElementChild as HTMLElement
      await expect(layer.offsetWidth).toBe(1280)
      await waitFor(() => expect(Math.abs(layer.getBoundingClientRect().width - frame.clientWidth)).toBeLessThan(1))
    }
    await expect(small.closest('.dk-slide')!.clientWidth).toBeLessThan(large.clientWidth / 3)
  },
}
const SMALL_TEXT = slideFrom({ layout: 'title', title: 'Stand-in deck', body: 'Công ty Cổ phần Thương mại Dịch vụ Mây Đồng' }, 'small-text')
const SMALL_SIZES = [138, 190, 286]
const smallSlideText = (root: ParentNode) => [...root.querySelectorAll('.dk-slide')]
  .filter(frame => frame.firstElementChild!.getBoundingClientRect().width / (frame.firstElementChild as HTMLElement).offsetWidth < 0.9)
  .flatMap(frame => [...frame.querySelectorAll<HTMLElement>('textarea, input, *')].filter(el => el.matches('textarea, input') || [...el.childNodes].some(n => n.nodeType === 3 && n.textContent!.trim())))
const expectSpacedText = async (root: ParentNode) => {
  const text = smallSlideText(root)
  await expect(text.length).toBeGreaterThan(0)
  await expect(text.filter(el => getComputedStyle(el).textRendering !== 'geometricprecision').map(el => el.className || el.tagName)).toEqual([])
}
const PAPER_ACCENT_TEXT = 'rgb(32, 112, 86)'
const PAPER_ACCENT = 'rgb(40, 129, 100)'
const SECTION_SLIDE = slideFrom({ layout: 'section', title: 'The evidence', body: 'Three pilot kiosks ran for six months' }, 'paper-section')
const appColor = (root: Element, name: string) => {
  const probe = root.ownerDocument.createElement('span')
  probe.style.color = `var(${name})`
  root.appendChild(probe)
  const color = getComputedStyle(probe).color
  probe.remove()
  return color
}
export const DeckSectionSlidePaper: Story = {
  name: 'Deck, a section slide keeps its printed accent in every theme',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div style={{ display: 'grid', gap: 24, padding: 24, background: 'var(--panel)' }}>
      <div style={{ width: 640 }}><SlideView slide={SECTION_SLIDE} number={4} label="Section slide" /></div>
      <div style={{ width: 640 }}><SlideView slide={revenueChart()} number={5} label="Chart slide" /></div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    const number = await waitFor(() => {
      const found = canvasElement.querySelector('.dk-slide-section-no')
      expect(found, 'the section number').not.toBeNull()
      return found!
    })
    await expect(getComputedStyle(number).color, 'the section number uses the paper accent').toBe(PAPER_ACCENT_TEXT)
    const frame = number.closest('.dk-slide')!
    await expect(appColor(frame, '--accent'), 'the slide frame keeps the app accent for rings drawn on it').toBe(appColor(canvasElement, '--accent'))
    const bar = canvasElement.querySelector('.dk-chart-bar:not(.estimate)')
    await expect(getComputedStyle(bar!).backgroundColor, 'chart bars fill with the paper accent').toBe(PAPER_ACCENT)
    const kicker = canvasElement.querySelector('.dk-slide-kicker')
    await expect(getComputedStyle(kicker!).color, 'the small takeaway kicker uses the paper accent text colour').toBe(PAPER_ACCENT_TEXT)
  },
}
export const DeckSectionSlidePaperDark: Story = { ...DeckSectionSlidePaper, name: 'Deck, a section slide keeps its printed accent in every theme, dark', globals: { theme: 'dark' } }
const unevenColumnsDeck = () => {
  addDeck()
  setSlides('market-entry-deck', [slideFrom({
    layout: 'twoColumn', title: 'What we keep and what we watch',
    columns: [{ heading: '', text: 'Two kiosks stay open\nThe app keeps its prices' }, { heading: 'Risks', text: 'Rent may rise in May\nOne supplier for cups' }],
  }, 'uneven-columns')])
}
const firstPoints = (root: ParentNode) => [...root.querySelectorAll('.dk-slide-column')].map(col => col.querySelector('li, textarea')!.getBoundingClientRect().top)
export const DeckColumnsAlign: Story = {
  ...page('/document/market-entry-deck', { setup: unevenColumnsDeck }), name: 'Deck, the columns start their points on one line, with or without a heading',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    const near = (what: string, [a, b]: number[]) => expect(Math.abs(a! - b!), what).toBeLessThan(1)
    near('in Layout', firstPoints(canvasElement.querySelector('.dk-canvas')!))
    near('in the strip', firstPoints(canvasElement.querySelector('.dk-thumb-slide')!))
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    const slide = stage.querySelector('.dk-present-slide')!
    near('in Present', firstPoints(slide))
    const rules = [...slide.querySelectorAll('.dk-slide-colhead')].map(h => h.getBoundingClientRect().bottom)
    near('the heading rules line up in Present', rules)
    await userEvent.keyboard('{Escape}')
  },
}
const columnsSlide = (id: string, first: string, second: string) => slideFrom({
  layout: 'twoColumn', title: 'What we keep and what we watch',
  columns: [{ heading: first, text: 'Two kiosks stay open\nThe app keeps its prices' }, { heading: second, text: 'Rent may rise in May\nOne supplier for cups' }],
}, id)
export const DeckColumnsAlignStill: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, columns with an empty, a wrapping and two filled headings, still',
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, padding: 24 }}>
      <SlideView slide={columnsSlide('al-empty', '', 'Risks')} number={1} label="One empty heading" />
      <SlideView slide={columnsSlide('al-wrap', 'Keep', 'Risks we watch every month with the landlord and the cup supplier')} number={2} label="A wrapping heading" />
      <SlideView slide={columnsSlide('al-both', 'Keep', 'Risks')} number={3} label="Both headings" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const name of ['One empty heading', 'A wrapping heading', 'Both headings']) {
      const [a, b] = firstPoints(c.getByRole('img', { name }))
      await expect(Math.abs(a! - b!), name).toBeLessThan(1)
    }
  },
}
export const DeckSmallSlideText: Story = {
  name: 'Deck, small slide text keeps its letter spacing',
  parameters: { layout: 'fullscreen' },
  render: () => (
    <div style={{ position: 'relative', width: 1280, background: 'var(--paper)' }}>
      <div style={{ width: 1280 }}><SlideView slide={SMALL_TEXT} number={1} label="Full size" /></div>
      <div style={{ display: 'flex', alignItems: 'flex-start', gap: 24, padding: 16 }}>
        {SMALL_SIZES.map(w => <div key={w} data-small={w} style={{ width: w }}><SlideView slide={SMALL_TEXT} number={1} label={`${w} pixels wide`} /></div>)}
        <div data-small="editable" style={{ width: 286 }}><SlideView slide={SMALL_TEXT} number={1} label="Editable, 286 pixels wide" onChange={() => {}} /></div>
      </div>
    </div>
  ),
  play: async ({ canvasElement }) => {
    for (const box of canvasElement.querySelectorAll('[data-small]')) {
      const layer = box.querySelector('.dk-slide-canvas')!
      await waitFor(() => expect(Math.abs(layer.getBoundingClientRect().width - box.clientWidth)).toBeLessThan(1))
    }
    await expect(smallSlideText(canvasElement).filter(el => el.matches('textarea'))).toHaveLength(2)
    await expectSpacedText(canvasElement)
  },
}
export const DeckStripSlideText: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck, the Layout strip keeps letter spacing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const strip = await c.findByRole('listbox', { name: 'Slides' })
    await waitFor(() => expect(strip.querySelectorAll('.dk-thumb-slide').length).toBeGreaterThan(1))
    await expectSpacedText(strip)
  },
}
export const DeckDocumentReading: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: addDeck }), name: 'Deck, reading',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('radio', { name: 'Reading' })).toHaveAttribute('aria-checked', 'true'))
    await expect(c.getByRole('textbox', { name: 'Slide 2 title' })).toBeVisible()
    await expect(c.queryByRole('listbox', { name: 'Slides' })).toBeNull()
  },
}
const deckTitleOnce = () => getDeck('market-entry-deck')!.title
export const DeckReadingCoverTitleOnce: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: addDeck }), name: 'Deck, reading, the cover does not repeat the title',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 2 title' })).toBeVisible())
    const reading = canvasElement.querySelector<HTMLElement>('.dr')!
    await expect(within(reading).queryByRole('textbox', { name: 'Slide 1 title' })).toBeNull()
    await expect(within(reading).queryAllByText(deckTitleOnce())).toEqual([])
    await expect(within(reading).getByText('Slide 1')).toBeVisible()
  },
}
export const DeckReadingCoverTitleWhileRenaming: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: addDeck }), name: 'Deck, reading, renaming the deck keeps the slides in place',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const second = await waitFor(() => {
      const found = canvasElement.querySelectorAll('.dr-slide')[1]
      expect(found).toBeTruthy()
      return found!
    })
    const top = second.getBoundingClientRect().top
    const field = c.getByRole('textbox', { name: 'Title' })
    await userEvent.click(field)
    await userEvent.keyboard('{End} 2027')
    await waitFor(() => expect((field as HTMLInputElement).value).toMatch(/ 2027$/))
    await expect(Math.abs(second.getBoundingClientRect().top - top)).toBeLessThanOrEqual(1)
    await expect(within(canvasElement.querySelector<HTMLElement>('.dr')!).queryByRole('textbox', { name: 'Slide 1 title' })).toBeNull()
  },
}
const renamedCover = () => {
  addDeck()
  const deck = getDeck('market-entry-deck')!
  setSlides(deck.id, deck.slides!.map((s, i) => i === 0 ? { ...s, title: 'Board meeting, January 2027' } : s))
}
export const DeckReadingCoverTitleDiffers: Story = {
  ...page('/document/market-entry-deck?view=reading', { setup: renamedCover }), name: 'Deck, reading, a cover with its own title keeps it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 1 title' })).toHaveValue('Board meeting, January 2027'))
  },
}
export const ServerMadeDocuments: Story = {
  ...page('/documents', { setup: addServerDocuments }), name: 'Documents the server made',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('link', { name: 'Land rights memo' })
    await c.findByRole('link', { name: 'Land review deck' })
  },
}
export const ServerMadeDocument: Story = {
  ...page('/document/doc-run-1', { setup: addServerDocuments }), name: 'A document the server made',
  play: async ({ canvasElement }) => { await within(canvasElement).findByText('Land rent of 248 million VND is due on Jan 15.') },
}
export const ServerMadeDeck: Story = {
  ...page('/document/deck-run-1', { setup: addServerDocuments }), name: 'A deck the server made',
  play: async ({ canvasElement }) => { await within(canvasElement).findByRole('option', { name: /^Slide 1,/ }) },
}
export const ServerMadeDeckHistory: Story = { ...page('/document/deck-run-1?v=history', { setup: addServerDocuments }), name: 'A deck the server made, version history' }
export const DeckVersions: Story = { ...page('/document/market-entry-deck?v=history', { setup: addDeck }), name: 'Deck version history' }

const revenueChart = () => slideFrom({
  layout: 'chart', title: 'Revenue grew every month of the first quarter', body: 'March passed 150 million VND',
  chart: { label: 'Revenue', unit: 'million VND', series: [{ label: 'January', value: 131.2 }, { label: 'February', value: 140 }, { label: 'March', value: 152.5 }] },
}, 'unit-chart')
export const DeckChartValueUnit: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, a chart value and its unit, still',
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, padding: 24 }}>
      <SlideView slide={revenueChart()} number={1} label="Chart" />
      <SlideView slide={changeLayout(revenueChart(), 'twoColumn')} number={1} label="Two columns" />
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const values = [...c.getByRole('img', { name: 'Chart' }).querySelectorAll('.dk-chart-value')].map(v => v.textContent)
    await expect(values).toEqual([expect.stringMatching(/^131[.,]2\smillion VND$/), expect.stringMatching(/^140\smillion VND$/), expect.stringMatching(/^152[.,]5\smillion VND$/)])
    await expect(c.getByRole('img', { name: 'Two columns' }).textContent).toContain('January: 131.2\u00a0million VND')
    await expect(c.getByRole('img', { name: 'Two columns' })).not.toHaveTextContent(/\dmillion/)
  },
}
export const DeckChartValueVectors: Story = {
  parameters: { layout: 'padded' }, name: 'Deck, every chart value and unit case',
  render: () => (
    <table aria-label="Chart value cases">
      <thead><tr><th scope="col">Value</th><th scope="col">Unit</th><th scope="col">Locale</th><th scope="col">Text</th></tr></thead>
      <tbody>
        {chartValueVectors.vectors.map((v, i) => (
          <tr key={i}><td>{v.value}</td><td>{JSON.stringify(v.unit)}</td><td>{v.locale}</td><td data-expected={v.text}>{chartValueText(v.value, v.unit, v.locale)}</td></tr>
        ))}
      </tbody>
    </table>
  ),
  play: async ({ canvasElement }) => {
    const cells = [...canvasElement.querySelectorAll<HTMLElement>('[data-expected]')]
    await expect(cells).toHaveLength(chartValueVectors.vectors.length)
    await expect(cells.filter(cell => cell.textContent !== cell.dataset['expected']).map(cell => cell.dataset['expected'])).toEqual([])
  },
}
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
const fitChart = (id: string, title: string, unit: string, series: ChartPoint[]) => slideFrom({ layout: 'chart', title, body: 'Orders rose in every season, and the slowest month still beat last year', chart: { label: title, unit, series } }, id)
const fitCharts = () => [
  fitChart('fit-24', 'Orders a month, two years', '', Array.from({ length: 24 }, (_, i) => ({ label: `${MONTHS[i % 12]} ${2025 + Math.floor(i / 12)}`, value: 800 + ((i * 37) % 300) + (i === 17 ? 600 : 0) }))),
  fitChart('fit-wide', 'Revenue by kiosk', 'million VND', [1240.5, 980, 1130.25, 760, 1405.75, 1010].map((value, i) => ({ label: `Kiosk ${i + 1}`, value }))),
  fitChart('fit-one', 'Revenue so far', 'million VND', [{ label: 'January', value: 131.2 }]),
  fitChart('fit-12', 'Orders a month', '', MONTHS.map((label, i) => ({ label: label.slice(0, 3), value: 800 + i * 40 }))),
]
const labelShown = (el: Element) => getComputedStyle(el).visibility !== 'hidden' && el.textContent.trim() !== ''
const ink = (el: Node) => { const r = document.createRange(); r.selectNodeContents(el); return r.getBoundingClientRect() }
const apart = async (what: string, rects: DOMRect[]) => {
  for (let i = 1; i < rects.length; i++) await expect(rects[i]!.left, what).toBeGreaterThanOrEqual(rects[i - 1]!.right - 0.5)
}
export const DeckChartFit: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, a chart with many points, wide values or one point fits its slide, still',
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: 24, padding: 24 }}>
      {fitCharts().map((s, i) => <SlideView key={s.id} slide={s} number={i + 1} label={s.chart!.label} />)}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const s of fitCharts()) {
      const slide = c.getByRole('img', { name: s.chart!.label })
      const frame = slide.getBoundingClientRect()
      const takeaway = slide.querySelector('.dk-slide-takeaway')!.getBoundingClientRect()
      await expect(takeaway.right, `${s.chart!.label}: the takeaway stays on the slide`).toBeLessThanOrEqual(frame.right + 0.5)
      await expect(takeaway.width, `${s.chart!.label}: the takeaway keeps its column`).toBeGreaterThan(frame.width * 0.2)
      await expect(slide.querySelector('.dk-chart')!.getBoundingClientRect().right, `${s.chart!.label}: the chart stops before the takeaway`).toBeLessThanOrEqual(takeaway.left + 0.5)
      const bars = [...slide.querySelectorAll('.dk-chart-bar')].map(b => b.getBoundingClientRect())
      await expect(bars).toHaveLength(s.chart!.series.length)
      await apart(`${s.chart!.label}: bars`, bars)
      const values = [...slide.querySelectorAll('.dk-chart-value')]
      await apart(`${s.chart!.label}: values`, values.filter(labelShown).map(ink))
      const axis = [...slide.querySelectorAll<HTMLElement>('.dk-chart-axis span')]
      await apart(`${s.chart!.label}: axis labels`, axis.filter(labelShown).map(ink))
      for (const [i, label] of axis.entries()) {
        await expect(label).toHaveAttribute('title', s.chart!.series[i]!.label)
        await expect(label.getBoundingClientRect().height - parseFloat(getComputedStyle(label).paddingTop) * (label.getBoundingClientRect().height / label.offsetHeight || 1), `${s.chart!.label}: an axis label stops at two lines`).toBeLessThanOrEqual(parseFloat(getComputedStyle(label).lineHeight) * 2 * (label.getBoundingClientRect().height / label.offsetHeight || 1) + 1)
      }
    }
    const many = c.getByRole('img', { name: 'Orders a month, two years' })
    const shown = [...many.querySelectorAll('.dk-chart-value')].map(labelShown)
    await expect(shown.filter(Boolean).length, 'many points thin their values').toBeLessThanOrEqual(13)
    for (const i of [23, 17]) await expect(shown[i], `point ${i + 1} keeps its value`).toBe(true)
    const step = Number(many.querySelector<HTMLElement>('.dk-chart')!.style.getPropertyValue('--step'))
    const axisAt = [...many.querySelectorAll('.dk-chart-axis span')].flatMap((el, i) => labelShown(el) ? [i] : [])
    await expect(axisAt.at(-1), 'the latest month keeps its label').toBe(23)
    await expect(axisAt.slice(1).map((at, i) => at - axisAt[i]!), 'axis labels are evenly spaced in time').toEqual(axisAt.slice(1).map(() => step))
    await expect(axisAt[0], 'the axis grid starts within one step of the first month').toBeLessThan(step)
    const twelve = c.getByRole('img', { name: 'Orders a month' })
    await expect([...twelve.querySelectorAll('.dk-chart-value')].every(labelShown), 'twelve points keep every value').toBe(true)
    for (const label of twelve.querySelectorAll<HTMLElement>('.dk-chart-axis span')) await expect(label.scrollWidth, `${label.title} is not cut at the sides`).toBeLessThanOrEqual(label.clientWidth)
    const wide = c.getByRole('img', { name: 'Revenue by kiosk' })
    const cols = [...wide.querySelectorAll('.dk-chart-col')]
    const half = (cols[1]!.getBoundingClientRect().left - cols[0]!.getBoundingClientRect().right) / 2
    for (const col of cols) {
      const value = ink(col.querySelector('.dk-chart-value')!)
      const box = col.getBoundingClientRect()
      await expect(value.left, 'a wide value wraps inside its column and half the gap').toBeGreaterThanOrEqual(box.left - half - 0.5)
      await expect(value.right, 'a wide value wraps inside its column and half the gap').toBeLessThanOrEqual(box.right + half + 0.5)
      const text = col.querySelector<HTMLElement>('.dk-chart-value')!
      const line = parseFloat(getComputedStyle(text).lineHeight) * (text.getBoundingClientRect().height / text.offsetHeight || 1)
      await expect(value.height, 'a wide value takes at most two lines').toBeLessThanOrEqual(line * 2 + 1)
    }
    const units: number[] = []
    for (const value of wide.querySelectorAll('.dk-chart-value')) {
      const unit = value.querySelector('.dk-chart-unit')!
      const number = document.createRange()
      number.setStart(value.firstChild!, 0)
      number.setEnd(value.firstChild!, (value.firstChild as Text).length)
      const numberTops = new Set([...number.getClientRects()].filter(r => r.width).map(r => Math.round(r.top)))
      const unitRects = [...(() => { const r = document.createRange(); r.selectNodeContents(unit); return r.getClientRects() })()].filter(r => r.width)
      await expect(numberTops.size, `${value.textContent}: the number stays whole`).toBe(1)
      await expect(Math.abs([...numberTops][0]! - ink(value).top), `${value.textContent}: the number is on the first line`).toBeLessThanOrEqual(1)
      await expect(new Set(unitRects.map(r => Math.round(r.top))).size, `${value.textContent}: the unit stays whole`).toBe(1)
      units.push(unitRects[0]!.top - ink(value).top)
    }
    await expect(Math.max(...units) - Math.min(...units), 'every unit in the chart starts on the same line of its value').toBeLessThanOrEqual(1)
    const one = c.getByRole('img', { name: 'Revenue so far' })
    const bar = one.querySelector('.dk-chart-bar')!.getBoundingClientRect()
    const plot = one.querySelector('.dk-chart-plot')!.getBoundingClientRect()
    const width = one.getBoundingClientRect().width
    await expect(bar.width, 'one point is a bar, not a wall').toBeLessThanOrEqual(width * 0.12 + 1)
    await expect(Math.abs((bar.left + bar.right) / 2 - (plot.left + plot.right) / 2), 'one point sits in the middle').toBeLessThan(2)
  },
}
const offGridPeak = () => fitChart('fit-off', 'Orders a month, peak off the grid', '', Array.from({ length: 24 }, (_, i) => ({ label: `${MONTHS[i % 12]} ${2025 + Math.floor(i / 12)}`, value: 800 + ((i * 37) % 300) + (i === 21 ? 600 : 0) })))
export const DeckChartOffGridPeak: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, a thinned chart prints its largest value when it falls between the axis labels, still',
  render: () => <div style={{ padding: 24, maxWidth: 900 }}><SlideView slide={offGridPeak()} number={1} label="Peak off the grid" /></div>,
  play: async ({ canvasElement }) => {
    const slide = within(canvasElement).getByRole('img', { name: 'Peak off the grid' })
    const series = offGridPeak().chart!.series
    const n = series.length
    const peak = series.reduce((best, p, i) => p.value > series[best]!.value ? i : best, 0)
    const step = Number(slide.querySelector<HTMLElement>('.dk-chart')!.style.getPropertyValue('--step'))
    await expect(step, 'the chart is thinned').toBeGreaterThan(1)
    await expect((n - 1 - peak) % step, 'the peak falls between the axis labels').not.toBe(0)
    const values = [...slide.querySelectorAll('.dk-chart-value')].map(labelShown)
    await expect(values[peak], 'the largest value is printed').toBe(true)
    for (const [i, shown] of values.entries()) {
      if (i !== peak && Math.abs(i - peak) < step) await expect(shown, `point ${i + 1}, within one step of the peak, gives way`).toBe(false)
    }
    await expect(values.filter(Boolean).length, 'values beyond the peak keep the grid').toBeGreaterThan(1)
    const axisAt = [...slide.querySelectorAll('.dk-chart-axis span')].flatMap((el, i) => labelShown(el) ? [i] : [])
    await expect(axisAt.at(-1), 'the axis ends on the last point').toBe(n - 1)
    await expect(axisAt.slice(1).map((at, i) => at - axisAt[i]!), 'the axis stays even').toEqual(axisAt.slice(1).map(() => step))
    await apart('values', [...slide.querySelectorAll('.dk-chart-value')].filter(labelShown).map(ink))
  },
}
const signedChart = (id: string, title: string, series: ChartPoint[]) => slideFrom({ layout: 'chart', title, body: '', chart: { label: title, unit: '', series } }, id)
const signedCharts = () => [
  signedChart('sg-small', 'Small numbers', [{ label: 'Q1', value: 0 }, { label: 'Q2', value: 0.4 }, { label: 'Q3', value: 0.8 }]),
  signedChart('sg-below', 'All below zero', [{ label: 'Q1', value: -3 }, { label: 'Q2', value: -8 }, { label: 'Q3', value: -1 }]),
  signedChart('sg-mixed', 'Profit by quarter', [{ label: 'Q1', value: 12 }, { label: 'Q2', value: -4 }, { label: 'Q3', value: 0 }, { label: 'Q4', value: 0.4 }, { label: 'Q5 E', value: -9 }]),
]
const boxes = (root: ParentNode, selector: string) => [...root.querySelectorAll(selector)].map(e => e.getBoundingClientRect())
const plotBox = (plot: HTMLElement) => {
  const r = plot.getBoundingClientRect(), css = getComputedStyle(plot), scale = r.height / plot.offsetHeight
  return { top: r.top + parseFloat(css.paddingTop) * scale, bottom: r.bottom - (parseFloat(css.paddingBottom) + parseFloat(css.borderBottomWidth)) * scale }
}
export const DeckChartBelowZero: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, a chart with values below zero, still',
  render: () => {
    const slides = signedCharts()
    return (
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, padding: 24 }}>
        {slides.map((s, i) => <SlideView key={s.id} slide={s} number={i + 1} label={s.chart!.label} />)}
        <DeckReading slides={slides} />
      </div>
    )
  },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const near = (what: string, a: number, b: number) => expect(Math.abs(a - b), what).toBeLessThan(2)
    const ratio = (what: string, a: number, b: number, r: number) => expect(Math.abs(a / b - r), what).toBeLessThan(0.03)
    const small = c.getByRole('img', { name: 'Small numbers' })
    const [zero, tiny, full] = boxes(small, '.dk-chart-bar') as [DOMRect, DOMRect, DOMRect]
    const smallPlot = plotBox(small.querySelector<HTMLElement>('.dk-chart-plot')!)
    near('the tallest small bar fills the plot', full.top, smallPlot.top)
    ratio('0.4 is half of 0.8', tiny.height, full.height, 0.5)
    await expect(zero.height).toBeLessThan(tiny.height / 4)
    for (const bar of [zero, tiny, full]) near('small bars stand on the axis', bar.bottom, smallPlot.bottom)

    const below = c.getByRole('img', { name: 'All below zero' })
    const belowBars = boxes(below, '.dk-chart-bar')
    const belowPlot = plotBox(below.querySelector<HTMLElement>('.dk-chart-plot')!)
    for (const bar of belowBars) near('bars below zero hang from the top', bar.top, belowPlot.top)
    near('the lowest bar reaches the plot bottom', belowBars[1]!.bottom, belowPlot.bottom)
    ratio('-3 is three eighths of -8', belowBars[0]!.height, belowBars[1]!.height, 3 / 8)

    const mixed = c.getByRole('img', { name: 'Profit by quarter' })
    const [q1, q2, q3, q4, q5] = boxes(mixed, '.dk-chart-bar') as [DOMRect, DOMRect, DOMRect, DOMRect, DOMRect]
    const mixedPlot = plotBox(mixed.querySelector<HTMLElement>('.dk-chart-plot')!)
    near('12 reaches the plot top', q1.top, mixedPlot.top)
    near('-9 reaches the plot bottom', q5.bottom, mixedPlot.bottom)
    near('-4 hangs from the zero line', q2.top, q1.bottom)
    near('-9 hangs from the zero line', q5.top, q1.bottom)
    near('0 stands on the zero line', q3.bottom, q1.bottom)
    near('0.4 stands on the zero line', q4.bottom, q1.bottom)
    ratio('-9 is three quarters of 12', q5.height, q1.height, 9 / 12)
    ratio('-4 is a third of 12', q2.height, q1.height, 4 / 12)
    const bars = [...mixed.querySelectorAll('.dk-chart-bar')]
    const fill = (bar: Element) => getComputedStyle(bar).backgroundColor
    await expect(fill(bars[1]!), 'a bar below zero keeps the series colour').toBe(fill(bars[0]!))
    await expect(fill(bars[4]!), 'only an estimate is lighter').toBe(fill(mixed.querySelector('.dk-chart-bar.estimate')!))
    await expect(fill(bars[4]!), 'an estimate below zero is lighter than the series').not.toBe(fill(bars[0]!))
    await expect(new Set([...canvasElement.querySelectorAll('.dk-chart-bar:not(.estimate)')].map(fill)).size, 'one series colour on every slide').toBe(1)
    for (const i of [1, 4]) {
      const value = bars[i]!.querySelector('.dk-chart-value')!.getBoundingClientRect()
      await expect(value.top).toBeGreaterThanOrEqual(boxes(mixed, '.dk-chart-bar')[i]!.bottom - 1)
    }
    const values = [...mixed.querySelectorAll('.dk-chart-value')].map(v => v.textContent)
    await expect(values[1], 'a value below zero starts with a true minus').toBe('\u22124')
    await expect(values[4]).toBe('\u22129')
    const asText = JSON.stringify(changeLayout(signedCharts()[2]!, 'twoColumn').columns)
    await expect(asText, 'text a person edits keeps the typed hyphen').toContain('Q2: -4')
    await expect(asText).not.toContain('\u2212')
    await expect([...below.querySelectorAll('.dk-chart-value')].map(v => v.textContent)).toEqual(['\u22123', '\u22128', '\u22121'])
    await expect([...c.getByRole('table', { name: 'All below zero' }).querySelectorAll('td.num')].map(v => v.textContent)).toEqual(['\u22123', '\u22128', '\u22121'])

    const track = (table: string) => [...c.getByRole('table', { name: table }).querySelectorAll('.dr-chart-bar')].map(td => {
      const cell = td.getBoundingClientRect(), css = getComputedStyle(td)
      return { left: cell.left + parseFloat(css.paddingLeft), right: cell.right - parseFloat(css.paddingRight), bar: td.firstElementChild!.getBoundingClientRect() }
    })
    for (const row of track('Small numbers')) near('reading bars start at the left when none is below zero', row.bar.left, row.left)
    for (const row of track('All below zero')) near('reading bars below zero end at the centre', row.bar.right, (row.left + row.right) / 2)
    const rows = track('Profit by quarter')
    const centre = (rows[0]!.left + rows[0]!.right) / 2
    near('a positive reading bar starts at the centre', rows[0]!.bar.left, centre)
    near('the largest reading bar reaches the edge', rows[0]!.bar.right, rows[0]!.right)
    near('-4 ends at the centre', rows[1]!.bar.right, centre)
    near('-9 ends at the centre', rows[4]!.bar.right, centre)
    const tone = (td: Element) => getComputedStyle(td.firstElementChild!).backgroundColor
    const cells = [...c.getByRole('table', { name: 'Profit by quarter' }).querySelectorAll('.dr-chart-bar')]
    await expect(tone(cells[1]!), 'a reading bar below zero keeps the series colour').toBe(tone(cells[0]!))
    await expect(tone(cells[4]!), 'only an estimate is lighter in reading').not.toBe(tone(cells[0]!))
    ratio('reading -9 is three quarters of 12', rows[4]!.bar.width, rows[0]!.bar.width, 9 / 12)
  },
}
export const DeckChartBelowZeroNarrowReading: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, reading at 320 splits a chart with values below zero at its centre',
  render: () => <div style={{ width: 320 }}><DeckReading slides={[signedCharts()[2]!]} /></div>,
  play: async ({ canvasElement }) => {
    const table = within(canvasElement).getByRole('table', { name: 'Profit by quarter' })
    const rows = [...table.querySelectorAll('.dr-chart-bar')].map(td => {
      const cell = td.getBoundingClientRect(), css = getComputedStyle(td)
      return { left: cell.left + parseFloat(css.paddingLeft), right: cell.right - parseFloat(css.paddingRight), bar: td.firstElementChild!.getBoundingClientRect() }
    })
    await expect(rows).toHaveLength(5)
    const near = (what: string, a: number, b: number) => expect(Math.abs(a - b), what).toBeLessThan(2)
    for (const row of rows) {
      await expect(row.right - row.left, 'the bar cell has room').toBeGreaterThan(40)
      await expect(row.bar.left, 'a bar stays inside its cell').toBeGreaterThanOrEqual(row.left - 1)
      await expect(row.bar.right, 'a bar stays inside its cell').toBeLessThanOrEqual(row.right + 1)
    }
    const [q1, q2, , , q5] = rows as [typeof rows[number], typeof rows[number], unknown, unknown, typeof rows[number]]
    near('12 starts at the centre', q1.bar.left, (q1.left + q1.right) / 2)
    near('12 reaches the right edge', q1.bar.right, q1.right)
    near('-4 ends at the centre', q2.bar.right, (q2.left + q2.right) / 2)
    near('-9 ends at the centre', q5.bar.right, (q5.left + q5.right) / 2)
    await expect(q2.bar.width, 'the left side is visible').toBeGreaterThan(4)
    await expect(table.getBoundingClientRect().right, 'the table fits the 320 column').toBeLessThanOrEqual(canvasElement.firstElementChild!.getBoundingClientRect().right + 1)
  },
}
const readingSlides = () => [
  slideFrom({ layout: 'title', title: 'Opening 40 kiosks in Da Nang', body: 'Harbor Coffee\nBoard meeting, January 2027', notes: 'Thank the board for the extra week.' }, 'rd-1'),
  slideFrom({
    layout: 'action', title: 'Kiosks pay back in 14 months, twice as fast as full cafés',
    body: 'Rent is a third of a café’s\nTwo staff per shift instead of five\nOrders through the app already make up 38% of sales',
    source: 'Source: Harbor Coffee store accounts, 2026', notes: 'Pause after the payback number. Ask if anyone wants the café comparison.',
  }, 'rd-2'),
  slideFrom({ layout: 'section', title: 'The evidence', body: 'Three pilot kiosks ran for six months' }, 'rd-3'),
  slideFrom({
    layout: 'chart', title: 'Daily cups grew every month of the pilot', body: 'March passed the break-even line of 1,100 cups a day',
    chart: { label: 'Cups a day, three kiosks', unit: '', series: [{ label: 'Jan', value: 820 }, { label: 'Feb', value: 1010 }, { label: 'Mar', value: 1240 }, { label: 'Apr 2027E', value: 1380 }] },
    source: 'Source: point of sale export, January to March 2027',
  }, 'rd-4'),
  slideFrom({
    layout: 'twoColumn', title: 'Leasing beats buying the sites for the first two years',
    columns: [{ heading: 'Lease', text: 'No upfront cost\nExit after 24 months' }, { heading: 'Buy', text: '9 billion dong upfront\nOwn the best corners' }],
    source: 'Source: broker quotes, December 2026',
  }, 'rd-5'),
  slideFrom({
    layout: 'table', title: 'The pilot beat plan on every line but staffing',
    table: { columns: ['Metric', 'Plan', 'Actual'], rows: [['Cups a day', '1,000', '1,240'], ['Margin', '18%', '22%'], ['Staff hours a week', '210', '236']] },
    source: 'Source: pilot report, March 2027', notes: 'Staffing ran over because of the Tet rush.',
  }, 'rd-6'),
]

const column = { maxWidth: 848, margin: '0 auto', padding: '21px 24px 120px' }

type ReadingProps = ComponentProps<typeof DeckReading>
function ReadingStory({ editable = true, changed, width, onOpenSlide, only }: { editable?: boolean; changed?: ReadingProps['changed']; width?: number; onOpenSlide?: ReadingProps['onOpenSlide']; only?: string[] }) {
  const [slides, setLocal] = useState(() => readingSlides().filter(s => !only || only.includes(s.id)))
  return (
    <div style={{ ...column, maxWidth: width ?? column.maxWidth }}>
      <DeckReading slides={slides} onChange={editable ? setLocal : undefined} onOpenSlide={onOpenSlide} changed={changed} />
    </div>
  )
}

function StoreDeckReading() {
  useState(() => { reset(); addDeck() })
  const deck = useStore(s => s.documents.find(d => d.id === 'market-entry-deck'))
  return (
    <div style={column}>
      <DeckReading slides={deck!.slides!} onChange={slides => setSlides(deck!.id, slides)} />
    </div>
  )
}

const reading = { parameters: { layout: 'fullscreen' }, args: { onOpenSlide: fn() } }
type ReadingStoryObj = StoryObj<typeof ReadingStory>

export const DeckReadingView: ReadingStoryObj = {
  ...reading, name: 'Deck, reading',
  render: args => <ReadingStory {...args} />,
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('textbox', { name: 'Slide 6 title' })).toHaveValue('The pilot beat plan on every line but staffing')
    for (const label of ['Title', 'Action title', 'Section', 'Chart', 'Two columns', 'Table']) await expect(c.getByText(label, { selector: '.dr-layout' })).toBeVisible()
    await expect(c.getByRole('table', { name: 'Cups a day, three kiosks' })).toHaveTextContent('1,240')
    await userEvent.type(c.getByRole('textbox', { name: 'Slide 2 point 3' }), '{End}{Enter}Delivery covers the evenings')
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 2 point 4' })).toHaveFocus())
    await expect(c.getByRole('textbox', { name: 'Slide 2 point 4' })).toHaveValue('Delivery covers the evenings')
    await userEvent.click(c.getByRole('button', { name: 'Open slide 4 in Layout' }))
    await expect(args.onOpenSlide).toHaveBeenCalledWith('rd-4')
    await userEvent.click(c.getByRole('button', { name: 'Add slide' }))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Slide 7 title' })).toHaveFocus())
  },
}
export const DeckReadingSourceWhenWritten: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, a source only where written',
  render: args => <ReadingStory {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('textbox', { name: 'Slide 3 source' })).toBeNull()
    await expect([...canvasElement.querySelectorAll<HTMLInputElement>('input.dr-source')].map(f => f.value).filter(v => !v.trim())).toEqual([])
    const written = readingSlides().filter(s => s.layout !== 'title' && s.source.trim())
    await expect(canvasElement.querySelectorAll('.dr-source')).toHaveLength(written.length)
    const source = c.getByRole('textbox', { name: 'Slide 2 source' })
    await userEvent.clear(source)
    await expect(source).toHaveFocus()
    await userEvent.type(source, 'Source: kiosk accounts, 2026')
    await expect(source).toHaveValue('Source: kiosk accounts, 2026')
  },
}
export const DeckLayoutSourceCue: Story = {
  ...page('/document/market-entry-deck', { setup: () => { addDeck(); const deck = getDeck('market-entry-deck')!; setSlides(deck.id, deck.slides!.map((s, i) => i === 1 ? { ...s, source: '' } : s)) } }),
  name: 'Deck, layout, a slide without a source keeps its cue',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    const source = await c.findByRole('textbox', { name: 'Source' })
    await expect(source).toHaveValue('')
    await expect(source).toHaveAttribute('placeholder', 'Add a source footnote')
    await expect(source).toBeVisible()
  },
}
export const DeckReadingReadOnly: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, read-only',
  render: args => <ReadingStory {...args} editable={false} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('textbox')).toBeNull()
    await expect(c.getAllByRole('heading', { level: 2 }).map(h => h.textContent)).toEqual(readingSlides().map((s, i) => `Slide ${i + 1}: ${s.title}`))
    await expect(c.queryByRole('button', { name: 'Add slide' })).toBeNull()
    await expect(c.getByRole('note', { name: 'Slide 2 speaker notes' })).toHaveTextContent('Pause after the payback number.')
    await expect(c.queryByRole('note', { name: 'Slide 3 speaker notes' })).toBeNull()
    await expect(c.getByRole('columnheader', { name: 'Actual' })).toBeVisible()
  },
}
export const DeckReadingChanged: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, changed slides',
  render: args => <ReadingStory {...args} editable={false} changed={new Set(['rd-2', 'rd-4'])} />,
  play: async ({ canvasElement }) => {
    await expect([...canvasElement.querySelectorAll<HTMLElement>('[data-changed]')].map(el => el.dataset['slide'])).toEqual(['rd-2', 'rd-4'])
    await expect([...canvasElement.querySelectorAll<HTMLElement>('[aria-description]')].map(el => [el.dataset['slide'], el.getAttribute('aria-description')])).toEqual([['rd-2', 'Changed by Legan'], ['rd-4', 'Changed by Legan']])
    await expect(within(canvasElement).queryAllByText('Changed')).toEqual([])
  },
}
export const DeckReadingData: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, chart and table',
  render: args => <ReadingStory {...args} editable={false} only={['rd-4', 'rd-6']} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.getByRole('table', { name: 'Cups a day, three kiosks' })).toHaveTextContent('1,240')
    const head = c.getByRole('columnheader', { name: 'Metric' })
    await expect(getComputedStyle(head).borderStartStartRadius).not.toBe('0px')
    await expect(getComputedStyle(head).borderEndStartRadius).toBe('0px')
    const last = c.getByRole('cell', { name: 'Staff hours a week' })
    await expect(getComputedStyle(last).borderEndStartRadius).not.toBe('0px')
  },
}
export const DeckReadingNewChart: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, a new chart, still',
  render: args => {
    const added = slideFrom({ layout: 'chart', title: 'Daily cups grew every month of the pilot' }, 'rd-new')
    return <div style={column}><DeckReading slides={[added]} onChange={() => {}} onOpenSlide={args.onOpenSlide} /></div>
  },
  play: async ({ canvasElement, args }) => {
    const c = within(canvasElement)
    await expect(sampleTexts(canvasElement)).toEqual([])
    await expect(c.getByText('Chart with no data yet')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Add data/ }))
    await expect(args.onOpenSlide).toHaveBeenCalledWith('rd-new')
  },
}
export const DeckReadingNarrow: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, narrow',
  render: args => <ReadingStory {...args} width={360} />,
  play: async ({ canvasElement }) => {
    const root = canvasElement.querySelector('.dr')!
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
  },
}
export const DeckReadingEdit: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, reading, edit a title',
  render: () => <StoreDeckReading />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const title = c.getByRole('textbox', { name: 'Slide 2 title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'Buying a chain is three years faster{Enter}')
    await expect(title).toHaveValue('Buying a chain is three years faster')
    await expect(getDeck('market-entry-deck')!.slides![1]!.title).toBe('Buying a chain is three years faster')
    await expect(getDeck('market-entry-deck')!.slides!).toHaveLength(5)
  },
}
export const DeckReadingNotesWhenWritten: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, notes only where written',
  render: args => <ReadingStory {...args} />,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(c.queryByRole('note', { name: 'Slide 3 speaker notes' })).toBeNull()
    await expect([...canvasElement.querySelectorAll<HTMLTextAreaElement>('.dr-notes textarea')].map(t => t.value).filter(v => !v.trim())).toEqual([])
    await expect(canvasElement.querySelectorAll('.dr-notes')).toHaveLength(readingSlides().filter(s => s.notes.trim()).length)
    const notes = c.getByRole('textbox', { name: 'Slide 2 speaker notes' })
    await userEvent.clear(notes)
    await expect(notes).toHaveFocus()
    await userEvent.type(notes, 'Lead with the time saved')
    await expect(notes).toHaveValue('Lead with the time saved')
  },
}
const openPresent = async () => {
  for (let i = 0; i < 200; i++) {
    const button = [...document.querySelectorAll('button')].find(b => b.textContent.trim() === 'Present')
    if (button) { button.click(); return }
    await new Promise(ok => setTimeout(ok, 25))
  }
}
const OUR_WORDS = /\b(Title|Subtitle|Untitled|Deck title|Supporting point|Takeaway|Option [AB]|Point|Item|Value|Note|Section name|Heading)\b|State the (message|answer)|Say what the chart|Compare two options|What the table proves|What this section proves|One-line takeaway|supporting reason|Owner and date|Next checkpoint|Source:|Client name|Purpose of the meeting|Month and year|Write the message|Add a (point|source)/
const slideTexts = (s: Slide) => [s.title, s.body, s.source, s.chart?.label, s.chart?.unit, ...(s.columns ?? []).flatMap(col => [col.heading, col.text]), ...(s.table ? [...s.table.columns, ...s.table.rows.flat()] : [])].filter(Boolean)
const ourWords = (texts: string[]) => texts.filter(t => OUR_WORDS.test(t))
const thumbTexts = (root: ParentNode) => [...root.querySelectorAll('.dk-thumb-slide')].map((t, i) => `thumb ${i + 1}: ${t.textContent}`)
const presentTexts = async (count: number) => {
  const shown: string[] = []
  for (let i = 0; i < count; i += 1) {
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    shown.push(`slide ${i + 1}: ${stage.querySelector('.dk-present-slide')!.textContent}`)
    await userEvent.keyboard('{ArrowRight}')
  }
  await userEvent.keyboard('{Escape}')
  return shown
}
const newSlides = () => LAYOUTS.map(l => makeSlide({ layout: l.id }))
const newSlidesDeck = () => {
  addDeck()
  setSlides('market-entry-deck', newSlides())
}
export const DeckNewSlidesStartEmpty: Story = {
  ...page('/document/market-entry-deck', { setup: newSlidesDeck }), name: 'Deck, new slides save no text and draw none of ours',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(getDeck('market-entry-deck')!.slides!.flatMap(slideTexts)).toEqual([])
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    await expect(ourWords(thumbTexts(canvasElement))).toEqual([])
    await expect(c.getByRole('textbox', { name: 'Slide title' })).toHaveAttribute('placeholder', 'Deck title')
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    await expect(ourWords(await presentTexts(LAYOUTS.length))).toEqual([])
  },
}
export const DeckTemplateStartsEmpty: Story = {
  ...page('/documents', { fresh: true }), name: 'Deck, a new templated deck saves its structure and none of our coaching',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'New document' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: /^New deck/ }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Consulting storyline' }))
    await waitFor(() => expect(getState().documents.find(d => d.kind === 'deck' && d.template === 'storyline')).toBeTruthy())
    const deck = getState().documents.find(d => d.kind === 'deck' && d.template === 'storyline')
    await expect(deck!.slides!.flatMap(slideTexts)).toEqual(['The decision we need today'])
    await waitFor(() => expect(c.getAllByRole('option', { name: /^Slide \d,/ })).toHaveLength(deck!.slides!.length))
    await expect(ourWords(thumbTexts(canvasElement))).toEqual([])
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    await expect(ourWords(await presentTexts(deck!.slides!.length))).toEqual([])
  },
}
const storylineDeck = () => {
  addDeck()
  setSlides('market-entry-deck', getState().deckTemplates.find(t => t.id === 'storyline')!.slides.map(s => makeSlide(s)))
}
export const DeckTemplateStill: Story = { ...page('/document/market-entry-deck', { setup: storylineDeck }), name: 'Deck, a new storyline deck in Layout, still' }
export const DeckStripSkeleton: Story = {
  ...page('/document/market-entry-deck', { setup: storylineDeck }), name: 'Deck, the strip draws empty fields as skeleton bars and Present draws none',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    const first = canvasElement.querySelector('.dk-thumb-slide')!
    await expect(first.querySelectorAll('.dk-skel')).toHaveLength(2)
    await expect(first.querySelector('h2')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    await expect(stage.querySelectorAll('.dk-skel')).toHaveLength(0)
    await userEvent.keyboard('{Escape}')
  },
}
export const DeckEmptyTitleNoHeading: Story = {
  ...page('/document/market-entry-deck', { setup: storylineDeck }), name: 'Deck, a read-only slide with an empty title has no heading',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    await expect(stage.querySelector('.dk-present-slide h2')).toBeNull()
    await expect(within(stage).getByRole('img', { name: /^Slide 1/ })).toBeVisible()
    await userEvent.keyboard('{Escape}')
  },
}
const halfHeadedDeck = () => {
  addDeck()
  setSlides('market-entry-deck', [{ ...halfHeaded(), id: 'half-headed' }])
}
export const DeckEmptyColumnHeadingNoHeading: Story = {
  ...page('/document/market-entry-deck', { setup: halfHeadedDeck }), name: 'Deck, a read-only column with an empty heading has no heading',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    const thumb = canvasElement.querySelector('.dk-thumb-slide')!
    await expect([...thumb.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Risks'])
    await expect(thumb.querySelector('.dk-slide-column .dk-skel')).not.toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    const slide = stage.querySelector<HTMLElement>('.dk-present-slide')!
    await expect([...slide.querySelectorAll('h3')].map(h => h.textContent)).toEqual(['Risks'])
    await expect(within(slide).getAllByRole('heading', { level: 3 })).toHaveLength(1)
    await expect(slide.querySelectorAll('.dk-skel')).toHaveLength(0)
    const [first] = slide.querySelectorAll('.dk-slide-column')
    const head = first!.querySelector('.dk-slide-colhead')!, css = getComputedStyle(head)
    await expect(head.textContent).toBe('')
    const gapUnder = (col: Element) => col.querySelector('ul')!.getBoundingClientRect().top - col.querySelector('.dk-slide-colhead')!.getBoundingClientRect().bottom
    const [, second] = slide.querySelectorAll('.dk-slide-column')
    await expect(Math.abs(gapUnder(first!) - gapUnder(second!)), 'the points sit as close under an empty heading as under a heading').toBeLessThan(1)
    const [thumbFirst, thumbSecond] = thumb.querySelectorAll('.dk-slide-column')
    await expect(Math.abs(gapUnder(thumbFirst!) - gapUnder(thumbSecond!)), 'and in the strip').toBeLessThan(1)
    await expect(head.getBoundingClientRect().top - first!.getBoundingClientRect().top, 'the heading space starts at the top of the column').toBeLessThan(1)
    await userEvent.keyboard('{Escape}')
  },
}
const ruleShown = (el: Element) => { const css = getComputedStyle(el); return parseFloat(css.borderBottomWidth) > 0 && css.borderBottomStyle !== 'none' && !/rgba\(\d+, \d+, \d+, 0\)|transparent/.test(css.borderBottomColor) }
const firstPointTops = (root: ParentNode) => [...root.querySelectorAll('.dk-slide-column')].map(col => col.querySelector('li')!.getBoundingClientRect().top)
const halfHeaded = () => slideFrom({
  layout: 'twoColumn', title: 'What we keep and what we watch',
  columns: [{ heading: '', text: 'Two kiosks stay open\nThe app keeps its prices' }, { heading: 'Risks', text: 'Rent may rise in May\nOne supplier for cups' }],
}, 'half-headed-still')
export const DeckEmptyColumnHeadingStill: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, an empty column heading while editing, presenting and in the strip, still',
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 24, padding: 24, alignItems: 'start' }}>
      <SlideView slide={halfHeaded()} number={1} label="Editing" onChange={() => {}} />
      <SlideView slide={halfHeaded()} number={1} label="Presenting" />
      <div style={{ width: 160 }}><SlideView slide={halfHeaded()} number={1} label="Strip" skeleton /></div>
    </div>
  ),
}
export const DeckEmptyColumnHeadingNoRule: Story = {
  ...page('/document/market-entry-deck', { setup: halfHeadedDeck }), name: 'Deck, an empty column heading draws its rule only while editing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('option', { name: /^Slide 1,/ }))
    const field = c.getByRole('textbox', { name: 'Column 1 heading' })
    await expect(field).toHaveValue('')
    await expect(field).toHaveAttribute('placeholder', 'Heading')
    await expect(ruleShown(field), 'Layout shows where to type').toBe(true)
    const thumb = canvasElement.querySelector('.dk-thumb-slide')!
    const [thumbEmpty, thumbRisks] = thumb.querySelectorAll('.dk-slide-colhead')
    await expect(ruleShown(thumbEmpty!), 'the strip draws no rule over nothing').toBe(false)
    await expect(ruleShown(thumbRisks!)).toBe(true)
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    await waitFor(() => expect(stage.querySelector('.dk-present-slide')).not.toBeNull())
    const slide = stage.querySelector('.dk-present-slide')!
    const [empty, risks] = slide.querySelectorAll('.dk-slide-colhead')
    await expect(ruleShown(empty!), 'Present draws no rule over nothing').toBe(false)
    await expect(ruleShown(risks!)).toBe(true)
    const [a, b] = firstPointTops(slide)
    await expect(Math.abs(a! - b!), 'the points stay level with the next column').toBeLessThan(1)
    await userEvent.keyboard('{Escape}')
  },
}
const headedSlide = (id: string, first: string, second: string) => slideFrom({
  layout: 'twoColumn', title: 'What we keep and what we watch',
  columns: [{ heading: first, text: 'Two kiosks stay open\nThe app keeps its prices' }, { heading: second, text: 'Rent may rise in May\nOne supplier for cups' }],
}, id)
const HEADED: [string, string, string][] = [['One heading', '', 'Risks'], ['No headings', '', ''], ['Two headings', 'Keep', 'Risks']]
const columnRhythm = (slide: Element) => {
  const frame = slide.getBoundingClientRect()
  const at = (y: number) => ((y - frame.top) / frame.width) * 100
  return [...slide.querySelectorAll('.dk-slide-column')].map(col => {
    const head = col.querySelector('.dk-slide-colhead')!.getBoundingClientRect()
    return { top: at(head.top), rule: at(head.bottom), point: at(col.querySelector('li')!.getBoundingClientRect().top) }
  })
}
export const DeckColumnHeadingPresentMatchesLayout: Story = {
  parameters: { layout: 'fullscreen' }, name: 'Deck, a column heading sits the same in Present as in Layout, still',
  render: () => (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 24, padding: 24, alignItems: 'start' }}>
      {HEADED.flatMap(([name, first, second]) => [
        <SlideView key={name + ' Layout'} slide={headedSlide(name, first, second)} number={1} label={`${name}, Layout`} onChange={() => {}} />,
        <SlideView key={name + ' Present'} slide={headedSlide(name, first, second)} number={1} label={`${name}, Present`} />,
      ])}
    </div>
  ),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    for (const [name] of HEADED) {
      const layout = c.getByRole('group', { name: `${name}, Layout` })
      const present = columnRhythm(c.getByRole('img', { name: `${name}, Present` }))
      const tolerance = (1 / layout.getBoundingClientRect().width) * 100
      for (const [i, col] of columnRhythm(layout).entries()) {
        for (const part of ['top', 'rule', 'point'] as const) {
          await expect(Math.abs(present[i]![part] - col[part]), `${name}, column ${i + 1}: the ${part} sits where Layout puts it`).toBeLessThanOrEqual(tolerance)
        }
      }
    }
  },
}
export const DeckReadingNewSlidesReadOnly: ReadingStoryObj = {
  ...reading, name: 'Deck, reading, read-only new slides draw none of our words',
  render: () => <div style={column}><DeckReading slides={newSlides()} /></div>,
  play: async ({ canvasElement }) => {
    const shown = [...canvasElement.querySelectorAll('.dr-slide')].map(slide => [...slide.children].filter(el => !el.matches('.dr-meta, .sr-only')).map(el => el.textContent.replace(/^Slide \d+: /, '')).join(' '))
    await expect(shown).toHaveLength(LAYOUTS.length)
    await expect(ourWords(shown)).toEqual([])
  },
}
const DeckPresentEndShowBase = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck, presenting, the Esc hint reads on the dark bar',
  play: async () => {
    const end = await screen.findByRole('button', { name: /End show/ })
    const hint = end.querySelector('.kbd')
    await expect(hint).toHaveTextContent('Esc')
    await expect(getComputedStyle(hint!).color).toBe(getComputedStyle(end).color)
  },
} satisfies Story
export const DeckPresentEndShow: Story = { ...DeckPresentEndShowBase, render: (...args: []) => <>{DeckPresentEndShowBase.render(...args)}<Then run={openPresent} /></> }

const LONG_NOTES = ['Mở đầu bằng quyết định cần có hôm nay.', '', ...Array.from({ length: 12 }, (_, i) => `Ý ${i + 1}: nêu con số trước, rồi mới giải thích.`)].join('\n')
const NEXT_NOTES = LONG_NOTES.replace('Mở đầu bằng quyết định cần có hôm nay.', 'Nhắc lại câu trả lời trong một câu.')
const notedDeck = () => {
  addDeck()
  setSlides('market-entry-deck', getDeck('market-entry-deck')!.slides!.map((s, i) => ({ ...s, notes: i ? NEXT_NOTES : LONG_NOTES })))
}
const DeckPresentNotesBase = page('/document/market-entry-deck', { setup: notedDeck })
const openPresentNotes = async () => {
  await openPresent()
  within(await screen.findByRole('dialog', { name: 'Presenting' })).getByRole('button', { name: 'Notes' }).click()
}
const speakerNotes = () => screen.findByRole('complementary', { name: 'Speaker notes' })
export const DeckPresentNotesStill: Story = {
  ...DeckPresentNotesBase, name: 'Deck, presenting with long notes, still',
  render: (...args: []) => <>{DeckPresentNotesBase.render(...args)}<Then run={openPresentNotes} /></>,
}
export const DeckPresentNotesLines: Story = {
  ...DeckPresentNotesStill, name: 'Deck, presenting, notes keep their lines and each slide’s notes start at the first one',
  play: async () => {
    const notes = await speakerNotes()
    await expect(notes.querySelector('p')!.innerText).toBe(LONG_NOTES)
    notes.scrollTop = notes.scrollHeight
    await expect(notes.scrollTop, 'the notes are longer than their panel').toBeGreaterThan(0)
    notes.focus()
    await expect(notes).toHaveFocus()
    await userEvent.keyboard('{ArrowDown}')
    await expect((await speakerNotes()).querySelector('p')!.innerText, 'Down in long notes keeps the slide').toBe(LONG_NOTES)
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(async () => expect((await speakerNotes()).querySelector('p')!.innerText).toBe(NEXT_NOTES))
    await expect((await speakerNotes()).scrollTop, 'the next notes start at their first line').toBe(0)
    const stage = screen.getByRole('dialog', { name: 'Presenting' })
    ;(await speakerNotes()).focus()
    await userEvent.keyboard('n')
    await waitFor(() => expect(screen.queryByRole('complementary', { name: 'Speaker notes' })).toBeNull())
    await expect(stage, 'N in the notes hides them and gives the focus back to the show').toHaveFocus()
    await userEvent.keyboard('{ArrowRight}')
    await waitFor(() => expect(stage.querySelector('.dk-present-count')).toHaveTextContent('3 / 5'))
  },
}
const PRESENT_NOTES = 'pages--deck-present-notes-still'
const presentNotesAt = (width: number): Story => ({
  ...inFrame(PRESENT_NOTES, width, `Presenting with notes at ${width}px`),
  name: `Deck, presenting in a ${width}px window, the notes have room and the control bar covers none of them`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, PRESENT_NOTES, (found: Document) => found.querySelector('.dk-present-notes p'))
    const notes = doc.querySelector('.dk-present-notes')!.getBoundingClientRect()
    const text = doc.querySelector('.dk-present-notes p')!.getBoundingClientRect()
    const bar = doc.querySelector('.dk-present-bar')!.getBoundingClientRect()
    await expect(text.width, 'the notes have room for a line').toBeGreaterThanOrEqual(280)
    await expect(bar.top >= notes.bottom - 1 || bar.left >= text.right - 1, 'the bar is under the notes or beside them').toBe(true)
    await expect(bar.left, 'the bar starts inside the window').toBeGreaterThanOrEqual(0)
    await expect(bar.right, 'the bar ends inside the window').toBeLessThanOrEqual(win.innerWidth)
    await expect(bar.bottom, 'the bar is above the window’s edge').toBeLessThanOrEqual(win.innerHeight)
  },
})
export const DeckPresentNotesAt360: Story = presentNotesAt(360)
export const DeckPresentNotesAt640: Story = presentNotesAt(640)
export const DeckPresentNotesAt1280: Story = presentNotesAt(1280)
export const DeckPresentSpace: Story = {
  ...DeckPresentNotesBase, name: 'Deck, presenting, Space presses a focused button and otherwise goes to the next slide',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Present' }))
    const stage = await screen.findByRole('dialog', { name: 'Presenting' })
    const notes = within(stage).getByRole('button', { name: 'Notes' })
    const count = () => stage.querySelector('.dk-present-count')!.textContent.split(' / ')[0]
    notes.focus()
    await userEvent.keyboard(' ')
    await waitFor(() => expect(notes).toHaveAttribute('aria-pressed', 'true'))
    await expect(count(), 'the slide stays').toBe('1')
    await userEvent.click(notes)
    await waitFor(() => expect(notes).toHaveAttribute('aria-pressed', 'false'))
    await userEvent.keyboard(' ')
    await waitFor(() => expect(count(), 'after a click on Notes, Space goes on').toBe('2'))
    await expect(notes).toHaveAttribute('aria-pressed', 'false')
  },
}
export const DeckDeleteKeepsFocus: Story = {
  ...DeckPresentNotesBase, name: 'Deck, after a slide is deleted in the list the focus is on its neighbour',
  play: async ({ canvasElement }) => {
    const options = () => [...canvasElement.querySelectorAll<HTMLElement>('.dk-strip [role=option]')]
    await waitFor(() => expect(options().length).toBeGreaterThan(4))
    const total = options().length
    const left = (count: number, at: number) => waitFor(() => {
      expect(options()).toHaveLength(count)
      expect(options()[at]).toHaveFocus()
      expect(options()[at]).toHaveAttribute('aria-selected', 'true')
    })
    await userEvent.click(options()[1]!)
    await userEvent.keyboard('{Delete}')
    await left(total - 1, 1)
    await userEvent.keyboard('{End}')
    await left(total - 1, total - 2)
    await userEvent.keyboard('{Delete}')
    await left(total - 2, total - 3)
    await userEvent.pointer({ target: options()[0]!, keys: '[MouseRight]' })
    await userEvent.click(await screen.findByRole('menuitem', { name: /^Delete slide/ }))
    await left(total - 3, 0)
  },
}
const chartedDeck = () => {
  addDeck()
  setSlides('market-entry-deck', [makeSlide({ layout: 'chart', title: 'The first month costs the most', chart: { label: 'Costs', unit: '', series: [{ label: 'March', value: 9500 }, { label: 'April', value: 6200 }] } })])
}
export const DeckChartValueNotANumber: Story = {
  ...page('/document/market-entry-deck', { setup: chartedDeck }), name: 'Deck, a chart value that is not a number is told in words',
  play: async ({ canvasElement }) => {
    const data = within(await within(canvasElement).findByRole('region', { name: 'Chart data' }))
    const value = (n: number) => data.getByRole('textbox', { name: `Point ${n} value` })
    const series = () => getDeck('market-entry-deck')!.slides![0]!.chart!.series.map(p => [p.label, p.value])
    await userEvent.clear(value(1))
    await userEvent.type(value(1), '$4,500')
    await expect(value(1)).toHaveAttribute('aria-invalid', 'true')
    await expect(await data.findByRole('alert')).toHaveTextContent('Every value needs to be a number.')
    await userEvent.tab()
    await expect(value(1), 'the text stays to be corrected').toHaveValue('$4,500')
    await expect(data.getByRole('alert')).toBeVisible()
    await userEvent.click(value(1))
    await userEvent.keyboard('{Alt>}{ArrowDown}{/Alt}')
    await waitFor(() => expect(value(2), 'the text moves with its point').toHaveValue('$4,500'))
    await expect(value(1)).toHaveValue('6200')
    await expect(series()).toEqual([['April', 6200], ['March', 9500]])
    await userEvent.clear(value(2))
    await userEvent.type(value(2), '4500')
    await expect(data.queryByRole('alert')).toBeNull()
    await expect(series()).toEqual([['April', 6200], ['March', 4500]])
    await userEvent.clear(value(2))
    await userEvent.type(value(2), '$4,500')
    await waitFor(() => expect(data.getByRole('alert')).toBeVisible())
  },
}
const oneSlideDeck = (slide: Partial<Slide>) => () => {
  addDeck()
  setSlides('market-entry-deck', [makeSlide(slide)])
}
const onlySlide = () => getDeck('market-entry-deck')!.slides![0]!
export const DeckPasteList: Story = {
  ...page('/document/market-entry-deck', { setup: oneSlideDeck({ layout: 'action', title: 'What we need', body: 'Before\n' }) }), name: 'Deck, a list pasted into a slide becomes one point per line, and one Undo takes it back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('textbox', { name: 'Point 2' }))
    await userEvent.paste('• Rent\r\n• Beans\r\n• Two people\r\n')
    await waitFor(() => expect(onlySlide().body).toBe('Before\nRent\nBeans\nTwo people'))
    await waitFor(() => expect(c.getByRole('textbox', { name: 'Point 4' })).toHaveFocus())
    await waitFor(() => expect(screen.getByText('Pasted 3 points')).toBeVisible())
    await userEvent.type(c.getByRole('textbox', { name: 'Point 1' }), ' June')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(onlySlide().body).toBe('Before June\n'))
    await userEvent.click(c.getByRole('textbox', { name: 'Point 2' }))
    await userEvent.paste('Rent')
    await waitFor(() => expect(onlySlide().body, 'one line pastes as text').toBe('Before June\nRent'))
    await userEvent.clear(c.getByRole('textbox', { name: 'Point 2' }))
    await userEvent.paste('Rent\nBeans\nTwo people')
    await waitFor(() => expect(onlySlide().body).toBe('Before June\nRent\nBeans\nTwo people'))
    await waitFor(() => expect(screen.getByText('Pasted 3 points')).toBeVisible())
  },
}
export const DeckPasteCells: Story = {
  ...page('/document/market-entry-deck', { setup: oneSlideDeck({ layout: 'table', title: 'Costs', table: { columns: ['Item', 'Plan'], rows: [['Cups', '10'], ['', '']] } }) }), name: 'Deck, cells pasted from a sheet fill the table, and one Undo takes them back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('textbox', { name: 'Row 2, Item' }))
    await userEvent.paste('Rent\t3000\tMarch\r\nBeans\t800\tApril\r\n')
    await waitFor(() => expect(onlySlide().table).toEqual({ columns: ['Item', 'Plan', ''], rows: [['Cups', '10', ''], ['Rent', '3000', 'March'], ['Beans', '800', 'April']] }))
    await waitFor(() => expect(screen.getByText('Pasted 6 cells')).toBeVisible())
    await userEvent.type(c.getByRole('textbox', { name: 'Row 1, Plan' }), '5')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(onlySlide().table, 'what was typed since stays').toEqual({ columns: ['Item', 'Plan'], rows: [['Cups', '105'], ['', '']] }))
    await userEvent.click(c.getByRole('textbox', { name: 'Row 2, Item' }))
    await userEvent.paste('Rent\t3000\nBeans\t800')
    await waitFor(() => expect(onlySlide().table!.rows).toEqual([['Cups', '105'], ['Rent', '3000'], ['Beans', '800']]))
    await waitFor(() => expect(screen.getByText('Pasted 4 cells')).toBeVisible())
  },
}
const manyPoints = (count: number) => oneSlideDeck({ layout: 'action', title: 'What to check before we open', body: Array.from({ length: count }, (_, i) => `Check ${i + 1}`).join('\n') })
const pointsOutside = (slide: Element) => {
  const foot = slide.querySelector('.dk-slide-foot')!.getBoundingClientRect().top
  return [...slide.querySelectorAll<HTMLElement>('.dk-slide-bullets li')].filter(li => getComputedStyle(li).visibility !== 'hidden' && li.getBoundingClientRect().bottom > foot + 1).length
}
const smaller = (list: HTMLElement) => {
  const scale = list.style.getPropertyValue('--dk-points-scale')
  expect(scale, 'the points have a size of their own').not.toBe('')
  expect(Number(scale), 'the points are smaller').toBeLessThan(1)
}
const pointsScale = (slide: Element) => slide.querySelector<HTMLElement>('.dk-slide-bullets')!.style.getPropertyValue('--dk-points-scale')
const squaresFollow = async (slide: Element) => {
  const point = slide.querySelector('.dk-slide-bullets li')!
  const [text, square] = [getComputedStyle(point), getComputedStyle(point, '::before')]
  const [font, line, top, width, height] = [text.fontSize, text.lineHeight, square.top, square.width, square.height].map(parseFloat) as [number, number, number, number, number]
  await expect([width / font, height / font], 'the square is as large beside small text as beside large text').toEqual([expect.closeTo(3 / 7, 2), expect.closeTo(3 / 7, 2)])
  await expect(Math.abs(top + height / 2 - line / 2) / font, 'the square stands in the middle of the line').toBeLessThan(.06)
}
export const DeckManyPointsPresented: Story = {
  ...page('/document/market-entry-deck', { setup: manyPoints(12) }), name: 'Deck, twelve short points fit on the slide while editing, in the strip and in Present',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Point 12' })
    const edited = canvasElement.querySelector('.dk-canvas .dk-slide')!, small = canvasElement.querySelector('.dk-thumb .dk-slide')!
    await waitFor(() => smaller(edited.querySelector<HTMLElement>('.dk-slide-bullets')!))
    await expect([pointsOutside(edited), pointsOutside(small)]).toEqual([0, 0])
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const shown = (await screen.findByRole('dialog', { name: 'Presenting' })).querySelector('.dk-present-slide .dk-slide')!
    await expect(shown.querySelectorAll('.dk-slide-bullets li')).toHaveLength(12)
    await expect(pointsOutside(shown), 'points below the slide').toBe(0)
    await expect(pointsScale(shown)).toBe(pointsScale(small))
    await expect(Math.abs(Number(pointsScale(shown)) - Number(pointsScale(edited))), 'fields round their height, so one step apart at most').toBeLessThan(.04)
    await expect(shown.querySelector('.dk-slide-points-more')).toBeEmptyDOMElement()
  },
}
const unevenColumns = oneSlideDeck({ layout: 'twoColumn', title: 'Rent or buy', columns: [{ heading: 'Rent', text: Array.from({ length: 20 }, (_, i) => `Reason ${i + 1}`).join('\n') }, { heading: 'Buy', text: 'Near\nOurs\nQuiet' }] })
export const DeckPointsInOneColumn: Story = {
  ...page('/document/market-entry-deck', { setup: unevenColumns }), name: 'Deck, Two columns with a full and a short column: only the full one gets smaller',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('textbox', { name: 'Column 1 point 20' })
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const shown = (await screen.findByRole('dialog', { name: 'Presenting' })).querySelector('.dk-present-slide .dk-slide')!
    for (const slide of [canvasElement.querySelector('.dk-canvas .dk-slide')!, shown]) {
      const [full, short] = [...slide.querySelectorAll<HTMLElement>('.dk-slide-bullets')] as [HTMLElement, HTMLElement]
      await waitFor(() => smaller(full))
      const [size, usual] = [full, short].map(list => parseFloat(getComputedStyle(list).fontSize)) as [number, number]
      await expect(size, 'the full column is drawn in smaller text than the short one').toBeLessThan(usual)
      await expect(short.style.getPropertyValue('--dk-points-scale'), 'the short column keeps its size').toBe('')
      const foot = slide.querySelector('.dk-slide-foot')!.getBoundingClientRect().top
      for (const box of slide.querySelectorAll('.dk-slide-points')) await expect(box.getBoundingClientRect().bottom, 'a column ends above the slide number').toBeLessThanOrEqual(foot + 1)
    }
    await expect(pointsOutside(shown)).toBe(0)
    const off = [...shown.querySelectorAll<HTMLElement>('.dk-slide-bullets li')].filter(li => getComputedStyle(li).visibility === 'hidden').length
    const [said, none] = [...shown.querySelectorAll('.dk-slide-points-more')].map(more => more.textContent)
    await expect([said, none]).toEqual([off ? `+${off} point${off === 1 ? '' : 's'}` : '', ''])
  },
}
export const DeckPointsPastSlide: Story = {
  ...page('/document/market-entry-deck', { setup: manyPoints(30) }), name: 'Deck, points that can’t fit at a readable size are counted, and stay in reach while editing',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const last = await c.findByRole('textbox', { name: 'Point 30' })
    const edited = canvasElement.querySelector('.dk-canvas .dk-slide')!
    const said = (slide: Element) => slide.querySelector('.dk-slide-points-more')!.textContent
    await waitFor(() => expect(said(edited)).toMatch(/^\+\d+ points$/))
    await userEvent.click(last)
    await userEvent.type(last, ' twice')
    await waitFor(() => expect(last.getBoundingClientRect().bottom).toBeLessThanOrEqual(edited.querySelector('.dk-slide-points-more')!.getBoundingClientRect().top + 1))
    await userEvent.click(c.getByRole('button', { name: 'Present' }))
    const shown = (await screen.findByRole('dialog', { name: 'Presenting' })).querySelector('.dk-present-slide .dk-slide')!
    const hidden = [...shown.querySelectorAll<HTMLElement>('.dk-slide-bullets li')].filter(li => getComputedStyle(li).visibility === 'hidden').length
    await expect(hidden).toBeGreaterThan(0)
    await expect(said(shown)).toBe(`+${hidden} points`)
    await expect(said(edited), 'the count is the same while editing').toBe(said(shown))
    await expect(pointsOutside(shown)).toBe(0)
    for (const slide of [edited, shown]) await squaresFollow(slide)
  },
}
export const DeckDeleteUndoKeepsLaterText: Story = {
  ...page('/document/market-entry-deck', { setup: addDeck }), name: 'Deck, Undo after deleting a slide keeps what was typed on another slide since',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const titles = () => getDeck('market-entry-deck')!.slides!.map(s => s.title)
    const before = titles()
    await userEvent.click(await c.findByRole('option', { name: /^Slide 2,/ }))
    await userEvent.click(c.getByRole('button', { name: 'Delete slide' }))
    await waitFor(() => expect(titles()).toHaveLength(before.length - 1))
    await userEvent.click(c.getAllByRole('option').at(-1)!)
    await userEvent.type(await c.findByRole('textbox', { name: 'Slide title' }), ' by Friday')
    await expect(titles().at(-1)).toBe(before.at(-1) + ' by Friday')
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(titles()).toHaveLength(before.length))
    await expect(titles(), 'the slide is back, and the words typed since are still there').toEqual([...before.slice(0, -1), before.at(-1) + ' by Friday'])
  },
}
export const DeckLayoutOfChartUndone: Story = {
  ...page('/document/market-entry-deck', { setup: chartedDeck }), name: 'Deck, a chart moved to another layout comes back with Undo, and a title typed since stays',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const slide = () => getDeck('market-entry-deck')!.slides![0]!
    const before = structuredClone(slide())
    await userEvent.click(await c.findByRole('button', { name: 'Layout: Chart' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Two columns' }))
    await waitFor(() => expect(slide().layout).toBe('twoColumn'))
    await waitFor(() => expect(screen.getByText('Layout changed to Two columns')).toBeVisible())
    await userEvent.type(c.getByRole('textbox', { name: 'Slide title' }), ' by far')
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(slide()).toEqual({ ...before, title: before.title + ' by far' }))
    await userEvent.click(c.getByRole('button', { name: 'Layout: Chart' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Two columns' }))
    await waitFor(() => expect(slide().layout).toBe('twoColumn'))
    await waitFor(() => expect(screen.getByText('Layout changed to Two columns')).toBeVisible())
  },
}
export const DeckPastePastTable: Story = {
  ...page('/document/market-entry-deck', { setup: oneSlideDeck({ layout: 'table', title: 'Costs', table: { columns: Array.from({ length: 49 }, (_, i) => `C${i + 1}`), rows: [Array.from({ length: 49 }, () => '1')] } }) }), name: 'Deck, cells past the largest table are told, and the panel says how much a table holds',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const holds = 'A table holds up to 5,000 rows and 50 columns.'
    await userEvent.click(await c.findByRole('textbox', { name: 'Row 1, C49' }))
    await expect(c.queryByText(holds)).toBeNull()
    await userEvent.paste('a\tb\tc')
    await waitFor(() => expect(screen.getByText('1 cell didn’t fit')).toBeVisible())
    await expect(c.getByText(holds)).toBeVisible()
    await expect(c.getByText('50 columns, 1 row')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Add column' })).toBeDisabled()
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(onlySlide().table!.columns).toHaveLength(49))
    await expect(c.queryByText(holds)).toBeNull()
    await userEvent.click(c.getByRole('textbox', { name: 'Row 1, C49' }))
    await userEvent.paste('a\tb\tc')
    await waitFor(() => expect(screen.getByText('1 cell didn’t fit')).toBeVisible())
    await expect(c.getByText(holds)).toBeVisible()
  },
}

const LINE_HINT = 'Type / for commands'
const HINT_ABOVE = 'The alert email goes out to every client on Jan 15.'
const HINT_BELOW = 'Pricing comes second, after the product news.'
const hintOn = (el: Element, win = window) => win.getComputedStyle(el, '::before').content === `"${LINE_HINT}"`
const hinted = (root: ParentNode, win = window) => [...root.querySelectorAll('.ws-editor [data-block]')].filter(el => hintOn(el, win))
function addHintDocument() {
  const me = getState().session.me
  const body: Block[] = [
    { id: 'hint-1', type: 'p', text: HINT_ABOVE },
    { id: 'hint-2', type: 'p', text: HINT_BELOW },
    { id: 'hint-3', type: 'code', text: '' },
    { id: 'hint-4', type: 'table', text: '', rows: [['Check', 'Owner'], ['', '']] },
  ]
  update(s => ({ documents: [{
    id: 'line-hint', title: 'Launch plan', owner: me, pinned: false, body, team: 'mkt', visibility: 'Advisory',
    revision: 1, revisions: [{ n: 1, who: me, date: 'Jan 15, 2027', body }], updated: 'Jan 15', group: 'week', touched: Date.now(),
  }, ...s.documents] }))
}
const caretAtEnd = (el: HTMLElement) => {
  el.focus()
  const range = document.createRange()
  range.selectNodeContents(el)
  range.collapse(false)
  getSelection()!.removeAllRanges()
  getSelection()!.addRange(range)
}
const copied = async () => {
  let fired: DataTransfer | null = null
  const grab = (e: ClipboardEvent) => { fired = e.clipboardData }
  document.addEventListener('copy', grab)
  const data = await userEvent.copy()
  document.removeEventListener('copy', grab)
  expect(fired, 'a copy event carried the clipboard data').toBe(data)
  return data!.getData('text/plain')
}

export const DocumentEmptyLineHint: Story = {
  ...page('/document/line-hint', { setup: addHintDocument }), name: 'Document, the empty line with the caret says Type / for commands',
  play: async ({ canvasElement }) => {
    window.__emptyLineHint = 'running'
    const block = (text: string) => [...canvasElement.querySelectorAll<HTMLElement>('.ws-editor [data-block]')].find(el => el.textContent === text)
    const above = await waitFor(() => { const el = block(HINT_ABOVE); expect(el).toBeTruthy(); return el! })
    await expect(hinted(canvasElement), 'no hint before the caret is in an empty line').toEqual([])
    caretAtEnd(above)
    await userEvent.keyboard('{Enter}')
    const line = await waitFor(() => {
      const el = document.activeElement as HTMLElement
      expect(el.matches('.ws-b.p') && el !== above && el.textContent === '').toBe(true)
      return el
    })
    const id = line.dataset['block']
    const lineNow = () => canvasElement.querySelector<HTMLElement>(`[data-block="${id}"]`)!
    await expect(hinted(canvasElement), 'the hint shows on the empty line only').toEqual([lineNow()])
    await expect(hintOn(block(HINT_BELOW)!), 'not on the paragraph below').toBe(false)
    await expect(getComputedStyle(lineNow(), '::before').transitionDuration, 'the hint has no fade').toBe('0s')
    await expect(lineNow(), 'the hint is not in the line’s name').toHaveAccessibleName('Text')
    await expect(lineNow().textContent, 'the hint is not in the line’s text').toBe('')
    await expect(canvasElement.querySelector('.ws-editor')!.textContent).not.toContain(LINE_HINT)

    const range = document.createRange()
    range.setStartBefore(block(HINT_ABOVE)!)
    range.setEndAfter(block(HINT_BELOW)!)
    getSelection()!.removeAllRanges()
    getSelection()!.addRange(range)
    await expect(range.toString(), 'the selection spans the three lines').toContain(HINT_BELOW)
    const text = await copied()
    await expect(text, 'the copy holds both paragraphs').toContain(HINT_ABOVE)
    await expect(text).toContain(HINT_BELOW)
    await expect(text, 'the copy leaves the hint out').not.toContain(LINE_HINT)

    caretAtEnd(lineNow())
    await waitFor(() => expect(hintOn(lineNow())).toBe(true))
    await userEvent.keyboard('x')
    await waitFor(() => expect(lineNow().textContent).toBe('x'))
    await expect(hintOn(lineNow()), 'one letter and the hint is gone').toBe(false)
    await userEvent.keyboard('{Backspace}')
    await waitFor(() => expect(lineNow().textContent).toBe(''))
    await expect(hintOn(lineNow()), 'back to empty and the hint returns').toBe(true)
    await userEvent.keyboard('{ArrowUp}')
    await waitFor(() => expect(document.activeElement).toBe(block(HINT_ABOVE)))
    await expect(hinted(canvasElement), 'the caret on the line above leaves no hint').toEqual([])

    const code = canvasElement.querySelector<HTMLElement>('.ws-editor .wx-code')!
    code.focus()
    await expect(code.textContent).toBe('')
    await expect(hintOn(code), 'no hint in an empty code block').toBe(false)
    const cell = within(canvasElement).getByRole('textbox', { name: 'Row 2, column 1' })
    cell.focus()
    await expect(cell).toHaveTextContent('')
    await expect(cell.dataset['ph'] ?? '', 'no hint in an empty table cell').not.toContain(LINE_HINT)
    await expect(hinted(canvasElement)).toEqual([])

    caretAtEnd(lineNow())
    await waitFor(() => expect(hinted(canvasElement)).toEqual([lineNow()]))
    window.__emptyLineHint = 'done'
  },
}

const emptyLineAt = (width: number): Story => ({
  ...inFrame('pages--document-empty-line-hint', width, `Empty line hint at ${width}px`),
  name: `Document at ${width}px, the empty line between two paragraphs says Type / for commands`,
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages--document-empty-line-hint', (found: Document) => !!found.querySelector('.ws-editor [data-block]'), 20000)
    await waitFor(() => expect(win.__emptyLineHint, 'every check inside the frame passed').toBe('done'), { timeout: 20000 })
    const line = doc.activeElement!
    const blocks = [...doc.querySelectorAll('.ws-editor [data-block]')]
    const at = blocks.indexOf(line)
    expect(blocks[at - 1]!.textContent).toBe(HINT_ABOVE)
    expect(blocks[at + 1]!.textContent).toBe(HINT_BELOW)
    expect(hinted(doc, win), 'the hint shows on the empty line only').toEqual([line])
    const lineBox = line.getBoundingClientRect()
    expect(lineBox.height, 'the hint keeps the line one line tall').toBeLessThan(parseFloat(win.getComputedStyle(line).lineHeight) * 1.5)
  },
})
export const DocumentEmptyLineHintAt390: Story = emptyLineAt(390)
export const DocumentEmptyLineHintAt1440: Story = emptyLineAt(1440)

export const DocumentEmptyLineHintReadOnly: Story = {
  name: 'Document, read-only, an empty line has no Type / for commands hint',
  render: () => <div style={{ maxWidth: 640, padding: 24 }}><Editor readOnly initial={[
    { id: 'ro-1', type: 'p', text: HINT_ABOVE }, { id: 'ro-2', type: 'p', text: '' }, { id: 'ro-3', type: 'p', text: HINT_BELOW },
  ]} /></div>,
  play: async ({ canvasElement }) => {
    const blocks = [...canvasElement.querySelectorAll<HTMLElement>('.ws-editor [data-block]')]
    await expect(blocks).toHaveLength(3)
    for (const el of blocks) await expect(el).not.toHaveAttribute('data-hint')
    blocks[1]!.focus()
    await expect(hinted(canvasElement), 'read-only shows no hint').toEqual([])
  },
}

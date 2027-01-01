import { useState } from 'react'
import type { Slide } from '../../../../../shared/index.ts'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { Button } from '../../../design-system/index.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { DeckReading } from './DeckReading.tsx'
import { getDeck, setSlides } from './deckModel.ts'
import { slideFrom } from './deckSlides.ts'
import { SlideView } from './SlideView.tsx'
import { addDeck } from './storySetups.ts'

const meta = {
  title: 'Pages/Deck reading',
  id: 'pages-deck-reading',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const DECK = 'market-entry-deck'
const column = { maxWidth: 800, margin: '0 auto', padding: 18 }
const plain = (text: string) => text.replaceAll('\u00a0', ' ')

type ChartCase = { id: string; label: string; unit: string; values: number[]; caption: string; shown: string[]; copied: string[] }
const CHARTS: ChartCase[] = [
  { id: 'words', label: 'Doanh thu', unit: 'million VND', values: [128.05, 1234567.05], caption: 'Doanh thu (million VND)', shown: ['128,05', '1.234.567,05'], copied: ['128,05 million VND', '1.234.567,05 million VND'] },
  { id: 'named', label: 'Lợi nhuận (tỷ đồng)', unit: 'tỷ đồng', values: [12.5, -3], caption: 'Lợi nhuận (tỷ đồng)', shown: ['12,5', '−3'], copied: ['12,5 tỷ đồng', '−3 tỷ đồng'] },
  { id: 'growth', label: 'Tăng trưởng', unit: '%', values: [8.4, -12.5], caption: 'Tăng trưởng', shown: ['8,4%', '−12,5%'], copied: ['8,4%', '−12,5%'] },
  { id: 'unnamed', label: '', unit: 'ly mỗi ngày', values: [820, 1240], caption: 'ly mỗi ngày', shown: ['820', '1.240'], copied: ['820 ly mỗi ngày', '1.240 ly mỗi ngày'] },
]
const chartSlides = () => CHARTS.map(({ id, label, unit, values }) => slideFrom({
  layout: 'chart', title: 'Kết quả hai tháng đầu năm', chart: { label, unit, series: values.map((value, i) => ({ label: `Tháng ${i + 1}`, value })) },
}, 'unit-' + id))

export const ChartUnitOnce: Story = {
  name: 'Deck reading, a chart names its unit once in its label and every value still carries it for a copy',
  render: () => <div style={column}><DeckReading slides={chartSlides()} /></div>,
  play: async ({ canvasElement }) => {
    const tables = [...canvasElement.querySelectorAll('table')]
    await expect(tables).toHaveLength(CHARTS.length)
    for (const [i, { caption, shown, copied }] of CHARTS.entries()) {
      const table = tables[i]!
      await expect(table.caption!.textContent, 'the chart label').toBe(caption)
      const cells = [...table.querySelectorAll('td.num')]
      await expect(cells.map(cell => cell.firstChild!.textContent), 'the numbers on the page').toEqual(shown)
      await expect(cells.map(cell => plain(cell.textContent)), 'the values a screen reader reads').toEqual(copied)
      for (const [n, cell] of cells.entries()) {
        getSelection()!.selectAllChildren(cell)
        await expect(plain(getSelection()!.toString()).trim().replace(/\s+/g, ' '), 'the value a copy holds').toBe(copied[n])
      }
      getSelection()!.removeAllRanges()
    }
  },
}

const untitledSlides = () => [
  slideFrom({ layout: 'title', title: 'Kế hoạch 2027', body: 'Cuộc họp tháng 1' }, 'name-cover'),
  slideFrom({ layout: 'action', title: '', body: 'Mở thêm 40 quầy trong năm' }, 'name-empty'),
  slideFrom({ layout: 'action', title: 'Quầy hoàn vốn sau 14 tháng', body: 'Tiền thuê bằng một phần ba quán' }, 'name-full'),
]

function UntitledDeck({ editable = false, reviewing = false }: { editable?: boolean; reviewing?: boolean }) {
  const [slides, setLocal] = useState<Slide[]>(untitledSlides)
  return (
    <div style={column}>
      <Button size="sm" onClick={() => setLocal(all => all.map((slide, i) => i ? slide : { ...slide, title: '' }))}>Empty the cover title</Button>
      <DeckReading slides={slides} title="Kế hoạch 2027" onChange={editable ? setLocal : undefined} reviewing={reviewing} />
    </div>
  )
}

const namesUntitled: Story['play'] = async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(c.getByRole('heading', { level: 2, name: 'Slide 1: Kế hoạch 2027' })).toBeInTheDocument()
  await expect(c.getByRole('heading', { level: 2, name: 'Slide 2: Untitled' })).toBeInTheDocument()
  await expect(c.getAllByRole('heading', { level: 2 })).toHaveLength(3)
  await userEvent.click(c.getByRole('button', { name: 'Empty the cover title' }))
  await waitFor(() => expect(c.getByRole('heading', { level: 2, name: 'Slide 1: Untitled' })).toBeInTheDocument())
  const drawn = [...canvasElement.querySelectorAll('.dr-slide > :not(.sr-only)')].map(el => el.textContent)
  await expect(drawn.filter(text => text.includes('Untitled')), 'the page draws no word of ours').toEqual([])
}

export const UntitledForReader: Story = {
  name: 'Deck reading, a reader hears Untitled for a slide without a title',
  render: () => <UntitledDeck />,
  play: namesUntitled,
}

export const UntitledForEditor: Story = {
  name: 'Deck reading, an editor hears Untitled until the slide has a title',
  render: () => <UntitledDeck editable />,
  play: async context => {
    await namesUntitled(context)
    const c = within(context.canvasElement)
    await userEvent.type(c.getByRole('textbox', { name: 'Slide 2 title' }), 'Mở rộng')
    await expect(c.queryByRole('heading', { name: 'Slide 2: Untitled' })).toBeNull()
  },
}

export const UntitledInReview: Story = {
  name: 'Deck reading, Review keeps a heading for a slide without a title',
  render: () => <UntitledDeck editable reviewing />,
  play: namesUntitled,
}

const WIDE = { columns: Array.from({ length: 14 }, (_, i) => `Tháng ${i + 1}`), rows: [Array.from({ length: 14 }, (_, i) => String(1000 + i * 37))] }

export const TableFocusRingRound: Story = {
  name: 'Deck reading, the focus ring of a wide table follows its round corners',
  render: () => <div style={column}><DeckReading slides={[slideFrom({ layout: 'table', title: 'Doanh thu theo tháng', table: WIDE }, 'ring-wide')]} /></div>,
  play: async ({ canvasElement }) => {
    const box = await within(canvasElement).findByRole('region', { name: 'Slide 1 table' })
    await userEvent.tab()
    await expect(document.activeElement, 'Tab lands on the table').toBe(box)
    await expect(getComputedStyle(box).outlineStyle, 'the ring shows').toBe('solid')
    await expect(getComputedStyle(box).borderRadius, 'the ring has the corners of the table').toBe(getComputedStyle(box.querySelector('table')!).borderRadius)
    await expect(getComputedStyle(box).borderRadius).not.toBe('0px')
  },
}

const FULL_TYPE = 1280 * .016
const beats = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => ['Quận ' + (from + i), String(90 + (from + i) * 10), String(100 + (from + i) * 10)])
const beatSlide = (id: string, title: string, from: number, to: number) => slideFrom({ layout: 'table', title, table: { columns: ['Item', 'Plan', 'Actual'], rows: beats(from, to) } }, id)
const beatDeck = (...slides: Slide[]) => () => {
  addDeck()
  const deck = getDeck(DECK)!
  setSlides(deck.id, [deck.slides![0]!, ...slides])
}
const chained = (name: string) => beatDeck(beatSlide(name + '-first', 'The pilot beat plan', 1, 10), beatSlide(name + '-next', 'The pilot beat plan (continued)', 11, 16))

const typeIn = (root: Element) => parseFloat(getComputedStyle(root.querySelector('.dk-slide-table')!).fontSize)
const card = (root: Element) => root.querySelector('.dk-canvas')!
const thumbs = (root: Element) => [...root.querySelectorAll('.dk-thumb-slide')].filter(slide => slide.querySelector('.dk-slide-table'))
const near = (a: number, b: number, what: string) => expect(Math.abs(a - b), `${what}: ${a} and ${b}`).toBeLessThanOrEqual(.1)
const pick = async (root: HTMLElement, n: number) => {
  await userEvent.click(await within(root).findByRole('option', { name: new RegExp(`^Slide ${n},`) }))
  await waitFor(() => expect(within(root).getByText(new RegExp(`^Slide ${n} of \\d+$`))).toBeTruthy())
}
const fieldsWhole = (root: Element) => {
  for (const field of card(root).querySelectorAll('.dk-slide-table textarea')) {
    expect(field.scrollHeight, 'a field shows its whole text').toBeLessThanOrEqual(field.clientHeight + 1)
    expect(field.clientHeight, 'a field is no taller than its line').toBeLessThanOrEqual(parseFloat(getComputedStyle(field).lineHeight) * 1.5)
  }
}
const oneSize = async (root: HTMLElement) => {
  await waitFor(() => {
    const [first, next] = thumbs(root).map(typeIn)
    expect(first!, 'the first table shrinks to fit').toBeLessThan(FULL_TYPE - .5)
    near(next!, first!, 'the strip')
    near(typeIn(card(root)), first!, 'the card')
    fieldsWhole(root)
  })
}
const parted = async (root: HTMLElement) => {
  await waitFor(() => {
    const [first, next] = thumbs(root).map(typeIn)
    expect(first!, 'the first table is still small').toBeLessThan(FULL_TYPE - .5)
    near(next!, FULL_TYPE, 'the slide on its own has full size')
  })
}

export const ContinuedTableOneSize: Story = {
  ...page('/document/' + DECK, { setup: chained('one-size') }),
  name: 'Deck, a continued table has the type size of the table it continues',
  play: async ({ canvasElement }) => {
    await pick(canvasElement, 2)
    await oneSize(canvasElement)
    await pick(canvasElement, 3)
    await oneSize(canvasElement)
    const before = typeIn(card(canvasElement))
    await pick(canvasElement, 2)
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Add row' }))
    await waitFor(() => expect(typeIn(card(canvasElement)), 'one more row makes the first table smaller').toBeLessThan(before - .1))
    await pick(canvasElement, 3)
    await oneSize(canvasElement)
    await waitFor(() => expect(typeIn(card(canvasElement)), 'the slide after it follows').toBeLessThan(before - .1))
  },
}

export const ContinuedTableRenamed: Story = {
  ...page('/document/' + DECK, { setup: chained('renamed') }),
  name: 'Deck, a continued table with a title of its own goes back to full size',
  play: async ({ canvasElement }) => {
    await pick(canvasElement, 3)
    await oneSize(canvasElement)
    const title = within(canvasElement).getByRole('textbox', { name: 'Slide title' })
    await userEvent.clear(title)
    await userEvent.type(title, 'New districts')
    await parted(canvasElement)
    await waitFor(() => { near(typeIn(card(canvasElement)), FULL_TYPE, 'the card'); fieldsWhole(canvasElement) })
    await userEvent.clear(title)
    await userEvent.type(title, 'The pilot beat plan (continued)')
    await oneSize(canvasElement)
  },
}

export const ContinuedTableMovedAndUndone: Story = {
  ...page('/document/' + DECK, { setup: beatDeck(beatSlide('moved-first', 'The pilot beat plan', 1, 16)) }),
  name: 'Deck, rows moved to a new slide keep the type size, also after Undo',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await pick(canvasElement, 2)
    await waitFor(() => expect(canvasElement.querySelector('.dk-off')).not.toBeNull())
    const before = typeIn(card(canvasElement))
    await userEvent.click(await c.findByRole('button', { name: /^Move \d+ rows to a new slide$/ }))
    await waitFor(() => expect(thumbs(canvasElement)).toHaveLength(2))
    await oneSize(canvasElement)
    await userEvent.click(await screen.findByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(thumbs(canvasElement)).toHaveLength(1))
    await waitFor(() => near(typeIn(card(canvasElement)), before, 'Undo brings the size back'))
  },
}

export const ContinuedTableReordered: Story = {
  ...page('/document/' + DECK, { setup: chained('reordered') }),
  name: 'Deck, a slide moved between two tables parts them, and moving it back joins them',
  play: async ({ canvasElement }) => {
    await pick(canvasElement, 2)
    await oneSize(canvasElement)
    const [cover, first, next] = getDeck(DECK)!.slides!
    setSlides(DECK, [first!, cover!, next!])
    await parted(canvasElement)
    setSlides(DECK, [cover!, first!, next!])
    await oneSize(canvasElement)
  },
}

export const ContinuedTablePresented: Story = {
  ...page('/document/' + DECK + '?view=reading', { setup: chained('presented') }),
  name: 'Deck, presenting a continued table first shows it at the size of the table before it',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Present' }))
    const show = await screen.findByRole('dialog', { name: 'Presenting' })
    const stage = () => show.querySelector('.dk-present-slide')!
    await userEvent.keyboard('{End}')
    await within(show).findByText('3 / 3')
    const next = typeIn(stage())
    await expect(next, 'the first frame is already small').toBeLessThan(FULL_TYPE - .5)
    await userEvent.keyboard('{ArrowLeft}')
    await within(show).findByText('2 / 3')
    await waitFor(() => near(typeIn(stage()), next, 'both tables in Present'))
    await userEvent.keyboard('{Escape}')
  },
}

const SHELVES = [['COFFEE', 420], ['TEA', 260], ['CAKE', 310], ['2027E', 480]] as const
const shelfSlide = slideFrom({ layout: 'chart', title: 'COFFEE sells most on every shelf', chart: { label: 'Cups and plates sold', unit: '', series: SHELVES.map(([label, value]) => ({ label, value })) } }, 'name-ends-in-e')

export const NameThatEndsInE: Story = {
  name: 'Deck, a name that ends in E has a full bar, and only a year with an E is drawn as an estimate',
  render: () => <div style={column}><SlideView slide={shelfSlide} number={1} label="Shelves" /><DeckReading slides={[shelfSlide]} /></div>,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const slide = c.getByRole('img', { name: 'Shelves' }), table = c.getByRole('table', { name: 'Cups and plates sold' })
    const names = SHELVES.map(([name]) => name)
    await expect([...slide.querySelectorAll('.dk-chart-axis span')].map(el => el.textContent), 'the names on the slide').toEqual(names)
    await expect(within(table).getAllByRole('rowheader').map(el => el.textContent), 'the names in the text').toEqual(names)
    for (const [where, bars] of [['slide', slide.querySelectorAll('.dk-chart-bar')], ['text', table.querySelectorAll('.dr-chart-bar > span')]] as const) {
      const [coffee, tea, cake, year] = [...bars].map(bar => getComputedStyle(bar).backgroundColor)
      await expect([coffee, cake], `${where}: COFFEE and CAKE have the full bar of TEA`).toEqual([tea, tea])
      await expect(year, `${where}: 2027E is drawn as an estimate`).not.toBe(tea)
    }
  },
}

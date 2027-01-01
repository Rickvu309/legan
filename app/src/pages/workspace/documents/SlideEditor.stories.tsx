import { desktopPointer } from '../../../design-system/testing/pointer.tsx'
import { useEffect, useRef, type ReactNode } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, PaintedChart, PaintedSlide, SlideEdit } from '../../../../../shared/index.ts'
import { frameReady, page, pageParameters } from '../../StoryPage.tsx'
import { navigate } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { addPaintedDeck, editableDeck, paintedSample, serve } from '../../../lib/remote/testing/paintedDeck.ts'

export default {
  title: 'Pages/Slide editing',
  id: 'pages-slide-editing',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type Sent = { requestId: string; edit: SlideEdit }

type Answer = ReturnType<Parameters<typeof serve>[0][string]>

let desk = editableDeck()
let sent: Sent[] = []
let served: ReturnType<typeof serve> | null = null
let refuse: (() => Answer | null) | null = null

type Setup = { setup?: (id: string) => void; more?: (slide: PaintedSlide, index: number) => Partial<PaintedSlide>; query?: string }

const leaveUnasked = (event: Event) => { if (event.isTrusted) event.stopImmediatePropagation() }

const editPage = (id: string, { setup, more, query = '' }: Setup = {}) => page('/document/' + id + query, {
  setup: () => { addPaintedDeck(id); setup?.(id) },
  beforeEach: () => {
    desk = editableDeck(more)
    sent = []
    refuse = null
    served = serve({
      [`/documents/${id}/slides`]: () => ({ body: desk.deck() }),
      [`/documents/${id}/slides/edit`]: body => {
        const asked = body as Sent
        sent.push(asked)
        return refuse?.() ?? { body: desk.save(asked.edit) }
      },
      [`/documents/${id}/export`]: () => ({ file: 'Board update.pptx' }),
    })
    addEventListener('beforeunload', leaveUnasked, { capture: true })
    return () => {
      served?.restore()
      removeEventListener('beforeunload', leaveUnasked, { capture: true })
    }
  },
})

const [, second, third] = paintedSample.slides as [PaintedSlide, PaintedSlide, PaintedSlide]
const LABEL = 'Revenue, $0.6M under the $14.0M budget'

async function openSlide(root: HTMLElement, slide: PaintedSlide) {
  const canvas = within(root)
  await userEvent.click(await canvas.findByRole('option', { name: new RegExp(`: ${slide.title.slice(0, 20)}`) }))
  await canvas.findByRole('group', { name: 'Edit this slide' })
  return canvas
}

const pageOf = (root: HTMLElement) => root.querySelector('.dk-canvas .ps')!.shadowRoot!
const paintedLine = (root: HTMLElement, words: string) => [...pageOf(root).querySelectorAll<HTMLElement>('[data-line]')].find(line => line.textContent.includes(words))!
const edges = (el: Element) => { const { left, top, width } = el.getBoundingClientRect(); return [left, top, width].map(Math.round) }
const slideText = (root: HTMLElement) => pageOf(root).querySelector('.page')!.textContent

function Pressed({ names, children }: { names: readonly RegExp[]; children: ReactNode }) {
  const root = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let next = 0
    const press = () => {
      const name = names[next]
      const target = name && [...root.current!.querySelectorAll<HTMLElement>('[role=option], button')].find(el => name.test(el.getAttribute('aria-label') ?? el.textContent))
      if (!target) return
      next++
      target.click()
    }
    const watch = new MutationObserver(press)
    watch.observe(root.current!, { childList: true, subtree: true })
    press()
    return () => watch.disconnect()
  }, [names])
  return <div ref={root} style={{ display: 'contents' }}>{children}</div>
}

const pressing = (...names: RegExp[]): Decorator => Story => <Pressed names={names}><Story /></Pressed>

export const EditText: Story = {
  ...editPage('edit-text'),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, second)
    const text = await canvas.findByRole('button', { name: `Edit text: ${LABEL}` })
    await expect(getComputedStyle(text).cursor).toBe('text')
    const line = paintedLine(canvasElement, 'Revenue, $0.6M')
    const run = getComputedStyle(line.querySelector('span')!)
    const words = document.createRange()
    words.selectNodeContents(line.querySelector('span')!)
    const spot = words.getBoundingClientRect()
    const was = edges(line)
    await fireEvent.click(text, { detail: 1, clientX: spot.left + 1, clientY: spot.top + spot.height / 2 })
    const field = await canvas.findByRole<HTMLTextAreaElement>('textbox', { name: 'Slide text' })
    await expect(field).toHaveFocus()
    await expect(field.selectionStart, 'the caret is where the click was').toBe(0)
    await expect(edges(field), 'the box sits on the text').toEqual(was)
    const look = getComputedStyle(field)
    for (const name of ['fontFamily', 'fontSize', 'fontWeight', 'color', 'letterSpacing'] as const) await expect(look[name], name).toBe(run[name])
    await expect(getComputedStyle(line).visibility).toBe('hidden')
    await userEvent.tripleClick(field)
    await userEvent.clear(field)
    await userEvent.type(field, 'Revenue, under budget{Enter}by $0.6M')
    await expect(sent).toHaveLength(0)
    let hold = () => {}
    refuse = () => ({ body: desk.save(sent[0]!.edit), wait: new Promise<void>(done => { hold = done }) })
    await userEvent.click(canvas.getByRole('note', { name: 'Slide 2 speaker notes' }))
    await waitFor(() => expect(sent).toHaveLength(1))
    await expect(field, 'the new text stays while it saves').toHaveValue('Revenue, under budget\nby $0.6M')
    await expect(field).toBeVisible()
    await expect(await canvas.findByText('Saving', undefined, { timeout: 2000 })).toBeVisible()
    hold()
    refuse = null
    await waitFor(() => expect(canvas.queryByRole('textbox', { name: 'Slide text' })).toBeNull())
    await expect(slideText(canvasElement)).toContain('by $0.6M')
    await expect(sent[0]!.edit).toMatchObject({ kind: 'text', was: LABEL, text: 'Revenue, under budget\nby $0.6M' })
    await waitFor(() => expect(screen.getByText('Text saved')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await canvas.findByRole('button', { name: `Edit text: ${LABEL}` })
    await expect(sent[1]!.edit).toMatchObject({ was: 'Revenue, under budget\nby $0.6M', text: LABEL })
  },
}

function hoverAsAttribute() {
  const copies = [...document.styleSheets].flatMap(sheet => [...sheet.cssRules]).filter(rule => rule.cssText.includes(':hover'))
  const style = document.createElement('style')
  style.textContent = copies.map(rule => rule.cssText.replaceAll(':hover', '[data-hovered]')).join('\n')
  document.head.append(style)
  return () => style.remove()
}

export const Pointing: Story = {
  decorators: [desktopPointer],
  ...editPage('edit-pointing'),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, second)
    const title = await canvas.findByRole('button', { name: /^Edit title: / })
    const restore = hoverAsAttribute()
    title.dataset['hovered'] = ''
    title.style.transition = 'none'
    await expect(getComputedStyle(title).outlineStyle, 'the text under the pointer is framed').toBe('solid')
    await expect(getComputedStyle(title).backgroundColor, 'and stays readable').toBe('rgba(0, 0, 0, 0)')
    restore()
    delete title.dataset['hovered']
    title.style.transition = ''
  },
}

export const Keyboard: Story = {
  ...editPage('edit-keyboard'),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, second)
    const title = await canvas.findByRole('button', { name: `Edit title: ${second.title.slice(0, 79)}…` })
    for (let step = 0; step < 12 && document.activeElement !== title; step++) await userEvent.tab()
    await expect(title, 'Tab from the slide list reaches the texts').toHaveFocus()
    await userEvent.keyboard('{Enter}')
    const field = await canvas.findByRole<HTMLTextAreaElement>('textbox', { name: 'Slide title' })
    await expect(field, 'Enter opens the text and adds no line to it').toHaveValue(second.title)
    await userEvent.keyboard('!{Escape}')
    await waitFor(() => expect(canvas.getByRole('button', { name: /^Edit title: / })).toHaveFocus())
    await expect(sent).toHaveLength(0)
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('!{Enter}')
    await waitFor(() => expect(canvas.getByRole('button', { name: /^Edit title: / })).toHaveFocus())
    await expect(sent[0]!.edit).toMatchObject({ text: second.title + '!' })
    await userEvent.tab()
    await expect(canvas.getByRole('button', { name: 'Edit text: $13.4M' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard('{Backspace}B{Tab}')
    await expect(canvas.getByRole('button', { name: `Edit text: ${LABEL}` }), 'Tab saves and goes to the next text').toHaveFocus()
    await waitFor(() => expect(sent[1]?.edit).toMatchObject({ text: '$13.4B' }))
    await canvas.findByRole('button', { name: 'Edit text: $13.4B' })
    await expect(canvas.getByRole('button', { name: `Edit text: ${LABEL}` })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' now{Control>}{Enter}{/Control}')
    await waitFor(() => expect(canvas.getByRole('button', { name: `Edit text: ${LABEL} now` })).toHaveFocus())
  },
}

export const Vietnamese: Story = {
  ...editPage('edit-vietnamese'),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, second)
    await userEvent.click(await canvas.findByRole('button', { name: /^Edit title: / }))
    const field = await canvas.findByRole<HTMLTextAreaElement>('textbox', { name: 'Slide title' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Doanh thu ')
    const compose = async (steps: string[], end: string) => {
      const before = field.value
      fireEvent.compositionStart(field)
      for (const step of steps) {
        fireEvent.keyDown(field, { key: 'Process', keyCode: 229, isComposing: true })
        fireEvent.compositionUpdate(field, { data: step })
        fireEvent.input(field, { target: { value: before + step }, isComposing: true, inputType: 'insertCompositionText', data: step })
      }
      for (const key of ['Enter', 'Escape']) {
        fireEvent.keyDown(field, { key, keyCode: 229, isComposing: true })
        fireEvent.keyDown(field, { key, keyCode: 229 })
        fireEvent.keyDown(field, { key, isComposing: true })
      }
      desk.change({ kind: 'text', node: second.html.match(/data-node="([^"]+:15)"/)![1]!, was: '', text: 'Someone else wrote here' })
      patch('documents', 'edit-vietnamese', { design: { format: 'airdesign-1', fold: { n: before.length } } })
      await waitFor(() => expect(slideText(canvasElement)).toContain('Someone else wrote here'))
      await expect(canvas.getByRole('textbox', { name: 'Slide title' }), 'the same field stays while letters are composed').toBe(field)
      await expect(field).toHaveFocus()
      await expect(field).toHaveValue(before + steps.at(-1))
      await expect(sent, 'nothing is saved while composing').toHaveLength(0)
      fireEvent.input(field, { target: { value: before + end } })
      fireEvent.compositionEnd(field, { data: end })
    }
    await compose(['t', 'ta', 'tan', 'tang', 'tăng'], 'tăng')
    fireEvent.input(field, { target: { value: field.value + ' ' } })
    await compose(['m', 'ma', 'man', 'manh', 'mạnh'], 'mạnh')
    await expect(sent).toHaveLength(0)
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(sent).toHaveLength(1))
    await expect((sent[0]!.edit as { text: string }).text).toBe('Doanh thu tăng mạnh')
    await canvas.findByRole('button', { name: 'Edit title: Doanh thu tăng mạnh' })
  },
}

async function openAndType(root: HTMLElement, text: string) {
  const canvas = await openSlide(root, second)
  await userEvent.click(await canvas.findByRole('button', { name: `Edit text: ${LABEL}` }))
  const field = await canvas.findByRole<HTMLTextAreaElement>('textbox', { name: 'Slide text' })
  await userEvent.clear(field)
  await userEvent.type(field, text)
  return { canvas, field }
}

export const ChangedMeanwhile: Story = {
  ...editPage('edit-changed'),
  play: async ({ canvasElement, parameters }) => {
    const { canvas, field } = await openAndType(canvasElement, 'Mine')
    const node = second.html.match(/data-node="([^"]+:15)"/)![1]!
    desk.change({ kind: 'text', node, was: LABEL, text: 'Theirs' })
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('This text changed while you were editing.')
    await expect(field).toHaveValue('Mine')
    if (parameters['held']) return
    await userEvent.click(canvas.getByRole('note', { name: 'Slide 2 speaker notes' }))
    await expect(sent, 'clicking away never saves over theirs').toHaveLength(1)
    await userEvent.click(canvas.getByRole('button', { name: 'Use theirs' }))
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Edit text: Theirs' })).toHaveFocus())
    await expect(slideText(canvasElement)).toContain('Theirs')
    await userEvent.keyboard('{Enter}')
    await userEvent.keyboard(' and mine')
    desk.change({ kind: 'text', node, was: '', text: 'Theirs again' })
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await userEvent.click(await canvas.findByRole('button', { name: 'Save mine' }))
    await canvas.findByRole('button', { name: 'Edit text: Theirs and mine' })
    await expect(sent.at(-1)!.edit).toMatchObject({ was: 'Theirs again', text: 'Theirs and mine' })
  },
}

export const ChangedHeld: Story = { ...ChangedMeanwhile, parameters: { held: true } }

export const Refused: Story = {
  ...editPage('edit-refused'),
  play: async ({ canvasElement }) => {
    const { canvas, field } = await openAndType(canvasElement, 'A text that is refused')
    refuse = () => ({ status: 422, body: { error: { code: 'text_too_long', message: 'Keep this text under 2,000 letters.' } } })
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await expect(await canvas.findByRole('alert')).toHaveTextContent('Keep this text under 2,000 letters.')
    await expect(field).toHaveValue('A text that is refused')
    refuse = () => ({ status: 503, body: { error: { code: 'unavailable' } } })
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(canvas.getByRole('alert')).toHaveTextContent('Couldn’t save this text. Try again in a moment.'))
    await expect(sent[1]!.requestId, 'a retry is the same request').toBe(sent[0]!.requestId)
    refuse = null
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await canvas.findByRole('button', { name: 'Edit text: A text that is refused' })
  },
}

const closingAsks = () => !window.dispatchEvent(new Event('beforeunload', { cancelable: true }))

export const ClosingTheTab: Story = {
  ...editPage('edit-closing'),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, second)
    await expect(closingAsks(), 'nothing is open').toBe(false)
    await userEvent.click(await canvas.findByRole('button', { name: `Edit text: ${LABEL}` }))
    await expect(closingAsks(), 'an opened text is not an edit').toBe(false)
    refuse = () => ({ status: 503, body: { error: { code: 'unavailable' } } })
    await userEvent.type(await canvas.findByRole('textbox', { name: 'Slide text' }), ' again')
    await expect(closingAsks(), 'typed and not sent').toBe(true)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await canvas.findByRole('alert')
    await expect(closingAsks(), 'the save failed').toBe(true)
    refuse = null
    await userEvent.click(canvas.getByRole('button', { name: 'Try again' }))
    await canvas.findByRole('button', { name: `Edit text: ${LABEL} again` })
    await expect(closingAsks(), 'everything is saved').toBe(false)
  },
}

export const TooLong: Story = {
  ...editPage('edit-long'),
  play: async ({ canvasElement }) => {
    const long = 'Revenue was under the budget for the fifth quarter in a row, and the gap is now more than half a million dollars, mostly from two late orders'
    const { canvas } = await openAndType(canvasElement, long)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    const text = await canvas.findByRole('button', { name: /^Edit text: Revenue was under the budget/ })
    await expect(text).toHaveAccessibleDescription('Too long for its box')
    await expect(canvas.getByText('Too long for its box')).toBeVisible()
    await waitFor(() => expect(screen.getByText('Text saved. It’s too long for its box.')).toBeVisible())
    await expect(slideText(canvasElement)!.replace(/\s/g, ''), 'nothing is cut').toContain(long.replace(/\s/g, ''))
  },
}

export const TooLongWhileEditing: Story = {
  ...editPage('edit-long-open'),
  play: async ({ canvasElement }) => {
    const long = 'Revenue was under the budget for the fifth quarter in a row, and the gap is now more than half a million dollars, mostly from two late orders'
    const { canvas } = await openAndType(canvasElement, long)
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await userEvent.click(await canvas.findByRole('button', { name: /^Edit text: Revenue was under the budget/ }))
    await expect(await canvas.findByRole('textbox', { name: 'Slide text' })).toHaveAccessibleDescription('Too long for its box')
  },
}

const chart: PaintedChart = {
  node: third.html.match(/data-node="([^"]+:21)"/)![1]!, kind: 'column', categories: ['Q3 2025', 'Q4 2025', 'Q1 2026', 'Q2 2026', 'Q3 2026'],
  series: [{ name: 'Gross margin', values: [18.4, 18.9, 17.9, 19.6, 20.8] }, { name: 'Tonnes', values: [1250, 1300, null, 2000, 2050] }],
}

export const ChartNumbers: Story = {
  ...editPage('edit-chart', { more: (_, i) => (i === 2 ? { charts: [chart], texts: [{ node: third.html.match(/data-node="([^"]+:12)"/)![1]!, text: 'Biên lợi nhuận gộp đạt 20,8%', title: true }] } : {}) }),
  play: async ({ canvasElement, parameters }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    const panel = within(await canvas.findByRole('region', { name: 'Chart data' }))
    const first = panel.getByRole('textbox', { name: 'Q3 2025, Gross margin' })
    await expect(first).toHaveFocus()
    await expect(first).toHaveValue('18,4')
    if (parameters['held']) return
    const put = async (name: string, text: string) => {
      const field = panel.getByRole('textbox', { name })
      await userEvent.clear(field)
      if (text) await userEvent.type(field, text)
    }
    await put('Q3 2025, Gross margin', '135,2')
    await put('Q4 2025, Gross margin', '135.2')
    await put('Q3 2025, Tonnes', '2.100')
    await put('Q4 2025, Tonnes', '')
    await put('Q1 2026, Gross margin', 'about 18')
    await expect(panel.getByRole('textbox', { name: 'Q1 2026, Gross margin' })).toHaveAttribute('aria-invalid', 'true')
    await userEvent.click(panel.getByRole('button', { name: 'Save' }))
    await expect(panel.getByRole('alert')).toHaveTextContent('Every value needs to be a number, or empty.')
    await expect(sent).toHaveLength(0)
    await put('Q1 2026, Gross margin', '-17,9')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await waitFor(() => expect(canvas.getByRole('button', { name: 'Edit chart data' })).toHaveFocus())
    await expect(sent[0]!.edit).toEqual({
      kind: 'chart', node: chart.node, categories: chart.categories, was: chart.series,
      series: [{ name: 'Gross margin', values: [135.2, 135.2, -17.9, 19.6, 20.8] }, { name: 'Tonnes', values: [2100, null, null, 2000, 2050] }],
    })
    await waitFor(() => expect(screen.getByText('Chart saved')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(sent[1]?.edit).toMatchObject({ kind: 'chart', series: chart.series }))
  },
}

export const TitleOpen: Story = { ...editPage('edit-title-open'), decorators: [pressing(new RegExp(second.title.slice(0, 20)), /^Edit title: /)], play: async ({ canvas }) => { await expect(await canvas.findByRole('textbox', { name: 'Slide title' })).toHaveValue(second.title) } }

export const ChartDataOpen: Story = { ...editPage('edit-chart-open', { more: (_, i) => (i === 2 ? { charts: [{ ...chart, series: chart.series.slice(0, 1) }] } : {}) }), decorators: [pressing(new RegExp(third.title.slice(0, 20)), /^Edit chart data$/)], play: async ({ canvas }) => { await expect(await canvas.findByRole('textbox', { name: 'Q3 2025, Gross margin' })).toHaveValue('18.4') } }

export const ChartNumbersHeld: Story = { ...ChartNumbers, parameters: { held: true } }

const months = Array.from({ length: 24 }, (_, i) => `Tháng ${i % 12 + 1} năm ${2025 + Math.floor(i / 12)}`)
const longChart: PaintedChart = {
  ...chart, categories: months, series: chart.series.map(({ name }, s) => ({ name, values: months.map((_, i) => (s + 1) * (i + 10)) })),
}

const shownIn = async (panel: Element, el: Element, what: string) => {
  const box = panel.getBoundingClientRect(), at = el.getBoundingClientRect()
  await expect(at.top, `${what} starts inside the panel`).toBeGreaterThanOrEqual(box.top - 1)
  await expect(at.bottom, `${what} ends inside the panel`).toBeLessThanOrEqual(box.bottom + 1)
}

export const ManyChartNumbers: Story = {
  ...editPage('edit-chart-many', { more: (_, i) => (i === 2 ? { charts: [longChart] } : {}) }),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    const region = await canvas.findByRole('region', { name: 'Chart data' })
    const panel = within(region)
    const always = async () => {
      for (const name of ['Cancel', 'Save']) await shownIn(region, panel.getByRole('button', { name }), name)
      for (const name of ['Gross margin', 'Tonnes']) await shownIn(region, panel.getByRole('columnheader', { name }), name)
    }
    const last = panel.getByRole('textbox', { name: `${months.at(-1)}, Tonnes` })
    last.focus()
    await shownIn(region, last, 'the last number')
    await always()
    await userEvent.clear(last)
    await userEvent.type(last, 'about 18')
    await userEvent.keyboard('{Control>}{Enter}{/Control}')
    await shownIn(region, await panel.findByRole('alert'), 'the reason it is not saved')
    const first = panel.getByRole('textbox', { name: `${months[0]}, Tonnes` })
    first.focus()
    await always()
    await expect(first.getBoundingClientRect().top, 'the names do not cover the first number').toBeGreaterThanOrEqual(panel.getByRole('columnheader', { name: 'Tonnes' }).getBoundingClientRect().bottom - 1)
  },
}

const lastTonnes = `${months.at(-1)}, Tonnes`

const namesAboveLast = async (root: HTMLElement, view: Window) => {
  const region = await within(root).findByRole('region', { name: 'Chart data' })
  const panel = within(region)
  const last = panel.getByRole('textbox', { name: lastTonnes })
  const names = ['Gross margin', 'Tonnes'].map(name => panel.getByRole('columnheader', { name }))
  await shownIn(region, last, 'the last number')
  for (const name of names) {
    await shownIn(region, name, name.textContent)
    await expect(name.getBoundingClientRect().bottom, 'the name is above the last number').toBeLessThanOrEqual(last.getBoundingClientRect().top + 1)
  }
  await expect(last.getBoundingClientRect().bottom, 'the last number is inside the window').toBeLessThanOrEqual(view.innerHeight)
}

export const ChartNumbersScrolled: Story = {
  ...editPage('edit-chart-scrolled', { more: (_, i) => (i === 2 ? { charts: [longChart] } : {}) }),
  name: 'Chart data scrolled to its last number',
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    within(await canvas.findByRole('region', { name: 'Chart data' })).getByRole('textbox', { name: lastTonnes }).focus()
    await namesAboveLast(canvasElement, window)
  },
}

const SCROLLED = 'pages-slide-editing--chart-numbers-scrolled'
const LOW_WINDOW = 'Chart data in a window 640 px high'

export const ChartNumbersInLowWindow: Story = {
  render: () => <div role="group" aria-label={LOW_WINDOW} style={{ width: 960 }}><iframe title={LOW_WINDOW} src={`iframe.html?id=${SCROLLED}&viewMode=story`} style={{ display: 'block', width: 960, height: 640, border: 0 }} /></div>,
  name: LOW_WINDOW + ', scrolled to its last number',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, SCROLLED, found => found.activeElement?.getAttribute('aria-label') === lastTonnes)
    await namesAboveLast(doc.body, win)
  },
}

const longNames = ['north', 'south', 'east', 'west', 'online', 'export'].map(place => `Revenue without sales inside the group, ${place}`)

export const ChartWithLongNames: Story = {
  ...editPage('edit-chart-long-names', { more: (_, i) => (i === 2 ? { charts: [{ ...longChart, series: longNames.map(name => ({ name, values: months.map((_, at) => at + 10) })) }] } : {}) }),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    const panel = within(await canvas.findByRole('region', { name: 'Chart data' }))
    const room = parseFloat(getComputedStyle(canvasElement.querySelector('.se-table')!).scrollPaddingTop)
    for (const name of longNames) await expect(panel.getByRole('columnheader', { name }).getBoundingClientRect().height, `${name} fits the room kept above a number`).toBeLessThanOrEqual(room)
  },
}

export const ChartWithoutNames: Story = {
  ...editPage('edit-chart-nameless', { more: (_, i) => (i === 2 ? { charts: [{ ...chart, categories: ['Q3 2025', '', 'Q1 2026', ' ', 'Q3 2026'], series: [{ name: '', values: [18.4, 18.9, 17.9, 19.6, 20.8] }] }] } : {}) }),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    const fields = within(await canvas.findByRole('region', { name: 'Chart data' })).getAllByRole('textbox')
    const names = ['Q3 2025', 'Point 2', 'Q1 2026', 'Point 4', 'Q3 2026']
    await expect(fields).toHaveLength(names.length)
    for (const [i, field] of fields.entries()) await expect(field).toHaveAccessibleName(names[i]!)
  },
}

export const ChartLeftUnsaved: Story = {
  ...editPage('edit-chart-left', { more: (_, i) => (i === 2 ? { charts: [chart] } : {}) }),
  play: async ({ canvasElement }) => {
    const canvas = await openSlide(canvasElement, third)
    await userEvent.click(await canvas.findByRole('button', { name: 'Edit chart data' }))
    const region = await canvas.findByRole('region', { name: 'Chart data' })
    const field = within(region).getByRole('textbox', { name: 'Q3 2025, Gross margin' })
    await userEvent.clear(field)
    await userEvent.type(field, 'about 18')
    await userEvent.click(canvas.getByRole('option', { name: /^Slide 1: / }))
    const show = await screen.findByRole('button', { name: 'Show' })
    await expect(region, 'the numbers of slide 3 are not beside slide 1').not.toBeVisible()
    await userEvent.click(show)
    await waitFor(() => expect(region).toBeVisible())
    await expect(field).toHaveValue('about 18')
    await expect(sent).toHaveLength(0)
  },
}

export const LeavingSaves: Story = {
  ...editPage('edit-leaving'),
  play: async ({ canvasElement }) => {
    const { canvas } = await openAndType(canvasElement, 'Kept on the way out')
    const field = canvas.getByRole('textbox', { name: 'Slide text' })
    refuse = () => ({ status: 503, body: {} })
    await userEvent.click(canvas.getByRole('option', { name: /^Slide 1: / }))
    await userEvent.click(await screen.findByRole('button', { name: 'Show' }))
    await expect(await canvas.findByRole('textbox', { name: 'Slide text' }), 'a failed save brings back the text').toHaveValue('Kept on the way out')
    await expect(field).not.toBeInTheDocument()
    refuse = null
    navigate('/documents')
    await waitFor(() => expect(sent.at(-1)!.edit).toMatchObject({ text: 'Kept on the way out' }))
    await waitFor(() => expect(desk.deck().slides[1]!.texts!.some(t => t.text === 'Kept on the way out')).toBe(true))
  },
}

export const ViewOnly: Story = {
  ...editPage('edit-view-only', { setup: id => patch('documents', id, { visibility: 'Workspace', access: [] }) }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('group', { name: /^Slide 1: / })
    await new Promise(done => setTimeout(done, 300))
    await expect(canvas.queryByRole('button', { name: /^Edit t/ })).toBeNull()
  },
}

const working = (id: string): AgentSession => ({
  id: 'ses-' + id, title: 'Add a slide on hiring', issue: null, document: id, documents: [id], project: null, creator: getState().session.me,
  createdAt: new Date().toISOString(), seenAt: new Date().toISOString(), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: id + '-run', state: 'running', startedAt: new Date().toISOString(), agent: 'claude', model: 'sonnet' }], activities: [],
})

export const LeganWorking: Story = {
  ...editPage('edit-working'),
  play: async ({ canvasElement }) => {
    const { canvas } = await openAndType(canvasElement, 'Typed before Legan started')
    update(s => ({ agentSessions: [working('edit-working'), ...s.agentSessions] }))
    await waitFor(() => expect(canvas.queryByRole('group', { name: 'Edit this slide' }), 'no editing while Legan works').toBeNull())
    await waitFor(() => expect(sent[0]?.edit).toMatchObject({ text: 'Typed before Legan started' }))
    await waitFor(() => expect(slideText(canvasElement)).toContain('Typed before Legan started'))
  },
}

export const DownloadWaits: Story = {
  ...editPage('edit-download'),
  play: async ({ canvasElement }) => {
    const { canvas } = await openAndType(canvasElement, 'Fixed just in time')
    let hold = () => {}
    refuse = () => ({ body: desk.save(sent[0]!.edit), wait: new Promise<void>(done => { hold = done }) })
    const click = HTMLAnchorElement.prototype.click
    HTMLAnchorElement.prototype.click = () => {}
    try {
      await userEvent.click(canvas.getByRole('button', { name: 'Download' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
      await waitFor(() => expect(screen.getByText('Making the file…')).toBeVisible())
      await userEvent.click(canvas.getByRole('button', { name: 'Download' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
      await expect(screen.getAllByText('Making the file…')).toHaveLength(1)
      await expect(served!.asked.some(path => path.endsWith('/export')), 'the file waits for the text').toBe(false)
      hold()
      await waitFor(() => expect(screen.queryByText('Making the file…')).toBeNull())
      await expect(served!.asked.filter(path => path.endsWith('/export'))).toHaveLength(1)
    } finally {
      HTMLAnchorElement.prototype.click = click
    }
  },
}

export const DownloadInTheMaking: Story = {
  ...editPage('edit-in-the-making'),
  play: async ({ canvasElement }) => {
    const { canvas } = await openAndType(canvasElement, 'Fixed just in time')
    refuse = () => ({ body: desk.save(sent[0]!.edit), wait: new Promise<void>(() => {}) })
    await userEvent.click(canvas.getByRole('button', { name: 'Download' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
    await waitFor(() => expect(screen.getByText('Making the file…')).toBeVisible())
    await expect(served!.asked.some(path => path.endsWith('/export')), 'the file waits for the text').toBe(false)
  },
}

export const NotDownloaded: Story = {
  ...editPage('edit-not-downloaded'),
  play: async ({ canvasElement }) => {
    const { canvas } = await openAndType(canvasElement, 'A text that is refused')
    refuse = () => ({ status: 422, body: { error: { code: 'text_too_long', message: 'Keep this text under 2,000 letters.' } } })
    await userEvent.click(canvas.getByRole('button', { name: 'Download' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Download as PowerPoint' }))
    await waitFor(() => expect(screen.getByText('Not downloaded. Slide 2 isn’t saved.')).toBeVisible())
    await expect(screen.queryByText('Making the file…')).toBeNull()
    await expect(canvas.getByRole('textbox', { name: 'Slide text' }), 'the typed text stays in its box').toHaveValue('A text that is refused')
    await expect(served!.asked.some(path => path.endsWith('/export')), 'no file is made').toBe(false)
  },
}

export const OnlyInLayout: Story = {
  ...editPage('edit-only-layout', { query: '?view=reading' }),
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await canvas.findByRole('group', { name: /^Slide 2: / })
    await expect(screen.queryByRole('button', { name: /^Edit t/ })).toBeNull()
    await userEvent.click(canvas.getByRole('radio', { name: 'Layout' }))
    await canvas.findByRole('button', { name: /^Edit title: / })
    await expect(canvasElement.querySelector('.dk-strip .se')).toBeNull()
    await userEvent.click(canvas.getByRole('button', { name: 'Present' }))
    const show = await screen.findByRole('dialog', { name: /present/i })
    await expect(show.querySelector('.se')).toBeNull()
  },
}

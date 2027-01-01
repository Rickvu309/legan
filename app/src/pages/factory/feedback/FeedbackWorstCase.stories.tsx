import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { backToTop } from '../../../design-system/testing/backToTop.ts'
import { demoOrders } from '../demoOrders.ts'
import { blocksOfWords } from './words.ts'

const meta = { title: 'Pages/Factory feedback, worst case', id: 'pages-factory-feedback-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const MANY = 200
const SOURCE = 'Buổi họp tổng kết quý với phòng tài chính và các chi nhánh phía Nam tại Thành phố Hồ Chí Minh'
const SENDER = 'bartholomew.fitzgerald@northwind-industries-holdings.example'
const PERSON = 'Aleksandra Wisniewska-Kowalczyk'
const LABEL = 'Khách hàng doanh nghiệp có vốn đầu tư nước ngoài cần hồ sơ trước kỳ kiểm toán cuối năm'
const ARABIC = 'أين الفاتورة؟'
const STARTS = ['3 ngày trước hạn thì gửi lời nhắc', '“Đã trả” hiện ngay khi tiền về']

const itemOf = (key: string) => getState().feedback!.find(one => one.key === key)!
const themeOf = (key: string) => getState().feedbackThemes!.find(one => one.key === key)!

const manyQuotes = () => {
  const like = itemOf('FB-3')
  const { id: theme } = themeOf('THM-2')
  update(s => ({ feedback: [
    ...s.feedback!.filter(one => one.theme !== theme),
    ...Array.from({ length: MANY }, (_, i) => ({ ...like, id: `fbk-many-${i}`, key: `FB-${i + 100}`, from: `client${i + 1}@example.com`, theme })),
  ] }))
}

const sourceFits = async (page: ParentNode) => {
  const [who, face, name, source] = ['.fb-who', '.fb-who .avatar', '.fb-who-name', '.fb-who-meta'].map(one => page.querySelector(one)!.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect, DOMRect]
  await expect(source.right).toBeLessThanOrEqual(who.right + 1)
  await expect([face.width, face.height]).toEqual([22, 22])
  await expect(name.width).toBeGreaterThan(40)
  await expect(source.top >= name.bottom || source.left >= name.right, 'the source does not lie over the name').toBe(true)
  const words = page.querySelector('.fb-text')!.getBoundingClientRect()
  await expect(words.top).toBeGreaterThanOrEqual(source.bottom)
}

export const ManyQuotes: Story = {
  ...page('/theme/THM-2', { now, setup: manyQuotes }),
  name: 'A theme with 200 quotes shows some, then all',
  play: async ({ canvasElement }) => {
    const quotes = await within(canvasElement).findByRole('region', { name: 'Quotes' })
    await expect(quotes).toHaveTextContent(`Quotes ${MANY}`)
    await expect(quotes.querySelectorAll('.fb-quote-row').length).toBeLessThan(MANY)
    await userEvent.click(within(quotes).getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(quotes.querySelectorAll('.fb-quote-row')).toHaveLength(MANY))
    await backToTop(quotes)
  },
}

export const ManyOrders: Story = {
  ...page('/theme/THM-1', { now, setup: () => update(demoOrders()) }),
  name: 'The work orders behind “more” can be opened from a theme',
  play: async ({ canvasElement }) => {
    const work = await within(canvasElement).findByRole('region', { name: 'Work' })
    const before = work.querySelectorAll('.fac-ref').length
    await userEvent.click(within(work).getByRole('button', { name: /^Show all \d+$/ }))
    await waitFor(() => expect(work.querySelectorAll('.fac-ref').length).toBeGreaterThan(before))
    await backToTop(work)
  },
}

export const LongAssignee: Story = {
  ...page('/theme/THM-2', { now, setup: () => update(s => ({ people: s.people.map(one => one.id === themeOf('THM-2').assignee ? { ...one, name: PERSON } : one) })) }),
  name: 'A long assignee can be read whole',
  play: async ({ canvasElement }) => {
    const details = within(await within(canvasElement).findByRole('complementary', { name: 'Theme details' }))
    const row = details.getByRole('button', { name: /^Assignee/ })
    const value = row.querySelector('.proplist-value')!
    await expect(value).toHaveTextContent(PERSON)
    const face = row.querySelector('.avatar')!.getBoundingClientRect()
    await expect([face.width, face.height]).toEqual([16, 16])
    await expect(face.right).toBeLessThanOrEqual(value.getBoundingClientRect().left)
    await expect(value.getBoundingClientRect().right).toBeLessThanOrEqual(row.getBoundingClientRect().right)
    const words = document.createRange()
    words.selectNodeContents(value)
    await userEvent.hover(row)
    await waitFor(() => expect(words.getBoundingClientRect().right <= value.getBoundingClientRect().right + 1 || screen.queryByRole('tooltip')?.textContent.includes(PERSON), 'the name fits, or a tooltip says it').toBe(true))
  },
}

export const LongSource: Story = {
  ...page('/feedback/FB-6', { now, setup: () => patch('feedback', itemOf('FB-6').id, { source: SOURCE, from: SENDER }) }),
  name: 'A long source stays beside its sender',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('.fb-who-meta')).toHaveTextContent(SOURCE))
    await sourceFits(canvasElement)
  },
}

export const LongSourceNarrow: Story = {
  ...inFrame('pages-factory-feedback-worst-case--long-source', 320, 'Feedback at 320 px'),
  name: 'A long source stays inside the page at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-feedback-worst-case--long-source', (found: Document) => found.querySelector('.fb-who-meta'))
    await expect(doc.querySelector('.fb-who-meta')).toHaveTextContent(SOURCE)
    await sourceFits(doc)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const ManyLabels: Story = {
  ...page('/feedback/FB-6', { now, setup: () => patch('feedback', itemOf('FB-6').id, { labels: getState().labels.slice(0, 6).map(one => one.id) }) }),
  name: 'Six labels stay in their own row of the details',
  play: async ({ canvasElement }) => {
    const details = await within(canvasElement).findByRole('complementary', { name: 'Feedback details' })
    const chips = [...details.querySelectorAll('.fb-labels .chip')].map(chip => chip.getBoundingClientRect())
    await expect(chips).toHaveLength(6)
    const control = details.querySelector('.proplist-row:has(.fb-labels)')!.getBoundingClientRect()
    const row = details.querySelector('.fb-prop:has(.fb-labels)')!.getBoundingClientRect()
    await expect(control.top).toBeGreaterThanOrEqual(row.top - 1)
    await expect(control.bottom).toBeLessThanOrEqual(row.bottom + 1)
    for (const chip of chips) {
      await expect(chip.top).toBeGreaterThanOrEqual(control.top)
      await expect(chip.bottom).toBeLessThanOrEqual(control.bottom)
      await expect(chip.right).toBeLessThanOrEqual(control.right)
    }
  },
}

export const LongLabel: Story = {
  ...page('/feedback/FB-6', { now, setup: () => {
    update(s => ({ labels: [...s.labels, { id: 'worst-label', name: LABEL, color: s.labels[0]!.color }] }))
    patch('feedback', itemOf('FB-6').id, { labels: ['worst-label'] })
  } }),
  name: 'One very long label of feedback can be read whole',
  play: async ({ canvasElement }) => {
    const details = within(await within(canvasElement).findByRole('complementary', { name: 'Feedback details' }))
    const chip = (await details.findByText(LABEL)).getBoundingClientRect()
    const row = details.getByRole('button', { name: /^Labels/ })
    const value = row.querySelector('.proplist-value')!
    await expect(value.scrollWidth, 'no part of the label is cut').toBeLessThanOrEqual(value.clientWidth)
    const box = row.getBoundingClientRect()
    await expect(chip.right).toBeLessThanOrEqual(box.right)
    await expect(chip.top).toBeGreaterThanOrEqual(box.top)
    await expect(chip.bottom).toBeLessThanOrEqual(box.bottom)
  },
}

export const RightToLeft: Story = {
  ...page('/feedback/FB-6', { now, setup: () => patch('feedback', itemOf('FB-6').id, { title: ARABIC, body: blocksOfWords(ARABIC) }) }),
  name: 'Arabic words start at the right',
  play: async ({ canvasElement }) => {
    const words = await waitFor(() => {
      const found = canvasElement.querySelector('.fb-text p')
      if (!found) throw new Error('The words are not there yet')
      return found
    })
    await expect(words).toHaveTextContent(ARABIC)
    const first = document.createRange()
    const text = document.createTreeWalker(words, NodeFilter.SHOW_TEXT).nextNode()!
    first.setStart(text, 0)
    first.setEnd(text, 1)
    await expect(words.getBoundingClientRect().right - first.getBoundingClientRect().right).toBeLessThanOrEqual(4)
  },
}

export const WordsBesideAKey: Story = {
  ...page('/theme/THM-1', { now, setup: () => {
    update(demoOrders())
    const [first, second, third] = getState().workOrders!.filter(one => one.project === themeOf('THM-1').project)
    patch('workOrders', first!.id, { title: ARABIC })
    patch('workOrders', second!.id, { title: STARTS[0]! })
    patch('workOrders', third!.id, { title: STARTS[1]! })
    patch('feedbackThemes', themeOf('THM-1').id, { workOrders: [first!.id, second!.id, third!.id] })
  } }),
  name: 'The key stays before a title, whichever way the title reads',
  play: async ({ canvasElement }) => {
    const work = within(await within(canvasElement).findByRole('region', { name: 'Work' }))
    const at = (title: string) => {
      const words = work.getByText(title), box = words.getBoundingClientRect()
      const letters = document.createRange()
      letters.setStart(words.firstChild!, 0)
      letters.setEnd(words.firstChild!, 1)
      return { key: words.closest('.fac-ref')!.querySelector('.fac-ref-id')!.getBoundingClientRect(), box, first: letters.getBoundingClientRect() }
    }
    const lefts = [ARABIC, ...STARTS].map(title => {
      const { key, box } = at(title)
      expect(key.right, title).toBeLessThanOrEqual(box.left)
      return Math.round(key.left)
    })
    await expect(new Set(lefts).size, 'the keys stand in one column').toBe(1)
    for (const title of STARTS) await expect(Math.abs(at(title).first.left - at(title).box.left), title).toBeLessThanOrEqual(2)
    await expect(Math.abs(at(ARABIC).first.right - at(ARABIC).box.right), 'Arabic starts at the right').toBeLessThanOrEqual(2)
  },
}

export const LongLinked: Story = {
  ...page('/theme/THM-1', { now, setup: () => {
    update(s => ({ requirements: s.requirements!.map(one => ({ ...one, title: LABEL.repeat(2) })), blueprints: s.blueprints!.map(one => ({ ...one, title: LABEL.repeat(2) })) }))
    patch('feedbackThemes', themeOf('THM-1').id, { requirements: ['rqm-1'], workOrders: [] })
  } }),
  name: 'The cut title of a linked record can be read in full',
  play: async ({ canvasElement }) => {
    const work = within(await within(canvasElement).findByRole('region', { name: 'Work' }))
    await userEvent.hover(work.getByRole('link', { name: /REQ-1/ }))
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LABEL.repeat(2)))
  },
}

export const LongLinkedNarrow: Story = {
  ...inFrame('pages-factory-feedback-worst-case--long-linked', 360, 'A theme at 360 px'),
  name: 'The title of a linked record keeps most of its row at 360 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-feedback-worst-case--long-linked', (found: Document) => found.querySelector('.fac-refs .fac-ref'))
    for (const title of doc.querySelectorAll('.fac-refs .fac-ref-title')) await expect(title.getBoundingClientRect().width, title.textContent).toBeGreaterThanOrEqual(200)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(360)
  },
}

export const ShortLinked: Story = {
  ...page('/theme/THM-1', { now, setup: () => {
    patch('requirements', 'rqm-1', { title: 'Export' })
    patch('feedbackThemes', themeOf('THM-1').id, { requirements: ['rqm-1'], workOrders: [] })
  } }),
  name: 'A linked record with a short title fills its row',
  play: async ({ canvasElement }) => {
    const work = within(await within(canvasElement).findByRole('region', { name: 'Work' }))
    const row = work.getByRole('link', { name: /REQ-1/ }).closest('.fb-linked')!
    const button = within(row as HTMLElement).getByRole('button')
    await expect(Math.abs(row.getBoundingClientRect().right - button.getBoundingClientRect().right), 'the button stands at the end of the row').toBeLessThanOrEqual(2)
  },
}

export const PasteRefused: Story = {
  ...page('/factory/invoices/feedback', { now }),
  name: 'A cut line of the preview can be read in full',
  play: async ({ canvasElement }) => {
    await userEvent.click((await within(canvasElement).findAllByRole('button', { name: 'New feedback' }))[0]!)
    const dialog = within(await screen.findByRole('dialog', { name: 'New feedback' }))
    await userEvent.click(dialog.getByRole('radio', { name: 'Many' }))
    await userEvent.click(dialog.getByRole('textbox', { name: 'Feedback' }))
    await userEvent.paste(`email,feedback\n${'a'.repeat(320)}@example.com,${LABEL}\n${SENDER},${LABEL}`)
    await expect(await dialog.findByText('The name or email is too long')).toBeVisible()
    await userEvent.hover(within(dialog.getByRole('list', { name: 'Feedback to add' })).getAllByText(LABEL)[0]!)
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(LABEL))
  },
}

export const PasteRefusedNarrow: Story = {
  ...inFrame('pages-factory-feedback-worst-case--paste-refused', 360, 'Add many at 360 px'),
  name: 'The words of a line that is left out can be recognised at 360 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-factory-feedback-worst-case--paste-refused', (found: Document) => found.querySelector('.fb-preview-list'))
    for (const words of doc.querySelectorAll('.fb-preview-text')) await expect(words.getBoundingClientRect().width).toBeGreaterThanOrEqual(200)
    const wrong = doc.querySelector('.fb-preview-list li[data-wrong]')!
    await expect(Math.abs(wrong.querySelector('.tag')!.getBoundingClientRect().left - wrong.querySelector('.fb-preview-text')!.getBoundingClientRect().left), 'the reason starts under the words').toBeLessThanOrEqual(4)
    const list = doc.querySelector('.fb-preview-list')!
    await expect(list.scrollWidth, 'nothing runs out of the preview').toBeLessThanOrEqual(list.clientWidth)
  },
}

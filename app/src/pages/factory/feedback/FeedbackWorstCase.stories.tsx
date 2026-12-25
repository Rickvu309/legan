import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { blocksOfWords } from './words.ts'

const meta = { title: 'Pages/Factory feedback, worst case', id: 'pages-factory-feedback-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const MANY = 200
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

export const ManyQuotes: Story = {
  ...page('/theme/THM-2', { now, setup: manyQuotes }),
  name: 'A theme with 200 quotes shows some, then all',
  play: async ({ canvasElement }) => {
    const quotes = await within(canvasElement).findByRole('region', { name: 'Quotes' })
    await expect(quotes).toHaveTextContent(`Quotes ${MANY}`)
    await expect(quotes.querySelectorAll('.fb-quote-row').length).toBeLessThan(MANY)
    await userEvent.click(within(quotes).getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(quotes.querySelectorAll('.fb-quote-row')).toHaveLength(MANY))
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

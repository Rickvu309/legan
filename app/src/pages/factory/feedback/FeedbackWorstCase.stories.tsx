import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { demoOrders } from '../demoOrders.ts'
import { blocksOfWords } from './words.ts'

const ID = 'pages-factory-feedback-worst-case'

const meta = { title: 'Pages/Factory feedback, worst case', id: 'pages-factory-feedback-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const MANY = 200
const SOURCE = 'Buổi họp tổng kết quý với phòng tài chính và các chi nhánh phía Nam tại Thành phố Hồ Chí Minh'
const PERSON = 'Aleksandra Wiśniewska-Kowalczyk'
const ARABIC = 'أين الفاتورة؟'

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

export const LongSource: Story = {
  ...page('/feedback/FB-6', { now, setup: () => patch('feedback', itemOf('FB-6').id, { source: SOURCE, from: 'bartholomew.fitzgerald@northwind-industries-holdings.example' }) }),
  name: 'A long source, the page of the next story',
}

export const LongSourceNarrow: Story = {
  ...inFrame(`${ID}--long-source`, 320, 'Feedback at 320 px'),
  name: 'A long source stays inside the page at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `${ID}--long-source`, (found: Document) => found.querySelector('.fb-who-meta'))
    const source = doc.querySelector('.fb-who-meta')!
    await expect(source).toHaveTextContent(SOURCE)
    await expect(source.getBoundingClientRect().right).toBeLessThanOrEqual(doc.querySelector('.fb-who')!.getBoundingClientRect().right + 1)
  },
}

export const ManyLabels: Story = {
  ...page('/feedback/FB-6', { now, setup: () => patch('feedback', itemOf('FB-6').id, { labels: getState().labels.slice(0, 6).map(one => one.id) }) }),
  name: 'Six labels stay in their own row of the details',
  play: async ({ canvasElement }) => {
    const details = await within(canvasElement).findByRole('complementary', { name: 'Feedback details' })
    const chips = [...details.querySelectorAll('.fb-labels .chip')]
    await expect(chips.length).toBeGreaterThan(0)
    const row = chips[0]!.closest('.fb-prop')!.getBoundingClientRect()
    for (const chip of chips) {
      const box = chip.getBoundingClientRect()
      await expect(box.top).toBeGreaterThanOrEqual(row.top - 1)
      await expect(box.bottom).toBeLessThanOrEqual(row.bottom + 1)
    }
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
    const words = document.createRange()
    words.selectNodeContents(value.querySelector('.fb-inline')!)
    await userEvent.hover(row)
    await waitFor(() => expect(words.getBoundingClientRect().right <= value.getBoundingClientRect().right + 1 || screen.queryByRole('tooltip')?.textContent.includes(PERSON), 'the name fits, or a tooltip says it').toBe(true))
  },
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

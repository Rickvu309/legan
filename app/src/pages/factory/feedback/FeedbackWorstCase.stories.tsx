import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'
import { backToTop } from '../../../design-system/testing/backToTop.ts'
import { demoOrders } from '../demoOrders.ts'

const meta = { title: 'Pages/Factory feedback, worst case', id: 'pages-factory-feedback-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const now = atClock(STORY_NOW)
const MANY = 200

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

import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { FactoryComment } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters } from '../../StoryPage.tsx'

const meta = { title: 'Pages/Factory comments, worst case', id: 'pages-factory-comments-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/requirement/REQ-1'
const now = atClock(STORY_NOW)
const MANY = 200
const ARABIC_COMMENT = 'ماذا عن فاتورة مدفوعة جزئيا.'

const thread = (n: number, text: string, more: Partial<FactoryComment> = {}): FactoryComment => {
  const at = new Date(Date.UTC(2027, 0, 12, 2) - n * 60_000).toISOString()
  return { id: `worst-${n}`, project: 'invoices', on: { kind: 'requirement', id: 'rqm-1' }, quote: null, messages: [{ id: `worst-${n}-1`, by: 'tn', text, at }], resolvedAt: null, resolvedBy: null, createdAt: at, ...more }
}

const withThreads = (...factoryComments: FactoryComment[]) => page(PATH, { now, setup: () => update({ factoryComments }) })

async function openPane(canvasElement: HTMLElement) {
  const beside = within(await within(canvasElement).findByRole('group', { name: 'Beside the text' }))
  await userEvent.click(beside.getByRole('button', { name: /^Comments/ }))
  return within(await within(canvasElement).findByRole('complementary', { name: 'Comments' }))
}

const many = () => Array.from({ length: MANY }, (_, i) => thread(i, `Question ${i + 1}: who checks this amount?`)).toReversed()

function boxOf(el: Element, start: number, end: number): DOMRect {
  const range = el.ownerDocument.createRange()
  range.setStart(el.firstChild!, start)
  range.setEnd(el.firstChild!, end)
  return range.getBoundingClientRect()
}

export const TwoHundredComments: Story = {
  ...withThreads(...Array.from({ length: MANY }, (_, i) => thread(i, `Question ${i + 1}: who checks this amount?`))),
  name: '200 comments start as a short list, and the rest is one press away',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await expect((await pane.findAllByRole('article')).length).toBeLessThan(MANY)
    await userEvent.click(pane.getByRole('button', { name: `Show all ${MANY}` }))
    await waitFor(() => expect(pane.getAllByRole('article')).toHaveLength(MANY))
  },
}

export const TheNewestStays: Story = {
  ...withThreads(...many().map((one, i) => i === 120 ? { ...one, messages: [...one.messages, { id: 'worst-late', by: 'mv', text: 'The accountant does.', at: '2027-01-12T03:30:00.000Z' }] } : one)),
  name: 'The comment with the newest answer is in the short list, in its own place',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    const cards = await pane.findAllByRole('article')
    await expect(cards.length).toBeLessThan(MANY)
    await expect(cards.at(-1)).toHaveTextContent(`Question ${MANY - 120}:`)
  },
}

export const WritingKeepsItsPlace: Story = {
  ...page(PATH, { now, setup: () => update({ factoryComments: many(), composerDrafts: { 'factory:reply:worst-50': 'The accountant, on' } }) }),
  name: 'A comment with an unsent answer stays in the short list when a new comment arrives',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    const half = await pane.findByText('Question 51: who checks this amount?')
    await userEvent.click(half)
    const answer = await within(half.closest('article')!).findByRole('textbox', { name: 'Reply' })
    await expect(answer).toHaveValue('The accountant, on')
    answer.focus()
    update({ factoryComments: [...getState().factoryComments!, { ...thread(0, 'A new question'), id: 'worst-new', createdAt: '2027-01-12T03:00:00.000Z', messages: [{ id: 'worst-new-1', by: 'mv', text: 'A new question', at: '2027-01-12T03:00:00.000Z' }] }] })
    await expect(await pane.findByText('A new question')).toBeVisible()
    await expect(answer).toHaveFocus()
    await expect(answer).toHaveValue('The accountant, on')
  },
}

export const RightToLeftComment: Story = {
  ...withThreads(thread(1, ARABIC_COMMENT)),
  name: 'A right-to-left comment ends with its full stop on the left',
  play: async ({ canvasElement }) => {
    const text = await (await openPane(canvasElement)).findByText(ARABIC_COMMENT)
    const end = ARABIC_COMMENT.length
    await expect(boxOf(text, end - 1, end).left).toBeLessThan(boxOf(text, 0, 1).left)
  },
}

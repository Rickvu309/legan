import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { FactoryComment } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'

const ID = 'pages-factory-comments-worst-case'
const meta = { title: 'Pages/Factory comments, worst case', id: 'pages-factory-comments-worst-case', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const PATH = '/requirement/REQ-1'
const now = atClock(STORY_NOW)
const MANY = 200
const ON_ONE_LINE = 12
const WORDS = 'Clients pay late'
const LONG_NAME = 'Nguyễn Hoàng Phương Thảo Vy Trần Lê Bảo Ngọc Quỳnh Anh Đoàn'
const LONG_COMMENT = Array.from({ length: 12 }, (_, i) => `${i + 1}. Khách hàng có nhiều văn phòng thì mỗi văn phòng cần một lời nhắc riêng, và kế toán phải thấy ai đã nhận.`).join('\n')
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

function boxOf(el: Element, start: number, end: number): DOMRect {
  const range = el.ownerDocument.createRange()
  range.setStart(el.firstChild!, start)
  range.setEnd(el.firstChild!, end)
  return range.getBoundingClientRect()
}

export const LongResolvedComment: Story = {
  ...withThreads(thread(1, LONG_COMMENT, { resolvedAt: '2027-01-12T04:00:00.000Z', resolvedBy: 'mv' })),
  name: 'A long resolved comment says that it is cut, and a button opens it',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await userEvent.click(pane.getByRole('radio', { name: 'Resolved' }))
    const card = await pane.findByRole('article', { name: 'Comment on the whole document' })
    const text = card.querySelector('.fac-message-text')!
    await expect(text.scrollHeight, 'the comment is cut').toBeGreaterThan(text.clientHeight)
    await userEvent.click(within(card).getByRole('button', { name: /^Show/ }))
    await waitFor(() => expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight))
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

export const LongName: Story = {
  ...page(PATH, { now, setup: () => update(s => ({ people: s.people.map(one => one.id === 'tn' ? { ...one, name: LONG_NAME, first: LONG_NAME } : one), factoryComments: [thread(1, 'Who checks this amount?')] })) }),
  name: 'A long name above a comment can be read to its end',
  play: async ({ canvasElement }) => {
    const name = await (await openPane(canvasElement)).findByText(LONG_NAME)
    await expect(name.scrollWidth <= name.clientWidth || !!name.closest(`[title="${LONG_NAME}"]`), 'the name is cut and nothing gives the whole of it').toBe(true)
  },
}

export const ManyOnOneLine: Story = {
  ...withThreads(...Array.from({ length: ON_ONE_LINE }, (_, i) => thread(i, `Question ${i + 1}: how late is late, and who decides that for a client with two offices?`, { quote: { block: 'r1', text: WORDS, start: 0 } }))),
  name: 'Twelve comments on the same words',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('textbox', { name: 'Requirement title' })).toBeVisible() },
}

export const ManyOnOneLineAt320: Story = {
  ...inFrame(`${ID}--many-on-one-line`, 320, 'Twelve comments at 320 px'),
  name: 'Twelve comments on the same words, 320 px: the cards never take more than the screen',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `${ID}--many-on-one-line`, (found: Document) => found.querySelector('.cmt-tile'), 15000)
    await userEvent.click(within(doc.body).getByRole('button', { name: new RegExp(`^${ON_ONE_LINE} comments on`) }))
    const cards = await waitFor(() => {
      const found = doc.querySelector('.cmt-stand.is-drop')
      if (!found) throw new Error('The cards are not open yet')
      return found
    })
    await expect(cards.getBoundingClientRect().height).toBeLessThanOrEqual(doc.querySelector('.doc-scroll')!.clientHeight)
  },
}

export const SelectedWords: Story = {
  ...withThreads(),
  name: 'Words are selected in a requirement with no comments',
  play: async ({ canvasElement }) => {
    const block = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('[data-block="r1"]')
      if (!found || !canvasElement.querySelector('.cmt-layer')) throw new Error('The text is not there yet')
      return found
    })
    const text = document.createTreeWalker(block, NodeFilter.SHOW_TEXT).nextNode() as Text
    const from = text.data.indexOf(WORDS)
    block.focus()
    getSelection()!.setBaseAndExtent(text, from, text, from + WORDS.length)
    await waitFor(() => expect(within(canvasElement).getByRole('toolbar', { name: 'Selected text' })).toBeVisible())
  },
}

export const SelectedWordsAt320: Story = {
  ...inFrame(`${ID}--selected-words`, 320, 'Selected words at 320 px'),
  name: 'Words are selected, 320 px: every button of the bar is whole',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `${ID}--selected-words`, (found: Document) => found.querySelector('.cmt-bar'), 15000)
    const scroll = doc.querySelector('.doc-scroll')!
    const { left: start } = scroll.getBoundingClientRect()
    for (const button of within(doc.querySelector<HTMLElement>('.cmt-bar')!).getAllByRole('button')) {
      const { left, right } = button.getBoundingClientRect()
      await expect(left).toBeGreaterThanOrEqual(start)
      await expect(right).toBeLessThanOrEqual(start + scroll.clientWidth)
    }
  },
}

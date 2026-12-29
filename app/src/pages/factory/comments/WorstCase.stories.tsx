import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { FactoryComment } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getState, update } from '../../../lib/store.ts'
import { page, pageParameters, frameReady, inFrame } from '../../StoryPage.tsx'
import { backToTop } from '../../../design-system/testing/backToTop.ts'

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
const ONE_WORD_NAME = 'accounts.receivable.and.reminders.for.every.office@example.com'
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
    await backToTop(pane.getAllByRole('article')[0]!)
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
    await backToTop(answer)
  },
}

const named = (names: Record<string, string>) => update(s => ({ people: s.people.map(one => names[one.id] ? { ...one, name: names[one.id]!, first: names[one.id]! } : one) }))

export const LongName: Story = {
  ...page(PATH, { now, setup: () => {
    named({ tn: LONG_NAME, mv: ONE_WORD_NAME })
    const second = thread(2, 'The accountant does.')
    update({ factoryComments: [thread(1, 'Who checks this amount?'), { ...second, messages: second.messages.map(one => ({ ...one, by: 'mv' })) }] })
  } }),
  name: 'A long name above a comment can be read to its end, and the time beside it too',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    for (const whole of [LONG_NAME, ONE_WORD_NAME]) {
      const name = await pane.findByText(whole)
      await expect(name.scrollWidth <= name.clientWidth || !!name.closest(`[title="${whole}"]`), 'the name is cut and nothing gives the whole of it').toBe(true)
      const card = name.closest('article')!.getBoundingClientRect(), box = name.getBoundingClientRect()
      const time = name.closest('.fac-message')!.querySelector('time')!.getBoundingClientRect()
      await expect(box.right).toBeLessThanOrEqual(card.right)
      await expect(time.width).toBeGreaterThan(0)
      await expect(time.right).toBeLessThanOrEqual(card.right)
      await expect(time.left >= box.right - 1 || time.top >= box.bottom - 1, 'the time lies over the name').toBe(true)
    }
  },
}

async function openWhole(pane: ReturnType<typeof within>) {
  const card = await pane.findByRole('article', { name: 'Comment on the whole document' })
  const text = card.querySelector('.fac-message-text')!
  await expect(text.scrollHeight, 'the comment is cut').toBeGreaterThan(text.clientHeight)
  await userEvent.click(await within(card).findByRole('button', { name: /^Show/ }))
  await waitFor(() => expect(text.scrollHeight).toBeLessThanOrEqual(text.clientHeight))
  await expect(card).toHaveFocus()
  return within(card)
}

export const LongResolvedComment: Story = {
  ...withThreads(thread(1, LONG_COMMENT, { resolvedAt: '2027-01-12T04:00:00.000Z', resolvedBy: 'mv' })),
  name: 'A long resolved comment says that it is cut, and a button opens it and gives it the focus',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    await userEvent.click(pane.getByRole('radio', { name: 'Resolved' }))
    await openWhole(pane)
  },
}

export const LongOpenComment: Story = {
  ...withThreads(thread(1, LONG_COMMENT)),
  name: 'A long open comment says that it is cut, and opens with its whole text and a place to reply',
  play: async ({ canvasElement }) => {
    const card = await openWhole(await openPane(canvasElement))
    await expect(card.getByRole('textbox', { name: 'Reply' })).toBeVisible()
  },
}

export const ManyOnOneLine: Story = {
  ...withThreads(...Array.from({ length: ON_ONE_LINE }, (_, i) => thread(i, `Question ${i + 1}: how late is late, and who decides that for a client with two offices?`, { quote: { block: 'r1', text: WORDS, start: 0 } }))),
  name: 'Twelve comments on the same words',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByRole('textbox', { name: 'Requirement title' })).toBeVisible() },
}

export const ManyOnOneLineAt320: Story = {
  ...inFrame(`${ID}--many-on-one-line`, 320, 'Twelve comments at 320 px'),
  name: 'Twelve comments on the same words, 320 px: the cards never take more than the screen, and the card that gets the focus is in view',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `${ID}--many-on-one-line`, (found: Document) => found.querySelector('.cmt-tile'), 15000)
    await userEvent.click(within(doc.body).getByRole('button', { name: new RegExp(`^${ON_ONE_LINE} comments on`) }))
    const cards = await waitFor(() => {
      const found = doc.querySelector('.cmt-stand.is-drop')
      if (!found) throw new Error('The cards are not open yet')
      return found
    })
    await expect(cards.getBoundingClientRect().height).toBeLessThanOrEqual(doc.querySelector('.doc-scroll')!.clientHeight)
    const before = within(cards as HTMLElement).getAllByRole('article')
    await expect(before).toHaveLength(ON_ONE_LINE)
    const surface = getComputedStyle(cards).backgroundColor
    await expect(surface, 'the text behind the cards shows between them').not.toMatch(/^(transparent|rgba\(.*, 0(\.\d+)?\))$/)
    await expect(surface).toBe(getComputedStyle(before.at(-1)!).backgroundColor)
    const next = before[ON_ONE_LINE - 3]!
    await userEvent.click(within(before[ON_ONE_LINE - 4]!).getByRole('button', { name: 'Resolve thread' }))
    await waitFor(() => expect(next).toHaveFocus())
    const card = next.getBoundingClientRect(), stack = cards.getBoundingClientRect()
    await expect(card.top).toBeGreaterThanOrEqual(stack.top - 1)
    await expect(card.bottom).toBeLessThanOrEqual(stack.bottom + 1)
  },
}

export const EditFromAFoldedCard: Story = {
  ...page(PATH, { now, setup: () => {
    const one = thread(1, 'Who checks this amount?'), { me } = getState().session
    update({ factoryComments: [{ ...one, messages: one.messages.map(message => ({ ...message, by: me })) }] })
  } }),
  name: 'Edit on a folded comment opens the card with the caret in the field, and the card stays open',
  play: async ({ canvasElement }) => {
    const pane = await openPane(canvasElement)
    const card = await pane.findByRole('article', { name: 'Comment on the whole document' })
    const c = within(card)
    const edit = async (text: string) => {
      await userEvent.click(c.getByRole('button', { name: 'Comment options' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Edit' }))
      const field = await c.findByRole<HTMLTextAreaElement>('textbox', { name: 'Edit comment' })
      await waitFor(() => expect(field).toHaveFocus())
      await expect(field).toHaveValue(text)
      await expect([field.selectionStart, field.selectionEnd]).toEqual([text.length, text.length])
    }
    const open = async (text: string) => {
      await waitFor(() => expect(c.queryByRole('textbox', { name: 'Edit comment' })).toBeNull())
      await expect(c.getByText(text)).toBeVisible()
      await expect(c.getByRole('textbox', { name: 'Reply' })).toBeVisible()
    }
    await expect(c.queryByRole('textbox', { name: 'Reply' }), 'the card starts folded').toBeNull()
    await edit('Who checks this amount?')
    await userEvent.keyboard(' Today?{Escape}')
    await open('Who checks this amount?')
    await edit('Who checks this amount? Today?')
    await userEvent.keyboard('{Enter}')
    await open('Who checks this amount? Today?')
    await userEvent.type(c.getByRole('textbox', { name: 'Reply' }), 'The accountant does.{Enter}')
    await expect(await c.findByText('The accountant does.')).toBeVisible()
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

const PASSAGE = Array.from({ length: 12 }, (_, i) => `Sentence ${i + 1} says when a client gets a reminder.`).join(' ')

export const LongPassage: Story = {
  ...withThreads(thread(1, 'Who checks this?', { quote: { block: 'r1', text: PASSAGE, start: 0 } })),
  name: 'A comment on a long passage has a short name for a screen reader',
  play: async ({ canvasElement }) => {
    const card = (await openPane(canvasElement)).getByRole('article')
    await expect(card.getAttribute('aria-label')).toMatch(/^Comment on “Sentence 1 says/)
    await expect(card.getAttribute('aria-label')!.length).toBeLessThanOrEqual(80)
  },
}

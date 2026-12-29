import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fireEvent, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { getState, update } from '../../lib/store.ts'
import type { Person } from '../../../../shared/index.ts'

const meta = {
  title: 'Pages/Comment head',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const box = (el: Element): DOMRect => el.getBoundingClientRect()
const LONG_PERSON = 'Nguyễn Thị Phương Thảo Trần-Hoàng Bảo Ngọc'
const LONG_FILE = 'Hợp_đồng_dịch_vụ_Northwind_Industries_Holdings_số_0042_bản_ký_cuối_cùng'

const withLongHeads = () => update(s => ({
  people: [...s.people, { id: 'wc-long', name: LONG_PERSON, first: 'Thảo', initials: 'NW', color: '#68628B', email: 'thao@northwind.example', title: 'Kế toán trưởng', role: 'Member', teams: ['mkt'], online: false } as Person],
  activity: {
    ...s.activity,
    'ADV-1': [
      ...(s.activity['ADV-1'] || []),
      { id: 'wc-e1', kind: 'event', who: 'wc-long', text: 'đã liên kết tài liệu ' + LONG_FILE, time: 'Mar 1, 2024' },
      { id: 'wc-c1', kind: 'comment', who: 'wc-long', text: 'Đoạn 99: số liệu đã đối chiếu xong.', time: 'Mar 2, 2024' },
      { id: 'ch-c1', kind: 'comment', who: null, source: { kind: 'email', name: LONG_PERSON, from: 'thao@northwind.example' }, text: 'Hợp đồng đã ký, gửi kèm bản quét.', time: 'Mar 3, 2024' },
      { id: 'ch-c2', kind: 'comment', who: 'mv', text: 'Ai đã xem bản quét?', time: 'Mar 4, 2024', replies: [{ id: 'ch-r1', who: 'wc-long', text: 'Tôi đã xem xong.', time: 'Mar 4, 2024' }] },
    ],
  },
}))

export const IssueLongHeads: Story = {
  ...page('/issue/ADV-1', { setup: withLongHeads }),
  name: 'Comment heads from a person with a long name, with and without an action, and in a reply',
  play: async () => {
    const card = await waitFor(() => {
      const found = [...document.querySelectorAll('.actfeed-card')].find(el => el.textContent.includes('Hợp đồng đã ký'))
      expect(found).toBeTruthy()
      return found!
    })
    card.scrollIntoView({ block: 'center' })
  },
}

const HEADS = 'pages--issue-long-heads'
const headsReady = (found: Document) => [...found.querySelectorAll('.actfeed-card')].some(el => el.textContent.includes('Tôi đã xem xong'))
const cardWith = (doc: Document, text: string): HTMLElement => [...doc.querySelectorAll<HTMLElement>('.actfeed-card')].find(el => el.textContent.includes(text))!
const middle = (el: Element) => (box(el).top + box(el).bottom) / 2
const isCut = (el: Element) => el.scrollWidth > el.clientWidth + .5
const lettersWide = (beside: Element, text: string) => {
  const probe = beside.ownerDocument.createElement('span')
  probe.style.cssText = 'position: absolute; visibility: hidden; white-space: nowrap'
  probe.textContent = text
  beside.after(probe)
  const width = box(probe).width
  probe.remove()
  return width
}
const oneRow = (head: Element, parts: Element[], what: string) => {
  const tall = Math.max(...parts.map(p => box(p).height))
  const seen = parts.map(p => `${p.className || p.tagName} ${Math.round(box(p).left)}-${Math.round(box(p).right)} at ${Math.round(box(p).top)}`).join(', ')
  expect(box(head).height, `${what} head is one row: ${seen}`).toBeLessThanOrEqual(tall + 1)
  for (const p of parts) expect(Math.abs(middle(p) - middle(parts[0]!)), `${what}: ${p.className || p.tagName} shares the row: ${seen}`).toBeLessThanOrEqual(2)
}
const namesItself = async (doc: Document, el: Element) => {
  await userEvent.hover(el)
  await expect(await within(doc.body).findByRole('tooltip', {}, { timeout: 2000 }), 'a cut name shows the full name').toHaveTextContent(LONG_PERSON)
  await userEvent.unhover(el)
  await waitFor(() => expect(within(doc.body).queryByRole('tooltip')).toBeNull())
}

const commentCards = (doc: Document) => [...doc.querySelectorAll('.actfeed-card')].filter(card => card.querySelector('.actfeed-card-head .actfeed-actor'))
type HeadParts = { head: Element; glyph: Element | null; actor: Element | null; action: Element | null; time: Element | null; actions: Element | null }
const headParts = (card: Element): HeadParts => {
  const head = card.querySelector('.actfeed-card-head')!
  return { head, glyph: head.querySelector('.actfeed-glyph'), actor: head.querySelector('.actfeed-actor'), action: head.querySelector('.actfeed-action'), time: head.querySelector('.actfeed-time'), actions: head.querySelector('.actfeed-card-actions') }
}
const seenOf = (parts: HeadParts) => Object.entries(parts).filter((entry): entry is [string, Element] => !!entry[1] && entry[0] !== 'head').map(([k, el]) => `${k} ${Math.round(box(el).left)}-${Math.round(box(el).right)} at ${Math.round(box(el).top)}-${Math.round(box(el).bottom)}`).join(', ')
const twelveOrWhole = (actor: Element, name: string) => Math.min(lettersWide(actor, name.slice(0, 12)), lettersWide(actor, name)) - .5
const expectStacked = (card: Element, what: string) => {
  const p = headParts(card)
  const seen = `${what}: ${seenOf(p)}`
  const line2 = (p.action ?? p.time)!
  expect(box(line2).top, 'line 2 starts under the name: ' + seen).toBeGreaterThanOrEqual(box(p.actor!).bottom - .5)
  expect(Math.abs(box(line2).left - box(p.actor!).left), 'line 2 starts at the name\'s left edge: ' + seen).toBeLessThanOrEqual(1)
  if (p.action) {
    expect(Math.abs(middle(p.time!) - middle(p.action)), 'the date follows the action on line 2: ' + seen).toBeLessThanOrEqual(1)
    expect(box(p.time!).left, 'the date comes after the action: ' + seen).toBeGreaterThan(box(p.action).right)
    expect(isCut(p.action), 'the action shows whole: ' + seen).toBe(false)
  }
  expect(isCut(p.time!), 'the date shows whole: ' + seen).toBe(false)
  expect(box(p.time!).right, 'the date ends inside the card: ' + seen).toBeLessThanOrEqual(box(card).right + .5)
  expect(Math.abs(middle(p.actions!) - middle(p.actor!)), 'the actions sit on line 1 with the name: ' + seen).toBeLessThanOrEqual(2)
  expect(box(p.actions!).right, 'the actions end inside the card: ' + seen).toBeLessThanOrEqual(box(card).right + .5)
  expect(box(p.actor!).width, 'the name keeps at least 12 letters: ' + seen).toBeGreaterThanOrEqual(twelveOrWhole(p.actor!, p.actor!.textContent))
  const pitch = box(line2).top - box(p.actor!).top
  expect(pitch, 'the head pitch is at least 1.4 times the font size: ' + seen).toBeGreaterThanOrEqual(1.4 * parseFloat(getComputedStyle(p.actor!).fontSize) - .5)
}
const expectOneRow = (card: Element, what: string) => {
  const p = headParts(card)
  oneRow(p.head, [p.glyph, p.actor, p.action, p.time, p.actions].filter((el): el is Element => Boolean(el)), what)
}
const isStacked = (p: HeadParts) => p.action != null && box(p.action).top >= box(p.actor!).bottom - .5
const expectActionWhole = (card: Element, what: string, row = false) => {
  const p = headParts(card)
  const seen = `${what}: ${seenOf(p)}`
  expect(isCut(p.action!), 'the action shows whole: ' + seen).toBe(false)
  if (!row && isStacked(p)) return expectStacked(card, what)
  expectOneRow(card, what)
  expect(box(p.actor!).width, 'on one row the name keeps at least 12 letters: ' + seen).toBeGreaterThanOrEqual(twelveOrWhole(p.actor!, p.actor!.textContent))
}
const threadAt = (width: number, stacked: boolean): Story => ({
  ...inFrame(HEADS, width, `Comment heads at ${width}px`),
  name: stacked ? `At ${width}px every comment head stacks the same way: name and actions, then the action text and date under the name` : `At ${width}px every comment head without an action is one row, and one with an action keeps the action whole`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HEADS, headsReady)
    await waitFor(() => {
      const cards = commentCards(doc)
      expect(cards.length).toBeGreaterThanOrEqual(4)
      for (const card of cards) (stacked ? expectStacked : headParts(card).action ? expectActionWhole : expectOneRow)(card, card.querySelector('.actfeed-actor')!.textContent)
    })
    if (stacked) {
      const { actor } = headParts(cardWith(doc, 'Đoạn 99'))
      expect(isCut(actor!), 'the long name is cut on line 1').toBe(true)
      await namesItself(doc, actor!)
    }
  },
})
export const IssueThreadHeadsAt320 = threadAt(320, true)
export const IssueThreadHeadsAt390 = threadAt(390, false)
export const IssueThreadHeadsAt1440 = threadAt(1440, false)

const emailHeadAt = (width: number, row = false): Story => ({
  ...inFrame(HEADS, width, `Emailed comment head at ${width}px`),
  name: row ? `At ${width}px the emailed comment head is one row with "by email" and the name whole` : `At ${width}px the emailed comment shows "by email" whole, with the name kept to at least 12 letters on one row or the head stacked`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HEADS, headsReady)
    const card = cardWith(doc, 'Hợp đồng đã ký')
    await waitFor(() => {
      expect(headParts(card).action!.textContent).toBe('by email')
      expectActionWhole(card, 'the emailed comment', row)
      if (row) expect(isCut(headParts(card).actor!), 'the name shows whole').toBe(false)
    })
  },
})
export const IssueByEmailHeadAt360 = emailHeadAt(360)
export const IssueByEmailHeadAt420 = emailHeadAt(420)
export const IssueByEmailHeadAt1440 = emailHeadAt(1440, true)

export const IssueHeadThreshold: Story = {
  ...inFrame(HEADS, 390, 'Comment head threshold'),
  name: 'A comment head is one row from a 255px head and stacks at 254px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HEADS, headsReady)
    const card = cardWith(doc, 'Đoạn 99')
    const style = getComputedStyle(card)
    const sides = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight) + parseFloat(style.borderLeftWidth) + parseFloat(style.borderRightWidth)
    try {
      card.style.width = 255 + sides + 'px'
      await waitFor(() => expectOneRow(card, 'a 255px head'))
      card.style.width = 254 + sides + 'px'
      await waitFor(() => expectStacked(card, 'a 254px head'))
    } finally {
      card.style.width = ''
    }
  },
}

export const IssueLongReplyHeadAt320: Story = {
  ...inFrame(HEADS, 320, 'Long reply head at 320px'),
  name: 'At 320px a reply by a long name keeps its head on one row inside the card, cuts the name, and names it in a tooltip',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, HEADS, headsReady)
    const card = cardWith(doc, 'Tôi đã xem xong')
    const head = [...card.querySelectorAll('.rp .cm-head')].find(el => el.closest('.rp')!.textContent.includes('Tôi đã xem xong'))!
    const name = head.querySelector('b')!
    const when = [...head.children].at(-1)!
    await waitFor(() => {
      oneRow(head, [head.querySelector('.avatar')!, name, when], 'the reply')
      expect(head.querySelector('.avatar')!.closest('[aria-hidden="true"]')).not.toBeNull()
      expect(name.closest('[aria-hidden="true"]')).toBeNull()
      expect(box(when).right, 'the reply time ends inside the card').toBeLessThanOrEqual(box(card).right + .5)
      expect(isCut(when), 'the reply time shows whole').toBe(false)
      expect(isCut(name), 'the long name is cut').toBe(true)
      expect(getComputedStyle(name).textOverflow).toBe('ellipsis')
    })
    await namesItself(doc, name)
  },
}

let looks = 0

const withComments = (count: number) => update(s => ({
  activity: {
    ...s.activity,
    'ADV-1': Array.from({ length: count }, (_, i) => ({ id: `mc-${i}`, kind: 'comment', who: 'mv', text: `Đã đối chiếu số liệu lần ${i + 1}.`, time: 'Jan 6' })),
  },
}))

const countedIssues = () => {
  update(s => ({
    issues: s.issues.map(issue => {
      const { id } = issue
      return Object.defineProperty({ ...issue }, 'id', { enumerable: true, configurable: true, get: () => { looks++; return id } })
    }),
  }))
  withComments(1)
}

const cards = (count: number) => waitFor(() => expect(document.querySelectorAll('.actfeed-card .cm-body')).toHaveLength(count), { timeout: 5000 })

const settled = () => new Promise<void>(done => { requestAnimationFrame(() => { setTimeout(done, 100) }) })

async function letter() {
  const field = document.querySelector<HTMLTextAreaElement>('.composer.comment textarea')!
  const value = `${field.value}a`
  looks = 0
  fireEvent.change(field, { target: { value } })
  const during = looks
  await expect(getState().composerDrafts['comment:ADV-1'], 'the letter is kept').toBe(value)
  await settled()
  return during
}

async function secondLetter(count: number) {
  withComments(count)
  await cards(count)
  await settled()
  await letter()
  return letter()
}

export const IssueManyComments: Story = {
  ...page('/issue/ADV-1', { setup: countedIssues }),
  name: 'One letter in a comment looks through the issues as often with 100 comments as with one',
  play: async () => {
    await cards(1)
    const one = await secondLetter(1)
    const many = await secondLetter(100)
    await expect(one, 'the page does look at the issues').toBeGreaterThan(0)
    await expect(many, 'issues looked at with 100 comments').toBe(one)
  },
}

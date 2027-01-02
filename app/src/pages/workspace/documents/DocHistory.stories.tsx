import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { queries } from 'storybook/test'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { slideFrom, withVersion } from './deckSlides.ts'
import { addServerDocuments } from './storySetups.ts'
import { block } from './documentTemplates.ts'
import type { Block, BlockType, Doc, DocRevision, DocumentViewChoice, Person } from '../../../../../shared/index.ts'

const meta = {
  title: 'Pages/Document history',
  id: 'pages-document-history',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Scope = ReturnType<typeof within<typeof queries>>
type Row = Omit<DocRevision, 'who' | 'body' | 'reason'> & { who?: string | undefined; body?: Block[]; reason?: string; title?: string }

const ID = 'history-notes'
const TITLE = 'Riverside kiosk field notes'
const LONG_NAME = 'Nguyễn Hoàng Phương Thảo Bảo Ngọc Minh Châu'
const LINES = ['Morning sales held at 410 cups a day.', 'The new oat milk option is one order in five.', 'Card payments passed cash at 58 percent.']

const body = (n: number): Block[] => [
  { id: 'h-1', type: 'h', text: 'Where the kiosk stands' },
  ...LINES.slice(0, 1 + (n % 3)).map((text, i): Block => ({ id: 'p-' + i, type: 'p', text: i === 0 ? `${text} Count ${n}.` : text })),
]

function addHistory(revisions: Row[]) {
  const me = getState().session.me
  const list = revisions.map(r => ({ who: me, body: body(r.n), ...r }) as DocRevision)
  update(s => ({
    people: [...s.people, { id: 'long', name: LONG_NAME, initials: 'NC', color: '#68628B', teams: ['mkt'] } as Person],
    documents: [{
      id: ID, title: TITLE, owner: me, pinned: false, body: (list.find(r => r.applied !== false) ?? list[0]!).body, team: 'mkt', visibility: 'Advisory',
      revision: list[0]!.n, revisions: list, updated: 'Jan 15', group: 'week', touched: Date.now(),
    }, ...s.documents],
  }))
}

const manyVersions = () => Array.from({ length: 40 }, (_, i): Row => {
  const n = 40 - i
  if (n === 40) return { n, date: 'Jan 15, 2027', time: '8:12 PM', reason: 'conflict', applied: false }
  if (n === 39) return { n, date: 'Jan 15, 2027', time: '8:12 PM', reason: 'restore', restoredFrom: 36 }
  if (n === 38) return { n, who: 'legan', date: 'Jan 15, 2027', time: '8:09 PM', reason: 'agent_not_applied', applied: false }
  if (n === 37) return { n, who: 'legan', date: 'Jan 15, 2027', time: '8:09 PM' }
  if (n === 36) return { n, date: 'Jan 15, 2027', time: '8:09 PM' }
  if (n === 35) return { n, who: 'long', date: 'Jan 14, 2027', time: '4:30 PM' }
  return { n, who: n % 4 === 0 ? 'legan' : n % 3 === 0 ? 'ln' : undefined, date: `Jan ${Math.max(1, Math.ceil(n / 3))}, 2027`, time: '10:00 AM' }
})

const dialog = () => screen.findByRole('dialog', { name: 'History for ' + TITLE })
const title = (row: Element) => row.querySelector('.ws-vh-when b')!.textContent
const option = (d: Scope, n: number) => d.getAllByRole('option').find(row => title(row) === `Version ${n}`)!
const named = (text: string) => (name: string) => name.replace(/\s+,/g, ',').replace(/\s+/g, ' ').trim() === text
const cut = (el: Element) => el.scrollWidth > el.clientWidth + 1

export const OneVersion: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([{ n: 1, date: 'Jan 15, 2027', time: '9:40 AM' }]) }),
  name: 'One version',
  play: async () => {
    const d = within(await dialog())
    await expect(d.getAllByRole('option')).toHaveLength(1)
    await expect(option(d, 1)).toHaveTextContent('9:40 AM')
    await expect(option(d, 1)).toHaveTextContent('Current')
    await expect(option(d, 1)).toHaveTextContent('You')
    await expect(d.getByRole('button', { name: 'Restore version' })).toBeDisabled()
  },
}

export const ManyVersions: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory(manyVersions()) }),
  name: 'Many versions',
  play: async () => {
    const d = within(await dialog())
    const rows = d.getAllByRole('option')
    await expect(rows).toHaveLength(40)
    await expect(rows.map(title)).toEqual(Array.from({ length: 40 }, (_, i) => `Version ${40 - i}`))
    await expect(option(d, 36)).toHaveTextContent('You')
    await expect(option(d, 36)).not.toHaveTextContent(getState().people.find(p => p.id === getState().session.me)!.name)
    await expect(option(d, 37)).toHaveTextContent('Legan')
    await expect(option(d, 35)).toHaveTextContent(LONG_NAME)
    for (const el of d.getByRole('listbox', { name: 'Versions' }).querySelectorAll('.ws-vh-who, .ws-vh-note, .ws-vh-who > span:last-child')) await expect(cut(el)).toBe(false)
  },
}

export const NotApplied: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory(manyVersions().slice(0, 6)) }),
  name: 'A version that was not applied',
  play: async () => {
    const d = within(await dialog())
    await expect(option(d, 39)).toHaveAttribute('aria-selected', 'true')
    await expect(option(d, 40)).toHaveTextContent('Not applied, edited elsewhere')
    await expect(option(d, 38)).toHaveTextContent('Not applied, edited while Legan worked')
    await expect(option(d, 39)).toHaveTextContent('Current')
    await expect(option(d, 40)).not.toHaveTextContent('Current')
  },
}

const CODEX = { id: 'agent-codex', name: 'Codex' }

export const AgentVersions: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([
    { n: 4, agent: CODEX, date: 'Jan 15, 2027', time: '9:40 AM' },
    { n: 3, who: 'long', agent: CODEX, date: 'Jan 15, 2027', time: '9:25 AM' },
    { n: 2, who: 'legan', date: 'Jan 15, 2027', time: '9:20 AM' },
    { n: 1, date: 'Jan 15, 2027', time: '9:10 AM' },
  ]) }),
  name: 'Versions an agent saved for a person',
  play: async () => {
    const d = within(await dialog())
    await expect(d.getAllByRole('option').map(row => row.querySelector('.ws-vh-who > span:last-child')!.textContent)).toEqual(['Codex for you', `Codex for ${LONG_NAME}`, 'Legan', 'You'])
    for (const el of d.getAllByText(/^Codex for /)) await expect(cut(el)).toBe(false)
    await userEvent.click(option(d, 1))
    await waitFor(() => expect(d.getByRole('button', { name: 'Restore version' })).toBeEnabled())
  },
}

export const RestoredRow: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([{ n: 2, date: 'Jan 15, 2027', time: '9:40 AM' }, { n: 1, date: 'Jan 15, 2027', time: '9:10 AM' }]) }),
  name: 'A restored version',
  play: async () => {
    let d = within(await dialog())
    await userEvent.click(option(d, 1))
    await userEvent.click(d.getByRole('button', { name: 'Restore version' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + TITLE })).toBeNull())
    await expect(getState().documents.find(x => x.id === ID)!.title).toBe(TITLE)
    await userEvent.click(await screen.findByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }))
    d = within(await dialog())
    await expect(option(d, 3)).toHaveTextContent('Restored version 1')
    await expect(option(d, 3)).toHaveTextContent('Current')
  },
}

const LEGAN_LINE = 'Legan added a summary of the January trial.'
const TAB_LINE = 'Delivery moves to the January 20 window.'

function addCompare() {
  const me = getState().session.me
  const goal: Block = { id: 'c-h', type: 'h', text: 'Where the kiosk stands' }
  const first: Block[] = [goal, { id: 'c-1', type: 'p', text: 'Send the email.' }]
  const middle: Block[] = [goal, { id: 'c-1', type: 'p', text: 'Send the alert email.' }, { id: 'c-2', type: 'p', text: LEGAN_LINE }]
  const now: Block[] = [...middle, { id: 'c-3', type: 'p', text: TAB_LINE }]
  update(s => ({
    documents: [{
      id: ID, title: TITLE, owner: me, pinned: false, body: now, team: 'mkt', visibility: 'Advisory', revision: 3,
      revisions: [
        { n: 3, who: me, date: 'Jan 15, 2027', time: '8:14 PM', body: now },
        { n: 2, who: 'legan', date: 'Jan 15, 2027', time: '8:10 PM', body: middle },
        { n: 1, who: me, date: 'Jan 15, 2027', time: '8:06 PM', body: first },
      ],
      updated: 'Jan 15', group: 'week', touched: Date.now(),
    }, ...s.documents],
  }))
}

const marked = (kind: string) => [...document.querySelectorAll(`.ws-vh-b.is-${kind}`)].map(el => el.textContent)

export const CompareWithCurrent: Story = {
  ...page(`/document/${ID}?v=history`, { setup: addCompare }),
  name: 'Compare with current',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('What version 3 changed from version 2.')).toBeVisible())
    await expect(d.queryByRole('radiogroup', { name: 'Compare with' })).toBeNull()
    await userEvent.click(option(d, 1))
    const all = 'Restoring version 1 takes out 2 blocks you have now and rewrites 1 block.'
    await waitFor(() => expect(d.getByText(all)).toBeVisible())
    await expect(d.queryByRole('radiogroup', { name: 'Compare with' })).toBeNull()
    await expect(d.getByText('Compared with the current text')).toBeVisible()
    await expect(marked('removed')).toEqual([LEGAN_LINE, TAB_LINE])
    await userEvent.click(option(d, 2))
    const switcher = d.getByRole('radiogroup', { name: 'Compare with' })
    await expect(d.getByText('Compare with')).toBeVisible()
    await userEvent.click(within(switcher).getByRole('radio', { name: 'Version 1' }))
    await waitFor(() => expect(d.getByText('What version 2 changed from version 1.')).toBeVisible())
    await expect(marked('added')).toEqual([LEGAN_LINE])
    await userEvent.click(within(switcher).getByRole('radio', { name: 'Current text' }))
    const says = 'Restoring version 2 takes out 1 block you have now.'
    await waitFor(() => expect(d.getByText(says)).toBeVisible())
    await expect(d.getByRole('button', { name: 'Restore version' })).toHaveAccessibleDescription(says)
    await expect(marked('removed')).toEqual([TAB_LINE])
  },
}

function addPlan(now: Block[], before: Block[], title?: string) {
  const earlier = { n: 1, date: 'Jan 15, 2027', time: '8:06 PM', body: before, title }
  const me = getState().session.me
  update(s => ({
    documents: [{
      id: ID, title: TITLE, owner: me, pinned: false, body: now, team: 'mkt', visibility: 'Advisory', revision: 2,
      revisions: [
        { n: 2, who: me, date: 'Jan 15, 2027', time: '8:14 PM', body: now },
        { ...earlier, who: me },
      ],
      updated: 'Jan 15', group: 'week', touched: Date.now(),
    }, ...s.documents],
  }))
}

export const VietnameseWords: Story = {
  ...page(`/document/${ID}?v=history&n=1`, { setup: () => addPlan(
    [{ id: 'a', type: 'h', text: 'Ghế gỗ'.normalize('NFD') }, { id: 'b', type: 'p', text: 'Cửa hàng bán bốn chiếc ghế.'.normalize('NFD') }],
    [{ id: 'a', type: 'h', text: 'Ghế gỗ' }, { id: 'b', type: 'p', text: 'Cửa hàng bán sáu chiếc ghế.' }],
    'Riverside kiosk draft',
  ) }),
  name: 'Only the changed Vietnamese word is marked',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('Restoring version 1 changes the title and rewrites 1 block.')).toBeVisible())
    await expect(d.getByRole('heading', { name: 'Riverside kiosk draft' })).toBeVisible()
    await expect(d.getByRole('button', { name: 'Restore version' })).toBeEnabled()
    await expect([...document.querySelectorAll('.ws-vh-b :is(del, ins)')].map(el => el.textContent)).toEqual(['bốn'.normalize('NFD'), 'sáu'])
  },
}

export const RestoreTitleOnly: Story = {
  ...page(`/document/${ID}?v=history&n=2`, { setup: () => addHistory([
    { n: 3, date: 'Jan 15, 2027', time: '9:50 AM', title: TITLE, body: body(2) },
    { n: 2, date: 'Jan 15, 2027', time: '9:40 AM', title: 'Kiosk draft' },
    { n: 1, date: 'Jan 15, 2027', time: '9:10 AM' },
  ]) }),
  name: 'Restore changes only the title',
  play: async () => {
    const d = within(await dialog())
    await expect(d.getByRole('heading', { name: 'Kiosk draft' })).toBeVisible()
    const restore = d.getByRole('button', { name: 'Restore version' })
    await expect(restore).toBeEnabled()
    await expect(restore).toHaveAccessibleDescription('Restoring version 2 changes the title.')
    await userEvent.click(d.getByRole('radio', { name: 'Version 1' }))
    await expect(restore).toHaveAccessibleDescription(/Restoring this version changes the title/)
    await userEvent.click(restore)
    const doc = getState().documents.find(one => one.id === ID)!
    await expect(doc.title).toBe('Kiosk draft')
    await expect(doc.body?.map(b => 'text' in b && b.text)).toEqual(body(2).map(b => 'text' in b && b.text))
    await expect(doc.revisions!.map(r => r.n)).toEqual([4, 3, 2, 1])
  },
}

export const RestoreNewestTitle: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([{ n: 1, date: 'Jan 15, 2027', time: '9:10 AM', title: 'Kiosk draft' }]) }),
  name: 'Restore the newest saved title after a rename',
  play: async () => {
    const d = within(await dialog())
    const restore = d.getByRole('button', { name: 'Restore version' })
    await expect(restore).toBeEnabled()
    await expect(restore).toHaveAccessibleDescription('Restoring version 1 changes the title.')
    await userEvent.click(restore)
    await expect(getState().documents.find(doc => doc.id === ID)!.title).toBe('Kiosk draft')
  },
}

export const SaveRenameRestore: Story = {
  ...page(`/document/${ID}`, { setup: () => {
    addHistory([{ n: 1, date: 'Jan 15, 2027', time: '9:10 AM' }])
    update(s => ({ documents: s.documents.map(doc => doc.id === ID ? { ...doc, body: body(2) } : doc) }))
  } }),
  name: 'Save, rename and restore a document',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: 'Save version' }))
    await screen.findByText('Version 2 saved')
    await expect(getState().documents.find(doc => doc.id === ID)!.revisions![0]).toMatchObject({ title: TITLE })
    const field = screen.getByRole('textbox', { name: 'Title' })
    await userEvent.clear(field)
    await userEvent.type(field, 'Renamed kiosk notes')
    await userEvent.click(screen.getByRole('button', { name: 'Document options' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Version history' }))
    const d = within(await screen.findByRole('dialog', { name: 'History for Renamed kiosk notes' }))
    await userEvent.click(d.getByRole('button', { name: 'Restore version' }))
    const restored = getState().documents.find(doc => doc.id === ID)!
    await expect(restored.title).toBe(TITLE)
    await expect(restored.revisions![1]).toMatchObject({ title: 'Renamed kiosk notes' })
  },
}

const costs = (chairs: string): Block => ({ id: 'c-t', type: 'table', rows: [['Mục', 'Số tiền'], ['Bàn', '4.200.000 đ'], ['Ghế', chairs], ['Đèn', '900.000 đ']] })

export const TableAmountChanged: Story = {
  ...page(`/document/${ID}?v=history&n=1`, { setup: () => addPlan([costs('8.200.000 đ')], [costs('7.500.000 đ')]) }),
  name: 'One new amount in a table is marked in its own cell',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('Restoring version 1 rewrites 1 block.')).toBeVisible())
    await expect(d.getAllByRole('table')).toHaveLength(1)
    await expect(d.getByRole('toolbar', { name: 'History' })).toHaveTextContent('1 of 1')
    const texts = (tag: string) => [...document.querySelectorAll(`.ws-vh-table ${tag}`)].map(el => el.textContent)
    await expect([texts('del'), texts('ins')]).toEqual([['8.200.000'], ['7.500.000']])
    await userEvent.click(d.getByRole('switch', { name: 'Highlight changes' }))
    await waitFor(() => expect([texts('del'), texts('ins')]).toEqual([[], []]))
    await expect(d.getByRole('cell', { name: '7.500.000 đ' })).toBeVisible()
  },
}

const COSTS: Block[] = [{ id: 'm-1', type: 'h', text: 'Chi phí' }, { id: 'm-2', type: 'p', text: 'Tổng cộng 12.400.000 đ cho phòng họp mới.' }]
const PLAN: Block[] = [{ id: 'm-3', type: 'h', text: 'Lịch làm việc' }, { id: 'm-4', type: 'p', text: 'Bắt đầu ngày 05/01/2027.' }, { id: 'm-5', type: 'p', text: 'Người phụ trách: Lan.' }]

export const ChapterMoved: Story = {
  ...page(`/document/${ID}?v=history&n=1`, { setup: () => addPlan([...PLAN, ...COSTS], [...COSTS, ...PLAN]) }),
  name: 'A chapter that only moved is told as moved',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('Restoring version 1 moves 2 blocks.')).toBeVisible())
    await expect([marked('removed'), marked('added')]).toEqual([[], []])
    await expect(marked('changed')).toEqual(['Chi phí', 'Tổng cộng 12.400.000 đ cho phòng họp mới.'])
    await expect(d.getByRole('toolbar', { name: 'History' })).toHaveTextContent('1 of 2, moved')
  },
}

export const ChapterMovedAndChanged: Story = {
  ...page(`/document/${ID}?v=history&n=1`, { setup: () => addPlan([...PLAN, COSTS[0]!, { ...COSTS[1]!, text: 'Tổng cộng 12.900.000 đ cho phòng họp mới.' } as Block], [...COSTS, ...PLAN]) }),
  name: 'A block that moved and changed shows both',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('Restoring version 1 rewrites 1 block and moves 2 blocks.')).toBeVisible())
    await expect([...document.querySelectorAll('.ws-vh-b :is(del, ins)')].map(el => el.textContent)).toEqual(['12.900.000', '12.400.000'])
    await userEvent.click(d.getByRole('button', { name: 'Next change' }))
    await expect(d.getByRole('toolbar', { name: 'History' })).toHaveTextContent('2 of 2, moved')
  },
}

function addTwoWays() {
  const me = getState().session.me
  const goal: Block = { id: 'c-h', type: 'h', text: 'Where the kiosk stands' }
  const now: Block[] = [goal, { id: 'c-1', type: 'p', text: 'Send the alert email.' }]
  const legan: Block[] = [...now, { id: 'c-2', type: 'p', text: LEGAN_LINE }]
  const tab: Block[] = [...legan, { id: 'c-3', type: 'p', text: TAB_LINE }]
  update(s => ({
    documents: [{
      id: ID, title: TITLE, owner: me, pinned: false, body: now, team: 'mkt', visibility: 'Advisory', revision: 4,
      revisions: [
        { n: 4, who: me, date: 'Jan 15, 2027', time: '8:16 PM', reason: 'conflict', applied: false, body: tab },
        { n: 3, who: 'legan', date: 'Jan 15, 2027', time: '8:12 PM', reason: 'agent_not_applied', applied: false, body: legan },
        { n: 2, who: me, date: 'Jan 15, 2027', time: '8:10 PM', body: now },
        { n: 1, who: me, date: 'Jan 15, 2027', time: '8:06 PM', body: [goal] },
      ] satisfies Row[] as DocRevision[],
      updated: 'Jan 15', group: 'week', touched: Date.now(),
    }, ...s.documents],
  }))
}

export const CompareTwoWays: Story = {
  ...page(`/document/${ID}?v=history&n=4`, { setup: addTwoWays }),
  name: 'Compare with current or the version before',
  play: async () => {
    const d = within(await dialog())
    const says = 'Restoring version 4 brings back 2 blocks.'
    await waitFor(() => expect(d.getByText(says)).toBeVisible())
    const switcher = d.getByRole('radiogroup', { name: 'Compare with' })
    await expect(d.getByText('Compare with')).toBeVisible()
    await expect(within(switcher).getByRole('radio', { name: 'Current text' })).toHaveAttribute('aria-checked', 'true')
    await expect(marked('added')).toEqual([LEGAN_LINE, TAB_LINE])
    const sentence = d.getByText(says).getBoundingClientRect(), choices = switcher.getBoundingClientRect()
    if (window.innerWidth > 760) await expect(Math.abs((sentence.top + sentence.bottom - choices.top - choices.bottom) / 2), 'the choice is on the line of the sentence').toBeLessThanOrEqual(1)
    else await expect(choices.top, 'the choice is under the sentence').toBeGreaterThanOrEqual(sentence.bottom)
    await userEvent.click(within(switcher).getByRole('radio', { name: 'Version 3' }))
    await waitFor(() => expect(d.getByText('What version 4 changed from version 3.')).toBeVisible())
    await expect(marked('added')).toEqual([TAB_LINE])
    await userEvent.click(within(switcher).getByRole('radio', { name: 'Current text' }))
    await waitFor(() => expect(d.getByText(says)).toBeVisible())
  },
}

const COMPARE_TWO_WAYS = 'pages-document-history--compare-two-ways'

export const CompareAt360: Story = {
  ...inFrame(COMPARE_TWO_WAYS, 360, 'Version history at 360 px'),
  name: 'Compare with current or the version before, in a 360px window',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, COMPARE_TWO_WAYS, found => found.querySelector('.ws-vh-compare [role=radio]') && found.querySelector('.ws-vh-says p:last-child')?.textContent)
    await doc.fonts.ready
    const pane = doc.querySelector('.ws-vh-main')!.getBoundingClientRect()
    const words = doc.createRange()
    words.selectNodeContents(doc.querySelector('.ws-vh-says p:last-child')!)
    await expect(new Set([...words.getClientRects()].map(rect => Math.round(rect.top))).size, 'lines the sentence takes').toBeLessThanOrEqual(2)
    for (const choice of doc.querySelectorAll('.ws-vh-compare [role=radio]')) {
      const at = choice.getBoundingClientRect()
      await expect(at.left, 'the choice starts inside the dialog').toBeGreaterThanOrEqual(pane.left)
      await expect(at.right, 'the choice ends inside the dialog').toBeLessThanOrEqual(pane.right)
    }
  },
}

const KIOSK = 'data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" width="320" height="120"><rect width="320" height="120" fill="#8a94a6"/></svg>')

function addTakenOut() {
  const me = getState().session.me
  const goal: Block = { id: 'c-h', type: 'h', text: 'Where the kiosk stands' }
  const before: Block[] = [
    goal,
    { id: 'c-1', type: 'p', text: LEGAN_LINE },
    { id: 'c-2', type: 'table', text: '', rows: [['Site', 'Source'], ['Riverside', 'Field notes']], cellHtml: [[null, null], [null, '<a href="https://example.com/notes">Field notes</a>']] },
    { id: 'c-3', type: 'issue', ref: getState().issues[0]!.id },
    { id: 'c-4', type: 'picture', file: KIOSK, alt: 'The kiosk beside the river', width: 320, height: 120 },
  ]
  update(s => ({
    documents: [{
      id: ID, title: TITLE, owner: me, pinned: false, body: [goal], team: 'mkt', visibility: 'Advisory', revision: 2,
      revisions: [
        { n: 2, who: me, date: 'Jan 15, 2027', time: '8:14 PM', body: [goal] },
        { n: 1, who: me, date: 'Jan 15, 2027', time: '8:06 PM', body: before },
      ],
      updated: 'Jan 15', group: 'week', touched: Date.now(),
    }, ...s.documents],
  }))
}

export const TakenOut: Story = {
  ...page(`/document/${ID}?v=history`, { setup: addTakenOut }),
  name: 'A paragraph, a table, a link and a picture that were taken out',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('What version 2 changed from version 1.')).toBeVisible())
    const look = (el: Element) => { const { color, textDecorationLine } = getComputedStyle(el); return { color, textDecorationLine } }
    const words = look(document.querySelector('.ws-vh-b.is-removed p')!)
    await expect(words.textDecorationLine).toBe('line-through')
    const others = [...document.querySelectorAll('.ws-vh-b.is-removed :is(th, td, td a, .ws-vh-link, figcaption)')]
    await expect(others, 'four cells, the link in one of them, the linked issue, and the words under the picture').toHaveLength(7)
    for (const el of others) await expect(look(el), el.textContent).toEqual(words)
  },
}

export const NotAppliedCompare: Story = {
  ...page(`/document/${ID}?v=history&n=40`, { setup: () => addHistory(manyVersions().slice(0, 6)) }),
  name: 'A not-applied version over the current one',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByText('Restoring version 40 brings back 1 block and rewrites 1 block.')).toBeVisible())
    await expect(d.queryByRole('radiogroup', { name: 'Compare with' })).toBeNull()
    await expect(d.getByText('Compared with the current text')).toBeVisible()
  },
}

export const VersionInAddress: Story = {
  ...page(`/document/${ID}?v=history&n=36`, { setup: () => addHistory(manyVersions()) }),
  name: 'A version opened from its address',
  play: async () => {
    const d = within(await dialog())
    await expect(option(d, 36)).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(option(d, 35))
    await waitFor(() => expect(getRoute().query).toEqual({ v: 'history', n: '35' }))
    await expect(option(d, 35)).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(getRoute().query['n']).toBe('34'))
    await expect(d.queryByRole('status')).toBeNull()
  },
}

export const VersionGone: Story = {
  ...page(`/document/${ID}?v=history&n=99`, { setup: () => addHistory(manyVersions().slice(0, 6)) }),
  name: 'A link to a version that is gone',
  play: async () => {
    const d = within(await dialog())
    await waitFor(() => expect(d.getByRole('status')).toHaveTextContent('There is no version 99. Showing the current one.'))
    await expect(option(d, 39)).toHaveAttribute('aria-selected', 'true')
    await userEvent.click(option(d, 40))
    await waitFor(() => expect(d.queryByText(/There is no version/)).toBeNull())
  },
}

export const Keyboard: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory(manyVersions().slice(0, 6)) }),
  name: 'Keyboard and screen reader',
  play: async () => {
    const d = within(await dialog())
    const current = d.getByRole('option', { name: named('Version 39, Jan 15 8:12 PM, Current, You, Restored version 36') })
    await waitFor(() => expect(current).toHaveFocus())
    await expect(current).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowDown}')
    const legan = d.getByRole('option', { name: named('Version 38, Jan 15 8:09 PM, Legan, Not applied, edited while Legan worked') })
    await waitFor(() => expect(legan).toHaveFocus())
    await expect(legan).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{ArrowUp}{ArrowUp}')
    await waitFor(() => expect(d.getByRole('option', { name: named('Version 40, Jan 15 8:12 PM, You, Not applied, edited elsewhere') })).toHaveFocus())
    await expect(d.getByRole('option', { name: named('Version 35, Jan 14, 4:30 PM, ' + LONG_NAME) })).toBeInTheDocument()
  },
}

const OLD_TAB_LINE = 'Typed in a tab that was offline.'

function addKept() {
  addCompare()
  update(s => ({
    documents: s.documents.map(d => d.id !== ID ? d : {
      ...d, revision: 4,
      revisions: [{ n: 4, who: getState().session.me, date: 'Jan 15, 2027', time: '8:12 PM', reason: 'conflict', applied: false, body: [...d.body!, { id: 'c-4', type: 'p', text: OLD_TAB_LINE }] } satisfies Row as DocRevision, ...d.revisions!],
    }),
    keptEdits: { [ID]: 4 },
  }))
}

const keptNote = (c: Scope) => c.findByText(/Your last edits weren’t applied because this document changed elsewhere/)

export const OldTabNote: Story = {
  ...page(`/document/${ID}`, { setup: addKept }),
  name: 'Old tab edits kept, not applied',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const note = await keptNote(c)
    await expect(note).toHaveTextContent('They’re kept as version 4.')
    const left = (el: Element) => Math.round(el.getBoundingClientRect().left)
    const title = c.getByRole('textbox', { name: 'Title' })
    await expect(Math.abs(left(canvasElement.querySelector('.ws-kept .banner-icon')!) - left(title))).toBeLessThanOrEqual(1)
    if (window.innerWidth >= 1440) await expect(canvasElement.querySelector('.ws-kept .banner-text')!.getBoundingClientRect().height).toBeLessThanOrEqual(18)
    await expect(c.queryByText(OLD_TAB_LINE)).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Compare' }))
    const d = within(await dialog())
    await expect(option(d, 4)).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(d.getByText('Compared with the current text')).toBeVisible())
    await waitFor(() => expect(d.getByText('Restoring version 4 brings back 1 block.')).toBeVisible())
    await expect(document.querySelector('.ws-vh-b.is-added')).toHaveTextContent(OLD_TAB_LINE)
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + TITLE })).toBeNull())
    await expect(c.queryByText(/changed elsewhere/)).toBeNull()
  },
}

export const OldTabNoteDismissed: Story = {
  ...page(`/document/${ID}`, { setup: addKept }),
  name: 'Old tab note, dismissed',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await keptNote(c)
    await new Promise(resolve => setTimeout(resolve, 1000))
    await expect(c.getByText(/changed elsewhere/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Dismiss note' }))
    await waitFor(() => expect(c.queryByText(/changed elsewhere/)).toBeNull())
    await expect(getState().keptEdits).toEqual({})
  },
}

const DECK = 'history-deck'
const mixed = (): Row[] => [
  { n: 7, date: 'Jan 15, 2027', time: '12:40 PM', reason: 'saved', kept: false },
  { n: 6, date: 'Jan 15, 2027', time: '12:20 PM', reason: 'saved', kept: false },
  { n: 5, date: 'Jan 15, 2027', time: '11:50 AM', reason: 'saved', kept: true },
  { n: 4, who: 'long', date: 'Jan 15, 2027', time: '10:30 AM', reason: 'saved', kept: false },
  { n: 3, who: 'legan', date: 'Jan 15, 2027', time: '10:05 AM', reason: 'agent', kept: false },
  { n: 1, date: 'Jan 14, 2027', time: '9:00 AM' },
]
const titles = (d: Scope) => d.getAllByRole('option').map(title)

export const AutosavesAndVersions: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory(mixed()) }),
  name: 'Autosaves among saved versions',
  play: async () => {
    const d = within(await dialog())
    await expect(titles(d)).toEqual(['Autosaved', 'Version 5', 'Autosaved', 'Version 3', 'Version 1'])
    const [top, , older] = d.getAllByRole('option')
    await expect(top).toHaveAttribute('aria-selected', 'true')
    await expect(top).toHaveTextContent('12:40 PM')
    await expect(top).toHaveTextContent('Current')
    await expect(top).not.toHaveTextContent('You')
    await expect(top).not.toHaveTextContent(/Version \d/)
    await expect(d.getByRole('option', { name: named('Autosaved, Jan 15 12:40 PM, versions 6 to 7, Current, Show all 2') })).toBe(top)
    await expect(d.getByRole('option', { name: named('Autosaved, Jan 15 10:30 AM, version 4, ' + LONG_NAME) })).toBe(older)
    await expect(older).not.toHaveTextContent(/Version \d/)
    await expect(older).toHaveTextContent(LONG_NAME)
    await expect(option(d, 5)).toHaveTextContent('You')
    await expect(option(d, 3)).toHaveTextContent('Legan')
    await waitFor(() => expect(d.getByText('What the 12:40 PM autosave changed from version 5.')).toBeVisible())
    await expect(parseFloat(getComputedStyle(top!.querySelector('b')!).fontWeight)).toBeLessThan(parseFloat(getComputedStyle(option(d, 5).querySelector('b')!).fontWeight))
    await userEvent.click(older!)
    await waitFor(() => expect(d.getByText(/^Restoring the 10:30 AM autosave /)).toBeVisible())
    await userEvent.click(d.getByRole('button', { name: 'Restore version' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + TITLE })).toBeNull())
    await expect(getState().documents.find(x => x.id === ID)!.revisions![0]).toMatchObject({ n: 8, reason: 'restore', restoredFrom: 4 })
  },
}

export const FoldedAutosaveAddress: Story = {
  ...page(`/document/${ID}?v=history&n=6`, { setup: () => addHistory(mixed()) }),
  name: 'A link to a folded autosave',
  play: async () => {
    const d = within(await dialog())
    const [top, held] = d.getAllByRole('option')
    await expect(titles(d)).toEqual(['Autosaved', 'Autosaved', 'Version 5', 'Autosaved', 'Version 3', 'Version 1'])
    await expect(top).toHaveTextContent('version 7')
    await expect(held).toHaveTextContent('version 6')
    await expect(held).toHaveAttribute('aria-selected', 'true')
    await expect(d.queryByText(/There is no version/)).toBeNull()
  },
}

const severalDays = (): Row[] => [
  { n: 6, date: 'Jan 15, 2027', time: '12:40 PM', reason: 'saved', kept: false },
  { n: 5, date: 'Jan 15, 2027', time: '9:20 AM', reason: 'saved', kept: false },
  { n: 4, date: 'Jan 14, 2027', time: '6:10 PM', reason: 'saved', kept: false },
  { n: 3, date: 'Jan 13, 2027', time: '4:30 PM', reason: 'saved', kept: false },
  { n: 2, date: 'Jan 13, 2027', time: '2:15 PM', reason: 'saved', kept: false },
  { n: 1, date: 'Jan 12, 2027', time: '9:00 AM' },
]

export const AutosavesOfSeveralDays: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory(severalDays()) }),
  name: 'Each day has one autosave row, and a row that holds several opens to show them',
  play: async () => {
    const d = within(await dialog())
    const holding = (text: string) => d.getAllByRole('option').find(row => row.textContent.includes(text))!
    await expect(titles(d)).toEqual(['Autosaved', 'Autosaved', 'Autosaved', 'Version 1'])
    await expect(holding('versions 2 to 3')).toHaveTextContent('Show all 2')
    await expect(holding('version 4')).not.toHaveTextContent('Show all')
    await userEvent.click(holding('versions 2 to 3'))
    await expect(titles(d)).toEqual(['Autosaved', 'Autosaved', 'Autosaved', 'Autosaved', 'Version 1'])
    await expect(holding('version 3')).toHaveFocus()
    await expect(holding('versions 5 to 6')).toHaveTextContent('Show all 2')
    await userEvent.keyboard('{ArrowDown}')
    await waitFor(() => expect(holding('version 2')).toHaveAttribute('aria-selected', 'true'))
    await waitFor(() => expect(d.getByText(/^Restoring the 2:15 PM autosave /)).toBeVisible())
    await userEvent.click(d.getByRole('button', { name: 'Restore version' }))
    await waitFor(() => expect(getState().documents.find(x => x.id === ID)!.revisions![0]).toMatchObject({ n: 7, reason: 'restore', restoredFrom: 2 }))
  },
}

const FOLDED = 'pages-document-history--folded-autosave-address'

export const AutosaveNumbersAt320: Story = {
  ...inFrame(FOLDED, 320, 'Version history with autosaves at 320 pixels'),
  name: 'Autosave rows keep their number, date and person inside at 320 pixels',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, FOLDED, found => found.querySelectorAll('.ws-vh-rev').length === 6)
    await doc.fonts.ready
    const [top, , , older] = within(doc.body).getAllByRole('option')
    await expect(top).toHaveTextContent('12:40 PM')
    await expect(top).toHaveTextContent('version 7')
    await expect(older).toHaveTextContent('10:30 AM')
    await expect(older).toHaveTextContent('version 4')
    await expect(older).toHaveTextContent(LONG_NAME)
    for (const row of [top!, older!]) {
      const outer = row.getBoundingClientRect()
      for (const part of row.querySelectorAll('.ws-vh-when > :not(.sr-only), .ws-vh-who')) {
        const inner = part.getBoundingClientRect()
        await expect(inner.left, `${part.textContent} starts inside its row`).toBeGreaterThanOrEqual(outer.left)
        await expect(inner.right, `${part.textContent} ends inside its row`).toBeLessThanOrEqual(outer.right)
        await expect(inner.height, `${part.textContent} is shown`).toBeGreaterThan(0)
      }
    }
  },
}

export const AutosaveRestoredRow: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([{ n: 8, date: 'Jan 15, 2027', time: '1:10 PM', reason: 'restore', restoredFrom: 4 }, ...mixed()]) }),
  name: 'A restored autosave',
  play: async () => {
    const d = within(await dialog())
    await expect(titles(d)).toEqual(['Version 8', 'Autosaved', 'Autosaved', 'Version 5', 'Autosaved', 'Version 3', 'Version 1'])
    await expect(option(d, 8)).toHaveTextContent('Restored an autosave')
    await expect(d.getAllByRole('option')[1]).toHaveTextContent('version 7')
    await expect(d.getAllByRole('option')[2]).toHaveTextContent('version 6')
    await userEvent.click(d.getAllByRole('option')[1]!)
    await waitFor(() => expect(d.getByText(/^Restoring the 12:40 PM autosave /)).toBeVisible())
    const switcher = d.getByRole('radiogroup', { name: 'Compare with' })
    await userEvent.click(within(switcher).getByRole('radio', { name: 'The 12:20 PM autosave' }))
    await waitFor(() => expect(d.getByText('What the 12:40 PM autosave changed from the 12:20 PM autosave.')).toBeVisible())
  },
}

const DECK_TITLE = 'Riverside kiosk board update'
const ADDED = ['Phone stamp card trial starts in January', 'Small cup priced at 25,000 đồng before 8:00']

function addDeckHistory() {
  const me = getState().session.me
  const first = [
    slideFrom({ layout: 'title', title: DECK_TITLE, body: 'Board meeting, January 2027' }, 'dh-1'),
    slideFrom({ layout: 'action', title: 'Morning sales held at 410 cups a day', body: 'Queue peaks at 7:40\nOat milk is one order in five' }, 'dh-2'),
    slideFrom({ layout: 'action', title: 'Card payments passed cash for the first time', body: '58 percent of orders in December' }, 'dh-3'),
  ]
  const now = [...first, ...ADDED.map((title, i) => slideFrom({ layout: 'action', title, body: 'Proposed by Legan from the field notes' }, 'dh-add-' + i))]
  update(s => ({
    documents: [{
      id: DECK, kind: 'deck', title: DECK_TITLE, autoTitle: false, template: 'storyline', owner: me, pinned: false, body: [], team: 'mkt', visibility: 'Advisory',
      slides: now, updatedAt: '2027-01-15T10:20:00', updatedBy: 'legan', touched: Date.now(),
      versions: [
        { n: 2, at: '2027-01-15T10:20:00', by: 'legan', note: 'Added two slides from the field notes', slides: now },
        { n: 1, at: '2027-01-14T09:00:00', by: me, note: 'Created from Storyline', slides: first },
      ],
    }, ...s.documents],
  }))
}

const deckDialog = () => screen.findByRole('dialog', { name: 'History for ' + DECK_TITLE })

function addAutosavedDeckHistory() {
  addDeckHistory()
  const me = getState().session.me
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id !== DECK) return d
      const slides = d.slides!.map((slide, i) => i === 0 ? { ...slide, title: DECK_TITLE + ', final' } : slide)
      const middle = d.slides!.map((slide, i) => i === 0 ? { ...slide, title: DECK_TITLE + ', draft' } : slide)
      return { ...d, slides, versions: [
        { n: 4, at: '2027-01-15T12:40:00', by: me, note: '', kept: false, slides },
        { n: 3, at: '2027-01-15T11:20:00', by: me, note: '', kept: false, slides: middle },
        ...d.versions!,
      ] }
    }),
  }))
}

export const DeckAutosavesAndVersions: Story = {
  ...page(`/document/${DECK}?v=history`, { setup: addAutosavedDeckHistory }),
  name: 'Deck, autosaves among saved versions',
  play: async () => {
    const d = within(await deckDialog())
    await expect(titles(d)).toEqual(['Autosaved', 'Version 2', 'Version 1'])
    const top = d.getAllByRole('option')[0]
    await expect(top).toHaveTextContent('Current')
    await expect(top).toHaveTextContent('versions 3 to 4')
    await expect(top).not.toHaveTextContent('You')
    await waitFor(() => expect(d.getByText(/^What the \d+:40 [AP]M autosave changed from version 2\.$/)).toBeVisible())
    await userEvent.click(option(d, 2))
    await expect(within(d.getByRole('radiogroup', { name: 'Compare with' })).getByRole('radio', { name: 'Version 1' })).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + DECK_TITLE })).toBeNull())
    await waitFor(() => expect(screen.getByRole('button', { name: 'Save version' })).toBeEnabled())
    await expect(screen.queryByText(/Version \d saved/)).toBeNull()
  },
}

export const DeckCompareWithCurrent: Story = {
  ...page(`/document/${DECK}?v=history&n=1`, { setup: addDeckHistory }),
  name: 'Deck, restore takes two slides out',
  play: async () => {
    const d = within(await deckDialog())
    await expect(option(d, 1)).toHaveAttribute('aria-selected', 'true')
    await waitFor(() => expect(d.getByText('Compared with the current deck')).toBeVisible())
    await waitFor(() => expect(d.getByText('Restoring version 1 takes out 2 slides you have now.')).toBeVisible())
    const gone = [...document.querySelectorAll('.ws-vh .dr-slide[data-removed] .dr-title')].map(el => el.textContent.replace(/^Removed slide: /, ''))
    await expect(gone).toEqual(ADDED)
    await expect(document.querySelector('.ws-vh .dr-slide[data-removed]')).toHaveTextContent('Removed slide')
    await expect(parseFloat(getComputedStyle(document.querySelector('.ws-vh .dr-title')!).fontSize)).toBeGreaterThanOrEqual(15)
    await expect(d.getByRole('toolbar', { name: 'History' })).toHaveTextContent('1 of 2')
    for (const part of document.querySelectorAll('.ws-vh-when > *')) await expect(part.getBoundingClientRect().height).toBeLessThanOrEqual(20)
  },
}

export const DeckRestore: Story = {
  ...page(`/document/${DECK}?v=history&n=1`, { setup: () => {
    addDeckHistory()
    update(s => ({ documents: s.documents.map(doc => doc.id === DECK ? {
      ...doc, versions: doc.versions!.map(v => ({ ...v, title: v.n === 1 ? 'Kiosk board draft' : DECK_TITLE })),
    } : doc) }))
  } }),
  name: 'Deck, restored',
  play: async () => {
    const d = within(await deckDialog())
    await expect(d.getByRole('heading', { name: 'Kiosk board draft' })).toBeVisible()
    await expect(d.getByText('Restoring version 1 changes the title and takes out 2 slides you have now.')).toBeVisible()
    await userEvent.click(d.getByRole('button', { name: 'Restore version' }))
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + DECK_TITLE })).toBeNull())
    const deck = getState().documents.find(x => x.id === DECK)!
    await expect(deck.title).toBe('Kiosk board draft')
    await expect(deck.slides!.map(slide => slide.id)).toEqual(['dh-1', 'dh-2', 'dh-3'])
    await expect(deck.versions![0]).toMatchObject({ n: 3, note: 'Restored version 1' })
  },
}

export const DeckChanged: Story = {
  ...page(`/document/${DECK}?v=history`, { setup: addDeckHistory }),
  name: 'Deck, what a version changed',
  play: async () => {
    const d = within(await deckDialog())
    await expect(option(d, 2)).toHaveAttribute('aria-selected', 'true')
    await expect(option(d, 2)).toHaveTextContent('Added two slides from the field notes')
    await waitFor(() => expect(d.getByText('What version 2 changed from version 1.')).toBeVisible())
    const marked = [...document.querySelectorAll('.ws-vh .dr-slide[data-changed] .dr-title')].map(el => el.textContent.replace(/^Slide \d+: /, ''))
    await expect(marked).toEqual(ADDED)
    await expect(document.querySelectorAll('.ws-vh-day')).toHaveLength(0)
    await expect(option(d, 1)).toHaveTextContent(/Jan 14,( 2027,)? 9:00 AM/)
  },
}

const OLD_TAB_SLIDE = 'Delivery moves to the January 20 window'
const withKept = (deck: Doc, by: string, at: string) => ({
  ...deck,
  versions: [{ n: (deck.versions![0]?.n ?? 0) + 1, at, by, note: '', applied: false, slides: [...deck.slides!, slideFrom({ layout: 'action', title: OLD_TAB_SLIDE, body: 'Typed in a tab that was offline' }, 'kept-slide')] }, ...deck.versions!],
})

function addHistoryThread(open: string, { kept = false, view = null }: { kept?: boolean; view?: DocumentViewChoice | null } = {}) {
  addServerDocuments()
  const me = getState().session.me
  const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
  update(s => ({
    documents: s.documents.map(d => {
      if (d.id === 'deck-run-1') {
        const first = { ...d, ...withVersion(d, { note: '', by: 'legan', at: ago(30) }) }
        const slides = first.slides!.map((slide, i) => i === 0 ? { ...slide, title: 'Alert review, January' } : slide)
        const deck = { ...first, slides, ...withVersion({ ...first, slides }, { note: '', by: 'legan', at: ago(5) }) }
        return kept ? withKept(deck, me, ago(1)) : deck
      }
      if (d.id === 'doc-run-1') {
        const before = [block('h1' as BlockType, 'Land rights memo'), block('p', 'Land rent is due on Jan 15.')]
        return { ...d, revision: 2, revisions: [
          { n: 2, who: 'legan', date: 'Dec 16, 2026', time: '9:40 AM', body: d.body as Block[] },
          { n: 1, who: 'legan', date: 'Dec 16, 2026', time: '9:10 AM', body: before },
        ] }
      }
      return d
    }),
    ...(kept && { keptEdits: { 'deck-run-1': 3 } }),
    ...(view && { documentView: view }),
    agentSessions: [{
      id: 'story-history', issue: null, document: open, documents: ['doc-run-1', 'deck-run-1'], project: null, title: 'Prepare the land review',
      creator: me, createdAt: ago(40), seenAt: ago(1), agent: 'claude', sessionId: 'story-history', plan: null, folder: 'work-story-history',
      runs: [{ id: 'run-history-1', state: 'done', startedAt: ago(40), endedAt: ago(30), agent: 'claude', model: 'sonnet' }],
      activities: [
        { id: 'run-history-1-ask', runId: 'run-history-1', at: ago(40), type: 'prompt', body: 'Make a land review deck and a memo.' },
        { id: 'run-history-1-end', runId: 'run-history-1', at: ago(30), type: 'response', body: 'The deck and the memo are ready.' },
      ],
    }, ...s.agentSessions],
  }))
  return `/work/story-history?pane=${open}`
}

const paneOf = () => screen.findByRole('complementary', { name: 'Document pane' })
const historyOf = (title: string) => screen.findByRole('dialog', { name: 'History for ' + title })
const once = (row: Element, word: string) => row.textContent.split(word).length - 1

async function backOneLevel(title: string) {
  const d = await historyOf(title)
  for (const row of within(d).getAllByRole('option')) await expect(once(row, 'Legan')).toBe(1)
  const close = within(d).getByRole('button', { name: 'Close' })
  await expect(close.getBoundingClientRect().top - d.getBoundingClientRect().top).toBeLessThan(64)
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + title })).toBeNull())
  const pane = await paneOf()
  await waitFor(() => expect(pane).toBeVisible())
}

export const PaneDeckHistory: Story = {
  ...page('/work', { setup: () => addHistoryThread('deck-run-1') }),
  name: 'Deck history from a Work thread',
  play: async () => {
    const p = within(await paneOf())
    await userEvent.click(await p.findByRole('button', { name: 'Version history' }))
    await backOneLevel('Land review deck')
    await expect(p.getByRole('radiogroup', { name: 'View' })).toBeVisible()
    await expect(p.getByRole('button', { name: 'Version history' })).toHaveFocus()
    await iconMatchesMenu(p, p.getByRole('button', { name: 'Version history' }))
  },
}

export const PaneDocumentHistory: Story = {
  ...page('/work', { setup: () => addHistoryThread('doc-run-1') }),
  name: 'Document history from a Work thread',
  play: async () => {
    const p = within(await paneOf())
    await userEvent.click(await p.findByRole('button', { name: /Document metadata/ }))
    await userEvent.click(await screen.findByRole('button', { name: /Open document history/ }))
    await backOneLevel('Land rights memo')
    await expect(p.getByRole('textbox', { name: 'Title' })).toBeVisible()
  },
}

const deckKept = (view: NonNullable<DocumentViewChoice['deck']>) => () => {
  addDeckHistory()
  const me = getState().session.me
  update(s => ({
    documents: s.documents.map(d => d.id === DECK ? withKept(d, me, '2027-01-15T10:30:00') : d),
    keptEdits: { [DECK]: 3 },
    documentView: { deck: view },
  }))
}
const deckNote = (c: Scope) => c.findByText(/Your last edits weren’t applied because this deck changed elsewhere/)
const leftOf = (el: Element) => Math.round(el.getBoundingClientRect().left)
const onTitleEdge = async (root: HTMLElement, title: Element) => {
  await waitFor(() => expect(Math.abs(leftOf(root.querySelector('.ws-kept .banner-icon')!) - leftOf(title))).toBeLessThanOrEqual(1))
}
const oneRowBar = async (root: HTMLElement) => {
  const bar = within(root).getByRole('radiogroup', { name: 'View' }).parentElement!
  const middles = [...bar.children].map(el => el.getBoundingClientRect()).filter(r => r.height >= 16).map(r => r.top + r.height / 2)
  await expect(Math.max(...middles) - Math.min(...middles)).toBeLessThanOrEqual(4)
}
async function compareKept(c: Scope, versionCount: number) {
  await userEvent.click(c.getByRole('button', { name: 'Compare' }))
  const d = within(await deckDialog())
  await expect(option(d, versionCount)).toHaveAttribute('aria-selected', 'true')
  await waitFor(() => expect(d.getByText('Compared with the current deck')).toBeVisible())
  await waitFor(() => expect(d.getByText('Restoring version 3 brings back 1 slide.')).toBeVisible())
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + DECK_TITLE })).toBeNull())
  await expect(c.queryByText(/this deck changed elsewhere/)).toBeNull()
}

export const DeckOldTabNote: Story = {
  ...page(`/document/${DECK}`, { setup: deckKept('reading') }),
  name: 'Deck old tab note, Reading',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await deckNote(c)).toHaveTextContent('They’re kept as version 3.')
    await onTitleEdge(canvasElement, c.getByRole('textbox', { name: 'Title' }))
    await oneRowBar(canvasElement)
    await compareKept(c, 3)
  },
}

export const DeckOldTabNoteLayout: Story = {
  ...page(`/document/${DECK}`, { setup: deckKept('layout') }),
  name: 'Deck old tab note, Layout',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await deckNote(c)
    await onTitleEdge(canvasElement, c.getByRole('textbox', { name: 'Title' }))
    await oneRowBar(canvasElement)
    const note = canvasElement.querySelector('.ws-kept .banner')!.getBoundingClientRect()
    const head = canvasElement.querySelector('.dk-head')!.getBoundingClientRect()
    const title = c.getByRole('textbox', { name: 'Title' }).getBoundingClientRect()
    await expect(note.top).toBeGreaterThanOrEqual(head.top)
    await expect(note.bottom).toBeLessThanOrEqual(head.bottom)
    await expect(note.top >= title.bottom - 2 || note.top <= title.top).toBe(true)
    for (const control of [...canvasElement.querySelectorAll('.dk-stage button')].filter(el => !el.closest('.dk-head'))) {
      const r = control.getBoundingClientRect()
      if (r.height && r.top < note.bottom && r.bottom > note.top && r.left < note.right && r.right > note.left) await expect(control).toBeNull()
    }
    const canvas = () => canvasElement.querySelector('.dk-canvas-wrap')!.getBoundingClientRect()
    const before = canvas()
    await userEvent.click(c.getByRole('button', { name: 'Dismiss note' }))
    await waitFor(() => expect(c.queryByText(/this deck changed elsewhere/)).toBeNull())
    await expect([canvas().top, canvas().height]).toEqual([before.top, before.height])
  },
}

const SPLIT = 'legan.split.work-session'

export const PaneDeckOldTabNote: Story = {
  ...page('/work', { setup: () => { localStorage.removeItem(SPLIT); return addHistoryThread('deck-run-1', { kept: true, view: { deck: 'reading' } }) } }),
  name: 'Deck old tab note in a Work thread',
  play: async () => {
    const pane = await paneOf()
    const p = within(pane)
    await within(pane).findByText(/this deck changed elsewhere/)
    await onTitleEdge(pane, p.getByRole('textbox', { name: 'Title' }))
    await oneRowBar(pane)
    await userEvent.click(p.getByRole('button', { name: 'Compare' }))
    const d = within(await historyOf('Land review deck'))
    await expect(option(d, 3)).toHaveAttribute('aria-selected', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for Land review deck' })).toBeNull())
    await waitFor(() => expect(pane).toBeVisible())
  },
}

export const PaneDeckOldTabNoteNarrow: Story = {
  ...page('/work', { setup: () => { localStorage.setItem(SPLIT, '5000'); return addHistoryThread('deck-run-1', { kept: true, view: { deck: 'layout' } }) } }),
  name: 'Deck old tab note in a narrow Work thread pane',
  play: async () => {
    const pane = await paneOf()
    await within(pane).findByText(/this deck changed elsewhere/)
    await oneRowBar(pane)
    await expect(pane.querySelector('.ws-kept .banner-text')!.getBoundingClientRect().height).toBeGreaterThan(0)
    const box = pane.querySelector('.ws-kept .banner')!.getBoundingClientRect()
    const column = pane.querySelector('.ws-kept')!.parentElement!.getBoundingClientRect()
    await expect(Math.round(box.left)).toBe(Math.round(column.left))
    await expect(Math.round(box.right)).toBeLessThanOrEqual(Math.round(column.right))
  },
}

const tipsAfter = () => {
  const seen: string[] = []
  const watch = new MutationObserver(() => { for (const tip of document.querySelectorAll('[role="tooltip"]')) seen.push(tip.textContent) })
  watch.observe(document.body, { childList: true, subtree: true })
  return { seen, stop: () => watch.disconnect() }
}

const escapeBack = async (button: HTMLElement) => {
  await deckDialog()
  await userEvent.keyboard('{ArrowDown}')
  const tips = tipsAfter()
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + DECK_TITLE })).toBeNull())
  await waitFor(() => expect(button).toHaveFocus())
  button.dispatchEvent(new FocusEvent('focusout', { bubbles: true }))
  button.dispatchEvent(new FocusEvent('focusin', { bubbles: true }))
  await new Promise(ok => setTimeout(ok, 700))
  tips.stop()
  await expect(tips.seen).toEqual([])
  await expect(screen.queryByRole('tooltip')).toBeNull()
}

export const DeckHistoryEscapeNoTooltip: Story = {
  ...page(`/document/${DECK}`, { setup: addDeckHistory }),
  name: 'Deck, Escape from history puts focus back without a tooltip, even when the window comes back',
  play: async () => {
    const button = await screen.findByRole('button', { name: 'Version history' })
    await userEvent.click(button)
    await escapeBack(button)
  },
}

export const DeckHistoryTabShowsTooltip: Story = {
  ...page(`/document/${DECK}`, { setup: addDeckHistory }),
  name: 'Deck, Tab onto history shows its tooltip, and Escape from history does not',
  play: async () => {
    const button = await screen.findByRole('button', { name: 'Version history' })
    button.focus()
    await userEvent.tab({ shift: true })
    await userEvent.tab()
    await expect(button).toHaveFocus()
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('Version history'))
    await userEvent.keyboard('{Enter}')
    await escapeBack(button)
  },
}

const iconOf = (el: Element) => el.querySelector('.ico svg')?.innerHTML ?? ''

async function iconMatchesMenu(scope: Scope | typeof screen, button: Element) {
  await userEvent.click(scope.getByRole('button', { name: 'Document options' }))
  const item = await screen.findByRole('menuitem', { name: 'Version history' })
  await expect(iconOf(button)).not.toBe('')
  await expect(iconOf(button)).toBe(iconOf(item))
  const remind = screen.queryByRole('menuitem', { name: 'Remind me' })
  if (remind) await expect(iconOf(button)).not.toBe(iconOf(remind))
  await userEvent.keyboard('{Escape}')
  await waitFor(() => expect(screen.queryByRole('menuitem', { name: 'Version history' })).toBeNull())
}

const besideSave = (button: HTMLElement) => {
  let item = button
  while (item.parentElement && !item.parentElement.querySelector('.dk-save-controls')) item = item.parentElement
  return expect(item.previousElementSibling?.classList.contains('dk-save-controls') ?? false).toBe(true)
}

export const ReportHistoryButton: Story = {
  ...page(`/document/${ID}`, { setup: () => addHistory([{ n: 2, date: 'Jan 15, 2027', time: '9:40 AM' }, { n: 1, date: 'Jan 15, 2027', time: '9:10 AM' }]) }),
  name: 'Report, the clock button beside Save version opens Version history',
  play: async () => {
    const button = await screen.findByRole('button', { name: 'Version history' })
    await besideSave(button)
    await userEvent.click(button)
    await dialog()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + TITLE })).toBeNull())
    await waitFor(() => expect(button.isConnected ? button : screen.getByRole('button', { name: 'Version history' })).toHaveFocus())
    await iconMatchesMenu(screen, screen.getByRole('button', { name: 'Version history' }))
  },
}

export const DeckHistoryMenuItem: Story = {
  ...page(`/document/${DECK}`, { setup: addDeckHistory }),
  name: 'Deck, Document options has Version history, and the clock sits beside Save version',
  play: async () => {
    await besideSave(await screen.findByRole('button', { name: 'Version history' }))
    await userEvent.click(screen.getByRole('button', { name: 'Document options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Version history' }))
    await deckDialog()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'History for ' + DECK_TITLE })).toBeNull())
    await iconMatchesMenu(screen, screen.getByRole('button', { name: 'Version history' }))
    await userEvent.click(screen.getByRole('button', { name: 'Document options' }))
    await waitFor(() => expect(screen.getByRole('menuitem', { name: 'Version history' })).toBeVisible())
  },
}

const REPORT_BODY: Block[] = [
  { id: 'r-1', type: 'h', level: 1, text: 'I. Bối cảnh thị trường' },
  { id: 'r-2', type: 'p', text: 'Thị trường cà phê đóng chai tăng khoảng 18% so với cùng kỳ năm trước.' },
  { id: 'r-3', type: 'p', text: 'Nhu cầu tập trung ở nhóm nhân viên văn phòng từ 22 đến 35 tuổi.' },
  { id: 'r-4', type: 'h', level: 2, text: '1. Quy mô và tốc độ tăng trưởng' },
  { id: 'r-5', type: 'callout', text: 'Các con số dự báo có sai số khoảng 5%.' },
  { id: 'r-6', type: 'h', level: 3, text: 'Nguồn số liệu' },
  { id: 'r-7', type: 'table', text: '', rows: [['Chỉ tiêu', 'Quý I'], ['Doanh thu', '1.240']] } as Block,
]

export const ReadsLikeTheDocument: Story = {
  ...page(`/document/${ID}?v=history`, { setup: () => addHistory([{ n: 1, date: 'Jan 15, 2027', time: '9:40 AM', body: REPORT_BODY }]) }),
  name: 'A version reads with the document\'s own heading sizes and spacing',
  play: async () => {
    const d = within(await dialog())
    const size = (name: string) => getComputedStyle(d.getByRole('heading', { name })).fontSize
    await expect(['I. Bối cảnh thị trường', '1. Quy mô và tốc độ tăng trưởng', 'Nguồn số liệu'].map(size), 'three heading levels, three sizes').toEqual(['25px', '21px', '18px'])
    const first = d.getByText(/tăng khoảng 18%/).closest('p')!.getBoundingClientRect()
    const second = d.getByText(/Nhu cầu tập trung/).closest('p')!.getBoundingClientRect()
    await expect(Math.round(second.top - first.bottom), 'paragraphs are 16px apart, as in Reading').toBeGreaterThanOrEqual(16)
    await expect(getComputedStyle(d.getByRole('cell', { name: '1.240' })).fontSize).toBe('15px')
  },
}

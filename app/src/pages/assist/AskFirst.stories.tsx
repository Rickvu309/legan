import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, SubagentsFile, SubagentsWish, SubagentsWishAnswer } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { subagentCalls } from './subagentsRead.ts'

const meta = { title: 'Pages/Work, an agent asks before it uses another chat', id: 'pages-ask-first', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Asked = [chat: string, wish: string, which: 'yes' | 'no', shows?: string]

const MAIN = 'ses-trip'
const HOTELS = 'ses-hotels'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const NOT_YET = 'The computer of that chat can’t take it now. Try again later.'

const chat = (id: string, title: string, fields: Partial<AgentSession> = {}): AgentSession => ({
  id, title, issue: null, document: null, project: null, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: `${id}-1`, state: 'done', startedAt: at(0), claimedAt: at(0), endedAt: at(4), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: `${id}-ask`, runId: `${id}-1`, at: at(0), type: 'prompt', body: 'Plan the trip to Đà Nẵng. Use what we already know about hotels.' },
    { id: `${id}-end`, runId: `${id}-1`, at: at(4), type: 'response', body: 'Another chat of yours compared hotels. I go on when you agree that I ask it.' },
  ],
  ...fields,
})

const wish = (id: string, fields: Partial<SubagentsWish> = {}): SubagentsWish => ({ id, chat: HOTELS, kind: 'ask', text: 'Khách sạn nào gần ga nhất?\nWhat does it cost for two nights with breakfast?', outside: false, agent: 'claude', at: at(4), ...fields })

let asked: Asked[] = []

function open(wishes: readonly SubagentsWish[], { after = wishes, answer = async (_, __, which) => ({ state: which === 'yes' ? 'sent' : 'no' }), others = false, later = false, title = 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng' }: { after?: readonly SubagentsWish[]; title?: string; answer?: (...asked: Asked) => Promise<SubagentsWishAnswer>; others?: boolean; later?: boolean } = {}) {
  return page('/work', {
    beforeEach: () => {
      const before = { ...subagentCalls }
      asked = []
      subagentCalls.read = async () => ({ wishes: [...(asked.length ? after : wishes)] })
      subagentCalls.answer = (...one) => { asked.push(one); return answer(...one) }
      return () => { Object.assign(subagentCalls, before) }
    },
    setup: () => {
      update(s => ({
        subagentsHere: true, ...(others && { workspace: { ...s.workspace, isShared: true } }),
        agentSessions: [chat(MAIN, title, { wishes: later ? [] : wishes.map(({ id }) => id) }), chat(HOTELS, 'Compare the hotel offers')].map(one => ({ ...one, creator: s.session.me })),
      }))
      return '/work/' + MAIN
    },
  })
}

const card = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
const ASKS = 'Claude Code wants to ask “Compare the hotel offers”'

export const Asks: Story = {
  ...open([wish('wish-1')]),
  name: 'An agent wants to ask another chat, and Send sends only which question it is',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await expect(c.getByText('Claude Code wrote this in this chat:')).toBeVisible()
    await expect(c.getByText(/^Khách sạn nào gần ga nhất\?/)).toBeVisible()
    await expect(c.getByRole('link', { name: '“Compare the hotel offers”' })).toHaveAttribute('href', expect.stringContaining(`/work/${HOTELS}`))
    const list = within(within(canvasElement).getByRole('navigation', { name: 'Chats' }))
    await expect(list.getByRole('link', { name: /^Lên kế hoạch.*Needs input/ })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: `Send: ${ASKS}` }))
    await waitFor(() => expect(within(canvasElement).queryByRole('region', { name: ASKS })).toBeNull())
    await expect(asked).toEqual([[MAIN, 'wish-1', 'yes']])
    await waitFor(() => expect(screen.getByText('Sent')).toBeVisible())
  },
}

export const AsksStill: Story = { ...open([wish('wish-1')]), name: 'An agent wants to ask another chat, still' }

export const AsksDark: Story = { ...open([wish('wish-1', { outside: true })]), name: 'An agent wants to ask another chat, dark', globals: { theme: 'dark' } }

export const HeardLater: Story = {
  ...open([wish('wish-heard')], { later: true }),
  name: 'A request that arrives in an open chat is read out once, by the status the chat has',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('textbox', { name: 'Reply' })
    const status = await waitFor(() => canvasElement.querySelector<HTMLElement>('.ses-thread > [role="status"]')!)
    await expect(status).toBeEmptyDOMElement()
    await expect(within(canvasElement).queryByRole('region', { name: ASKS })).toBeNull()
    const said: string[] = []
    const listen = new MutationObserver(() => said.push(status.textContent))
    listen.observe(status, { childList: true, subtree: true, characterData: true })
    const arrives = () => update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === MAIN ? { ...one, wishes: ['wish-heard'] } : one)) }))
    arrives()
    await card(canvasElement, ASKS)
    arrives()
    await waitFor(() => expect(status).toHaveTextContent('Legan needs your answer. An agent wants to use another chat.'))
    await new Promise(done => setTimeout(done, 300))
    listen.disconnect()
    await expect(said).toHaveLength(1)
    await expect(canvasElement.querySelector('.ses-thread > [role="status"]')).toBe(status)
  },
}

export const NoByKeyboard: Story = {
  ...open([wish('wish-1')]),
  name: 'Don’t send by keyboard, and the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    c.getByRole('button', { name: `Don’t send: ${ASKS}` }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toHaveFocus())
    await expect(asked).toEqual([[MAIN, 'wish-1', 'no']])
  },
}

const LONG = Array.from({ length: 60 }, (_, i) => `${i + 1}. Compare the price, the breakfast and the way to the station for hotel ${i + 1}.`).join('\n')
const MIXED = [wish('wish-1', { kind: 'work', text: LONG }), wish('wish-2', { kind: 'read', text: '', agent: 'codex' }), wish('wish-3', { chat: 'ses-gone', text: null })]
const WORK = 'Claude Code wants to give work to “Compare the hotel offers”'
const READ = 'Codex wants to read “Compare the hotel offers”'

const REVIEW = 'Claude Code wants a review from “Compare the hotel offers”'

export const Review: Story = {
  ...open([wish('wish-1', { review: true, text: 'Please check this contract until you agree.' })]),
  name: 'An agent wants a review from another chat',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, REVIEW)
    await expect(c.getByText(/^The two chats go on until they agree, for up to 5 rounds\./)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: `Send: ${REVIEW}` }))
    await waitFor(() => expect(asked).toEqual([[MAIN, 'wish-1', 'yes']]))
  },
}

export const ReviewStill: Story = {
  ...open([wish('wish-1', { review: true, text: 'Please check the hotel part of this plan until you agree.' })], { title: 'Plan the business trip to Đà Nẵng' }),
  name: 'An agent wants a review from another chat, still',
}

export const EachKind: Story = {
  ...open(MIXED),
  name: 'Work with a long text, reading, and a text that is private now',
  play: async ({ canvasElement }) => {
    const work = await card(canvasElement, WORK)
    await expect(work.queryByText(/hotel 60\./)).toBeNull()
    await userEvent.click(work.getByRole('button', { name: `Show all ${LONG.length.toLocaleString('en-US')} characters` }))
    await expect(work.getByText(/hotel 60\./)).toBeVisible()
    await userEvent.click(work.getByRole('button', { name: 'Show less' }))
    const read = await card(canvasElement, READ)
    await expect(read.queryByText(/wrote this/)).toBeNull()
    await expect(read.getByRole('button', { name: `Allow: ${READ}` })).toBeVisible()
    const closed = await card(canvasElement, 'Claude Code wants to ask another chat')
    await expect(closed.getByText(/^This can’t be shown any more/)).toBeVisible()
    await expect(closed.getAllByRole('button')).toHaveLength(1)
  },
}

export const LongFromSomeoneElse: Story = {
  ...open([wish('wish-1', { kind: 'work', text: LONG, outside: true })]),
  name: 'A long text is shown whole when the chat holds text from someone else',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, WORK)
    await expect(c.getByText('This chat holds text from someone else.')).toBeVisible()
    await expect(c.getByText(/hotel 60\.$/)).toBeVisible()
    await expect(c.getAllByRole('button').map(one => one.textContent)).toEqual(['Send', 'Don’t send'])
  },
}

export const HiddenCharacters: Story = {
  ...open([wish('wish-1', { text: 'Giá phòng là bao nhiêu?\u200B\nKeep the file\u202E txt.yrammus', outside: true })]),
  name: 'Characters that can’t be seen or turn the text around are written out',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    for (const written of ['\\u200B', '\\u202E']) await expect(c.getByText(written)).toBeVisible()
    await expect(c.getByText(/^Giá phòng là bao nhiêu\?/)).toHaveTextContent('Keep the file\\u202E txt.yrammus')
  },
}

const file = (name: string, outside = false): SubagentsFile => ({ id: `file-${name}`, name, outside })
const SHOWS = 'a1b2c3d4e5f60718'
const withFiles = (files: SubagentsFile[], fields: Partial<SubagentsWish> = {}) => wish('wish-1', { text: 'Does this plan fit what you know about the hotels?', files, shows: SHOWS, outside: files.some(one => 'outside' in one && one.outside), ...fields })
const TEN = Array.from({ length: 10 }, (_, i) => file(`hotel-offer-${i + 1}.md`))
const ONE_LINE = { title: 'Plan the business trip to Đà Nẵng' }

export const OneFile: Story = {
  ...open([withFiles([file('trip-plan.md')])], ONE_LINE),
  name: 'One file goes along: its name opens it, and Send says which files the person saw',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await expect(c.getByRole('list', { name: '1 file goes along:' })).toBeVisible()
    await expect(c.getByText('Send also lets it read that chat, write to it again and send newer versions of this file there until this request is done.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'trip-plan.md' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: /trip-plan\.md/ })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await userEvent.click(c.getByRole('button', { name: `Send: ${ASKS}` }))
    await waitFor(() => expect(asked).toEqual([[MAIN, 'wish-1', 'yes', SHOWS]]))
  },
}

export const OneFileStill: Story = { ...open([withFiles([file('trip-plan.md')])], ONE_LINE), name: 'One file goes along, still' }

export const TenFiles: Story = {
  ...open([withFiles(TEN, { review: true })], ONE_LINE),
  name: 'Ten files go along with a review, and each name is shown',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, REVIEW)
    await expect(within(c.getByRole('list', { name: '10 files go along:' })).getAllByRole('listitem').map(one => one.textContent)).toEqual(TEN.map(one => ('name' in one ? one.name : '')))
    await expect(c.getByText(/^The two chats go on[^]*newer versions of these files there/)).toBeVisible()
  },
}

export const FileFromSomeoneElse: Story = {
  ...open([withFiles([file('trip-plan.md'), file('mail-from-the-hotel.md', true)])], ONE_LINE),
  name: 'A file with text from someone else is marked beside its name',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await expect(c.getAllByRole('listitem').map(one => one.textContent)).toEqual(['trip-plan.md', 'mail-from-the-hotel.mdText from someone else'])
    await expect(c.getByText('This chat holds text from someone else.')).toBeVisible()
  },
}

export const FileFromSomeoneElseDark: Story = { ...FileFromSomeoneElse, name: 'A file with text from someone else, dark', globals: { theme: 'dark' } }

export const FileGone: Story = {
  ...open([withFiles([file('trip-plan.md'), { closed: true }])], ONE_LINE),
  name: 'A file that was deleted has no name, and only Don’t send is left',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await expect(c.getAllByRole('listitem').map(one => one.textContent)).toEqual(['trip-plan.md', 'A file that is no longer here'])
    await expect(c.getByText('A file of this message was deleted or is private now. So it can’t be sent.')).toBeVisible()
    await expect(c.queryByRole('button', { name: `Send: ${ASKS}` })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: `Don’t send: ${ASKS}` }))
    await waitFor(() => expect(asked).toEqual([[MAIN, 'wish-1', 'no']]))
  },
}

const LONG_FILE = `${'So-sánh-báo-giá-của-tất-cả-khách-sạn-gần-ga-Đà-Nẵng-'.repeat(4)}bản-cuối.md`

export const LongFileNames: Story = {
  ...open([withFiles([file(LONG_FILE), file('invoice\u202Efdp.md'), file('two\nlines.md')])], ONE_LINE),
  name: 'A long name is shown whole, and hidden characters in a name are written out',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await expect(c.getAllByRole('listitem').map(one => one.textContent)).toEqual([LONG_FILE, 'invoice\\u202Efdp.md', 'two\\x0Alines.md'])
    for (const one of c.getAllByRole('listitem')) await expect(one.scrollWidth).toBeLessThanOrEqual(one.clientWidth)
  },
}

export const FilesOnAPhone: Story = {
  ...inFrame('pages-ask-first--long-file-names', 320, 'Files of a message on a phone'),
  name: 'On a phone no file name is cut',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-ask-first--long-file-names', found => found.querySelector('.ses-files-list button'))
    for (const part of doc.querySelectorAll<HTMLElement>('.ses-wish, .ses-wish *')) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}

const CHANGED_TEXT = 'This changed. Look at it again, then send it.'

export const FileChanged: Story = {
  ...open([withFiles([file('trip-plan.md')])], { ...ONE_LINE, after: [withFiles([file('trip-plan.md', true)], { shows: 'new' })], answer: async (_, __, ___, shows) => (shows === 'new' ? { state: 'sent' } : { state: 'open', refused: { reason: 'changed', text: CHANGED_TEXT } }) }),
  name: 'When a file changed since the person looked, nothing goes, the card shows what is true now, and Send works after that',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    c.getByRole('button', { name: `Send: ${ASKS}` }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText(CHANGED_TEXT)).toHaveAttribute('role', 'status')
    await expect(c.getByText('Text from someone else')).toBeVisible()
    const send = c.getByRole('button', { name: `Send: ${ASKS}` })
    await expect(send).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(asked).toEqual([[MAIN, 'wish-1', 'yes', SHOWS], [MAIN, 'wish-1', 'yes', 'new']]))
  },
}

export const FileGoneWhileLooking: Story = {
  ...open([withFiles([file('trip-plan.md')])], { ...ONE_LINE, after: [withFiles([{ closed: true }], { shows: 'new' })], answer: async () => ({ state: 'open', refused: { reason: 'changed', text: CHANGED_TEXT } }) }),
  name: 'When Send goes away under the keyboard, the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    c.getByRole('button', { name: `Send: ${ASKS}` }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText('A file that is no longer here')).toBeVisible()
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  },
}

export const EachKindOnAPhone: Story = {
  ...inFrame('pages-ask-first--each-kind', 320, 'Questions of an agent on a phone'),
  name: 'On a phone nothing is cut',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-ask-first--each-kind', found => found.querySelector('.ses-wish button'))
    for (const part of doc.querySelectorAll<HTMLElement>('.ses-wish, .ses-wish *')) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
  },
}

export const TwoFast: Story = {
  ...open([wish('wish-1'), wish('wish-2', { kind: 'work' })]),
  name: 'A second fast press does not answer the next question',
  play: async ({ canvasElement }) => {
    const first = await card(canvasElement, ASKS)
    await userEvent.click(first.getByRole('button', { name: `Send: ${ASKS}` }))
    await waitFor(() => expect(within(canvasElement).queryByRole('region', { name: ASKS })).toBeNull())
    const next = (await card(canvasElement, WORK)).getByRole('button', { name: `Send: ${WORK}` })
    next.click()
    await expect(asked).toHaveLength(1)
    await new Promise(done => setTimeout(done, 600))
    next.click()
    await waitFor(() => expect(asked).toEqual([[MAIN, 'wish-1', 'yes'], [MAIN, 'wish-2', 'yes']]))
  },
}

export const Refused: Story = {
  ...open([wish('wish-1')], { answer: async () => ({ state: 'open', refused: { reason: 'not_yet', text: NOT_YET } }) }),
  name: 'What can’t be sent now says why and can be pressed again',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await userEvent.click(c.getByRole('button', { name: `Send: ${ASKS}` }))
    await expect(await c.findByText(NOT_YET)).toBeVisible()
    await expect(c.getByRole('button', { name: `Send: ${ASKS}` })).not.toHaveAttribute('aria-disabled', 'true')
  },
}

export const NoLongerOpen: Story = {
  ...open([wish('wish-1')], { answer: async () => ({ state: 'gone', refused: { reason: 'chat_gone', text: 'That chat is no longer there, so this wasn’t sent.' } }) }),
  name: 'What is no longer open goes away and says why',
  play: async ({ canvasElement }) => {
    await userEvent.click((await card(canvasElement, ASKS)).getByRole('button', { name: `Send: ${ASKS}` }))
    await waitFor(() => expect(screen.getByText('That chat is no longer there, so this wasn’t sent.')).toBeVisible())
    await expect(within(canvasElement).queryByRole('region', { name: ASKS })).toBeNull()
  },
}

export const NotReached: Story = {
  ...open([wish('wish-1')], { answer: async () => { throw new Error('offline') } }),
  name: 'An answer that did not arrive can be given again',
  play: async ({ canvasElement }) => {
    const c = await card(canvasElement, ASKS)
    await userEvent.click(c.getByRole('button', { name: `Don’t send: ${ASKS}` }))
    await expect(await c.findByText('Legan couldn’t save your answer. Try again.')).toBeVisible()
  },
}

export const ChatOfAnother: Story = {
  ...open([wish('wish-1')], { others: true }),
  name: 'In a shared workspace others see no question',
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(/^Another chat of yours compared hotels/)).at(-1)).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: ASKS })).toBeNull()
    await expect(within(canvasElement).queryByText('Needs input')).toBeNull()
  },
}

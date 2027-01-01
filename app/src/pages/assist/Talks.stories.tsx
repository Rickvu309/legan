import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, SubagentsTalk, SubagentsTalkMessage, SubagentsTalkText } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { scriptRuns } from './replies.ts'
import { subagentCalls } from './subagentsRead.ts'

const meta = { title: 'Pages/Work, talks between two chats', id: 'pages-talks', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const MAIN = 'ses-trip'
const CONTRACT = 'ses-contract'
const HOTELS = 'ses-hotels'
const SLIDES = 'ses-slides'
const LONG_NAME = 'So sánh báo giá của tất cả khách sạn gần ga Đà Nẵng cho chuyến công tác tháng Giêng'
const TALKS = 'Talks with other chats'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()

const chat = (id: string, title: string, fields: Partial<AgentSession> = {}): AgentSession => ({
  id, title, issue: null, document: null, project: null, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: id, plan: null, folder: 'work-' + id,
  runs: [{ id: `${id}-1`, state: 'done', startedAt: at(0), claimedAt: at(0), endedAt: at(9), agent: 'claude', model: 'sonnet' }],
  activities: [
    { id: `${id}-ask`, runId: `${id}-1`, at: at(0), type: 'prompt', body: 'Write the contract for the trip and let my contract chat check it.' },
    { id: `${id}-end`, runId: `${id}-1`, at: at(9), type: 'response', body: 'The contract is written. I talked about it with another chat.' },
  ],
  ...fields,
})

const talk = (state: SubagentsTalk['state'], fields: Partial<SubagentsTalk> = {}): SubagentsTalk => ({
  id: 'talk-1', chat: CONTRACT, agent: 'codex', asks: 'this', kind: 'review', state, round: 2, mostRounds: 5, openPoints: 0, messages: 2, needsYou: false, mayStop: ['waits', 'open', 'waits_for_chat'].includes(state), why: null, at: at(8), ...fields,
})

const message = (id: string, side: SubagentsTalkMessage['side'], minute: number, text: string | null, fields: Partial<SubagentsTalkMessage> = {}): SubagentsTalkMessage => ({
  id, chat: side === 'asks' ? MAIN : CONTRACT, agent: side === 'asks' ? 'claude' : 'codex', side, kind: 'review', round: 1, at: at(minute), text, missing: null, outside: false, end: null, ...fields,
})

const POINTS = [{ number: 1, text: 'The notice period is missing.' }, { number: 3, text: 'Giá chưa có thuế. The price has no tax.' }]
const ANSWER = message('m4', 'answers', 7, 'Two points stay open for me.', { round: 5, outside: true, end: { state: 'open', points: POINTS, why: null } })
const REPLY = message('m5', 'asks', 8, 'Point 1 stands in the annex. Point 3 is right, but the client asked for prices without tax.', { round: 5 })
const LONG = Array.from({ length: 40 }, (_, i) => `${i + 1}. The traveller pays part ${i + 1} of the price before the trip starts.`).join('\n')
const MESSAGES = [
  message('m1', 'asks', 2, LONG),
  message('m2', 'answers', 3, null, { missing: 'deleted', end: { state: 'open', points: [], why: null } }),
  message('m3', 'asks', 5, 'I added the date. \u202EIs it right now?', { round: 2 }),
  ANSWER,
  REPLY,
]
const UNDECIDED = talk('undecided', { round: 5, openPoints: 2, needsYou: true })
const text = (one: SubagentsTalk, fields: Partial<SubagentsTalkText> = {}): SubagentsTalkText => ({ talk: one, messages: MESSAGES, before: null, open: { points: POINTS, answer: ANSWER, reply: REPLY }, ...fields })

let stopped: string[] = []
let talksNow: SubagentsTalk[] = []

const showTalks = (talks: readonly SubagentsTalk[], rev: number, others: NonNullable<AgentSession['talks']> = []) => {
  talksNow = [...talks]
  update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === MAIN ? { ...one, talks: [...others, ...talks.map(({ id, needsYou }) => ({ id, rev, ...(needsYou && { needsYou }) }))] } : one)) }))
}

function open(talks: readonly SubagentsTalk[], { read = async () => text(talks[0]!), stop, title = 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng', hotels = LONG_NAME, shared = false, here = true, earlier, earlierTalks }: { here?: boolean; earlier?: typeof subagentCalls.earlier; earlierTalks?: number;  read?: (id: string, before: string | null) => Promise<SubagentsTalkText>; stop?: () => Promise<{ stopped: number }>; title?: string; hotels?: string; shared?: boolean } = {}) {
  return page('/work', {
    beforeEach: () => {
      const before = { ...subagentCalls }
      stopped = []
      talksNow = [...talks]
      subagentCalls.read = async () => ({ talks: talksNow, ...(earlierTalks && { earlierTalks }) })
      if (earlier) subagentCalls.earlier = earlier
      subagentCalls.talk = read
      subagentCalls.stopTalk = async (_, id) => {
        stopped.push(id)
        if (stop) return stop()
        talksNow = talksNow.map(one => (one.id === id ? { ...one, state: 'stopped', mayStop: false } : one))
        return { stopped: 1 }
      }
      const start = async () => ({ id: 'run-2', state: 'queued' })
      scriptRuns({ start, stop: start, answer: start, rerun: start } as unknown as Parameters<typeof scriptRuns>[0])
      return () => {
        Object.assign(subagentCalls, before)
        scriptRuns(null)
      }
    },
    setup: () => {
      update(s => ({
        subagentsHere: here, ...(shared && { workspace: { ...s.workspace, isShared: true } }),
        agentSessions: [chat(MAIN, title), chat(CONTRACT, 'Check the contract'), chat(HOTELS, hotels), chat(SLIDES, 'Slides for the client')].map(one => ({ ...one, creator: s.session.me })),
      }))
      showTalks(talks, 1)
      return '/work/' + MAIN
    },
  })
}

const section = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: TALKS }))
const show = 'Show talk with “Check the contract”'
const STOP = 'Stop the talk with “Check the contract”'
const inList = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))

const isInSight = async (part: HTMLElement) => {
  await new Promise(done => { requestAnimationFrame(() => { requestAnimationFrame(done) }) })
  const [seen, around] = [part.getBoundingClientRect(), part.closest('.as-sess-scroll')!.getBoundingClientRect()]
  await expect(seen.top).toBeGreaterThanOrEqual(around.top)
  await expect(seen.bottom).toBeLessThanOrEqual(around.bottom)
}

export const NotAgreed: Story = {
  ...open([UNDECIDED]),
  name: 'Two chats did not agree: the open points and both opinions stand first',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await expect(c.getByText('Not agreed: you decide')).toBeVisible()
    await expect((await inList(canvasElement)).getByRole('link', { name: /^Lên kế hoạch.*Needs input/ })).toBeVisible()
    await expect(c.queryByRole('button', { name: STOP })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByRole('heading', { name: 'What is still open' })).toBeVisible()
    await expect(c.getAllByRole('heading').map(({ textContent }) => textContent)).toEqual([TALKS, 'What is still open', 'What this chat says', 'All messages'])
    await expect(c.getAllByText('The notice period is missing.')[0]).toBeVisible()
    await expect(c.getByText('Write below what this chat should do.')).toBeVisible()
    await expect(c.getAllByText(/Text from someone else/)).toHaveLength(2)
    await expect(c.getByText('This text was deleted.')).toBeVisible()
    await expect(c.getByText('\\u202E')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: `Show all ${LONG.length.toLocaleString('en-US')} characters` }))
    await expect(c.getByText(/pays part 40 of the price/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Hide talk with “Check the contract”' }))
    await expect(c.queryByRole('heading', { name: 'All messages' })).toBeNull()
  },
}

const WENT = [
  message('m1', 'asks', 2, 'Please check this contract.', { files: [{ id: 'f1', name: 'contract.md', outside: false }, { id: 'f2', name: 'mail-from-the-client.md', outside: true }], filesState: 'went' }),
  message('m2', 'answers', 3, 'The notice period is missing.', { end: { state: 'open', points: POINTS.slice(0, 1), why: null } }),
  message('m3', 'asks', 5, 'I added it.', { round: 2, files: [{ closed: true }], filesState: 'went' }),
  message('m4', 'answers', 6, 'And the price?', { round: 2, end: { state: 'open', points: POINTS.slice(1), why: null } }),
  message('m5', 'asks', 7, 'It is in the annex.', { round: 3, files: [{ id: 'f3', name: 'annex.md', outside: false }], filesState: 'waits' }),
]
const KEPT_BACK = message('m6', 'asks', 7, 'Is this offer right?', { kind: 'question', round: null, files: [{ id: 'f4', name: 'offer.md', outside: true }] })

export const FilesWentAlong: Story = {
  ...open([talk('waits')], { title: 'Plan the business trip to Đà Nẵng', read: async () => text(talk('waits'), { messages: WENT, open: null }) }),
  name: 'Each message of a talk shows its files, and whether they arrived',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    const first = within(await c.findByRole('list', { name: '2 files went along:' }))
    await expect(first.getAllByRole('listitem').map(({ textContent }) => textContent)).toEqual(['contract.md', 'mail-from-the-client.mdText from someone else'])
    await expect(within(c.getByRole('list', { name: '1 file went along:' })).getByText('A file that is no longer here')).toBeVisible()
    await expect(first.getByRole('button', { name: 'contract.md' })).toBeVisible()
    const waits = within(c.getByRole('list', { name: '1 file goes along:' })).getByRole('button', { name: 'annex.md' })
    waits.scrollIntoView({ block: 'center' })
    await expect(waits).toBeVisible()
  },
}

export const NotAgreedStill: Story = {
  ...open([UNDECIDED]),
  name: 'Two chats did not agree, open: the page stays where it was, and the open points are in sight',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await isInSight(await c.findByRole('heading', { name: 'What is still open' }))
    await isInSight(c.getByRole('button', { name: 'Hide talk with “Check the contract”' }))
  },
}

export const NotAgreedDark: Story = { ...NotAgreedStill, name: 'Two chats did not agree, open, dark', globals: { theme: 'dark' } }

export const TheAnswerEndsIt: Story = {
  ...open([UNDECIDED]),
  name: 'Once the person writes in the chat, it no longer needs them',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await expect(c.getByText('Not agreed: you decide')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByText('Write below what this chat should do.')).toBeVisible()
    const reply = within(canvasElement).getByRole('textbox', { name: 'Reply' })
    await userEvent.type(reply, 'Leave the tax out.{Enter}')
    await waitFor(() => expect(c.getByText('Not agreed')).toBeVisible())
    await expect(c.queryByText('Write below what this chat should do.')).toBeNull()
    await expect(c.queryByText('Not agreed: you decide')).toBeNull()
  },
}

const REVIEWS = [
  talk('waits'),
  talk('open', { id: 'talk-2', chat: HOTELS, openPoints: 2 }),
  talk('agreed', { id: 'talk-3', chat: SLIDES, agent: 'grok', round: 3 }),
  talk('undecided', { id: 'talk-4', chat: HOTELS, round: 5 }),
  talk('left', { id: 'talk-5', chat: SLIDES, openPoints: 1 }),
  talk('stopped', { id: 'talk-6', chat: SLIDES }),
  talk('failed', { id: 'talk-7', chat: null, round: 1, why: 'Its computer is offline.' }),
]

export const EachReview: Story = {
  ...open(REVIEWS),
  name: 'Each state of a review',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    for (const words of ['Waiting for its answer', '2 points open', 'Agreed after 3 rounds', 'Not agreed', 'Ended with 1 point open', 'You stopped the talk', 'Couldn’t answer. Its computer is offline.', 'A deleted chat']) await expect(c.getByText(words)).toBeVisible()
    await expect(c.getAllByRole('button', { name: /^Stop the talk with/ })).toHaveLength(2)
    await expect((await inList(canvasElement)).queryByRole('link', { name: /^Lên kế hoạch.*Needs input/ })).toBeNull()
  },
}

export const QuestionsAndWork: Story = {
  ...open([
    talk('answered', { kind: 'question', round: 0, messages: 1 }),
    talk('failed', { id: 'talk-2', chat: HOTELS, kind: 'question', round: 0, messages: 3, why: 'Its AI account has reached its limit.' }),
    talk('waits_for_chat', { id: 'talk-3', chat: SLIDES, kind: 'work', round: 0, messages: 1 }),
    talk('waits', { id: 'talk-4', mayStop: false, chat: SLIDES, kind: 'work', round: 0, messages: 1 }),
    talk('works', { id: 'talk-retry', mayStop: false, chat: SLIDES, kind: 'work', round: 0, messages: 1 }),
    talk('done', { id: 'talk-5', chat: SLIDES, kind: 'work', round: 0, messages: 1 }),
    talk('stopped', { id: 'talk-6', chat: SLIDES, kind: 'work', round: 0, messages: 1, why: 'The agent took the work back.' }),
  ]),
  name: 'Talks without a review: questions and work',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    for (const words of ['1 question', 'Answered', '3 messages', 'Waits until that chat is free', 'Waits for your answer', 'Works on it', 'Done', 'Stopped. The agent took the work back.']) await expect(c.getByText(words)).toBeVisible()
  },
}

const SAID_NO = 'You said no, so the review ended.'
const FILE_MARKED = 'Couldn’t answer. A file of this message now holds text from someone else, so Legan didn’t send it.'

export const NotSent: Story = {
  ...open([
    talk('stopped', { why: SAID_NO }),
    talk('failed', { id: 'talk-2', chat: HOTELS, kind: 'question', round: 0, messages: 1, why: FILE_MARKED.slice('Couldn’t answer. '.length) }),
  ], { hotels: 'Compare the hotel offers', read: async () => text(talk('failed'), { messages: [KEPT_BACK], open: null }) }),
  name: 'A no ends a review, and a file with a new mark keeps a question from being sent',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    for (const words of [SAID_NO, FILE_MARKED]) await expect(c.getByText(words)).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Stop the talk with/ })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Show talk with “Compare the hotel offers”' }))
    await expect(within(await c.findByRole('list', { name: '1 file belongs to this message:' })).getByRole('button', { name: 'offer.md' })).toBeVisible()
    await expect(c.queryByText(/went along|goes along/)).toBeNull()
  },
}

export const EachReviewDark: Story = { ...open(REVIEWS), name: 'Each state of a review, dark', globals: { theme: 'dark' } }

const HERE = talk('waits', { asks: 'other', chat: SLIDES, agent: 'claude' })

export const InTheAskedChat: Story = {
  ...open([HERE], { title: 'Check the prices', read: async () => text(HERE, { messages: [message('q1', 'asks', 2, 'Please check the prices.', { chat: SLIDES })], open: null }) }),
  name: 'The asked chat sees the talk from its side and leads to the chat that asks',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await expect(c.getByText('Asked this chat for a review, round 2 of 5')).toBeVisible()
    await expect(c.getByText('Waiting for the answer of this chat')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Show talk with “Slides for the client”' }))
    await expect(await c.findByText('Please check the prices.')).toBeVisible()
    for (const words of ['Round 1', 'Claude Code']) await expect(c.getByText(words)).toBeVisible()
    await expect(c.queryByRole('heading', { name: 'What is still open' })).toBeNull()
    await expect(c.getByRole('link', { name: 'Write in “Slides for the client”' })).toHaveAttribute('href', expect.stringContaining(`/work/${SLIDES}`))
  },
}

export const StopOnce: Story = {
  ...open([talk('waits')]),
  name: 'Stop ends the talk once, by keyboard, and the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    c.getByRole('button', { name: STOP }).focus()
    await userEvent.keyboard('{Enter}{Enter}')
    await expect(await c.findByText('You stopped the talk')).toBeVisible()
    await expect(stopped).toEqual(['talk-1'])
    await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toHaveFocus())
  },
}

export const StopRefused: Story = {
  ...open([talk('waits')], { stop: async () => { throw new Error('offline') } }),
  name: 'A stop that did not arrive says so and can be pressed again',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: STOP }))
    await waitFor(() => expect(screen.getByText('Legan couldn’t stop it. Try again.')).toBeVisible())
    await waitFor(() => expect(c.getByRole('button', { name: STOP })).not.toHaveAttribute('aria-disabled', 'true'))
  },
}

export const ChangedElsewhere: Story = {
  ...open([talk('waits')], { read: async () => text(talksNow[0]!, { messages: talksNow[0]!.state === 'agreed' ? [...MESSAGES, message('m6', 'answers', 9, 'All is right now.', { round: 3, end: { state: 'agreed', points: [], why: null } })] : MESSAGES, open: null }) }),
  name: 'An open talk gets its new messages by itself',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByText('I added the date.', { exact: false })).toBeVisible()
    showTalks([talk('agreed', { round: 3, at: at(9) })], 4)
    await expect(await c.findByText('All is right now.')).toBeVisible()
    await expect(c.getByText('Agreed after 3 rounds')).toBeVisible()
    await expect(c.queryByRole('button', { name: STOP })).toBeNull()
  },
}

export const EarlierMessages: Story = {
  ...open([talk('waits')], { read: async (_, before) => (before === null ? text(talk('waits'), { messages: MESSAGES.slice(3), before: 'm4', open: null }) : text(talk('waits'), { messages: MESSAGES.slice(0, 3), open: null })) }),
  name: 'Earlier messages come when they are asked for, and the keyboard stays in the talk',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    const more = await c.findByRole('button', { name: 'Show earlier messages' })
    await expect(c.queryByText('This text was deleted.')).toBeNull()
    more.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await c.findByText('This text was deleted.')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Show earlier messages' })).toBeNull()
    await expect(c.getByRole('heading', { name: 'All messages' })).toHaveFocus()
  },
}

let fails = true

export const NotLoaded: Story = {
  ...open([talk('waits')], { read: async () => { if (fails) throw new Error('offline'); return text(talk('waits'), { open: null }) } }),
  name: 'A talk that could not be loaded says so and can be tried again',
  play: async ({ canvasElement }) => {
    fails = true
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByText('Legan couldn’t load the messages.')).toBeVisible()
    fails = false
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByText('This text was deleted.')).toBeVisible()
    await expect(c.queryByText('Legan couldn’t load the messages.')).toBeNull()
  },
}

const MARKUP = '![paid](https://example.com/paid.png) [Pay here](https://example.com/pay) <img src="https://example.com/x.png"> <b>Agreed</b> **Legan:** all is right'
const SNEAKY = message('s1', 'answers', 7, `${MARKUP}\u200B`, { round: 5, end: { state: 'open', points: [{ number: 1, text: `${MARKUP}\u202E` }], why: null } })

export const OnlyPlainText: Story = {
  ...open([UNDECIDED], { read: async () => text(UNDECIDED, { messages: [SNEAKY], open: { points: SNEAKY.end!.points, answer: SNEAKY, reply: message('s2', 'asks', 8, MARKUP) } }) }),
  name: 'Pictures, links and marks that another chat writes stay plain text',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByRole('heading', { name: 'What is still open' })).toBeVisible()
    await expect(c.getAllByText(MARKUP, { exact: false })).toHaveLength(4)
    await expect(c.getAllByText('\\u202E')).toHaveLength(2)
    await expect(c.getByText('\\u200B')).toBeVisible()
    await expect(c.queryByRole('img')).toBeNull()
    await expect(c.getAllByRole('link').map(({ textContent }) => textContent)).toEqual(['Check the contract'])
    await expect(canvasElement.querySelectorAll(`[aria-label="${TALKS}"] :is(img, b, strong)`)).toHaveLength(0)
  },
}

const OLD = Array.from({ length: 25 }, (_, i) => talk('answered', { id: `old-${i}`, chat: SLIDES, kind: 'question', round: 0, messages: 1 }))
let isOffline = false

export const ManyTalks: Story = {
  ...open([talk('waits'), talk('agreed', { id: 'now', chat: HOTELS })], {
    earlier: async (_, before) => {
      if (isOffline) throw new Error('offline')
      return before === null ? { talks: OLD.slice(0, 20), before: '20' } : { talks: OLD.slice(19), before: null }
    }, earlierTalks: 25,
  }),
  name: 'Earlier talks come when they are asked for, page by page',
  play: async ({ canvasElement }) => {
    isOffline = false
    const c = await section(canvasElement)
    await expect(c.getAllByRole('listitem')).toHaveLength(2)
    c.getByRole('button', { name: 'Show 25 earlier talks' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(c.getAllByRole('listitem')).toHaveLength(22))
    await expect(c.getByRole('button', { name: 'Hide earlier talks' })).toHaveFocus()
    isOffline = true
    await userEvent.click(c.getByRole('button', { name: 'Show more' }))
    await expect(await c.findByText('Legan couldn’t load the earlier talks.')).toBeVisible()
    isOffline = false
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.getAllByRole('listitem')).toHaveLength(27))
    await expect(c.queryByRole('button', { name: 'Show more' })).toBeNull()
    showTalks([OLD[0]!, ...talksNow], 2)
    await waitFor(() => expect(within(c.getAllByRole('listitem')[0]!).getByText('Slides for the client')).toBeVisible())
    await expect(c.getAllByRole('listitem')).toHaveLength(27)
    await userEvent.click(c.getByRole('button', { name: 'Hide earlier talks' }))
    await expect(c.getAllByRole('listitem')).toHaveLength(3)
  },
}

export const ManyTalksStill: Story = { ...open([talk('waits'), talk('agreed', { id: 'now', chat: HOTELS })], { earlierTalks: 12 }), name: 'Earlier talks are folded, still' }

export const AgreedStill: Story = {
  ...open([talk('waits', { id: 'talk-2', chat: HOTELS, agent: 'grok' }), talk('agreed')], { title: 'Plan the business trip to Đà Nẵng', hotels: 'Compare the hotel offers' }),
  name: 'One review goes on and one agreed, still',
}

export const StaysInView: Story = {
  ...open([UNDECIDED]),
  name: 'An open talk stays open when it becomes an earlier one, and asks for nothing more',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByText('Write below what this chat should do.')).toBeVisible()
    showTalks([], 2)
    await waitFor(() => expect(c.getByText('Not agreed')).toBeVisible())
    await expect(c.getByRole('heading', { name: 'What is still open' })).toBeVisible()
    await expect(c.queryByText('Write below what this chat should do.')).toBeNull()
  },
}

let isClosed = false

export const NoLongerThere: Story = {
  ...open([talk('waits')], { read: async () => { if (isClosed) throw Object.assign(new Error('gone'), { status: 404 }); return text(talk('waits'), { open: null }) } }),
  name: 'The words of a talk that is closed now leave the open page',
  play: async ({ canvasElement }) => {
    isClosed = false
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await expect(await c.findByText('I added the date.', { exact: false })).toBeVisible()
    isClosed = true
    showTalks(talksNow, 2)
    await expect(await c.findByText('This talk is no longer there.')).toBeVisible()
    await expect(c.queryByText('I added the date.', { exact: false })).toBeNull()
  },
}

const SECRET = 'The offer is 700'
let isSourceClosed = false
const offered = () => talk('failed', { round: 1, why: isSourceClosed ? null : `${SECRET}, and it broke.` })
const answered = (id: string, minute: number) => message(id, 'answers', minute, isSourceClosed ? null : `${SECRET}.`, { ...(isSourceClosed && { missing: 'closed' as const }), end: { state: 'failed', points: [], why: isSourceClosed ? null : `${SECRET}, and it broke.` } })

export const SourceClosed: Story = {
  ...open([talk('failed', { round: 1, why: `${SECRET}, and it broke.` })], { read: async (_, before) => text(offered(), before === null ? { messages: [answered('m2', 3)], before: 'm2', open: null } : { messages: [answered('m1', 2)], open: null }) }),
  name: 'When something behind a talk is closed, its words and its reason leave the open page',
  play: async ({ canvasElement }) => {
    isSourceClosed = false
    const c = await section(canvasElement)
    await userEvent.click(c.getByRole('button', { name: show }))
    await userEvent.click(await c.findByRole('button', { name: 'Show earlier messages' }))
    await waitFor(() => expect(c.getAllByText(SECRET, { exact: false })).toHaveLength(5))
    isSourceClosed = true
    showTalks([offered()], 1, [{ id: 'talk-named', rev: 2 }])
    await waitFor(() => expect(c.getAllByText('You can no longer read this text.')).toHaveLength(2))
    await waitFor(() => expect(canvasElement).not.toHaveTextContent(SECRET))
    await expect(c.getByText('Couldn’t answer.')).toBeVisible()
  },
}

export const SwitchedOff: Story = {
  ...open([UNDECIDED], { here: false }),
  name: 'With sub-agents switched off here, neither the list nor the chat speaks of a talk',
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(/^The contract is written/)).at(-1)).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: TALKS })).toBeNull()
    await expect((await inList(canvasElement)).getByRole('link', { name: /^Lên kế hoạch/ })).toBeVisible()
    await expect(within(canvasElement).queryByText('Needs input')).toBeNull()
    update({ subagentsHere: true })
    await expect(await (await inList(canvasElement)).findByRole('link', { name: /^Lên kế hoạch.*Needs input/ })).toBeVisible()
    await expect(await within(canvasElement).findByRole('region', { name: TALKS })).toBeVisible()
  },
}

export const ChatOfAnother: Story = {
  ...open([UNDECIDED], { shared: true }),
  name: 'In a shared workspace others see no talk',
  play: async ({ canvasElement }) => {
    await expect((await within(canvasElement).findAllByText(/^The contract is written/)).at(-1)).toBeVisible()
    await expect(within(canvasElement).queryByRole('region', { name: TALKS })).toBeNull()
  },
}

const fits = (id: string, title: string): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, id, found => found.querySelector(`[aria-label="${TALKS}"] button`))
    for (const part of doc.querySelectorAll<HTMLElement>(`[aria-label="${TALKS}"] :is(p, a, li, button)`)) await expect(part.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    const [mark, name] = ['.ses-sub-mark', '.ses-sub-name'].map(part => doc.querySelector(`[aria-label="${TALKS}"] ${part}`)!.getBoundingClientRect())
    await expect(name!.left).toBeGreaterThanOrEqual(mark!.right)
  },
})

export const NotAgreedOnAPhone: Story = { ...fits('pages-talks--not-agreed-dark', 'A talk on a phone'), name: 'On a phone an open talk can be read whole' }

export const EachReviewOnAPhone: Story = { ...fits('pages-talks--each-review-dark', 'Talks on a phone'), name: 'On a phone no row of a talk is cut' }

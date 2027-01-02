import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentId, AgentRun, AgentSession, Computer, MessageWriter, RunState, SessionActivity, SubagentWaiting, SubagentsChat, SubagentsOfChat } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { subagentCalls } from './subagentsRead.ts'

const meta = { title: 'Pages/Work, sub-agents of a chat', id: 'pages-subagents', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const MAIN = 'ses-trip'
const TITLE = 'Lên kế hoạch cho chuyến công tác tại Đà Nẵng'
const at = (minute: number) => new Date(Date.UTC(2026, 11, 18, 9, minute)).toISOString()
const FROM: MessageWriter = { by: 'agent', chat: MAIN }
const STUDIO: Computer = {
  id: 'studio', name: 'Studio', os: 'macOS 16.2', status: 'online', lastSeenAt: null, detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false, repos: [],
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
}

type Turn = { state: RunState; ask?: string; by?: MessageWriter; says?: string }
type Made = { session: AgentSession; records: AgentRun[]; read?: SubagentWaiting }

const END: Partial<Record<RunState, Pick<SessionActivity, 'type' | 'signal'>>> = { done: { type: 'response' }, waiting_input: { type: 'elicitation' }, failed: { type: 'error' }, lost: { type: 'error' }, stopped: { type: 'response', signal: 'stop' } }

function made(id: string, title: string, turns: readonly Turn[], { agent = 'claude', model = 'sonnet', record = {}, ...fields }: Partial<AgentSession> & { agent?: AgentId; model?: string; record?: Partial<AgentRun> } = {}): Made {
  return {
    session: {
      id, title, issue: null, document: null, project: null, creator: 'me', createdAt: at(0), seenAt: at(50), agent, sessionId: id, plan: null, folder: 'work-' + id,
      runs: turns.map(({ state }, i) => ({ id: `${id}-${i}`, state, startedAt: at(i * 5), agent, model, ...(state !== 'queued' && { claimedAt: at(i * 5) }), ...(END[state] && { endedAt: at(i * 5 + 4) }), ...(state === 'lost' && { lostAt: at(i * 5 + 4) }) })),
      activities: turns.flatMap(({ state, ask, by, says }, i): SessionActivity[] => [
        ...(ask ? [{ id: `${id}-${i}-ask`, runId: `${id}-${i}`, at: at(i * 5), type: 'prompt' as const, body: ask, ...(by && { by }) }] : []),
        ...(END[state] ? [{ id: `${id}-${i}-end`, runId: `${id}-${i}`, at: at(i * 5 + 4), body: says ?? 'Done.', ...END[state] }] : []),
      ]),
      ...fields,
    },
    records: turns.map(({ state }, i) => ({ id: `${id}-${i}`, session: id, state, agent, model, machine: 'studio', requestedMachine: null, queuedCause: null, queuedReason: null, stopRequested: false, files: [], sources: [], createdAt: at(i * 5), ...record }) as unknown as AgentRun),
  }
}

const main = (state: RunState = 'done', more: readonly Turn[] = []): Made =>
  made(MAIN, TITLE, [{ state: more.length ? 'done' : state, ask: 'Plan the trip and compare the three hotel offers.', says: state === 'failed' ? 'The computer restarted during this work.' : 'I started sub-agents for the offers, the flights and the visa rules. I put the plan together when they are done.' }, ...more])

const sub = (id: string, title: string, state: RunState, its: SubagentWaiting['state'], more: Parameters<typeof made>[3] & { says?: string; read?: Partial<SubagentWaiting> } = {}): Made => {
  const { says, read, ...rest } = more
  return { ...made(id, title, [{ state, ask: 'Read the offers and write a short table.', by: FROM, ...(says && { says }) }], { parent: MAIN, ...rest }), read: { session: id, state: its, ...read } }
}

const HOTELS = sub('sub-hotels', 'Compare the hotel offers', 'done', 'ended')
const FLIGHTS = sub('sub-flights', 'Find flights that arrive before noon', 'running', 'works', { agent: 'codex', model: 'gpt-5.6-sol' })
const VISA = sub('sub-visa', 'So sánh quy định thị thực và bảo hiểm du lịch cho cả đoàn trước cuối tháng Giêng', 'queued', 'waits_for_place', { record: { queuedCause: 'computer_full', queuedReason: 'Waiting for “Studio”. This is next.' } })

function open(chats: readonly Made[], about: Partial<SubagentsOfChat> = {}, { at: opened = MAIN, stopped = {}, inbox }: { at?: string; inbox?: AppState['inbox']; stopped?: Partial<Record<string, SubagentsChat>> } = {}) {
  const answer: SubagentsChat = { main: { subagents: chats.flatMap(({ read }) => read ?? []), ready: 0, goesOn: null, until: null, used: { all: 1_240_000, cached: 900_000, notCounted: 0 }, webEnded: null, ...about } }
  return page('/work', {
    beforeEach: () => {
      const { read } = subagentCalls
      subagentCalls.read = async id => stopped[id] ?? answer
      return () => { subagentCalls.read = read }
    },
    setup: () => {
      update(s => ({
        ...(inbox && { inbox }), subagentsHere: true, computers: [STUDIO], agentRuns: chats.flatMap(({ records }) => records),
        agentSessions: chats.map(({ session }) => ({ ...session, creator: s.session.me })),
      }))
      return opened.startsWith('/') ? opened : '/work/' + opened
    },
  })
}

const block = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: 'Sub-agents' }))
const fits = (el: HTMLElement) => expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)

export const Waiting: Story = {
  ...open([main(), HOTELS, FLIGHTS, VISA], { goesOn: 'when_done', ready: 1, used: { all: 1_240_000, cached: 900_000, notCounted: 0, others: 1 } }),
  name: 'A chat waits for its sub-agents, and one can be stopped',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    await expect(await c.findByText('Waiting for 2 sub-agents.', { selector: 'strong' })).toBeVisible()
    for (const fact of [/^Codex, /, 'Working', 'Waiting for its turn']) await expect(c.getByText(fact)).toBeVisible()
    await expect(c.getAllByText('Studio')).toHaveLength(3)
    await expect(c.getByText('This request used 1,240,000 tokens so far, 900,000 of them from the cache. Other chats are not counted.')).toBeVisible()
    await expect(c.getByRole('link', { name: 'Compare the hotel offers' })).toHaveAttribute('href', expect.stringContaining('/work/sub-hotels'))
    await expect(c.queryByRole('button', { name: 'Stop “Compare the hotel offers”' })).toBeNull()
    await expect(c.getByRole('button', { name: 'Stop all sub-agents' })).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('Waiting for 2 sub-agents.')
    const { stop } = subagentCalls
    const asked: string[] = []
    subagentCalls.stop = async id => { asked.push(id); return { stopped: 1 } }
    try {
      await userEvent.click(c.getByRole('button', { name: 'Stop “Find flights that arrive before noon”' }))
      await expect(asked).toEqual(['sub-flights'])
      await expect(c.getByRole('button', { name: 'Stop “Find flights that arrive before noon”' })).toHaveAttribute('aria-disabled', 'true')
    } finally {
      subagentCalls.stop = stop
    }
  },
}

export const StopByKeyboard: Story = {
  ...open([main(), FLIGHTS, VISA], { goesOn: 'when_done' }),
  name: 'Stop works by keyboard, and the keyboard goes on from the reply box',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    const { stop } = subagentCalls
    subagentCalls.stop = async id => {
      update(s => ({ agentSessions: s.agentSessions.map(one => one.id === id ? { ...one, runs: one.runs.map(run => ({ ...run, state: 'stopped' as const })), activities: [...one.activities, { id: 'stop', runId: one.runs[0]!.id, at: at(9), type: 'response' as const, signal: 'stop' as const, body: 'Stopped.' }] } : one) }))
      return { stopped: 1 }
    }
    try {
      const all = await c.findByRole('button', { name: 'Stop all sub-agents' })
      all.focus()
      for (const next of [c.getByRole('link', { name: 'Find flights that arrive before noon' }), c.getByRole('button', { name: 'Stop “Find flights that arrive before noon”' })]) {
        await userEvent.tab()
        await expect(next).toHaveFocus()
      }
      await userEvent.keyboard('{Enter}')
      await waitFor(() => expect(c.queryByRole('button', { name: 'Stop “Find flights that arrive before noon”' })).toBeNull())
      await waitFor(() => expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toHaveFocus())
    } finally {
      subagentCalls.stop = stop
    }
  },
}

export const WaitingDark: Story = { ...open([main(), HOTELS, FLIGHTS, VISA], { goesOn: 'when_done', ready: 1 }), name: 'A chat waits for its sub-agents, dark', globals: { theme: 'dark' } }

const named = (chat: Made, title: string): Made => ({ ...chat, session: { ...chat.session, title } })
const TRIP = named(main(), 'Plan the business trip to Đà Nẵng')

export const AtWorkStill: Story = { ...open([TRIP, HOTELS, FLIGHTS, named(VISA, 'Check the visa rules')], { goesOn: 'when_done', ready: 1 }), name: 'Three sub-agents, still' }

export const NeedsYourAnswerStill: Story = {
  ...open([TRIP, HOTELS, FLIGHTS, sub('sub-visa', 'Check the visa rules', 'waiting_input', 'asks_you', { says: 'Which passport do you travel with?' })], { goesOn: 'when_done', ready: 1 }),
  name: 'One of three sub-agents needs an answer, still',
}

export const WaitingPhone: Story = {
  ...inFrame('pages-subagents--waiting', 320, 'A chat with sub-agents on a phone'),
  name: 'On a phone nothing is cut',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-subagents--waiting', found => found.querySelector('.ses-subs a'))
    const c = await block(doc.body)
    await c.findByText('Waiting for 2 sub-agents.', { selector: 'strong' })
    for (const link of c.getAllByRole('link')) {
      await fits(link)
      await expect(link.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    }
    await fits(doc.documentElement)
  },
}

export const EachState: Story = {
  ...open([
    main(), sub('sub-asks', 'Choose the seats', 'waiting_input', 'asks_you', { says: 'Aisle or window?' }),
    sub('sub-away', 'Read the visa rules', 'queued', 'cant_start', { record: { queuedCause: 'chosen_offline', queuedReason: '“Studio” is offline. Wake it up, or choose another computer.' } }),
    sub('sub-limit', 'Translate the program', 'queued', 'cant_start', { agent: 'codex', model: 'gpt-5.6-sol', record: { queuedCause: 'plan_limit', queuedReason: 'Its plan limit starts again at 2:30 PM.' } }),
    sub('sub-lost', 'Collect the receipts', 'lost', 'lost', { says: 'Legan stopped hearing from this computer. It may have done part of the work.' }), sub('sub-failed', 'Check the weather', 'failed', 'ended', { says: 'The weather site did not answer.' }), sub('sub-stopped', 'Find a restaurant', 'stopped', 'ended', { read: { stoppedBy: 'person' } }),
  ], { goesOn: 'when_done', used: { all: 84_000, cached: 0, notCounted: 1 } }),
  name: 'Each state has its own words',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    for (const words of [/^Needs your answer$/, /Waiting for its computer to come online\. “Studio” is offline\./, /Waiting for the AI account\. Its plan limit starts again/, /^Lost contact\. Legan stopped hearing from this computer\./, /^Failed\. The weather site did not answer\.$/, /^Stopped$/]) await expect(await c.findByText(words)).toBeVisible()
    await expect(c.getByText('This request used 84,000 tokens so far. Not all are counted.')).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('“Choose the seats” needs your answer.')
    await expect(c.getByText('Legan goes on when that one and 2 others are done.')).toBeVisible()
  },
}

const LOST = sub('sub-lost', 'Collect the receipts', 'lost', 'lost', { says: 'Legan stopped hearing from this computer. It may have done part of the work.' })
const JUST_LOST: Made = { ...LOST, session: { ...LOST.session, runs: LOST.session.runs.map(run => ({ ...run, lostAt: new Date(Date.now() + 3_600_000).toISOString() })) } }

export const LostContact: Story = {
  ...open([main(), JUST_LOST], { goesOn: 'when_done', used: { all: 0, cached: 0, notCounted: 1 } }),
  name: 'A sub-agent that lost contact is waited for, and can be stopped',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    await expect(await c.findByRole('button', { name: 'Stop “Collect the receipts”' })).toBeVisible()
    await expect(await c.findByText('Waiting for 1 sub-agent.', { selector: 'strong' })).toBeVisible()
    await expect(c.getByText('Legan goes on when it is done.')).toBeVisible()
    await expect(c.getByText('The tokens of this request are not counted.')).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('Waiting for 1 sub-agent.')
  },
}

export const LostSinceYesterday: Story = {
  ...open([main(), LOST], { used: { all: 84_000, cached: 0, notCounted: 0 } }),
  name: 'A sub-agent that is lost for long can be stopped, and the chat no longer waits for it',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    await expect(await c.findByRole('button', { name: 'Stop “Collect the receipts”' })).toBeVisible()
    await expect(await c.findByText('This request used 84,000 tokens.')).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('All sub-agents have ended.')
    await expect(await within(canvasElement).findByRole('button', { name: 'Show 1 sub-agent' })).toBeVisible()
    const list = within(within(canvasElement).getByRole('navigation', { name: 'Chats' }))
    const row = list.getByRole('link', { name: new RegExp(`^${TITLE}`) }).closest<HTMLElement>('.wsess-item')!
    await userEvent.hover(row)
    await userEvent.click(within(row).getByRole('button', { name: 'Mark as done' }))
    await waitFor(() => expect(screen.getByText('Marked as done')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByText('Marked as done')).toBeNull())
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Chat options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByText('Archived with 1 sub-agent.')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
  },
}

export const ResultsReady: Story = {
  ...open([main('failed'), HOTELS, sub('sub-visa', 'Read the visa rules', 'done', 'ended')], { goesOn: 'with_your_message', ready: 2 }),
  name: 'Results wait for the next message',
  play: async ({ canvasElement }) => {
    const c = await block(canvasElement)
    await expect(await c.findByText('2 results are ready. Legan gets them with your next message.')).toBeVisible()
    await expect(c.queryByRole('button')).toBeNull()
  },
}

export const WithoutTheWeb: Story = {
  ...open([main('done', [{ state: 'done', ask: 'Your sub-agents are done.', by: { by: 'legan' }, says: 'The plan is ready. The second hotel is the best offer.' }]), HOTELS], { webEnded: `${MAIN}-1` }),
  name: 'Legan continued by itself, and works without the web from here on',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('A sub-agent’s answer holds text from someone else, so Legan works without the web in this chat from here on.')).toBeVisible()
    await expect(await (await block(canvasElement)).findByText('This request used 1,240,000 tokens, 900,000 of them from the cache.')).toBeVisible()
  },
}

export const Working: Story = {
  ...open([main('running'), FLIGHTS, VISA], { goesOn: 'when_done' }),
  name: 'Stop says that it stops the sub-agents too',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Stop, also 2 sub-agents' })).toBeVisible()
    const c = await block(canvasElement)
    await expect(c.queryByText(/^Waiting for 2/)).toBeNull()
    await expect(c.queryByRole('button', { name: 'Stop all sub-agents' })).toBeNull()
  },
}

const stoppedSub = (id: string, title: string) => sub(id, title, 'stopped', 'ended', { read: { stoppedBy: 'with_main' } })

export const StoppedTogether: Story = {
  ...open([main('stopped'), stoppedSub('sub-flights', 'Find flights that arrive before noon'), stoppedSub('sub-visa', 'Read the visa rules')]),
  name: 'After a stop the chat says what was stopped',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('You stopped Legan and 2 sub-agents.')).toBeVisible()
  },
}

export const StoppedWithMain: Story = {
  ...open([main('stopped'), stoppedSub('sub-flights', 'Find flights that arrive before noon')], {}, { at: 'sub-flights', stopped: { 'sub-flights': { subagent: { of: MAIN, stoppedBy: 'with_main' } } } }),
  name: 'A sub-agent says that it was stopped with its main chat',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Stopped together with its main chat.')).toBeVisible()
    await expect(within(canvasElement).queryByText('You stopped Legan.')).toBeNull()
  },
}

const ENDED: Turn = { state: 'failed', ask: 'Read the offers and write a short table.', by: FROM, says: '“Studio” restarted while Legan was working, so this did not finish.' }
const restarted = (next: Turn): Made => ({ ...made('sub-hotels', 'Compare the hotel offers', [ENDED, next], { parent: MAIN }), read: { session: 'sub-hotels', state: 'ended' } })
const WENT_ON: Turn = { state: 'done', ask: 'Your computer restarted.', by: { by: 'legan', chat: MAIN }, says: 'The second hotel is the best offer. Breakfast is included, and you can cancel until January 20.' }

export const GoesOnByItself: Story = {
  ...open([main(), restarted(WENT_ON)], {}, { at: 'sub-hotels' }),
  name: 'A sub-agent goes on by itself after its computer restarted',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Legan continued by itself.')).toBeVisible()
    await expect(within(canvasElement).queryByText('Your computer restarted.')).toBeNull()
  },
}

export const SeparateChat: Story = {
  ...open([main(), HOTELS], {}, { at: 'sub-hotels' }),
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Chat options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Show separately from main chat' }))
    await waitFor(() => expect(getState().agentSessions.find(one => one.id === 'sub-hotels')?.parent).toBeNull())
  },
}

export const ListAndArchive: Story = {
  ...open([main(), HOTELS, sub('sub-visa', 'Read the visa rules', 'done', 'ended')]),
  name: 'The list folds sub-agents that ended, and archive takes them along',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))
    const caret = await list.findByRole('button', { name: 'Show 2 sub-agents' })
    await expect(list.queryByRole('link', { name: /Read the visa rules/ })).toBeNull()
    await userEvent.click(caret)
    await expect(await list.findByRole('link', { name: /Read the visa rules/ })).toBeVisible()
    await expect(list.getByRole('button', { name: 'Hide 2 sub-agents' })).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Chat options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByText('Archived with 2 sub-agents.')).toBeVisible())
    await expect(getState().agentSessions.every(one => one.archivedAt)).toBe(true)
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(getState().agentSessions.some(one => one.archivedAt)).toBe(false))
  },
}

export const StillWorks: Story = {
  ...open([main(), HOTELS, FLIGHTS], { goesOn: 'when_done', ready: 1 }),
  name: 'Mark as done and Archive say that a sub-agent still works',
  play: async ({ canvasElement }) => {
    const list = within(await within(canvasElement).findByRole('navigation', { name: 'Chats' }))
    const row = (await list.findByRole('link', { name: new RegExp(`^${TITLE}`) })).closest<HTMLElement>('.wsess-item')!
    await userEvent.hover(row)
    await userEvent.click(within(row).getByRole('button', { name: 'Mark as done' }))
    await waitFor(() => expect(screen.getByText('Marked as done. 1 sub-agent still works.')).toBeVisible())
    await userEvent.click(screen.getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(screen.queryByText(/^Marked as done/)).toBeNull())
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Chat options' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Archive' }))
    await waitFor(() => expect(screen.getByText('Archived with 2 sub-agents. 1 still works.')).toBeVisible())
  },
}

const ASKS = sub('sub-asks', 'Choose the seats', 'waiting_input', 'asks_you', { says: 'Aisle or window?' })

export const InTheInbox: Story = {
  ...open([main(), HOTELS, FLIGHTS, ASKS], {}, {
    at: '/inbox',
    inbox: [{ id: 'n-asks', issue: null, session: 'sub-asks', who: 'legan', kind: 'agent', at: at(4), read: false, archived: false, snoozed: null, outcome: 'waiting_input', line: 'Aisle or window?' }],
  }),
  name: 'The Inbox shows only the sub-agent that needs an answer, and opens its chat',
  play: async ({ canvasElement }) => {
    const list = await within(canvasElement).findByRole('listbox', { name: 'Notifications' })
    const rows = await within(list).findAllByRole('option')
    await expect(rows).toHaveLength(1)
    await expect(rows[0]!).toHaveTextContent('Choose the seats')
    await userEvent.click(rows[0]!)
    await expect(await within(canvasElement).findByText('Legan needs your input')).toBeVisible()
    await expect(within(canvasElement).getByRole('textbox', { name: 'Reply' })).toBeEnabled()
  },
}

const TOLD = (fromMain: NonNullable<AgentSession['fromMain']>) => {
  const offers = sub('sub-hotels', 'Compare the hotel offers', 'running', 'works')
  return open([TRIP, { ...offers, session: { ...offers.session, fromMain } }], {}, { at: 'sub-hotels' })
}
const quiet = async (canvasElement: HTMLElement) => (await within(canvasElement).findByText(/wait/, { selector: '.ses-note' }))

export const MainChatWaits: Story = {
  ...TOLD({ later: 1, next: 0 }),
  name: 'One message of the main chat waits',
  play: async ({ canvasElement }) => {
    const line = await quiet(canvasElement)
    await expect(line).toHaveTextContent('A message from its main chat waits until this work is done.')
    await expect(within(line).getByRole('link', { name: 'its main chat' })).toHaveAttribute('href', expect.stringContaining('/work/' + MAIN))
    await expect(within(line).queryByRole('button')).toBeNull()
    const tell = (fromMain: AgentSession['fromMain']) => update(s => ({ agentSessions: s.agentSessions.map(one => (one.id === 'sub-hotels' ? { ...one, fromMain: fromMain ?? null } : one)) }))
    tell({ later: 0, next: 1 })
    await waitFor(() => expect(line).toHaveTextContent('A message from its main chat waits for the next step.'))
    tell(null)
    await waitFor(() => expect(line).not.toBeInTheDocument())
    tell({ later: 1, next: 0 })
    await quiet(canvasElement)
    update(s => ({ agentSessions: s.agentSessions.filter(one => one.id !== MAIN) }))
    await waitFor(async () => expect(within(await quiet(canvasElement)).queryByRole('link')).toBeNull())
    await expect(await quiet(canvasElement)).toHaveTextContent('A message from its main chat waits until this work is done.')
  },
}

export const MainChatWaitsStill: Story = { ...TOLD({ later: 1, next: 0 }), name: 'One message of the main chat waits, still' }

export const MainChatWaitsThree: Story = { ...TOLD({ later: 3, next: 0 }), name: 'Three messages of the main chat wait, still' }

export const MainChatNextStep: Story = { ...TOLD({ later: 0, next: 3 }), name: 'Three messages of the main chat wait for the next step, still' }

export const MainChatWaitsPhone: Story = {
  ...inFrame('pages-subagents--main-chat-waits-three', 320, 'A message of the main chat waits, on a phone'),
  name: 'Messages of the main chat wait, on a phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-subagents--main-chat-waits-three', found => found.querySelector('.ses-note'))
    await expect(doc.querySelector('.ses-note')).toHaveTextContent('3 messages from its main chat wait until this work is done.')
    await fits(doc.documentElement)
  },
}

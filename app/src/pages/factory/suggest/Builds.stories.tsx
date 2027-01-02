import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, ChatBuild, SessionActivity, SubagentsChat, SubagentsOfChat, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { factoryApi } from '../api.ts'
import { data } from '../demo.ts'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory, builds of a chat', id: 'pages-factory-chat-builds', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type ChatState = 'running' | 'done' | 'stopped'
type Setup = { orders: readonly string[]; state?: ChatState; wokenUp?: string; about?: Partial<SubagentsOfChat>; withChat?: boolean; at?: string; change?: () => void; leftBy?: string; subagent?: 'running' | 'stopped'; refused?: Record<string, string> }

const CHAT = 'ses-builds'
const SUBAGENT = 'ses-builds-sub'
const OTHER = 'ses-builds-other'
const TITLE = 'Build what is left of the invoice page'
const AGAIN = 'Build it once more'
const PATH = '/requirement/REQ-1'
const LIVE: ReadonlySet<string> = new Set(['queued', 'running', 'waiting_input', 'lost'])
const at = (minute: number) => new Date(Date.UTC(2027, 0, 13, 9, minute)).toISOString()
const orderOf = (key: string): WorkOrder | undefined => getState().workOrders!.find(one => one.key === key)
const attemptOf = (order: WorkOrder | undefined): WorkAttempt | undefined => getState().workAttempts!.find(one => one.id === order?.latestAttempt)

function buildOf(key: string, withChat: boolean, leftBy?: string): ChatBuild[] {
  const order = orderOf(key)
  if (!order) return []
  const attempt = attemptOf(order)
  const line = order.line ? 'waits' : attempt ? null : 'out'
  return [{ order: order.id, attempt: line ? null : attempt!.id, line, stops: line === 'waits' || (!line && (LIVE.has(attempt!.state) || !!attempt!.moving)), ...(withChat && { withChat }), ...(line === 'out' && leftBy && { leftBy }), ...(!line && attempt!.state === 'lost' && { lostAt: new Date().toISOString() }) }]
}

function answer({ orders, about, withChat = false, subagent, leftBy }: Setup, press?: string): SubagentsChat {
  const builds = orders.flatMap((key): ChatBuild[] => (press ? [{ order: orderOf(key)!.id, attempt: null, line: 'refused', press, stops: false }] : buildOf(key, withChat, leftBy)))
  return { main: { subagents: subagent ? [{ session: SUBAGENT, ...(subagent === 'running' ? { state: 'works' } : { state: 'ended', stoppedBy: 'with_main' }) }] : [], ready: 0, goesOn: builds.some(one => one.stops) ? 'when_done' : null, until: null, used: { all: 0, cached: 0, notCounted: 0 }, webEnded: null, ...about, builds } }
}

function chat({ state = 'done', wokenUp }: Setup): AgentSession {
  const turn = (id: string, its: ChatState, minute: number): AgentSession['runs'][number] => ({ id, state: its, startedAt: at(minute), claimedAt: at(minute), agent: 'claude', model: 'opus', ...(its !== 'running' && { endedAt: at(minute + 2) }) })
  const ask: SessionActivity = { id: 'ask', runId: 'first', at: at(0), type: 'prompt', body: 'Build the work orders that are ready and tell me what is still open.' }
  const started: SessionActivity = { id: 'started', runId: 'first', at: at(1), type: 'action', action: { tool: 'mcp__legan__start_build', label: 'Started a build', detail: '', state: 'done' } }
  const end: SessionActivity = { id: 'end', runId: 'first', at: at(2), type: 'response', ...(state === 'stopped' ? { signal: 'stop', body: 'Stopped.' } : { body: 'I started the builds. I tell you what is open when they are done.' }) }
  return {
    id: CHAT, issue: null, document: null, project: 'invoices', title: TITLE, creator: getState().session.me, createdAt: at(0), seenAt: at(50), agent: 'claude', sessionId: CHAT, plan: null,
    runs: [turn('first', state, 0), ...(wokenUp ? [turn('second', 'done', 20)] : [])],
    activities: [ask, started, ...(state === 'running' ? [] : [end]), ...(wokenUp ? [{ id: 'woken', runId: 'second', at: at(20), type: 'prompt' as const, body: 'Your builds are done.', by: { by: 'legan' as const } }, { id: 'said', runId: 'second', at: at(22), type: 'response' as const, body: wokenUp }] : [])],
  }
}

function subagentOf(state: 'running' | 'stopped'): AgentSession {
  return {
    id: SUBAGENT, issue: null, document: null, project: 'invoices', parent: CHAT, title: 'Compare the invoice pages of three rivals', creator: getState().session.me, createdAt: at(1), seenAt: at(50), agent: 'codex', sessionId: SUBAGENT, plan: null,
    runs: [{ id: 'sub-run', state, startedAt: at(1), claimedAt: at(1), agent: 'codex', model: 'gpt-5.6-sol', ...(state === 'stopped' && { endedAt: at(2) }) }],
    activities: [{ id: 'sub-ask', runId: 'sub-run', at: at(1), type: 'prompt', body: 'Compare the invoice pages of three rivals.', by: { by: 'agent', chat: CHAT } }, ...(state === 'stopped' ? [{ id: 'sub-end', runId: 'sub-run', at: at(2), type: 'response' as const, signal: 'stop' as const, body: 'Stopped.' }] : [])],
  }
}

function open(setup: Setup) {
  return page(PATH, {
    beforeEach: () => {
      const remote = api()
      const { request } = remote
      const answers = (path: string) => {
        const press = setup.refused?.[path.replace('/subagents/chats/', '')]
        return press || path === `/subagents/chats/${CHAT}` ? answer(setup, press) : null
      }
      remote.request = (async (method, path, options) => answers(path) ?? request(method, path, options)) as typeof request
      return () => { remote.request = request }
    },
    setup: () => {
      smallProject()
      const { workOrders, workAttempts, workReviews, workDeliveries, agentRuns } = data()
      const session = chat(setup)
      update({
        subagentsHere: true, workOrders, workAttempts, workReviews, workDeliveries, agentRuns, agentSessions: [session, ...(setup.refused ? [{ ...session, id: OTHER, sessionId: OTHER, title: AGAIN }] : []), ...(setup.subagent ? [subagentOf(setup.subagent)] : [])],
        agentPanel: { key: 'panel-builds', path: PATH, session: CHAT, issue: null, project: 'invoices', sources: [] } as NonNullable<ReturnType<typeof getState>['agentPanel']>,
      })
      patch('workOrders', 'wor-11', { line: { press: 'prs-1', at: at(1), why: { kind: 'merge', orders: ['wor-10'] } } })
      setup.change?.()
      return setup.at ?? PATH
    },
  })
}

const panel = async () => within(await screen.findByRole('complementary', { name: 'Agent' }))
const blockIn = async (root: HTMLElement) => within(await within(root).findByRole('region', { name: 'Builds' }))
const fits = (el: HTMLElement) => expect(el.scrollWidth).toBeLessThanOrEqual(el.clientWidth)

export const Waiting: Story = {
  ...open({ orders: ['WO-9', 'WO-11'] }),
  name: 'One build works and one waits in line, and the line can be left',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    await expect(await c.findByText('Waiting for 2 builds.', { selector: 'strong' })).toBeVisible()
    await expect(c.getByText('Legan goes on when they are done.')).toBeVisible()
    await expect(c.getByRole('link', { name: 'WO-9 Open an invoice from the reminder email' })).toHaveAttribute('href', expect.stringContaining('/work-order/WO-9'))
    await expect(c.getByText('Building')).toBeVisible()
    await expect(c.getByText('In line. Waiting for WO-10 to be merged.')).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('Waiting for 2 builds.')
    await userEvent.click(c.getByRole('button', { name: 'Take out of the line, WO-11' }))
    await waitFor(() => expect(orderOf('WO-11')!.line).toBeFalsy())
    await expect(await c.findByText('Taken out of the line')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Take out of the line, WO-11' })).toBeNull()
    await expect(await c.findByText('Waiting for 1 build.', { selector: 'strong' })).toBeVisible()
  },
}

export const WaitingDark: Story = { ...open({ orders: ['WO-9', 'WO-11'] }), name: 'One build works and one waits in line, dark', globals: { theme: 'dark' } }

export const StopByKeyboard: Story = {
  ...open({ orders: ['WO-9', 'WO-10'] }),
  name: 'A build is stopped by keyboard, and the keyboard goes on from the message box',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    const stop = await c.findByRole('button', { name: 'Stop “WO-9”' })
    await expect(c.queryByRole('button', { name: 'Stop “WO-10”' })).toBeNull()
    c.getByRole('link', { name: /^WO-9 / }).focus()
    await userEvent.tab()
    await expect(stop).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(attemptOf(orderOf('WO-9'))!.state).toBe('stopped'))
    await waitFor(() => expect(c.queryByRole('button', { name: 'Stop “WO-9”' })).toBeNull())
    await waitFor(async () => expect((await panel()).getByRole('textbox')).toHaveFocus())
    await expect(c.getByRole('status')).toHaveTextContent('All builds have ended.')
  },
}

export const NeedsAnAnswer: Story = {
  ...open({ orders: ['WO-9', 'WO-13'] }),
  name: 'A build that asks leads to the box where you answer it',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    await expect(await c.findByText('WO-13 needs your answer.', { selector: 'strong' })).toBeVisible()
    await expect(c.getByRole('status')).toHaveTextContent('WO-13 needs your answer.')
    await userEvent.click(c.getByRole('link', { name: 'WO-13 Move reminders that fall on a public holiday' }))
    await waitFor(() => expect(getRoute().path).toBe('/work-order/WO-13'))
    const box = await waitFor(() => {
      const found = canvasElement.querySelector<HTMLElement>('[id^="fac-answer-"] textarea')
      if (!found) throw new Error('the answer box is not there yet')
      return found
    })
    await waitFor(() => expect(box).toHaveFocus())
    await expect(getRoute().query).toEqual({ attempt: '1' })
  },
}

export const Working: Story = {
  ...open({ orders: ['WO-9', 'WO-11', 'WO-10'], state: 'running' }),
  name: 'Stop says how many builds it also stops, with the one in line',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Stop, also 2 builds' })).toBeVisible()
    await expect((await blockIn(canvasElement)).queryByText(/^Waiting for 2/)).toBeNull()
  },
}

export const StoppedTogether: Story = {
  ...open({ orders: ['WO-9', 'WO-11'], state: 'stopped', withChat: true, change: () => {
    patch('workOrders', 'wor-11', { line: null })
    patch('workAttempts', orderOf('WO-9')!.latestAttempt!, { state: 'stopped' })
    patch('workOrders', 'wor-9', { stage: 'failed' })
  } }),
  name: 'After a stop the chat says how many builds ended with it',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('You stopped Legan and 2 builds.')).toBeVisible()
    await expect((await blockIn(canvasElement)).queryByRole('button')).toBeNull()
  },
}

export const AllEnded: Story = {
  ...open({ orders: ['WO-10', 'WO-14'], wokenUp: 'WO-10 waits for your review. WO-14 failed: it took longer than an hour.' }),
  name: 'Legan went on by itself when all builds had ended',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Legan continued by itself.')).toBeVisible()
    const c = await blockIn(canvasElement)
    await expect(c.getByText('Ready for review')).toBeVisible()
    await expect(c.getByText(/^Build failed/)).toBeVisible()
    await expect(c.getAllByRole('status')).toHaveLength(1)
    await expect(c.getByRole('status')).toHaveTextContent('All builds have ended.')
    await expect(c.queryByRole('button')).toBeNull()
  },
}

export const ResultReady: Story = {
  ...open({ orders: ['WO-10'], about: { ready: 1, goesOn: 'with_your_message' } }),
  name: 'A result waits for the next message',
  play: async ({ canvasElement }) => {
    await expect(await (await blockIn(canvasElement)).findByText('1 result is ready. Legan gets it with your next message.')).toBeVisible()
  },
}

export const OrderGone: Story = {
  ...open({ orders: ['WO-9', 'WO-11'] }),
  name: 'A build is gone from the chat with its work order',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    await c.findByRole('link', { name: /^WO-9 / })
    update(s => ({ workOrders: s.workOrders!.filter(one => one.key !== 'WO-9') }))
    await waitFor(() => expect(c.queryByText(/WO-9/)).toBeNull())
    await expect(c.getAllByRole('listitem')).toHaveLength(1)
    update(s => ({ workOrders: s.workOrders!.filter(one => one.key !== 'WO-11') }))
    await waitFor(() => expect(within(canvasElement).queryByRole('region', { name: 'Builds' })).toBeNull())
  },
}

export const InWork: Story = {
  ...open({ orders: ['WO-9', 'WO-11'], at: `/work/${CHAT}` }),
  name: 'The chat in Work has the same list, and its row says what it waits for',
  play: async ({ canvasElement }) => {
    await expect(await (await blockIn(canvasElement)).findByText('Waiting for 2 builds.', { selector: 'strong' })).toBeVisible()
    const row = (await within(canvasElement).findByRole('link', { name: new RegExp(`^${TITLE}`) })).closest<HTMLElement>('.wsess-item')!
    await waitFor(() => expect(row).toHaveTextContent('Waiting for 2 builds'))
  },
}

const inState = (state: WorkAttempt['state'], more: Partial<WorkAttempt> = {}) => () => patch('workAttempts', orderOf('WO-9')!.latestAttempt!, { state, ...more })
const saysAlone = async (canvasElement: HTMLElement, words: string) => {
  const c = await blockIn(canvasElement)
  await expect(await c.findByText('Waiting for 1 build.', { selector: 'strong' })).toBeVisible()
  await expect(c.getByText('Legan goes on when it is done.')).toBeVisible()
  await expect(c.getByRole('status')).toHaveTextContent('Waiting for 1 build.')
  await expect(c.getByText(words)).toBeVisible()
  return c
}

export const Stopping: Story = {
  ...open({ orders: ['WO-9'], about: { goesOn: 'when_done' }, change: inState('stopping') }),
  name: 'A build that is stopping is still waited for, and can’t be stopped twice',
  play: async ({ canvasElement }) => {
    const c = await saysAlone(canvasElement, 'Stopping')
    await expect(c.queryByText('Building')).toBeNull()
    await expect(c.getByRole('button', { name: 'Stop “WO-9”' })).toHaveAttribute('aria-disabled', 'true')
  },
}

export const LostContact: Story = {
  ...open({ orders: ['WO-9'], change: () => {
    inState('lost')()
    patch('workOrders', 'wor-9', { stage: 'failed' })
  } }),
  name: 'A build that lost contact is waited for, and can be stopped',
  play: async ({ canvasElement }) => {
    const c = await saysAlone(canvasElement, 'Lost contact')
    await expect(c.getByRole('button', { name: 'Stop “WO-9”' })).toBeEnabled()
  },
}

export const Moving: Story = {
  ...open({ orders: ['WO-9'], change: inState('stopping', { moving: { machine: 'studio', computer: 'Studio Mac', agent: 'claude', state: 'stopping' } }) }),
  name: 'A build that moves says where it goes, and can be stopped',
  play: async ({ canvasElement }) => {
    const c = await saysAlone(canvasElement, 'Moving to Studio Mac')
    await expect(c.getByRole('button', { name: 'Stop “WO-9”' })).toBeEnabled()
  },
}

export const WaitingForComputer: Story = {
  ...open({ orders: ['WO-12'] }),
  name: 'A build waits for a computer',
  play: async ({ canvasElement }) => {
    const c = await saysAlone(canvasElement, 'Waiting for a computer')
    await expect(c.getByRole('button', { name: 'Stop “WO-12”' })).toBeEnabled()
  },
}

export const StartedMeanwhile: Story = {
  ...open({ orders: ['WO-9', 'WO-11'] }),
  name: 'Taking an order out of the line says so when its build has started, and shows it as building',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    const leave = await c.findByRole('button', { name: 'Take out of the line, WO-11' })
    const calls = factoryApi()
    const { leaveLine } = calls
    calls.leaveLine = (id, input) => {
      const works = attemptOf(orderOf('WO-9'))!
      update(s => ({ workAttempts: [...s.workAttempts!, { ...works, id: 'wor-11:1', order: 'wor-11', run: 'run-wor-11-1', session: 'wo-wor-11' }] }))
      patch('workOrders', 'wor-11', { line: null, stage: 'running', attempts: 1, latestAttempt: 'wor-11:1' })
      return leaveLine(id, input)
    }
    try {
      await userEvent.click(leave)
      await waitFor(() => expect(screen.getByText('WO-11 is already being built, so it’s no longer in line. To end it, stop the build.')).toBeVisible())
      await expect(screen.queryByText('WO-11 is out of the line')).toBeNull()
      await expect(await c.findByRole('button', { name: 'Stop “WO-11”' })).toBeVisible()
      await expect(c.queryByRole('button', { name: 'Take out of the line, WO-11' })).toBeNull()
      await expect(c.getAllByText('Building')).toHaveLength(2)
    } finally {
      calls.leaveLine = leaveLine
    }
  },
}

export const LeftMeanwhile: Story = {
  ...open({ orders: ['WO-9', 'WO-11'] }),
  name: 'Taking an order out of the line says so when it had left the line before',
  play: async ({ canvasElement }) => {
    const c = await blockIn(canvasElement)
    const leave = await c.findByRole('button', { name: 'Take out of the line, WO-11' })
    const calls = factoryApi()
    const { leaveLine } = calls
    calls.leaveLine = (id, input) => {
      patch('workOrders', 'wor-11', { line: null })
      return leaveLine(id, input)
    }
    try {
      await userEvent.click(leave)
      await waitFor(() => expect(screen.getByText('WO-11 was no longer in line, so nothing changed')).toBeVisible())
      await expect(screen.queryByText('WO-11 is out of the line')).toBeNull()
    } finally {
      calls.leaveLine = leaveLine
    }
  },
}

export const LeftByAnother: Story = {
  ...open({ orders: ['WO-11'], leftBy: 'tn', change: () => patch('workOrders', 'wor-11', { line: null }) }),
  name: 'An order that another person took out of the line names that person',
  play: async ({ canvasElement }) => {
    const { name } = getState().people.find(one => one.id === 'tn')!
    await expect(await (await blockIn(canvasElement)).findByText(`Taken out of the line by ${name}`)).toBeVisible()
  },
}

const ENDED = 'The Factory was turned off, so the rest of this press was not built. To build this, press Build again.'

export const RefusedInTwoChats: Story = {
  ...open({ orders: ['WO-11'], at: `/work/${CHAT}`, refused: { [CHAT]: 'prs-1', [OTHER]: 'prs-2' }, change: () => patch('workOrders', 'wor-11', { line: { press: 'prs-2', at: at(5), why: { kind: 'refused', reason: 'factory_off', text: ENDED } } }) }),
  name: 'A chat never shows why the same order was not built for another chat',
  play: async ({ canvasElement }) => {
    const first = await blockIn(canvasElement)
    await expect(await first.findByText('Not started')).toBeVisible()
    await expect(first.queryByText(ENDED)).toBeNull()
    await userEvent.click(await within(canvasElement).findByRole('link', { name: new RegExp(`^${AGAIN}`) }))
    await waitFor(async () => expect((await blockIn(canvasElement)).getByText(ENDED)).toBeVisible())
    await expect((await blockIn(canvasElement)).queryByText('Not started')).toBeNull()
    const later = 'This AI costs money, so this was not built.'
    patch('workOrders', 'wor-11', { line: null, lineEnded: { kind: 'refused', reason: 'costs', text: later } })
    await waitFor(async () => expect((await blockIn(canvasElement)).getByText('Not started')).toBeVisible())
    await expect((await blockIn(canvasElement)).queryByText(later)).toBeNull()
  },
}

const TOGETHER = { orders: ['WO-9', 'WO-11'], at: `/work/${CHAT}` }

export const Together: Story = {
  ...open({ ...TOGETHER, subagent: 'running' }),
  name: 'A chat waits for a sub-agent and for builds',
  play: async ({ canvasElement }) => {
    await expect(await (await blockIn(canvasElement)).findByText('Waiting for 2 builds.', { selector: 'strong' })).toBeVisible()
    const c = within(await within(canvasElement).findByRole('region', { name: 'Sub-agents' }))
    await expect(c.getByText('Waiting for 1 sub-agent.', { selector: 'strong' })).toBeVisible()
  },
}

export const TogetherWorking: Story = {
  ...open({ ...TOGETHER, subagent: 'running', state: 'running' }),
  name: 'Stop names the sub-agent and the builds that it also stops',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Stop, also 1 sub-agent and 2 builds' })).toBeVisible()
  },
}

export const TogetherStopped: Story = {
  ...open({ ...TOGETHER, subagent: 'stopped', state: 'stopped', withChat: true, change: () => {
    patch('workOrders', 'wor-11', { line: null })
    inState('stopped')()
    patch('workOrders', 'wor-9', { stage: 'failed' })
  } }),
  name: 'After a stop the chat names the sub-agent and the builds that ended with it',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('You stopped Legan, 1 sub-agent and 2 builds.')).toBeVisible()
    const c = await blockIn(canvasElement)
    await expect(c.getByText('Stopped')).toBeVisible()
    await expect(c.queryByText('Building')).toBeNull()
  },
}

const nothingCut = async (canvasElement: HTMLElement, story: string) => {
  const { doc, win } = await frameReady(canvasElement, story, found => found.querySelector('.ses-subs a'))
  for (const block of await within(doc.body).findAllByRole('region', { name: /^(Builds|Sub-agents)$/ })) {
    for (const one of [...within(block).getAllByRole('link'), ...within(block).getAllByRole('button')]) {
      await fits(one)
      await expect(one.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    }
  }
  await fits(doc.documentElement)
  return within(doc.body)
}

export const TogetherPhone: Story = {
  ...inFrame('pages-factory-chat-builds--together', 375, 'A chat with a sub-agent and builds on a phone'),
  name: 'On a phone a sub-agent and builds fit together',
  play: async ({ canvasElement }) => {
    const c = await nothingCut(canvasElement, 'pages-factory-chat-builds--together')
    await expect(c.getAllByRole('region', { name: /^(Builds|Sub-agents)$/ })).toHaveLength(2)
  },
}

export const WaitingPhone: Story = {
  ...inFrame('pages-factory-chat-builds--waiting-dark', 320, 'A chat with builds on a phone'),
  name: 'On a phone nothing is cut',
  play: async ({ canvasElement }) => {
    const c = await nothingCut(canvasElement, 'pages-factory-chat-builds--waiting-dark')
    await expect(await c.findByText('Waiting for 2 builds.', { selector: 'strong' })).toBeVisible()
  },
}

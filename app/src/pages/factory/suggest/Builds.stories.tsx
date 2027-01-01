import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentSession, ChatBuild, SessionActivity, SubagentsChat, SubagentsOfChat, WorkAttempt, WorkOrder } from '../../../../../shared/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, patch, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { data } from '../demo.ts'
import { smallProject } from '../home/storyRecords.ts'

const meta = { title: 'Pages/Factory, builds of a chat', id: 'pages-factory-chat-builds', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type ChatState = 'running' | 'done' | 'stopped'
type Setup = { orders: readonly string[]; state?: ChatState; wokenUp?: string; about?: Partial<SubagentsOfChat>; withChat?: boolean; at?: string; change?: () => void }

const CHAT = 'ses-builds'
const TITLE = 'Build what is left of the invoice page'
const PATH = '/requirement/REQ-1'
const LIVE: ReadonlySet<string> = new Set(['queued', 'running', 'waiting_input', 'lost'])
const at = (minute: number) => new Date(Date.UTC(2027, 0, 13, 9, minute)).toISOString()
const orderOf = (key: string): WorkOrder | undefined => getState().workOrders!.find(one => one.key === key)
const attemptOf = (order: WorkOrder | undefined): WorkAttempt | undefined => getState().workAttempts!.find(one => one.id === order?.latestAttempt)

function buildOf(key: string, withChat: boolean): ChatBuild[] {
  const order = orderOf(key)
  if (!order) return []
  const attempt = attemptOf(order)
  const line = order.line ? 'waits' : attempt ? null : 'out'
  return [{ order: order.id, attempt: line ? null : attempt!.id, line, stops: line === 'waits' || (!line && LIVE.has(attempt!.state)), ...(withChat && { withChat }) }]
}

function answer({ orders, about, withChat = false }: Setup): SubagentsChat {
  const builds = orders.flatMap(key => buildOf(key, withChat))
  return { main: { subagents: [], ready: 0, goesOn: builds.some(one => one.stops) ? 'when_done' : null, until: null, used: { all: 0, cached: 0, notCounted: 0 }, webEnded: null, ...about, builds } }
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

function open(setup: Setup) {
  return page(PATH, {
    beforeEach: () => {
      const remote = api()
      const { request } = remote
      remote.request = (async (method, path, options) => (path === `/subagents/chats/${CHAT}` ? answer(setup) : request(method, path, options))) as typeof request
      return () => { remote.request = request }
    },
    setup: () => {
      smallProject()
      const { workOrders, workAttempts, workReviews, workDeliveries, agentRuns } = data()
      const session = chat(setup)
      update({
        subagentsHere: true, workOrders, workAttempts, workReviews, workDeliveries, agentRuns, agentSessions: [session],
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

export const WaitingPhone: Story = {
  ...inFrame('pages-factory-chat-builds--waiting-dark', 320, 'A chat with builds on a phone'),
  name: 'On a phone nothing is cut',
  play: async ({ canvasElement }) => {
    const { doc, win } = await frameReady(canvasElement, 'pages-factory-chat-builds--waiting-dark', found => found.querySelector('.ses-subs a'))
    const c = await blockIn(doc.body)
    await c.findByText('Waiting for 2 builds.', { selector: 'strong' })
    for (const one of [...c.getAllByRole('link'), ...c.getAllByRole('button')]) {
      await fits(one)
      await expect(one.getBoundingClientRect().right).toBeLessThanOrEqual(win.innerWidth)
    }
    await fits(doc.documentElement)
  },
}

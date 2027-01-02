import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AccountOrder, AgentAccount, AgentRun, AgentSession, Computer, OrderAccount, SourceAnswer } from '../../../../shared/index.ts'
import { atClock } from '../../design-system/testing/clock.ts'
import { orderServer } from '../../lib/order/testing/orderServer.ts'
import { update } from '../../lib/store.ts'
import { inFrame, page, pageParameters } from '../StoryPage.tsx'
import { scriptRuns } from './replies.ts'
import { scriptWillRun } from './workTarget.ts'

const meta = { title: 'Pages/Work and the order of accounts', id: 'pages-order-job', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const NOW = new Date(2026, 11, 18, 13)
const at = (hour: number, minute = 0) => new Date(2026, 11, 18, hour, minute).toISOString()
const ID = 'ses-order'
const RUN = 'run-order'
const HUB = 'claude/hub/mach_desk'
const DESK: Computer = { id: 'mach_desk', name: 'Desktop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: at(12), runnerVersion: '0.3.0', updateAvailable: false, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }] }
const PLAN = { id: 'plan', machine: DESK.id, agent: 'claude', method: 'claude.ai', plan: null, label: 'Claude', source: 'claude/mark/plan', state: 'ready', connectedAt: at(9), checkedAt: at(12) } as unknown as AgentAccount
const KEY = { ...PLAN, id: 'key', method: 'api_key', label: 'Studio key', source: 'claude/mark/key' } as AgentAccount
const HOME: OrderAccount = { source: PLAN.source!, agent: 'claude', label: 'Claude', computers: ['Desktop'], state: 'ready', costs: false, restsUntil: at(16) }
const DEEPSEEK: OrderAccount = { source: HUB, account: 'deepseek', agent: 'claude', label: 'DeepSeek', computers: ['Desktop'], state: 'ready', costs: true, rev: 2, restsUntil: null }
const paid = (rev: number): AccountOrder => ({ claude: [{ source: HOME.source }, { source: HUB, account: 'deepseek', paid: { at: at(9), rev } }] })
const SKIPPED = [{ source: HOME.source, until: at(16) }]
const CHOICE: NonNullable<AgentRun['choice']> = { kind: 'chat', source: HUB, label: 'DeepSeek', reason: 'default_agent', computer: null }
const ALL_REST = 'Every account in your order for Claude Code has reached its limit. The work begins when the first one is back.'
const NOT_IN_ORDER = 'No account in your order for Claude Code can be used now, and Legan uses no other account that costs money without your yes. Say yes to the cost again in your order, and the work begins, or send this to an account that you choose.'
const NEEDS_YES = '“DeepSeek” isn’t in your order of accounts now, or you haven’t said yes to its cost as it is now. Put it back there, and the work begins, or send this to an account that you choose.'
const NOBODY: SourceAnswer = { chosen: null, waiting: null, refused: null }
const WAITS: SourceAnswer = { ...NOBODY, waiting: { cause: 'agent_not_ready', text: NOT_IN_ORDER } }

type Sent = { pick?: unknown }

let sent: Sent[] = []
let asked: Sent[] = []

const place = () => update(s => ({
  computers: [DESK], agentAccounts: [PLAN, KEY], aiSources: [], hubs: [], hubUses: [],
  computer: { ...s.computer, machine: DESK.id, agent: 'claude', models: {}, routes: {} }, workView: { ...s.workView, runWith: undefined },
}))

const job = (run: Partial<AgentRun>, answered = false) => () => {
  place()
  const failed = run.state === 'failed'
  update(s => ({
    agentRuns: [{ id: RUN, session: ID, agent: 'claude', machine: run.state === 'queued' ? null : DESK.id, choice: CHOICE, ...run } as AgentRun],
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Compare the two lease drafts', creator: s.session.me, createdAt: at(12), seenAt: at(12, 50), agent: 'claude', sessionId: ID, plan: null, folder: 'work-order',
      runs: [{ id: RUN, state: run.state, startedAt: at(12), agent: 'claude', ...(run.state !== 'queued' && { claimedAt: at(12) }), ...((failed || answered) && { endedAt: at(12, 30) }), ...(failed && { reason: 'plan_limit', limit: { window: 'five_hour', resetsAt: at(16) } }) }],
      activities: [
        { id: `${RUN}-ask`, runId: RUN, at: at(12), type: 'prompt', body: 'Compare the two lease drafts and list every clause that changed.' },
        ...(answered ? [{ id: `${RUN}-says`, runId: RUN, at: at(12, 30), type: 'response', body: 'Four clauses changed.' }] : []),
        ...(failed ? [{ id: `${RUN}-end`, runId: RUN, at: at(12, 30), type: 'error', reason: 'plan_limit', body: 'Claude usage limit reached.' }] : []),
      ],
    } as unknown as AgentSession, ...s.agentSessions],
  }))
  return `/work/${ID}`
}

const shows = (path: string, setup: () => string | void, { order = paid(2), answer = NOBODY, key = DEEPSEEK }: { order?: AccountOrder; answer?: SourceAnswer; key?: OrderAccount } = {}) => page(path, {
  setup, now: atClock(NOW),
  beforeEach: [() => orderServer({ accounts: [HOME, key], order }).install(), () => {
    sent = []
    asked = []
    const never = (input: Sent) => { sent.push(input); return new Promise<never>(() => {}) }
    scriptRuns({ start: never, stop: never, answer: never, rerun: (_id: string, input: Sent) => never(input) } as unknown as Parameters<typeof scriptRuns>[0])
    scriptWillRun(async ask => { asked.push(ask); return ask.pick?.source ? { ...NOBODY, chosen: { agent: 'claude', source: ask.pick.source, label: 'Studio key', model: null, machine: DESK.id, account: null, reason: 'picked', because: null, pickedAccount: true } } : answer })
    return () => { scriptRuns(null); scriptWillRun(null) }
  }],
})

const threadOf = async (root: HTMLElement) => within(await waitFor(() => {
  const el = root.querySelector<HTMLElement>('.ses-thread')
  expect(el).not.toBeNull()
  return el!
}))
const opensOrder = async (root: ReturnType<typeof within>) => {
  await userEvent.click(await root.findByRole('button', { name: 'Change order: Claude Code' }))
  await waitFor(() => expect(screen.getByRole('dialog', { name: 'Order of accounts for Claude Code' })).toBeVisible())
}

export const WentOn: Story = {
  ...shows('/work', job({ state: 'done', choice: { ...CHOICE, order: { skipped: SKIPPED, anew: true } } }, true)),
  name: 'A job says that Claude rests and DeepSeek was next, and what did not go along',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText(/Claude rests until 4:00 PM, and DeepSeek is next in your order\./)).toBeVisible()
    await expect(thread.getByText('This conversation goes on at DeepSeek. The text of your messages and Legan’s answers went along. What Claude Code had read and done in between did not.')).toBeVisible()
  },
}

export const AllRest: Story = {
  ...shows('/work', job({ state: 'queued', queuedCause: 'plan_limit', queuedReason: ALL_REST, choice: { ...CHOICE, order: { skipped: SKIPPED, until: at(16) } } })),
  name: 'A job that waits for every account in the order says when the first one is back',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText('Every account in your order for Claude Code has reached its limit. The work begins when the first one is back, at 4:00 PM.')).toBeVisible()
    await opensOrder(thread)
  },
}

export const WaitsForModel: Story = {
  ...shows('/work', job({ state: 'queued', queuedCause: 'plan_limit', queuedReason: 'No other account in your order has Opus.', requestedModel: 'opus', choice: { ...CHOICE, source: HOME.source, label: HOME.label, modelChosen: true, order: { skipped: SKIPPED, until: at(16), without: 'Opus' } } })),
  name: 'A job whose chosen model no other account has says so, when it begins, and how to choose another model',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText('No other account in your order has Opus. The work begins when this account is back from its limit, at 4:00 PM. Edit the message to choose another model.')).toBeVisible()
  },
}
const ONLY_LAPTOP = 'Only “Laptop” has GPT-6 Luna, and it is offline. Wake it up. If it’s on already, start Legan again there, and the work begins. Edit the message to choose another model.'

export const OnlyOneHasModel: Story = {
  ...shows('/work', job({ state: 'queued', agent: 'codex', queuedCause: 'chosen_offline', queuedReason: ONLY_LAPTOP, requestedModel: 'gpt-6-luna', choice: { ...CHOICE, modelChosen: true } })),
  name: 'A job for a model that only a computer that is off has says that the model is the reason',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText(ONLY_LAPTOP)).toBeVisible()
  },
}
export const WaitsForYes: Story = {
  ...shows('/work', job({ state: 'queued', queuedCause: 'agent_not_ready', queuedReason: NOT_IN_ORDER }), { order: paid(1) }),
  name: 'A job that waits for a yes to a cost opens the order',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText(NOT_IN_ORDER)).toBeVisible()
    await opensOrder(thread)
    await waitFor(() => expect(screen.getByText('The key was changed. Legan skips it until you say yes to the cost again.')).toBeVisible())
  },
}

export const UseWhereItWaits: Story = {
  ...shows('/work', job({ state: 'queued', queuedCause: 'source_gone', queuedReason: NEEDS_YES }), { order: paid(1) }),
  name: 'A job that waits for a yes at an account can use that account, with its cost beside it',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText(NEEDS_YES)).toBeVisible()
    const button = await thread.findByRole('button', { name: 'Use DeepSeek' })
    await expect(thread.getByText('DeepSeek costs money for each use. This conversation goes on at DeepSeek, also with its next messages. Your order doesn’t change.')).toBeVisible()
    await userEvent.click(button)
    await waitFor(() => expect(sent).toMatchObject([{ pick: { source: HUB, pickedAccount: true, account: 'deepseek' }, ifWaiting: true }]))
  },
}

export const UseWhereItWaitsAway: Story = {
  ...shows('/work', job({ state: 'queued', queuedCause: 'source_gone', queuedReason: NEEDS_YES }), { order: paid(1), key: { ...DEEPSEEK, state: 'hub_off' } }),
  name: 'A job says before the press that it would wait again, when its account can’t work now',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('button', { name: 'Use DeepSeek' })).toBeVisible()
    await expect(thread.getByText('DeepSeek costs money for each use. This conversation goes on at DeepSeek, also with its next messages. Your order doesn’t change. The hub of DeepSeek is off, so work waits there until it’s on again.')).toBeVisible()
  },
}

const AT_LIMIT = job({ state: 'failed', choice: { ...CHOICE, source: HOME.source, label: 'Claude' } })
export const GoOnWith: Story = {
  ...shows('/work', AT_LIMIT, { answer: { ...NOBODY, next: { source: HUB, account: 'deepseek', label: 'DeepSeek', state: 'ready', model: null, costs: true } } }),
  name: 'A job that stopped at a limit goes on with the next account, and says that it costs money',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    const button = await thread.findByRole('button', { name: 'Go on with DeepSeek' })
    await expect(thread.getByText('DeepSeek costs money for each use. This conversation goes on at DeepSeek, also with its next messages. Your order doesn’t change.')).toBeVisible()
    await userEvent.click(button)
    await waitFor(() => expect(sent.map(({ pick }) => pick)).toEqual([{ source: HUB, pickedAccount: true, account: 'deepseek' }]))
  },
}
export const GoOnWaits: Story = {
  ...shows('/work', AT_LIMIT, { answer: { ...NOBODY, next: { source: KEY.source!, label: 'Claude (work)', state: 'offline', model: null, costs: false } } }),
  name: 'A job says before the press that it waits at the next account, when that one can’t work now',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('button', { name: 'Go on with Claude (work)' })).toBeVisible()
    await expect(thread.getByText('This conversation goes on at Claude (work), also with its next messages. Your order doesn’t change. The computer of Claude (work) is offline, so work waits there until it’s on again.')).toBeVisible()
  },
}
export const NoNext: Story = {
  ...shows('/work', AT_LIMIT),
  name: 'A job that stopped at a limit names no next account when the server names none',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText('Stopped at your plan’s five-hour limit')).toBeVisible()
    await waitFor(() => expect(asked.length).toBeGreaterThan(0))
    await expect(thread.queryByRole('button', { name: /^Go on with/ })).toBeNull()
  },
}
export const NoneWithModel: Story = {
  ...shows('/work', AT_LIMIT, { answer: { ...NOBODY, noneWith: 'Opus' } }),
  name: 'A job that stopped at a limit says that no other account has the chosen model',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText('No other account in your order has Opus. To go on now, choose another model for your next message.')).toBeVisible()
    await expect(thread.queryByRole('button', { name: /^Go on with/ })).toBeNull()
  },
}

const choosesKey = async (root: ReturnType<typeof within>) => {
  await userEvent.click(await root.findByRole('button', { name: 'Choose an account' }))
  await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /API key/ }))
  await waitFor(() => expect(asked.at(-1)?.pick).toMatchObject({ source: KEY.source, pickedAccount: true }))
  await waitFor(() => expect(root.queryByText(NOT_IN_ORDER, { ignore: '.sr-only' })).toBeNull())
}

export const BeforeSending: Story = {
  ...shows('/work', place, { order: paid(1), answer: WAITS }),
  name: 'New work says before sending that it waits for a yes, and offers the order and an account',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await expect(await canvas.findByText(NOT_IN_ORDER, { ignore: '.sr-only' })).toBeVisible()
    await expect(await canvas.findByRole('button', { name: 'Change order: Claude Code' })).toBeVisible()
    await choosesKey(canvas)
    await expect(sent).toEqual([])
  },
}

export const WelcomeBeforeSending: Story = {
  ...shows('/work?home=office', place, { order: paid(1), answer: WAITS }),
  name: 'The welcome screen says before sending that new work waits for a yes, and offers the order and an account',
  play: BeforeSending.play!,
}

export const PanelBeforeSending: Story = {
  ...shows('/issue/ADV-1', () => { place(); update({ agentPanel: { key: 'order', path: '/issue/ADV-1' } }) }, { order: paid(1), answer: WAITS }),
  name: 'The side panel says before sending that work waits for a yes, and offers the order and an account',
  play: async () => {
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    await expect(await panel.findByText(NOT_IN_ORDER)).toBeVisible()
    await expect(await panel.findByRole('button', { name: 'Change order: Claude Code' })).toBeVisible()
    await choosesKey(panel)
  },
}

export const WentOnPhone: Story = { ...inFrame('pages-order-job--went-on', 390, 'A job that went on at another account, on a phone'), name: 'A job that went on at another account, on a phone' }
export const GoOnPhone: Story = { ...inFrame('pages-order-job--go-on-with', 320, 'A job that can go on with the next account, on a phone'), name: 'A job that can go on with the next account, on a phone' }
export const BeforeSendingPhone: Story = { ...inFrame('pages-order-job--before-sending', 320, 'New work that waits for a yes, on a phone'), name: 'New work that waits for a yes, on a phone' }
export const WelcomeBeforeSendingPhone: Story = { ...inFrame('pages-order-job--welcome-before-sending', 320, 'The welcome screen with work that waits for a yes, on a phone'), name: 'The welcome screen with work that waits for a yes, on a phone' }

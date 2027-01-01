import { expect, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, Computer, HeldAccount, Hub, HubCaller, HubHour, HubHours, HubUsageWeek, OnTimes, RunChoice, SourceRoutes, StaysOn, StaysOnLine } from '../../../../../../shared/index.ts'
import { update } from '../../../../lib/store.ts'
import { hubCalls } from '../../hubCalls.ts'

type Calls = typeof hubCalls

export const NOW = new Date(2026, 11, 18, 13, 31)
export const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
export const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
export const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }], repos: [], ...more,
})
const LINUX = { os: 'Ubuntu 24.04' }
export const AWAY = { status: 'offline', lastSeenAt: at(18, 2, 10) } as const
export const DESKTOP = computer('desktop', 'Desktop', LINUX)
export const LAPTOP = computer('laptop', 'Laptop')
export const STUDIO = computer('studio', 'Studio', { os: 'Debian 13' })
export const MINI = computer('mini', 'Mini', { status: 'offline', lastSeenAt: ago(620) })
const FOUR = [DESKTOP, LAPTOP, STUDIO, MINI]
export const TEN = [...FOUR, computer('travel', 'Travel', { os: 'Windows 11' }), ...['Kitchen', 'Garage', 'Spare', 'Office', 'Van'].map(name => computer(name.toLowerCase(), name))]
export const LONG = [
  computer('desktop', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', LINUX), computer('laptop', 'Design team laptop for the winter catalogue and the spring collection'),
  computer('studio', 'Studio on the second floor, next to the window that never closes', LINUX),
]

const joined = (machine: string): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: ago(4) })
export const hubOf = (machine = 'desktop', callers = ['laptop', 'studio', 'mini'], more: Partial<Hub> = {}): Hub => ({
  id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, guests: [], callers: callers.map(joined), accounts: [{ id: 'deepseek', label: 'DeepSeek', kind: 'key', form: 'anthropic', on: true }], ...more,
})
export const held = (id: string, name: string, more: Partial<HeldAccount> = {}): HeldAccount => ({ id, kind: 'subscription', agent: 'claude', name, who: 'm•••@k•••.com', plan: 'max', source: `claude/mark/${id}`, alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more })
export const left = (name: string, leftPercent: number, resetsAt: string) => ({ name, leftPercent, resetsAt, reportedAt: ago(11) })
export const CLAUDE = held('claude', 'Claude', { windows: [left('five_hour', 62, at(18, 16)), left('seven_day', 71, at(21, 9))] })
export const CHATGPT = held('chatgpt', 'ChatGPT', { agent: 'codex', plan: 'pro', windows: [left('10080_minutes', 81, at(22, 14))] })
export const DEEPSEEK = held('deepseek', 'DeepSeek', { kind: 'key', who: null, plan: null, source: null })
export const THREE = [CLAUDE, CHATGPT, DEEPSEEK]

const choice = (source: string, kind: RunChoice['kind']): RunChoice => ({ kind, source, label: null, reason: 'your_setting', computer: 'your_default' })
export const THROUGH = 'claude/hub/desktop'
export const run = (id: string, source: string, kind: RunChoice['kind'], more: Partial<AgentRun> = {}): AgentRun => ({
  id, session: `ses-${id}`, requestId: null, issue: null, document: null, state: 'running', agent: 'claude', model: null, requestedModel: null, machine: 'desktop', requestedMachine: null, choice: choice(source, kind), queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: ago(12), claimedAt: ago(4), lostAt: null, endedAt: null, saving: false, notKept: false, ...more,
})
const TITLES: Record<string, string> = { deck: 'Q3 board deck', login: 'Login redirect loses the return address', pricing: 'Pricing page, second draft', call: 'Summary of the Friday call' }
export const RUNS = [
  run('deck', THROUGH, 'document', { machine: 'laptop' }), run('login', 'claude/mark/chatgpt', 'build', { agent: 'codex', claimedAt: ago(11), createdAt: ago(13) }),
  run('pricing', 'claude/mark/claude', 'document', { claimedAt: ago(1), createdAt: ago(2) }), run('call', THROUGH, 'chat', { machine: 'studio', state: 'done', createdAt: ago(40), endedAt: at(18, 13, 2) }),
]
const queued = (id: string, machine: string) => run(id, THROUGH, 'document', { state: 'queued', queuedCause: 'hub_off', machine: null, requestedMachine: machine, claimedAt: null, createdAt: ago(id === 'deck' ? 50 : 40) })
export const WAITING = [queued('deck', 'laptop'), queued('pricing', 'studio')]

export const hour = (day: number, h: number, tokens: number, requests: number): HubHour => ({ at: at(day, h), tokens, requests, jobs: 0 })
const TODAY = [[0, 60_000, 18], [6, 40_000, 14], [8, 300_000, 88], [9, 520_000, 142], [10, 700_000, 176], [11, 560_000, 151], [12, 200_000, 97], [13, 120_000, 64]]
export const HOURS: HubHours = { today: TODAY.map(([h, tokens, requests]) => hour(18, h!, tokens!, requests!)), yesterday: [hour(17, 9, 2_000_000, 500), hour(17, 13, 900_000, 100), hour(17, 20, 1_300_000, 300)], notCounted: 3, known: true }
export const TIMES: OnTimes = { since: at(1), computer: [{ from: at(1), to: null, ended: null }], hub: [{ from: at(1), to: at(4, 9), ended: 'restarted' }, { from: at(4, 9, 5), to: null, ended: null }] }
export const GONE: OnTimes = { ...TIMES, computer: [{ from: at(1), to: at(18, 2, 10), ended: 'not_heard' }], hub: [{ from: at(4, 9, 5), to: at(18, 2, 10), ended: 'not_heard' }] }
export const WEEK: HubUsageWeek = {
  from: '2026-12-14', first: '2026-12-02', callers: [], accounts: [{ id: 'deepseek', name: 'DeepSeek' }],
  rows: [{ day: '2026-12-15', caller: 'laptop', account: 'deepseek', model: 'deepseek-chat', kind: 'document', fresh: 200_000, cached: 900_000, written: 60_000, output: 80_000, requests: 455, notCounted: 0 }],
}

const YES: StaysOnLine = { state: 'yes', why: null, fix: null }
export const FINE: StaysOn = { sleep: YES, restart: YES, power: YES, signIn: YES, signInEndsAt: null, battery: false, sleptAt: null, changes: true }
export const ENDS: Pick<StaysOn, 'signIn' | 'signInEndsAt'> = { signIn: { state: 'no', why: 'sign_in_ends', fix: 'keep_signed_in' }, signInEndsAt: new Date(2027, 5, 10, 9).toISOString() }

export type Shows = { path?: string; computers?: Computer[]; hubs?: Hub[]; runs?: AgentRun[]; accounts?: HeldAccount[]; signedIn?: AgentAccount[]; routes?: SourceRoutes; calls?: Partial<Calls> }
export const dayOf = ({ path = '/router/hub/desktop', computers = FOUR, hubs = [hubOf()], runs = RUNS, accounts = THREE, signedIn = [], routes = {}, calls = {} }: Shows = {}) => [path, {
  setup: () => update(s => ({ computer: { ...s.computer, routes }, computers, hubs, hubUses: [], agentAccounts: signedIn, agentRuns: runs, agentSessions: runs.map(({ id, session }) => ({ id: session, title: TITLES[id] ?? id, issue: null, document: null, project: null, agent: 'claude' as const, createdAt: ago(60), activities: [], runs: [], plan: null, sessionId: null })) })),
  beforeEach: () => {
    const before = { ...hubCalls }
    Object.assign(hubCalls, {
      open: async () => true, asking: async () => ({ not: null, requests: [] }), accounts: async () => ({ accounts, shares: false }), onTimes: async () => TIMES, hours: async () => HOURS, staysOn: async () => ({ ...FINE, ...ENDS }), usage: async () => WEEK, ...calls,
    } satisfies Partial<Calls>)
    return () => { Object.assign(hubCalls, before) }
  },
}] as const

export const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
export const words = (element: Element) => element.textContent.replace(/\s+/g, ' ').trim()
export const list = (canvasElement: HTMLElement, name: string) => [...within(canvasElement).getByRole('list', { name }).children].map(words)
export const part = (canvasElement: HTMLElement, name: string) => within(within(canvasElement).getByRole('region', { name }))
export const partSoon = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
export const jobs = (canvasElement: HTMLElement, name: string) => part(canvasElement, name).getAllByRole('listitem').map(words)
const LINES = ':is(.hubt-under, .hubt-acc) :is(.hubt-says, .hubt-dot > :last-child)'
const isCut = (line: Element) => {
  const text = line.ownerDocument.createRange()
  text.selectNodeContents(line)
  return text.getBoundingClientRect().width > line.getBoundingClientRect().width + 0.1
}
export const linesWhole = async (doc: Document, atLeast = 3) => {
  await doc.fonts.ready
  await waitFor(() => expect(doc.querySelectorAll('[aria-label="Your other computers"] .hubt-under').length).toBeGreaterThanOrEqual(atLeast))
  await waitFor(() => expect([...doc.querySelectorAll(LINES)].filter(isCut).map(line => line.textContent)).toEqual([]))
}

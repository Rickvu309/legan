import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentRun, Computer, HeldAccount, Hub, HubCaller, HubHour, HubHours, HubUsageWeek, OnTimes, RunChoice } from '../../../../../shared/index.ts'
import { atClock } from '../../../design-system/testing/clock.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-screen', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const NOW = new Date(2026, 11, 18, 13, 31)
const at = (day: number, hour = 0, minute = 0) => new Date(2026, 11, day, hour, minute).toISOString()
const ago = (minutes: number) => new Date(NOW.getTime() - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }], repos: [], ...more,
})
const LINUX = { os: 'Ubuntu 24.04' }
const AWAY = { status: 'offline', lastSeenAt: at(18, 2, 10) } as const
const DESKTOP = computer('desktop', 'Desktop', LINUX)
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio', { os: 'Debian 13' })
const MINI = computer('mini', 'Mini', { status: 'offline', lastSeenAt: ago(620) })
const FOUR = [DESKTOP, LAPTOP, STUDIO, MINI]
const TEN = [...FOUR, computer('travel', 'Travel', { os: 'Windows 11' }), ...['Kitchen', 'Garage', 'Spare', 'Office', 'Van'].map(name => computer(name.toLowerCase(), name))]
const LONG = [
  computer('desktop', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', LINUX), computer('laptop', 'Design team laptop for the winter catalogue and the spring collection'),
  computer('studio', 'Studio on the second floor, next to the window that never closes', LINUX),
]

const joined = (machine: string): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: ago(4) })
const hubOf = (machine = 'desktop', callers = ['laptop', 'studio', 'mini'], more: Partial<Hub> = {}): Hub => ({
  id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, guests: [], callers: callers.map(joined), accounts: [{ id: 'deepseek', label: 'DeepSeek', kind: 'key', form: 'anthropic', on: true }], ...more,
})
const held = (id: string, name: string, more: Partial<HeldAccount> = {}): HeldAccount => ({ id, kind: 'subscription', agent: 'claude', name, who: 'm•••@k•••.com', plan: 'max', source: `claude/mark/${id}`, alsoOn: [], renews: 'sign_in', state: 'ready', windows: [], ...more })
const left = (name: string, leftPercent: number, resetsAt: string) => ({ name, leftPercent, resetsAt, reportedAt: ago(11) })
const CLAUDE = held('claude', 'Claude', { windows: [left('five_hour', 62, at(18, 16)), left('seven_day', 71, at(21, 9))] })
const CHATGPT = held('chatgpt', 'ChatGPT', { agent: 'codex', plan: 'pro', windows: [left('10080_minutes', 81, at(22, 14))] })
const DEEPSEEK = held('deepseek', 'DeepSeek', { kind: 'key', who: null, plan: null, source: null })
const THREE = [CLAUDE, CHATGPT, DEEPSEEK]

const choice = (source: string, kind: RunChoice['kind']): RunChoice => ({ kind, source, label: null, reason: 'your_setting', computer: 'your_default' })
const THROUGH = 'claude/hub/desktop'
const run = (id: string, source: string, kind: RunChoice['kind'], more: Partial<AgentRun> = {}): AgentRun => ({
  id, session: `ses-${id}`, requestId: null, issue: null, document: null, state: 'running', agent: 'claude', model: null, requestedModel: null, machine: 'desktop', requestedMachine: null, choice: choice(source, kind), queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: ago(12), claimedAt: ago(4), lostAt: null, endedAt: null, saving: false, notKept: false, ...more,
})
const TITLES: Record<string, string> = { deck: 'Q3 board deck', login: 'Login redirect loses the return address', pricing: 'Pricing page, second draft', call: 'Summary of the Friday call' }
const RUNS = [
  run('deck', THROUGH, 'document', { machine: 'laptop' }), run('login', 'claude/mark/chatgpt', 'build', { agent: 'codex', claimedAt: ago(11), createdAt: ago(13) }),
  run('pricing', 'claude/mark/claude', 'document', { claimedAt: ago(1), createdAt: ago(2) }), run('call', THROUGH, 'chat', { machine: 'studio', state: 'done', createdAt: ago(40), endedAt: at(18, 13, 2) }),
]
const queued = (id: string, machine: string) => run(id, THROUGH, 'document', { state: 'queued', queuedCause: 'hub_off', machine: null, requestedMachine: machine, claimedAt: null, createdAt: ago(id === 'deck' ? 50 : 40) })
const WAITING = [queued('deck', 'laptop'), queued('pricing', 'studio')]

const hour = (day: number, h: number, tokens: number, requests: number): HubHour => ({ at: at(day, h), tokens, requests, jobs: 0 })
const TODAY = [[0, 60_000, 18], [6, 40_000, 14], [8, 300_000, 88], [9, 520_000, 142], [10, 700_000, 176], [11, 560_000, 151], [12, 200_000, 97], [13, 120_000, 64]]
const HOURS: HubHours = { today: TODAY.map(([h, tokens, requests]) => hour(18, h!, tokens!, requests!)), yesterday: [hour(17, 9, 2_000_000, 500), hour(17, 13, 900_000, 100), hour(17, 20, 1_300_000, 300)], notCounted: 3, known: true }
const TIMES: OnTimes = { since: at(1), computer: [{ from: at(1), to: null, ended: null }], hub: [{ from: at(1), to: at(4, 9), ended: 'restarted' }, { from: at(4, 9, 5), to: null, ended: null }] }
const GONE: OnTimes = { ...TIMES, computer: [{ from: at(1), to: at(18, 2, 10), ended: 'not_heard' }], hub: [{ from: at(4, 9, 5), to: at(18, 2, 10), ended: 'not_heard' }] }
const WEEK: HubUsageWeek = {
  from: '2026-12-14', first: '2026-12-02', callers: [], accounts: [{ id: 'deepseek', name: 'DeepSeek' }],
  rows: [{ day: '2026-12-15', caller: 'laptop', account: 'deepseek', model: 'deepseek-chat', kind: 'document', fresh: 200_000, cached: 900_000, written: 60_000, output: 80_000, requests: 455, notCounted: 0 }],
}

type Shows = { path?: string; computers?: Computer[]; hubs?: Hub[]; runs?: AgentRun[]; accounts?: HeldAccount[]; signedIn?: NonNullable<ReturnType<typeof getState>['agentAccounts']>; calls?: Partial<Calls> }
const shows = ({ path = '/router/hub/desktop', computers = FOUR, hubs = [hubOf()], runs = RUNS, accounts = THREE, signedIn = [], calls = {} }: Shows = {}) => page(path, {
  setup: () => update({ computers, hubs, hubUses: [], agentAccounts: signedIn, agentRuns: runs, agentSessions: runs.map(({ id, session }) => ({ id: session, title: TITLES[id] ?? id, issue: null, document: null, project: null, agent: 'claude' as const, createdAt: ago(60), activities: [], runs: [], plan: null, sessionId: null })) }),
  now: atClock(NOW),
  beforeEach: () => {
    const before = { ...hubCalls }
    Object.assign(hubCalls, {
      open: async () => true, accounts: async () => ({ accounts, shares: false }), onTimes: async () => TIMES, hours: async () => HOURS, signInEnd: async () => ({ endsAt: new Date(2027, 5, 10, 9).toISOString() }), usage: async () => WEEK, ...calls,
    } satisfies Partial<Calls>)
    return () => { Object.assign(hubCalls, before) }
  },
})

const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const words = (element: Element) => element.textContent.replace(/\s+/g, ' ').trim()
const list = (canvasElement: HTMLElement, name: string) => [...within(canvasElement).getByRole('list', { name }).children].map(words)
const part = (canvasElement: HTMLElement, name: string) => within(within(canvasElement).getByRole('region', { name }))
const jobs = (canvasElement: HTMLElement, name: string) => part(canvasElement, name).getAllByRole('listitem').map(words)

export const On: Story = {
  ...shows(),
  name: 'A hub at work: every number is the one that was measured',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect(await c.findByText('14 days without a break')).toBeVisible()
    await waitFor(() => expect(list(canvasElement, 'Your other computers')).toEqual(['LaptopUses DeepSeek', 'StudioConnected', 'MiniOffline']))
    await waitFor(() => expect(list(canvasElement, 'AI accounts on the hub')).toEqual(['ClaudeMax subscription62% left at 1:20 PM', 'ChatGPTPro subscription81% left at 1:20 PM', 'DeepSeekAPI key1.2M tokens this week', 'Add an AI accountA subscription, an API key or a model on Desktop.']))
    await expect(jobs(canvasElement, 'Going through the hub')).toEqual(['Pricing page, second draftDesktop, document1 min', 'Q3 board deckLaptop, document4 min', 'Login redirect loses the return addressDesktop, build11 min', 'Summary of the Friday callStudio, done1:02 PM'])
    const day = part(canvasElement, 'Work today')
    await expect(day.getByText('2.5M')).toBeVisible()
    await expect(day.getByText('tokens, 750 requests')).toBeVisible()
    await expect(day.getByText('19% more than yesterday by 1:00 PM')).toBeVisible()
    await expect(day.getByText('3 requests not counted.')).toBeVisible()
    await expect(day.getByRole('img', { name: /^12:00 AM, 60,000 tokens in 18 requests\..*1:00 PM, 120,000 tokens in 64 requests$/ })).toBeVisible()
    const stays = part(canvasElement, 'Stays on 24/7')
    await expect(stays.getByText('On all week')).toBeVisible()
    await expect(stays.getByText('Ends on Jun 10, 2027')).toBeVisible()
  },
}
export const OnView: Story = { ...shows(), name: 'A hub at work' }
export const OnDark: Story = { ...shows(), globals: { theme: 'dark' } }
export const OnPhone: Story = inFrame('pages-router-hub-screen--on-view', 390, 'A hub at work, on a phone')
export const OnPhoneDark: Story = inFrame('pages-router-hub-screen--on-dark', 390, 'A hub at work, on a phone in the dark')
export const OnNarrow: Story = inFrame('pages-router-hub-screen--on-view', 860, 'A hub at work, in a narrow window')
export const OnTwentyFour: Story = {
  ...shows(),
  name: 'The times follow the 24-hour setting',
  play: async ({ canvasElement }) => {
    const before = getState().settings
    update(s => ({ settings: { ...s.settings, preferences: { ...s.settings.preferences, timeFormat: '24-hour' } } }))
    await expect(await within(canvasElement).findByText('62% left at 13:20')).toBeVisible()
    await expect(within(canvasElement).getByText('19% more than yesterday by 13:00')).toBeVisible()
    update({ settings: before })
  },
}
export const Lights: Story = {
  ...shows(),
  name: 'Pointing at a computer or a job lights only its way',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await heading(canvasElement, 'Desktop')
    const dimmed = () => [...canvasElement.querySelectorAll('.hubt-stage [data-dim] b')].map(name => name.firstChild!.textContent)
    await waitFor(() => expect(canvasElement.querySelectorAll('.hubt-wire[data-used]')).toHaveLength(4))
    await userEvent.hover(c.getByRole('link', { name: 'Open Laptop' }))
    await waitFor(() => expect(dimmed()).toEqual(['Studio', 'Mini', 'Claude', 'ChatGPT']))
    await expect(canvasElement.querySelectorAll('.hubt-wire[data-used]')).toHaveLength(2)
    await userEvent.hover(c.getByRole('link', { name: 'Open Studio' }))
    await waitFor(() => expect(dimmed()).toEqual([]))
    await userEvent.hover(c.getByRole('link', { name: /Login redirect/ }))
    await waitFor(() => expect(dimmed()).toEqual(['Laptop', 'Studio', 'Mini', 'Claude', 'DeepSeek']))
  },
}
export const Leads: Story = {
  ...shows(),
  name: 'Everything on the table leads to its details, and the keyboard reaches it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await heading(canvasElement, 'Desktop')
    c.getByRole('link', { name: 'Open Laptop' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(getRoute().raw).toBe('/router/hub/desktop/details?part=caller%3Alaptop'))
    await waitFor(() => expect(document.activeElement).toHaveTextContent(/^Laptop/))
    await expect(c.getByRole('button', { name: 'Stop using: Laptop' })).toBeVisible()
    await userEvent.click(c.getByRole('link', { name: 'Hub on Desktop' }))
    await heading(canvasElement, 'Desktop')
    await userEvent.click(c.getByRole('button', { name: 'More for the hub' }))
    await expect((await screen.findAllByRole('menuitem')).map(words)).toEqual(['Computers', 'AI accounts', 'Teammates', 'Tokens', 'All details'])
    await userEvent.click(screen.getByRole('menuitem', { name: 'Teammates' }))
    await waitFor(() => expect(getRoute().query).toEqual({ part: 'teammates' }))
  },
}
export const AddsAccount: Story = {
  ...shows(),
  name: 'Adding an AI account opens its dialog',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Add AI account' }))
    await expect(await screen.findByRole('dialog', { name: 'Add an AI account' })).toBeVisible()
  },
}
export const Quiet: Story = {
  ...shows({ runs: [], calls: { hours: async () => ({ today: [], yesterday: [], notCounted: 0, known: true }), signInEnd: async () => ({ endsAt: null }), usage: async () => ({ ...WEEK, rows: [] }) } }),
  name: 'A hub on a day without work',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('No job uses the hub now.')).toBeVisible()
    await expect(await within(canvasElement).findByText('Not used this week')).toBeVisible()
    await expect(await within(canvasElement).findByText('Doesn’t end')).toBeVisible()
    await expect(canvasElement.querySelectorAll('.hubt-pulse')).toHaveLength(0)
  },
}
export const NotKnown: Story = {
  ...shows({ calls: { onTimes: async () => { throw new Error('away') }, hours: async () => { throw new Error('away') }, signInEnd: async () => null, usage: async () => null } }),
  name: 'What nobody knows yet is left out',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Legan couldn’t load the counts.')).toBeVisible()
    await expect(c.queryByText(/without a break|On all week|Tailscale sign-in/)).toBeNull()
    Object.assign(hubCalls, { hours: async () => HOURS })
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByText('2.5M')).toBeVisible()
  },
}
const FULL = { ...CLAUDE, state: 'limit' as const, windows: [left('five_hour', 0, at(18, 16)), left('seven_day', 71, at(21, 9))] }
export const Limit: Story = {
  ...shows({ accounts: [FULL, CHATGPT, DEEPSEEK] }),
  name: 'An account at its limit rests, and the screen says until when',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Claude’s five-hour limit is used up. It can work again at 4:00 PM.')).toBeVisible()
    await expect(list(canvasElement, 'AI accounts on the hub')[0]).toBe('ClaudeMax subscriptionRests until 4:00 PM')
    await expect(within(canvasElement).getByRole('link', { name: 'See the limits of Claude' })).toBeVisible()
  },
}
export const LimitDark: Story = { ...shows({ accounts: [FULL, CHATGPT, DEEPSEEK] }), globals: { theme: 'dark' } }
export const LimitPhone: Story = inFrame('pages-router-hub-screen--limit', 390, 'A limit on a phone')

const LAST = [{ ...held('claude', 'Claude'), state: 'unknown' as const, windows: [{ ...left('five_hour', 62, at(18, 16)), reportedAt: at(18, 2, 5) }] }, { ...held('chatgpt', 'ChatGPT', { agent: 'codex', plan: 'pro' }), state: 'unknown' as const }, { ...held('deepseek', 'DeepSeek', { kind: 'key', who: null, plan: null, source: null }), state: 'unknown' as const }]
const ASLEEP: Shows = { accounts: LAST, computers: [{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO, MINI], runs: WAITING, calls: { onTimes: async () => GONE, hours: async () => ({ ...HOURS, today: [hour(18, 0, 60_000, 18), hour(18, 2, 20_000, 3)], notCounted: 0 }) } }
export const Off: Story = {
  ...shows(ASLEEP),
  name: 'The hub’s computer is away: since when, what waits and what to do',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop is offline')
    const c = within(canvasElement)
    await expect(await c.findByText('Since 2:10 AM')).toBeVisible()
    await expect(c.getByText('11 hours')).toBeVisible()
    await expect(c.getByText(/^Legan hasn’t heard from Desktop since then\. It may be asleep, off or without internet, .* 2 jobs wait for it\.$/)).toBeVisible()
    await waitFor(() => expect(list(canvasElement, 'AI accounts on the hub').slice(0, 3)).toEqual(['ClaudeMax subscription62% left at 2:05 AM', 'ChatGPTPro subscriptionComputer is offline', 'DeepSeekAPI key1.2M tokens this week']))
    await expect(list(canvasElement, 'Your other computers')).toEqual(['Laptop1 job waits', 'Studio1 job waits', 'MiniOffline'])
    await expect(jobs(canvasElement, 'Waiting for the hub')).toEqual(['Q3 board deckLaptop, starts by itself when the hub is back', 'Pricing page, second draftStudio, starts by itself when the hub is back'])
    await expect(await c.findByText('Hub off')).toBeVisible()
    await expect(c.getByText('4.2M yesterday')).toBeVisible()
    await expect(canvasElement.querySelectorAll('.hubt-pulse')).toHaveLength(0)
  },
}
export const OffDark: Story = { ...shows(ASLEEP), globals: { theme: 'dark' } }
export const OffPhone: Story = inFrame('pages-router-hub-screen--off', 390, 'The hub’s computer is away, on a phone')
const HELD_BACK = [
  run('deck', THROUGH, 'document', { state: 'queued', queuedCause: 'chosen_offline', queuedReason: '“Mini” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.', machine: null, requestedMachine: 'mini', claimedAt: null }),
  run('call', THROUGH, 'chat', { state: 'queued', queuedCause: 'still_held', queuedReason: '“Laptop” took this work but hasn’t reported back. Stop it, then send it again.', machine: null, requestedMachine: 'laptop', claimedAt: null, createdAt: ago(3) }),
]
export const WaitsForOthers: Story = {
  ...shows({ ...ASLEEP, runs: HELD_BACK }),
  name: 'Jobs that wait for something else than the hub say what helps',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop is offline')
    await waitFor(() => expect(jobs(canvasElement, 'Waiting')).toEqual(['Q3 board deck“Mini” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.', 'Summary of the Friday call“Laptop” took this work but hasn’t reported back. Stop it, then send it again.']))
    await expect(within(canvasElement).queryByText(/waits? for it/)).toBeNull()
  },
}
export const OldCounts: Story = {
  ...shows({ calls: { hours: async () => ({ today: [], yesterday: [], notCounted: 0, known: false }) } }),
  name: 'A hub that doesn’t tell its hours isn’t said to have done nothing',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Legan on Desktop is too old to show today. It updates itself when it is idle, then today shows here.')).toBeVisible()
    await expect(within(canvasElement).queryByText(/0 requests/)).toBeNull()
  },
}
const SIGNED_IN = [{ id: 'claude', machine: 'desktop', agent: 'claude', plan: 'max', source: 'claude/mark/claude', state: 'ready', method: 'plan', label: '' }] as unknown as NonNullable<ReturnType<typeof getState>['agentAccounts']>
export const CantCheckAccounts: Story = {
  ...shows({ signedIn: SIGNED_IN, calls: { accounts: async () => { throw new Error('away') } } }),
  name: 'When the accounts can’t be checked, the table says so and calls none ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Couldn’t check it')).toBeVisible()
    Object.assign(hubCalls, { accounts: async () => ({ accounts: THREE, shares: false }) })
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(c.queryByText('Couldn’t check it')).toBeNull())
  },
}
export const SaysOnce: Story = {
  ...shows(),
  name: 'Only a change of the hub’s state is announced, not how long it has been on',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect((await c.findByText(/without a break$/)).closest('[role="status"]')).toBeNull()
    await expect(c.getByText('On').closest('[role="status"]')).not.toBeNull()
  },
}
export const TurnedOff: Story = {
  ...shows({ hubs: [hubOf('desktop', undefined, { on: false })], runs: [], calls: { onTimes: async () => ({ ...TIMES, hub: [{ from: at(4), to: at(18, 12, 40), ended: 'not_running' }] }) } }),
  name: 'A hub that was turned off can be turned on again',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'The hub on Desktop is off')
    const c = within(canvasElement)
    await expect(await c.findByText('Since 12:40 PM')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Turn the hub on' }))
    await expect(await screen.findByText('~/.legan/bin/legan hub on')).toBeVisible()
  },
}
export const TwoHubs: Story = {
  ...shows({ hubs: [hubOf('desktop', ['laptop']), hubOf('studio', ['mini'])] }),
  name: 'With two hubs the head switches between them',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Switch to another hub' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: 'Hub on Studio' }))
    await heading(canvasElement, 'Studio')
    await expect(getRoute().path).toBe('/router/hub/studio')
  },
}
export const Alone: Story = { ...shows({ computers: [DESKTOP], hubs: [hubOf('desktop', [])], runs: RUNS.filter(({ machine }) => machine === 'desktop'), accounts: [CLAUDE] }), name: 'One computer with one account' }
const SEVEN = [FULL, CHATGPT, DEEPSEEK, ...['GLM', 'Kimi', 'Qwen 3', 'Gemma 4'].map((name, i) => held(name, name, { kind: i > 1 ? 'local' : 'key', who: null, plan: null, source: null }))]
export const Many: Story = {
  ...shows({
    computers: TEN, accounts: SEVEN,
    hubs: [hubOf('desktop', ['laptop', 'studio', 'mini', 'kitchen', 'garage', 'spare', 'office'], { accounts: SEVEN.filter(({ kind }) => kind !== 'subscription').map(({ id, name, kind }) => ({ id, label: name, kind: kind === 'local' ? 'local' : 'key', form: 'anthropic', on: true })) })],
  }),
  name: 'Nine other computers and seven accounts',
}
export const ManyPhone: Story = inFrame('pages-router-hub-screen--many', 390, 'Nine computers and seven accounts on a phone')
export const LongNames: Story = {
  ...shows({
    computers: LONG, hubs: [hubOf('desktop', ['laptop', 'studio'], { accounts: [{ id: 'deepseek', label: 'The key for the winter catalogue, only until the end of the season', kind: 'key', form: 'anthropic', on: true }] })],
    runs: [run('A job with a title that is much longer than the room that this list has for it on any screen', THROUGH, 'document', { machine: 'laptop' })], accounts: [FULL, DEEPSEEK],
  }),
  name: 'The longest names',
}
export const LongNamesPhone: Story = inFrame('pages-router-hub-screen--long-names', 390, 'The longest names on a phone')
export const Gone: Story = {
  ...shows({ path: '/router/hub/removed' }),
  name: 'A hub that isn’t there',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Hub not found')).toBeVisible() },
}

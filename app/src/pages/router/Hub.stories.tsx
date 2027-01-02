import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AiSource, Computer, HeldAccount, Hub, HubAccount, HubAction, HubCaller, HubPlan, HubReason, HubRefusal, HubRequest, HubRequests, HubUsageWeek, SourceRoutes, SourceSetting } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { cut } from './cutText.ts'
import { hubCalls } from './hubCalls.ts'
import { entry, planMoves, planOf, planServer } from './hubTable/planStory.ts'
import { refusalText } from './hubFacts.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio')
const TRAVEL = computer('travel', 'Travel', { os: 'Windows 11' })
const FLEET = [DESKTOP, LAPTOP, STUDIO, TRAVEL]
const SPARE = computer('travel', 'Travel')
const AWAY = { status: 'offline', lastSeenAt: ago(62) } as const

const SIGNED_IN: AgentAccount = { id: 'laptop-claude', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: ago(9000), checkedAt: ago(0), expiresAt: null }

const KEY: HubAccount = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const ACCOUNTS: HubAccount[] = [KEY, { id: 'local', label: 'Qwen 3', kind: 'local', form: 'responses', on: true }, { id: 'old', label: 'Old key', kind: 'key', form: 'responses', on: false }]
const caller = (machine: string, more: Partial<HubCaller> = {}): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hubOn = (machine: string, callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => ({ id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, accounts: ACCOUNTS, callers, ...more })
const OPENAI: HubAccount = { ...KEY, id: 'openai', label: 'OpenAI key', form: 'responses' }
const keyHub = (machine: string, callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => hubOn(machine, callers, { accounts: [KEY], ...more })
const FULL = hubOn('desktop', [caller('laptop', { lastUsedAt: ago(125) }), caller('studio', { lastUsedAt: ago(1300) })])

type Count = HubUsageWeek['rows'][number]
const count = (day: number, caller: string, account: string, model: string, kind: string | null, [fresh, cached, written, output]: [number, number, number, number], requests: number, notCounted = 0): Count =>
  ({ day: `2026-12-${day}`, caller, account, model, kind, fresh, cached, written, output, requests, notCounted })
const COUNTS: Count[] = [
  count(14, 'laptop', 'key', 'claude-sonnet-5', 'document', [8256, 168400, 34200, 12804], 14), count(14, 'studio', 'local', 'qwen3-coder', null, [6230, 8460, 0, 1460], 3),
  count(15, 'laptop', 'key', 'claude-sonnet-5', 'chat', [4510, 127400, 24800, 3090], 6), count(16, 'studio', 'old', 'gpt-5-codex', 'build', [93200, 1201200, 0, 39100], 41, 2),
  count(17, 'gone', 'removed', 'claude-opus-5', 'build', [15860, 385700, 67000, 25080], 22), count(18, 'laptop', 'key', 'claude-sonnet-5', null, [0, 0, 0, 0], 1, 1),
]
const weekOf = (from: string, rows: Count[], more: Partial<HubUsageWeek> = {}): HubUsageWeek => ({
  from, first: '2026-12-02', rows,
  callers: [{ id: 'laptop', machine: 'laptop', name: 'Laptop' }, { id: 'studio', machine: 'studio', name: 'Studio' }, { id: 'gone', machine: 'gone', name: 'Old laptop' }],
  accounts: [{ id: 'key', name: 'Studio key' }, { id: 'local', name: 'Qwen 3' }, { id: 'old', name: 'Old key' }, { id: 'removed', name: 'Last year’s key' }], ...more,
})
const usage: Calls['usage'] = async (_hub, from) => weekOf(from, from === '2026-12-14' ? COUNTS : [])

const neverUsed: Calls['usage'] = async (_hub, from) => weekOf(from, [], { first: null, callers: [], accounts: [] })

const asks = (action: HubAction, state: HubRequest['state'], reason: HubReason | null = null): HubRequest => ({ id: `request-${action}`, machineId: 'desktop', action, state, reason, askedAt: ago(0) })
const asking = (requests: HubRequest[] = [], not: HubRequests['not'] = null): Pick<Calls, 'asking'> => ({ asking: async () => ({ not, requests }) })

const calling = (stubs: Partial<Calls>) => () => {
  const before = { ...hubCalls }
  Object.assign(hubCalls, stubs)
  return () => { Object.assign(hubCalls, before) }
}
const shows = (hubs: Hub[], { path = '/router/hub/desktop', computers = FLEET, plan = null, calls = {} }: { path?: string; computers?: Computer[]; plan?: HubPlan | null; calls?: Partial<Calls> } = {}) =>
  page(path, { setup: () => update({ computers, hubs, hubPlans: plan ? [plan] : [], agentAccounts: [SIGNED_IN], agentRuns: [] }), now: atClock(STORY_NOW), beforeEach: calling({ ...asking(), usage: hubs.some(hub => hub.callers.some(one => one.state === 'joined')) ? usage : neverUsed, ...calls }) })

const rows = async (canvasElement: HTMLElement, name: string) => {
  const section = await within(canvasElement).findByRole('region', { name })
  return [...section.querySelectorAll('.setlist-row')].map(row => row.textContent.replace(/\s+/g, ' ').trim())
}
const pane = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('complementary', { name }))
const list = (canvasElement: HTMLElement, name: string) => [...within(canvasElement).getByRole('list', { name }).children].map(item => item.textContent.replace(/\s+/g, ' ').trim())
const COMPUTERS = 'Your other computers'
const ACCOUNTS_THERE = 'AI accounts on the hub'
const openPane = (open: string) => navigate(`/router/hub/desktop?open=${encodeURIComponent(open)}`)
const TOKENS = '/router/hub/desktop?show=counts'
const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const put = (callers: HubCaller[]) => update(s => ({ hubs: s.hubs!.map(hub => hub.machine === 'desktop' ? { ...hub, callers } : hub) }))

export const NoHub: Story = {
  ...shows([], { path: '/router', computers: [DESKTOP, LAPTOP], calls: { ...planServer().calls, open: async () => true } }),
  play: async ({ canvasElement }) => {
    const main = within(await pageMain(canvasElement))
    await expect(main.queryByText(/legan hub on/)).toBeNull()
    await userEvent.click(await main.findByRole('link', { name: 'Set up a hub' }))
    await heading(canvasElement, 'Which computer is always on?')
    await expect(getRoute().path).toBe('/router/hub')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

const connection = { back: false, failed: 0 }
export const SetupAfterALostRequest: Story = {
  ...shows([], { path: '/router', computers: [DESKTOP, LAPTOP], calls: { open: async () => {
    if (connection.back) return true
    connection.failed++
    throw new ApiError({ code: 'network', message: '', status: 0 })
  } } }),
  name: 'The hub setup shows once the connection is back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('region', { name: 'My AI' })
    await waitFor(() => expect(connection.failed).toBeGreaterThan(0))
    await expect(c.queryByRole('link', { name: 'Set up a hub' })).toBeNull()
    connection.back = true
    window.dispatchEvent(new Event('online'))
    await expect(await c.findByRole('link', { name: 'Set up a hub' })).toBeVisible()
    Object.assign(connection, { back: false, failed: 0 })
  },
}

export const NotOpen: Story = {
  ...shows([], { path: '/router', calls: { open: async () => false } }),
  name: 'A workspace without hubs sees nothing about them',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: 'My AI' })
    await expect(within(canvasElement).queryByRole('link', { name: /hub/i })).toBeNull()
  },
}

export const JoinedWorkspace: Story = {
  ...page('/router', { setup: () => update(s => ({ computers: [DESKTOP, LAPTOP], hubs: [FULL], hubUses: [], agentAccounts: [], agentRuns: [], workspace: { ...s.workspace, role: 'Member', isShared: true } })), beforeEach: calling({ open: async () => true }) }),
  name: 'A workspace of someone else shows no hub',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('region', { name: 'My AI' })
    await expect(c.queryByRole('link', { name: /hub/i })).toBeNull()
  },
}

export const OnRouter: Story = {
  ...shows([FULL], { path: '/router' }),
  name: 'Home opens with the hub, and its parts open on the hub’s own page',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(getRoute().path).toBe('/router')
    await userEvent.click(within(await pageMain(canvasElement)).getByRole('button', { name: 'Open Desktop, the hub' }))
    await expect(await within(canvasElement).findByRole('complementary', { name: 'Desktop' })).toBeVisible()
    await expect(getRoute().raw).toBe('/router/hub/desktop?open=hub')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().raw).toBe('/router/hub/desktop'))
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

export const TwoOnRouter: Story = {
  ...shows([FULL, hubOn('studio', [caller('laptop')])], { path: '/router' }),
  name: 'Two hubs: Home opens with one and lists both',
  play: async ({ canvasElement }) => {
    await waitFor(async () => expect((await rows(canvasElement, 'Hubs')).map(row => row.split(/\d/)[0])).toEqual(['Hub on Desktop', 'Hub on Studio']))
    await userEvent.click(within(await pageMain(canvasElement)).getByRole('link', { name: /Hub on Studio/ }))
    await waitFor(() => expect(getRoute().path).toBe('/router/hub/studio'))
  },
}

export const Full: Story = {
  ...shows([FULL], { path: '/router/hub/desktop?open=hub' }),
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const hub = await pane(canvasElement, 'Desktop')
    await expect(hub.getByText('The log on Desktop names the computer or the teammate, the account and the result of each request to a model, never the prompt or a key. While the hub is on, it removes lines older than 30 days once a day.')).toBeVisible()
    await expect(hub.getByText('3 accounts. 2 computers use it.')).toBeVisible()
    await expect(hub.getByText('Qwen 3')).toBeVisible()
    await waitFor(() => expect(list(canvasElement, COMPUTERS)).toEqual(['LaptopConnected', 'StudioConnected', 'TravelRuns Windows']))
    await waitFor(() => expect(list(canvasElement, ACCOUNTS_THERE).slice(0, 3).map(text => /^(Studio key|Qwen 3|Old key).*?(tokens|Turned off)(?: this week)?$/.exec(text)?.slice(1))).toEqual([['Studio key', 'tokens'], ['Qwen 3', 'tokens'], ['Old key', 'Turned off']]))
    await expect(within(canvasElement).queryByText(/Not reported|Disconnect|\$/)).toBeNull()
    for (const [id, name, used] of [['laptop', 'Laptop', 'Last used 2 hours ago.'], ['studio', 'Studio', 'Last used 21 hours ago.']] as const) {
      openPane(`computer:${id}`)
      await expect(await (await pane(canvasElement, name)).findByText(used)).toBeVisible()
    }
    openPane('computer:travel')
    await expect(await (await pane(canvasElement, 'Travel')).findByText('Runs Windows. Legan can’t send its work through a hub yet.')).toBeVisible()
    for (const [id, name, turns] of [['key', 'Studio key', 'off'], ['old', 'Old key', 'on']] as const) {
      openPane(`account:${id}`)
      await expect((await pane(canvasElement, name)).getByText(turns, { selector: 'code' })).toBeVisible()
    }
    openPane('hub')
    await pane(canvasElement, 'Desktop')
  },
}
export const Dark: Story = { ...shows([FULL]), globals: { theme: 'dark' } }

const table = async () => {
  const found = await screen.findByRole('table', { name: /^Tokens/ })
  return [...found.querySelectorAll('tbody tr')].map(row => [...row.querySelectorAll('td')].map(cell => cell.textContent).join(' | '))
}
const group = async (by: string) => {
  await userEvent.click(screen.getByRole('button', { name: /^Group tokens/ }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: by }))
  await screen.findByRole('table', { name: `Tokens ${by.toLowerCase()}, Dec 14–20` })
}
const NOTHING = Array(5).fill('–Not counted').join(' | ')
const WEEK = 'Week | 2,226,750 | 128,056 | 1,891,160 | 126,000 | 81,534'

export const TokensByDay: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Tokens by day, with one day that was not counted',
  play: async () => {
    await expect(await table()).toEqual([
      'Mon, Dec 14 | 239,810 | 14,486 | 176,860 | 34,200 | 14,264', 'Tue, Dec 15 | 159,800 | 4,510 | 127,400 | 24,800 | 3,090', 'Wed, Dec 162 requests not counted | 1,333,500 | 93,200 | 1,201,200 | 0 | 39,100',
      'Thu, Dec 17 | 493,640 | 15,860 | 385,700 | 67,000 | 25,080', `Fri, Dec 181 request not counted | ${NOTHING}`, WEEK,
    ])
    const c = within(await screen.findByRole('dialog', { name: 'Usage on Desktop' }))
    await waitFor(() => expect(c.getByText('3 requests not counted')).toBeVisible())
    await waitFor(() => expect(c.getByText('No token count arrived with these answers, so the totals leave them out.')).toBeVisible())
    await waitFor(() => expect(c.getByText('Includes 4 requests from your own tools.')).toBeVisible())
    await waitFor(() => expect(c.getByText('Every request through this hub counts here, also from your own tools. Router’s tokens per job count only Legan’s jobs, so the two differ.')).toBeVisible())
    await expect((await c.findAllByRole('columnheader')).map(head => head.textContent)).toEqual(['Day', 'Total', 'New input', 'Cached input', 'Saved to cache', 'Output'])
  },
}

export const TokensByComputer: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Tokens by computer, a removed one included',
  play: async () => {
    await table()
    await group('By computer')
    await expect((await table()).map(row => row.split(' | ')[0])).toEqual(['Studio2 requests not counted', 'Old laptop', 'Laptop1 request not counted', 'Week'])
  },
}

export const TokensByAccount: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Tokens by account, a removed one included',
  play: async () => {
    await table()
    await group('By account')
    await expect((await table()).map(row => row.split(' | ')[0])).toEqual(['Old key2 requests not counted', 'Last year’s key', 'Studio key1 request not counted', 'Qwen 3', 'Week'])
  },
}

export const TokensByModel: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Tokens by model',
  play: async () => {
    await table()
    await group('By model')
    await expect((await table()).at(-1)).toBe(WEEK)
  },
}

export const TokensByTool: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Tokens of your own tools beside Legan’s jobs',
  play: async () => {
    await table()
    await group('By tool')
    await expect(await table()).toEqual([
      'Legan’s jobs2 requests not counted | 2,210,600 | 121,826 | 1,882,700 | 126,000 | 80,074', 'Your own tools1 request not counted | 16,150 | 6,230 | 8,460 | 0 | 1,460', WEEK,
    ])
  },
}

export const EmptyWeek: Story = {
  ...shows([FULL], { path: TOKENS }),
  name: 'Another week, without requests',
  play: async () => {
    const c = within(await screen.findByRole('dialog', { name: 'Usage on Desktop' }))
    await table()
    await userEvent.click(c.getByRole('button', { name: 'Week: Dec 14–20' }))
    await expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['Dec 14–20This week', 'Dec 7–13', 'Nov 30 – Dec 6'])
    await userEvent.click(screen.getByRole('menuitemradio', { name: 'Dec 7–13' }))
    await expect(await c.findByText('No requests in the week of Dec 7')).toBeVisible()
  },
}

export const NeverUsed: Story = {
  ...shows([hubOn('desktop')], { path: TOKENS }),
  name: 'A hub that nothing has used yet',
  play: async () => {
    const c = within(await screen.findByRole('dialog', { name: 'Usage on Desktop' }))
    await expect(await c.findByText('Counts show here a few minutes after a computer first uses the hub.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Week/ })).toBeNull()
  },
}

let arrived = false
export const FirstCountsArrive: Story = {
  ...shows([hubOn('desktop', [caller('laptop')])], { path: TOKENS, calls: { countsAfterMs: 0, usage: async (hub, from) => arrived ? usage(hub, from) : neverUsed(hub, from) } }),
  name: 'The first counts show while the page is open',
  play: async () => {
    arrived = false
    await waitFor(() => expect(screen.getByText('Counts show here a few minutes after a computer first uses the hub.')).toBeVisible())
    arrived = true
    put([caller('laptop', { lastUsedAt: ago(0) })])
    await waitFor(async () => expect((await table()).at(-1)).toBe(WEEK))
    arrived = false
  },
}

let answers = false
export const TokensFail: Story = {
  ...shows([FULL], { path: TOKENS, calls: { usage: async (hub, from) => { if (!answers) throw new ApiError({ code: 'network', message: '', status: 0 }); return usage(hub, from) } } }),
  name: 'Token counts that don’t load say so, and Try again loads them',
  play: async () => {
    answers = false
    const c = within(await screen.findByRole('dialog', { name: 'Usage on Desktop' }))
    await expect(await c.findByText('Couldn’t load the token counts')).toBeVisible()
    await expect(c.queryByRole('table')).toBeNull()
    answers = true
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect((await table()).at(-1)).toBe(WEEK)
    answers = false
  },
}

const HELD: HeldAccount = {
  id: 'desktop-claude', kind: 'subscription', agent: 'claude', name: 'Claude', who: SIGNED_IN.label, plan: 'max', source: 'claude/mark/one', alsoOn: ['Laptop'], renews: 'sign_in', state: 'ready',
  windows: [{ name: 'five_hour', leftPercent: 62, resetsAt: ago(-150), reportedAt: ago(4) }],
}

export const OneKey: Story = {
  ...shows([hubOn('desktop', [], { accounts: [KEY] })], { computers: [DESKTOP, LAPTOP], calls: { accounts: async () => ({ accounts: [HELD], shares: false }) } }),
  name: 'An API key and a subscription',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Open Claude' }))
    const claude = within(await within(canvasElement).findByRole('complementary', { name: 'Claude' }))
    await expect(claude.getByText('Nothing changes until you choose.')).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Add an AI account' }))
    const dialog = within(await screen.findByRole('dialog', { name: 'Add an AI account' }))
    await userEvent.click(dialog.getByRole('button', { name: /^API key/ }))
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan hub add key')).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: /^Model on Desktop/ }))
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan hub add local')).toBeVisible())
  },
}

export const Empty: Story = {
  ...shows([hubOn('desktop', [], { accounts: [] })], { computers: [DESKTOP] }),
  name: 'A new hub without an account or another computer',
  play: async ({ canvasElement }) => {
    const steps = within(await within(canvasElement).findByRole('region', { name: 'Finish setting up' }))
    await expect(steps.getByText('Add another computer, and it shows here')).toBeVisible()
    await expect(steps.getByText('1 of 3 done')).toBeVisible()
  },
}

const asked: string[] = []
export const Joining: Story = {
  ...shows([hubOn('desktop', [caller('studio', { state: 'offered' })])], { path: '/router/hub/desktop?open=computer:laptop', calls: { use: async (machine, hub) => { asked.push(`${machine} ${hub}`); return 'join-laptop' }, stop: async machine => { asked.push(`stop ${machine}`); put(getState().hubs![0]!.callers.filter(one => one.machine !== machine)) } } }),
  name: 'One press joins, and the details follow the server',
  play: async ({ canvasElement }) => {
    asked.length = 0
    const laptop = await pane(canvasElement, 'Laptop')
    laptop.getByRole('button', { name: 'Approve: Laptop' }).focus()
    await userEvent.keyboard('{Enter}')
    await expect(await laptop.findByText('Checking both computers with Tailscale.')).toBeVisible()
    await expect(laptop.getByRole('button', { name: 'Cancel: Laptop' })).toHaveAttribute('aria-disabled', 'true')
    put([caller('laptop', { state: 'asked' }), caller('studio', { state: 'offered' })])
    await waitFor(() => expect(laptop.getByRole('button', { name: 'Cancel: Laptop' })).not.toHaveAttribute('aria-disabled'))
    await expect(laptop.getByRole('button', { name: 'Cancel: Laptop' })).toHaveFocus()
    put([caller('laptop'), caller('studio', { state: 'offered' })])
    await expect(await laptop.findByText('Not used yet.')).toBeVisible()
    await expect(laptop.getByRole('button', { name: 'Stop using the hub: Laptop' })).toBeEnabled()
    await expect(laptop.getByRole('button', { name: 'Stop using the hub: Laptop' })).toHaveFocus()
    openPane('computer:studio')
    const studio = await pane(canvasElement, 'Studio')
    await userEvent.click(studio.getByRole('button', { name: 'Cancel: Studio' }))
    await expect(await studio.findByRole('button', { name: 'Approve: Studio' })).toBeVisible()
    await expect(asked).toEqual(['laptop desktop', 'stop studio'])
  },
}

const refused = (machine: string, by: HubRefusal['by'], reason: HubRefusal['reason']) => caller(machine, { state: 'refused', refusal: { by, reason } })
const REFUSED: [string, HubRefusal['by'], HubRefusal['reason']][] = [
  ['Laptop', 'caller', 'other_user'], ['Studio', 'hub', 'tagged'], ['Travel', 'caller', 'subnet_router'], ['Office', 'hub', 'not_found'], ['Workshop', 'hub', 'tailscale_off'],
  ['Kitchen', 'hub', 'other_device'], ['Garage', 'hub', 'removed_on_hub'], ['Mini', 'caller', 'too_old'], ['Tower', 'hub', 'windows_hub'],
]
export const Refused: Story = {
  ...shows([hubOn('desktop', REFUSED.map(([name, by, reason]) => refused(name.toLowerCase(), by, reason)))], {
    computers: [DESKTOP, ...REFUSED.map(([name]) => computer(name.toLowerCase(), name))],
    calls: { use: async machine => { put([caller(machine, { join: 'join-new', state: 'asked' })]); return 'join-new' } },
  }),
  name: 'Refused, with each reason',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: /^Show \d more computers$/ }))
    const all = within(await screen.findByRole('dialog', { name: COMPUTERS }))
    await expect(all.getAllByRole('button', { name: /^Try again: / })).toHaveLength(REFUSED.length)
    await waitFor(() => expect(all.getByText('Tailscale is off on Desktop. Turn it on and try again.')).toBeVisible())
  },
}

export const RefusedSameName: Story = {
  ...shows([hubOn('desktop', [refused('laptop', 'hub', 'other_user'), refused('studio', 'hub', 'not_found')])], { computers: [computer('desktop', 'MacBook Pro'), computer('laptop', 'MacBook Pro'), computer('studio', 'MacBook Pro')], path: '/router/hub/desktop?open=computer:laptop' }),
  name: 'Refused, when the computers have the same name as the hub’s computer',
  play: async ({ canvasElement }) => {
    const details = () => pane(canvasElement, 'MacBook Pro')
    await expect(await (await details()).findByText('MacBook Pro and MacBook Pro (the hub) use different Tailscale accounts. Sign in to both with the same one, then try again.')).toBeVisible()
    openPane('computer:studio')
    await waitFor(async () => expect((await details()).getByText('Tailscale on MacBook Pro (the hub) doesn’t know MacBook Pro. Sign in to both with the same Tailscale account, then try again.')).toBeVisible())
  },
}

export const TryAgain: Story = {
  ...shows([hubOn('desktop', [caller('laptop', { refusal: { by: 'hub', reason: 'other_device' } })])], { path: '/router/hub/desktop?open=computer:laptop', calls: {
    use: async machine => { asked.push(`use ${machine}`); put([caller(machine, { join: 'join-new', state: 'asked' })]); return 'join-new' },
  } }),
  name: 'Trying again after the hub turned a joined computer away makes a new key',
  play: async ({ canvasElement }) => {
    asked.length = 0
    const laptop = await pane(canvasElement, 'Laptop')
    await userEvent.click(laptop.getByRole('button', { name: 'Try again: Laptop' }))
    await expect(await laptop.findByText('Checking both computers with Tailscale.')).toBeVisible()
    await expect(asked).toEqual(['use laptop'])
  },
}

export const PressFails: Story = {
  ...shows([hubOn('desktop')], { calls: { use: async machine => {
    throw machine === 'laptop' ? new ApiError({ code: 'computer_too_old', message: 'Legan on Laptop doesn’t know hubs yet. Update it there, then try again.', status: 409 }) : new ApiError({ code: 'network', message: '', status: 0 })
  } } }),
  name: 'A press the server refuses says why in the details',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Approve: Laptop' }))
    await expect(await within(canvasElement).findByText('Legan needs an update')).toBeVisible()
    openPane('computer:laptop')
    await expect(await (await pane(canvasElement, 'Laptop')).findByText('Legan on Laptop needs an update. Update it there, then try again.')).toBeVisible()
    openPane('computer:studio')
    const studio = await pane(canvasElement, 'Studio')
    await userEvent.click(studio.getByRole('button', { name: 'Approve: Studio' }))
    await expect(await studio.findByText(/^Legan can’t be reached right now/)).toBeVisible()
    await expect(studio.getByRole('button', { name: 'Try again: Studio' })).toBeEnabled()
  },
}

export const StopUsing: Story = {
  ...shows([FULL], { path: '/router/hub/desktop?open=computer:laptop', calls: { stop: async machine => put(getState().hubs![0]!.callers.filter(one => one.machine !== machine)) } }),
  name: 'Stop using says when the key ends',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Stop using the hub: Laptop' }))
    const box = within(await screen.findByRole('dialog', { name: 'Stop Laptop from using this hub?' }))
    await waitFor(() => expect(box.getByText('Its access ends as soon as the hub hears from Legan. The hub finishes any answer already in progress.')).toBeVisible())
    await waitFor(() => expect(box.getByText('~/.legan/bin/legan hub forget "laptop"')).toBeVisible())
    await userEvent.click(box.getByRole('button', { name: 'Stop using' }))
    await expect(await (await pane(canvasElement, 'Laptop')).findByRole('button', { name: 'Approve: Laptop' })).toBeVisible()
  },
}

export const StopUsingAway: Story = {
  ...shows([FULL], { path: '/router/hub/desktop?open=computer:laptop', computers: [{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO] }),
  name: 'Stop using while the hub’s computer is offline says that the access has no last moment',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Stop using the hub: Laptop' }))
    const box = within(await screen.findByRole('dialog', { name: 'Stop Laptop from using this hub?' }))
    await expect(await box.findByText(/^Desktop is offline in Legan\. If its hub still runs, Laptop can go on using it until the hub hears from Legan again, with no time limit\./)).toBeVisible()
  },
}

export const RemoveComputer: Story = {
  ...shows([FULL], { path: '/router/computer/laptop' }),
  name: 'Removing a computer says that its hub key ends',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByText(/Its access ends as soon as the hub hears from Legan\./)).toBeVisible())
  },
}

export const Off: Story = {
  ...shows([{ ...FULL, on: false }], { path: '/router/hub/desktop?open=computer:laptop', computers: [DESKTOP, LAPTOP, STUDIO, SPARE] }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await heading(canvasElement, 'The hub is off')
    await expect(c.getByText('Until it’s on again, your other computers can’t use its AI accounts.')).toBeVisible()
    await expect(await c.findByRole('button', { name: 'Turn the hub on' })).toBeEnabled()
    await expect(c.queryByText('~/.legan/bin/legan hub on')).toBeNull()
    await expect(c.getByRole('button', { name: 'Approve: Travel' })).toHaveAttribute('aria-disabled', 'true')
    await expect(c.getByRole('button', { name: 'Stop using the hub: Laptop' })).toBeEnabled()
  },
}

export const OnlyForYourTerminal: Story = {
  ...shows([hubOn('desktop', [caller('travel')], { accounts: [{ ...KEY, label: 'Notes key', form: 'chat' }] })], { path: '/router/hub/desktop?open=hub', computers: [DESKTOP, TRAVEL], calls: { usage: neverUsed } }),
  name: 'A hub with only an account for other tools, and a joined Windows computer',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect(await hub.findByText('No account for Claude Code or Codex')).toBeVisible()
    await expect(hub.getByText('Legan can’t send work through this hub until you turn one on or add one.')).toBeVisible()
    await expect(hub.getByText('1 account. No computer uses it yet.')).toBeVisible()
    await expect(list(canvasElement, COMPUTERS)).toEqual(['TravelRuns Windows'])
    await expect(list(canvasElement, ACCOUNTS_THERE)[0]).toMatch(/^Notes key(?:API key)?(?:Only for your own|Own) tools$/)
    openPane('computer:travel')
    const travel = await pane(canvasElement, 'Travel')
    await expect(travel.getByText('Runs Windows. Legan can’t send its work through a hub yet.')).toBeVisible()
    await expect(travel.getByRole('button', { name: 'Stop using the hub: Travel' })).toBeEnabled()
    openPane('hub')
    await expect(await (await pane(canvasElement, 'Desktop')).findByText('No account for Claude Code or Codex')).toBeVisible()
  },
}

export const OnlyOpenAI: Story = {
  ...shows([hubOn('desktop', [caller('laptop')], { accounts: [OPENAI] })], { path: '/router/hub/desktop?open=hub', calls: { usage: neverUsed } }),
  name: 'A hub with only an OpenAI key',
  play: async ({ canvasElement }) => {
    const hub = await pane(canvasElement, 'Desktop')
    await expect(await hub.findByText('1 account. 1 computer uses it.')).toBeVisible()
    await expect(hub.queryByText(/^No account for/)).toBeNull()
    await waitFor(() => expect(list(canvasElement, ACCOUNTS_THERE)[0]).toMatch(/^OpenAI key(?:API key)?Ready$/))
  },
}

export const Unreachable: Story = {
  ...shows([hubOn('desktop', [caller('laptop'), caller('studio', { state: 'offered' })])], { path: '/router/hub/desktop?open=computer:studio', computers: FLEET.map(one => one === DESKTOP ? { ...one, ...AWAY } : one) }),
  play: async ({ canvasElement }) => {
    await expect(await (await pane(canvasElement, 'Studio')).findByText('Waiting for Desktop to come back.')).toBeVisible()
    openPane('hub')
    await expect(await (await pane(canvasElement, 'Desktop')).findByText('Last seen 1 hour ago.')).toBeVisible()
    for (const name of ['Restart', 'Turn off']) {
      await menu(canvasElement, `${name} the hub`)
      const dialog = within(await screen.findByRole('dialog', { name: `${name} the hub on Desktop?` }))
      await expect(await dialog.findByText(/^Desktop is offline, so Legan can’t change its hub now\./)).toBeVisible()
      await expect(dialog.getByRole('button', { name })).toHaveAttribute('aria-disabled', 'true')
      await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    }
  },
}

export const TwoHubs: Story = {
  ...shows([hubOn('desktop'), hubOn('studio', [caller('laptop')])], { path: '/router/hub/desktop?open=computer:laptop' }),
  name: 'A computer on another hub is told what this one replaces',
  play: async ({ canvasElement }) => {
    const laptop = await pane(canvasElement, 'Laptop')
    await expect(laptop.getByText('Uses the hub on Studio. This hub would replace it.')).toBeVisible()
    await expect(laptop.getByRole('button', { name: 'Use this hub: Laptop' })).toBeEnabled()
  },
}

const THROUGH: SourceSetting = { agent: 'claude', source: 'claude/hub/desktop', model: null }
const LOCAL: HubAccount = { id: 'gemma', label: 'Gemma 4', kind: 'local', form: 'anthropic', on: true }
const goes = (hubs: Hub[], routes: SourceRoutes = {}, more: Partial<AppState> = {}) => page('/router', {
  setup: () => update(s => ({ computers: [LAPTOP, DESKTOP, STUDIO], hubs, agentAccounts: [SIGNED_IN], agentRuns: [], computer: { ...s.computer, agent: 'claude', routes }, ...more })),
})
const work = async (canvasElement: HTMLElement) => {
  const section = await within(canvasElement).findByRole('region', { name: 'What goes where' })
  section.scrollIntoView({ block: 'start' })
  return within(section)
}
const choices = async (canvasElement: HTMLElement, control: RegExp) => {
  await userEvent.click((await work(canvasElement)).getByRole('button', { name: control }))
  return screen.findAllByRole('menuitemradio')
}

const signedOut = (one: Computer): Computer => ({ ...one, agents: one.agents.map(agent => ({ ...agent, problem: 'signed_out' })) })
const NOBODY: Partial<AppState> = { computers: [LAPTOP, STUDIO].map(signedOut), agentAccounts: undefined }
const STUDIO_HUB = keyHub('studio', [caller('laptop')])
const THROUGH_STUDIO: SourceSetting = { ...THROUGH, source: 'claude/hub/studio' }
const GATEWAY: AiSource = { id: 'asrc_gateway', machine: 'laptop', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_gateway/1', state: 'ready' }
const DOCUMENTS = /^Documents and decks: /

export const OnlyAHub: Story = {
  ...goes([STUDIO_HUB], {}, NOBODY),
  name: 'Ready through a hub, with nobody signed in and nothing saved',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Studio')).toBeVisible()
    await expect(within(canvasElement).queryByText(/Sign in on/)).toBeNull()
    const [laptop, studio] = await rows(canvasElement, 'My computers')
    await expect([laptop, studio].every(row => row!.endsWith('Online'))).toBe(true)
    await expect(canvasElement.querySelector('[data-part="computer:laptop"] .badge-dot')).toHaveClass('tone-review')
    await expect(canvasElement.querySelector('[data-part="computer:studio"] .badge-dot')).toHaveClass('tone-neutral')
    await expect(within(canvasElement).queryByRole('button', { name: DOCUMENTS })).toBeNull()
  },
}

export const SignInCommandsFolded: Story = {
  ...goes([STUDIO_HUB], {}, NOBODY),
  name: 'My AI, the sign-in commands are folded while a hub is ready',
  play: async ({ canvasElement }) => {
    const ai = within(await within(canvasElement).findByRole('region', { name: 'My AI' }))
    await expect(ai.getByText('No account found')).toBeVisible()
    await expect(ai.getByText('Legan can still work through a hub or an AI address that is ready.')).toBeVisible()
    await expect(ai.queryByText(/account login/)).toBeNull()
    await userEvent.click(ai.getByRole('button', { name: 'Sign-in commands' }))
    await expect(ai.getAllByText(/account login claude/)).toHaveLength(2)
    await expect(ai.queryByText('No account found')).toBeNull()
    await userEvent.click(ai.getByRole('button', { name: 'Hide commands' }))
    await expect(ai.getByText('No account found')).toBeVisible()
    update({ hubs: [] })
    await waitFor(() => expect(ai.getAllByText(/account login claude/)).toHaveLength(2))
    await expect(ai.queryByRole('button', { name: 'Sign-in commands' })).toBeNull()
    update({ hubs: [STUDIO_HUB] })
    await waitFor(() => expect(ai.getByText('No account found')).toBeVisible())
  },
}

export const OnlyAHubSaved: Story = {
  ...goes([STUDIO_HUB], { document: THROUGH_STUDIO }, NOBODY),
  name: 'What goes where, a saved hub with nobody signed in can be set back',
  play: async ({ canvasElement }) => {
    const items = await choices(canvasElement, DOCUMENTS)
    await expect(items.map(item => item.textContent)).toEqual(['Default (Claude Code)', 'Claude Code, through the hub on StudioCharged per use'])
    await expect((await work(canvasElement)).getByText('The hub on Studio uses an API key, so your provider charges per use.')).toBeVisible()
    await userEvent.click(items[0]!)
    await expect(getState().computer.routes).toEqual({})
  },
}

export const SavedHubGone: Story = {
  ...goes([], { document: THROUGH_STUDIO }, NOBODY),
  name: 'What goes where, a saved hub that is gone with nobody signed in',
  play: async ({ canvasElement }) => {
    const section = await work(canvasElement)
    await expect(section.getByRole('button', { name: 'Documents and decks: Account not found' })).toBeVisible()
    await expect(section.getByText('This account is no longer on your computers. New work waits until you choose another.')).toBeVisible()
  },
}

export const HubAndAddress: Story = {
  ...goes([STUDIO_HUB], {}, { ...NOBODY, aiSources: [GATEWAY] }),
  name: 'What goes where, a hub and an address with nobody signed in',
  play: async ({ canvasElement }) => {
    await expect((await choices(canvasElement, DOCUMENTS)).map(item => item.textContent)).toEqual(['Default (Claude Code)', 'Claude Code, Team gatewayMay be charged per use', 'Claude Code, through the hub on StudioCharged per use'])
    await userEvent.keyboard('{Escape}')
  },
}

export const TwoHubsOnly: Story = {
  ...goes([STUDIO_HUB, keyHub('desktop', [caller('studio')])], {}, { ...NOBODY, computers: [LAPTOP, DESKTOP, STUDIO].map(signedOut) }),
  name: 'What goes where, two hubs with nobody signed in',
  play: async ({ canvasElement }) => {
    await expect(await choices(canvasElement, DOCUMENTS)).toHaveLength(3)
    await userEvent.keyboard('{Escape}')
  },
}

export const BeforeTheLists: Story = {
  ...goes([], { document: THROUGH_STUDIO }, { ...NOBODY, computers: undefined, hubs: undefined }),
  name: 'What goes where shows nothing until the lists are there',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(canvasElement.querySelector('h1')).not.toBeNull())
    const seen: string[] = []
    const watch = new MutationObserver(() => seen.push(canvasElement.textContent))
    watch.observe(canvasElement, { childList: true, subtree: true, characterData: true })
    await expect(within(canvasElement).queryByRole('region', { name: 'What goes where' })).toBeNull()
    update({ ...NOBODY, hubs: [STUDIO_HUB] })
    await expect((await work(canvasElement)).getByRole('button', { name: 'Documents and decks: Claude Code, through the hub on Studio' })).toBeVisible()
    watch.disconnect()
    await expect(seen.filter(text => /not found|no longer on your computers/.test(text))).toEqual([])
  },
}

export const WorkOneSignIn: Story = {
  ...goes([keyHub('desktop', [caller('laptop'), caller('studio')])]),
  name: 'What goes where, one sign-in and one hub',
  play: async ({ canvasElement }) => {
    const [, , hub, ...others] = await choices(canvasElement, /^Documents and decks: /)
    await expect(others).toEqual([])
    await expect(hub).toHaveTextContent('Claude Code, through the hub on DesktopCharged per use')
    await userEvent.click(hub!)
    await expect(getState().computer.routes).toEqual({ document: THROUGH })
    const section = await work(canvasElement)
    await expect(await section.findByRole('button', { name: 'Documents and decks: Claude Code, through the hub on Desktop' })).toBeVisible()
    await expect(section.getByText('The hub on Desktop uses an API key, so your provider charges per use.')).toBeVisible()
    await expect(section.queryByRole('button', { name: /^Model for/ })).toBeNull()
  },
}

export const WorkBothAgents: Story = {
  ...goes([keyHub('desktop', [caller('laptop')], { accounts: [KEY, OPENAI] })], {}, { computers: [{ ...LAPTOP, agents: [...LAPTOP.agents, { id: 'codex', name: 'Codex', version: '0.156.0', model: null }] }, DESKTOP] }),
  name: 'What goes where, a hub with a key for Claude Code and one for Codex',
  play: async ({ canvasElement }) => {
    const items = await choices(canvasElement, DOCUMENTS)
    await expect(items.map(item => item.textContent)).toEqual(['Default (Claude Code)', 'Claude Code, t•••@k•••.com', 'Claude Code, through the hub on DesktopCharged per use', 'Codex, through the hub on DesktopCharged per use'])
    await userEvent.click(items[3]!)
    await expect(getState().computer.routes).toEqual({ document: { agent: 'codex', source: 'codex/hub/desktop', model: null } })
    await expect((await work(canvasElement)).getByText('The hub on Desktop uses an API key, so your provider charges per use.')).toBeVisible()
  },
}

export const WorkTwoHubs: Story = {
  ...goes([keyHub('desktop', [caller('laptop')]), hubOn('studio', [caller('desktop')], { accounts: [LOCAL] })], { chat: THROUGH, message: { ...THROUGH, source: 'claude/hub/studio' } }),
  name: 'What goes where, two hubs',
  play: async ({ canvasElement }) => {
    const names = (await choices(canvasElement, /^Mail and Telegram: /)).map(item => item.textContent)
    await expect(names).toEqual(['Default (Claude Code)', 'Claude Code, t•••@k•••.com', 'Claude Code, through the hub on DesktopCharged per use', 'Claude Code, through the hub on Studio'])
    await userEvent.keyboard('{Escape}')
  },
}

export const WorkHubOff: Story = {
  ...goes([keyHub('desktop', [caller('laptop')], { on: false })], { chat: THROUGH, build: THROUGH }),
  name: 'What goes where, the hub is off',
  play: async ({ canvasElement }) => {
    const section = await work(canvasElement)
    await expect(section.getByText('The hub on Desktop is off. New work waits for this hub. Charged per use.')).toBeVisible()
    await expect(section.getByText('The hub on Desktop is off. Builds can’t start with this hub.')).toBeVisible()
    await expect((await choices(canvasElement, /^Issues, chats and tools: /)).at(-1)).toHaveTextContent('Hub is off. Charged per use')
    await userEvent.keyboard('{Escape}')
  },
}

export const WorkHubUnused: Story = {
  ...goes([hubOn('desktop')], { chat: THROUGH }),
  name: 'What goes where, no computer uses the chosen hub any more',
  play: async ({ canvasElement }) => {
    await expect((await work(canvasElement)).getByText('No Mac or Linux computer uses the hub on Desktop. New work waits for this hub.')).toBeVisible()
    await expect((await choices(canvasElement, /^Issues, chats and tools: /)).at(-1)).toHaveTextContent('Claude Code, through the hub on Desktop')
    await userEvent.keyboard('{Escape}')
    await expect(await choices(canvasElement, /^Mail and Telegram: /)).toHaveLength(2)
    await userEvent.keyboard('{Escape}')
  },
}

export const WorkLongNames: Story = {
  ...goes([hubOn('desktop', [caller('laptop')])], { chat: THROUGH, build: THROUGH }, { computers: [LAPTOP, { ...DESKTOP, name: 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', ...AWAY }] }),
  name: 'What goes where, a hub with a long name',
  play: async ({ canvasElement }) => {
    const line = (await work(canvasElement)).getByText(/NoSpaces is offline\. New work waits for this hub\. Charged per use\./)
    await expect(line).toBeVisible()
    await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

export const UsedForWork: Story = {
  ...page('/router/hub/desktop?open=hub', { setup: () => update(s => ({ computers: FLEET, hubs: [FULL], agentAccounts: [SIGNED_IN], agentRuns: [], computer: { ...s.computer, routes: { document: THROUGH, message: THROUGH } } })) }),
  name: 'A hub says which kinds of work are set to use it',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Set to use this hub: Documents and decks; Mail and Telegram.')).toBeVisible()
  },
}

const LONG = 'CatalogueProofreadingAndMultilingualDescriptionsForWholesaleCustomers'
const longWeek: Calls['usage'] = async (_hub, from) => weekOf(from, COUNTS.map(row => row.account === 'key' ? { ...row, model: `${LONG}/instruct-2026-12`, cached: row.cached * 100_000 } : row), { accounts: [{ id: 'key', name: LONG }] })
export const LongNames: Story = {
  ...shows([hubOn('desktop', [caller('laptop'), refused('studio', 'hub', 'other_user')], { accounts: [{ ...KEY, label: LONG }, ...ACCOUNTS.slice(1)] })], { path: TOKENS, calls: { usage: longWeek }, computers: [
    { ...DESKTOP, name: 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces' }, { ...LAPTOP, name: 'Design team laptop for the winter catalogue and the spring collection' }, STUDIO, SPARE,
  ] }),
  play: async () => {
    await table()
    await group('By model')
    const body = await screen.findByRole('dialog')
    for (const cell of body.querySelectorAll('.dtable-td')) await expect(cell.scrollWidth, cell.textContent).toBeLessThanOrEqual(cell.clientWidth)
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

const phone = (id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => ready.test(found.body.textContent))
    const body = doc.querySelector('.s-panel, .hubt') ?? doc.documentElement
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
    for (const box of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text, .cblock)')) await expect(box.getBoundingClientRect().right, box.textContent).toBeLessThanOrEqual(320)
    for (const cell of doc.querySelectorAll('.dtable-td.right')) await expect(cell.getBoundingClientRect().height, `${cell.textContent} on one line`).toBeLessThan(30)
  },
})
export const FullOnAPhone: Story = phone('pages-router-hub--full', 'The hub on a phone', /The log on Desktop/)
export const OnlyForYourTerminalOnAPhone: Story = phone('pages-router-hub--only-for-your-terminal', 'A hub with only an account for other tools on a phone', /No account for Claude Code/)
export const TokensOnAPhone: Story = phone('pages-router-hub--tokens-by-account', 'Tokens on a phone', /Last year’s key/)
export const RefusedOnAPhone: Story = {
  ...inFrame('pages-router-hub--refused', 320, 'Refused computers on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-hub--refused', found => /more/.test(found.body.textContent))
    const page = within(doc.body)
    if (!page.queryByRole('dialog')) page.getByRole('button', { name: /^Show \d more computers$/ }).click()
    const dialog = await page.findByRole('dialog', { name: COMPUTERS })
    const reasons = REFUSED.map(([name, by, reason]) => within(dialog).getByText(refusalText({ by, reason }, name, 'Desktop')))
    await expect(reasons).toHaveLength(REFUSED.length)
    for (const sentence of reasons) {
      const { left, right, height } = sentence.getBoundingClientRect()
      await expect(height, sentence.textContent).toBeGreaterThan(0)
      await expect(left, sentence.textContent).toBeGreaterThanOrEqual(0)
      await expect(right, sentence.textContent).toBeLessThanOrEqual(320)
      await expect(sentence.scrollWidth, sentence.textContent).toBeLessThanOrEqual(sentence.clientWidth)
    }
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}
export const RefusedSameNameOnAPhone: Story = phone('pages-router-hub--refused-same-name', 'Refused computers with the same name on a phone', /MacBook Pro \(the hub\)/)
export const LongNamesOnAPhone: Story = phone('pages-router-hub--long-names', 'A hub with long names on a phone', /What the numbers mean/)
export const WorkOffOnAPhone: Story = phone('pages-router-hub--work-hub-off', 'What goes where with a hub that is off on a phone', /The hub on Desktop is off/)
export const WorkLongNamesOnAPhone: Story = phone('pages-router-hub--work-long-names', 'What goes where with a long hub name on a phone', /is offline\. New work/)
export const OffOnAPhone: Story = phone('pages-router-hub--off', 'A hub that is off on a phone', /The hub is off/)

const whole = async (canvasElement: HTMLElement, name: RegExp) => {
  await within(canvasElement).findByRole('heading', { level: 1, name })
  await waitFor(() => expect(cut(canvasElement)).toEqual([]))
}
const UNBROKEN = 'WAREHOUSE_WORKSTATION_CATALOGUE.PRODUCTION.northwind_industries_holdings.example.test'
const HOLDER = { ...DESKTOP, name: UNBROKEN }
const jobOn = (id: string, more: Partial<AgentRun>): AgentRun => ({ id, session: `session-${id}`, machine: 'laptop', agent: 'claude', state: 'done', createdAt: ago(30), choice: { kind: 'document', source: 'claude/hub/desktop', label: `the hub on ${UNBROKEN}`, reason: 'your_setting', computer: 'same_source' }, ...more } as AgentRun)

export const WorstOff: Story = {
  ...shows([{ ...FULL, on: false }], { computers: [HOLDER, LAPTOP] }),
  name: 'Worst case, a hub that is off on a computer with an unbroken name',
  play: ({ canvasElement }) => whole(canvasElement, /^The hub is off$/),
}

export const WorstOffline: Story = {
  ...shows([FULL], { computers: [{ ...HOLDER, ...AWAY }, LAPTOP, { ...STUDIO, name: 'J' }] }),
  name: 'Worst case, an offline hub with an unbroken name and a computer with one letter',
  play: async ({ canvasElement }) => {
    await whole(canvasElement, /^The hub is offline$/)
    const sentence = within(canvasElement).getByText(/^Legan hasn’t heard from WAREHOUSE/)
    await expect(sentence.scrollWidth).toBeLessThanOrEqual(sentence.clientWidth)
  },
}

export const WorstHappened: Story = {
  ...page('/router', { setup: () => update({ computers: [HOLDER, LAPTOP], hubs: [FULL], agentAccounts: [SIGNED_IN], agentRuns: [
    jobOn('saved', {}), jobOn('stood', { choice: { kind: 'document', source: 'claude/hub/desktop', label: `the hub on ${UNBROKEN}`, reason: 'default_agent', computer: 'same_source', hubBecause: 'no_sign_in' } }),
    jobOn('waits', { state: 'queued', queuedReason: `Waiting until ${UNBROKEN} is online.` }),
  ] as AgentRun[] }) }),
  name: 'Worst case, What happened through a hub with an unbroken name',
  play: async ({ canvasElement }) => {
    const section = await within(canvasElement).findByRole('region', { name: 'What happened' })
    section.scrollIntoView({ block: 'start' })
    await whole(canvasElement, /./)
  },
}

export const WorstHeadline: Story = {
  ...goes([hubOn('desktop', [caller('laptop')])], {}, { ...NOBODY, computers: [LAPTOP, HOLDER].map(signedOut) }),
  name: 'Worst case, Home opens with a hub that has an unbroken name',
  play: ({ canvasElement }) => whole(canvasElement, /^WAREHOUSE_WORKSTATION/),
}

const ADDRESSES = ['Team gateway', 'Qwen on the workstation', 'Máy chủ mô hình của Đặng Thị Ngọc Hân', '👩🏽‍💻 Priya', 'J', 'Backup key', 'Office key'].map((name, i): AiSource => ({ ...GATEWAY, id: `asrc_${i}`, name, source: `asrc_${i}/1` }))
export const WorstManySources: Story = {
  ...goes([], {}, { ...NOBODY, aiSources: ADDRESSES }),
  name: 'Worst case, many AI addresses are ready',
  play: async ({ canvasElement }) => {
    await whole(canvasElement, /^Ready for work$/)
    await expect(within(canvasElement).getByText('Both computers are online. Team gateway, Qwen on the workstation, Máy chủ mô hình của Đặng Thị Ngọc Hân, and 4 more are ready.')).toBeVisible()
  },
}

const NAMES = ['J', 'Máy tính xách tay của Nguyễn Thị Thuỳ Dương ở Đà Nẵng', '🦊 Fox', '👩🏽‍💻 Priya’s MacBook', 'نور الهدى', '王秀英的电脑', 'iMac', 'MacBook Pro', 'MacBook Pro', '<b>Lab</b> &amp; **shop**']
const CROWD = [...NAMES, ...Array.from({ length: 40 }, (_, i) => `build-agent-${String(i + 1).padStart(3, '0')}`)].map((name, i) => computer(`c${i}`, name, i % 7 === 6 ? AWAY : {}))
const MANY_ACCOUNTS = [...NAMES, UNBROKEN.slice(0, 60)].map((label, i): HubAccount => ({ id: `a${i}`, label, kind: i % 3 ? 'key' : 'local', form: i % 4 ? 'anthropic' : 'responses', on: i % 5 !== 4 }))
const huge: Calls['usage'] = async (_hub, from) => weekOf(from, CROWD.slice(0, 30).map((one, i) => count(14 + i % 5, one.id, 'a1', 'claude-sonnet-5', 'build', [987_654_321, 9_876_543_210, 123_456_789, 98_765_432], 48_211)), { callers: CROWD.map(({ id, name }) => ({ id, machine: id, name })), accounts: MANY_ACCOUNTS.map(({ id, label }) => ({ id, name: label })) })
const SHORT_WIDE = { ...DESKTOP, name: 'WORKSTATION-WAREHOUSE-01' }
export const WorstCrowd: Story = {
  ...shows([hubOn('desktop', CROWD.map((one, i) => i < 9 ? refused(one.id, i % 2 ? 'hub' : 'caller', REFUSED[i]![2]) : caller(one.id, i === 9 ? { state: 'asked' } : i % 3 ? { lastUsedAt: ago(i * 400) } : {})), { accounts: MANY_ACCOUNTS })], { computers: [SHORT_WIDE, ...CROWD, SPARE], calls: { usage: huge } }),
  name: 'Worst case, fifty computers, every kind of name and huge counts',
  play: ({ canvasElement }) => whole(canvasElement, /^WORKSTATION-WAREHOUSE-01$/),
}

const worstAt = (width: number, id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(`pages-router-hub--${id}`, width, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub--${id}`, found => ready.test(found.body.textContent))
    await waitFor(() => expect(cut(doc)).toEqual([]))
    const body = doc.querySelector('.s-panel, .hubt') ?? doc.documentElement
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
})
export const WorstOffOnAPhone: Story = worstAt(320, 'worst-off', 'Worst case, a hub that is off on a phone', /Turn the hub on/)
export const WorstHappenedOnAPhone: Story = worstAt(320, 'worst-happened', 'Worst case, What happened on a phone', /through the hub/)
export const WorstHeadlineOnAPhone: Story = worstAt(320, 'worst-headline', 'Worst case, Home with a hub on a phone', /WAREHOUSE_WORKSTATION/)
export const WorstCrowdOnAPhone: Story = worstAt(320, 'worst-crowd', 'Worst case, fifty computers on a phone', /WORKSTATION-WAREHOUSE-01.*more/s)
export const WorstOffOnATablet: Story = worstAt(600, 'worst-off', 'Worst case, a hub that is off on a tablet', /Turn the hub on/)
export const WorstHappenedOnATablet: Story = worstAt(600, 'worst-happened', 'Worst case, What happened on a tablet', /through the hub/)

const pressed: string[] = []
const turned = (on: boolean) => update(s => ({ hubs: s.hubs!.map(hub => ({ ...hub, on })) }))
const road: { requests: HubRequest[] } = { requests: [] }
const answering: Partial<Calls> = {
  asking: async () => ({ not: null, requests: road.requests }),
  ask: async (_machine, action) => {
    pressed.push(action)
    road.requests = [asks(action, 'asked')]
    return road.requests[0]!
  },
}
const fresh = () => {
  pressed.length = 0
  road.requests = []
}
const menu = async (canvasElement: HTMLElement, name: string) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'More for the hub' }))
  await userEvent.click(await screen.findByRole('menuitem', { name }))
}

export const TurnOn: Story = {
  ...shows([{ ...FULL, on: false }], { calls: answering }),
  name: 'One press turns the hub on, and the page follows the computer',
  play: async ({ canvasElement }) => {
    fresh()
    const c = within(canvasElement)
    await waitFor(async () => expect(await c.findByRole('button', { name: 'Turn the hub on' })).toBeEnabled())
    await userEvent.click(c.getByRole('button', { name: 'Turn the hub on' }))
    await expect(await c.findByText('Turning on…')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Turn the hub on' })).toHaveAttribute('aria-disabled', 'true')
    road.requests = [asks('hub_on', 'done')]
    turned(true)
    await heading(canvasElement, 'Desktop')
    await waitFor(() => expect(c.queryByText('Turning on…')).toBeNull())
    await waitFor(() => expect(c.getByRole('heading', { level: 1 })).toHaveFocus())
    await expect(pressed).toEqual(['hub_on'])
    fresh()
  },
}

const SETTING_UP = [entry('laptop', 'joining'), entry('studio', 'joining')]
export const FirstTurnOn: Story = {
  ...shows([], { path: '/router/hub', computers: [DESKTOP, LAPTOP, STUDIO], calls: { ...planServer().calls, open: async () => true } }),
  name: 'The first press on a computer without a hub, and this page continues on its own',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Laptop and Studio will use it.')
    await userEvent.click(c.getByRole('button', { name: 'Make Desktop the hub' }))
    await heading(canvasElement, 'Turn on the hub on Desktop')
    await expect(await c.findByText('Turning on the hub')).toBeVisible()
    update({ hubs: [hubOn('desktop')] })
    planMoves({ hub: { machine: 'desktop', state: 'on', reason: null } })
    await expect(await c.findByRole('region', { name: 'Finish setting up' })).toBeVisible()
  },
}

export const TurningOn: Story = { ...shows([{ ...FULL, on: false }], { calls: asking([asks('hub_on', 'working')]) }), name: 'The hub is turning on' }

export const Restart: Story = {
  ...shows([FULL], { calls: answering }),
  name: 'Restart asks first, and leaves the open answers time to finish',
  play: async ({ canvasElement }) => {
    fresh()
    await menu(canvasElement, 'Restart the hub')
    const box = within(await screen.findByRole('dialog', { name: 'Restart the hub on Desktop?' }))
    await expect(await box.findByText('Answers in progress get up to 30 seconds to finish. No computer can use its accounts until it’s back on.')).toBeVisible()
    await expect(pressed).toEqual([])
    await userEvent.click(box.getByRole('button', { name: 'Restart' }))
    await expect(await within(canvasElement).findByText('Restarting…')).toBeVisible()
    await expect(getRoute().raw).toBe('/router/hub/desktop')
    await expect(pressed).toEqual(['hub_restart'])
    fresh()
  },
}
export const RestartDialog: Story = { ...shows([FULL], { path: '/router/hub/desktop?show=restart' }), name: 'The question before a restart' }

const ONE_JOB = [{ id: 'run-1', session: 'session-1', machine: 'laptop', agent: 'claude', state: 'running', createdAt: ago(3), choice: { kind: 'document', source: 'claude/hub/desktop', label: null, reason: null, computer: null } }] as unknown as AgentRun[]
const TITLED = [{ id: 'session-1', title: 'Q3 plan for Kestrel Co.', runs: [], activities: [] }] as unknown as NonNullable<AppState['agentSessions']>
const TURNS_OFF = 'Turn off the hub on Desktop?'
export const TurnOff: Story = {
  ...shows([FULL], { calls: answering }),
  name: 'Turn off asks first, and names the computers and the jobs',
  play: async ({ canvasElement }) => {
    fresh()
    update({ agentRuns: ONE_JOB, agentSessions: TITLED })
    await menu(canvasElement, 'Turn off the hub')
    const box = within(await screen.findByRole('dialog', { name: TURNS_OFF }))
    await expect(await box.findByText('Laptop and Studio can’t use its accounts until you turn it on again.')).toBeVisible()
    await waitFor(() => expect(box.getByText('This job uses it now: “Q3 plan for Kestrel Co.”. Answers in progress get up to 30 seconds to finish.')).toBeVisible())
    await waitFor(() => expect(box.getByText('Unused teammate codes stop working.')).toBeVisible())
    await expect(pressed).toEqual([])
    await userEvent.click(box.getByRole('button', { name: 'Turn off' }))
    await expect(await within(canvasElement).findByText('Turning off…')).toBeVisible()
    await expect(pressed).toEqual(['hub_off'])
    road.requests = [asks('hub_off', 'done')]
    turned(false)
    await heading(canvasElement, 'The hub on Desktop is off')
    await expect(within(canvasElement).getByRole('button', { name: 'More for the hub' })).toHaveFocus()
    await expect(pressed).toEqual(['hub_off'])
    fresh()
  },
}
export const TurnOffDialog: Story = { ...shows([FULL], { path: '/router/hub/desktop?show=off' }), name: 'The question before the hub is turned off' }
export const TurnOffDialogDark: Story = { ...TurnOffDialog, name: 'The question before the hub is turned off, dark', globals: { theme: 'dark' } }

export const TurnOffLeftAlone: Story = {
  ...shows([FULL], { path: '/router/hub/desktop?open=computer:laptop&show=off', calls: answering }),
  name: 'Leaving the question changes nothing and keeps the details open',
  play: async ({ canvasElement }) => {
    fresh()
    await screen.findByRole('dialog', { name: TURNS_OFF })
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog', { name: TURNS_OFF })).toBeNull())
    await expect(getRoute().query).toEqual({ open: 'computer:laptop' })
    await expect((await pane(canvasElement, 'Laptop')).getByText('Connected')).toBeVisible()
    await expect(pressed).toEqual([])
  },
}

export const NoTailscale: Story = {
  ...shows([{ ...FULL, on: false }], { calls: asking([asks('hub_on', 'failed', 'no_tailscale')]) }),
  name: 'The hub didn’t turn on, and the page says why',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('A hub needs Tailscale, and Tailscale isn’t running or signed in on Desktop. Start it there, then try again.')
    await expect(c.getByRole('button', { name: 'Try again' })).toBeEnabled()
  },
}

export const FirstNoTailscale: Story = {
  ...shows([], { plan: planOf(SETTING_UP, { state: 'blocked', reason: 'no_tailscale' }), calls: { open: async () => true } }),
  name: 'The first turn on failed, and the step says why',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent(/^A hub needs Tailscale/)
    await expect(c.getByRole('button', { name: 'Try again' })).toBeEnabled()
  },
}

export const NoAnswer: Story = {
  ...shows([FULL], { calls: { ...answering, asking: async () => ({ not: null, requests: road.requests.length ? road.requests : [asks('hub_restart', 'failed', 'no_answer')] }) } }),
  name: 'The computer didn’t answer, and Try again asks the question once more',
  play: async ({ canvasElement }) => {
    fresh()
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent(/^Desktop didn’t answer\./)
    await userEvent.click(within(c.getByRole('alert')).getByRole('button', { name: 'Try again' }))
    const box = within(await screen.findByRole('dialog', { name: 'Restart the hub on Desktop?' }))
    await expect(pressed).toEqual([])
    await userEvent.click(box.getByRole('button', { name: 'Restart' }))
    await expect(await c.findByText('Restarting…')).toBeVisible()
    await expect(c.queryByRole('alert')).toBeNull()
    await waitFor(() => expect(c.getByRole('heading', { level: 1 })).toHaveFocus())
    await expect(pressed).toEqual(['hub_restart'])
    fresh()
  },
}

export const NoTurnOff: Story = {
  ...shows([FULL], { calls: { ...answering, asking: async () => ({ not: null, requests: road.requests.length ? road.requests : [asks('hub_off', 'failed', 'no_answer')] }) } }),
  name: 'The hub didn’t turn off, and Try again names the jobs that use it now',
  play: async ({ canvasElement }) => {
    fresh()
    const c = within(canvasElement)
    const alert = within(await c.findByRole('alert'))
    update({ agentRuns: ONE_JOB, agentSessions: TITLED })
    await userEvent.click(alert.getByRole('button', { name: 'Try again' }))
    const box = within(await screen.findByRole('dialog', { name: TURNS_OFF }))
    await expect(await box.findByText('This job uses it now: “Q3 plan for Kestrel Co.”. Answers in progress get up to 30 seconds to finish.')).toBeVisible()
    await expect(pressed).toEqual([])
    await userEvent.click(box.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(alert.getByRole('button', { name: 'Try again' })).toHaveFocus())
    await expect(pressed).toEqual([])
    fresh()
  },
}

export const TooOld: Story = {
  ...shows([{ ...FULL, on: false }], { calls: asking([], 'too_old') }),
  name: 'A computer with an older Legan shows the command',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Turn the hub on' }))
    const box = within(await screen.findByRole('dialog', { name: 'Turn on the hub on Desktop' }))
    await expect(await box.findByText('~/.legan/bin/legan hub on')).toBeVisible()
    await waitFor(() => expect(box.getByText('Legan there needs an update to do this from here. It updates itself when it is idle, then the buttons show here.')).toBeVisible())
    await expect(box.queryByRole('button', { name: 'Turn on' })).toBeNull()
    turned(true)
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}

export const NeverOnTooOld: Story = {
  ...shows([], { plan: planOf(SETTING_UP, { state: 'blocked', reason: 'too_old' }), calls: { open: async () => true, waitsLongMs: 0 } }),
  name: 'The first turn on with an older Legan: the command, and what to check when nothing comes',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('~/.legan/bin/legan hub on')).toBeVisible()
    await expect(await c.findByText(/^Nothing has come from Desktop yet\. If you ran the command, check in Terminal there/)).toBeVisible()
  },
}

export const NotOpenPage: Story = {
  ...shows([], { calls: { ...asking([], 'not_open'), open: async () => false } }),
  name: 'The page of a hub in a workspace without hubs',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Hubs aren’t available in this workspace yet')).toBeVisible() },
}

export const Menu: Story = {
  ...shows([{ ...FULL, guests: [] }]),
  name: 'The menu of the hub, by keyboard',
  play: async ({ canvasElement }) => {
    const more = await within(canvasElement).findByRole('button', { name: 'More for the hub' })
    more.focus()
    await userEvent.keyboard('{Enter}')
    await expect((await screen.findAllByRole('menuitem')).map(item => item.textContent)).toEqual(['Invite a teammate', 'Teammates', 'Usage', 'Hub details', 'Move the hub', 'Restart the hub', 'Turn off the hub'])
    await userEvent.keyboard('{ArrowDown}{Enter}')
    const dialog = within(await screen.findByRole('dialog', { name: 'Invite a teammate' }))
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan hub invite "Their name"')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(getRoute().raw).toBe('/router/hub/desktop')
    await waitFor(() => expect(more).toHaveFocus())
  },
}
export const InviteDialog: Story = { ...shows([{ ...FULL, guests: [] }], { path: '/router/hub/desktop?show=invite' }), name: 'Invite a teammate' }
export const InviteDialogDark: Story = { ...InviteDialog, name: 'Invite a teammate, dark', globals: { theme: 'dark' } }

const dialogOnAPhone = (id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(`pages-router-hub--${id}`, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub--${id}`, found => ready.test(found.querySelector('[role=dialog]')?.textContent ?? ''))
    const dialog = doc.querySelector('[role=dialog]')!
    await expect(dialog.scrollWidth).toBeLessThanOrEqual(dialog.clientWidth)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
})
export const InviteOnAPhone: Story = dialogOnAPhone('invite-dialog', 'Invite a teammate on a phone', /They join on their computer/)
export const TurnOffOnAPhone: Story = dialogOnAPhone('turn-off-dialog', 'The question before the hub is turned off, on a phone', /can’t use its accounts/)
export const RestartOnAPhone: Story = dialogOnAPhone('restart-dialog', 'The question before a restart, on a phone', /30 seconds/)

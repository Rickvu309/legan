import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, Computer, Hub, HubAccount, HubCaller, HubPlan, HubPlanComputer, HubPlanFrom, HubPlanHub, HubPlanMissing, HubRequest, SourceRoutes, StaysOn } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'
import { entry, fromOf, ownPlan, planMoves, planOf, planServer } from './planStory.ts'
import { FINE, linesWhole } from './testing/hubDay.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-move', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const AWAY = { status: 'offline', lastSeenAt: ago(620) } as const
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const MINI = computer('mini', 'Mini', AWAY)
const STUDIO = computer('studio', 'Studio', { os: 'Debian 13' })
const FOUR = [DESKTOP, LAPTOP, MINI, STUDIO]
const OLD_AWAY = [{ ...DESKTOP, ...AWAY }, LAPTOP, MINI, STUDIO]
const LONG = [
  { ...DESKTOP, name: 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces' }, { ...LAPTOP, name: 'Design team laptop for the winter catalogue and the spring collection' },
  { ...MINI, name: 'Mini behind the big screen in the meeting room with the round table' }, { ...STUDIO, name: 'Studio on the second floor, next to the window that never closes' },
]

const caller = (machine: string): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null })
const guest = (id: string, name: string): NonNullable<Hub['guests']>[number] => ({ id, by: 'code', name, computer: null, lastUsedAt: null, used: null, reached: false, removed: false })
const account = (id: string, label: string, more: Partial<HubAccount> = {}): HubAccount => ({ id, label, kind: 'key', form: 'anthropic', on: true, ...more })
const hub = (machine: string, more: Partial<Hub> = {}): Hub => ({ id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, callers: [], accounts: [], ...more })

const [DEEP, QWEN, GLM] = [account('old-deep', 'DeepSeek'), account('old-qwen', 'Qwen 3', { kind: 'local' }), account('old-glm', 'GLM', { on: false })]
const [NEW_DEEP, SPARE, NEW_QWEN] = [account('new-deep', 'DeepSeek'), account('new-spare', 'DeepSeek 2'), account('new-qwen', 'Qwen 3', { kind: 'local' })]
const OLD = hub('desktop', { callers: [caller('laptop'), caller('mini')], accounts: [DEEP, QWEN, GLM], guests: [], allowed: [] })
const NEW = hub('studio', { guests: [], allowed: [] })
const TEAM = [guest('g-maya', 'Maya'), guest('g-tom', 'Tom')]
const PAIRS: HubPlanFrom['accounts'] = { 'old-deep': { to: 'new-deep', paid: { at: ago(9) } }, 'old-qwen': { to: 'new-qwen', paid: null } }
const NEEDS_DEEP: HubPlanMissing = { agent: 'claude', kind: 'account', reason: 'absent', account: 'old-deep', label: 'DeepSeek', pair: 'old-deep', to: null, by: ['setting'] }

const run = (id: string, more: Partial<AgentRun> = {}) => ({ id, session: `s-${id}`, state: 'running', agent: 'claude', machine: 'laptop', requestedMachine: null, choice: { source: 'claude/hub/desktop', kind: 'document' }, work: null, queuedCause: null, queuedReason: null, claimedAt: ago(3), createdAt: ago(4), endedAt: null, ...more }) as unknown as AgentRun
const RUNS = [run('board'), run('prices')]
const SESSIONS = [{ id: 's-board', title: 'Q3 board deck' }, { id: 's-prices', title: 'Pricing page' }] as unknown as NonNullable<ReturnType<typeof getState>['agentSessions']>

const NOTHING: Partial<typeof hubCalls> = { open: async () => true, accounts: async () => ({ accounts: [], shares: false }), onTimes: async () => null, hours: async () => null, signInEnd: async () => null, usage: async () => null }

type Shows = { path?: string; computers?: Computer[]; from?: Partial<HubPlanFrom> | null; entries?: HubPlanComputer[]; at?: Partial<HubPlanHub>; hubs?: Hub[]; known?: HubPlanComputer[]; runs?: AgentRun[]; signIns?: AgentAccount[]; routes?: SourceRoutes; asked?: HubRequest[]; stays?: StaysOn }
let server = planServer()
const ON_STUDIO = '/router/hub/studio'
const PICK = '/router/hub/desktop?show=move'
const moves = ({ path = ON_STUDIO, computers = FOUR, from = {}, entries = [entry('laptop', 'joining'), entry('mini', 'joining')], at = {}, hubs = [OLD, NEW], known, runs = [], signIns = [], routes, asked, stays }: Shows = {}) => page(path, {
  setup: () => {
    const plan: HubPlan[] = from ? [ownPlan({ ...planOf(entries, { machine: 'studio', state: 'on', ...at }), from: fromOf(from) })] : []
    update({ computers, hubs, hubPlans: plan, hubUses: [], agentAccounts: signIns, agentRuns: runs, agentSessions: SESSIONS, computer: { ...getState().computer, routes } })
  },
  now: atClock(STORY_NOW),
  beforeEach: () => {
    const before = { ...hubCalls }
    server = planServer(known, { state: 'on', reason: null })
    Object.assign(hubCalls, { ...NOTHING, ...server.calls, ...(asked && { asking: async () => ({ not: 'offline', requests: asked }) }), ...(stays && { staysOn: async () => stays }) } satisfies Partial<typeof hubCalls>)
    return () => { Object.assign(hubCalls, before) }
  },
})

const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const words = (element: Element) => element.textContent.replace(/\s+/g, ' ').trim()
const STAYS = 'Changes when you move|Not moved yet'
const mains = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('.hubt-row .btn.primary')].map(button => button.getAttribute('aria-label') ?? words(button))
const others = async (canvasElement: HTMLElement) => [...(await within(canvasElement).findByRole('list', { name: 'Your other computers' })).children].map(words)
const part = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
const dialog = async (name: string, role = 'dialog') => within(await screen.findByRole(role, { name }))

const squeezed = (root: ParentNode) => [...root.querySelectorAll('.hubt-checks .btn, .hubt-acts .btn')].filter(button => button.scrollWidth > button.clientWidth + 1).map(words)
const cramped = (root: ParentNode) => [...root.querySelectorAll('.hubt-checks li:has(> .hubt-row-acts)')].filter(row => row.querySelector('b')!.parentElement!.offsetWidth < row.clientWidth * 0.449 || row.scrollWidth > row.clientWidth + 1).map(words)
const wholeButtons: Story['play'] = async ({ canvasElement }) => {
  await waitFor(() => expect(canvasElement.querySelector('.hubt-checks .btn')).toBeVisible())
  await expect([squeezed(canvasElement), cramped(canvasElement)]).toEqual([[], []])
  await linesWhole(document)
}

const wholeOnPhone = (id: string, name: string, width = 360): Story => ({
  ...inFrame(`pages-router-hub-move--${id}`, width, name),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub-move--${id}`, found => found.querySelector(':is(.hubt-parts, .hubt-move-end) h2'))
    const heads = [...doc.querySelectorAll('.hubt-parts[data-move] header')]
    await waitFor(() => expect(heads.filter(head => head.scrollWidth > head.clientWidth + 1).map(words)).toEqual([]))
    await expect([squeezed(doc), cramped(doc)]).toEqual([[], []])
    await linesWhole(doc)
  },
})

const BEFORE = { go: false } as const
const NEW_KEY = 'For a new key, run ~/.legan/bin/legan hub allow with its name in Terminal on Studio.'

export const Pick: Story = {
  ...moves({ path: PICK, from: null, hubs: [OLD] }),
  name: 'Moving the hub: choose the new computer',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Choose the new hub')
    const c = within(canvasElement)
    await expect(c.getByText('Desktop stays the hub until you move.')).toBeVisible()
    await expect(c.queryByRole('radio', { name: /Desktop/ })).toBeNull()
    await userEvent.click(c.getByRole('radio', { name: /Studio/ }))
    await expect(await c.findByText('Laptop and Mini change over with it.')).toBeVisible()
    await expect(c.getByText('Your keys and sign-ins don’t move, and Legan never sees them. You add them again on Studio.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Choose computers' }))
    const all = await dialog('Computers that use the hub on Studio')
    await expect(all.getByText('Changes over when it’s back')).toBeVisible()
    await userEvent.click(all.getByRole('checkbox', { name: 'Mini uses the hub' }))
    await expect(all.getByText('Has no hub after the move')).toBeVisible()
    await userEvent.click(all.getByRole('button', { name: 'Done' }))
    await expect(await c.findByText('Laptop changes over with it. Mini has no hub after the move.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Set up Studio' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'studio', ['laptop'], ['mini'], { from: 'desktop' }]]))
    await expect(getRoute().path).toBe(ON_STUDIO)
  },
}
export const PickView: Story = { ...moves({ path: PICK, from: null, hubs: [OLD] }), name: 'Moving the hub: the choice' }
export const PickSleeps: Story = {
  ...moves({ path: PICK, from: null, hubs: [OLD], stays: { ...FINE, sleep: { state: 'no', why: 'idle', fix: 'keep_awake' } } }),
  name: 'Moving the hub: a computer that goes to sleep gets a warning, never a check mark',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('radio', { name: /Studio/ }))
    const tells = canvasElement.querySelector('.hubt-decide-text > [role="status"]')!
    await expect(tells).toHaveTextContent(/sleep/)
    await expect(tells).not.toHaveAttribute('data-good')
    await expect(tells).not.toHaveAttribute('data-plain')
  },
}
export const PickPhone: Story = inFrame('pages-router-hub-move--pick-view', 390, 'Moving the hub: the choice on a phone')
export const PickWhileOff: Story = {
  ...moves({ path: PICK, from: null, computers: OLD_AWAY, hubs: [{ ...OLD, on: false }] }),
  name: 'Moving the hub: choose while the old one is away',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Choose the new hub')
    await expect(within(canvasElement).getByText('Your computers can change to a new hub without Desktop.')).toBeVisible()
  },
}

export const WayInWhenOff: Story = {
  ...moves({ path: '/router/hub/desktop', from: null, computers: OLD_AWAY, hubs: [{ ...OLD, on: false }] }),
  name: 'Moving the hub: the way in when the hub is away',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Use another computer' }))
    await heading(canvasElement, 'Choose the new hub')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Cancel' }))
    await heading(canvasElement, 'The hub on Desktop is off')
  },
}

export const AccountsStep: Story = {
  ...moves({ from: { ...BEFORE, missing: [NEEDS_DEEP] }, hubs: [{ ...OLD, guests: TEAM }, { ...NEW, accounts: [SPARE, NEW_QWEN] }] }),
  name: 'Moving the hub: add the accounts, then move',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Add your accounts on Studio')
    const c = within(canvasElement)
    await expect(c.getByText('Desktop is still your hub.')).toBeVisible()
    await expect(await others(canvasElement)).toEqual([expect.stringMatching(`^Laptop(${STAYS})$`), expect.stringMatching(`^Mini(${STAYS})$`), 'DesktopYour hub now'])
    const had = await part(canvasElement, 'What Desktop had')
    await expect(had.getByText('0 of 2 on Studio')).toBeVisible()
    await expect(c.getByText('Work needs DeepSeek, and it isn’t on Studio. Laptop and Mini stay on Desktop until you add it.')).toBeVisible()
    await expect(c.getByText('Maya and Tom use Desktop and need a new code each for Studio.')).toBeVisible()
    await userEvent.click(had.getByRole('button', { name: 'Use one that’s there for DeepSeek' }))
    const offer = await dialog('Use one that’s on Studio')
    await userEvent.click(offer.getByRole('radio', { name: 'DeepSeek 2' }))
    await expect(offer.getByText('Your provider charges for “DeepSeek 2” per use.')).toBeVisible()
    await userEvent.click(offer.getByRole('button', { name: 'Use it' }))
    await expect(await had.findByText('Uses “DeepSeek 2” on Studio.')).toBeVisible()
    await expect(had.getByText('1 of 2 on Studio')).toBeVisible()
    await expect(server.asked).toEqual([['plan', 'studio', ['laptop', 'mini'], { from: 'desktop', accounts: { 'old-deep': { to: 'new-spare', paid: true } } }]])
    await expect(mains(canvasElement)).toEqual(['Move to Studio'])
    await userEvent.click(c.getByRole('button', { name: 'Move to Studio' }))
    await heading(canvasElement, 'Moving to Studio')
    await expect(server.asked.at(-1)).toEqual(['plan', 'studio', ['laptop', 'mini'], { go: true }])
  },
}
const ACCOUNTS = moves({ from: { ...BEFORE, missing: [NEEDS_DEEP] }, hubs: [{ ...OLD, guests: TEAM }, { ...NEW, accounts: [SPARE, NEW_QWEN] }] })
export const AccountsView: Story = { ...ACCOUNTS, name: 'Moving the hub: accounts are missing', play: async context => {
  await wholeButtons(context)
  await expect([...context.canvasElement.querySelectorAll('.hubt-under .hubt-says, .hubt-under .hubt-dot')].map(words).filter(line => STAYS.split('|').includes(line))).toHaveLength(2)
} }
export const AccountsPhone: Story = wholeOnPhone('accounts-view', 'Moving the hub: accounts are missing, on a phone', 390)
export const AccountsAllThere: Story = {
  ...moves({ from: { ...BEFORE, accounts: PAIRS }, hubs: [OLD, { ...NEW, accounts: [NEW_DEEP, NEW_QWEN] }] }),
  name: 'Moving the hub: every account is there',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('2 of 2 on Studio')).toBeVisible()
    await expect(c.getByText('Turned off on Desktop.')).toBeVisible()
    await expect(c.getByText('Laptop and Mini change to Studio. Then the hub on Desktop turns off.')).toBeVisible()
  },
}
export const AccountsNone: Story = {
  ...moves({ from: BEFORE }),
  name: 'Moving the hub: no account there yet',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Move to Studio' })).toHaveAttribute('aria-disabled', 'true')
  },
}
export const AccountsWhileOff: Story = {
  ...moves({ computers: OLD_AWAY, from: { ...BEFORE, state: 'waits', accounts: PAIRS }, hubs: [{ ...OLD, on: false }, { ...NEW, accounts: [NEW_DEEP, NEW_QWEN] }] }),
  name: 'Moving the hub: the accounts of a hub that is away',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(/^As Desktop last said, /)).toBeVisible()
    await expect(c.getByText('Laptop and Mini change to Studio. When Desktop is back, it turns off its hub by itself.')).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Stay on Desktop' })).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Choose another computer' }))
    await heading(canvasElement, 'Choose the new hub')
    await expect(server.asked).toEqual([['end']])
  },
}

const COSTS: HubPlanMissing = { agent: 'claude', kind: 'account', reason: 'costs', account: 'old-qwen', label: 'Qwen 3', pair: 'old-qwen', to: { account: 'new-deep', label: 'DeepSeek' }, by: ['setting'] }
const SAYS_COSTS = 'Work that used “Qwen 3” can use “DeepSeek” on Studio'
const YES = ['plan', 'studio', ['laptop', 'mini'], { from: 'desktop', accounts: { 'old-qwen': { to: 'new-deep', paid: true } } }]
const COSTING = { missing: [COSTS], accounts: { 'old-qwen': { to: 'new-deep', paid: null } } } as const satisfies Partial<HubPlanFrom>
const sayYes = async (canvasElement: HTMLElement, title: string) => {
  const list = await part(canvasElement, title)
  await expect(list.getByText('“DeepSeek” costs money for each use.')).toBeVisible()
  await expect(mains(canvasElement)).not.toContain(`Use DeepSeek: ${SAYS_COSTS}`)
  await userEvent.click(list.getByRole('button', { name: `Use DeepSeek: ${SAYS_COSTS}` }))
  await waitFor(() => expect(server.asked).toEqual([YES]))
  await waitFor(() => expect(within(canvasElement).queryByText(SAYS_COSTS)).toBeNull())
}
const COSTS_FIRST = moves({ from: { ...BEFORE, ...COSTING }, hubs: [OLD, { ...NEW, accounts: [NEW_DEEP] }] })
export const CostsView: Story = { ...COSTS_FIRST, name: 'Moving the hub: free work can cost money', play: wholeButtons }
export const CostsAdded: Story = {
  ...moves({ from: { ...BEFORE, missing: [{ ...NEEDS_DEEP, account: 'old-qwen', label: 'Qwen 3', pair: 'old-qwen' }] } }),
  name: 'Moving the hub: a key arrives where a free model was asked for',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Add model: Qwen 3' }))
    await dialog('Add an AI account')
    update({ hubs: [OLD, { ...NEW, accounts: [NEW_DEEP] }] })
    const asks = await dialog('Use “DeepSeek” for this work?')
    await expect(asks.getByText('Work that used “Qwen 3” then uses “DeepSeek” on Studio.')).toBeVisible()
    await expect(asks.getByText('Your provider charges for “DeepSeek” per use.')).toBeVisible()
    await expect(server.asked).toEqual([])
    await userEvent.click(asks.getByRole('button', { name: 'Use DeepSeek' }))
    await waitFor(() => expect(server.asked).toEqual([YES]))
  },
}
const FOR_HUB: HubPlanMissing = { ...COSTS, account: null, label: null, pair: 'claude' }
export const CostsTwice: Story = {
  ...moves({ from: { ...COSTING, missing: [COSTS, FOR_HUB] }, hubs: [OLD, { ...NEW, accounts: [NEW_DEEP] }] }),
  name: 'Moving the hub: two kinds of work, each with its own yes',
  play: async ({ canvasElement }) => {
    const [first, second] = [`Use DeepSeek: ${SAYS_COSTS}`, 'Use DeepSeek: Claude Code can use “DeepSeek” on Studio']
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: first }))
    await waitFor(() => expect(c.queryByRole('button', { name: first })).toBeNull())
    await expect(server.asked).toEqual([YES])
    await expect(c.getByRole('button', { name: second })).toBeEnabled()
    await expect(c.getByText('“DeepSeek” costs money for each use. This is for work that names no account, also when Legan sends it to the hub by itself. If you don’t want the cost, remove “DeepSeek” from the hub on Studio.')).toBeVisible()
  },
}
export const CostsPhone: Story = wholeOnPhone('costs-view', 'Moving the hub: free work can cost money, on a phone', 390)
export const CostsBefore: Story = { ...COSTS_FIRST, name: 'Moving the hub: a yes to a cost before the move', play: ({ canvasElement }) => sayYes(canvasElement, 'What can cost money') }
export const CostsMoving: Story = {
  ...moves({ from: { ...COSTING }, hubs: [OLD, { ...NEW, accounts: [NEW_DEEP] }] }),
  name: 'Moving the hub: a yes to a cost while it moves', play: ({ canvasElement }) => sayYes(canvasElement, 'What still keeps Desktop on'),
}

const READY = [OLD, { ...NEW, callers: [caller('laptop')], accounts: [NEW_DEEP, NEW_QWEN] }]
const MOVING = { accounts: PAIRS } as const

export const MovingByItself: Story = {
  ...moves({ from: { ...MOVING, jobs: ['board'] }, hubs: READY, entries: [entry('laptop', 'joined'), entry('mini', 'joining')], runs: RUNS }),
  name: 'Moving the hub: nothing to do',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Moving to Studio')
    const keeps = await part(canvasElement, 'What still keeps Desktop on')
    await expect(keeps.getByText('You don’t have to do anything.')).toBeVisible()
    await expect(keeps.getByText('Mini hasn’t changed over')).toBeVisible()
    await expect(keeps.getByText('“Q3 board deck” still runs through Desktop')).toBeVisible()
    await expect(await others(canvasElement)).toEqual(['LaptopConnected', 'MiniChanges later', 'DesktopTurns off its hub last'])
    await expect(mains(canvasElement)).toEqual([])
    await userEvent.click(keeps.getByRole('button', { name: 'Leave it out: Mini hasn’t changed over' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'studio', ['laptop'], ['mini']]]))
    await waitFor(() => expect(keeps.queryByText('Mini hasn’t changed over')).toBeNull())
    planMoves({ computers: [entry('laptop', 'joined')], from: fromOf({ state: 'off', endedAt: ago(0), accounts: PAIRS }) })
    await heading(canvasElement, 'Studio')
    await expect(within(canvasElement).getByText(/^Studio is your hub now\. Laptop uses it\. The hub on Desktop is off\. Mini has no hub\.$/)).toBeVisible()
    await expect(await others(canvasElement)).toContain('MiniIts hub is offUse this hub')
  },
}

const ALL_OPEN = moves({
  computers: [DESKTOP, { ...LAPTOP, pausedAt: ago(9) }, MINI, STUDIO, computer('kitchen', 'Kitchen')], runs: RUNS,
  from: { state: 'blocked', reason: 'stuck', missing: [NEEDS_DEEP], jobs: ['board', 'prices'], teammates: 2 }, hubs: [{ ...OLD, guests: TEAM }, { ...NEW, accounts: [NEW_QWEN] }],
  entries: [entry('laptop', 'blocked', 'paused'), entry('mini', 'joining'), entry('kitchen', 'blocked', 'two_networks')],
})
export const EverythingOpen: Story = {
  ...ALL_OPEN,
  name: 'Moving the hub: every line at once',
  play: async ({ canvasElement }) => {
    const keeps = await part(canvasElement, 'What still keeps Desktop on')
    await expect(keeps.getAllByRole('listitem').map(item => words(item.querySelector('b')!))).toEqual([
      'DeepSeek isn’t on Studio', 'Laptop can’t change over', 'Mini hasn’t changed over', 'Kitchen can’t change over', '“Q3 board deck” and “Pricing page” still run through Desktop', '2 jobs of teammates still run through Desktop', 'Desktop didn’t turn off its hub',
    ])
    await expect(keeps.queryByText('You don’t have to do anything.')).toBeNull()
    await expect(mains(canvasElement)).toEqual(['See the accounts: DeepSeek isn’t on Studio'])
    await userEvent.click(keeps.getByRole('button', { name: 'See the accounts: DeepSeek isn’t on Studio' }))
    await expect(within(canvasElement).getByRole('heading', { name: 'What Desktop had' })).toHaveFocus()
    await userEvent.click(keeps.getByRole('button', { name: 'Try again: Desktop didn’t turn off its hub' }))
    await waitFor(() => expect(server.asked).toEqual([['again', 'desktop']]))
  },
}
export const EverythingOpenView: Story = { ...ALL_OPEN, name: 'Moving the hub: everything open', play: wholeButtons }
export const EverythingOpenPhone: Story = wholeOnPhone('everything-open-view', 'Moving the hub: everything open, on a phone', 390)
export const LongNames: Story = { ...moves({ computers: LONG, from: { missing: [NEEDS_DEEP], jobs: ['board'] }, hubs: [{ ...OLD, guests: TEAM }, { ...NEW, accounts: [NEW_QWEN] }], runs: RUNS }), name: 'Moving the hub: long names' }

export const LongNamesPhone: Story = wholeOnPhone('long-names', 'Moving the hub: long names on a phone, with whole headings')
export const LongNamesBack: Story = {
  ...moves({ computers: LONG, path: '/router/hub/desktop', from: { machine: 'studio', stays: true }, at: { machine: 'desktop' }, hubs: [{ ...OLD, callers: [] }, { ...NEW, callers: [caller('laptop')] }], entries: [entry('laptop', 'joining')] }),
  name: 'Moving the hub: long names on the way back',
}
export const LongNamesBackPhone: Story = wholeOnPhone('long-names-back', 'Moving the hub: long names on the way back, on a phone with whole headings')

export const TurnOffNow: Story = {
  ...moves({ from: { ...MOVING, jobs: ['board', 'prices'], teammates: 1 }, hubs: READY, entries: [entry('laptop', 'joined'), entry('mini', 'joining')], runs: RUNS }),
  name: 'Moving the hub: turn the old one off now',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Turn off now' }))
    const asks = await dialog('Turn off the hub on Desktop now?', 'alertdialog')
    await expect(asks.getByText('These jobs end: “Q3 board deck” and “Pricing page”.')).toBeVisible()
    await expect(asks.getByText('A job of a teammate ends.')).toBeVisible()
    await expect(asks.getByText('Mini has no hub until it’s back. Then it changes to Studio by itself.')).toBeVisible()
    await userEvent.click(asks.getByRole('button', { name: 'Turn off now' }))
    await waitFor(() => expect(server.asked).toEqual([['now']]))
    await waitFor(() => expect(within(canvasElement).queryByRole('button', { name: 'Turn off now' })).toBeNull())
  },
}

export const TurnOffFails: Story = {
  ...moves({ from: MOVING, hubs: READY, entries: [entry('laptop', 'joined'), entry('mini', 'joining')] }),
  name: 'Moving the hub: turning the old one off now does not work the first time',
  play: async ({ canvasElement }) => {
    const { planNow } = hubCalls
    hubCalls.planNow = async () => { throw new Error('no answer') }
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Turn off now' }))
    const asks = await dialog('Turn off the hub on Desktop now?', 'alertdialog')
    const yes = asks.getByRole('button', { name: 'Turn off now' })
    await userEvent.click(yes)
    await expect(await asks.findByRole('alert')).toHaveTextContent('Legan couldn’t ask for this. Try again.')
    await waitFor(() => expect(yes).toHaveFocus())
    hubCalls.planNow = planNow
    await userEvent.click(yes)
    await waitFor(() => expect(server.asked).toEqual([['now']]))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  },
}

export const TurnOffWhoLoses: Story = {
  ...moves({ from: MOVING, hubs: [{ ...OLD, callers: [caller('mini')], guests: TEAM, allowed: [{ id: 'a-tablet', name: 'Tablet' }] }, READY[1]!], entries: [entry('laptop', 'joined'), entry('mini', 'left_out', 'other_hub')] }),
  name: 'Moving the hub: who has no hub after turning it off now',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Turn off now' }))
    const asks = await dialog('Turn off the hub on Desktop now?', 'alertdialog')
    await expect(asks.getByText('Mini still uses Desktop and will have no hub.')).toBeVisible()
    await expect(asks.getByText('Maya and Tom use Desktop and will have no hub until they have a new code for Studio.')).toBeVisible()
    await expect(asks.getByText(`Tablet will have no hub, because its key works only on Desktop. ${NEW_KEY}`)).toBeVisible()
    await expect(asks.queryByText('Nothing uses it any more.')).toBeNull()
  },
}
const MANY_LOSE = moves({
  from: { ...BEFORE, accounts: PAIRS },
  hubs: [{ ...OLD, guests: [...TEAM, guest('g-ann', 'Ann'), guest('g-ben', 'Ben'), guest('g-ida', 'Ida')], allowed: ['Tablet', 'Kiosk', 'Printer room', 'Reception'].map(name => ({ id: `a-${name}`, name })) }, READY[1]!],
})
export const ManyLose: Story = {
  ...MANY_LOSE,
  name: 'Moving the hub: everyone who needs a new code or key is named',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Maya, Tom, Ann, Ben and Ida use Desktop and need a new code each for Studio.')).toBeVisible()
    await expect(c.getByText(/^Tablet, Kiosk, Printer room and Reception can use Desktop with a key of their own/)).toBeVisible()
  },
}
export const ManyLoseView: Story = { ...MANY_LOSE, name: 'Moving the hub: many need a new code or key' }
export const ManyLosePhone: Story = inFrame('pages-router-hub-move--many-lose-view', 390, 'Moving the hub: many need a new code or key, on a phone')
export const WentBackThenAway: Story = {
  ...moves({ computers: OLD_AWAY, from: { ...MOVING, state: 'waits' }, hubs: [{ ...OLD, callers: [caller('mini')] }, READY[1]!], entries: [entry('laptop', 'joined'), entry('mini', 'left_out', 'other_hub')] }),
  name: 'Moving the hub: a computer went back, then the old hub went away',
  play: async ({ canvasElement }) => {
    const open = await part(canvasElement, 'What is still open')
    await expect(open.getByText('Mini is set to use Desktop again')).toBeVisible()
    await userEvent.click(open.getByRole('button', { name: 'Leave it out: Mini is set to use Desktop again' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'studio', ['laptop'], ['mini']]]))
  },
}
export const NewHubPaused: Story = {
  ...moves({ computers: [DESKTOP, LAPTOP, MINI, { ...STUDIO, pausedAt: ago(9) }], from: { ...BEFORE, accounts: PAIRS }, at: { state: 'blocked', reason: 'paused' }, hubs: [OLD, { ...NEW, on: false, accounts: [NEW_DEEP, NEW_QWEN] }] }),
  name: 'Moving the hub: the new hub is paused',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('button', { name: 'Open Studio' })
    await expect(mains(canvasElement)).toEqual(['Open Studio'])
  },
}

export const StayOnOld: Story = {
  ...moves({ from: MOVING, hubs: READY, entries: [entry('laptop', 'joined'), entry('mini', 'joining')] }),
  name: 'Moving the hub: stay on the old one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Stay on Desktop' }))
    const asks = await dialog('Stay on Desktop?')
    await expect(asks.getByText('Laptop goes back to Desktop. Jobs that began on Studio end there first.')).toBeVisible()
    await userEvent.click(asks.getByRole('button', { name: 'Stay on Desktop' }))
    await waitFor(() => expect([getRoute().path, server.asked]).toEqual(['/router/hub/desktop', [['end']]]))
  },
}

export const GoingBack: Story = {
  ...moves({ path: '/router/hub/desktop', from: { machine: 'studio', stays: true }, at: { machine: 'desktop' }, hubs: [{ ...OLD, callers: [] }, { ...NEW, callers: [caller('laptop')] }], entries: [entry('laptop', 'joining')] }),
  name: 'Moving the hub: going back',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Going back to Desktop')
    const c = within(canvasElement)
    await expect(c.getByText('You don’t have to do anything.')).toBeVisible()
    await expect(await others(canvasElement)).toEqual(['LaptopGoing back…', 'StudioStays a hub of its own', 'MiniLeft outAdd'])
    await expect(c.queryByRole('button', { name: /^(?:Turn off now|Stay on|Leave it out)/ })).toBeNull()
  },
}

export const OldPage: Story = {
  ...moves({ path: '/router/hub/desktop', from: MOVING, hubs: READY }),
  name: 'Moving the hub: the page of the old one',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('You are moving to Studio.')).toBeVisible()
    await expect(mains(canvasElement)).toEqual(['See the move'])
    await expect(await others(canvasElement)).toEqual(['LaptopConnected', 'MiniOffline', 'StudioYour next hub'])
    await userEvent.click(c.getByRole('link', { name: 'See the move' }))
    await heading(canvasElement, 'Moving to Studio')
  },
}

const AFTER = [{ ...OLD, on: false, callers: [], guests: TEAM }, { ...NEW, callers: [caller('laptop'), caller('mini')], accounts: [NEW_DEEP, NEW_QWEN] }]
const AFTER_AWAY = [{ ...AFTER[0]!, on: true }, AFTER[1]!]
const ENDED = { ...MOVING, endedAt: ago(1) } as const
const JOINED = [entry('laptop', 'joined'), entry('mini', 'joined')]
export const Ended: Story = {
  ...moves({ from: { ...ENDED, state: 'off' }, hubs: AFTER, entries: JOINED }),
  name: 'Moving the hub: the end',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Studio')
    const c = within(canvasElement)
    await expect(c.getByText('Studio is your hub now. Laptop and Mini use it. The hub on Desktop is off.')).toBeVisible()
    await expect(c.getByText('Maya and Tom need a new code each for Studio.')).toBeVisible()
    await expect(c.getByText(/legan hub remove 'DeepSeek'/)).toBeVisible()
    await expect(mains(canvasElement)).toEqual(['Invite a teammate'])
    await userEvent.click(c.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(c.queryByText(/^Studio is your hub now/)).toBeNull())
    await expect(server.asked).toEqual([['end']])
    await heading(canvasElement, 'Studio')
  },
}
export const EndedView: Story = { ...moves({ from: { ...ENDED, state: 'off' }, hubs: AFTER, entries: JOINED }), name: 'Moving the hub: the note at the end' }
export const EndedPhone: Story = inFrame('pages-router-hub-move--ended-view', 390, 'Moving the hub: the end on a phone')
export const EndedOldAway: Story = {
  ...moves({ path: '/router/hub', computers: OLD_AWAY, from: { ...ENDED, state: 'waits' }, hubs: AFTER_AWAY, entries: JOINED }),
  name: 'Moving the hub: the end while the old one is away',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/Desktop turns off its hub by itself when it’s back\.$/)).toBeVisible()
    await expect(getRoute().path).toBe(ON_STUDIO)
  },
}
export const OldPageAway: Story = {
  ...moves({ path: '/router/hub/desktop', computers: OLD_AWAY, from: { ...ENDED, state: 'waits' }, hubs: AFTER_AWAY, entries: JOINED, asked: [{ id: 'r-off', machineId: 'desktop', action: 'hub_off', state: 'asked', reason: null, askedAt: ago(9), kept: true }] }),
  name: 'Moving the hub: the page of the old one while it’s away',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Desktop turns off its hub by itself when it’s back.')).toBeVisible()
    await expect(c.queryByText('Turning off…')).toBeNull()
  },
}
export const EndedTurnedOn: Story = {
  ...moves({ from: { ...ENDED, state: 'on', reason: 'turned_on_since' }, hubs: [{ ...AFTER[0]!, on: true }, AFTER[1]!], entries: JOINED }),
  name: 'Moving the hub: the old one was turned on again',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText(/The hub on Desktop was turned on again there, or somebody let in a teammate or a device there\. So it stays on\.$/)).toBeVisible() },
}
export const EndedLeftOut: Story = {
  ...moves({ from: { ...ENDED, state: 'off' }, hubs: [{ ...OLD, on: false, callers: [caller('mini')], guests: undefined, allowed: undefined }, { ...AFTER[1]!, callers: [caller('laptop')] }], entries: [entry('laptop', 'joined'), entry('mini', 'left_out', 'other_hub')] }),
  name: 'Moving the hub: the end, with a computer left out and an old hub that can’t name its teammates',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Studio is your hub now. Laptop uses it. The hub on Desktop is off. Mini has no hub.')).toBeVisible()
    await expect(c.getByText('Legan on Desktop is too old to say which teammates use its hub. Each of them needs a new code for Studio.')).toBeVisible()
    await expect(await others(canvasElement)).toContain('MiniIts hub is offUse this hub')
    await expect(mains(canvasElement)).toEqual(['Done'])
  },
}
export const EndedStillOn: Story = {
  ...moves({ from: { ...ENDED, state: 'blocked', reason: 'stuck' }, hubs: [{ ...AFTER[0]!, on: true, guests: [], allowed: [{ id: 'a-tablet', name: 'Tablet' }] }, AFTER[1]!], entries: JOINED }),
  name: 'Moving the hub: the end, and the old one didn’t turn off',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(/^An earlier hub on Desktop can’t be ended\./)).toBeVisible()
    await expect(c.getByText(`Tablet can use Desktop with a key of its own, and its key works only there. ${NEW_KEY}`)).toBeVisible()
    await expect(mains(canvasElement)).toEqual(['Done'])
    await userEvent.click(c.getByRole('button', { name: 'See the hub on Desktop' }))
    await heading(canvasElement, 'Desktop')
    await expect(c.getByText('You moved to Studio.')).toBeVisible()
  },
}
export const EndedCosts: Story = {
  ...moves({ from: { ...ENDED, ...COSTING, state: 'off' }, hubs: AFTER, entries: JOINED }),
  name: 'Moving the hub: a yes to a cost after the move',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await sayYes(canvasElement, 'What is still open')
    await expect(c.getByRole('button', { name: 'Done' })).toBeEnabled()
  },
}

const CLAUDE_ASKS = 'Claude Code can use “DeepSeek” on Studio'
const ASKING: Hub[] = [AFTER[0]!, { ...AFTER[1]!, accounts: [NEW_DEEP], asks: [{ agent: 'claude', accounts: [{ account: 'new-deep', label: 'DeepSeek' }], work: ['chat', 'document', 'message'] }] }]
export const KeptQuestion: Story = {
  ...moves({ from: { ...ENDED, ...COSTING, missing: [FOR_HUB], state: 'off' }, hubs: ASKING, entries: JOINED }),
  name: 'Moving the hub: the question about a cost stays after Done, and a yes ends it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const asks = await part(canvasElement, 'What can cost money')
    await expect(c.getAllByText(CLAUDE_ASKS)).toHaveLength(1)
    await expect(asks.getByText(/This is for work that names no account, also when Legan sends it to the hub by itself\./)).toBeVisible()
    await expect(c.queryByText('What is still open')).toBeNull()
    await userEvent.click(c.getByRole('button', { name: 'Done' }))
    await waitFor(() => expect(c.queryByText(/^Studio is your hub now/)).toBeNull())
    await expect(await asks.findByText(/This is for work that Legan sends to the hub by itself, also when you choose only the program or the computer for it\./)).toBeVisible()
    await expect(asks.getByText(/New work like this waits until you decide\. If you don’t want the cost, remove “DeepSeek” from the hub on Studio\.$/)).toBeVisible()
    await userEvent.click(asks.getByRole('button', { name: `Use DeepSeek: ${CLAUDE_ASKS}` }))
    await waitFor(() => expect(c.queryByText(CLAUDE_ASKS)).toBeNull())
    await expect(server.asked).toEqual([['end'], ['costs', 'studio', 'claude', { to: 'new-deep', paid: true }]])
  },
}
export const KeptView: Story = { ...moves({ from: null, hubs: ASKING }), name: 'Moving the hub: a question about a cost with no move', play: wholeButtons }
export const KeptPhone: Story = wholeOnPhone('kept-view', 'Moving the hub: a question about a cost with no move, on a phone', 390)
export const KeptTwo: Story = {
  ...moves({ from: null, hubs: [AFTER[0]!, { ...ASKING[1]!, on: false, accounts: [NEW_DEEP, SPARE], asks: [{ ...ASKING[1]!.asks![0]!, accounts: [NEW_DEEP, SPARE].map(({ id, label }) => ({ account: id, label })) }] }] }),
  name: 'Moving the hub: the question names every account that costs, also while the hub is off',
  play: async ({ canvasElement }) => {
    const asks = await part(canvasElement, 'What can cost money')
    await expect(asks.getByText('Claude Code can use “DeepSeek” and “DeepSeek 2” on Studio')).toBeVisible()
    await userEvent.click(asks.getByRole('button', { name: /^Use them: / }))
    await waitFor(() => expect(server.asked).toEqual([['costs', 'studio', 'claude', { to: 'new-deep', also: ['new-spare'], paid: true }]]))
  },
}
const CODEX: AgentAccount = { id: 'laptop:codex', machine: 'laptop', agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'ann@kestrel.example', source: 'codex/laptop', state: 'ready', connectedAt: ago(900), checkedAt: ago(2), expiresAt: null }
export const KeptOther: Story = {
  ...moves({ from: null, computers: [DESKTOP, { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'codex', name: 'Codex', version: '0.90.0', model: null }] }, MINI, STUDIO], hubs: ASKING, signIns: [CODEX] }),
  name: 'Moving the hub: another account is there for work that would cost money',
  play: async ({ canvasElement }) => {
    const asks = await part(canvasElement, 'What can cost money')
    await expect(asks.getByText(/If you don’t want the cost, choose another account for .+\. Or remove “DeepSeek” from the hub on Studio\. Legan asks again only when work like this needs “DeepSeek”\.$/)).toBeVisible()
    await userEvent.click(asks.getByRole('button', { name: `Choose another account: ${CLAUDE_ASKS}` }))
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await expect(server.asked).toEqual([])
  },
}
export const EndedStillSet: Story = {
  ...moves({ from: { ...ENDED, state: 'off' }, hubs: AFTER, entries: JOINED, routes: { document: { agent: 'claude', source: 'claude/hub/desktop', model: null }, message: { agent: 'claude', source: 'claude/hub/studio', model: null } } }),
  name: 'Moving the hub: the end names the work that is still set to the old hub',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const open = await part(canvasElement, 'What is still open')
    const says = '“Documents and decks” is still set to the hub on Desktop'
    await expect(open.getByText(says)).toBeVisible()
    await expect(open.getByText('The hub on Desktop is off. New work of this kind goes to another account once you choose one. A job that already waits has to be sent again, with “Send to another account” if it’s there.')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Done' })).toBeEnabled()
    await userEvent.click(open.getByRole('button', { name: `Choose another account: ${says}` }))
    await waitFor(() => expect(getRoute().path).toBe('/router'))
    await expect(server.asked).toEqual([])
  },
}
export const KeptDisconnected: Story = {
  ...moves({ from: null, hubs: ASKING, signIns: [{ ...CODEX, id: 'laptop:claude', agent: 'claude', method: 'claude.ai', source: 'claude/laptop', state: 'disconnected' }] }),
  name: 'Moving the hub: a disconnected account is no way out of a cost',
  play: async ({ canvasElement }) => {
    const asks = await part(canvasElement, 'What can cost money')
    await expect(asks.getByText(/If you don’t want the cost, remove “DeepSeek” from the hub on Studio\.$/)).toBeVisible()
    await expect(asks.queryByRole('button', { name: /^Choose another account/ })).toBeNull()
  },
}

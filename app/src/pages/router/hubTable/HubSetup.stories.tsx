import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, HeldAccount, Hub, HubAccount, HubCaller, HubPlan, HubRefusalReason, OnTimes, StaysOn } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { update } from '../../../lib/store.ts'
import { inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'
import { FINE, linesWhole } from './testing/hubDay.ts'
import { LEAD } from './HubChoose.tsx'
import { HubTable } from './HubTable.tsx'
import { entry, ownPlan, planMoves, planOf, planServer } from './planStory.ts'
import { useRoom } from './room.ts'
import { tableOf } from './tableFacts.ts'
import { tableLayout } from './tableLayout.ts'
import './hubTable.css'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-setup', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const ago = (minutes: number) => new Date(Date.parse(STORY_NOW) - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const LINUX = { os: 'Ubuntu 24.04' }
const AWAY = { status: 'offline', lastSeenAt: ago(620) } as const
const DESKTOP = computer('desktop', 'Desktop', LINUX)
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio', { os: 'Debian 13' })
const MINI = computer('mini', 'Mini', AWAY)
const TRAVEL = computer('travel', 'Travel', { os: 'Windows 11' })
const FOUR = [DESKTOP, LAPTOP, STUDIO, MINI]
const NINE = [...FOUR, TRAVEL, computer('kitchen', 'Kitchen'), computer('garage', 'Garage', LINUX), computer('spare', 'Spare', AWAY), computer('office', 'Office', LINUX), computer('van', 'Van')]
const LONG = [
  computer('desktop', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', LINUX), computer('laptop', 'Design team laptop for the winter catalogue and the spring collection'),
  computer('studio', 'Studio on the second floor, next to the window that never closes', LINUX), computer('mini', 'Mini behind the big screen in the meeting room with the round table', AWAY),
]

const caller = (machine: string, more: Partial<HubCaller> = {}): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null, ...more })
const refused = (machine: string, reason: HubRefusalReason) => caller(machine, { state: 'refused', refusal: { by: 'hub', reason } })
const key = (id: string, label: string, more: Partial<HubAccount> = {}): HubAccount => ({ id, label, kind: 'key', form: 'anthropic', on: true, ...more })
const ONE_KEY = [key('deepseek', 'DeepSeek')]
const SEVEN = [...ONE_KEY, key('claude', 'Claude key'), key('qwen', 'Qwen 3', { kind: 'local' }), key('gpt', 'GPT key', { form: 'responses' }), key('old', 'Old key', { on: false }), key('glm', 'GLM'), key('kimi', 'Kimi')]
const hubOn = (callers: HubCaller[] = [], accounts: HubAccount[] = [], more: Partial<Hub> = {}): Hub => ({ id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers, accounts, ...more })

const NOTHING: Partial<Calls> = { ...planServer().calls, open: async () => true, accounts: async () => ({ accounts: [], shares: false }), onTimes: async () => null, hours: async () => null, staysOn: async () => null, usage: async () => null }
const calling = (stubs: Partial<Calls>) => () => {
  const before = { ...hubCalls }
  Object.assign(hubCalls, stubs)
  return () => { Object.assign(hubCalls, before) }
}
type Shows = { path?: string; plan?: HubPlan | null; hubs?: Hub[]; calls?: Partial<Calls> }
const CHOOSE = '/router/hub'
const ON_DESKTOP = '/router/hub/desktop'
const shows = (computers: Computer[], { path = CHOOSE, plan = null, hubs = [], calls = {} }: Shows = {}) =>
  page(path, { setup: () => update({ computers, hubs, hubPlans: plan ? [ownPlan(plan)] : [], hubUses: [], agentAccounts: [], agentRuns: [] }), now: atClock(STORY_NOW), beforeEach: calling({ ...NOTHING, ...calls }) })
const TURNING = { path: ON_DESKTOP, plan: planOf([entry('laptop', 'joining'), entry('studio', 'joining'), entry('mini', 'joining')]) }
const table = (computers: Computer[], hub: Hub, calls: Partial<Calls> = {}) => shows(computers, { path: ON_DESKTOP, hubs: [hub], calls })

const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const words = (element: Element) => element.textContent.replace(/\s+/g, ' ').trim()
const list = async (canvasElement: HTMLElement, name: string) => [...(await within(canvasElement).findByRole('list', { name })).children].map(words)
const put = (more: (hub: Hub) => Partial<Hub>) => update(s => ({ hubs: s.hubs!.map(hub => ({ ...hub, ...more(hub) })) }))

export const Choose: Story = {
  ...shows(FOUR),
  name: 'Choosing the computer that becomes the hub',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    const c = within(canvasElement)
    await expect(c.getAllByRole('radio').map(radio => words(radio.closest('label')!))).toEqual(['DesktopOnline', 'LaptopOnline', 'StudioOnline', 'MiniOffline'])
    await expect(c.getByRole('radio', { name: /Desktop/ })).toBeChecked()
    await userEvent.click(c.getByRole('radio', { name: /Laptop/ }))
    await userEvent.keyboard('{ArrowRight}')
    await expect(c.getByRole('radio', { name: /Studio/ })).toBeChecked()
    await c.findByText('Desktop, Laptop and Mini will use it.')
    await userEvent.click(c.getByRole('button', { name: 'Make Studio the hub' }))
    await heading(canvasElement, 'Turn on the hub on Studio')
    await expect(getRoute().path).toBe('/router/hub/studio')
    await userEvent.click(c.getByRole('button', { name: 'Choose another computer' }))
    await heading(canvasElement, LEAD.title)
  },
}
export const ChooseDark: Story = { ...shows(FOUR), globals: { theme: 'dark' } }
export const ChooseNone: Story = {
  ...shows([]),
  name: 'Without a computer it offers to add one',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByText('Add a computer first')
    await userEvent.click(within(within(canvasElement).getByRole('main')).getByRole('button', { name: 'Add computer' }))
    await waitFor(() => expect(screen.getByRole('dialog')).toBeVisible())
  },
}
export const ChooseOne: Story = shows([DESKTOP])
export const ChooseWindowsOnly: Story = {
  ...shows([TRAVEL]),
  name: 'A Windows computer stands dimmed with its reason',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    await expect(within(canvasElement).getByRole('radio', { name: /Travel/ })).toBeDisabled()
    await expect(within(canvasElement).getByRole('button', { name: 'Make it the hub' })).toHaveAttribute('aria-disabled', 'true')
  },
}
export const ChooseMany: Story = {
  ...shows(NINE),
  name: 'With ten computers the rest are behind one place',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    const c = within(canvasElement)
    await expect(c.getAllByRole('radio')).toHaveLength(5)
    await userEvent.click(c.getByRole('button', { name: 'Show 5 more computers' }))
    await userEvent.click(await screen.findByRole('button', { name: 'Choose Van' }))
    await expect(await c.findByRole('radio', { name: /Van/ })).toBeChecked()
    await expect(c.getAllByRole('radio')).toHaveLength(5)
  },
}
export const ChooseLongNames: Story = shows(LONG)
export const ChoosePhone: Story = inFrame('pages-router-hub-setup--choose-dark', 390, 'Choosing on a phone')

export const SignIn: Story = {
  ...shows(FOUR, TURNING),
  name: 'Turning the hub on, and the page goes on by itself',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Turn on the hub on Desktop')
    const c = within(canvasElement)
    await expect(c.getByText('Turning on the hub')).toBeVisible()
    await expect(c.getByText('Laptop, Studio and Mini join by themselves.')).toBeVisible()
    await expect(c.getByText(/can read every prompt sent through it/)).toBeVisible()
    update({ hubs: [hubOn()] })
    planMoves({ hub: { machine: 'desktop', state: 'on', reason: null } })
    await heading(canvasElement, 'Desktop')
    await expect(c.getByText('1 of 3 done')).toBeVisible()
  },
}
export const SignInView: Story = { ...shows(FOUR, TURNING), name: 'Turning the hub on' }
export const SignInDark: Story = { ...shows(FOUR, TURNING), globals: { theme: 'dark' } }
export const SignInLongName: Story = shows(LONG, TURNING)
export const SignInPhone: Story = inFrame('pages-router-hub-setup--sign-in-view', 390, 'Turning the hub on, on a phone')

const joins: Calls['use'] = async machine => {
  setTimeout(() => put(hub => ({ callers: [...hub.callers.filter(one => one.machine !== machine), caller(machine)] })), 50)
  return `join-${machine}`
}
export const FirstDay: Story = {
  ...table(FOUR, hubOn(), { use: joins }),
  name: 'A new hub: one press for each computer brings it in',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect(await list(canvasElement, 'Your other computers')).toEqual(['LaptopApprove', 'StudioApprove', 'MiniApprove'])
    await userEvent.click(c.getByRole('button', { name: 'Approve: Studio' }))
    await waitFor(async () => expect(await list(canvasElement, 'Your other computers')).toEqual(['StudioConnected', 'LaptopApprove', 'MiniApprove']))
    await userEvent.click(c.getByRole('button', { name: 'Approve Laptop' }))
    await waitFor(async () => expect(await list(canvasElement, 'Your other computers')).toEqual(['LaptopConnected', 'StudioConnected', 'MiniApprove']))
    await expect(c.queryByText(/can use .* now/)).toBeNull()
    put(() => ({ accounts: ONE_KEY }))
    await expect(await c.findByText('Laptop and Studio can use DeepSeek now.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Open the hub' }))
    await expect(await c.findByRole('heading', { name: 'Going through the hub' })).toBeVisible()
  },
}
export const KeepsFocus: Story = {
  ...table(FOUR, hubOn(), { use: async machine => `join-${machine}` }),
  name: 'After an approval the focus stays with what takes the button’s place',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    c.getByRole('button', { name: 'Approve: Studio' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(words(document.activeElement!)).toBe('StudioJoining…'))
    put(() => ({ callers: [caller('studio')] }))
    await waitFor(() => expect(words(document.activeElement!)).toBe('StudioConnected'))
    c.getByRole('button', { name: 'Approve Laptop' }).focus()
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(document.activeElement).toBe(c.getByRole('button', { name: 'Approve Mini' })))
    await userEvent.keyboard('{Enter}')
    await waitFor(() => expect(words(document.activeElement!)).toMatch(/^Bring in your other computers/))
  },
}
export const FirstDayView: Story = { ...table(FOUR, hubOn()), name: 'A new hub' }
export const FirstDayDark: Story = { ...table(FOUR, hubOn()), globals: { theme: 'dark' } }
export const NoOtherComputer: Story = { ...table([DESKTOP], hubOn([], ONE_KEY)), name: 'A hub without another computer' }
export const OneOther: Story = { ...table([DESKTOP, LAPTOP], hubOn([caller('laptop')], ONE_KEY)), name: 'One computer and one account' }
export const Three: Story = table(FOUR, hubOn([caller('laptop'), caller('studio'), caller('mini')], SEVEN.slice(0, 3)))
export const ThreeDark: Story = { ...table(FOUR, hubOn([caller('laptop'), caller('studio'), caller('mini')], SEVEN.slice(0, 3))), globals: { theme: 'dark' } }
export const Five: Story = table(NINE.slice(0, 6), hubOn([caller('laptop'), caller('studio')], ONE_KEY))
export const Many: Story = {
  ...table(NINE, hubOn([caller('laptop'), caller('studio'), caller('garage')], SEVEN)),
  name: 'Nine other computers and seven accounts',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect((await list(canvasElement, 'Your other computers')).at(-1)).toBe('+44 more')
    await userEvent.click(c.getByRole('button', { name: 'Show 4 more computers' }))
    const all = within(await screen.findByRole('dialog', { name: 'Your other computers' }))
    await waitFor(() => expect(all.getByText('Runs Windows. Legan can’t send its work through a hub yet.')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await userEvent.click(c.getByRole('button', { name: 'Show 2 more accounts' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'AI accounts on Desktop' })).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  },
}
export const LongNames: Story = table(LONG, hubOn([caller('laptop')], [key('long', 'The key for the winter catalogue, only until the end of the season')]))
export const TurnedAway: Story = {
  ...table([DESKTOP, LAPTOP, STUDIO, TRAVEL], hubOn([refused('laptop', 'other_user')]), { use: async () => { throw new ApiError({ code: 'computer_too_old', message: 'Update Legan there.', status: 409 }) } }),
  name: 'Computers that can’t take part stand with their reason',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Approve: Studio' }))
    await waitFor(async () => expect(await list(canvasElement, 'Your other computers')).toEqual(['LaptopOther Tailscale networkTry again', 'StudioLegan is too old', 'TravelRuns Windows']))
    await linesWhole(document)
  },
}
export const Asleep: Story = { ...table([{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO], hubOn([caller('laptop'), caller('studio')], ONE_KEY)), name: 'The hub’s computer is asleep' }
export const TablePhone: Story = inFrame('pages-router-hub-setup--three', 390, 'The table on a phone')
export const ManyPhone: Story = inFrame('pages-router-hub-setup--many', 390, 'Nine computers on a phone')

export const NotOpen: Story = {
  ...shows(FOUR, { calls: { open: async () => false } }),
  name: 'A workspace without hubs is told so',
  play: async ({ canvasElement }) => { await expect(await within(canvasElement).findByText('Hubs aren’t open for this workspace')).toBeVisible() },
}
const YES = { state: 'yes', why: null, fix: null } as const
const MAC_STAYS: StaysOn = { sleep: { state: 'no', why: 'without_hub', fix: null }, restart: YES, power: YES, battery: true, signIn: YES, signInEndsAt: null, sleptAt: null, changes: true }
export const TurnOnMac: Story = {
  ...shows([LAPTOP], { calls: { staysOn: async () => MAC_STAYS } }),
  name: 'Before a Mac becomes the hub, the page says once that it is asked to stay awake',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    await expect(await within(canvasElement).findByText(/While the hub is on, Legan asks the Mac to stay awake on mains power\./)).toBeVisible()
    await expect(canvasElement.textContent?.match(/asks the Mac to stay awake/g)).toHaveLength(1)
  },
}
const joined = (path: string): Story => ({
  ...page(path, { setup: () => update(s => ({ computers: FOUR, hubs: [hubOn()], hubUses: [], agentAccounts: [], agentRuns: [], workspace: { ...s.workspace, role: 'Member', isShared: true } })), now: atClock(STORY_NOW), beforeEach: calling(NOTHING) }),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('A hub belongs to your own workspace')).toBeVisible()
    await expect(c.getByRole('link', { name: 'Back to Router' })).toBeVisible()
    await expect(c.queryByRole('radio')).toBeNull()
  },
})
export const JoinedWorkspace: Story = { ...joined(CHOOSE), name: 'In a workspace of someone else the page says where a hub belongs' }
export const JoinedWorkspaceHub: Story = { ...joined(ON_DESKTOP), name: 'A hub’s address in a workspace of someone else says the same' }
export const CantCheck: Story = {
  ...shows(FOUR, { calls: { open: async () => { throw new Error('away') } } }),
  name: 'A first request that failed is said, and can be tried again',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Couldn’t open this page')).toBeVisible()
    Object.assign(hubCalls, { open: async () => true })
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await heading(canvasElement, LEAD.title)
  },
}
export const HasOne: Story = {
  ...shows(FOUR, { hubs: [hubOn()] }),
  name: 'With a hub the address leads to its screen',
  play: async () => { await waitFor(() => expect(getRoute().path).toBe('/router/hub/desktop')) },
}

const WEEK: Record<string, OnTimes> = {
  desktop: { since: ago(20_000), computer: [{ from: ago(20_000), to: null, ended: null }], hub: [] },
  studio: { since: ago(20_000), computer: [{ from: ago(20_000), to: ago(5400), ended: 'not_running' }, { from: ago(5000), to: null, ended: null }], hub: [] },
  laptop: { since: ago(20_000), computer: Array.from({ length: 13 }, (_, i) => ({ from: ago(1440 * (13 - i) + 60), to: i === 12 ? null : ago(1440 * (13 - i) - 480), ended: i === 12 ? null : 'asleep' as const })), hub: [] },
}
const byWeek: Calls['onTimes'] = async id => WEEK[id] ?? null
const AMOUNTS: HeldAccount[] = [
  { id: 'claude', kind: 'subscription', agent: 'claude', name: 'Claude', plan: 'max', who: null, alsoOn: [], renews: 'sign_in', source: 'claude', state: 'ready', windows: [{ name: 'Week', leftPercent: 62, resetsAt: ago(-3000), reportedAt: ago(20) }] },
  { id: 'chatgpt', kind: 'subscription', agent: 'codex', name: 'ChatGPT', plan: 'pro', who: null, alsoOn: [], renews: 'sign_in', source: 'chatgpt', state: 'limit', windows: [{ name: 'Five hours', leftPercent: 0, resetsAt: ago(-120), reportedAt: ago(5) }] },
  { id: 'deepseek', kind: 'key', agent: 'claude', name: 'DeepSeek', who: null, plan: null, alsoOn: [], renews: 'sign_in', source: null, state: 'ready', windows: [] }, { id: 'ended', kind: 'subscription', agent: 'claude', name: 'Old Claude', who: null, plan: 'pro', alsoOn: [], renews: 'sign_in', source: 'ended', state: 'ended', windows: [] },
  { id: 'low', kind: 'subscription', agent: 'codex', name: 'Second ChatGPT', plan: 'plus', who: null, alsoOn: [], renews: 'sign_in', source: 'low', state: 'ready', windows: [{ name: 'Week', leftPercent: 9, resetsAt: ago(-900), reportedAt: ago(90) }] },
]

const byFacts: Calls['staysOn'] = async id => id === 'desktop' ? FINE : id === 'laptop' ? { ...FINE, sleep: { state: 'no', why: 'without_hub', fix: null }, battery: true } : null

export const ChooseWithWeeks: Story = {
  ...shows([LAPTOP, STUDIO, DESKTOP, TRAVEL], { calls: { onTimes: byWeek, staysOn: byFacts } }),
  name: 'Choosing by the last week',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('radio', { name: /Desktop\s*On all week/ })).toBeChecked()
    await expect(c.getByText('Desktop was on for the whole week. It’s set to stay awake when nobody uses it.')).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: /^Laptop/ }))
    await expect(await c.findByText(/While the hub is on, Legan asks the Mac to stay awake on mains power\. Keep the lid open/)).toBeVisible()
    await userEvent.click(c.getByRole('radio', { name: /^Studio/ }))
    await expect(await c.findByText(/Legan can’t tell if it sleeps when nobody uses it, or if it runs on mains power\.$/)).toBeVisible()
  },
}
export const ChooseWithWeeksDark: Story = { ...shows([LAPTOP, STUDIO, DESKTOP, TRAVEL], { calls: { onTimes: byWeek, staysOn: byFacts } }), globals: { theme: 'dark' } }

function WithAmounts() {
  const [ref, room] = useRoom()
  const hub = hubOn([caller('laptop'), caller('studio')])
  const shown = tableOf({ hub, hubs: [hub], computers: FOUR, held: AMOUNTS, used: { deepseek: { tokens: 1_240_000, requests: 455 } }, now: new Date() })
  const small = !!room && tableLayout({ room, hub: 'tower', joined: 2, waiting: 1, tiles: 6, news: false, reasons: false }).small
  return (
    <main ref={ref} className="hubt" style={{ height: '100dvh' }}>
      {room && <div className="hubt-top" data-small={small || undefined}><HubTable table={shown} room={room} news={false} on main={null} does={{ act: () => {}, blocked: undefined, more: () => {}, open: () => {}, see: () => {}, add: () => {} }} flows={[]} lit={null} onLit={() => {}} picked={null} /></div>}
    </main>
  )
}
export const Amounts: Story = { render: () => <WithAmounts />, beforeEach: atClock(STORY_NOW), name: 'Accounts with what is left of them' }
export const AmountsDark: Story = { render: () => <WithAmounts />, beforeEach: atClock(STORY_NOW), globals: { theme: 'dark' } }

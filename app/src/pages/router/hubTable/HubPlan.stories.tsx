import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Hub, HubCaller, HubPlan, HubPlanComputer, HubPlanHub, HubUse } from '../../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../../design-system/testing/clock.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { getRoute } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { hubCalls } from '../hubCalls.ts'
import { LEAD } from './HubChoose.tsx'
import { entry, ownPlan, planGone, planMoves, planOf, planServer, type PlanServer } from './planStory.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-plan', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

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
const KITCHEN = computer('kitchen', 'Kitchen', { pausedAt: ago(90) })
const FOUR = [DESKTOP, LAPTOP, STUDIO, MINI]
const LONG = [
  computer('desktop', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces', LINUX), computer('laptop', 'Design team laptop for the winter catalogue and the spring collection'),
  computer('studio', 'Studio on the second floor, next to the window that never closes', LINUX), computer('mini', 'Mini behind the big screen in the meeting room with the round table', AWAY),
]
const REASONS = [DESKTOP, TRAVEL, KITCHEN, computer('garage', 'Garage', LINUX), computer('office', 'Office', LINUX), computer('spare', 'Spare', LINUX), computer('van', 'Van')]
const EVERY_REASON = [entry('travel', 'left_out', 'windows'), entry('kitchen', 'left_out', 'paused'), entry('garage', 'left_out', 'too_old'), entry('office', 'left_out', 'other_hub'), entry('spare', 'left_out', 'teammates_hub'), entry('van', 'left_out', 'removed')]
const LENT: HubUse = { id: 'use-spare', machine: 'spare', mark: 'hub-of-an', name: 'An', state: 'answers', forms: [{ form: 'anthropic', kind: 'key' }], limited: null }

const TWO_APPROVALS = [entry('laptop', 'needs_approval'), entry('studio', 'needs_approval'), entry('mini', 'joining')]

const caller = (machine: string): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null })
const HUB: Hub = { id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, callers: [], accounts: [] }

const NOTHING: Partial<Calls> = { open: async () => true, accounts: async () => ({ accounts: [], shares: false }), onTimes: async () => null, hours: async () => null, staysOn: async () => null, usage: async () => null }

type Shows = { path?: string; plan?: HubPlan | null; hubs?: Hub[]; uses?: HubUse[]; known?: HubPlanComputer[]; hub?: Omit<HubPlanHub, 'machine'>; calls?: Partial<Calls>; behaves?: Partial<Pick<PlanServer, 'over' | 'recordMs'>> }
let server = planServer()
const CHOOSE = '/router/hub'
const ON_DESKTOP = '/router/hub/desktop'
const shows = (computers: Computer[], { path = CHOOSE, plan = null, hubs = [], uses = [], known, hub, calls = {}, behaves }: Shows = {}) => page(path, {
  setup: () => update({ computers, hubs, hubPlans: plan ? [ownPlan(plan)] : [], hubUses: uses, agentAccounts: [], agentRuns: [] }),
  now: atClock(STORY_NOW),
  beforeEach: () => {
    const before = { ...hubCalls }
    server = Object.assign(planServer(known, hub), behaves)
    Object.assign(hubCalls, { ...NOTHING, ...server.calls, ...calls })
    return () => { Object.assign(hubCalls, before) }
  },
})
const first = (hub: Partial<HubPlanHub>, computers: Computer[] = FOUR, more: Shows = {}) => shows(computers, { path: ON_DESKTOP, plan: planOf([entry('laptop', 'needs_approval'), entry('studio', 'joining'), entry('mini', 'joining')], hub), ...more })
const table = (entries: HubPlanComputer[], computers: Computer[] = FOUR, more: Shows & { on?: Partial<Hub> } = {}) => shows(computers, { path: ON_DESKTOP, plan: planOf(entries, { state: 'on' }), hubs: [{ ...HUB, ...more.on }], ...more })

const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const words = (element: Element) => element.textContent.replace(/\s+/g, ' ').trim()
const others = async (canvasElement: HTMLElement) => [...(await within(canvasElement).findByRole('list', { name: 'Your other computers' })).children].map(words)
const step = async (canvasElement: HTMLElement, title: string) => within(await waitFor(() => {
  const here = canvasElement.querySelector<HTMLElement>('[data-part="tailscale:desktop"]')
  if (!here?.textContent.includes(title)) throw new Error(`no step “${title}” yet`)
  return here
}))
const mains = (canvasElement: HTMLElement) => [...canvasElement.querySelectorAll('.hubt .btn.primary')].map(button => button.getAttribute('aria-label') ?? words(button))

export const PickOnce: Story = {
  ...shows(FOUR, { known: [entry('studio', 'needs_approval')] }),
  name: 'One choice, and the page goes on to a working hub',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    const c = within(canvasElement)
    await expect(await c.findByText('Laptop, Studio and Mini will use it.')).toBeVisible()
    await expect(c.getByText(/^Whoever controls Desktop can read every prompt sent through it\. .*for work you need a paid one\.$/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Make Desktop the hub' }))
    await heading(canvasElement, 'Turn on the hub on Desktop')
    await expect([getRoute().path, server.asked]).toEqual([ON_DESKTOP, [['plan', 'desktop', ['laptop', 'studio', 'mini']]]])
    await step(canvasElement, 'Turning on the hub')
    await expect(c.getByText('Laptop and Mini join by themselves. Studio needs you after that.')).toBeVisible()
    await expect(mains(canvasElement)).toEqual([])
    update({ hubs: [HUB] })
    planMoves({ hub: { machine: 'desktop', state: 'on', reason: null } })
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['LaptopJoining…', 'StudioApprove', 'MiniJoins when it’s back'])
    update({ hubs: [{ ...HUB, callers: [caller('laptop'), caller('studio')] }] })
    planMoves({ computers: [entry('laptop', 'joined'), entry('studio', 'joined'), entry('mini', 'joining')] })
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['LaptopConnected', 'StudioConnected', 'MiniJoins when it’s back']))
    await expect(c.getByText('2 of 3 done')).toBeVisible()
    await expect(within(c.getByRole('region', { name: 'Finish setting up' })).getByRole('button', { name: 'Add AI account' })).toBeVisible()
  },
}

export const AnswerFirst: Story = {
  ...shows(FOUR, { behaves: { recordMs: 300 } }),
  name: 'The answer comes before the record, and the page stays at the next step',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Make Desktop the hub' }))
    await step(canvasElement, 'Turning on the hub')
    await expect([getRoute().path, getState().hubPlans]).toEqual([ON_DESKTOP, []])
    await waitFor(() => expect(getState().hubPlans).toHaveLength(1))
    await step(canvasElement, 'Turning on the hub')
    await expect(getRoute().path).toBe(ON_DESKTOP)
  },
}

export const MadeOnItsPage: Story = {
  ...shows(FOUR, { path: ON_DESKTOP, behaves: { recordMs: 300 } }),
  name: 'The choice on the page of that computer goes on too',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, LEAD.title)
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Make Desktop the hub' }))
    await step(canvasElement, 'Turning on the hub')
    await waitFor(() => expect(getState().hubPlans).toHaveLength(1))
    await step(canvasElement, 'Turning on the hub')
  },
}

export const LeaveOneOut: Story = {
  ...shows([...FOUR, TRAVEL, KITCHEN], { known: [entry('studio', 'needs_approval'), entry('kitchen', 'left_out', 'paused')] }),
  name: 'The person sees who joins and why, and leaves one out',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Laptop, Studio and Mini will use it. Travel runs Windows and Kitchen is paused, so they stay out for now.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Choose computers' }))
    const all = within(await screen.findByRole('dialog', { name: 'Computers that use the hub on Desktop' }))
    await waitFor(() => expect(all.getByText('Needs your approval in Tailscale')).toBeVisible())
    await waitFor(() => expect(all.getByText('Legan is paused on Kitchen. Resume it, and Kitchen joins by itself.')).toBeVisible())
    await userEvent.click(all.getByRole('checkbox', { name: 'Laptop uses the hub' }))
    await userEvent.click(all.getByRole('button', { name: 'Done' }))
    await expect(await c.findByText(/You left out Laptop\.$/)).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Make Desktop the hub' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'desktop', ['studio', 'mini', 'travel', 'kitchen'], ['laptop']]]))
  },
}
export const LeaveOneOutView: Story = { ...shows([...FOUR, TRAVEL, KITCHEN], { known: [entry('kitchen', 'left_out', 'paused')] }), name: 'Choosing, with two computers that can’t join' }
export const AllStayOut: Story = {
  ...shows(REASONS, { known: EVERY_REASON, uses: [LENT] }),
  name: 'No other computer can join, each for its own reason',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('No other computer will use it yet. 5 others stay out, each for its own reason. You left out Van.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Choose computers' }))
    const all = within(await screen.findByRole('dialog'))
    await expect(all.getAllByRole('checkbox')).toEqual([all.getByRole('checkbox', { name: 'Van uses the hub' })])
    await waitFor(() => expect(all.getByText('Office uses another of your hubs. This hub would replace it.')).toBeVisible())
  },
}

export const CheckFailed: Story = {
  ...shows(FOUR),
  name: 'The other computers couldn’t be checked, and one press tries again',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const works = hubCalls.before
    Object.assign(hubCalls, { before: async () => { throw new Error('away') } })
    await userEvent.click(await c.findByRole('radio', { name: /Laptop/ }))
    await expect(await c.findByRole('alert')).toHaveTextContent('Legan couldn’t check your other computers. Try again.')
    await expect(c.getByRole('button', { name: 'Make Laptop the hub' })).toHaveAttribute('aria-disabled', 'true')
    Object.assign(hubCalls, { before: works })
    await userEvent.click(c.getByRole('button', { name: 'Try again' }))
    await expect(await c.findByText('Desktop, Studio and Mini will use it.')).toBeVisible()
  },
}
export const PressFailed: Story = {
  ...shows(FOUR, { calls: { plan: async () => { throw new Error('away') } } }),
  name: 'The choice couldn’t be saved, and the page stays',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Laptop, Studio and Mini will use it.')
    await userEvent.click(c.getByRole('button', { name: 'Make Desktop the hub' }))
    await expect(await c.findByRole('alert')).toHaveTextContent('Legan couldn’t make Desktop the hub. Try again.')
    await expect(getRoute().path).toBe(CHOOSE)
  },
}

export const GoesOn: Story = {
  ...first({ state: 'turning_on' }, FOUR, { path: CHOOSE }),
  name: 'After a reload, and on another device, the page opens at the same step',
  play: async ({ canvasElement }) => {
    await step(canvasElement, 'Turning on the hub')
    await expect(getRoute().path).toBe(ON_DESKTOP)
  },
}
export const HubAway: Story = {
  ...first({ state: 'turning_on' }, [{ ...DESKTOP, ...AWAY }, LAPTOP, STUDIO]),
  name: 'The hub’s computer is away before the hub is on',
  play: async ({ canvasElement }) => { await step(canvasElement, 'Waiting for Desktop') },
}
export const HubPaused: Story = {
  ...first({ state: 'blocked', reason: 'paused' }, [{ ...DESKTOP, pausedAt: ago(5) }, LAPTOP, STUDIO]),
  name: 'Legan is paused on the hub’s computer',
  play: async ({ canvasElement }) => {
    await userEvent.click((await step(canvasElement, 'Legan is paused on Desktop')).getByRole('link', { name: 'Open Desktop' }))
    await waitFor(() => expect(getRoute().path).toBe('/router/computer/desktop'))
  },
}
export const HubTooOld: Story = {
  ...first({ state: 'blocked', reason: 'too_old' }),
  name: 'Legan on the hub’s computer is too old, and the command is there',
  play: async ({ canvasElement }) => { await expect((await step(canvasElement, 'Run this on Desktop')).getByText('~/.legan/bin/legan hub on')).toBeVisible() },
}
export const HubBlocksIncoming: Story = { ...first({ state: 'blocked', reason: 'blocks_incoming' }), name: 'Tailscale on the hub’s computer lets nobody in' }
export const HubBlocked: Story = {
  ...first({ state: 'blocked', reason: 'port_taken' }),
  name: 'The hub couldn’t start, and one press tries again',
  play: async ({ canvasElement }) => {
    const here = await step(canvasElement, 'The hub isn’t ready yet')
    await expect(here.getByRole('alert')).toHaveTextContent('another program on Desktop uses its port')
    await expect(mains(canvasElement)).toEqual(['Try again'])
    await userEvent.click(here.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(server.asked).toEqual([['again', 'desktop']]))
  },
}
export const HubBlockedDark: Story = { ...first({ state: 'blocked', reason: 'port_taken' }), name: 'The hub couldn’t start, dark', globals: { theme: 'dark' } }
export const HubSetToOff: Story = {
  ...first({ state: 'off' }),
  name: 'The person turned the hub off in the middle, and one press goes on',
  play: async ({ canvasElement }) => {
    await userEvent.click((await step(canvasElement, 'so nothing goes on by itself')).getByRole('button', { name: 'Turn on' }))
    await waitFor(() => expect(server.asked).toEqual([['again', 'desktop']]))
  },
}
export const AnotherComputer: Story = {
  ...first({ state: 'turning_on' }),
  name: 'Another computer can still be chosen',
  play: async ({ canvasElement }) => {
    await userEvent.click((await step(canvasElement, 'Turning on the hub')).getByRole('button', { name: 'Choose another computer' }))
    const title = await heading(canvasElement, LEAD.title)
    await waitFor(() => expect(title).toHaveFocus())
    await expect(server.asked).toEqual([['end']])
  },
}

export const TurningOnAlready: Story = {
  ...first({ state: 'turning_on' }, FOUR, { calls: { endPlan: async () => { throw new ApiError({ code: 'hub_turning_on', message: 'Desktop is turning on its hub.', status: 409 }) } } }),
  name: 'Another computer can’t be chosen while the hub starts, and the page says so',
  play: async ({ canvasElement }) => {
    await userEvent.click((await step(canvasElement, 'Turning on the hub')).getByRole('button', { name: 'Choose another computer' }))
    const alert = await within(canvasElement).findByRole('alert')
    await expect(alert).toHaveTextContent('Desktop is turning on its hub. Wait a moment, then choose again.')
    await expect(getRoute().path).toBe(ON_DESKTOP)
  },
}
export const ChoosesInPeace: Story = {
  ...first({ state: 'needs_approval' }),
  name: 'A hub that comes on doesn’t take away the choice, and leads to its page',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Choose another computer' }))
    await heading(canvasElement, LEAD.title)
    await expect(getRoute().path).toBe(CHOOSE)
    update({ hubs: [HUB] })
    await expect(await c.findByText('You have a hub on Desktop.')).toBeVisible()
    await heading(canvasElement, LEAD.title)
    await userEvent.click(c.getByRole('link', { name: 'Open it' }))
    await heading(canvasElement, 'Desktop')
  },
}
export const ChoosesBesideAnother: Story = {
  ...first({ state: 'turning_on' }, FOUR, { hubs: [{ ...HUB, id: 'studio', machine: 'studio' }] }),
  name: 'With another hub, going back leads to the choice too',
  play: async ({ canvasElement }) => {
    await userEvent.click((await step(canvasElement, 'Turning on the hub')).getByRole('button', { name: 'Choose another computer' }))
    await heading(canvasElement, LEAD.title)
    await expect(within(canvasElement).getByRole('radio', { name: /Desktop/ })).toBeChecked()
  },
}

export const TwoApprovals: Story = {
  ...table(TWO_APPROVALS),
  name: 'Two approvals wait, and one of them stands out',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await expect(await others(canvasElement)).toEqual(['LaptopApprove', 'StudioApprove', 'MiniJoins when it’s back'])
    await expect(mains(canvasElement)).toEqual(['Approve: Laptop'])
    await userEvent.click(c.getByRole('button', { name: 'Approve: Laptop' }))
    await waitFor(() => expect(server.asked).toEqual([['again', 'laptop']]))
  },
}
export const TwoApprovalsView: Story = { ...table(TWO_APPROVALS), name: 'Two approvals wait' }
export const TwoApprovalsDark: Story = { ...table(TWO_APPROVALS), name: 'Two approvals wait, dark', globals: { theme: 'dark' } }
export const TwoApprovalsPhone: Story = inFrame('pages-router-hub-plan--two-approvals-view', 390, 'Two approvals wait, on a phone')
export const PlanLongNames: Story = table([entry('laptop', 'needs_approval'), entry('studio', 'blocked', 'two_networks'), entry('mini', 'joining')], LONG)
export const MacsWithLongNames: Story = {
  ...table([entry('laptop', 'blocked', 'tailscale_unreadable'), entry('mini', 'blocked', 'tailscale_unreadable'), entry('studio', 'blocked', 'two_networks')], [...LONG.slice(0, 3), computer('mini', 'Mini behind the big screen in the meeting room with the round table')]),
  name: 'Two Macs with long names ask their person, side by side',
}
export const MacsWithLongNamesPhone: Story = {
  ...inFrame('pages-router-hub-plan--macs-with-long-names', 360, 'Two Macs with long names ask their person, on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages-router-hub-plan--macs-with-long-names', found => /Open Tailscale/.test(found.querySelector('.hubt-under [role=status]')?.textContent ?? ''))
    const lines = [...doc.querySelectorAll('.hubt-under [role=status] .hubt-dot > :last-child')].filter(line => line.textContent === 'Open Tailscale')
    await expect(lines).toHaveLength(2)
    for (const line of lines) await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
    const names = [...doc.querySelectorAll('[aria-label="Your other computers"] .hubt-under > b')].map(name => name.getBoundingClientRect()).sort((one, other) => one.left - other.left)
    await expect(names).toHaveLength(3)
    for (const [i, box] of names.slice(1).entries()) await expect(box.left - names[i]!.right).toBeGreaterThanOrEqual(8)
  },
}
export const OneBlocked: Story = {
  ...table([entry('laptop', 'joined'), entry('studio', 'blocked', 'two_networks'), entry('mini', 'joining')], FOUR, { hubs: [{ ...HUB, callers: [caller('laptop')] }] }),
  name: 'A blocked computer has its reason and stops no other',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['LaptopConnected', expect.stringMatching(/^StudioOther (?:Tailscale )?networkTry again$/), 'MiniJoins when it’s back'])
    await expect(mains(canvasElement)).toEqual(['Try again: Studio'])
  },
}
export const MacAsksFirst: Story = {
  ...table([entry('laptop', 'blocked', 'tailscale_unreadable'), entry('studio', 'blocked', 'tailscale_unreadable')], FOUR.slice(0, 3)),
  name: 'A Mac asks its person first, and on Linux the same state stays a fault',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['LaptopOpen Tailscale thereTry again', 'StudioCan’t read TailscaleTry again'])
  },
}
export const MacWithAnotherHub: Story = {
  ...table([entry('laptop', 'left_out', 'other_hub')], FOUR.slice(0, 2), { path: `${ON_DESKTOP}?open=computer:laptop`, calls: { tailscale: async () => ({ not: null, tailscale: 'unreadable', network: null, recent: true, signIn: null }) } }),
  name: 'A Mac asks its person first, and its button still says what it replaces',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await expect(await laptop.findByText('Open Tailscale on Laptop')).toBeVisible()
    await expect(laptop.getByText('Laptop uses another of your hubs. This hub would replace it.')).toBeVisible()
    await expect(laptop.getByRole('button', { name: 'Use this hub: Laptop' })).toBeVisible()
  },
}
export const AllLeftOut: Story = {
  ...table(EVERY_REASON, REASONS, { uses: [LENT], calls: { use: async () => 'join-office' } }),
  name: 'All computers are left out, three can still be brought in, and none of them is asked for',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(mains(canvasElement)).toEqual(['Add AI account'])
    await userEvent.click(within(await within(canvasElement).findByRole('list', { name: 'Your other computers' })).getByRole('button', { name: 'Use this hub: Office' }))
    await waitFor(async () => expect((await others(canvasElement))[0]).toMatch(/^Office/))
  },
}
export const AllLeftOutView: Story = { ...table(EVERY_REASON, REASONS, { uses: [LENT] }), name: 'All computers are left out' }
export const LeaveOutLater: Story = {
  ...table(TWO_APPROVALS, FOUR, { path: `${ON_DESKTOP}?open=computer:laptop` }),
  name: 'A computer that hasn’t joined yet can still be left out',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await userEvent.click(laptop.getByRole('button', { name: 'Leave out: Laptop' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'desktop', ['studio', 'mini'], ['laptop']]]))
    await waitFor(async () => expect(await others(canvasElement)).toContain('LaptopLeft outAdd'))
  },
}
export const FailedThenLeftOut: Story = {
  ...table([entry('laptop', 'needs_approval'), entry('studio', 'joined')], FOUR.slice(0, 3), {
    path: `${ON_DESKTOP}?open=computer:laptop`, hubs: [{ ...HUB, callers: [caller('studio')] }],
    calls: {
      planAgain: async () => { throw new Error('away') },
      plan: async () => {
        update({ hubPlans: [], hubs: [{ ...HUB, callers: [caller('studio')], leftOut: ['laptop'] }] })
        return null
      },
    },
  }),
  name: 'A computer that was left out after a failure stays out when the setup ends',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await userEvent.click(laptop.getByRole('button', { name: 'Approve: Laptop' }))
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', expect.stringMatching(/^Laptop(?:Couldn’t connect|No connection)Try again$/)]))
    await userEvent.click(laptop.getByRole('button', { name: 'Leave out: Laptop' }))
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopLeft outAdd']))
    await expect(mains(canvasElement)).toEqual(['Add AI account'])
    update({ hubPlans: [ownPlan(planOf([entry('laptop', 'needs_approval')], { state: 'on' }))], hubs: [{ ...HUB, callers: [caller('studio')] }] })
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopApprove']))
  },
}
export const LeavesTheLastOne: Story = {
  ...table([entry('laptop', 'needs_approval'), entry('studio', 'joined')], FOUR.slice(0, 3), {
    path: `${ON_DESKTOP}?open=computer:laptop`, hubs: [{ ...HUB, callers: [caller('studio')] }],
    calls: { plan: async (...named) => {
      server.asked.push(['plan', ...named])
      return null
    } },
  }),
  name: 'Leaving out the last open computer counts before its record comes',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await userEvent.click(laptop.getByRole('button', { name: 'Leave out: Laptop' }))
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopLeft outAdd']))
    await expect(mains(canvasElement)).toEqual(['Add AI account'])
    await expect(laptop.getByRole('group', { name: 'Laptop' })).toHaveFocus()
    await userEvent.keyboard('{Enter}')
    update({ hubPlans: [], hubs: [{ ...HUB, callers: [caller('studio')], leftOut: ['laptop'] }] })
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopLeft outAdd']))
    await expect(server.asked).toEqual([['plan', 'desktop', ['studio'], ['laptop'], getState().hubPlanNews?.ended.at(-1), {}]])
    update({ hubs: [{ ...HUB, callers: [caller('studio')] }] })
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopApprove']))
  },
}
export const AsksAgain: Story = {
  ...table([entry('laptop', 'needs_approval'), entry('mini', 'joining')], FOUR, { path: `${ON_DESKTOP}?open=computer:laptop` }),
  name: 'Tailscale can’t be read there, so Legan asks again by itself',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await userEvent.click(laptop.getByRole('button', { name: 'Approve: Laptop' }))
    await expect(await laptop.findByText('Asks again by itself')).toBeVisible()
    await expect(laptop.getByText('Legan can’t read Tailscale on Laptop yet. Open it there and allow what macOS asks. Legan asks again by itself.')).toBeVisible()
    update({ hubPlans: [] })
    await waitFor(() => expect(laptop.queryByText('Asks again by itself')).toBeNull())
  },
}
export const EndedElsewhere: Story = {
  ...table([entry('laptop', 'left_out', 'removed'), entry('studio', 'joining')], FOUR.slice(0, 3), { hubs: [{ ...HUB, leftOut: ['laptop'] }], behaves: { over: true } }),
  name: 'The setup was ended in another tab, and a press here says so',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const c = within(canvasElement)
    await userEvent.click(c.getByRole('button', { name: 'Add: Laptop' }))
    await expect(await c.findByText('This setup is over.')).toBeVisible()
    await expect(await others(canvasElement)).toEqual(['StudioApprove', 'LaptopLeft outAdd'])
    update({ hubPlans: [ownPlan(planOf([entry('studio', 'joining')], { state: 'on' }))] })
    await waitFor(() => expect(c.queryByText('This setup is over.')).toBeNull())
    update({ hubPlans: [] })
    await waitFor(async () => expect(await others(canvasElement)).toContain('StudioApprove'))
    await expect(c.queryByText('This setup is over.')).toBeNull()
  },
}
const KEY: Hub['accounts'] = [{ id: 'deepseek', label: 'DeepSeek', kind: 'key', form: 'anthropic', on: true }]
const allIn = (...machines: string[]) => machines.map(caller)
export const LeftOutStays: Story = {
  ...shows(FOUR.slice(0, 3), { path: ON_DESKTOP, hubs: [{ ...HUB, callers: allIn('studio'), accounts: KEY, leftOut: ['laptop'] }] }),
  name: 'After the setup a computer that was left out keeps a quiet way in',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['StudioConnected', 'LaptopLeft outAdd'])
    await expect(mains(canvasElement)).toEqual([])
  },
}
export const LeftOutUsesAnother: Story = {
  ...shows(FOUR, {
    path: `${ON_DESKTOP}?open=computer:laptop`, uses: [{ ...LENT, id: 'use-studio', machine: 'studio' }],
    hubs: [{ ...HUB, accounts: KEY, leftOut: ['laptop', 'studio'] }, { ...HUB, id: 'mini', machine: 'mini', callers: allIn('laptop') }],
  }),
  name: 'A computer that was left out here uses another hub, and its button says what it does',
  play: async ({ canvasElement }) => {
    const laptop = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    await expect(laptop.getByText('Uses the hub on Mini. This hub would replace it.')).toBeVisible()
    const all = (await others(canvasElement)).join()
    await expect(all).toMatch(/Laptop(?:Uses another|Other) hubUse this hub/)
    await expect(all).toMatch(/Studio(?:Uses a teammate’s|Other) hubUse this hub/)
  },
}
export const ReadyButOneWaits: Story = {
  ...table([entry('laptop', 'joining'), entry('studio', 'needs_approval')], FOUR.slice(0, 3), { hubs: [{ ...HUB, accounts: KEY }] }),
  name: 'The hub can be used, and the computer that needs an approval still stands out',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(mains(canvasElement)).toEqual(['Approve: Studio'])
    update({ hubs: [{ ...HUB, accounts: KEY, callers: allIn('laptop') }] })
    planMoves({ computers: [entry('laptop', 'joined'), entry('studio', 'needs_approval')] })
    await expect(await within(canvasElement).findByRole('button', { name: 'Open the hub' })).toBeVisible()
    await expect(mains(canvasElement)).toEqual(['Approve: Studio'])
  },
}
export const JoinsLater: Story = {
  ...table([entry('studio', 'joined'), entry('kitchen', 'left_out', 'paused'), entry('garage', 'left_out', 'too_old')], [DESKTOP, STUDIO, KITCHEN, computer('garage', 'Garage', LINUX)], { hubs: [{ ...HUB, callers: allIn('studio'), accounts: KEY }] }),
  name: 'A paused computer and one with an old Legan join later by themselves',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['StudioConnected', 'KitchenLegan is paused', 'GarageLegan updates first'])
    await expect(mains(canvasElement)).toEqual([])
    await expect(within(canvasElement).queryByRole('region', { name: 'Finish setting up' })).toBeNull()
  },
}
export const AddTwo: Story = {
  ...table([entry('mini', 'joining')], FOUR, { hubs: [{ ...HUB, leftOut: ['laptop', 'studio'] }] }),
  name: 'Two quick presses bring in both computers',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    const list = within(within(canvasElement).getByRole('list', { name: 'Your other computers' }))
    const [laptop, studio] = [list.getByRole('button', { name: 'Add: Laptop' }), list.getByRole('button', { name: 'Add: Studio' })]
    const works = hubCalls.plan
    Object.assign(hubCalls, { plan: async (...named: Parameters<Calls['plan']>) => {
      await new Promise(resolve => setTimeout(resolve, 100))
      return works(...named)
    } })
    await userEvent.click(laptop)
    await userEvent.click(studio)
    await waitFor(() => expect([server.asked.at(-1)?.[2]].flat().sort()).toEqual(['laptop', 'mini', 'studio']))
    await waitFor(async () => expect(await others(canvasElement)).toEqual(['LaptopJoining…', 'StudioJoining…', 'MiniJoins when it’s back']))
  },
}
export const AwayIsNotNext: Story = {
  ...table([entry('laptop', 'needs_approval'), entry('studio', 'needs_approval')], [DESKTOP, { ...LAPTOP, ...AWAY }, STUDIO]),
  name: 'An offline computer waits, and the next step is one that can be done now',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await expect(await others(canvasElement)).toEqual(['StudioApprove', 'LaptopOffline'])
    await expect(mains(canvasElement)).toEqual(['Approve: Studio'])
  },
}
export const PlanEnded: Story = {
  ...table([entry('laptop', 'blocked', 'not_found'), entry('studio', 'joining')], FOUR, { calls: { planAgain: planGone, use: async machine => {
    update({ hubs: [{ ...HUB, callers: [caller(machine)] }] })
    return `join-${machine}`
  } } }),
  name: 'The setup ended meanwhile, and the press still brings the computer in',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Desktop')
    await userEvent.click(within(within(canvasElement).getByRole('list', { name: 'Your other computers' })).getByRole('button', { name: 'Try again: Laptop' }))
    await waitFor(async () => expect((await others(canvasElement))[0]).toBe('LaptopConnected'))
  },
}
export const OffInTheMiddle: Story = {
  ...shows(FOUR, { path: ON_DESKTOP, plan: planOf([entry('laptop', 'joined'), entry('studio', 'joining'), entry('mini', 'needs_approval')], { state: 'off' }), hubs: [{ ...HUB, on: false, callers: [caller('laptop')] }] }),
  name: 'The hub was turned off in the middle, and its button is the only one that stands out',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'The hub on Desktop is off')
    await expect(within(canvasElement).getByText(/was turned off, so nothing goes on by itself/)).toBeVisible()
    await expect(mains(canvasElement)).toEqual(['Turn the hub on'])
  },
}
export const NotTurnedOff: Story = {
  ...shows(FOUR, {
    path: ON_DESKTOP, plan: planOf([entry('laptop', 'joining'), entry('studio', 'needs_approval')], { state: 'off' }), hubs: [HUB],
    calls: { asking: async () => ({ not: null, requests: [{ id: 'off', machineId: 'desktop', action: 'hub_off', state: 'failed', reason: 'no_answer', askedAt: ago(1) }] }) },
  }),
  name: 'Turning the hub off didn’t work, and the setup can go on',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('alert')).toHaveTextContent('You asked to turn this hub off, so the setup doesn’t go on by itself.')
    await expect((await others(canvasElement)).join()).toContain('LaptopWaits for the setup')
    await expect(mains(canvasElement)).toEqual(['Continue setup'])
    await userEvent.click(c.getByRole('button', { name: 'Continue setup' }))
    await waitFor(() => expect(server.asked).toEqual([['again', 'desktop']]))
  },
}
export const PickedAgainWhileOff: Story = {
  ...shows(FOUR, { hub: { state: 'off', reason: null } }),
  name: 'Choosing the same computer again turns its hub on',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByText('Laptop, Studio and Mini will use it.')
    await userEvent.click(c.getByRole('button', { name: 'Make Desktop the hub' }))
    await waitFor(() => expect(server.asked).toEqual([['plan', 'desktop', ['laptop', 'studio', 'mini']], ['again', 'desktop']]))
  },
}
export const PausedInTheMiddle: Story = {
  ...shows([{ ...DESKTOP, pausedAt: ago(5) }, LAPTOP, STUDIO], { path: ON_DESKTOP, plan: planOf([entry('laptop', 'joining')], { state: 'blocked', reason: 'paused' }), hubs: [{ ...HUB, on: false }] }),
  name: 'Legan was paused in the middle, and the hub goes on by itself after that',
}

export const ContinueSetup: Story = {
  ...first({ state: 'turning_on' }, FOUR, { path: '/router' }),
  name: 'Router leads back to a setup that isn’t finished',
  play: async ({ canvasElement }) => {
    const hub = within(await within(canvasElement).findByRole('region', { name: 'Hub' }))
    await expect(hub.getByText('Your hub isn’t ready yet')).toBeVisible()
    await userEvent.click(hub.getByRole('link', { name: 'Continue setup' }))
    await step(canvasElement, 'Turning on the hub')
  },
}

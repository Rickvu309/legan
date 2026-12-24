import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, Hub, HubAccount, HubCaller, HubRefusal } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getRoute } from '../../lib/router.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { hubCalls } from './hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Calls = typeof hubCalls

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const STUDIO = computer('studio', 'Studio')
const TRAVEL = computer('travel', 'Travel', { os: 'Windows 11' })
const FLEET = [DESKTOP, LAPTOP, STUDIO, TRAVEL]
const AWAY = { status: 'offline', lastSeenAt: ago(62) } as const

const SIGNED_IN: AgentAccount = { id: 'laptop-claude', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: ago(9000), checkedAt: ago(0), expiresAt: null }

const KEY: HubAccount = { id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }
const ACCOUNTS: HubAccount[] = [KEY, { id: 'local', label: 'Qwen 3', kind: 'local', form: 'responses', on: true }, { id: 'old', label: 'Old key', kind: 'key', form: 'responses', on: false }]
const caller = (machine: string, more: Partial<HubCaller> = {}): HubCaller => ({ join: `join-${machine}`, machine, name: machine, state: 'joined', refusal: null, lastUsedAt: null, ...more })
const hubOn = (machine: string, callers: HubCaller[] = [], more: Partial<Hub> = {}): Hub => ({ id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, accounts: ACCOUNTS, callers, ...more })
const FULL = hubOn('desktop', [caller('laptop', { lastUsedAt: ago(125) }), caller('studio')])

const calling = (stubs: Partial<Calls>) => () => {
  const before = { ...hubCalls }
  Object.assign(hubCalls, stubs)
  return () => { Object.assign(hubCalls, before) }
}
const shows = (hubs: Hub[], { path = '/router/hub/desktop', computers = FLEET, calls = {} }: { path?: string; computers?: Computer[]; calls?: Partial<Calls> } = {}) =>
  page(path, { setup: () => update({ computers, hubs, agentAccounts: [SIGNED_IN], agentRuns: [] }), beforeEach: calling(calls) })

const rows = async (canvasElement: HTMLElement, name: string) => {
  const section = await within(canvasElement).findByRole('region', { name })
  return [...section.querySelectorAll('.setlist-row')].map(row => row.textContent.replace(/\s+/g, ' ').trim())
}
const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })
const put = (callers: HubCaller[]) => update(s => ({ hubs: s.hubs!.map(hub => hub.machine === 'desktop' ? { ...hub, callers } : hub) }))

export const NoHub: Story = {
  ...shows([], { path: '/router', computers: [DESKTOP, LAPTOP], calls: { open: async () => true } }),
  play: async ({ canvasElement }) => {
    const hub = within(await within(canvasElement).findByRole('region', { name: 'Hub' }))
    await expect(hub.queryByText(/legan hub on/)).toBeNull()
    await userEvent.click(hub.getByRole('button', { name: 'Show setup' }))
    await expect(hub.getByText('~/.legan/bin/legan hub on')).toBeVisible()
    await expect(hub.getByText(/can read every prompt sent through it/)).toBeVisible()
    await expect(hub.getByRole('button', { name: 'Hide setup' })).toHaveAttribute('aria-expanded', 'true')
  },
}

export const NotOpen: Story = {
  ...shows([], { path: '/router', calls: { open: async () => false } }),
  name: 'A workspace without hubs sees nothing about them',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('region', { name: 'My AI' })
    await expect(within(canvasElement).queryByRole('region', { name: 'Hub' })).toBeNull()
  },
}

export const OnRouter: Story = {
  ...shows([FULL], { path: '/router' }),
  name: 'The hub on Router',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Hub')).toEqual(['Hub on Desktop3 accounts. 2 computers use it.Online'])
    await userEvent.click(within(canvasElement).getByRole('link', { name: /Hub on Desktop/ }))
    await heading(canvasElement, 'Hub on Desktop')
    await expect(getRoute().path).toBe('/router/hub/desktop')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

export const Full: Story = {
  ...shows([FULL]),
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Hub on Desktop')
    await expect(await rows(canvasElement, 'Computers')).toEqual([
      'LaptopLast used 2 hours ago.Uses this hubStop using', 'StudioNot used yet.Uses this hubStop using', 'TravelDoesn’t use this hub.Use the hub on Desktop',
    ])
    await expect(await rows(canvasElement, 'Accounts')).toEqual(['Studio keyAPI key for Claude CodeOn', 'Qwen 3Local model for CodexOn', 'Old keyAPI key for CodexOff'])
    await expect(within(canvasElement).queryByText(/Not reported|Tokens|Disconnect/)).toBeNull()
  },
}
export const Dark: Story = { ...shows([FULL]), globals: { theme: 'dark' } }

export const OneKey: Story = {
  ...shows([hubOn('desktop', [], { accounts: [KEY] })], { computers: [DESKTOP, LAPTOP] }),
  play: async ({ canvasElement }) => {
    const accounts = within(await within(canvasElement).findByRole('region', { name: 'Accounts' }))
    await userEvent.click(accounts.getByRole('button', { name: 'Add account' }))
    await expect(accounts.getByText('~/.legan/bin/legan hub add key')).toBeVisible()
    await expect(accounts.getByText('~/.legan/bin/legan hub add local')).toBeVisible()
  },
}

export const Empty: Story = {
  ...shows([hubOn('desktop', [], { accounts: [] })], { computers: [DESKTOP] }),
  name: 'A new hub without an account or another computer',
  play: async ({ canvasElement }) => {
    await expect((await rows(canvasElement, 'Accounts'))[0]).toContain('Add the first account')
    await expect((await rows(canvasElement, 'Computers'))[0]).toContain('No other computer yet')
  },
}

const asked: string[] = []
export const Joining: Story = {
  ...shows([hubOn('desktop', [caller('studio', { state: 'offered' })])], { calls: { use: async (machine, hub) => { asked.push(`${machine} ${hub}`); return 'join-laptop' }, stop: async machine => { asked.push(`stop ${machine}`); put(getState().hubs![0]!.callers.filter(one => one.machine !== machine)) } } }),
  name: 'One press joins, and the row follows the server',
  play: async ({ canvasElement }) => {
    asked.length = 0
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Use the hub on Desktop: Laptop' }))
    const waiting = 'LaptopChecking both computers with Tailscale.Joining…Cancel'
    await waitFor(async () => expect((await rows(canvasElement, 'Computers'))[0]).toBe(waiting))
    put([caller('laptop', { state: 'asked' }), caller('studio', { state: 'offered' })])
    await waitFor(() => expect(c.getByRole('button', { name: 'Cancel: Laptop' })).not.toHaveAttribute('aria-disabled'))
    await expect(document.activeElement).toBe(c.getByRole('button', { name: 'Cancel: Laptop' }))
    put([caller('laptop'), caller('studio', { state: 'offered' })])
    await waitFor(async () => expect((await rows(canvasElement, 'Computers'))[0]).toBe('LaptopNot used yet.Uses this hubStop using'))
    await userEvent.click(c.getByRole('button', { name: 'Cancel: Studio' }))
    await waitFor(async () => expect((await rows(canvasElement, 'Computers'))[1]).toBe('StudioDoesn’t use this hub.Use the hub on Desktop'))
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
    const c = within(canvasElement)
    await expect(await c.findAllByText('Refused')).toHaveLength(REFUSED.length)
    await expect(c.getByText('Tailscale is off on Desktop. Turn it on and try again.')).toBeVisible()
  },
}

export const TryAgain: Story = {
  ...shows([hubOn('desktop', [caller('laptop', { refusal: { by: 'hub', reason: 'other_device' } })])], { calls: {
    use: async machine => { asked.push(`use ${machine}`); put([caller(machine, { join: 'join-new', state: 'asked' })]); return 'join-new' },
  } }),
  name: 'Trying again after the hub turned a joined computer away makes a new key',
  play: async ({ canvasElement }) => {
    asked.length = 0
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Try again: Laptop' }))
    await waitFor(async () => expect((await rows(canvasElement, 'Computers'))[0]).toBe('LaptopChecking both computers with Tailscale.Joining…Cancel'))
    await expect(asked).toEqual(['use laptop'])
  },
}

export const PressFails: Story = {
  ...shows([hubOn('desktop')], { calls: { use: async machine => {
    throw machine === 'laptop' ? new ApiError({ code: 'computer_too_old', message: 'Legan on Laptop doesn’t know hubs yet. Update it there, then try again.', status: 409 }) : new ApiError({ code: 'network', message: '', status: 0 })
  } } }),
  name: 'A press the server refuses says why in the row',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Use the hub on Desktop: Laptop' }))
    await expect(await c.findByText('Legan on Laptop doesn’t know hubs yet. Update it there, then try again.')).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: 'Use the hub on Desktop: Studio' }))
    await expect(await c.findByText(/^Legan can’t be reached right now/)).toBeVisible()
    await expect(c.getByRole('button', { name: 'Use the hub on Desktop: Laptop' })).toBeEnabled()
  },
}

export const StopUsing: Story = {
  ...shows([FULL], { calls: { stop: async machine => put(getState().hubs![0]!.callers.filter(one => one.machine !== machine)) } }),
  name: 'Stop using says when the key ends',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Stop using: Laptop' }))
    const box = within(await screen.findByRole('dialog', { name: 'Stop Laptop from using this hub?' }))
    await waitFor(() => expect(box.getByText('Its key ends as soon as the hub next hears from Legan. The hub finishes any answer already in progress.')).toBeVisible())
    await userEvent.click(box.getByRole('button', { name: 'Stop using' }))
    await waitFor(async () => expect((await rows(canvasElement, 'Computers'))[0]).toBe('LaptopDoesn’t use this hub.Use the hub on Desktop'))
  },
}

export const RemoveComputer: Story = {
  ...shows([FULL], { path: '/router/computer/laptop' }),
  name: 'Removing a computer says that its hub key ends',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(screen.getByText(/Its key for the hub ends as soon as the hub next hears from Legan\./)).toBeVisible())
  },
}

export const Off: Story = {
  ...shows([{ ...FULL, on: false }]),
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('No computer can use its accounts until it’s on again.')).toBeVisible()
    await expect(c.getByText('~/.legan/bin/legan hub on')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Use the hub on Desktop: Travel' })).toHaveAttribute('aria-disabled', 'true')
    await expect(c.getByRole('button', { name: 'Stop using: Laptop' })).toBeEnabled()
  },
}

export const Unreachable: Story = {
  ...shows([hubOn('desktop', [caller('laptop'), caller('studio', { state: 'offered' })])], { computers: FLEET.map(one => one === DESKTOP ? { ...one, ...AWAY } : one) }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Last seen 1 hour ago.')).toBeVisible()
    await expect((await rows(canvasElement, 'Computers'))[1]).toBe('StudioWaiting for Desktop to come back.Joining…Cancel')
  },
}

export const TwoHubs: Story = {
  ...shows([hubOn('desktop'), hubOn('studio', [caller('laptop')])]),
  name: 'A computer on another hub is told what this one replaces',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'Hub on Desktop')
    await expect((await rows(canvasElement, 'Computers'))[0]).toBe('LaptopUses the hub on Studio. This hub would replace it.Use the hub on Desktop')
  },
}

export const Gone: Story = {
  ...shows([]),
  name: 'An address of a hub that is not there',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('Hub not found')).toBeVisible()
    await expect(within(canvasElement).getByRole('link', { name: 'Back to Router' })).toBeVisible()
  },
}

export const LongNames: Story = {
  ...shows([hubOn('desktop', [caller('laptop'), refused('studio', 'hub', 'other_user')], { accounts: [{ ...KEY, label: 'CatalogueProofreadingAndMultilingualDescriptionsForWholesaleCustomers' }, ...ACCOUNTS.slice(1)] })], { computers: [
    { ...DESKTOP, name: 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces' }, { ...LAPTOP, name: 'Design team laptop for the winter catalogue and the spring collection' }, STUDIO, TRAVEL,
  ] }),
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByRole('button', { name: 'Use this hub: Travel' })).toBeVisible()
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

const phone = (id: string, title: string, ready: RegExp): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => ready.test(found.querySelector('.s-page')?.textContent ?? ''))
    const body = doc.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
    for (const box of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text, .cblock)')) await expect(box.getBoundingClientRect().right, box.textContent).toBeLessThanOrEqual(320)
  },
})
export const FullOnAPhone: Story = phone('pages-router-hub--full', 'The hub on a phone', /Uses this hub/)
export const RefusedOnAPhone: Story = phone('pages-router-hub--refused', 'Refused computers on a phone', /Refused/)
export const LongNamesOnAPhone: Story = phone('pages-router-hub--long-names', 'A hub with long names on a phone', /Use this hub/)
export const OffOnAPhone: Story = phone('pages-router-hub--off', 'A hub that is off on a phone', /Turn the hub back on/)

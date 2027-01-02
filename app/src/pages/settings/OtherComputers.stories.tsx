import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, fn, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, ConnectionCheck, Hub, OtherComputer, OtherConnection, OtherReason } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { ComputerPage } from './oneComputer.tsx'
import { otherComputerCalls } from './otherComputerCalls.ts'

const meta = {
  title: 'Pages/Other computers',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>
type Read = typeof otherComputerCalls.read

const PATH = '/router/computer/mach_laptop'
const TITLE = 'Accounts on your other computers'
const LONG = 'Máy tính để bàn của phòng thiết kế tầng ba văn phòng Thành phố Hồ Chí Minh'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()

const LAPTOP: Computer = {
  id: 'mach_laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, atOnce: 2,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
  repos: [], commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
}
const named = (name: string): Computer => ({ ...LAPTOP, id: `mach_${name}`, name })

const line = (name: string, reason: OtherReason | null, on: OtherComputer['on'], text: string, more: Partial<OtherComputer> = {}): OtherComputer => ({ id: `mach_${name}`, name, seenAt: ago(0), reason, on, text, warning: null, ...more })

const FINE = line('Desktop', null, null, 'Laptop can use the accounts on Desktop, as far as Legan knows.')
const EVERY: [line: OtherComputer, state: string][] = [
  [FINE, 'Can be used'],
  [line('Mini', null, null, 'Laptop can use the accounts on Mini, as far as Legan knows.', { warning: 'Mini’s Tailscale key expires in 3 days.' }), 'Can be used'],
  [line('Workshop', 'windows', 'other', 'Workshop runs Windows, and builds need macOS or Linux.'), 'Can’t be used'],
  [line('Attic', 'offline', 'other', 'Attic is offline. Turn it on and check that it’s connected to the internet.', { seenAt: ago(125) }), 'Can’t be used'],
  [line('Spare', 'offline', 'other', 'Spare is offline. Turn it on and check that it’s connected to the internet.', { seenAt: null }), 'Can’t be used'],
  [line('Studio', 'paused', 'other', 'Studio is paused, so it takes no new work. Resume it on its page.'), 'Can’t be used'],
  [line('Old Mac', 'runner_outdated', 'other', 'Legan on Old Mac needs an update to tell. It updates itself when it’s online and not working.'), 'Not known'],
  [line('New Mac', 'not_reported', 'other', 'New Mac hasn’t said yet if Tailscale works there. Look again in a minute.'), 'Not known'],
  [line('Kitchen', 'tailscale_missing', 'other', 'Legan can’t find Tailscale on Kitchen. Install it there.'), 'Can’t be used'],
  [line('Garage', 'tailscale_stopped', 'other', 'Tailscale isn’t running on Garage. Start it there.'), 'Can’t be used'],
  [line('Office', 'tailscale_key_expired', 'other', 'Office’s Tailscale key has expired. Sign in to Tailscale there again.'), 'Can’t be used'],
  [line('Lobby', 'tailscale_signed_out', 'other', 'Tailscale is signed out on Lobby. Sign in there.'), 'Can’t be used'],
  [line('Gate', 'tailscale_needs_approval', 'other', 'Gate waits for approval in Tailscale. An admin of your Tailscale network has to approve it.'), 'Can’t be used'],
  [line('Library', 'tailscale_unreadable', 'other', 'Legan can’t read the state of Tailscale on Library. Open Tailscale there and check it.'), 'Not known'],
  [line('Vault', 'blocks_incoming', 'other', 'Vault blocks incoming connections. Allow them in Tailscale there.'), 'Can’t be used'],
  [line('Basement', 'sharing_off', 'other', 'Basement doesn’t share its accounts. On Basement, run ~/.legan/bin/legan proxy on.'), 'Can’t be used'],
  [line('Porch', 'no_address', 'other', 'Porch shares its accounts, but Legan isn’t reachable on its Tailscale address yet. Restart Legan there if this stays.'), 'Can’t be used'],
  [line('Loft', 'no_account', 'other', 'No account on Loft can be used now. Check its accounts on its page.'), 'Can’t be used'],
  [line('Cabin', 'two_networks', 'both', 'Laptop and Cabin are on two different Tailscale networks. It works only if Cabin is shared with the network of Laptop.'), 'May not work'],
]

const answering = (read: Read) => () => {
  const before = otherComputerCalls.read
  otherComputerCalls.read = read
  return () => { otherComputerCalls.read = before }
}

const shows = (lines: OtherComputer[], read: Read = async () => ({ others: lines, hub: null }), hubs: Hub[] = []) => page(PATH, {
  setup: () => update({ computers: [LAPTOP, ...lines.map(({ name }) => named(name))], agentAccounts: [], hubs }),
  beforeEach: answering(read),
})

const section = async (canvasElement: HTMLElement) => {
  const region = await within(canvasElement).findByRole('region', { name: TITLE })
  await waitFor(() => expect(region).toHaveAttribute('aria-busy', 'false'))
  region.scrollIntoView({ block: 'start' })
  return within(region)
}
const rowOf = (c: ReturnType<typeof within>, label: string) => c.getByText(label).closest('.setlist-row') as HTMLElement

export const OtherComputersEveryReason: Story = {
  ...shows(EVERY.map(([one]) => one)),
  name: 'Other computers, every reason in one line',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await c.findByText(/^Laptop can use the accounts on Desktop/)
    for (const [{ name, text, warning, seenAt }, state] of EVERY) {
      const row = rowOf(c, name)
      await expect(row).toHaveTextContent(text)
      await expect(row.querySelector('.pc-state')).toHaveTextContent(state)
      await expect(row).toHaveTextContent(seenAt ? /Last heard from (just now|2 hours ago)\./ : 'Never heard from.')
      if (warning) await expect(row).toHaveTextContent(warning)
    }
    await expect(c.getByText(/can’t see a firewall or a rule in Tailscale/)).toBeVisible()
    await expect(c.queryByText(/impossible/i)).toBeNull()
  },
}

export const OtherComputersNotOpen: Story = {
  ...shows([line('Desktop', 'not_open', null, 'Building isn’t open for your account yet.')]),
  name: 'Other computers, building is not open yet',
  play: async ({ canvasElement }) => {
    const c = await section(canvasElement)
    await c.findByText(/^Building isn’t open/)
    await expect(rowOf(c, 'Desktop').querySelector('.pc-state')).toHaveTextContent('Not open yet')
  },
}

const PAUSED = line('Desktop', 'paused', 'other', 'Desktop is paused, so it takes no new work. Resume it on its page.')
let reachable = false

export const OtherComputersTryAgain: Story = {
  ...shows([FINE], async () => {
    if (!reachable) throw new ApiError({ code: 'network', message: '', status: 0 })
    return { others: [getState().computers?.some(({ pausedAt }) => pausedAt) ? PAUSED : FINE], hub: null }
  }),
  name: 'Other computers, the check fails and works again',
  play: async ({ canvasElement }) => {
    reachable = false
    const c = await section(canvasElement)
    const again = await c.findByRole('button', { name: 'Try again' })
    reachable = true
    await userEvent.click(again)
    await expect(await c.findByText(/^Laptop can use the accounts on Desktop/)).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Try again' })).toBeNull()
    update({ computers: [LAPTOP, { ...named('Desktop'), pausedAt: ago(0) }] })
    await expect(await c.findByText(/^Desktop is paused/)).toBeVisible()
    reachable = false
  },
}

export const OtherComputersAlone: Story = {
  ...shows([]),
  name: 'Other computers, there is only this one',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await c.findByRole('region', { name: 'Use its accounts from your other computers' })
    await waitFor(() => expect(c.queryByRole('region', { name: TITLE })).toBeNull())
  },
}

const pressed = fn(async (_id: string, _holder: string, _way: string) => {})
const connection = (state: ConnectionCheck['state'], text: string, more: Partial<OtherConnection> = {}): OtherConnection => ({ mayCheck: true, text: null, check: { state, text, at: state === 'checking' ? null : ago(0), newest: true }, ...more })
const UNCHECKED: OtherConnection = { mayCheck: true, text: null, check: null }
const REACHES = 'Reachable. Legan on Desktop answers Laptop.'
const BLOCKED = 'Desktop answers over Tailscale, but something blocks Laptop from Legan there: a network rule, blocked incoming connections or a firewall. Check the rules of your Tailscale network, then the firewall on Desktop.'
const GUESS = /as far as Legan knows/
const BLIND = /^.*Legan can’t see a firewall/
let now: OtherComputer[] = []

const checking = (title: string, first: OtherComputer, play: Story['play']): Story => {
  const story = shows([first], async () => ({ others: now, hub: null }))
  return {
    ...story,
    name: title,
    beforeEach: () => {
      now = [first]
      pressed.mockReset()
      const restore = answering(async () => ({ others: now, hub: null }))()
      const { check } = otherComputerCalls
      otherComputerCalls.check = pressed
      return () => {
        otherComputerCalls.check = check
        restore()
      }
    },
    play,
  }
}

const outcome = (title: string, state: 'reachable' | 'fails' | 'unsure', text: string, label: string, from: OtherComputer = FINE) => checking(title, { ...from, connection: connection(state, text) }, async ({ canvasElement }) => {
  const c = await section(canvasElement)
  await expect(await c.findByRole('status')).toHaveTextContent(`${text} Checked just now.`)
  const row = rowOf(c, 'Desktop')
  await expect(row.querySelector('.pc-state')).toHaveTextContent(label)
  await expect(row.textContent.split(text)).toHaveLength(2)
  if (state === 'fails') await expect(c.queryByText(GUESS)).toBeNull()
  await expect(c.queryAllByText(BLIND)).toHaveLength(state === 'unsure' ? 1 : 0)
  await expect(c.getByRole('button', { name: 'Check connection to Desktop' })).toBeEnabled()
  await expect(pressed).not.toHaveBeenCalled()
})

const SHARES_NOT = 'Desktop doesn’t share its accounts. On Desktop, run ~/.legan/bin/legan proxy on.'

export const ConnectionReachable: Story = outcome('Check connection, the other computer proved that it is there', 'reachable', REACHES, 'Can be used')
export const ConnectionRefused: Story = outcome('Check connection, Legan is not running there', 'fails', 'Legan isn’t running on Desktop, or it doesn’t share its accounts. On Desktop, run ~/.legan/bin/legan start, then ~/.legan/bin/legan proxy on.', 'Can’t be used')
export const ConnectionBlocked: Story = outcome('Check connection, something blocks it', 'fails', BLOCKED, 'Can’t be used')
export const ConnectionUnreachable: Story = outcome('Check connection, no reply over Tailscale', 'fails', 'Desktop can’t be reached over Tailscale. Check on both computers that Tailscale is connected.', 'Can’t be used')
export const ConnectionStranger: Story = outcome('Check connection, something else answers there', 'fails', 'Something else answers at Desktop’s address. Restart Legan on Desktop. If this stays, check in Tailscale which device has that address.', 'Can’t be used')
export const ConnectionUnsure: Story = outcome('Check connection, no proof in time', 'unsure', 'Desktop’s address answered, but it couldn’t prove in time that it’s Desktop. Try again in a minute.', 'Can be used')
export const ConnectionExplained: Story = outcome('Check connection, the known reason is said once', 'fails', SHARES_NOT, 'Can’t be used', line('Desktop', 'sharing_off', 'other', SHARES_NOT))

export const ConnectionFailedEarlier: Story = checking('Check connection, an old failure stays with its time', { ...FINE, connection: { ...UNCHECKED, check: { state: 'fails', text: BLOCKED, at: ago(20), newest: false } } }, async ({ canvasElement }) => {
  const c = await section(canvasElement)
  await expect(await c.findByRole('status')).toHaveTextContent(`${BLOCKED} Checked 20 minutes ago.`)
  await expect(rowOf(c, 'Desktop').querySelector('.pc-state')).toHaveTextContent('Can be used')
  await expect(c.getByText(GUESS)).toBeVisible()
  await expect(c.getByText(BLIND)).toBeVisible()
})

const TOO_OLD = 'Legan on Desktop is too old to check the connection. Update Legan on Desktop.'

export const ConnectionTooOld: Story = checking('Check connection, Legan there needs an update', { ...FINE, connection: { mayCheck: false, text: TOO_OLD, check: null } }, async ({ canvasElement }) => {
  const c = await section(canvasElement)
  await expect(await c.findByText(TOO_OLD)).toBeVisible()
  await expect(c.queryByRole('button', { name: /^Check connection/ })).toBeNull()
})

export const ConnectionPressed: Story = checking('Check connection, only after the press', { ...FINE, connection: UNCHECKED }, async ({ canvasElement }) => {
  const c = await section(canvasElement)
  const button = await c.findByRole('button', { name: 'Check connection to Desktop' })
  await expect(pressed).not.toHaveBeenCalled()
  pressed.mockImplementation(async () => { now = [{ ...FINE, connection: connection('checking', 'Laptop is checking the connection to Desktop.') }] })
  await userEvent.click(button)
  await expect(pressed.mock.calls).toEqual([[LAPTOP.id, FINE.id, 'accounts']])
  await expect(await c.findByText('Laptop is checking the connection to Desktop.')).toBeVisible()
  await expect(button).toBeDisabled()
  now = [{ ...FINE, connection: connection('reachable', REACHES) }]
  await expect(await c.findByText(REACHES, { exact: false }, { timeout: 5000 })).toBeVisible()
  await expect(button).toBeEnabled()
  await expect(pressed).toHaveBeenCalledOnce()
})

const HUB_TITLE = 'The hub it uses'
const HUB: Hub = {
  id: 'mach_Desktop', machine: 'mach_Desktop', on: true, address: '100.64.0.9:47820', version: '0.3.0', accounts: [],
  callers: [{ join: 'join_1', machine: LAPTOP.id, name: 'Laptop', state: 'joined', refusal: null, lastUsedAt: null }],
}
const HUBS: [title: string, line: OtherComputer, state: string][] = [
  ['it works', line('Desktop', null, null, 'Laptop can use the hub on Desktop, as far as Legan knows.'), 'Can be used'],
  ['it is off', line('Desktop', 'hub_off', 'other', 'The hub on Desktop is off, or its service doesn’t run. On Desktop, run ~/.legan/bin/legan hub on.'), 'Can’t be used'],
  ['this computer was removed', line('Desktop', 'hub_removed', 'other', 'Laptop was removed on the hub on Desktop. Choose Try again on the hub’s page to make a new key.'), 'Can’t be used'],
  ['the two did not accept each other', line('Desktop', 'hub_refused', 'other', 'Laptop and the hub on Desktop didn’t accept each other. The hub’s page says why. Choose Try again there after you fix it.'), 'Can’t be used'],
  ['it is joining', line('Desktop', 'hub_waiting', 'other', 'Laptop has asked to use the hub on Desktop. Both computers still have to check each other.'), 'Joining…'],
  ['it has no account', line('Desktop', 'hub_no_account', 'other', 'The hub on Desktop has no account that is on. Add one there, or turn one on.'), 'Can’t be used'],
  ['hubs are not open', line('Desktop', 'not_open', null, 'Hubs aren’t open for your account yet.'), 'Not open yet'],
]

function WithHub() {
  useState(() => update({ computers: [LAPTOP, named('Desktop')], agentAccounts: [], hubs: [HUB] }))
  return <ComputerPage id={LAPTOP.id} builds={false} />
}

const hubStory = (at: number): Story => {
  const [title, hub, state] = HUBS[at]!
  return {
    render: () => <WithHub />,
    beforeEach: answering(async () => ({ others: [FINE], hub })),
    name: `The hub a computer uses, ${title}`,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      const found = within(await c.findByRole('region', { name: HUB_TITLE }))
      await found.findByText(hub.text, { exact: false })
      await expect(rowOf(found, 'Desktop').querySelector('.pc-state')).toHaveTextContent(state)
      await expect(c.queryByRole('region', { name: TITLE })).toBeNull()
    },
  }
}

export const HubReachWorks: Story = hubStory(0)
export const HubReachOff: Story = hubStory(1)
export const HubReachRemoved: Story = hubStory(2)
export const HubReachRefused: Story = hubStory(3)
export const HubReachJoining: Story = hubStory(4)
export const HubReachNoAccount: Story = hubStory(5)
export const HubReachNotOpen: Story = hubStory(6)

const hubConnection = (title: string, state: 'reachable' | 'fails' | 'unsure', text: string, label: string): Story => ({
  render: () => <WithHub />,
  beforeEach: answering(async () => ({ others: [FINE], hub: { ...HUBS[0]![1], connection: connection(state, text) } })),
  name: title,
  play: async ({ canvasElement }) => {
    const found = within(await within(canvasElement).findByRole('region', { name: HUB_TITLE }))
    await expect(await found.findByRole('status')).toHaveTextContent(`${text} Checked just now.`)
    await expect(rowOf(found, 'Desktop').querySelector('.pc-state')).toHaveTextContent(label)
    await expect(found.getByRole('button', { name: 'Check connection to the hub on Desktop' })).toBeEnabled()
  },
})

export const HubConnectionReachable: Story = hubConnection('Check connection to a hub, it answers', 'reachable', 'The hub on Desktop answers Laptop.', 'Can be used')
export const HubConnectionUnsure: Story = hubConnection('Check connection to a hub, it was too busy to say', 'unsure', 'The address of the hub on Desktop answered, but the hub was too busy to say more. Try again in a minute.', 'Can be used')
export const HubConnectionKeyRemoved: Story = hubConnection('Check connection to a hub, the key was removed there', 'fails', 'The hub on Desktop doesn’t accept the key of Laptop. On the hub’s page, choose Stop using if it’s there, then let Laptop use the hub again.', 'Can’t be used')

export const HubConnectionInThePane: Story = {
  ...page('/router/hub/mach_Desktop?open=computer%3Amach_laptop', {
    setup: () => update({ computers: [LAPTOP, named('Desktop')], agentAccounts: [], hubs: [HUB] }),
    beforeEach: answering(async () => ({ others: [FINE], hub: { ...HUBS[0]![1], connection: connection('reachable', 'The hub on Desktop answers Laptop.') } })),
  }),
  name: 'Check connection to a hub, in the details beside the hub’s table',
  play: async ({ canvasElement }) => {
    const pane = within(await within(canvasElement).findByRole('complementary', { name: 'Laptop' }))
    const found = within(await pane.findByRole('region', { name: HUB_TITLE }))
    await expect(await found.findByText(/^The hub on Desktop answers Laptop\./)).toBeVisible()
    await expect(found.getByRole('button', { name: 'Check connection to the hub on Desktop' })).toBeEnabled()
    await expect(pane.queryByRole('region', { name: TITLE })).toBeNull()
  },
}

let reads = 0

export const HubReachBothFail: Story = {
  ...shows([FINE], async () => {
    reads++
    if (!reachable) throw new ApiError({ code: 'network', message: '', status: 0 })
    return { others: [FINE], hub: HUBS[getState().hubs?.[0]?.on ? 0 : 1]![1] }
  }, [HUB]),
  name: 'The hub and the other computers, both checks fail and work again',
  play: async ({ canvasElement }) => {
    reachable = false
    const c = within(canvasElement)
    const hub = within(await c.findByRole('region', { name: HUB_TITLE }))
    const others = await section(canvasElement)
    await expect(await hub.findByText('Couldn’t check the hub')).toBeVisible()
    await expect(others.getByText('Couldn’t check your other computers')).toBeVisible()
    reachable = true
    await userEvent.click(hub.getByRole('button', { name: 'Try again' }))
    await expect(await hub.findByText(/^Laptop can use the hub on Desktop/)).toBeVisible()
    await expect(others.getByText(/^Laptop can use the accounts on Desktop/)).toBeVisible()
    const before = reads
    const used = { ...HUB, callers: HUB.callers.map(caller => ({ ...caller, lastUsedAt: ago(0) })) }
    update({ hubs: [used] })
    await new Promise(done => setTimeout(done, 100))
    await expect(reads).toBe(before)
    update({ hubs: [{ ...used, on: false }] })
    await expect(await hub.findByText(/^The hub on Desktop is off/)).toBeVisible()
    reachable = false
  },
}

const LONG_BLOCKED = connection('fails', BLOCKED.replaceAll('Desktop', LONG))
const WORST = [{ ...FINE, connection: LONG_BLOCKED }, EVERY[15]![0], line(LONG, 'two_networks', 'both', `Laptop and ${LONG} are on two different Tailscale networks. It works only if ${LONG} is shared with the network of Laptop.`)]

export const OtherComputersWorstCase: Story = { ...shows(WORST), name: 'Other computers, long names' }

export const OtherComputersAt320: Story = {
  ...inFrame('pages--other-computers-worst-case', 320, 'Other computers at 320 pixels'),
  name: 'Other computers, long names at 320 px',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--other-computers-worst-case', found => found.body.textContent.includes('two different Tailscale networks'))
    const body = doc.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

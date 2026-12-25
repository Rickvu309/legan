import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, Hub, OtherComputer, OtherReason } from '../../../../shared/index.ts'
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
  [line('Old Mac', 'runner_outdated', 'other', 'Legan on Old Mac is too old to say. It updates itself when it’s online and not working.'), 'Not known'],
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

const section = async (canvasElement: HTMLElement) => within(await within(canvasElement).findByRole('region', { name: TITLE }))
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

const WORST = [FINE, EVERY[15]![0], line(LONG, 'two_networks', 'both', `Laptop and ${LONG} are on two different Tailscale networks. It works only if ${LONG} is shared with the network of Laptop.`)]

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

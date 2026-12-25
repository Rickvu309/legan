import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, userEvent, waitFor, within } from 'storybook/test'
import type { Computer, OtherComputer, OtherReason } from '../../../../shared/index.ts'
import { ApiError } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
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
  [line('Basement', 'sharing_off', 'other', 'Basement doesn’t share its accounts. Run ~/.legan/bin/legan proxy on there.'), 'Can’t be used'],
  [line('Porch', 'no_address', 'other', 'Porch shares its accounts, but Legan isn’t reachable on its Tailscale address yet. Restart Legan there if this stays.'), 'Can’t be used'],
  [line('Loft', 'no_account', 'other', 'No account on Loft can be used now. Check its accounts on its page.'), 'Can’t be used'],
  [line('Cabin', 'two_networks', 'both', 'Laptop and Cabin are on two different Tailscale networks. It works only if Cabin is shared with the network of Laptop.'), 'May not work'],
]

const shows = (lines: OtherComputer[], read: Read = async () => ({ others: lines })) => page(PATH, {
  setup: () => update({ computers: [LAPTOP, ...lines.map(({ name }) => named(name))], agentAccounts: [] }),
  beforeEach: () => {
    const before = otherComputerCalls.read
    otherComputerCalls.read = read
    return () => { otherComputerCalls.read = before }
  },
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
      await expect(row).toHaveTextContent(seenAt ? /Last reported (just now|2 hours ago)\./ : 'Never reported.')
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
    return { others: [getState().computers?.some(({ pausedAt }) => pausedAt) ? PAUSED : FINE] }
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

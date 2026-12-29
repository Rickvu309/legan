import { useEffect, useState } from 'react'
import type { Decorator, Meta, StoryObj } from '@storybook/react-vite'
import type { Computer, ComputerAgent } from '../../../../shared/index.ts'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { getState, update } from '../../lib/store.ts'
import { api } from '../../lib/remote/index.ts'
import { openAddComputer } from './addComputer.tsx'

const meta = {
  title: 'Pages/Add computer',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

type StoryFn = Parameters<Decorator>[0]

type PairingCode = ReturnType<typeof api>['machines']['pairingCode']

type Removable = { platform?: string; userAgentData?: unknown; clipboard?: Clipboard }

const removable: Removable = navigator

const seen = '2027-01-15T09:12:00.000Z'
const ready: ComputerAgent[] = [
  { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' },
  { id: 'codex', name: 'Codex', version: '0.177.3', model: null },
]
const STUDIO: Computer = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 15.2', status: 'online', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const THINKPAD: Computer = { id: 'mach_thinkpad', name: 'ThinkPad', os: 'Ubuntu 24.04', status: 'offline', lastSeenAt: seen, agents: ready, runnerVersion: '0.2.0', updateAvailable: false }
const UBUNTU: Computer = { id: 'mach_ubuntu', name: 'Office desktop', os: 'Ubuntu 24.04', status: 'online', lastSeenAt: seen, runnerVersion: '0.2.0', updateAvailable: false, agents: ready }
const CHECKING: Computer = { ...UBUNTU, status: 'offline', lastSeenAt: null, agents: [], runnerVersion: null }
const SIGNED_OUT: Computer = { ...UBUNTU, agents: [ready[0]!, { ...ready[1]!, problem: 'signed_out' }] }
const MISSING: Computer = { ...UBUNTU, agents: [ready[0]!] }
const NO_AGENT: Computer = { ...UBUNTU, agents: [] }
const CLAUDE_SETUP = 'https://code.claude.com/docs/en/setup'
const CODEX_SETUP = 'https://learn.chatgpt.com/docs/codex/cli'
const UPDATES = 'This updates by itself once it’s installed.'
const EVERY_AGENT = 'Legan works through Claude Code or Codex, or Grok Build on Linux, on a computer that stays on. Install one, sign in, then run this command. Pair only your own computer login.'
const LEAD = 'Legan works through Claude Code or Codex on a computer that stays on. Install either one, sign in, then run this command. Pair only your own computer login.'

let codes = 0
const code = (life = 600_000, fixed?: string) => {
  codes += 1
  const value = fixed ?? `ABCD234${codes % 10}`
  return { code: value, expiresAt: new Date(Date.now() + life).toISOString(), commands: { unix: `curl -fsSL https://legan.app/install.sh | LEGAN_CODE=${value} bash`, windows: `$env:LEGAN_CODE='${value}'; irm https://legan.app/install.ps1 | iex` } }
}

const shortFirst = () => {
  let asked = 0
  return async () => asked++ ? code(600_000, 'FRESH234') : code(300, 'STALE234')
}

function Stubbed({ Story, pairingCode }: { Story: StoryFn; pairingCode: PairingCode }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const machines = api().machines
    const before = machines.pairingCode
    machines.pairingCode = pairingCode
    setReady(true)
    return () => { machines.pairingCode = before }
  }, [pairingCode])
  return ready && <Story />
}
const pairing = (pairingCode: PairingCode = async () => code()): Decorator[] => [Story => <Stubbed Story={Story} pairingCode={pairingCode} />]

function OnWindows({ Story }: { Story: StoryFn }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    Object.defineProperty(navigator, 'platform', { value: 'Win32', configurable: true })
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'Windows' }, configurable: true })
    setReady(true)
    return () => { delete removable.platform; delete removable.userAgentData }
  }, [])
  return ready && <Story />
}
function OnMac({ Story }: { Story: StoryFn }) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    Object.defineProperty(navigator, 'platform', { value: 'MacIntel', configurable: true })
    Object.defineProperty(navigator, 'userAgentData', { value: { platform: 'macOS' }, configurable: true })
    setReady(true)
    return () => { delete removable.platform; delete removable.userAgentData }
  }, [])
  return ready && <Story />
}
const onMac: Decorator = Story => <OnMac Story={Story} />

const computersPage = (computers: Computer[]) => page('/router', { setup: () => update({ computers }) })

function Opened({ Story, joining }: { Story: StoryFn; joining: Computer | undefined }) {
  useEffect(() => {
    openAddComputer()
    if (!joining) return
    const later = setTimeout(() => join(joining), 100)
    return () => clearTimeout(later)
  }, [])
  return <Story />
}
const opened = (joining?: Computer): Decorator => Story => <Opened Story={Story} joining={joining} />

const openDialog = async () => {
  const box = await screen.findByRole('dialog', { name: 'Add computer' })
  const dialog = within(box)
  await dialog.findByRole('button', { name: COPY })
  await waitFor(() => expect(dialog.getByRole('button', { name: COPY })).toBeVisible())
  return { box, dialog }
}

const COPY = /^Copy command: /
let arrive: () => void = () => {}
const onceAsked: PairingCode = () => new Promise(resolve => { arrive = () => resolve(code()) })
const keepsHeight = async () => {
  const wait = await waitFor(() => {
    const found = document.querySelector<HTMLElement>('.dialog .ac-cmd-box.is-wait')
    if (!found) throw new Error('The dialog isn’t waiting for a command')
    return found
  })
  await document.fonts.ready
  const { offsetHeight: height, offsetWidth: width } = wait
  arrive()
  const { box, dialog } = await openDialog()
  const row = dialog.getByRole('button', { name: COPY })
  await expect([row.offsetHeight, row.offsetWidth], 'the box has the size of the command before the command is there').toEqual([height, width])
  document.body.dataset['waited'] = String(height)
  return { box, dialog }
}
const readToTheEnd = async (row: HTMLElement) => {
  const text = row.querySelector('code')!
  const last = row.ownerDocument.createRange()
  last.selectNodeContents(text)
  last.setStart(text.firstChild!, text.textContent.length - 1)
  const [end, box, mark] = [last, row, row.querySelector('[aria-hidden]')!].map(part => part.getBoundingClientRect()) as [DOMRect, DOMRect, DOMRect]
  await expect(end.width).toBeGreaterThan(0)
  await expect(end.right, 'the last character ends before the copy mark').toBeLessThanOrEqual(mark.left)
  await expect(end.bottom).toBeLessThanOrEqual(box.bottom)
  await expect(row.ownerDocument.defaultView!.getComputedStyle(text).maskImage, 'nothing fades').toBe('none')
}
const join = (computer: Computer) => update(state => ({ computers: [...state.computers!, computer] }))

export const AddComputerWithLinux: Story = {
  ...computersPage([STUDIO, { ...UBUNTU, name: 'Linux desktop', runnerVersion: '0.3.0', agents: [...ready, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }] }]),
  name: 'Add computer says where Grok Build runs',
  decorators: [opened(), ...pairing(), onMac],
  play: async () => {
    const { box } = await openDialog()
    await expect(box).toHaveAccessibleDescription(EVERY_AGENT)
  },
}

export const AddComputerEveryAgent: Story = {
  ...page('/router', { setup: () => { update({ computers: [] }); update(s => ({ session: { ...s.session, openAgents: ['claude', 'codex', 'grok'] } })) } }),
  name: 'Add computer for an account that may use every agent',
  decorators: [opened(), ...pairing(onceAsked), onMac],
  play: async () => {
    const { box, dialog } = await openDialog()
    await expect(box).toHaveAccessibleDescription(EVERY_AGENT)
    await waitFor(() => expect(dialog.getByText(/LEGAN_CODE=ABCD234\d bash/)).toBeVisible())
  },
}

export const AddComputerWaiting: Story = {
  ...computersPage([]),
  name: 'Add computer, waiting for a computer',
  decorators: [opened(), ...pairing(onceAsked), onMac],
  play: async () => {
    const { box, dialog } = await keepsHeight()
    await expect(box).toHaveAccessibleDescription(LEAD)
    await expect(dialog.getByRole('radio', { name: 'macOS / Linux' })).toBeChecked()
    await waitFor(() => expect(dialog.getByText(/LEGAN_CODE=ABCD234\d bash/)).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Paste into Terminal and press Enter.')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Waiting for your computer…')).toBeVisible())
    await waitFor(() => expect(dialog.getByText(/^Works once\. Expires in (10:00|9:5\d)$/)).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible())
    const group = dialog.getByRole('radiogroup', { name: 'System' })
    const row = dialog.getByRole('button', { name: COPY })
    await expect(group.getBoundingClientRect().width).toBe(row.getBoundingClientRect().width)
    await readToTheEnd(row)
  },
}

export const AddComputerWaitingAt360: Story = {
  ...inFrame('pages--add-computer-waiting', 360, 'Add computer on a phone'),
  name: 'Add computer at 360 px shows the command to its last character',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--add-computer-waiting', found => found.body.dataset['waited'] && found.querySelector('.btn.ac-cmd'))
    const row = within(doc.body).getByRole('button', { name: COPY })
    await expect(doc.body.dataset['waited'], 'the height before the command was there').toBe(String(row.offsetHeight))
    await readToTheEnd(row)
    const body = doc.querySelector('.dialog-body')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

export const AddComputerChecking: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, checking its agents',
  decorators: [opened(CHECKING), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Office desktop')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Connected')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Checking Claude Code and Codex on that computer…')).toBeVisible())
    await expect(dialog.queryByText('Waiting for your computer…')).toBeNull()
  },
}

export const AddComputerKeepsLayout: Story = {
  ...computersPage([]),
  name: 'Add computer, the body stays when a computer joins',
  decorators: [opened(), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    const command = dialog.getByRole('button', { name: COPY })
    const done = dialog.getByRole('button', { name: 'Done' })
    const system = dialog.getByRole('radiogroup', { name: 'System' })
    join(UBUNTU)
    const line = await dialog.findByText('Claude Code is ready.')
    await waitFor(() => expect(line.closest('.collapse')).toHaveAttribute('data-open'))
    await expect(line.closest('.collapse')).not.toHaveAttribute('data-at-rest')
    await waitFor(() => expect(line).toBeVisible())
    await expect(dialog.getByRole('button', { name: COPY })).toBe(command)
    await expect(dialog.getByRole('button', { name: 'Done' })).toBe(done)
    await expect(dialog.getByRole('radiogroup', { name: 'System' })).toBe(system)
    await waitFor(() => expect(done).toHaveFocus())
  },
}

export const AddComputerReady: Story = {
  ...computersPage([]),
  name: 'Add computer, connected and ready',
  decorators: [opened(UBUNTU), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Claude Code is ready.')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Codex is ready.')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
    await expect(dialog.queryByText(/Expires in/)).toBeNull()
    await expect(dialog.queryByText(UPDATES)).toBeNull()
    const edge = (el: HTMLElement) => Math.round(el.getBoundingClientRect().left)
    await expect(edge(dialog.getByText('Claude Code is ready.'))).toBe(edge(dialog.getByText('Office desktop')))
    await expect(getState().computer.machine).toBe('mach_ubuntu')
  },
}

export const AddSecondComputer: Story = {
  ...page('/router', { setup: () => update(s => ({ computers: [STUDIO], computer: { ...s.computer, machine: STUDIO.id } })) }),
  name: 'Add computer, a second one leaves the default computer as it was chosen',
  decorators: [opened(UBUNTU), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Connected')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
    await expect(getState().computer.machine).toBe(STUDIO.id)
  },
}

export const AddComputerWindowsJoins: Story = {
  ...computersPage([STUDIO]),
  name: 'Add computer, a Windows computer connects',
  decorators: [opened({ ...UBUNTU, id: 'mach_pc', name: 'Front desk', os: 'Windows 11 Pro' }), ...pairing(), Story => <OnWindows Story={Story} />],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Connected')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Legan doesn’t start work on Windows yet. Use a Mac or a Linux computer.')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toHaveFocus())
    await expect(getState().computer.machine).not.toBe('mach_pc')
  },
}

export const AddComputerAgentMissing: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, Codex missing',
  decorators: [opened(MISSING), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Codex is not installed.')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Claude Code is ready.')).toBeVisible())
    const how = dialog.getByRole('link', { name: 'How to install Codex' })
    await expect(how).toHaveTextContent(/^How to install/)
    await expect(how).toHaveAttribute('href', CODEX_SETUP)
    await expect(how).toHaveAttribute('target', '_blank')
    await expect(dialog.queryByRole('link', { name: 'How to install Claude Code' })).toBeNull()
    await expect(dialog.getByText(UPDATES)).toBeVisible()
  },
}
export const AddComputerNoAgent: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, no agent installed',
  decorators: [opened(NO_AGENT), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Claude Code is not installed.')).toBeVisible())
    await expect(dialog.getByText('Codex is not installed.')).toBeVisible()
    await expect(dialog.getByRole('link', { name: 'How to install Claude Code' })).toHaveAttribute('href', CLAUDE_SETUP)
    await expect(dialog.getByRole('link', { name: 'How to install Codex' })).toHaveAttribute('href', CODEX_SETUP)
    await expect(dialog.getAllByText(UPDATES)).toHaveLength(1)
  },
}

export const AddComputerSignedOut: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, Codex signed out',
  decorators: [opened(SIGNED_OUT), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText(/Codex is not signed in\. On that computer, run:/)).toBeVisible())
    const chip = dialog.getByRole('button', { name: 'Copy codex login' })
    const height = (el: HTMLElement) => el.closest<HTMLElement>('.pc-agent')!.offsetHeight
    await expect(height(chip)).toBe(height(dialog.getByText('Claude Code is ready.')))
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let copied: string | null = null
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied = text } }, configurable: true })
    try {
      await userEvent.click(chip)
      await waitFor(() => expect(copied).toBe('codex login'))
      await expect(await dialog.findByText('Copied')).toBeInTheDocument()
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete removable.clipboard
    }
  },
}

export const AddComputerWentBack: Story = {
  ...computersPage([]),
  name: 'Add computer, connected on an earlier version',
  decorators: [opened({ ...UBUNTU, runnerVersion: '0.2.170', updateAvailable: true, notTaken: { version: '0.2.171', why: 'went_back' } }), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Back on an earlier version. Runner 0.2.171 didn’t stay running here, so this computer went back to 0.2.170. It takes the next version by itself. You don’t need to do anything.')).toBeVisible())
    await expect(dialog.queryByText(/Update available/)).toBeNull()
  },
}

export const AddComputerNewVersionNotStarted: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, the new version didn’t start',
  decorators: [opened({ ...UBUNTU, runnerVersion: '0.2.170', updateAvailable: true, notTaken: { version: '0.2.171', why: 'not_started' } }), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('The new version didn’t start. Runner 0.2.171 didn’t start when this computer tried it, so it stays on 0.2.170. It takes the next version by itself. You don’t need to do anything.')).toBeVisible())
    await expect(dialog.queryByText(/Update available/)).toBeNull()
  },
}

const UPDATE = 'curl -fsSL https://legan.app/install.sh | bash'

export const AddComputerUpdateAvailable: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, an update is available',
  decorators: [opened({ ...UBUNTU, runnerVersion: '0.2.170', updateAvailable: true, updateCommand: UPDATE }), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('Update available. This computer has runner 0.2.170. It updates by itself when no Legan work runs on it. To update now, run this on it while no Legan work runs there:')).toBeVisible())
    await expect(dialog.getByRole('button', { name: `Copy ${UPDATE}` })).toBeVisible()
  },
}

export const AddComputerUpdateNeedsCommand: Story = {
  ...computersPage([]),
  name: 'Add computer, connected, the update needs a command',
  decorators: [opened({ ...UBUNTU, runnerVersion: '0.2.170', updateAvailable: true, notTaken: { version: '0.2.171', why: 'needs_command' }, updateCommand: UPDATE }), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText('This update needs a command. Runner 0.2.171 comes with a newer Node.js, which this computer can’t install by itself. To update, run this on it while no Legan work runs there:')).toBeVisible())
    await expect(dialog.getByRole('button', { name: `Copy ${UPDATE}` })).toBeVisible()
    await expect(dialog.queryByText(/Update available/)).toBeNull()
  },
}

export const AddComputerOthers: Story = {
  ...computersPage([STUDIO, THINKPAD]),
  name: 'Add computer, computers already on the account',
  decorators: [opened(), ...pairing(), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    const rows = dialog.getAllByText(/^(Studio Mac|ThinkPad|Waiting for your computer…)$/)
    await expect(rows.map(r => r.textContent)).toEqual(['Studio Mac', 'ThinkPad', 'Waiting for your computer…'])
    await waitFor(() => expect(dialog.getByText('Online')).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Offline')).toBeVisible())
    for (const row of rows) await expect(row.closest<HTMLElement>('.setlist-row')!.offsetHeight).toBe(48)
  },
}

export const AddComputerWindows: Story = {
  ...computersPage([]),
  name: 'Add computer on Windows',
  decorators: [opened(), ...pairing(onceAsked), Story => <OnWindows Story={Story} />],
  play: async () => {
    const { dialog } = await keepsHeight()
    await expect(dialog.getByRole('radio', { name: 'Windows' })).toBeChecked()
    await waitFor(() => expect(dialog.getByText(/\$env:LEGAN_CODE='ABCD234\d'; irm https:\/\/legan\.app\/install\.ps1 \| iex/)).toBeVisible())
    await readToTheEnd(dialog.getByRole('button', { name: COPY }))
    await waitFor(() => expect(dialog.getByText('Paste into PowerShell and press Enter. Open it normally, not as administrator. Legan doesn’t start work on Windows yet.')).toBeVisible())
    await userEvent.click(dialog.getByRole('radio', { name: 'macOS / Linux' }))
    await waitFor(() => expect(dialog.getByText('Paste into Terminal and press Enter.')).toBeVisible())
    await expect(dialog.queryByText(/not as administrator/)).toBeNull()
  },
}

export const AddComputerRefreshed: Story = {
  ...computersPage([]),
  name: 'Add computer, expired and refreshed',
  decorators: [opened(), ...pairing(shortFirst()), onMac],
  play: async () => {
    const { dialog } = await openDialog()
    await waitFor(() => expect(dialog.getByText(/LEGAN_CODE=FRESH234 bash/)).toBeVisible())
    await expect(dialog.queryByText(/STALE234/)).toBeNull()
    await waitFor(() => expect(dialog.getByText(/^Works once\. Expires in (10:00|9:5\d)$/)).toBeVisible())
  },
}

export const AddComputerError: Story = {
  ...computersPage([]),
  name: 'Add computer, can’t get a command',
  decorators: [opened(), ...pairing(async () => { throw Object.assign(new Error('Legan can’t be reached right now.'), { code: 'network' }) }), onMac],
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
    await waitFor(() => expect(dialog.getByText('Couldn’t get a command. Legan can’t be reached right now.')).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Try again' })).toBeVisible())
    await waitFor(() => expect(dialog.getByRole('button', { name: 'Done' })).toBeVisible())
    await waitFor(() => expect(dialog.getByText('Waiting for a command')).toBeVisible())
    await expect(dialog.queryByText('Waiting for your computer…')).toBeNull()
    await expect(dialog.getByText('Paste into Terminal and press Enter.')).not.toBeVisible()
  },
}

const copies = async () => {
    const { dialog } = await openDialog()
    const clipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
    let copied: string | null = null
    Object.defineProperty(navigator, 'clipboard', { value: { writeText: async (text: string) => { copied = text } }, configurable: true })
    try {
      await userEvent.click(dialog.getByText(/LEGAN_CODE=ABCD234\d bash/))
      await waitFor(() => expect(copied).toMatch(/^curl -fsSL https:\/\/legan\.app\/install\.sh \| LEGAN_CODE=ABCD234\d bash$/))
      await expect(await dialog.findByText('Copied')).toBeInTheDocument()
      await waitFor(() => expect(dialog.queryByText('Copied')).toBeNull(), { timeout: 3000 })
    } finally {
      if (clipboard) Object.defineProperty(navigator, 'clipboard', clipboard)
      else delete removable.clipboard
    }
}

export const AddComputerCopiedResets: Story = {
  ...computersPage([]),
  name: 'Add computer, copied mark goes back',
  decorators: [opened(), ...pairing(), onMac],
  play: copies,
}

let refreshes = 0
export const AddComputerRetryRefresh: Story = {
  ...computersPage([]),
  name: 'Add computer, try again after the command expires',
  decorators: [opened(), ...pairing(async () => {
    if (++refreshes === 2) throw new Error('Legan can’t be reached right now.')
    return refreshes === 1 ? code(400, 'STALE234') : code(600_000, 'FRESH234')
  }), onMac],
  beforeEach: () => {
    refreshes = 0
    const wait = window.setTimeout
    window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => wait(run, ms === 600_000 && refreshes === 1 ? 400 : ms, ...rest)) as typeof window.setTimeout
    return () => { window.setTimeout = wait }
  },
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'Add computer' }))
    const retry = await dialog.findByRole('button', { name: 'Try again' }, { timeout: 3000 })
    await expect(dialog.queryByRole('button', { name: COPY })).toBeNull()
    await expect(dialog.queryByText(/Getting a fresh command/)).toBeNull()
    await userEvent.click(retry)
    await expect(await dialog.findByText(/LEGAN_CODE=FRESH234 bash/)).toBeVisible()
    await expect(refreshes).toBe(3)
  },
}
export const AddComputerRetryRefreshDark: Story = { ...AddComputerRetryRefresh, name: 'Add computer, try again after the command expires, dark', globals: { theme: 'dark' } }

import { useState } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, ComputerAgent, MachineRepository } from '../../../../shared/index.ts'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { ApiError, api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { OverlayHost, SettingsPage } from '../../design-system/index.ts'
import { expectedErrors } from '../../design-system/testing/errors.ts'
import { ComputersPlace } from './computerFacts.ts'
import { ComputerSettings } from './computers.tsx'
import { ComputerPage } from './oneComputer.tsx'
import { Permissions } from './thisComputer.tsx'

const meta = {
  title: 'Pages/Computer',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'mach_studio'
const PATH = '/router/computer/' + ID
const HOME = '/router'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const repo = (name: string, changes: Partial<MachineRepository> = {}): MachineRepository => ({
  key: `github.com/${name}`, name: name.split('/').at(-1)!, defaultBranch: 'main', host: 'github', checks: [{ name: 'npm test', command: 'npm test' }, { name: 'npm run lint', command: 'npm run lint', online: false }], ...changes,
})
const CODEX_REACH = 'Codex can also read installed programs. It follows the instructions in your own Codex settings and rules, and it sees your own skills.'
const STUDIO: Computer = {
  id: ID, name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(1), detailsOld: false, pausedAt: null, atOnce: 2,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
  repos: [repo('kestrel/client-portal'), repo('kestrel/handbook', { checks: [], defaultBranch: 'trunk' })], commands: true, proxy: { address: '100.64.0.7:7777', name: 'studio' },
  runnerVersion: '0.3.0', updateAvailable: false,
}
const LINUX: Computer = { ...STUDIO, id: 'mach_linux', name: 'Build box', os: 'Ubuntu 24.04' }
const account = (id: string, machine: string): AgentAccount => ({ id, machine, agent: 'claude', method: 'oauth', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null })

const shows = (changes: Partial<Computer>, others: Computer[] = [], path = PATH) => page(path, { setup: () => update({ computers: [{ ...STUDIO, ...changes }, ...others] }) })
const region = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
const rowOf = (c: ReturnType<typeof within>, label: string) => c.getByText(label).closest('.setlist-row') as HTMLElement
const NO_WORK = 'Legan can’t work on Windows yet'
const noWork = async (c: ReturnType<typeof within>) => { await c.findByText(NO_WORK); return NO_WORK }
const greenMarks = (root: Element) => [...root.querySelectorAll('.pc-state')].filter(state => /^(Ready|Online|Shared|Connected)$/.test(state.textContent))
const noAddress = (root: HTMLElement) => expect(root.textContent).not.toContain('100.64')

async function withApi<K extends 'setPaused' | 'setAtOnce' | 'answerSame' | 'remove'>(name: K, stub: ReturnType<typeof api>['machines'][K], run: () => Promise<void>) {
  const machines = api().machines
  const before = machines[name]
  machines[name] = stub
  try { await run() } finally { machines[name] = before }
}

export const ComputerReady: Story = {
  ...shows({}, [LINUX]),
  name: 'One computer, online and ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('heading', { level: 1, name: 'Studio Mac' })).toBeVisible()
    await expect(c.getByText('macOS 16.2. Online.')).toBeVisible()
    const run = await region(canvasElement, 'What it can run')
    await expect(rowOf(run, 'Run commands')).toHaveTextContent('Ready')
    for (const label of ['Claude Code', 'Codex']) {
      const row = within(rowOf(run, label))
      await expect(row.getByText('Installed')).toBeVisible()
      await expect(row.getByText(/\. Ready for documents and chats\. Work orders need an account, below\.$/)).toBeVisible()
      await expect(greenMarks(rowOf(run, label))).toHaveLength(0)
    }
    const repos = await region(canvasElement, 'Repositories')
    await expect(rowOf(repos, 'kestrel/client-portal')).toHaveTextContent('Branch main. Checks: npm test, npm run lint')
    await expect(rowOf(repos, 'kestrel/handbook')).toHaveTextContent('Branch trunk. No checks yet, so a review shows none.')
    await expect((await region(canvasElement, 'Use its accounts from your other computers')).getByText('Shared')).toBeVisible()
    await expect(c.queryByText(/^As of/)).toBeNull()
    await noAddress(canvasElement)
    await expect(c.queryByText('Default computer')).toBeNull()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe(HOME))
  },
}

export const ComputerOwnFolder: Story = {
  ...shows({ agents: [{ ...STUDIO.agents[0]!, settings: 'too_wide' }, STUDIO.agents[1]!] }),
  name: 'A folder in Claude Code’s own settings stops documents and chats, and the row says so',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(rowOf(run, 'Claude Code')).toHaveTextContent('Documents and chats don’t start, because its own settings add a folder. To see which, run ~/.legan/bin/legan status there.')
    await expect(rowOf(run, 'Claude Code')).not.toHaveTextContent('Ready for documents and chats')
    await expect(rowOf(run, 'Codex')).toHaveTextContent('Ready for documents and chats.')
  },
}

export const ComputerWithAccount: Story = {
  ...page(PATH, { setup: () => update({ computers: [STUDIO], agentAccounts: [account('agac_claude', ID), { ...account('agac_codex', ID), agent: 'codex', state: 'expired' }] }) }),
  name: 'One computer, one account connected and one expired',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(rowOf(run, 'Claude Code')).toHaveTextContent('Version 2.1.347. Ready for documents and chats.')
    await expect(rowOf(run, 'Claude Code')).not.toHaveTextContent('Work orders need')
    await expect(rowOf(run, 'Codex')).toHaveTextContent('Its sign-in doesn’t work now. See Accounts, below.')
    await expect(rowOf(run, 'Codex')).not.toHaveTextContent('Ready')
    const accounts = await region(canvasElement, 'Accounts')
    await expect(accounts.getByText('Connected')).toBeVisible()
    await expect(accounts.getByText('Sign-in expired')).toBeVisible()
  },
}

function OutsideRouter() {
  useState(() => update({ computers: [STUDIO, LINUX] }))
  return <ComputerPage id={LINUX.id} builds={false} />
}

export const ComputerMakeDefault: Story = {
  render: () => <OutsideRouter />,
  name: 'One computer outside Router, making it the default',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Make default' }))
    await waitFor(() => expect(getState().computer.machine).toBe('mach_linux'))
    await expect(c.queryByRole('button', { name: 'Make default' })).toBeNull()
  },
}

function NoDefaultYet() {
  useState(() => update(s => ({ computers: [STUDIO, LINUX], computer: { ...s.computer, machine: 'mach_removed' } })))
  return <ComputerPage id={ID} builds={false} />
}

export const ComputerNoDefaultYet: Story = {
  render: () => <NoDefaultYet />,
  name: 'One computer outside Router, no default computer is saved and one press saves it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Make default' }))
    await waitFor(() => expect(getState().computer.machine).toBe(ID))
    await waitFor(() => expect(c.getByText('Default')).toBeVisible())
  },
}

export const ComputerPause: Story = {
  ...shows({}),
  name: 'One computer, pausing it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const toggle = await c.findByRole('switch', { name: 'Take new work' })
    await expect(toggle).toHaveAttribute('aria-checked', 'true')
    await withApi('setPaused', async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) }, async () => {
      await userEvent.click(toggle)
      await waitFor(() => expect(screen.getByText(/^Couldn’t pause “Studio Mac”\. Legan can’t be reached right now\./)).toBeVisible())
      await expect(toggle).toHaveAttribute('aria-checked', 'true')
      await expect(c.getByText('Work you start can run here.')).toBeVisible()
    })
    const asked: boolean[] = []
    await withApi('setPaused', async (_id, paused) => { asked.push(paused); return {} }, async () => {
      await userEvent.click(toggle)
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      await expect(c.getByText('Paused. Running work finishes. Nothing new starts here.')).toBeVisible()
      await waitFor(() => expect(screen.getByText('“Studio Mac” is paused')).toBeVisible())
      await expect(asked).toEqual([true])
      update({ computers: [{ ...STUDIO, pausedAt: ago(0) }] })
      await expect(toggle).toHaveAttribute('aria-checked', 'false')
      update({ computers: [{ ...STUDIO, pausedAt: null }] })
      await waitFor(() => expect(toggle).toHaveAttribute('aria-checked', 'true'))
    })
  },
}

export const ComputerJobsAtOnce: Story = {
  ...shows({}),
  name: 'One computer, how many jobs it does at once',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const pick = async (n: string) => {
      await userEvent.click(c.getByRole('button', { name: /^Jobs at once: / }))
      await userEvent.click(await screen.findByRole('menuitemradio', { name: n }))
    }
    await expect(await c.findByRole('button', { name: 'Jobs at once: 2' })).toBeVisible()
    await withApi('setAtOnce', async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) }, async () => {
      await pick('4')
      await waitFor(() => expect(screen.getByText(/^Couldn’t change “Studio Mac”\. Legan can’t be reached right now\./)).toBeVisible())
      await expect(c.getByRole('button', { name: 'Jobs at once: 2' })).toBeVisible()
    })
    const asked: number[] = []
    await withApi('setAtOnce', async (_id, atOnce) => { asked.push(atOnce); return {} }, async () => {
      await pick('3')
      await waitFor(() => expect(screen.getByText('“Studio Mac” does 3 jobs at once')).toBeVisible())
      await expect(c.getByRole('button', { name: 'Jobs at once: 3' })).toBeVisible()
      await expect(asked).toEqual([3])
      update({ computers: [{ ...STUDIO, atOnce: 1 }] })
      await waitFor(() => expect(c.getByRole('button', { name: 'Jobs at once: 1' })).toBeVisible())
    })
  },
}

export const ComputerPaused: Story = {
  ...shows({ pausedAt: ago(5) }),
  name: 'One computer, paused',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('switch', { name: 'Take new work' })).toHaveAttribute('aria-checked', 'false')
    await expect(c.getByText('Paused. Running work finishes. Nothing new starts here.')).toBeVisible()
    await expect(c.queryByText('Default computer')).toBeNull()
  },
}

const offline = async (canvasElement: HTMLElement, sections: string[]) => {
  for (const name of sections) await expect((await region(canvasElement, name)).getByText(/^As of [A-Z][a-z]{2} \d/)).toBeVisible()
  await expect(greenMarks(canvasElement.querySelector('.s-page')!)).toHaveLength(0)
  await noAddress(canvasElement)
}
const DETAILS = ['What it can run', 'Repositories', 'Use its accounts from your other computers']

export const ComputerOffline: Story = {
  ...shows({ status: 'offline', lastSeenAt: ago(120) }),
  name: 'One computer, offline',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('macOS 16.2. Offline, last seen 2 hours ago. Wake it up, or start Legan there.')).toBeVisible()
    await expect(c.getByText('Work you start can run here once it’s online.')).toBeVisible()
    await offline(canvasElement, DETAILS)
    await expect(c.getAllByText('Was installed')).toHaveLength(2)
    await expect(c.getAllByText('Was ready')).toHaveLength(1)
  },
}

export const ComputerOldDetails: Story = {
  ...shows({ status: 'offline', lastSeenAt: ago(60 * 24 * 3), detailsOld: true }),
  name: 'One computer, old details',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText(/These details may have changed since then\./)).toBeVisible()
    await offline(canvasElement, DETAILS)
  },
}

export const ComputerNeverConnected: Story = {
  ...shows({ status: 'offline', lastSeenAt: null, agents: [], repos: null, commands: null, proxy: null, runnerVersion: null }),
  name: 'One computer, not connected yet',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('macOS 16.2. Not connected yet.')).toBeVisible()
    await expect(c.queryByText(/not installed/i)).toBeNull()
    await expect(c.queryByRole('region', { name: 'Repositories' })).toBeNull()
  },
}

export const ComputerNoRepositories: Story = {
  ...shows({ repos: [], proxy: null, commands: null }),
  name: 'One computer, no repositories',
  play: async ({ canvasElement }) => {
    const repos = await region(canvasElement, 'Repositories')
    await expect(repos.getByText(/^Add your first repository\. Run this in its folder on Studio Mac\. Legan takes the install command from your lockfile/)).toBeVisible()
    await expect(repos.getByText(/legan repo add \.$/)).toBeVisible()
    await expect(rowOf(await region(canvasElement, 'What it can run'), 'Run commands')).toHaveTextContent('Not known yet')
    const sharing = await region(canvasElement, 'Use its accounts from your other computers')
    await expect(sharing.getByText('Not shared')).toBeVisible()
    await expect(sharing.getByText('~/.legan/bin/legan proxy on')).toBeVisible()
  },
}

const UPDATE = 'curl -fsSL https://legan.app/install.sh | bash'

export const ComputerOldRunner: Story = {
  ...shows({ repos: null, commands: null, proxy: null, runnerVersion: '0.2.0', updateAvailable: true, updateCommand: UPDATE }),
  name: 'One computer, an older Legan on it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect((await region(canvasElement, 'Repositories')).getByText(/^Legan on that computer needs an update before it can build\./)).toBeVisible()
    await expect(c.getByText('This computer has runner 0.2.0. It updates by itself when it’s online and no Legan work runs on it. To update now, run this command on it. Wait until no Legan work runs there, because the update stops that work. The computer keeps its settings.')).toBeVisible()
    const commands = [...canvasElement.querySelectorAll('.pc-terminal .cblock')]
    await expect(commands).toHaveLength(2)
    for (const command of commands) await expect(command).toHaveTextContent(UPDATE)
    await expect((await pageMain(canvasElement)).textContent).not.toMatch(/Add computer/)
    await expect(c.queryByText('Run commands')).toBeNull()
    await expect(c.queryByText('Not shared')).toBeNull()
  },
}

export const ComputerNoCommands: Story = {
  ...shows({ os: 'Ubuntu 24.04', name: 'Build box', commands: false }),
  name: 'One computer, it can’t run commands',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getByText('Build box can edit files but can’t run commands. Checks are reported as not run, and Codex can’t build there.')).toBeVisible()
    await expect(run.getByText('sudo apt install bubblewrap socat')).toBeVisible()
    await expect(run.getByText('Allow bubblewrap in AppArmor')).toBeVisible()
    await expect(run.queryByText('Check again')).toBeNull()
  },
}

const CODEX_STOPPED: Computer['agents'] = [{ id: 'codex', name: 'Codex', version: '0.177.3', model: null, problem: 'sandbox' }]
export const ComputerCodexSandbox: Story = {
  ...shows({ os: 'Ubuntu 24.04', name: 'Build box', commands: true, agents: CODEX_STOPPED }),
  name: 'One computer, commands run and only Codex can’t start its sandbox',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getByText(/^Commands already run in a safety sandbox there\./)).toHaveTextContent('run ~/.legan/bin/legan status on that computer.')
    await expect(run.queryByText(/apparmor|bubblewrap|Check again/i)).toBeNull()
  },
}

export const ComputerCodexSandboxNoRepositories: Story = {
  ...shows({ os: 'Ubuntu 24.04', name: 'Build box', commands: null, repos: [], agents: CODEX_STOPPED }),
  name: 'One computer without repositories, only Codex can’t start its sandbox',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getAllByText('Install bubblewrap and Ubuntu’s rules')).toHaveLength(1)
    await expect(run.getByText('Load Ubuntu’s rule for bubblewrap')).toBeVisible()
    await expect(run.queryByText('Allow bubblewrap in AppArmor')).toBeNull()
    await expect(run.queryByText('Check again')).toBeNull()
  },
}

const DEBIAN = { os: 'Debian GNU/Linux 12 (bookworm)', name: 'Build box' }
export const ComputerCodexSandboxDebian: Story = {
  ...shows({ ...DEBIAN, commands: true, agents: CODEX_STOPPED }),
  name: 'One computer with Debian, only Codex can’t start its sandbox',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getByText('sudo apt install bubblewrap')).toBeVisible()
    await expect(run.queryByText(/Ubuntu|AppArmor/)).toBeNull()
  },
}

export const ComputerNoCommandsDebian: Story = {
  ...shows({ ...DEBIAN, commands: false }),
  name: 'One computer with Debian, it can’t run commands',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getByText('sudo apt install bubblewrap socat')).toBeVisible()
    await expect(run.queryByText(/Ubuntu|AppArmor/)).toBeNull()
  },
}

const wrongFolder = (name: string, claude: string | undefined, codex: string | undefined, says: RegExp, times: number): Story => ({
  ...shows({ os: 'Ubuntu 24.04', name: 'Build box', commands: true, agents: [{ ...STUDIO.agents[0]!, ...(claude && { problem: claude }) }, { ...STUDIO.agents[1]!, ...(codex && { problem: codex }) }] }),
  name,
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    await expect(run.getAllByText(says)).toHaveLength(times)
  },
})
export const ComputerWrongOwnFolder: Story = wrongFolder('One computer, Claude Code uses a wrong folder', 'own_folder', undefined, /^CLAUDE_CONFIG_DIR on that computer is set to your home folder/, 1)
export const ComputerWrongLeganFolder: Story = wrongFolder('One computer, Legan uses a wrong folder', 'legan_folder', 'legan_folder', /^LEGAN_HOME on that computer is set to your home folder/, 2)
export const ComputerWrongSystemFolder: Story = wrongFolder('One computer, a folder setting names a system folder', 'system_folder', 'system_folder', /^A folder setting on that computer/, 2)
export const ComputerWrongCodexFolder: Story = wrongFolder('One computer, Legan’s folder is where Codex always reads', undefined, 'codex_folder', /^Legan’s own folder on that computer is in a system folder .* run a fresh command from Add computer in the same terminal\. After that, remove the old computer here\.$/, 1)

export const ComputerWindows: Story = {
  ...shows({ os: 'Windows 11', name: 'Front desk', repos: [], commands: false, proxy: null }),
  name: 'One computer, Windows',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(rowOf(c, await noWork(c))).toHaveTextContent('Add a Mac or a Linux computer.')
    await expect(c.queryByRole('switch', { name: 'Take new work' })).toBeNull()
    const run = await region(canvasElement, 'What it can run')
    for (const label of ['Claude Code', 'Codex']) await expect(rowOf(run, label)).toHaveTextContent(/Version [0-9.]+\.\s*Installed$/)
    await expect(greenMarks(await pageMain(canvasElement))).toHaveLength(0)
    await expect(c.queryByRole('region', { name: 'Repositories' })).toBeNull()
    await expect(canvasElement.textContent).not.toMatch(/Ready for|Work you start can run here/)
    await expect(c.queryByText('Run commands')).toBeNull()
    await expect(c.queryByText(/legan repo add/)).toBeNull()
    await expect(c.queryByRole('region', { name: 'Use its accounts from your other computers' })).toBeNull()
  },
}

export const ComputerNotFound: Story = {
  ...shows({}, [], '/router/computer/mach_gone'),
  name: 'One computer, not found',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('Computer not found')).toBeVisible()
    await userEvent.click(within(canvasElement.querySelector<HTMLElement>('.s-page')!).getByRole('link', { name: 'My computers' }))
    await waitFor(() => expect(getRoute().path).toBe(HOME))
  },
}

export const ComputerRemove: Story = {
  ...shows({}, [LINUX]),
  name: 'One computer, removing it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const press = async () => {
      await userEvent.click(await c.findByRole('button', { name: 'Remove' }))
      const box = await screen.findByRole('alertdialog', { name: 'Remove “Studio Mac”?' })
      await waitFor(() => expect(within(box).getByText(/^Legan stops the builds running on it and signs it out at once\./)).toBeVisible())
      await userEvent.click(within(box).getByRole('button', { name: 'Remove computer' }))
    }
    await withApi('remove', async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) }, async () => {
      await press()
      await waitFor(() => expect(screen.getByText(/^Couldn’t remove this computer\. Legan can’t be reached right now\./)).toBeVisible())
      await expect(getRoute().path).toBe(PATH)
      await userEvent.click(screen.getByRole('button', { name: 'Cancel' }))
      await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    })
    await withApi('remove', async () => { update({ computers: [LINUX] }) }, async () => {
      await press()
      await waitFor(() => expect(getRoute().path).toBe(HOME))
      await waitFor(() => expect(screen.getByText('“Studio Mac” removed')).toBeVisible())
      await expect(screen.queryByText('“Studio Mac” was removed')).toBeNull()
    })
    navigate('/router/computer/mach_linux')
    await c.findByRole('heading', { level: 1, name: 'Build box' })
    update({ computers: [] })
    await waitFor(() => expect(getRoute().path).toBe(HOME))
    await waitFor(() => expect(screen.getByText('“Build box” was removed')).toBeVisible())
  },
}

export const ComputerConnectedAgain: Story = {
  ...shows({}, [LINUX]),
  name: 'One computer, connected again and still listed',
  play: async ({ canvasElement }) => {
    const message = 'It was connected again after you opened this page. To remove it, open it from the list of computers.'
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Remove' }))
    const box = await screen.findByRole('alertdialog', { name: 'Remove “Studio Mac”?' })
    await withApi('remove', async () => { throw new ApiError({ code: 'computer_paired_again', message, status: 409 }) }, async () => {
      await userEvent.click(within(box).getByRole('button', { name: 'Remove computer' }))
      const refusal = await within(box).findByText(`Couldn’t remove this computer. ${message}`)
      await waitFor(() => expect(box).toBeVisible())
      await expect(refusal).toBeVisible()
      await expect(screen.queryByText(/^“Studio Mac” (was )?removed$/)).toBeNull()
      for (const element of [box, refusal]) {
        const { left, right, top, bottom } = element.getBoundingClientRect()
        await expect(left).toBeGreaterThanOrEqual(0)
        await expect(right).toBeLessThanOrEqual(window.innerWidth)
        await expect(top).toBeGreaterThanOrEqual(0)
        await expect(bottom).toBeLessThanOrEqual(window.innerHeight)
        await expect(element.scrollWidth).toBeLessThanOrEqual(element.clientWidth)
        await expect(element.scrollHeight).toBeLessThanOrEqual(element.clientHeight)
      }
    })
  },
}

export const ComputerReplacedWhileOpen: Story = {
  ...shows({}, [LINUX]),
  name: 'One computer, connected again while its page is open',
  play: async ({ canvasElement }) => {
    await within(canvasElement).findByRole('heading', { level: 1, name: 'Studio Mac' })
    update({ computers: [{ ...STUDIO, id: 'mach_studio_again' }, LINUX] })
    await waitFor(() => expect(getRoute().path).toBe('/router/computer/mach_studio_again'))
    await waitFor(() => expect(screen.getByText('“Studio Mac” was connected again')).toBeVisible())
    await expect(within(canvasElement).getByRole('heading', { level: 1, name: 'Studio Mac' })).toBeVisible()
    await expect(screen.queryByText('“Studio Mac” was removed')).toBeNull()
  },
}

const LONG = 'may-tinh-phong-thiet-ke-'.repeat(5).slice(0, 100)
const MANY = Array.from({ length: 100 }, (_, i) => repo(`cong-ty-tu-van-va-thiet-ke-kestrel/${i === 40 ? 'he-thong-quan-ly-ho-so-khach-hang-doanh-nghiep-va-to-chuc-phi-loi-nhuan-toan-quoc-2027' : `du-an-${i + 1}`}`, i === 40
  ? { name: 'Cổng thông tin khách hàng', problem: 'The folder is gone from this computer.', checks: [{ name: 'npm run test:toan-bo -- --reporter=dot --workspace=he-thong-quan-ly-ho-so-khach-h…', command: 'npm run test' }] }
  : {}))
const WORST: Partial<Computer> = { name: LONG, repos: MANY, commands: false, os: 'Ubuntu 24.04', updateAvailable: true, agents: [{ ...STUDIO.agents[0]!, problem: 'outdated' }, { ...STUDIO.agents[1]!, problem: 'signed_out' }] }

export const ComputerWorstCase: Story = {
  ...shows(WORST, [LINUX]),
  name: 'One computer, worst case',
  play: async ({ canvasElement }) => {
    const repos = await region(canvasElement, 'Repositories')
    const rows = () => canvasElement.querySelectorAll('.pc-detail .setlist-label')
    const problem = repos.getByText('The folder is gone from this computer.').closest<HTMLElement>('.setlist-row')!
    await expect(problem).toHaveTextContent('Named “Cổng thông tin khách hàng”.')
    await expect(problem.previousElementSibling).toBeNull()
    const more = repos.getByRole('button', { name: 'Show 90 more repositories' })
    await userEvent.click(more)
    await expect(rows().length).toBe(103)
    await userEvent.click(repos.getByRole('button', { name: 'Show fewer repositories' }))
    await expect(rows().length).toBe(13)
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

const fits = (id: string, heading: string): Story['play'] => async ({ canvasElement }) => {
  const { doc } = await frameReady(canvasElement, id, found => found.querySelector('.s-page h1')?.textContent === heading)
  const body = doc.querySelector('.s-panel')!
  await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  for (const control of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text)')) {
    const { left, right } = control.getBoundingClientRect()
    await expect(left).toBeGreaterThanOrEqual(0)
    await expect(right, control.textContent).toBeLessThanOrEqual(320)
  }
}

const SAME = 'Is this the same computer?'
const EARLIER = { id: 'mach_earlier', lastSeenAt: ago(180), holds: false, hub: false }
const HELD = 'What you turned off there stays off here until you answer or that computer is online again. If you answer no, it is turned on here.'
const LONG_NAME = 'Máy tính để bàn của Phòng Thiết kế và Truyền thông Nguyễn Thị Phương Thảo, tầng mười bốn, Đà Nẵng'

export const ComputerSameAsBefore: Story = {
  ...shows({ sameAs: EARLIER }, [LINUX]),
  name: 'One computer, the page asks if it is an earlier one',
  play: async ({ canvasElement }) => {
    const row = rowOf(await region(canvasElement, SAME), SAME)
    await expect(row).toHaveTextContent('An earlier entry “Studio Mac” was last seen')
    await expect(row).toHaveTextContent('If you answer yes, Legan moves your choices here and removes that entry. Work still set to that entry ends.')
    await expect(row).not.toHaveTextContent(HELD)
    await expect(row).not.toHaveTextContent('hub connections')
    const sent: unknown[] = []
    const busy = 'A job is using this computer’s accounts or waiting for them. Answer again when it has ended.'
    await withApi('answerSame', async (...given) => { sent.push(given); throw new ApiError({ status: 409, code: 'computer_busy', message: busy }) }, async () => {
      await userEvent.click(within(row).getByRole('button', { name: 'Yes, same computer' }))
      await waitFor(() => expect(within(row).getByRole('status')).toHaveTextContent(busy))
      await expect(within(row).getByRole('button', { name: 'Yes, same computer' })).toBeEnabled()
    })
    await withApi('answerSame', async (...given) => void sent.push(given), async () => {
      await userEvent.click(within(row).getByRole('button', { name: 'No, another one' }))
      await waitFor(() => expect(within(canvasElement).queryByText(SAME)).toBeNull())
    })
    await expect(sent).toEqual([[ID, 'mach_earlier', true], [ID, 'mach_earlier', false]])
  },
}

export const ComputerSameAsBeforeHeld: Story = {
  ...shows({ name: LONG_NAME, sameAs: { ...EARLIER, holds: true, hub: true } }, [LINUX]),
  name: 'One computer, the page asks and something stays off until the answer',
  play: async ({ canvasElement }) => {
    const row = rowOf(await region(canvasElement, SAME), SAME)
    await expect(row).toHaveTextContent('Its hub connections end, so set them up again afterwards.')
    await expect(row).toHaveTextContent(HELD)
  },
}

export const ComputerSameAsBeforeAt320: Story = { ...inFrame('pages--computer-same-as-before-held', 320, 'The question at 320 pixels'), name: 'One computer, the page asks, 320 px', play: fits('pages--computer-same-as-before-held', LONG_NAME) }

export const ComputersSameAsBefore: Story = {
  ...shows({ sameAs: EARLIER }, [LINUX], HOME),
  name: 'Computers, one may be an earlier one',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByRole('link', { name: /^Studio Mac/ })).toHaveTextContent(SAME)
    await expect(c.getByRole('link', { name: /^Build box/ })).not.toHaveTextContent(SAME)
  },
}

function WindowsWithoutFactory() {
  useState(() => update({ computers: [{ ...STUDIO, os: 'Windows 11', name: 'Front desk' }, LINUX] }))
  return <ComputerPage id={ID} builds={false} />
}

export const ComputerWindowsWithoutFactory: Story = {
  render: () => <WindowsWithoutFactory />,
  name: 'One computer, Windows, the software factory is off',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(rowOf(c, await noWork(c))).toHaveTextContent('Add a Mac or a Linux computer.')
    await expect(c.queryByRole('switch', { name: 'Take new work' })).toBeNull()
    const run = await region(canvasElement, 'What it can run')
    for (const label of ['Claude Code', 'Codex']) await expect(rowOf(run, label)).toHaveTextContent(/Version [0-9.]+\.\s*Installed$/)
    await expect(greenMarks(canvasElement)).toHaveLength(0)
    await expect(c.queryByRole('button', { name: 'Make default' })).toBeNull()
    await expect(canvasElement.textContent).not.toMatch(/Ready|Work you start can run here|repositor|work order/i)
  },
}

export const ComputerWorstCaseAt320: Story = { ...inFrame('pages--computer-worst-case', 320, 'One computer at 320 pixels'), name: 'One computer, worst case at 320 px', play: fits('pages--computer-worst-case', LONG) }

const LONG_VIETNAMESE = 'Máy tính xách tay của phòng thiết kế và truyền thông, tầng hai, trụ sở Thành phố Hồ Chí Minh'
const NEXT = ' It updates by itself when it’s online and no Legan work runs there. You don’t need to do anything.'
const notTaken = (why: NonNullable<Computer['notTaken']>['why'], name: string, title: string, says: string): Story => {
  const computer = { name: LONG_VIETNAMESE, runnerVersion: '0.2.170', updateAvailable: true, notTaken: { version: '0.2.171', why } }
  return {
    ...shows(computer),
    name,
    play: async ({ canvasElement }) => {
      const c = within(canvasElement)
      await expect(await c.findByText(title)).toBeVisible()
      await expect(c.getByText(says + NEXT)).toBeVisible()
      await expect(c.queryByText('Update available')).toBeNull()
      update({ computers: [{ ...STUDIO, runnerVersion: '0.2.170', updateAvailable: true }] })
      await expect(await c.findByText('Update available')).toBeVisible()
      await expect(c.queryByText(title)).toBeNull()
      update({ computers: [{ ...STUDIO, ...computer }] })
      await expect(await c.findByText(says + NEXT)).toBeVisible()
    },
  }
}

export const ComputerOldRunnerWithoutCommand: Story = {
  ...shows({ repos: null, commands: null, proxy: null, runnerVersion: '0.2.0', updateAvailable: true }),
  name: 'One computer, an older Legan on it, and no command came with it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('This computer has runner 0.2.0. It updates by itself when it’s online and no Legan work runs on it.')).toBeVisible()
    await expect(canvasElement.querySelector('.pc-terminal')).toBeNull()
    await expect((await pageMain(canvasElement)).textContent).not.toMatch(/To update now|Add computer/)
  },
}

export const ComputerOldRunnerAt320: Story = { ...inFrame('pages--computer-old-runner', 320, 'One computer at 320 pixels'), name: 'One computer, an older Legan on it at 320 px', play: fits('pages--computer-old-runner', STUDIO.name) }

export const ComputerWentBack: Story = notTaken('went_back', 'One computer, back on an earlier version', 'Back on an earlier version', 'Runner 0.2.171 didn’t stay running here, so this computer went back to 0.2.170.')

export const ComputerWentBackAt320: Story = { ...inFrame('pages--computer-went-back', 320, 'One computer at 320 pixels'), name: 'One computer, back on an earlier version at 320 px', play: fits('pages--computer-went-back', LONG_VIETNAMESE) }

export const ComputerNewVersionNotStarted: Story = notTaken('not_started', 'One computer, the new version didn’t start', 'The new version didn’t start', 'Runner 0.2.171 didn’t start when this computer tried it, so it stays on 0.2.170.')

export const ComputerNewVersionNotStartedAt320: Story = { ...inFrame('pages--computer-new-version-not-started', 320, 'One computer at 320 pixels'), name: 'One computer, the new version didn’t start at 320 px', play: fits('pages--computer-new-version-not-started', LONG_VIETNAMESE) }

const needsCommand = (os: string, updateCommand: string, name: string): Story => ({
  ...shows({ os, name: LONG_VIETNAMESE, runnerVersion: '0.2.170', updateAvailable: true, notTaken: { version: '0.2.171', why: 'needs_command' }, updateCommand }),
  name,
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText('This update needs a command')).toBeVisible()
    await expect(c.getByText('Runner 0.2.171 comes with a newer Node.js, which this computer can’t install on its own. To update, run this command on it while no Legan work runs there. Until then it goes on with 0.2.170.')).toBeVisible()
    await expect(canvasElement.querySelector('.pc-terminal .cblock')).toHaveTextContent(updateCommand)
    await expect(c.getByText(`Legan on ${LONG_VIETNAMESE} is out of date. Run the command for the update on that computer, then its accounts show here.`)).toBeVisible()
    await expect(canvasElement.textContent).not.toMatch(/Update available|on its own when/)
  },
})

export const ComputerUpdateNeedsCommand: Story = needsCommand('macOS 16.2', UPDATE, 'One computer, the update needs a command')

export const ComputerUpdateNeedsCommandAt320: Story = { ...inFrame('pages--computer-update-needs-command', 320, 'One computer at 320 pixels'), name: 'One computer, the update needs a command at 320 px', play: fits('pages--computer-update-needs-command', LONG_VIETNAMESE) }

export const ComputerUpdateNeedsCommandWindows: Story = needsCommand('Windows 11', 'irm https://legan.app/install.ps1 | iex', 'One Windows computer, the update needs a command')

const EVERY = () => update({
    agentAccounts: [account('acc_studio', ID)],
    computers: [
      STUDIO, { ...LINUX, repos: [] }, { ...STUDIO, id: 'mach_win', name: 'Front desk', os: 'Windows 11', repos: [], commands: false },
      { ...LINUX, id: 'mach_off', name: 'Máy của Tuấn', status: 'offline', lastSeenAt: ago(120) }, { ...STUDIO, id: 'mach_paused', name: 'Meeting room', pausedAt: ago(5) },
      { ...LINUX, id: 'mach_none', name: 'Laptop', agents: [{ ...STUDIO.agents[1]!, problem: 'signed_out' }] }, { ...LINUX, id: 'mach_worst', ...WORST },
      { ...LINUX, id: 'mach_new', name: 'New Mac', status: 'offline', lastSeenAt: null, agents: [], repos: null, commands: null, proxy: null },
    ],
  })
function EveryComputer() {
  useState(EVERY)
  return <OverlayHost><ComputersPlace value={{ list: '/router', one: id => `/router/computer/${id}` }}><ComputerSettings /></ComputersPlace></OverlayHost>
}

export const ComputersList: Story = {
  render: () => <EveryComputer />,
  name: 'Computers, every state in one line',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const line = async (name: string, state: string, text: string) => {
      const row = await c.findByRole('link', { name: new RegExp('^' + name) })
      await expect(row.querySelector('.setlist-note')!.textContent).toBe(text)
      await expect(row.querySelector('.pc-state')!.textContent).toBe(state)
    }
    await line('Studio Mac', 'Online', 'macOS 16.2, 2 repositories, 1 account connected')
    await line('Build box', 'Online', 'Ubuntu 24.04, no repositories yet, no account connected')
    await line('Front desk', 'Online', 'Windows 11. Legan can’t work on Windows yet.')
    await expect((await c.findByRole('link', { name: /^Front desk/ })).querySelectorAll('.pc-state .tone-review')).toHaveLength(0)
    await expect((await c.findByRole('link', { name: /^Build box/ })).querySelectorAll('.pc-state .tone-review')).toHaveLength(1)
    await line('Máy của Tuấn', 'Offline', 'Last seen 2 hours ago. Wake it up, or start Legan there.')
    await line('Meeting room', 'Paused', 'Paused. Running work finishes. Nothing new starts here.')
    await line('Laptop', 'Not ready', 'Ubuntu 24.04, Claude Code not installed, Codex not signed in')
    await line('New Mac', 'Offline', 'Not connected yet')
    const may = await region(canvasElement, 'What Legan may do')
    await expect(rowOf(may, 'Run commands for work orders')).toHaveTextContent('Allowed')
    await expect(rowOf(may, 'Search the web')).toHaveTextContent('unless the issue came from a mail or holds anything forwarded, quoted or attached')
    await expect(rowOf(may, 'Run commands for documents and chats')).toHaveTextContent('Codex only')
    await expect(rowOf(may, 'Change your own working folder')).toHaveTextContent('Blocked')
    await expect(rowOf(may, 'Read files outside the repository during a build')).toHaveTextContent('Blocked')
    await expect(rowOf(may, 'Use the internet during a build')).toHaveTextContent('Only your install command can. Checks you allowed to use it wait for your yes after the build.')
    await expect(rowOf(may, 'Open files outside the issue’s folder')).toHaveTextContent(`A document or chat you start in the app reaches only its own folder, and the web. ${CODEX_REACH}`)
    await expect(c.getByRole('link', { name: /^Studio Mac/ })).toHaveAttribute('href', expect.stringMatching(/\/router\/computer\/mach_studio$/))
  },
}

function WithoutFactory() {
  useState(() => update({ computers: [STUDIO], agentAccounts: [{ ...account('agac_claude', ID), connectedAt: ago(9000) }, { ...account('agac_codex', ID), agent: 'codex', state: 'disconnected' }] }))
  return <OverlayHost><ComputerPage id={ID} builds={false} /><SettingsPage className="s-page"><Permissions builds={false} /></SettingsPage></OverlayHost>
}

export const ComputerWithoutFactory: Story = {
  render: () => <WithoutFactory />,
  name: 'One computer, the software factory is off',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByRole('switch', { name: 'Take new work' })).toBeVisible()
    await expect(c.getAllByText('Ready')).toHaveLength(1)
    const run = await region(canvasElement, 'What it can run')
    await expect(rowOf(run, 'Codex')).toHaveTextContent('You disconnected its account, so Legan doesn’t use it. See Accounts, below.')
    const accounts = await region(canvasElement, 'Accounts')
    await expect(accounts.getByText('Connected')).toBeVisible()
    await expect(accounts.getByText('Disconnected')).toBeVisible()
    const machines = api().machines
    const before = { ...machines }
    machines.connectAccount = async () => ({ ...account('agac_codex', ID), agent: 'codex', connectedAt: ago(0) })
    machines.disconnectAccount = async () => {}
    try {
      await userEvent.click(accounts.getByRole('button', { name: 'Connect Codex' }))
      await expect(await accounts.findByRole('button', { name: 'Actions for the Codex account' })).toBeVisible()
      await userEvent.click(accounts.getByRole('button', { name: 'Actions for the Claude Code account' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect account' }))
      await userEvent.click(within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Disconnect account' }))
      await expect(await accounts.findByRole('button', { name: 'Connect Claude Code' })).toBeVisible()
    } finally {
      Object.assign(machines, before)
    }
    await expect(c.getByRole('button', { name: 'Remove' })).toBeVisible()
    await expect(canvasElement.textContent).not.toMatch(/repositor|work order|proxy|Tailscale|sandbox/i)
    await expect(rowOf(c, 'Run commands for documents and chats')).toHaveTextContent('Codex only')
    await expect(rowOf(c, 'Open files outside the issue’s folder')).toHaveTextContent(`Work you start in the app reaches only its own folder, and the web. ${CODEX_REACH}`)
  },
}

const mayDo = (builds: boolean, reach: string): Story => ({
  render: () => <SettingsPage className="s-page"><Permissions builds={builds} /></SettingsPage>,
  play: async ({ canvasElement }) => {
    const may = await region(canvasElement, 'What Legan may do')
    const row = rowOf(may, 'Open files outside the issue’s folder')
    await expect(row).toHaveTextContent(reach)
    await expect(row).toHaveTextContent('Blocked')
    await expect(rowOf(may, 'Run commands for documents and chats')).toHaveTextContent('Claude Code can’t. Codex can, inside the issue’s folder and with no network.')
    if (builds) await expect(rowOf(may, 'Use the internet during a build')).toHaveTextContent('Only your install command can. Checks you allowed to use it wait for your yes after the build.')
  },
})

export const WhatLeganMayDo: Story = { ...mayDo(true, `A document or chat you start in the app reaches only its own folder, and the web. ${CODEX_REACH}`), name: 'What Legan may do' }

export const WhatLeganMayDoOnAPhone: Story = { ...inFrame('pages--what-legan-may-do', 390, 'What Legan may do on a phone'), name: 'What Legan may do, 390 px' }

export const WhatLeganMayDoWithoutFactory: Story = { ...mayDo(false, `Work you start in the app reaches only its own folder, and the web. ${CODEX_REACH}`), name: 'What Legan may do, the software factory is off' }

const unreadable = { repos: { length: Symbol('broken') } as never }
export const ComputersOneUnreadable: Story = {
  ...page(HOME, { setup: () => update({ computers: [{ ...STUDIO, ...unreadable }, { ...LINUX, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'constructor' }] }] }), beforeEach: expectedErrors }),
  name: 'Computers, one reports something Legan can’t read',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const list = within(await pageMain(canvasElement))
    await expect(await list.findByRole('link', { name: /^Build box/ })).toBeVisible()
    await userEvent.click(list.getByRole('link', { name: /^Studio Mac/ }))
    await expect(await c.findByText('Legan can’t read this part of the report')).toBeVisible()
    await expect(c.getByRole('button', { name: 'Remove' })).toBeEnabled()
  },
}

const GROK: ComputerAgent = { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }
const NO_GROK: ComputerAgent = { ...GROK, version: '', problem: 'missing' }
const GROK_INSTALL = 'curl -fsSL https://x.ai/cli/install.sh | bash'
const problemMarks = (row: HTMLElement) => row.querySelectorAll('.tone-pending, .tone-error')
const grokRow = async (canvasElement: HTMLElement) => rowOf(await region(canvasElement, 'What it can run'), 'Grok Build')
const showsGrok = (grok: ComputerAgent | null, changes: Partial<Computer> = {}, accounts: AgentAccount[] = []) => page(PATH, {
  setup: () => update({ computers: [{ ...STUDIO, os: 'Ubuntu 24.04', name: 'Build box', agents: [...STUDIO.agents, ...(grok ? [grok] : [])], ...changes }], agentAccounts: accounts }),
})
const fitsWith = (id: string, says: RegExp): Story['play'] => async ({ canvasElement }) => {
  const { doc } = await frameReady(canvasElement, id, found => says.test(found.querySelector('.s-page')?.textContent ?? ''))
  const body = doc.querySelector('.s-panel')!
  await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
}

export const ComputerThreeAgents: Story = {
  ...showsGrok(GROK, {}, [
    account('acc_claude', ID), { ...account('acc_codex', ID), agent: 'codex', method: 'chatgpt', plan: 'plus' },
    { ...account('acc_grok', ID), agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account' },
  ]),
  name: 'One computer with Claude Code, Codex and Grok Build',
  play: async ({ canvasElement }) => {
    const run = await region(canvasElement, 'What it can run')
    for (const [label, version] of [['Claude Code', '2.1.347'], ['Codex', '0.177.3'], ['Grok Build', '1.0.121']] as const) {
      await expect(rowOf(run, label)).toHaveTextContent(`Version ${version}. Ready for documents and chats.`)
      await expect(within(rowOf(run, label)).getByText('Installed')).toBeVisible()
    }
    await expect(problemMarks(rowOf(run, 'Grok Build'))).toHaveLength(0)
    const accounts = await region(canvasElement, 'Accounts')
    await expect(accounts.getAllByText('Connected')).toHaveLength(3)
    await expect(rowOf(accounts, 'Grok Build')).toHaveTextContent('grok.com account')
  },
}

export const ComputerThreeAgentsAt360: Story = { ...inFrame('pages--computer-three-agents', 360, 'One computer with three agents, on a phone'), name: 'One computer with three agents at 360 px', play: fitsWith('pages--computer-three-agents', /1\.0\.121/) }

export const ComputerGrokNotInstalled: Story = {
  ...showsGrok(NO_GROK, {}, [account('acc_claude', ID)]),
  name: 'Grok Build not installed is one quiet row with the way to install it',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Grok Build is not installed. To install it, run on that computer:')
    await expect(within(row).getByRole('button', { name: `Copy ${GROK_INSTALL}` })).toBeVisible()
    await expect(within(row).queryByRole('link')).toBeNull()
    await expect(within(row).getByText('Not installed')).toBeVisible()
    await expect(problemMarks(row)).toHaveLength(0)
    const accounts = await region(canvasElement, 'Accounts')
    await expect(accounts.getByText('Connected')).toBeVisible()
    await expect(accounts.queryByText('Grok Build')).toBeNull()
  },
}

export const ComputerGrokNotInstalledAt360: Story = { ...inFrame('pages--computer-grok-not-installed', 360, 'Grok Build not installed, on a phone'), name: 'Grok Build not installed at 360 px', play: fitsWith('pages--computer-grok-not-installed', /To install it, run/) }

export const ComputerGrokNotReported: Story = {
  ...showsGrok(null, {}, [account('acc_claude', ID)]),
  name: 'Computers without Grok Build name only Claude Code and Codex',
  play: async ({ canvasElement }) => {
    const names = (part: ReturnType<typeof within>) => part.getAllByText(/^(Claude Code|Codex|Grok Build)( Max)?$/).map((label: HTMLElement) => label.textContent)
    const run = await region(canvasElement, 'What it can run')
    await expect(names(run)).toEqual(['Claude Code', 'Codex'])
    await expect(rowOf(run, 'Claude Code')).toHaveTextContent('Version 2.1.347. Ready for documents and chats.')
    await expect(rowOf(run, 'Codex')).toHaveTextContent('Version 0.177.3. Ready for documents and chats.')
    await expect(names(await region(canvasElement, 'Accounts'))).toEqual(['Claude Code Max', 'Codex'])
    await expect(canvasElement).not.toHaveTextContent(/Grok|xAI/)
  },
}

export const ComputerGrokTooOld: Story = {
  ...showsGrok({ ...GROK, version: '1.0.99', problem: 'outdated' }),
  name: 'Grok Build too old says which version Legan needs',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Grok Build 1.0.99 is too old. Legan needs 1.0.121 or newer.')
    await expect(within(row).getByRole('button', { name: 'Copy grok update' })).toBeVisible()
    await expect(within(row).getByText('Needs an update')).toBeVisible()
  },
}

export const ComputerGrokTooOldAt360: Story = { ...inFrame('pages--computer-grok-too-old', 360, 'Grok Build too old, on a phone'), name: 'Grok Build too old at 360 px', play: fitsWith('pages--computer-grok-too-old', /Legan needs 1\.0\.121/) }

export const ComputerGrokSignedOut: Story = {
  ...showsGrok({ ...GROK, problem: 'signed_out' }),
  name: 'Grok Build not signed in gives the command to run',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Grok Build is not signed in. On that computer, run:')
    await expect(within(row).getByRole('button', { name: 'Copy grok login' })).toBeVisible()
    await expect(within(row).getByText('Not signed in')).toBeVisible()
  },
}

export const ComputerGrokUnchecked: Story = {
  ...showsGrok({ ...GROK, version: '', problem: 'unchecked' }),
  name: 'Grok Build with a sign-in that Legan couldn’t check is not signed out',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Legan couldn’t check the sign-in of Grok Build. It will look again.')
    await expect(row).not.toHaveTextContent(/not signed in|grok login/i)
    await expect(within(row).getByText('Not checked')).toBeVisible()
    await expect(problemMarks(row)).toHaveLength(0)
  },
}

export const ComputerGrokUncheckedOffline: Story = {
  ...showsGrok({ ...GROK, version: '', problem: 'unchecked' }, { status: 'offline', lastSeenAt: ago(120) }),
  name: 'An offline computer doesn’t say that it will look at Grok Build again',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Legan couldn’t check the sign-in of Grok Build.')
    await expect(row).not.toHaveTextContent('It will look again.')
  },
}

export const ComputerGrokWithApiKey: Story = {
  ...showsGrok(GROK, {}, [account('acc_claude', ID), { ...account('acc_grok', ID), agent: 'grok', method: 'api_key', plan: null, label: 'API key', state: 'unknown' }]),
  name: 'Grok Build with an API key says that Legan uses it with a grok.com account',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Legan can’t use its sign-in. See Accounts, below.')
    await expect(row).not.toHaveTextContent('Ready for')
    const own = rowOf(await region(canvasElement, 'Accounts'), 'Grok Build')
    await expect(own).toHaveTextContent('Legan uses Grok Build only with a grok.com account.')
    await expect(own).not.toHaveTextContent(/signed out|not checked/i)
    await expect(within(own).getByText('Can’t be used')).toBeVisible()
  },
}

const grokSignIn = (whose: 'team' | 'unclear'): AgentAccount => ({
  ...account('acc_grok', ID), agent: 'grok', method: 'grok.com', plan: null, label: 'm•••@e•••.com', state: 'unknown', whose,
})

const endsWithGrokAccount = (says: string): Story['play'] => async ({ canvasElement }) => {
  const row = rowOf(await region(canvasElement, 'Accounts'), 'Grok Build')
  await expect(row).toHaveTextContent(says)
  await document.fonts.ready
  await waitFor(() => {
    row.scrollIntoView({ block: 'center', behavior: 'instant' })
    const [whole, shown] = [row.getBoundingClientRect(), row.closest('.s-panel')!.getBoundingClientRect()]
    return expect(whole.height > 0 && whole.top >= Math.max(shown.top, 0) && whole.bottom <= Math.min(shown.bottom, window.innerHeight), 'the whole row is in the window').toBe(true)
  })
}

export const ComputerGrokPersonalSignIn: Story = {
  ...showsGrok(GROK, {}, [grokSignIn('team')]),
  name: 'Grok Build is signed in as a team or an organization',
  play: endsWithGrokAccount('Grok Build on this computer is signed in as a team or an organization. Legan doesn’t support that yet. Sign in with your own account, or choose another agent.'),
}

export const ComputerGrokUnclearSignIn: Story = {
  ...showsGrok(GROK, {}, [grokSignIn('unclear')]),
  name: 'Legan can’t tell if Grok Build is signed in with your own account',
  play: endsWithGrokAccount('Legan can’t tell if Grok Build on this computer is signed in with your own account, or as a team or an organization. Sign in again with your own account, or choose another agent.'),
}

export const ComputerGrokOnWindows: Story = {
  ...showsGrok(NO_GROK, { os: 'Windows 11', name: 'Front desk', repos: [], commands: false, proxy: null }),
  name: 'Grok Build on Windows says Linux only, with no steps',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Legan works with Grok Build only on Linux.')
    await expect(within(row).getByText('Linux only')).toBeVisible()
    await expect(within(row).queryByRole('link')).toBeNull()
    await expect(within(row).queryByRole('button')).toBeNull()
    await expect(problemMarks(row)).toHaveLength(0)
  },
}

const MAC_GROK = { ...GROK, problem: 'not_on_mac' }
const MAC_ONLY = { ...STUDIO, agents: [MAC_GROK] }

export const ComputerGrokOnMac: Story = {
  ...showsGrok(MAC_GROK, { os: STUDIO.os, name: LONG_VIETNAMESE }),
  name: 'Grok Build on a Mac has no sign-in or repair',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Linux only')
    await expect(row).toHaveTextContent('Legan works with Grok Build only on Linux.')
    await expect(row.querySelector('.tone-neutral')).toBeInTheDocument()
    await expect(row.querySelector('button, a')).toBeNull()
    await expect((await region(canvasElement, 'Accounts')).queryByText(/grok/i)).toBeNull()
  },
}

export const ComputerGrokOnMacAt360: Story = {
  ...inFrame('pages--computer-grok-on-mac', 360, 'Grok Build on a Mac'),
  name: 'Grok Build on a Mac at 360 px',
  play: fitsWith('pages--computer-grok-on-mac', /Linux only/),
}

export const ComputerGrokSandbox: Story = {
  ...showsGrok({ ...GROK, problem: 'sandbox' }),
  name: 'Grok Build on Linux can’t start its sandbox',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Can’t start')
    await expect(row).toHaveTextContent('Grok Build can’t start its safety sandbox on that computer. To see what is missing, run ~/.legan/bin/legan status there.')
    await expect(row.querySelector('button, a')).toBeNull()
    await expect(row).not.toHaveTextContent(/Codex|Ready/)
    await expect(canvasElement.querySelector('.pc-fix')).toBeNull()
  },
}

export const ComputerOnlyGrokSandbox: Story = {
  ...showsGrok(null, { agents: [{ ...GROK, problem: 'sandbox' }] }),
  name: 'Grok Build as the only agent, stopped by its sandbox, names the command that says what is missing',
  play: async ({ canvasElement }) => {
    const row = await grokRow(canvasElement)
    await expect(row).toHaveTextContent('Grok Build can’t start its safety sandbox on that computer. To see what is missing, run ~/.legan/bin/legan status there.')
    await expect(row.querySelector('button, a')).toBeNull()
  },
}

export const ComputersGrokOnLinux: Story = {
  ...page(HOME, { setup: () => update({ computers: [MAC_ONLY, { ...LINUX, agents: [GROK] }], agentAccounts: [] }) }),
  name: 'Only the Linux computer offers a Grok Build sign-in',
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await c.findByRole('link', { name: /^Studio Mac/ })).not.toHaveTextContent(/Grok Build/)
    const ai = await region(canvasElement, 'My AI')
    await expect(ai.getAllByText(/account login grok/)).toHaveLength(1)
    await expect(ai.getByText(/Install Claude Code or Codex on Studio Mac first/)).toBeVisible()
    await expect(ai.getByText(/Open Terminal on Build box/)).toBeVisible()
  },
}

export const ComputerGrokSavedDefault: Story = {
  ...page('/router/models', { setup: () => update(s => ({ computers: [MAC_ONLY], agentAccounts: [], computer: { ...s.computer, agent: 'grok' } })) }),
  name: 'The saved Grok Build default on a Mac is disabled',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const pick = await c.findByRole('button', { name: 'Default agent: Grok Build' })
    await expect(c.queryByText('Grok Build model')).toBeNull()
    pick.focus()
    await userEvent.keyboard('{Enter}')
    await expect(await screen.findByRole('menuitemradio', { name: 'Grok Build' })).toHaveAttribute('aria-disabled', 'true')
    await expect(screen.getByRole('menuitemradio', { name: 'Codex' })).not.toHaveAttribute('aria-disabled', 'true')
  },
}

const SLOW = 'Codex 0.177.3 on Linux needs 2 seconds longer to end its work when it uses Legan’s tools. Version 0.178.0 and newer don’t. On that computer, run:'
const onLinux = (subagentsHere: boolean, version = '0.177.3') => page(PATH, {
  setup: () => update({ subagentsHere, computers: [{ ...STUDIO, name: 'Build box', os: 'Ubuntu 24.04', agents: STUDIO.agents.map(agent => agent.id === 'codex' ? { ...agent, version } : agent) }] }),
})

export const ComputerCodexEndsSlowly: Story = {
  ...onLinux(true),
  name: 'One computer, its Codex needs longer to end and an update helps',
  play: async ({ canvasElement }) => {
    const row = rowOf(await region(canvasElement, 'What it can run'), 'Codex')
    await expect(row).toHaveTextContent(SLOW)
    await expect(within(row).getByRole('button', { name: 'Copy npm install -g @openai/codex@latest' })).toBeVisible()
    await expect(row.querySelector('.pc-state')).toHaveTextContent(/^(Ready|Installed)$/)
    await expect(row.querySelector('.pc-problem')).toBeNull()
    update({ subagentsHere: false })
    await waitFor(() => expect(row).not.toHaveTextContent('longer'))
    update({ subagentsHere: true })
    await waitFor(() => expect(row).toHaveTextContent(SLOW))
  },
}

export const ComputerCodexEndsSlowlyOnAPhone: Story = {
  ...inFrame('pages--computer-codex-ends-slowly', 320, 'One computer whose Codex needs an update, on a phone'),
  name: 'One computer, its Codex needs longer to end, on a phone',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--computer-codex-ends-slowly', found => found.querySelector('.pc-detail .pc-run'))
    const chip = doc.querySelector('.pc-detail .pc-run .btn')!
    await expect(chip.getBoundingClientRect().right).toBeLessThanOrEqual(320)
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
}

export const ComputerCodexNew: Story = {
  ...onLinux(true, '0.178.0'),
  name: 'One computer, its Codex ends at once',
  play: async ({ canvasElement }) => {
    const row = rowOf(await region(canvasElement, 'What it can run'), 'Codex')
    await expect(row).toHaveTextContent('Version 0.178.0')
    await expect(row).not.toHaveTextContent('longer')
  },
}

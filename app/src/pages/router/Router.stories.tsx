import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentId, AgentRun, AgentSession, AiSource, Computer, SourceRoutes } from '../../../../shared/index.ts'
import { ApiError, api } from '../../lib/remote/index.ts'
import { getRoute, navigate } from '../../lib/router.ts'
import { getState, update, type AppState } from '../../lib/store.ts'
import { pageMain } from '../../design-system/testing/pageMain.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Router', id: 'pages-router', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }],
  repos: [{ key: 'github.com/kestrel/catalogue', name: 'catalogue', host: 'github', defaultBranch: 'main', checks: [{ name: 'npm test', command: 'npm test' }] }],
}
const DESKTOP: Computer = { ...LAPTOP, id: 'desktop', name: 'Desktop', os: 'Ubuntu 24.04' }
const STUDIO: Computer = { ...LAPTOP, id: 'studio', name: 'Studio', status: 'offline', lastSeenAt: ago(62) }
const signIn = (machine: string, more: Partial<AgentAccount> = {}): AgentAccount => ({
  id: `${machine}-claude`, machine, agent: 'claude', method: 'claude.ai', plan: 'max', label: 't•••@k•••.com', person: 'p1', source: 'claude/mark/one', state: 'ready', connectedAt: ago(9000), checkedAt: ago(0), expiresAt: null, ...more,
})
const codex = (machine: string, more: Partial<AgentAccount> = {}) => signIn(machine, { id: `${machine}-codex`, agent: 'codex', method: 'chatgpt', plan: 'plus', label: 'd•••@s•••.com', source: 'codex/mark/one', ...more })
const signedOut = (computer: Computer): Computer => ({ ...computer, agents: computer.agents.map(agent => ({ ...agent, problem: 'signed_out' })) })

const SESSION: Omit<AgentSession, 'id' | 'title'> = { issue: null, document: null, project: null, agent: 'claude', createdAt: ago(3), activities: [], runs: [], plan: null, sessionId: null }
const runOn = (machine: string, id: string, more: Partial<AgentRun> = {}): AgentRun => ({
  id, session: `ses-${id}`, requestId: null, issue: null, document: null, state: 'running', agent: 'claude', model: null, requestedModel: null, machine, requestedMachine: null, queuedReason: null, queuedCause: null,
  stopRequested: false, interrupted: false, lostWhile: null, sources: [], agentSessionId: null, question: null, text: null, error: null, reason: null, files: [], costUsd: null, durationMs: null, agentDurationMs: null, events: 0,
  createdAt: ago(3), claimedAt: ago(2), lostAt: null, endedAt: null, saving: false, notKept: false, ...more,
})
type Shown = { computers: Computer[]; accounts?: AgentAccount[]; jobs?: [AgentRun, string][] }
const shows = ({ computers, accounts = [], jobs = [] }: Shown, path = '/router') => page(path, {
  setup: () => update(s => ({
    computers, agentAccounts: accounts, agentRuns: jobs.map(([run]) => run),
    agentSessions: [...s.agentSessions, ...jobs.filter(([, title]) => title).map(([run, title]) => ({ ...SESSION, id: run.session, title }))],
  })),
})

const part = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('region', { name }))
const rows = async (canvasElement: HTMLElement, name: string) => {
  const section = await within(canvasElement).findByRole('region', { name })
  return [...section.querySelectorAll('.setlist-row')].map(row => row.textContent.replace(/\s+/g, ' ').trim()).join('\n')
}
const heading = (canvasElement: HTMLElement, name: string) => within(canvasElement).findByRole('heading', { level: 1, name })

async function withApi(stubs: { machines?: Partial<ReturnType<typeof api>['machines']>; runs?: Partial<ReturnType<typeof api>['runs']> }, run: () => Promise<void>) {
  const { machines, runs } = api()
  const before = { machines: { ...machines }, runs: { ...runs } }
  Object.assign(machines, stubs.machines)
  Object.assign(runs, stubs.runs)
  try { await run() } finally { Object.assign(machines, before.machines); Object.assign(runs, before.runs) }
}

const FLEET: Shown = {
  computers: [{ ...LAPTOP, lastSeenAt: ago(5) }, DESKTOP, STUDIO],
  accounts: [signIn('laptop'), signIn('desktop'), codex('desktop')],
  jobs: [[runOn('laptop', 'run-catalogue'), 'Spring catalogue']],
}

export const Several: Story = {
  ...shows(FLEET),
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'One job is running')).toBeVisible()
    await expect(within(canvasElement).getByText('2 of 3 computers are online. Claude Code and Codex are ready.')).toBeVisible()
    await expect(await rows(canvasElement, 'My computers')).toBe([
      'LaptopOnline', 'Spring catalogueRunning with Claude Code.Stop', 'DesktopOnline', 'StudioLast seen 1 hour ago.Offline', 'Models and permissions',
    ].join('\n'))
    await expect(await rows(canvasElement, 'My AI')).toBe([
      'Claude Codet•••@k•••.com on Laptop and Desktop. Only you. Included in your Max plan.Connected',
      'Codexd•••@s•••.com on Desktop. Only you. Included in your Plus plan.Connected',
    ].join('\n'))
  },
}

export const Dark: Story = { ...shows(FLEET), globals: { theme: 'dark' } }

export const NoComputer: Story = {
  ...shows({ computers: [] }),
  play: async ({ canvasElement }) => {
    const c = within(await pageMain(canvasElement))
    await expect(await heading(canvasElement, 'Add your first computer')).toBeVisible()
    await expect(c.getAllByRole('button', { name: 'Add computer' })).toHaveLength(1)
    await expect(c.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', 'https://docs.legan.app/get-started/connect-your-computer')
    await expect(c.queryByRole('region', { name: 'My AI' })).toBeNull()
  },
}

export const OneComputer: Story = {
  ...shows({ computers: [LAPTOP], accounts: [signIn('laptop'), codex('laptop')] }),
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Ready for work')).toBeVisible()
    await expect(within(canvasElement).getByText('Laptop is online. Claude Code and Codex are ready.')).toBeVisible()
  },
}

export const AllOffline: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP].map(computer => ({ ...computer, status: 'offline', lastSeenAt: ago(85) })), accounts: [signIn('laptop', { state: 'unknown' }), codex('desktop', { state: 'unknown' })] }),
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'All your computers are offline')).toBeVisible()
    await expect((await part(canvasElement, 'My AI')).getAllByText('Computer is offline')).toHaveLength(2)
    await expect(within(canvasElement).queryByText('Connected')).toBeNull()
  },
}

const LONG_NAMES = ['Design team laptop for the winter catalogue and the spring collection', 'ProductionAndPublishingWorkstationWithALongUnbrokenComputerNameAndNoSpaces'] as const
export const LongNames: Story = {
  ...shows({
    computers: [{ ...LAPTOP, name: LONG_NAMES[0] }, { ...DESKTOP, name: LONG_NAMES[1] }],
    accounts: [signIn('laptop'), signIn('desktop'), codex('laptop', { state: 'changed' })],
    jobs: [[runOn('laptop', 'run-long'), 'Bản hợp đồng dịch vụ tư vấn thiết kế và in ấn danh mục sản phẩm mùa xuân cho khách hàng doanh nghiệp']],
  }),
  play: async ({ canvasElement }) => {
    await heading(canvasElement, `New sign-in on ${LONG_NAMES[0]}`)
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

const HOST = 'models.a-very-long-team-name.internal.example-company.net:8443'
export const CustomAddress: Story = {
  ...shows({
    computers: [LAPTOP, DESKTOP],
    accounts: [signIn('laptop', { method: 'oauth_token', label: 'Custom address', plan: null, person: null, source: 'claude/address/one', address: { host: HOST, custom: true } }), codex('desktop')],
  }),
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText(`Custom address ${HOST}`)).toBeVisible()
    await expect(ai.getByText('Claude Code on Laptop. Only you.')).toBeVisible()
    await expect(ai.getByText(/Whoever runs that address can read them\. Legan can’t see a plan behind it\.$/)).toBeVisible()
  },
}

export const WithoutSignIn: Story = {
  ...shows({ computers: [signedOut(LAPTOP)] }),
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Sign in on Laptop')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('Open Terminal on Laptop and run the command for your program.')).toBeVisible()
    await expect(ai.getByText('~/.legan/bin/legan account login claude')).toBeVisible()
    await expect(ai.getByText('~/.legan/bin/legan account login codex')).toBeVisible()
    await expect(ai.queryByRole('button', { name: 'Sign-in commands' })).toBeNull()
  },
}

const DESK: Computer = { ...DESKTOP, id: 'desk', name: 'Desk', repos: [], agents: [{ id: 'grok', name: 'Grok Build', version: '', model: null, problem: 'unchecked' }] }
const GROK_SIGNED_OUT = signIn('desk', { id: 'desk-grok', agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account', source: 'grok/mark/one', state: 'signed_out' })

export const UncheckedAgent: Story = {
  ...shows({ computers: [DESK], accounts: [GROK_SIGNED_OUT] }),
  name: 'The only agent couldn’t be checked, and its sign-in had ended before',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Grok Build isn’t checked yet')).toBeVisible()
    await expect(within(canvasElement).getByText('Legan checks the sign-in on Desk on its own.')).toBeVisible()
    const row = await rows(canvasElement, 'My AI')
    await expect(row).toContain('Not checked yet')
    await expect(row).not.toMatch(/Signed out|Sign in|Open Terminal/)
  },
}

export const UncheckedAgentFirst: Story = {
  ...shows({ computers: [DESK] }),
  name: 'The only agent couldn’t be checked, and no account is known yet',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Grok Build isn’t checked yet')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('Account not known yet')).toBeVisible()
    await expect(ai.queryByText('No account found')).toBeNull()
    await expect(ai.getByText('Legan checks the sign-in on Desk on its own.')).toBeVisible()
    await expect(ai.queryByText(/account login/)).toBeNull()
    await userEvent.click(ai.getByRole('button', { name: 'Sign-in commands' }))
    await expect(ai.getByText('~/.legan/bin/legan account login grok')).toBeVisible()
    await userEvent.click(ai.getByRole('button', { name: 'Hide commands' }))
    await expect(ai.queryByText(/account login/)).toBeNull()
  },
}

export const UncheckedAgentMixed: Story = {
  ...shows({ computers: [{ ...DESK, agents: [{ ...LAPTOP.agents[0]!, problem: 'signed_out' }, { id: 'codex', name: 'Codex', version: '', model: null, problem: 'missing' }, ...DESK.agents] }], accounts: [signIn('desk', { state: 'signed_out' }), GROK_SIGNED_OUT] }),
  name: 'One agent is signed out, and another that was signed out before isn’t checked yet',
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('~/.legan/bin/legan account login claude')).toBeVisible()
    await expect(ai.getAllByText(/account login/)).toHaveLength(1)
    await userEvent.click(ai.getByRole('button', { name: 'Sign-in commands' }))
    await expect(ai.getAllByText(/account login/)).toHaveLength(2)
    await expect(ai.getByText('~/.legan/bin/legan account login grok')).toBeVisible()
    await userEvent.click(ai.getByRole('button', { name: 'Hide commands' }))
    await expect(ai.getAllByText(/account login/)).toHaveLength(1)
  },
}

export const SignInCommands: Story = {
  ...shows({ computers: [LAPTOP, { ...DESKTOP, os: 'Windows 11', agents: [DESKTOP.agents[0]!] }], accounts: [signIn('laptop')] }),
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    const button = ai.getByRole('button', { name: 'Sign-in commands' })
    await expect(ai.queryByText(/account login/)).toBeNull()
    await userEvent.click(button)
    await expect(ai.getByText('Open Terminal on Laptop and run the command for your program.')).toBeVisible()
    await expect(ai.getAllByText(/account login claude/)).toHaveLength(2)
    await expect(ai.getAllByText(/account login codex/)).toHaveLength(1)
    await expect(ai.getByRole('button', { name: 'Hide commands' })).toHaveAttribute('aria-expanded', 'true')
  },
}

export const WindowsOnly: Story = {
  ...shows({ computers: [{ ...DESKTOP, name: 'Office PC', os: 'Windows 11' }], accounts: [signIn('desktop')] }),
  name: 'A Windows computer is not counted as able to work',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Legan can’t work on Windows yet')).toBeVisible()
    await expect(await rows(canvasElement, 'My computers')).toContain('Office PCLegan can’t work on Windows yet.Online')
    await expect(within(canvasElement).queryByText('Connected')).toBeNull()
  },
}

export const EqualMasks: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop', { source: 'agac_one/1' }), signIn('desktop', { source: 'agac_two/1' })] }),
  name: 'Equal masked addresses stay two rows while no computer reports whose account it is',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'My AI')).toBe([
      'Claude Codet•••@k•••.com on Laptop. Only you. Included in your Max plan.Connected',
      'Claude Codet•••@k•••.com on Desktop. Only you. Included in your Max plan.Connected',
    ].join('\n'))
  },
}

export const ReplacedSignIn: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop', { state: 'changed' }), codex('desktop', { state: 'disconnected' })] }),
  name: 'A replaced sign-in asks, and a disconnected account can be connected',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'New sign-in on Laptop')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('Different sign-in')).toBeVisible()
    await expect(ai.getByText('Connect it if Legan may use it.')).toBeVisible()
    const asked: string[] = []
    await withApi({ machines: { connectAccount: async (machine, { agent }) => { asked.push(`${machine} ${agent}`); return signIn(machine) } } }, async () => {
      await userEvent.click(ai.getByRole('button', { name: 'Connect Claude Code on Laptop' }))
      await expect(await ai.findByText('Connected')).toBeVisible()
      await expect(asked).toEqual(['laptop claude'])
    })
    await expect(ai.getByText('Disconnected')).toBeVisible()
    await expect(ai.getByRole('button', { name: 'Connect Codex on Desktop' })).toBeVisible()
  },
}

export const ReplacedOnOne: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop', { state: 'changed', label: 'd•••@s•••.com', source: 'claude/mark/two' }), signIn('desktop')] }),
  name: 'A sign-in replaced on one computer names the new account in a row of its own',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'My AI')).toBe([
      'Claude Coded•••@s•••.com on Laptop. Only you. Included in your Max plan.Connect it if Legan may use it.Different sign-inConnect',
      'Claude Codet•••@k•••.com on Desktop. Only you. Included in your Max plan.Connected',
    ].join('\n'))
    const ai = await part(canvasElement, 'My AI')
    const asked: string[] = []
    await withApi({ machines: { connectAccount: async (machine, { agent }) => { asked.push(`${machine} ${agent}`); return signIn(machine, { label: 'd•••@s•••.com', source: 'claude/mark/two' }) } } }, async () => {
      await userEvent.click(ai.getByRole('button', { name: 'Connect Claude Code on Laptop' }))
      await waitFor(() => expect(ai.getAllByText('Connected')).toHaveLength(2))
      await expect(asked).toEqual(['laptop claude'])
    })
    await expect(ai.getByText(/^d•••@s•••\.com on Laptop\./)).toBeVisible()
  },
}

export const ReplacedOnBoth: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop', { state: 'changed' }), signIn('desktop', { state: 'changed', source: 'claude/mark/two' })] }),
  name: 'Two new accounts with equal masks are connected one by one',
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    const asked: string[] = []
    await withApi({ machines: { connectAccount: async (machine, { agent }) => { asked.push(`${machine} ${agent}`); return signIn(machine, { source: 'claude/mark/two' }) } } }, async () => {
      await userEvent.click(ai.getByRole('button', { name: 'Connect Claude Code on Desktop' }))
      await expect(await ai.findByText('Connected')).toBeVisible()
      await expect(asked).toEqual(['desktop claude'])
      await expect(ai.getByRole('button', { name: 'Connect Claude Code on Laptop' })).toBeVisible()
    })
  },
}

export const AddressOnOne: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop'), signIn('desktop', { address: { host: 'gate.example.com', custom: false } })] }),
  name: 'An address used on one computer is named with its computer',
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText(/^On Desktop, this sign-in goes through an address that you or your company set\./)).toBeVisible()
  },
}

export const OutOfDate: Story = {
  ...shows({ computers: [{ ...LAPTOP, updateAvailable: true, runnerVersion: '0.2.1' }] }),
  name: 'A computer whose Legan is out of date is not asked to sign in',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Legan on Laptop is out of date')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText(/^Legan on Laptop is out of date\. It updates by itself/)).toBeVisible()
    await expect(ai.queryByText(/account login/)).toBeNull()
  },
}

export const OutOfDateWithACommand: Story = {
  ...shows({ computers: [{ ...LAPTOP, updateAvailable: true, runnerVersion: '0.2.1', notTaken: { version: '0.3.1', why: 'needs_command' }, updateCommand: '~/.legan/bin/legan update' }] }),
  name: 'A computer whose Legan is out of date and needs a command says where it is',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Legan on Laptop is out of date')).toBeVisible()
    await expect(within(canvasElement).getByText('The computer’s page shows the command for the update. Run it on that computer, then your accounts show here.')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('Legan on Laptop is out of date. The computer’s page shows the command for the update. Run it on that computer, then its accounts show here.')).toBeVisible()
  },
}

export const ExpiredKey: Story = {
  ...shows({ computers: [LAPTOP], accounts: [signIn('laptop', { method: 'api_key', plan: null, person: null, label: 'API key', state: 'expired' })] }),
  name: 'An expired key asks for a new key',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Your Claude Code key has expired')).toBeVisible()
    const ai = await part(canvasElement, 'My AI')
    await expect(ai.getByText('Replace the key or token on Laptop. Legan never asks for it here.')).toBeVisible()
    await userEvent.click(ai.getByRole('button', { name: 'Sign-in commands' }))
    await expect(ai.getByText(/account login codex/)).toBeVisible()
    await expect(ai.queryByText(/account login claude/)).toBeNull()
  },
}

export const DisconnectOnOne: Story = {
  ...shows({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop'), signIn('desktop')] }),
  name: 'One account on two computers is disconnected on one of them',
  play: async ({ canvasElement }) => {
    const ai = await part(canvasElement, 'My AI')
    const asked: string[] = []
    await withApi({ machines: { disconnectAccount: async (machine, account) => { asked.push(`${machine} ${account}`) } } }, async () => {
      await userEvent.click(ai.getByRole('button', { name: 'Actions for the Claude Code account' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Disconnect account' }))
      await userEvent.click(await screen.findByRole('menuitem', { name: 'Desktop' }))
      const box = await screen.findByRole('alertdialog', { name: 'Disconnect Claude Code on Desktop?' })
      await userEvent.click(within(box).getByRole('button', { name: 'Disconnect account' }))
      await expect(await ai.findByText('Disconnected on Desktop.')).toBeVisible()
      await expect(ai.getByText('Connected')).toBeVisible()
      await expect(asked).toEqual(['desktop desktop-claude'])
    })
  },
}

export const JobLinkFocus: Story = {
  ...shows({ ...FLEET, jobs: [
    [runOn('laptop', 'catalogue'), 'Spring catalogue'],
    [runOn('laptop', 'leaflet'), 'Summer leaflet'],
    [runOn('laptop', 'checklist'), 'Opening checklist'],
  ] }),
  name: 'Focus follows the running jobs as they finish',
  play: async ({ canvasElement }) => {
    const computers = await part(canvasElement, 'My computers')
    const link = (name: string) => computers.getByRole('link', { name })
    const finish = (id: string) => update(s => ({ agentRuns: s.agentRuns!.map(run => run.id === id ? { ...run, state: 'done' as const, endedAt: ago(0) } : run) }))
    link('Summer leaflet').focus()
    await expect(link('Summer leaflet')).toHaveFocus()
    finish('leaflet')
    await waitFor(() => expect(link('Opening checklist')).toHaveFocus())
    finish('checklist')
    await waitFor(() => expect(link('Spring catalogue')).toHaveFocus())
    finish('catalogue')
    await waitFor(() => expect(computers.getByRole('heading', { name: 'My computers' })).toHaveFocus())
  },
}

export const StopJob: Story = {
  ...shows(FLEET),
  name: 'Stopping a job says when it could not',
  play: async ({ canvasElement }) => {
    const computers = await part(canvasElement, 'My computers')
    await userEvent.click(computers.getByRole('button', { name: 'Stop Spring catalogue' }))
    const box = within(await screen.findByRole('alertdialog', { name: 'Stop “Spring catalogue”?' }))
    await waitFor(() => expect(box.getByText('Work that isn’t finished, such as an answer, a document or a deck, may not be saved.')).toBeVisible())
    await withApi({ runs: { stop: async () => { throw new ApiError({ code: 'network', message: '', status: 0 }) } } }, async () => {
      await userEvent.click(box.getByRole('button', { name: 'Stop job' }))
      await waitFor(() => expect(box.getByRole('alert')).toHaveTextContent('Legan couldn’t confirm the stop. Check the job and try again.'))
    })
    const asked: string[] = []
    const stop = async (run: string) => {
      asked.push(run)
      update(s => ({ agentRuns: s.agentRuns!.map(one => ({ ...one, state: 'stopping' as const })) }))
      return {} as Awaited<ReturnType<ReturnType<typeof api>['runs']['stop']>>
    }
    await withApi({ runs: { stop } }, async () => {
      await userEvent.click(box.getByRole('button', { name: 'Stop job' }))
      await expect(await computers.findByText('Stopping…')).toBeVisible()
      await expect(asked).toEqual(['run-catalogue'])
      await expect(computers.queryByRole('button', { name: 'Stop Spring catalogue' })).toBeNull()
      await waitFor(() => expect(computers.getByRole('link', { name: 'Spring catalogue' })).toHaveFocus())
    })
  },
}

const goes = async (canvasElement: HTMLElement) => {
  const section = await within(canvasElement).findByRole('region', { name: 'What goes where' })
  section.scrollIntoView({ block: 'start' })
  return within(section)
}
const pick = async (canvasElement: HTMLElement, control: string, option: string | RegExp) => {
  await userEvent.click((await goes(canvasElement)).getByRole('button', { name: new RegExp(`^${control}: `) }))
  await userEvent.click(await screen.findByRole('menuitemradio', { name: option }))
}
const routed = (shown: Shown, routes: SourceRoutes, more: Partial<AppState> = {}) => page('/router', {
  setup: () => update(s => ({ computers: shown.computers, agentAccounts: shown.accounts ?? [], agentRuns: [], ...more, computer: { ...s.computer, models: { claude: 'opus' }, routes } })),
})
const FACTORY_OFF = () => update(s => ({ settings: { ...s.settings, features: { ...s.settings.features, factory: { enabled: false } } } }))
const CLAUDE_ROUTE = { agent: 'claude', source: 'claude/mark/one', model: 'opus' } as const
const CODEX_ROUTE = { agent: 'codex', source: 'codex/mark/one', model: null } as const

export const WhatGoesWhere: Story = {
  ...routed(FLEET, {}),
  name: 'What goes where, nothing set',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'What goes where')).toBe([
      'Issues, chats and toolsDefault (Claude Code)', 'Documents and decksDefault (Claude Code)', 'Mail and TelegramDefault (Claude Code)', 'Factory draftingDefault (Claude Code)', 'BuildsDefault (Claude Code)',
      'Default computerNew work runs here when the account is on this computer. A build runs where its repository is.Choose a computer',
    ].join('\n'))
    await userEvent.click((await goes(canvasElement)).getByRole('button', { name: 'Factory drafting: Default (Claude Code)' }))
    await expect((await screen.findAllByRole('menuitemradio')).map(item => item.textContent)).toEqual(['Default (Claude Code)', 'Claude Code, t•••@k•••.com'])
    await userEvent.keyboard('{Escape}')
  },
}

export const WhatGoesWhereConversation: Story = {
  ...routed(FLEET, {}, { conversation: true }),
  name: 'What goes where, with the conversation',
  play: async ({ canvasElement }) => {
    await expect((await rows(canvasElement, 'What goes where')).split('\n').slice(2, 5)).toEqual(['Mail and TelegramDefault (Claude Code)', 'The conversation with LeganDefault (Claude Code)', 'Factory draftingDefault (Claude Code)'])
    await pick(canvasElement, 'The conversation with Legan', 'Claude Code, t•••@k•••.com')
    await expect(getState().computer.routes).toEqual({ thread: CLAUDE_ROUTE })
  },
}

export const WhatGoesWhereOnOneComputer: Story = {
  ...routed(FLEET, { document: { ...CLAUDE_ROUTE, machine: 'desktop' } }),
  name: 'What goes where, one kind of work set to a computer',
  play: async ({ canvasElement }) => {
    const c = await goes(canvasElement)
    await expect(c.getByText('Set to run on Desktop.')).toBeVisible()
    await pick(canvasElement, 'Model for Documents and decks', 'Claude Sonnet')
    await expect(getState().computer.routes).toEqual({ document: { ...CLAUDE_ROUTE, model: 'sonnet', machine: 'desktop' } })
    await pick(canvasElement, 'Documents and decks', 'Codex, d•••@s•••.com')
    await expect(getState().computer.routes).toEqual({ document: { ...CODEX_ROUTE, machine: 'desktop' } })
    await pick(canvasElement, 'Documents and decks', 'Default (Claude Code)')
    await expect(getState().computer.routes).toEqual({})
    await expect(c.queryByText('Set to run on Desktop.')).toBeNull()
  },
}

export const WhatGoesWhereOnAComputerThatIsOff: Story = {
  ...routed({ ...FLEET, computers: FLEET.computers.map(one => (one.id === 'desktop' ? { ...one, status: 'offline' as const } : one)) }, { document: { ...CLAUDE_ROUTE, machine: 'desktop' } }),
  name: 'What goes where, one kind of work set to a computer that is off',
  play: async ({ canvasElement }) => {
    await expect((await goes(canvasElement)).getByText('Set to run on Desktop when it’s on.')).toBeVisible()
  },
}

export const WhatGoesWhereSet: Story = {
  ...routed(FLEET, {}),
  name: 'What goes where, setting one kind of work and going back',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await pick(canvasElement, 'Mail and Telegram', 'Codex, d•••@s•••.com')
    await expect(getState().computer.routes).toEqual({ message: CODEX_ROUTE })
    await expect(await c.findByRole('button', { name: 'Model for Mail and Telegram: Codex default' })).toBeVisible()
    await pick(canvasElement, 'Mail and Telegram', 'Claude Code, t•••@k•••.com')
    await expect(getState().computer.routes).toEqual({ message: CLAUDE_ROUTE })
    await pick(canvasElement, 'Model for Mail and Telegram', 'Claude Sonnet')
    await expect(getState().computer.routes).toEqual({ message: { ...CLAUDE_ROUTE, model: 'sonnet' } })
    await pick(canvasElement, 'Mail and Telegram', 'Default (Claude Code)')
    await expect(getState().computer.routes).toEqual({})
    await expect(c.queryByRole('button', { name: /^Model for/ })).toBeNull()
    await pick(canvasElement, 'Default computer', 'Desktop')
    await expect(getState().computer.machine).toBe('desktop')
  },
}

export const WhatGoesWhereStuck: Story = {
  ...routed({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop'), codex('desktop', { state: 'signed_out' }), signIn('desktop', { source: 'claude/mark/two', label: 'a•••@b•••.com', state: 'disconnected' })] }, { chat: CODEX_ROUTE, document: { ...CLAUDE_ROUTE, source: 'claude/mark/gone' }, message: { ...CLAUDE_ROUTE, machine: 'laptop' }, build: CODEX_ROUTE }),
  name: 'What goes where, an account signed out and an account gone',
  play: async ({ canvasElement }) => {
    const section = await goes(canvasElement)
    await expect(section.getByText('Signed out. New work waits for this account.')).toBeVisible()
    await expect(section.getByText('Signed out. Builds can’t start with this account.')).toBeVisible()
    await expect(section.getByText('This account is no longer on your computers. New work waits until you choose another.')).toBeVisible()
    await expect(section.getByText('Set to run on Laptop.')).toBeVisible()
    await userEvent.click(section.getByRole('button', { name: 'Documents and decks: Account not found' }))
    await expect(await screen.findByRole('menuitemradio', { name: /^Claude Code, a•••@b•••\.com.*Disconnected/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
  },
}

const GATEWAY: AiSource = { id: 'asrc_gateway', machine: 'laptop', agent: 'claude', name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_gateway/1', state: 'ready' }
const SMALL: AiSource = { ...GATEWAY, id: 'asrc_small', machine: 'desktop', agent: 'codex', name: 'Small model', kind: 'local', host: '127.0.0.1:11434', model: 'small-model', source: 'asrc_small/1' }

export const WhatGoesWhereAddress: Story = {
  ...routed({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop'), codex('desktop')] }, {}, { aiSources: [GATEWAY, SMALL] }),
  name: 'What goes where, an address with a key is chosen',
  play: async ({ canvasElement }) => {
    await userEvent.click((await goes(canvasElement)).getByRole('button', { name: 'Mail and Telegram: Default (Claude Code)' }))
    await waitFor(() => expect(screen.getByRole('menuitemradio', { name: /^Codex, Small model.*Runs on Desktop/ })).toBeVisible())
    await userEvent.click(screen.getByRole('menuitemradio', { name: /^Claude Code, Team gateway.*May be charged per use/ }))
    await expect(getState().computer.routes).toEqual({ message: { agent: 'claude', source: 'asrc_gateway/1', model: null } })
    const section = await goes(canvasElement)
    await expect(section.getByRole('button', { name: 'Mail and Telegram: Claude Code, Team gateway' })).toBeVisible()
    await expect(section.getByText('This address can cost money for each use.')).toBeVisible()
    await expect(section.queryByRole('button', { name: /^Model for/ })).toBeNull()
  },
}

export const WhatGoesWhereAddressOff: Story = {
  ...routed({ computers: [LAPTOP, DESKTOP], accounts: [signIn('laptop')] }, { chat: { agent: 'claude', source: 'asrc_gateway/1', model: null }, document: { agent: 'codex', source: 'asrc_gone/1', model: null } }, { aiSources: [{ ...GATEWAY, state: 'off' }, SMALL] }),
  name: 'What goes where, an address that is off and one that is gone',
  play: async ({ canvasElement }) => {
    const section = await goes(canvasElement)
    await expect(section.getByText('Off. New work waits for this address.')).toBeVisible()
    await expect(section.getByText('This address is no longer on your computers. New work waits until you choose another.')).toBeVisible()
    await expect(section.getByRole('button', { name: 'Documents and decks: Address not found' })).toBeVisible()
    await userEvent.click(section.getByRole('button', { name: 'Mail and Telegram: Default (Claude Code)' }))
    await expect(await screen.findByRole('menuitemradio', { name: /^Claude Code, Team gateway.*Off/ })).toHaveAttribute('aria-disabled', 'true')
    await userEvent.keyboard('{Escape}')
  },
}

export const WhatGoesWhereFactoryOff: Story = {
  ...page('/router', { setup: () => { update({ computers: [LAPTOP], agentAccounts: [signIn('laptop'), codex('laptop')], agentRuns: [] }); FACTORY_OFF() } }),
  name: 'What goes where, one computer with both programs and the Factory off',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'What goes where')).toBe(['Issues, chats and toolsDefault (Claude Code)', 'Documents and decksDefault (Claude Code)', 'Mail and TelegramDefault (Claude Code)'].join('\n'))
  },
}

export const WhatGoesWhereHidden: Story = {
  ...shows({ computers: [LAPTOP], accounts: [signIn('laptop')] }),
  name: 'What goes where stays away with one account and one computer',
  play: async ({ canvasElement }) => {
    await part(canvasElement, 'My AI')
    await expect(within(canvasElement).queryByRole('region', { name: 'What goes where' })).toBeNull()
  },
}

export const WhatGoesWhereWindowsDefault: Story = {
  ...page('/router', { setup: () => update(s => ({ computers: [{ ...DESKTOP, os: 'Windows 11' }, LAPTOP], agentAccounts: [signIn('laptop')], agentRuns: [], computer: { ...s.computer, machine: 'desktop' } })) }),
  name: 'What goes where, a Windows default can be changed',
  play: async ({ canvasElement }) => {
    await pick(canvasElement, 'Default computer', 'Laptop')
    await expect(getState().computer.machine).toBe('laptop')
  },
}

export const WhatGoesWhereLongNames: Story = {
  ...routed({
    computers: [{ ...LAPTOP, name: LONG_NAMES[0] }, { ...DESKTOP, name: LONG_NAMES[1] }],
    accounts: [signIn('laptop', { method: 'oauth_token', label: 'Custom address', plan: null, person: null, source: 'claude/address/one', address: { host: HOST, custom: true } }), codex('desktop')],
  }, { chat: { agent: 'claude', source: 'claude/address/one', model: 'opus' } }),
  name: 'What goes where, long names',
  play: async ({ canvasElement }) => {
    await expect((await goes(canvasElement)).getByRole('button', { name: `Issues, chats and tools: Custom address ${HOST}` })).toBeVisible()
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
  },
}

export const TryingTheChecks: Story = {
  ...shows({ ...FLEET, jobs: [[runOn('laptop', 'run-checks', { work: { action: 'checks', order: null, key: null, attempt: null, repository: 'github.com/kestrel/client-portal' } }), '']] }),
  name: 'A computer that tries the checks of a repository',
  play: async ({ canvasElement }) => {
    await expect((await rows(canvasElement, 'My computers')).split('\n')[1]).toBe('Checks of github.com/kestrel/client-portalRunning the checks, with no agent.Stop')
  },
}

const chosen = (more: Partial<NonNullable<AgentRun['choice']>> = {}): Partial<AgentRun> => ({ choice: { kind: 'document', source: 'claude/mark/one', label: 't•••@k•••.com', reason: 'your_setting', computer: 'your_default', ...more } })
const past = (id: string, minutes: number, more: Partial<AgentRun> = {}, machine = 'laptop') => runOn(machine, id, { state: 'done', createdAt: ago(minutes), endedAt: ago(minutes - 1), ...more })
const NO_AI = { source: null, label: null, reason: 'built_here', computer: 'built_here' } as const
const PAST: Shown = {
  ...FLEET,
  jobs: [
    [runOn('laptop', 'run-catalogue', { ...chosen(), createdAt: ago(3) }), 'Spring catalogue'],
    [past('line', 5, { state: 'queued', queuedReason: 'Waiting for Studio to come online.', ...chosen({ kind: 'chat' }) }), 'Reply to the printer'],
    [past('build-waits', 6, { state: 'queued', queuedReason: '“Studio” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.', work: { action: 'build', order: 'p', key: 'WO-4', attempt: 1 }, ...chosen({ kind: 'build', reason: 'picked', computer: 'picked' }) }), 'WO-4 Print the shelf labels'],
    [past('turn-old', 90, chosen({ kind: 'thread', reason: 'default_agent' })), 'Old turn'],
    [past('turn', 8, chosen({ kind: 'thread', reason: 'default_agent' })), 'New turn'],
    [past('mail', 20, { state: 'failed', ...chosen({ kind: 'message', reason: 'default_agent', computer: 'same_source' }) }, 'desktop'), 'Price list for March'],
    [past('build', 40, { agent: 'codex', work: { action: 'build', order: 'o', key: 'WO-3', attempt: 1 }, ...chosen({ kind: 'build', label: 'd•••@s•••.com', reason: 'picked', computer: 'picked' }) }, 'desktop'), 'WO-3 Count the units per shelf'],
    [past('deliver', 30, { work: { action: 'deliver', order: 'o', key: 'WO-3', attempt: 1 }, ...chosen({ kind: 'delivery', ...NO_AI }) }, 'desktop'), 'WO-3 Count the units per shelf'],
    [past('tried', 50, { work: { action: 'checks', repository: 'kestrel/catalogue' } as unknown as NonNullable<AgentRun['work']>, ...chosen({ kind: 'checks', ...NO_AI }) }), ''],
    [past('gone', 70, chosen({ reason: 'continues', computer: 'holds_conversation' }), 'sold'), 'Brand voice report'],
    [past('old', 80), 'A job from before'],
  ],
}

export const StopFromHistory: Story = {
  ...shows(PAST),
  name: 'Stop a job from What happened',
  play: async ({ canvasElement }) => {
    const past = await part(canvasElement, 'What happened')
    const asked: string[] = []
    const stop = async (run: string) => {
      asked.push(run)
      update(s => ({ agentRuns: s.agentRuns!.map(one => one.id === run ? { ...one, state: 'stopped' as const } : one) }))
      return {} as Awaited<ReturnType<ReturnType<typeof api>['runs']['stop']>>
    }
    await withApi({ runs: { stop } }, async () => {
      await expect(past.getByRole('link', { name: 'Spring catalogue' })).toHaveAttribute('href', expect.stringMatching(/\/work\/ses-run-catalogue$/))
      await userEvent.click(past.getByRole('button', { name: 'Stop Spring catalogue' }))
      const box = within(await screen.findByRole('alertdialog', { name: 'Stop “Spring catalogue”?' }))
      await waitFor(() => expect(box.getByText('Work that isn’t finished, such as an answer, a document or a deck, may not be saved.')).toBeVisible())
      await expect(asked).toEqual([])
      await userEvent.click(box.getByRole('button', { name: 'Stop job' }))
      await expect(await past.findByText('Stopped')).toBeVisible()
      await waitFor(() => expect(past.getByRole('link', { name: 'Spring catalogue' })).toHaveFocus())
      await expect(asked).toEqual(['run-catalogue'])
    })
  },
}

export const WhatHappened: Story = {
  ...shows(PAST),
  name: 'What happened, each kind of job',
  play: async ({ canvasElement }) => {
    const past = await part(canvasElement, 'What happened')
    await expect(await rows(canvasElement, 'What happened')).toBe([
      'Spring catalogue3 minutes ago. Claude Code, t•••@k•••.com on Laptop. You set this account for documents and decks. The computer was your default.RunningStop',
      'Reply to the printer5 minutes ago. Waiting for Studio to come online.WaitingStop',
      'WO-4 Print the shelf labels6 minutes ago. “Studio” is offline. Wake it up. If it’s on already, start Legan again there, and the work begins.Waiting',
      'Conversation with Legan8 minutes ago. Claude Code, t•••@k•••.com on Laptop. This work needs Claude Code. The computer was your default.Done',
      'Price list for March20 minutes ago. Claude Code, t•••@k•••.com on Desktop. No account was set for mail and Telegram, so Legan chose Claude Code. The computer had this account ready.Failed',
      'WO-3 Count the units per shelf30 minutes ago. Pull request. Desktop built it. No AI account was used.Done',
      'WO-3 Count the units per shelf40 minutes ago. Codex, d•••@s•••.com on Desktop. You chose Codex and the computer.Done',
      'Tried the checks of kestrel/catalogue50 minutes ago. Checks on Laptop. No AI account was used.Done',
      'Brand voice report1 hour ago. Claude Code, t•••@k•••.com on a computer you removed. It continued earlier work, so it kept Claude Code.Done',
      'A job from before1 hour ago. Claude Code on Laptop.Done',
    ].join('\n'))
    await expect(past.getAllByRole('link', { name: /^WO-3/ })[0]).toHaveAttribute('href', expect.stringMatching(/\/work-order\/WO-3$/))
    await expect(past.getByRole('link', { name: /^Price list/ })).toHaveAttribute('href', expect.stringMatching(/\/work\/ses-mail$/))
    await expect(past.queryByRole('link', { name: /^(Tried|Conversation)/ })).toBeNull()
    canvasElement.ownerDocument.querySelector('[aria-label="What happened"]')!.scrollIntoView({ block: 'start' })
  },
}

export const WhatHappenedMore: Story = {
  ...shows({ ...FLEET, jobs: Array.from({ length: 24 }, (_, i): [AgentRun, string] => [past(`job-${i + 1}`, i + 2, chosen()), `Job ${i + 1}`]) }),
  name: 'What happened shows ten jobs, then more',
  play: async ({ canvasElement }) => {
    const past = await part(canvasElement, 'What happened')
    await expect(past.getAllByRole('link')).toHaveLength(10)
    await userEvent.click(past.getByRole('button', { name: 'Show more' }))
    await expect(past.getAllByRole('link')).toHaveLength(24)
    await expect(past.queryByRole('button', { name: 'Show more' })).toBeNull()
    await waitFor(() => expect(canvasElement.ownerDocument.activeElement).toHaveClass('setlist-card'))
  },
}

export const WhatHappenedEmpty: Story = {
  ...shows({ computers: [LAPTOP], accounts: [signIn('laptop')] }),
  name: 'What happened before the first job',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'What happened')).toBe('No jobs yetThey show here when Legan starts one.')
  },
}

export const WhatHappenedLongNames: Story = {
  ...shows({
    computers: [{ ...LAPTOP, name: LONG_NAMES[0] }, { ...DESKTOP, name: LONG_NAMES[1] }], accounts: [signIn('laptop')],
    jobs: [
      [past('long', 4, { state: 'waiting_input', ...chosen() }), 'Bản hợp đồng dịch vụ tư vấn thiết kế và in ấn danh mục sản phẩm mùa xuân cho khách hàng doanh nghiệp'],
      [past('unbroken', 9, chosen({ reason: 'default_agent', computer: 'same_source' }), 'desktop'), 'AReportTitleWithoutAnySpacesThatGoesOnForLongerThanAPhoneIsWideAndThenSomeMore'],
    ],
  }),
  name: 'What happened with long names',
  play: async ({ canvasElement }) => {
    await part(canvasElement, 'What happened')
    const body = canvasElement.querySelector('.s-panel')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
    canvasElement.ownerDocument.querySelector('[aria-label="What happened"]')!.scrollIntoView({ block: 'start' })
  },
}

export const OneComputersPage: Story = {
  ...shows(FLEET, '/router/computer/laptop'),
  name: 'A computer',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await heading(canvasElement, 'Laptop')).toBeVisible()
    await expect(await rows(canvasElement, 'Running now')).toBe('Spring catalogueRunning with Claude Code.Stop')
    for (const name of ['What it can run', 'Accounts', 'Repositories']) await expect(c.getByRole('region', { name })).toBeVisible()
    await expect(c.getByRole('switch', { name: 'Take new work' })).toBeVisible()
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(getRoute().path).toBe('/router'))
  },
}

const lost = (id: string, minutes: number, stopRequested: boolean) => past(id, minutes, { state: 'lost', endedAt: null, lostAt: ago(minutes - 1), stopRequested, lostWhile: stopRequested ? 'stopping' : 'running', ...chosen() }, 'studio')
const LOST: Shown = { ...FLEET, jobs: [[lost('leaflet', 65, false), 'Summer leaflet'], [lost('stopped', 70, true), 'Opening checklist']] }

export const LostJobs: Story = {
  ...shows(LOST, '/router/computer/studio'),
  name: 'Jobs on a computer that lost contact, one of them stopped',
  play: async ({ canvasElement }) => {
    await expect(await rows(canvasElement, 'Waiting for this computer')).toBe('Summer leafletWaiting for Studio to come back.Stop\nOpening checklistIt stops when Studio is back.')
  },
}

export const WhatHappenedStopped: Story = {
  ...shows(LOST),
  name: 'What happened, a job stopped after contact was lost',
  play: async ({ canvasElement }) => {
    await part(canvasElement, 'What happened')
    const [open, stopped] = (await rows(canvasElement, 'What happened')).split('\n')
    await expect(open).toMatch(/^Summer leaflet1 hour ago\. Claude Code, .+Lost contact$/)
    await expect(stopped).toMatch(/^Opening checklist1 hour ago\. It stops when Studio is back\. Claude Code, .+Lost contact$/)
    canvasElement.ownerDocument.querySelector('[aria-label="What happened"]')!.scrollIntoView({ block: 'start' })
  },
}

export const Models: Story = {
  ...shows(FLEET),
  name: 'Models and permissions',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await userEvent.click(await within(await pageMain(canvasElement)).findByRole('link', { name: 'Models and permissions' }))
    await expect(await heading(canvasElement, 'Models and permissions')).toBeVisible()
    await expect(getRoute().path).toBe('/router/models')
    await expect(c.getByRole('button', { name: /^Default agent/ })).toBeEnabled()
    await expect(within(c.getByRole('region', { name: 'What Legan may do' })).getAllByText('Allowed').length).toBeGreaterThan(0)
  },
}

export const ModelsPage: Story = {
  ...shows(FLEET, '/router/models'),
  name: 'Models and permissions, opened by its address',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'Models and permissions')).toBeVisible()
    await expect(within(canvasElement).getByRole('region', { name: 'Models' })).toBeVisible()
  },
}

const UNKNOWN = 'quill' as AgentId
const WITH_UNKNOWN: Computer = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const unknownAgent = (path: string) => page(path, {
  setup: () => update(s => ({
    computers: [WITH_UNKNOWN], agentAccounts: [signIn('laptop'), signIn('laptop', { id: 'laptop-quill', agent: UNKNOWN, method: 'quill_sign_in', plan: null, source: 'quill/mark/one' })],
    agentRuns: [runOn('laptop', 'run-catalogue', { agent: UNKNOWN })], agentSessions: [...s.agentSessions, { ...SESSION, id: 'ses-run-catalogue', title: 'Spring catalogue', agent: UNKNOWN }],
    computer: { ...s.computer, agent: UNKNOWN, models: { claude: 'opus' }, routes: { chat: { agent: UNKNOWN, source: 'quill/mark/one', model: 'quill-large' } } },
  })),
})
const DARK = { globals: { theme: 'dark' } }

export const UnknownAgent: Story = {
  ...unknownAgent('/router'),
  name: 'An agent this page doesn’t know, with a job, an account and a saved choice',
  play: async ({ canvasElement }) => {
    await expect(await heading(canvasElement, 'One job is running')).toBeVisible()
    await expect(within(canvasElement).getByText('Laptop is online. Claude Code is ready.')).toBeVisible()
    await expect(await rows(canvasElement, 'My computers')).toContain('Spring catalogueRunning with Quill.')
    await expect(await rows(canvasElement, 'My AI')).toContain('Quill')
    const section = await goes(canvasElement)
    await expect(section.getByRole('button', { name: 'Issues, chats and tools: Quill, Another sign-in method' })).toBeVisible()
    await expect(section.getByRole('button', { name: 'Model for Issues, chats and tools: quill-large' })).toBeVisible()
    await pick(canvasElement, 'Mail and Telegram', 'Claude Code, t•••@k•••.com')
    await expect(getState().computer.routes).toEqual({ chat: { agent: UNKNOWN, source: 'quill/mark/one', model: 'quill-large' }, message: CLAUDE_ROUTE })
    await expect(getState().computer.agent).toBe(UNKNOWN)
  },
}
export const UnknownAgentDark: Story = { ...UnknownAgent, ...DARK, name: 'An agent this page doesn’t know, dark' }

export const UnknownDefaultAgent: Story = {
  ...unknownAgent('/router/models'),
  name: 'The saved default is an agent this page doesn’t know',
  play: async ({ canvasElement }) => {
    await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Default agent: Quill' }))
    await expect(await screen.findByRole('menuitemradio', { name: 'Quill' })).toHaveAttribute('aria-disabled', 'true')
    await expect(screen.getByRole('menuitemradio', { name: 'Codex' })).not.toHaveAttribute('aria-disabled', 'true')
  },
}
export const UnknownDefaultAgentDark: Story = { ...UnknownDefaultAgent, ...DARK, name: 'The saved default is an agent this page doesn’t know, dark' }

export const OldAddresses: Story = {
  ...shows(FLEET, '/settings/agents/computer'),
  name: 'The old addresses in Settings lead here',
  play: async ({ canvasElement }) => {
    await heading(canvasElement, 'One job is running')
    await expect(getRoute().path).toBe('/router')
    navigate('/settings/computer/studio')
    await expect(await heading(canvasElement, 'Studio')).toBeVisible()
    await expect(getRoute().path).toBe('/router/computer/studio')
    navigate('/settings')
    const settings = within(await within(canvasElement).findByRole('navigation', { name: 'Settings sections' }))
    await userEvent.click(settings.getByRole('link', { name: 'Computers' }))
    await heading(canvasElement, 'One job is running')
    await expect(getState().computers).toHaveLength(3)
  },
}

const phone = (id: string, title: string, ready: string): Story => ({
  ...inFrame(id, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector('.hubt h1')?.textContent === ready)
    const body = doc.querySelector('.hubt')!
    await expect(body.scrollWidth).toBeLessThanOrEqual(body.clientWidth)
    for (const box of doc.querySelectorAll('.s-page :is(.setlist-control, .setlist-text, .cblock)')) await expect(box.getBoundingClientRect().right, box.textContent).toBeLessThanOrEqual(320)
  },
})
export const SeveralOnAPhone: Story = phone('pages-router--several', 'Router on a phone', 'One job is running')
export const NoComputerOnAPhone: Story = phone('pages-router--no-computer', 'Router without a computer on a phone', 'Add your first computer')
export const OneComputerOnAPhone: Story = phone('pages-router--one-computer', 'Router with one computer on a phone', 'Ready for work')
export const AllOfflineOnAPhone: Story = phone('pages-router--all-offline', 'Router with every computer offline on a phone', 'All your computers are offline')
export const LongNamesOnAPhone: Story = phone('pages-router--long-names', 'Router with long names on a phone', `New sign-in on ${LONG_NAMES[0]}`)
export const WithoutSignInOnAPhone: Story = phone('pages-router--without-sign-in', 'Router without a sign-in on a phone', 'Sign in on Laptop')
export const CustomAddressOnAPhone: Story = phone('pages-router--custom-address', 'Router with a custom address on a phone', 'Ready for work')
export const WhatGoesWhereOnAPhone: Story = phone('pages-router--what-goes-where-stuck', 'What goes where on a phone', 'Ready for work')
export const WhatGoesWhereLongNamesOnAPhone: Story = phone('pages-router--what-goes-where-long-names', 'What goes where with long names on a phone', 'Ready for work')
export const WhatHappenedOnAPhone: Story = phone('pages-router--what-happened', 'What happened on a phone', 'One job is running')
export const WhatHappenedLongNamesOnAPhone: Story = phone('pages-router--what-happened-long-names', 'What happened with long names on a phone', 'Ready for work')
export const WhatGoesWhereAddressOnAPhone: Story = phone('pages-router--what-goes-where-address', 'What goes where with an address on a phone', 'Ready for work')
export const WhatGoesWhereAddressOffOnAPhone: Story = phone('pages-router--what-goes-where-address-off', 'What goes where with an address that is off on a phone', 'Ready for work')

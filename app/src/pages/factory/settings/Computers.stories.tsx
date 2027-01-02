import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, MachineRepository, TargetComputer, WorkBlock } from '../../../../../shared/index.ts'
import { api } from '../../../lib/remote/index.ts'
import { getRoute, navigate } from '../../../lib/router.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { access } from '../api.ts'
import { data } from '../demo.ts'
import { smallProject } from '../home/storyRecords.ts'
import { attempt, evidence, PASSED, showReview } from '../review/fixtures.ts'
import { LOOK_MS } from '../target/look.ts'
import { standIn } from '../target/standIn.ts'

const meta = { title: 'Pages/Factory computers', id: 'pages-factory-computers', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const LIST = '/factory/invoices/settings/computers'
const PORTAL = 'github.com/kestrel/client-portal'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const repo = (key: string, more: Partial<MachineRepository> = {}): MachineRepository => ({ key, name: key.split('/').at(-1)!, defaultBranch: 'main', host: 'github', checks: [{ name: 'npm test', command: 'npm test' }], ...more })
const studio = (more: Partial<Computer> = {}): Computer => ({
  id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: ago(1), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }], repos: [repo(PORTAL), repo('github.com/kestrel/handbook', { checks: [] })], ...more,
})
const box = (more: Partial<Computer> = {}): Computer => studio({ id: 'mach_box', name: 'Build box', os: 'Ubuntu 24.04', repos: [], proxy: { address: '100.64.0.7:7777', name: 'box' }, ...more })
const account = (machine: string, more: Partial<AgentAccount> = {}): AgentAccount => ({ id: `acc-${machine}`, machine, agent: 'claude', method: 'claude.ai', plan: 'Max', label: 'l…h@kestrel.example', state: 'ready', connectedAt: ago(9000), checkedAt: null, expiresAt: null, ...more })

const fleet = (computers = [studio(), box()], agentAccounts = [account('mach_studio')]) => () => {
  smallProject()
  update({ computers, agentAccounts })
}

const inPage = (canvasElement: HTMLElement) => within(canvasElement.querySelector<HTMLElement>('main')!)

export const List: Story = { ...page(LIST, { setup: fleet() }) }

export const ListDark: Story = { ...page(LIST, { setup: fleet() }), globals: { theme: 'dark' } }

export const One: Story = { ...page(`${LIST}/mach_studio`, { setup: fleet() }) }

export const OneWithOfficeClosed: Story = {
  ...page(`${LIST}/mach_studio`, { setup: () => { fleet()(); update({ officeClosed: true }) } }),
  name: 'One computer keeps its way back while Office is closed',
  play: async ({ canvasElement }) => {
    await userEvent.click(await waitFor(() => within(canvasElement.querySelector<HTMLElement>('.s-page')!).getByRole('link', { name: 'Computers' })))
    await waitFor(() => expect(getRoute().path).toBe(LIST))
  },
}

export const WithGrokBuild: Story = {
  ...page(`${LIST}/mach_box`, { setup: fleet([box({ agents: [...studio().agents, { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null }], repos: [repo(PORTAL)] })], [account('mach_box'), account('mach_box', { id: 'acc-grok', agent: 'grok', method: 'grok.com', plan: null, label: 'grok.com account' })]) }),
  name: 'A computer with Grok Build says that it doesn’t work in the Factory yet, and which agents do',
  play: async ({ canvasElement }) => {
    const main = inPage(canvasElement)
    await expect(await main.findByText('Version 1.0.121. Doesn’t work in the Factory yet. Use Claude Code or Codex.')).toBeVisible()
    await expect(main.getByText('Version 2.1.347. Ready for chats and work orders.')).toBeVisible()
  },
}

export const SharedPartsStayInTheFactory: Story = {
  ...page(LIST, { setup: fleet() }),
  name: 'The project keeps its computers’ readiness and repositories, and the computer itself is one link away in Router',
  play: async ({ canvasElement }) => {
    const main = () => inPage(canvasElement)
    await expect(await main().findByText(/^These computers are yours\. You can use them in every project\./)).toBeVisible()
    await expect(main().queryByRole('region', { name: 'What Legan may do' })).toBeNull()
    await expect(main().queryByRole('button', { name: 'Add computer' })).toBeNull()
    await expect(main().getByRole('link', { name: /^Computers in Router/ })).toHaveTextContent('Add, pause and remove computers, and manage their accounts and permissions.')
    const leaves = () => main().queryAllByRole('link').map(one => one.getAttribute('href') ?? '').filter(href => /\/settings\/(agents|computer)\b/.test(href) && !href.includes('/factory/'))
    await expect(leaves(), 'a row').toEqual([])
    await userEvent.click(main().getByRole('link', { name: /^Studio Mac/ }))
    await waitFor(() => expect(getRoute().path).toBe(`${LIST}/mach_studio`))
    await waitFor(() => expect(main().getByText(/^This computer is yours\. You can use it in every project\./)).toBeVisible())
    await expect(leaves(), 'one computer').toEqual([])
    await expect(main().getByText('Version 2.1.347. Ready for chats and work orders.')).toBeVisible()
    await expect(main().queryByText(/Ready for documents/)).toBeNull()
    await expect(main().getByRole('region', { name: 'Repositories' })).toBeVisible()
    for (const gone of ['Remove', 'Take new work']) await expect(main().queryByRole('button', { name: gone }), gone).toBeNull()
    await expect(main().queryByRole('switch', { name: 'Take new work' })).toBeNull()
    await expect(main().queryByRole('region', { name: 'Accounts' })).toBeNull()
    await userEvent.click(main().getByRole('link', { name: /^Studio Mac in Router/ }))
    await waitFor(() => expect(getRoute().path).toBe('/router/computer/mach_studio'))
    await expect(await main().findByRole('switch', { name: 'Take new work' })).toBeVisible()
    await userEvent.click(main().getByRole('link', { name: /^Back to / }))
    await waitFor(() => expect(getRoute().path, 'back to the project').toBe(`${LIST}/mach_studio`))
    await userEvent.click(main().getAllByRole('link', { name: 'Computers' }).at(-1)!)
    await waitFor(() => expect(getRoute().path, 'Back').toBe(LIST))
    await waitFor(() => expect(main().getByRole('heading', { level: 1, name: 'Computers' }).getBoundingClientRect().top, 'the list opens at its start').toBeGreaterThan(0))
    navigate(`${LIST}/mach_box`)
    await waitFor(() => expect(main().getByRole('heading', { level: 1, name: 'Build box' })).toBeVisible())
    update({ computers: [studio()] })
    await waitFor(() => expect(getRoute().path, 'removed somewhere else').toBe(LIST))
  },
}

const blockedOrder = (computers: Computer[], accounts: AgentAccount[]) => () => {
  fleet(computers, accounts)()
  const order = data().workOrders.find(one => one.key === 'WO-11')!
  update({ workOrders: [{ ...order, parent: null, blockedBy: [], target: accounts[0] ? { machine: 'mach_studio', account: accounts[0].id, model: null } : null }] })
}

const answering = (block: WorkBlock | null) => () => {
  const before = standIn.answer
  if (block) standIn.answer = async repository => {
    const found = await before(repository)
    const placed = (one: TargetComputer) => block.about === 'computer' ? { ...one, block } : { ...one, accounts: Object.fromEntries(Object.keys(one.accounts).map(id => [id, { block, warning: null }])) }
    return { ...found, computers: found.computers.map(one => one.id === 'mach_studio' ? placed(one) : one) }
  }
  return () => { standIn.answer = before }
}

type Fix = { name: string; setup: () => void; path?: string; button: RegExp; in?: string; block?: WorkBlock; lands: string; on: RegExp }

const fixed = ({ name, setup, path = '/work-order/WO-11', button, in: menu, block = undefined, lands, on }: Fix): Story => ({
  ...page(path, { setup, beforeEach: answering(block ?? null) }),
  name,
  play: async ({ canvasElement }) => {
    const main = inPage(canvasElement)
    if (menu) await userEvent.click((await main.findAllByRole('button', { name: new RegExp(menu) }))[0]!)
    const found = menu ? await screen.findByRole('menuitem', { name: button }) : (await main.findAllByRole(path.endsWith('settings') || path.endsWith('review') ? 'link' : 'button', { name: button }))[0]!
    await userEvent.click(found)
    await waitFor(() => expect(getRoute().path).toBe(lands))
    await waitFor(() => {
      const here = document.activeElement!
      const said = here.getAttribute('aria-label') ?? here.textContent
      return expect(said, 'the focus is on what to fix').toMatch(on)
    })
    const row = canvasElement.querySelector('[data-pointed]')!
    const box = row.getBoundingClientRect()
    await expect(box.top >= 0 && box.bottom <= innerHeight, 'and it is in view').toBe(true)
    if (lands.startsWith('/factory/')) await expect(within(canvasElement).getByRole('complementary', { name: 'Factory' })).toBeVisible()
    else await expect(within(canvasElement).getByRole('link', { name: /^Back to / })).toBeVisible()
  },
})

const STUDIO_PAGE = `${LIST}/mach_studio`
const IN_ROUTER = (id: string) => `/router/computer/${id}`
const block = (reason: WorkBlock['reason']): WorkBlock => ({ reason, about: 'computer', text: '' })

export const FixSandbox: Story = fixed({ name: 'Fix: no safety sandbox lands on Run commands', setup: blockedOrder([studio({ commands: false })], [account('mach_studio')]), block: block('sandbox_unavailable'), button: /^How to fix$/, lands: STUDIO_PAGE, on: /^Run commands/ })
const withFolder = (claude: string | undefined, codex: string | undefined) => studio({ agents: studio().agents.map(agent => ({ ...agent, problem: agent.id === 'claude' ? claude : codex })) })
export const FixComputerFolder: Story = fixed({ name: 'Fix: a wrong folder setting of Legan lands on the agent that names it', setup: blockedOrder([withFolder(undefined, 'legan_folder')], [account('mach_studio')]), block: block('computer_folder'), button: /^How to fix$/, lands: STUDIO_PAGE, on: /^Codex.*LEGAN_HOME/ })
export const FixAccountFolder: Story = fixed({ name: 'Fix: a wrong settings folder lands on the agent it belongs to', setup: blockedOrder([withFolder('own_folder', 'own_folder')], [account('mach_studio', { agent: 'codex' })]), block: { ...block('account_folder'), about: 'account' }, button: /^How to fix$/, lands: STUDIO_PAGE, on: /^Codex.*CODEX_HOME/ })
export const FixPaused: Story = fixed({ name: 'Fix: a paused computer lands on Take new work', setup: blockedOrder([studio({ pausedAt: ago(5) })], [account('mach_studio')]), button: /^Open computer$/, lands: IN_ROUTER('mach_studio'), on: /^Take new work/ })
export const FixSignedOut: Story = fixed({ name: 'Fix: a signed-out account lands on that account', setup: blockedOrder([studio()], [account('mach_studio', { state: 'signed_out' })]), button: /^Open account$/, lands: IN_ROUTER('mach_studio'), on: /^Claude Code/ })
export const FixChanged: Story = fixed({ name: 'Fix: another person’s sign-in lands on that account', setup: blockedOrder([studio()], [account('mach_studio', { state: 'changed' })]), button: /^Connect again$/, lands: IN_ROUTER('mach_studio'), on: /^Claude Code/ })
export const FixDisconnected: Story = fixed({ name: 'Fix: an account on another computer lands on the computer that holds it', setup: blockedOrder([studio(), box()], [account('mach_box', { state: 'disconnected' })]), button: /^Connect account$/, lands: IN_ROUTER('mach_box'), on: /^Claude Code/ })
export const FixAccountPaused: Story = fixed({ name: 'Fix: a paused computer that holds the account lands on its Take new work', setup: blockedOrder([studio(), box({ pausedAt: ago(5) })], [account('mach_box')]), button: /^Open computer$/, lands: IN_ROUTER('mach_box'), on: /^Take new work/ })
export const FixOutdated: Story = fixed({ name: 'Fix: an older Legan lands on the update', setup: blockedOrder([studio({ updateAvailable: true })], [account('mach_studio')]), block: block('runner_outdated'), button: /^Open computer$/, lands: IN_ROUTER('mach_studio'), on: /^Update available/ })
export const FixRepositoryMenu: Story = fixed({ name: 'Open Computers in the repository menu lands on the first computer', setup: blockedOrder([studio(), box()], [account('mach_studio')]), in: '^Repository', button: /^Open Computers$/, lands: LIST, on: /^Studio Mac/ })

const FIFTEEN = Array.from({ length: 15 }, (_, i) => repo(`github.com/kestrel/other-${i}`))

export const FixChecks: Story = fixed({
  name: 'Fix: checks that didn’t run land on the repository, also past the first ten', path: '/work-order/WO-7/review', button: /^Open Studio Mac in Settings$/, lands: `${LIST}/m1`, on: /^kestrel\/client-portal/,
  setup: () => {
    showReview({ attempts: [attempt(1, { evidence: evidence({ checks: PASSED.map(one => ({ ...one, status: 'not_run', exitCode: null, durationMs: null })) }) })] })
    update({ computers: [studio({ id: 'm1', repos: [...FIFTEEN, repo(getState().workAttempts![0]!.repository)] })] })
  },
})

export const FixOneRepository: Story = fixed({ name: 'A repository on General lands on it', path: '/factory/invoices/settings', setup: fleet(), button: /^kestrel\/client-portal/, lands: STUDIO_PAGE, on: /^kestrel\/client-portal/ })
export const FixSharedRepository: Story = fixed({ name: 'A repository on several computers lands on the list', path: '/factory/invoices/settings', setup: fleet([studio(), box({ repos: [repo(PORTAL)] })]), button: /^kestrel\/client-portal/, lands: LIST, on: /^Studio Mac/ })
export const FixVersions: Story = {
  ...page('/work-order/WO-11', { setup: blockedOrder([studio({ proxy: { address: '100.64.0.6:7777', name: 'studio' } }), box()], [account('mach_box')]), beforeEach: answering(block('proxy_version')) }),
  name: 'Fix: two versions of Legan ring both computers that could be the older one',
  play: async ({ canvasElement }) => {
    await userEvent.click((await inPage(canvasElement).findAllByRole('button', { name: 'Open Computers' }))[0]!)
    await waitFor(() => expect(getRoute().path).toBe(LIST))
    await waitFor(() => expect([...canvasElement.querySelectorAll('[data-pointed]')].map(one => one.querySelector('.setlist-label')?.textContent)).toEqual([expect.stringMatching(/^Studio Mac/), expect.stringMatching(/^Build box/)]))
    await expect(document.activeElement, 'the first one has the focus').toHaveTextContent(/^Studio Mac/)
  },
}

export const NotFound: Story = {
  ...page(`${LIST}/mach_gone`, { setup: fleet() }),
  name: 'A computer that is gone leads back to the list',
  play: async ({ canvasElement }) => {
    await expect(await inPage(canvasElement).findByText('Computer not found')).toBeVisible()
    await userEvent.click(inPage(canvasElement).getAllByRole('link', { name: 'Computers' })[0]!)
    await waitFor(() => expect(getRoute().path).toBe(LIST))
  },
}

const onAPhone = (id: string, name: string): Story => ({
  ...inFrame(id, 390, `${name} at 390 px`),
  name: `${name} fits a phone`,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, (found: Document) => found.querySelector('.fac-computers .setlist-row'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
    const cut = [...doc.querySelectorAll('.fac-computers .setlist-card')].flatMap(card => [...card.querySelectorAll('a, button, .pc-state, .setlist-label')].filter(one => one.getBoundingClientRect().right > card.getBoundingClientRect().right + 1))
    await expect(cut.map(one => one.textContent)).toEqual([])
  },
})

export const ListOnAPhone: Story = onAPhone('pages-factory-computers--list', 'The list')
export const OneOnAPhone: Story = onAPhone('pages-factory-computers--one', 'One computer')

const blockedAccount = (reason: WorkBlock['reason']) => () => {
  const before = standIn.answer
  standIn.answer = async repository => {
    const found = await before(repository)
    const refused = { block: { reason, about: 'account' as const, text: '' }, warning: null }
    const all = (accounts: object) => Object.fromEntries(Object.keys(accounts).map(id => [id, refused]))
    return { ...found, computers: found.computers.map(one => ({ ...one, accounts: all(one.accounts) })), accounts: all(found.accounts) }
  }
  return () => { standIn.answer = before }
}

const onLook = (answer: () => void) => () => {
  const { machines } = api()
  const { look } = machines
  machines.look = async () => answer()
  return () => { machines.look = look }
}

const ready = (canvasElement: HTMLElement, name = 'Build setup') => within(inPage(canvasElement).getByRole('region', { name }))
const rowOf = (inside: { getByText: (text: string, options: { selector: string }) => HTMLElement }, label: string) => inside.getByText(label, { selector: '.setlist-label' }).closest<HTMLElement>('.setlist-row')!

export const ReadyChecksAreAdvice: Story = {
  ...page(LIST, {
    setup: fleet([studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: ago(6) })]),
    beforeEach: onLook(() => update({ computers: [studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: ago(0) })] })),
  }),
  name: 'Build setup: no checks is advice, and the repository leads to General',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement).getByText('You can build. The review will show no checks.')).toBeVisible())
    const set = ready(canvasElement).getByRole('button', { name: 'Set checks, Checks' })
    await userEvent.click(set)
    const how = within(await screen.findByRole('dialog', { name: 'Set checks' }))
    await userEvent.click(how.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(how.getByRole('status')).toHaveTextContent('Not yet. Checks: None set.'))
    update({ computers: [studio()] })
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Set checks' })).toBeNull())
    await waitFor(() => expect(rowOf(ready(canvasElement), 'Checks')).toHaveFocus())
    await expect(rowOf(ready(canvasElement), 'Checks')).toHaveTextContent('npm test')
    await expect(rowOf(ready(canvasElement), 'GitHub CLI')).toHaveTextContent('Not known')
    await userEvent.click(ready(canvasElement).getByRole('link', { name: 'kestrel/client-portal' }))
    await waitFor(() => expect(getRoute().path).toBe('/factory/invoices/settings'))
  },
}

export const ReadyPaused: Story = {
  ...page(STUDIO_PAGE, { setup: fleet([studio({ pausedAt: ago(5) })], [account('mach_studio', { state: 'signed_out' })]) }),
  name: 'Build setup: Resume resumes the computer there, and signing in shows its command',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement).getByText('Two things to fix.')).toBeVisible())
    const { machines } = api()
    const { setPaused } = machines
    machines.setPaused = (async () => { update({ computers: [studio()] }) }) as unknown as typeof setPaused
    try {
      await userEvent.click(ready(canvasElement).getByRole('button', { name: 'Resume, Computer' }))
      await waitFor(() => expect(ready(canvasElement).getByText('Studio Mac is online')).toBeVisible())
    } finally {
      machines.setPaused = setPaused
    }
    await userEvent.click(ready(canvasElement).getByRole('button', { name: 'Sign in, Agent account' }))
    const how = within(await screen.findByRole('dialog', { name: 'Sign in' }))
    await expect(how.getByText(/account login claude/)).toBeInTheDocument()
  },
}

export const ReadyGitHub: Story = {
  ...page(LIST, {
    setup: fleet([studio({ github: { host: 'github.com', state: 'signed_in' } })]),
    beforeEach: onLook(() => update({ computers: [studio({ github: { host: 'github.com', state: 'signed_in' }, lookedAt: ago(0) })] })),
  }),
  name: 'Build setup: the GitHub row says what the computer reports, and never stops a build',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement, 'Ready to build').getByText('Everything is set up.')).toBeVisible())
    update({ computers: [studio({ github: { host: 'github.com', state: 'no_cli' } })] })
    await waitFor(() => expect(ready(canvasElement).getByText('Legan can’t find the GitHub CLI on this computer.')).toBeVisible())
    update({ computers: [studio({ github: { host: 'github.com', state: 'signed_out' } })] })
    await userEvent.click(await ready(canvasElement).findByRole('button', { name: 'Sign in, GitHub CLI' }))
    const how = within(await screen.findByRole('dialog', { name: 'Sign in' }))
    await expect(how.getByText(/gh auth login/)).toBeInTheDocument()
    await userEvent.click(how.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await waitFor(() => expect(ready(canvasElement, 'Ready to build').getByText('Everything is set up.')).toBeVisible())
  },
}

export const ReadyNoAnswer: Story = {
  ...page(LIST, {
    setup: fleet([studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: ago(6) })]),
    beforeEach: onLook(() => { throw new Error('No answer') }),
  }),
  name: 'Build setup: Check again reports a lost connection to Legan',
  play: async ({ canvasElement }) => {
    await userEvent.click(await ready(canvasElement).findByRole('button', { name: 'Set checks, Checks' }))
    const how = within(await screen.findByRole('dialog', { name: 'Set checks' }))
    await userEvent.click(how.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(how.getByRole('status')).toHaveTextContent('No answer from Legan. Check your connection, then try again.'))
    await waitFor(() => expect(how.getByRole('button', { name: 'Check again' })).toBeEnabled())
  },
}

const staysSilent = () => {
  const undo = onLook(() => {})()
  const wait = window.setTimeout
  window.setTimeout = ((run: TimerHandler, ms?: number, ...rest: unknown[]) => wait(run, ms === LOOK_MS ? 300 : ms, ...rest)) as typeof window.setTimeout
  return () => {
    window.setTimeout = wait
    undo()
  }
}

export const ReadyNeverLooked: Story = {
  ...page(LIST, {
    setup: fleet([studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: null })], [account('mach_studio', { checkedAt: ago(6) })]),
    beforeEach: staysSilent,
  }),
  name: 'Build setup: a computer that stays silent names the time of its last look, and no time without one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await ready(canvasElement).findByRole('button', { name: 'Set checks, Checks' }))
    const how = within(await screen.findByRole('dialog', { name: 'Set checks' }))
    await userEvent.click(how.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(how.getByRole('status').textContent).toBe('Studio Mac didn’t answer.'))
    await waitFor(() => expect(how.getByRole('button', { name: 'Check again' })).toBeEnabled())
    update({ computers: [studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: ago(6) })] })
    await waitFor(() => expect(how.getByRole('status').textContent).toBe('Studio Mac didn’t answer. Checked 6 minutes ago.'))
  },
}

const secondAsk = (answer: () => void) => () => {
  let asks = 0
  return onLook(() => { if (++asks === 2) answer() })()
}

export const ReadySecondAsk: Story = {
  ...page(LIST, {
    setup: fleet([studio({ repos: [repo(PORTAL, { checks: [] })], lookedAt: ago(6) })]),
    beforeEach: secondAsk(() => update({ computers: [studio({ lookedAt: ago(0) })] })),
  }),
  name: 'Build setup: a computer that missed the first ask gets a second one',
  play: async ({ canvasElement }) => {
    await userEvent.click(await ready(canvasElement).findByRole('button', { name: 'Set checks, Checks' }))
    const how = within(await screen.findByRole('dialog', { name: 'Set checks' }))
    await userEvent.click(how.getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), { timeout: 9000 })
    await expect(rowOf(ready(canvasElement), 'Checks')).toHaveTextContent('npm test')
  },
}

export const ReadyNoRepository: Story = {
  ...page(LIST, { setup: () => {
    fleet([studio({ repos: [], commands: null, agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.100', model: 'sonnet' }] })])()
    update({ workOrders: [] })
  }, beforeEach: blockedAccount('agent_outdated') }),
  name: 'Build setup: no repository hands out the command, an old Claude Code is to fix, and what isn’t known says so',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement).getByText('Two things to fix.')).toBeVisible())
    await expect(rowOf(ready(canvasElement), 'Agent account')).toHaveTextContent('Claude Code is too old')
    await expect(rowOf(ready(canvasElement), 'Safety sandbox')).toHaveTextContent('Not known yet on Studio Mac')
    await userEvent.click(ready(canvasElement).getByRole('button', { name: 'Add repository, Repository' }))
    const how = within(await screen.findByRole('dialog', { name: 'Add repository' }))
    await expect(how.getByText(/^Studio Mac has no repository added\. .* run this in your repository’s folder\. Legan takes the install command from your lockfile/)).toBeInTheDocument()
    await expect(how.getByText(/legan repo add \.$/)).toBeInTheDocument()
    await expect(how.queryByText(/Properties/)).toBeNull()
  },
}

export const ReadyCustomAddress: Story = {
  ...page(LIST, { setup: fleet([studio()], [account('mach_studio', { method: 'oauth_token', plan: null, label: 'Custom address', address: { host: 'ai.example.net', custom: true } })]) }),
  name: 'Build setup: an account at a custom address says that it can cost money',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement).getByText(/^Claude Code uses a custom address, ai\.example\.net\. It can cost money for each use\./)).toBeVisible())
  },
}

export const ReadyNoComputer: Story = {
  ...page(LIST, { setup: fleet([], []) }),
  name: 'Build setup: with no computer there is one Add computer, and the rest waits',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(ready(canvasElement).getByText('Connect a computer to start.')).toBeVisible())
    await expect(inPage(canvasElement).getAllByRole('button', { name: /Add computer/ })).toHaveLength(1)
    await expect(ready(canvasElement).getAllByText('Waiting for a computer')).toHaveLength(4)
    await expect(inPage(canvasElement).queryByRole('region', { name: 'Defaults' })).toBeNull()
  },
}

export const ReadyNoComputerDark: Story = { ...ReadyNoComputer, name: 'Build setup with no computer, dark', globals: { theme: 'dark' } }

const CHECKED = ['Types', 'Tests', 'Lint'].map(name => ({ name, command: `npm run ${name.toLowerCase()}` }))

const mayNotBuild = () => {
  const before = access.answer
  access.answer = async () => ({ enabled: true, mayBuild: false })
  return () => { access.answer = before }
}

const fresh = (computers: Computer[], accounts = [account('mach_studio')]) => () => {
  blockedOrder(computers, accounts)()
  update(s => ({ workOrders: s.workOrders!.map(one => ({ ...one, repository: PORTAL })) }))
}


export const OrderWithoutComputer: Story = {
  ...page('/work-order/WO-11', { setup: fresh([], []) }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await inPage(canvasElement).findAllByRole('button', { name: 'Check setup' }))[0]!)
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    await waitFor(() => expect(list.getByRole('status')).toHaveTextContent('Connect a computer to start.'))
  },
}

export const OrderWithoutComputerDark: Story = { ...OrderWithoutComputer, globals: { theme: 'dark' } }

const accessLost = () => {
  const before = access.answer
  connection.online = false
  access.answer = async () => {
    if (!connection.online) throw new Error('No answer')
    return { enabled: true, mayBuild: true }
  }
  return () => { access.answer = before }
}

const connection = { online: false }

export const RetryAccess: Story = {
  ...page('/work-order/WO-11', { setup: fresh([studio()]), beforeEach: accessLost }),
  name: 'After a failed question about access, Build stays closed until the answer is a yes',
  play: async ({ canvasElement }) => {
    const main = inPage(canvasElement)
    await expect((await main.findAllByText('Legan doesn’t know yet whether building is open for your account.'))[0]!).toBeVisible()
    await expect(main.getAllByRole('button', { name: 'Build' })[0]!).toHaveAttribute('aria-disabled', 'true')
    await userEvent.click(main.getAllByRole('button', { name: 'Check setup' })[0]!)
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    await expect(list.getByRole('status')).toHaveTextContent('Legan doesn’t know yet whether building is open for your account.')
    await expect(list.queryByText(/You can build/)).toBeNull()
    connection.online = true
    await userEvent.click(list.getByRole('button', { name: 'Try again, Build access' }))
    await waitFor(() => expect(list.getByRole('status')).toHaveTextContent(/^You can build\./))
    await expect(list.queryByText('Build access')).toBeNull()
  },
}

export const RetrySetup: Story = {
  ...page('/work-order/WO-11', {
    setup: fresh([studio()]),
    beforeEach: () => {
      const before = standIn.answer
      connection.online = false
      standIn.answer = async repository => {
        if (!connection.online) throw new Error('No answer')
        return before(repository)
      }
      return () => { standIn.answer = before }
    },
  }),
  play: async ({ canvasElement }) => {
    await userEvent.click((await inPage(canvasElement).findAllByRole('button', { name: 'Check setup' }))[0]!)
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    const retry = await list.findByRole('button', { name: 'Try again' })
    await expect(list.getByRole('status')).toHaveTextContent('Legan couldn’t check your computers.')
    connection.online = true
    await userEvent.click(retry)
    await expect(await list.findByText('Studio Mac is online')).toBeVisible()
    await expect(list.queryByRole('button', { name: 'Try again' })).toBeNull()
  },
}

export const ReadyFromAnOrder: Story = {
  ...page('/work-order/WO-11', { setup: fresh([studio({ commands: false, repos: [repo(PORTAL, { checks: [] })] })]) }),
  name: 'Build setup opens from a work order, and advice leaves Build on',
  play: async ({ canvasElement }) => {
    await userEvent.click((await inPage(canvasElement).findAllByRole('button', { name: 'Check setup' }))[0]!)
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    await waitFor(() => expect(list.getByText(/^You can build\./)).toBeVisible())
    await expect(rowOf(list, 'Safety sandbox')).toHaveTextContent('Can’t start on Studio Mac')
    await expect(list.getByRole('button', { name: /^Build/ })).toBeEnabled()
    await userEvent.click(list.getByRole('button', { name: 'Repair, Safety sandbox' }))
    await waitFor(() => expect(getRoute().path).toBe(STUDIO_PAGE))
    await expect(screen.queryByRole('dialog')).toBeNull()
  },
}

export const ReadyFromAnOrderDark: Story = { ...page('/work-order/WO-11', { setup: fresh([studio()]) }), globals: { theme: 'dark' } }

export const MayNotBuild: Story = {
  ...page('/work-order/WO-11', { setup: fresh([studio()]), beforeEach: mayNotBuild }),
  name: 'A person who may not build yet reads it beside Build, and can still check the setup',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(inPage(canvasElement).getAllByText('Building isn’t open for your account yet.')[0]).toBeVisible())
    await userEvent.click(inPage(canvasElement).getAllByRole('button', { name: 'Check setup' })[0]!)
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    await waitFor(() => expect(list.getByRole('status')).toHaveTextContent(/^Building isn’t open for your account yet\. Everything it needs is set up\.$/))
    await expect(rowOf(list, 'Build access')).toHaveTextContent('Not open yet')
    await expect(list.queryByRole('button', { name: /^Build/ })).toBeNull()
  },
}

const readyOrder = () => update(s => ({
  computers: [studio({ repos: [repo(PORTAL, { checks: CHECKED })] })], agentAccounts: [account('mach_studio'), account('mach_studio', { id: 'acc-codex', agent: 'codex' })],
  workOrders: s.workOrders!.map(one => one.key === 'WO-18' ? { ...one, target: null } : one),
}))

export const ReadyFromAgents: Story = {
  ...page('/factory/invoices/agents?show=review', { setup: readyOrder }),
  name: 'Build setup opens beside a chat, for the build that is shown',
  play: async ({ canvasElement }) => {
    const work = within(await inPage(canvasElement).findByRole('region', { name: 'Workspace' }))
    await userEvent.click(work.getByRole('button', { name: /Count how many days late each client pays/ }))
    await userEvent.click(await work.findByRole('button', { name: 'Check setup' }))
    const list = within(await screen.findByRole('dialog', { name: 'Build setup' }))
    await waitFor(() => expect(list.getByText('Count how many days late each client pays')).toBeVisible())
    await waitFor(() => expect(rowOf(list, 'Checks'), 'the same checks as the attempt behind it').toHaveTextContent('Types, Tests, Lint'))
    await userEvent.click(await list.findByRole('button', { name: 'Choose, Agent account' }))
    await waitFor(() => expect(getRoute().path, 'the pickers are on the work order').toBe('/work-order/WO-18'))
  },
}

export const MayNotBuildFromAgents: Story = {
  ...page('/factory/invoices/agents?show=review', { setup: readyOrder, beforeEach: mayNotBuild }),
  name: 'A person who may not build yet reads the same beside Build in the Agents workspace, and Build starts nothing',
  play: async ({ canvasElement }) => {
    const work = within(await inPage(canvasElement).findByRole('region', { name: 'Workspace' }))
    await userEvent.click(work.getByRole('button', { name: /Count how many days late each client pays/ }))
    await waitFor(() => expect(work.getAllByText('Building isn’t open for your account yet.')[0]).toBeVisible())
    const build = work.getByRole('button', { name: /^Build/ })
    await expect(build).toHaveAttribute('aria-disabled', 'true')
    await expect(build).toHaveAccessibleDescription('Building isn’t open for your account yet.')
    const attempts = getState().workAttempts!.length
    await userEvent.click(build)
    await expect(getState().workAttempts).toHaveLength(attempts)
  },
}

export const OneDemoComputer: Story = {
  ...page('/work-order/WO-10'),
  name: 'The demo names one computer: on a build, on General, on Computers, and after it is renamed',
  play: async ({ canvasElement }) => {
    const named = async (name: string) => {
      navigate('/work-order/WO-10')
      await waitFor(() => expect(inPage(canvasElement).getByRole('region', { name: 'Built with' })).toHaveTextContent(name))
      navigate('/factory/invoices/settings')
      await waitFor(() => expect(inPage(canvasElement).getByRole('region', { name: 'Repositories' })).toHaveTextContent(`On ${name}.`))
      navigate(LIST)
      await waitFor(() => expect(inPage(canvasElement).getByText(name)).toBeVisible())
    }
    await named(getState().computer.name!)
    update(s => ({ computer: { ...s.computer, name: 'Office desktop' } }))
    await named('Office desktop')
  },
}

const light = (color: string) => color.match(/\d+/g)!.slice(0, 3).map(one => Number(one) / 255).map(one => one <= .04045 ? one / 12.92 : ((one + .055) / 1.055) ** 2.4).reduce((sum, one, n) => sum + one * [.2126, .7152, .0722][n]!, .05)
const contrast = (one: string, other: string) => Math.max(light(one), light(other)) / Math.min(light(one), light(other))
const broken = (name: string): Story => ({
  ...page(LIST, { setup: () => update(s => ({ computer: { ...s.computer, agents: { claude: { version: null, state: 'missing' }, codex: { version: '0.177.3', state: 'sandbox' } } } })) }),
  name,
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(inPage(canvasElement).getByText('Can’t write files')).toBeVisible())
    const behind = getComputedStyle(canvasElement.querySelector('.setlist-card')!).backgroundColor
    for (const one of canvasElement.querySelectorAll('.pc-agent-state')) await expect(contrast(getComputedStyle(one).color, behind), one.textContent).toBeGreaterThanOrEqual(4.5)
  },
})

export const RedStatus: Story = broken('A red status of an agent can be read')
export const RedStatusDark: Story = { ...broken('A red status of an agent can be read, dark'), globals: { theme: 'dark' } }

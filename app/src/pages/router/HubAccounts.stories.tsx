import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentId, Computer, HeldAccount, Hub, HubHolds, SourceRoutes } from '../../../../shared/index.ts'
import { STORY_NOW, atClock } from '../../design-system/testing/clock.ts'
import { api } from '../../lib/remote/index.ts'
import { getState, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { hubCalls } from './hubCalls.ts'

const meta = { title: 'Pages/Router', id: 'pages-router-hub-accounts', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const from = (minutes: number) => new Date(Date.parse(STORY_NOW) + minutes * 60_000).toISOString()
const repo = (key: string) => ({ key, name: key, defaultBranch: 'main', host: 'github' as const, checks: [] })
const CLAUDE_CODE = { id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }
const CODEX = { id: 'codex', name: 'Codex', version: '0.177.3', model: null }
const computer = (id: string, name: string, more: Partial<Computer> = {}): Computer => ({
  id, name, os: 'macOS 16.2', status: 'online', lastSeenAt: from(0), detailsOld: false, pausedAt: null, commands: true, proxy: null, runnerVersion: '0.3.0', updateAvailable: false, atOnce: 2,
  agents: [CLAUDE_CODE, CODEX], repos: [], ...more,
})
const DESKTOP = computer('desktop', 'Desktop', { os: 'Ubuntu 24.04' })
const LAPTOP = computer('laptop', 'Laptop')
const HUB: Hub = { id: 'desktop', machine: 'desktop', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [] }
const KEY = { id: 'key', label: 'Work key', kind: 'key', form: 'anthropic', on: true } as const

const CLAUDE: HeldAccount = {
  id: 'desktop-claude', kind: 'subscription', agent: 'claude', name: 'Claude', who: 'm•••@k•••.com', plan: 'max', source: 'claude/mark/one', alsoOn: [], renews: 'sign_in', state: 'ready',
  windows: [{ name: 'five_hour', leftPercent: 62, resetsAt: from(150), reportedAt: from(-4) }, { name: 'seven_day', leftPercent: 81, resetsAt: from(4000), reportedAt: from(-4) }],
}
const CHATGPT: HeldAccount = {
  ...CLAUDE, id: 'desktop-codex', agent: 'codex', name: 'ChatGPT', plan: 'pro', source: 'codex/mark/one', state: 'limit',
  windows: [{ name: 'five_hour', leftPercent: 0, resetsAt: from(45), reportedAt: from(-9) }],
}
const signIn = ({ id, agent, who, plan, source, state }: HeldAccount, more: Partial<AgentAccount> = {}): AgentAccount => ({
  id, machine: 'desktop', agent: agent as AgentId, method: agent === 'claude' ? 'claude.ai' : 'chatgpt', plan, label: who!, person: 'p1', source: source!, state: state === 'ended' ? 'signed_out' : state === 'disconnected' ? 'disconnected' : 'ready', connectedAt: from(-9000), checkedAt: from(0), expiresAt: null, ...more,
})

const held: HubHolds = { accounts: [], shares: false }
const hold = (accounts: HeldAccount[]) => {
  held.accounts = accounts
  update({ agentAccounts: accounts.map(account => signIn(account)) })
}

type Shown = { accounts?: HeldAccount[]; shares?: boolean; computers?: Computer[]; hub?: Partial<Hub>; routes?: SourceRoutes; calls?: Partial<typeof hubCalls>; open?: string }
const shows = ({ accounts = [], shares = false, computers = [DESKTOP, LAPTOP], hub = {}, routes = {}, calls = {}, open }: Shown = {}) => page(`/router/hub/desktop${open ? `?open=${open}` : ''}`, {
  setup: () => {
    held.shares = shares
    update(s => ({ computers, hubs: [{ ...HUB, ...hub }], agentRuns: [], computer: { ...s.computer, machine: 'laptop', routes } }))
    hold(accounts)
  },
  now: atClock(STORY_NOW),
  beforeEach: () => {
    const before = { ...hubCalls }
    Object.assign(hubCalls, { accounts: async () => structuredClone(held), usage: async (_hub: string, week: string) => ({ from: week, first: null, rows: [], callers: [], accounts: [] }), ...calls } satisfies Partial<typeof hubCalls>)
    localStorage.removeItem('legan.hubs.answered')
    return () => { Object.assign(hubCalls, before) }
  },
})

const pane = async (canvasElement: HTMLElement, name: string) => within(await within(canvasElement).findByRole('complementary', { name }))
const add = async (canvasElement: HTMLElement) => {
  await userEvent.click(await within(canvasElement).findByRole('button', { name: 'Add an AI account' }))
  return within(await screen.findByRole('dialog', { name: 'Add an AI account' }))
}
const ON_CLAUDE = 'account:desktop-claude'
const QUESTION = /^Use Claude on Desktop for your documents, chats/
const answering = async (run: (sent: number[]) => Promise<void>) => {
  const { machines } = api()
  const before = machines.setAtOnce
  const sent: number[] = []
  machines.setAtOnce = async (_id, atOnce) => { sent.push(atOnce); return {} }
  try { await run(sent) } finally { machines.setAtOnce = before }
}

export const NoAccount: Story = {
  ...shows(),
  name: 'A hub with no account, and a sign-in that shows up by itself',
  play: async ({ canvasElement }) => {
    await expect(await within(canvasElement).findByText('A subscription, an API key or a model on Desktop')).toBeVisible()
    const dialog = await add(canvasElement)
    await expect(dialog.getByRole('button', { name: /^Claude subscription/ })).toHaveAttribute('aria-pressed', 'true')
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan account login claude')).toBeVisible())
    await waitFor(() => expect(dialog.getByText(/your own terminal on another computer can’t use it, and needs its own sign-in there/)).toBeVisible())
    await userEvent.click(dialog.getByRole('button', { name: /^ChatGPT subscription/ }))
    await waitFor(() => expect(dialog.getByText('~/.legan/bin/legan account login codex')).toBeVisible())
    hold([CLAUDE])
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Claude is on the hub' })).toBeVisible())
    const asked = within(screen.getByRole('dialog', { name: 'Claude is on the hub' })).getByText(QUESTION)
    await waitFor(() => expect(asked).toHaveFocus())
  },
}

export const AddDialog: Story = {
  ...shows(),
  name: 'Add an AI account',
  play: async ({ canvasElement }) => {
    await expect(await (await add(canvasElement)).findByText('Waiting for Desktop, nothing to press here')).toBeVisible()
  },
}

export const AddDialogDark: Story = { ...AddDialog, name: 'Add an AI account, dark', globals: { theme: 'dark' } }

export const OneAccount: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE] }),
  name: 'One subscription, with what is left of it',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(claude.getByText('Max subscription')).toBeVisible()
    await expect(await claude.findByText('62% left')).toBeVisible()
    await expect(claude.getAllByText(/^Resets .* Reported /)).toHaveLength(2)
    await expect(claude.getByText(QUESTION)).toBeVisible()
  },
}

export const ThreeAccounts: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [{ ...CLAUDE, alsoOn: ['Laptop'] }, CHATGPT], hub: { accounts: [KEY] }, routes: { document: { agent: 'claude', source: 'claude/mark/one', model: null }, chat: { agent: 'codex', source: 'codex/mark/one', model: null } } }),
  name: 'Two subscriptions and an API key',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(await claude.findByText('Also signed in on')).toBeVisible()
    await expect(claude.getByText('It’s one account, and Legan can use it on each computer.')).toBeVisible()
    await expect(claude.getByRole('button', { name: 'Choose work for Claude' })).toBeVisible()
    const there = [...within(canvasElement).getByRole('list', { name: 'AI accounts on the hub' }).children].map(item => item.querySelector('b')!.firstChild!.textContent!.replace(/^Add$/, 'Add an AI account'))
    await expect(there).toEqual(['Claude', 'ChatGPT', 'Work key', 'Add an AI account'])
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open ChatGPT' }))
    const chatgpt = await pane(canvasElement, 'ChatGPT')
    await expect(chatgpt.getByText('Set to use this account on Desktop: Issues, chats and tools.')).toBeVisible()
    await expect(chatgpt.getByRole('button', { name: 'Choose work: ChatGPT Pro' })).toBeVisible()
    await userEvent.click(within(canvasElement).getByRole('button', { name: 'Open Desktop, the hub' }))
    await expect(await (await pane(canvasElement, 'Desktop')).findByText(/^3 accounts\./)).toBeVisible()
  },
}

export const SignInEnded: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [{ ...CLAUDE, state: 'ended' }] }),
  name: 'A sign-in that ended',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(await claude.findByText('Sign-in has ended')).toBeVisible()
    await expect(claude.queryByText(QUESTION)).toBeNull()
    await userEvent.click(claude.getByRole('button', { name: 'Sign in again: Claude Max' }))
    await waitFor(() => expect(screen.getByText('~/.legan/bin/legan account login claude')).toBeVisible())
  },
}

export const Paused: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [{ ...CLAUDE, state: 'paused' }], computers: [{ ...DESKTOP, pausedAt: from(-20) }, LAPTOP] }),
  name: 'A hub that is paused',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await expect(await claude.findByText('Paused')).toBeVisible()
    await expect(claude.getByText('Desktop is paused, so it starts no new work. Resume it in Router.')).toBeVisible()
    await expect(claude.queryByText(QUESTION)).toBeNull()
  },
}

export const DisconnectedInTheDialog: Story = {
  ...shows({ accounts: [{ ...CLAUDE, state: 'disconnected' }] }),
  name: 'An account that was removed is connected again in the dialog',
  play: async ({ canvasElement }) => {
    const dialog = await add(canvasElement)
    await expect(await dialog.findByText(/also after you sign in again\. Press Connect to use it\./)).toBeVisible()
    await expect(dialog.queryByText('Waiting for Desktop, nothing to press here')).toBeNull()
    const { machines } = api()
    const before = machines.connectAccount
    machines.connectAccount = async () => { hold([CLAUDE]); return signIn(CLAUDE) }
    try {
      await userEvent.click(dialog.getByRole('button', { name: 'Connect' }))
      await waitFor(() => expect(screen.getByRole('dialog', { name: 'Claude is on the hub' })).toBeVisible())
    } finally { machines.connectAccount = before }
  },
}

export const AlreadySignedIn: Story = {
  ...shows({ accounts: [CLAUDE] }),
  name: 'Adding a kind of account that is signed in already',
  play: async ({ canvasElement }) => {
    await add(canvasElement)
    await waitFor(() => expect(screen.getByText(/^Claude is already signed in there\./)).toBeVisible())
    await expect(screen.queryByText('Waiting for Desktop, nothing to press here')).toBeNull()
  },
}

let answers = false
export const ListFails: Story = {
  ...shows({ open: 'hub', accounts: [CLAUDE], calls: { accounts: async () => { if (!answers) throw new Error('down'); return structuredClone(held) } } }),
  name: 'The list of accounts could not be loaded',
  play: async ({ canvasElement }) => {
    answers = false
    update({ agentAccounts: [] })
    const hub = await pane(canvasElement, 'Desktop')
    await expect(await hub.findByRole('alert')).toHaveTextContent('Legan couldn’t load the accounts that are signed in on this computer. Try again.')
    await expect(within(canvasElement).queryByText(/No account/)).toBeNull()
    await expect(within(canvasElement).queryByRole('region', { name: 'Finish setting up' })).toBeNull()
    answers = true
    await userEvent.click(hub.getByRole('button', { name: 'Try again' }))
    await expect(await within(canvasElement).findByRole('button', { name: 'Open Claude' })).toBeVisible()
    await waitFor(() => expect(hub.queryByRole('alert')).toBeNull())
  },
}

const chooseAgain = async (canvasElement: HTMLElement) => {
  await userEvent.click(await (await pane(canvasElement, 'Claude')).findByRole('button', { name: 'Choose work: Claude Max' }))
  return within(await screen.findByRole('dialog', { name: /^Choose work for/ }))
}

const DOCUMENTS = { agent: 'claude', source: 'claude/mark/one', model: null, machine: 'desktop' } as const
const MAIL = { agent: 'claude', source: 'claude/mark/one', model: 'opus' } as const
const CHATS = { agent: 'codex', source: 'codex/mark/one', model: null } as const

export const ChooseWorkAgain: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE], routes: { document: DOCUMENTS, chat: CHATS } }),
  name: 'Choosing the work of an account again',
  play: async ({ canvasElement }) => {
    const dialog = await chooseAgain(canvasElement)
    await expect(dialog.getAllByRole('checkbox', { checked: true })).toHaveLength(1)
    await expect(dialog.getByRole('checkbox', { name: 'Documents and decks' })).toBeChecked()
    await expect(dialog.getByText('Work you untick goes back to your default.')).toBeVisible()
  },
}

export const TakeWorkAway: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE], routes: { document: DOCUMENTS, message: MAIL, chat: CHATS } }),
  name: 'Taking work away from the hub again',
  play: async ({ canvasElement }) => {
    const dialog = await chooseAgain(canvasElement)
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Documents and decks' }))
    await answering(async sent => {
      await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
      await waitFor(() => expect(getState().computer.routes).toEqual({ message: MAIL, chat: CHATS }))
      await expect(sent).toEqual([])
    })
  },
}

export const ChooseWorkAfterNo: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE] }),
  name: 'Choosing work after a no',
  play: async ({ canvasElement }) => {
    const claude = await pane(canvasElement, 'Claude')
    await userEvent.click(await claude.findByRole('button', { name: 'Not now: Claude' }))
    await waitFor(() => expect(claude.queryByText(QUESTION)).toBeNull())
    const dialog = await chooseAgain(canvasElement)
    await expect(dialog.queryAllByRole('checkbox', { checked: true })).toHaveLength(0)
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Documents and decks' }))
    await userEvent.click(dialog.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(getState().computer.routes).toEqual({ document: DOCUMENTS }))
  },
}

let opens = true
export const ListFailsInTheQuestion: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE], routes: { document: DOCUMENTS }, calls: { accounts: async () => { if (!opens) throw new Error('down'); return structuredClone(held) } } }),
  name: 'The list could not be loaded when choosing work',
  play: async ({ canvasElement }) => {
    opens = true
    const claude = await pane(canvasElement, 'Claude')
    const button = await claude.findByRole('button', { name: 'Choose work: Claude Max' })
    opens = false
    await userEvent.click(button)
    const dialog = within(await screen.findByRole('dialog', { name: 'Choose work for this account' }))
    await expect(await dialog.findByRole('alert')).toHaveTextContent('Legan couldn’t load the accounts that are signed in on this computer. Try again.')
    opens = true
    await userEvent.click(dialog.getByRole('button', { name: 'Try again' }))
    await waitFor(() => expect(screen.getByRole('dialog', { name: 'Choose work for Claude' })).toBeVisible())
    await expect(screen.getByRole('checkbox', { name: 'Documents and decks' })).toBeVisible()
  },
}

export const ProgramMissing: Story = {
  ...shows({ accounts: [], computers: [{ ...DESKTOP, agents: [] }, LAPTOP] }),
  name: 'A program that is missing on the hub',
  play: async ({ canvasElement }) => {
    await add(canvasElement)
    await waitFor(() => expect(screen.getByText('First, install Claude Code on Desktop')).toBeVisible())
    await expect(screen.getByText('npm install -g @anthropic-ai/claude-code')).toBeVisible()
    await expect(screen.getByText('Then sign in there')).toBeVisible()
    update({ computers: [DESKTOP, LAPTOP] })
    await waitFor(() => expect(screen.queryByText('First, install Claude Code on Desktop')).toBeNull())
  },
}

const ask = async (canvasElement: HTMLElement) => {
  await userEvent.click(await (await pane(canvasElement, 'Claude')).findByRole('button', { name: 'Choose work for Claude' }))
  return within(await screen.findByRole('dialog', { name: 'Claude is on the hub' }))
}

export const TheQuestion: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE], computers: [{ ...DESKTOP, repos: [repo('app')] }, { ...LAPTOP, repos: [repo('site')] }] }),
  name: 'The one question, with builds that need another choice',
  play: async ({ canvasElement }) => {
    const dialog = await ask(canvasElement)
    await expect(dialog.getByRole('checkbox', { name: 'Documents and decks' })).toBeChecked()
    await expect(dialog.getByRole('button', { name: 'Use Claude' })).toBeEnabled()
    await expect(dialog.getByText('To change this later, choose Claude on this hub’s page, then Choose work.')).toBeVisible()
  },
}

export const SayYes: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE] }),
  name: 'A yes sends the chosen work to the hub',
  play: async ({ canvasElement }) => {
    const dialog = await ask(canvasElement)
    await userEvent.click(dialog.getByRole('checkbox', { name: 'Mail and Telegram' }))
    await answering(async sent => {
      await userEvent.click(dialog.getByRole('button', { name: 'Use Claude' }))
      await waitFor(() => expect(getState().computer.routes?.document).toEqual({ agent: 'claude', source: 'claude/mark/one', model: null, machine: 'desktop' }))
      await expect(getState().computer.routes?.message).toBeUndefined()
      await expect(getState().computer.machine).toBe('laptop')
      await expect(sent).toEqual([4])
    })
    await waitFor(async () => expect((await pane(canvasElement, 'Claude')).queryByText(QUESTION)).toBeNull())
  },
}

export const SayNo: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE] }),
  name: 'A no changes nothing and is not asked again',
  play: async ({ canvasElement }) => {
    const dialog = await ask(canvasElement)
    await answering(async sent => {
      await userEvent.click(dialog.getByRole('button', { name: 'Not now' }))
      await waitFor(async () => expect((await pane(canvasElement, 'Claude')).queryByText(QUESTION)).toBeNull())
      await expect([sent, getState().computer.routes, getState().computer.machine]).toEqual([[], {}, 'laptop'])
    })
  },
}

export const Remove: Story = {
  ...shows({ open: ON_CLAUDE, accounts: [CLAUDE] }),
  name: 'Removing a subscription says that the sign-in stays there',
  play: async ({ canvasElement }) => {
    await userEvent.click(await (await pane(canvasElement, 'Claude')).findByRole('button', { name: 'Remove from the hub: Claude Max' }))
    await waitFor(() => expect(screen.getByText(/Claude Code stays signed in on Desktop until you sign out there\./)).toBeVisible())
  },
}

const phone = (story: string, title: string, ready: RegExp): Story => ({
  ...inFrame(`pages-router-hub-accounts--${story}`, 320, title),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, `pages-router-hub-accounts--${story}`, found => ready.test(found.body.textContent))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(320)
  },
})

export const AddDialogOnAPhone: Story = phone('add-dialog', 'Add an AI account on a phone', /nothing to press here/)
export const TheQuestionOnAPhone: Story = phone('the-question', 'The one question on a phone', /Jobs at once on Desktop/)
export const ChooseWorkAgainOnAPhone: Story = phone('choose-work-again', 'Choosing the work of an account again on a phone', /Work you untick goes back to your default/)
export const ThreeAccountsOnAPhone: Story = phone('three-accounts', 'Two subscriptions and an API key on a phone', /What goes through this computer/)

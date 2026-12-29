import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentId, AgentSession, Computer, Need } from '../../../../../shared/index.ts'
import { getState, update } from '../../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../../StoryPage.tsx'
import { standIn } from './useNeeds.ts'

const meta = {
  title: 'Pages/Home default agent',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const AT = '2027-01-15T09:00:00.000Z'
const LONG = 'Front desk workstation for the client services team'
const PROGRAMS = { codex: { id: 'codex', name: 'Codex', version: '0.177.3', model: null }, grok: { id: 'grok', name: 'Grok Build', version: '1.0.121', model: null } }
const METHODS = { codex: 'chatgpt', grok: 'grok.com' }
const computer = (agent: 'codex' | 'grok', name: string): Computer => ({ id: 'mach_desk', name, os: 'Ubuntu 24.04', status: 'online', lastSeenAt: AT, pausedAt: null, agents: [PROGRAMS[agent]], runnerVersion: '0.3.0', updateAvailable: false })
const signIn = (agent: 'codex' | 'grok'): AgentAccount => ({ id: 'acct_desk', machine: 'mach_desk', agent, method: METHODS[agent], plan: null, label: 'mira@example.com', state: 'ready', connectedAt: AT, checkedAt: AT, expiresAt: null })
const CHAT: AgentSession = { id: 'first', issue: null, document: null, project: null, title: 'Summarize the supplier contract', agent: 'claude', createdAt: AT, activities: [], runs: [], plan: null, sessionId: null }
const waits = (): Need => ({ id: 'waiting:first', since: new Date(Date.now() - 1_800_000).toISOString(), reason: 'waiting', product: 'office', title: CHAT.title, key: null, project: null, path: '/workbench/first', step: 'Get the agent ready on a computer', count: 1, issue: null, session: 'first', run: null })

const home = ({ agent = 'codex', name = 'Desk', work = false }: { agent?: 'codex' | 'grok'; name?: string; work?: boolean } = {}) => page('/workspace', {
  fresh: true,
  setup: () => update(s => ({ computer: { ...s.computer, agent: 'claude', machine: 'mach_desk' }, computers: [computer(agent, name)], agentAccounts: [signIn(agent)], agentRuns: [], runs: [], agentSessions: work ? [CHAT] : [] })),
  beforeEach: () => {
    const { read } = standIn
    standIn.read = async () => (work ? [waits()] : [])
    return () => { standIn.read = read }
  },
})

const ready = (label: string, name = 'Desk') => `${label} is ready on “${name}”`
const WAITS = 'Your default agent is Claude Code, which isn’t ready. Some new work waits for it. Work from email still needs Claude Code.'
const GROK_WAITS = 'Claude Code, your default agent, isn’t ready. Grok Build works on documents and chats. Work from email still needs Claude Code.'
const stored = (): AgentId => getState().computer.agent

export const HomeOfferInStart: Story = {
  ...home(), name: 'Home, get started offers the agent that is ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const start = within(await c.findByRole('region', { name: 'Get started' }))
    await expect(await start.findByText(ready('Codex'))).toBeVisible()
    await expect(start.getByText(WAITS)).toBeVisible()
    await expect(c.getAllByText(WAITS)).toHaveLength(1)
    const [offer, work] = [start.getByText(WAITS), start.getByRole('heading', { name: 'Put Legan to work' })]
    await expect(offer.compareDocumentPosition(work) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(start.getByRole('button', { name: 'Use Codex by default' }))
    await waitFor(() => expect(c.queryByText(WAITS)).toBeNull())
    await expect(stored()).toBe('codex')
    await waitFor(() => expect(screen.getByText('Legan uses Codex')).toBeVisible())
    await expect(start.getByRole('button', { name: 'Get started' })).toHaveFocus()
  },
}

export const HomeOfferWithWork: Story = {
  ...home({ work: true }), name: 'Home, the agent that is ready is offered while work waits',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const today = within(await c.findByRole('region', { name: 'Today' }))
    await expect(await today.findByText(CHAT.title)).toBeVisible()
    await expect(c.queryByRole('region', { name: 'Get started' })).toBeNull()
    await expect(await c.findByText(ready('Codex'))).toBeVisible()
    await expect(c.getAllByText(WAITS)).toHaveLength(1)
    const [offer, pins] = [c.getByText(WAITS), c.getByRole('heading', { name: 'Pinned documents' })]
    await expect(offer.compareDocumentPosition(pins) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy()
    await userEvent.click(c.getByRole('button', { name: 'Use Codex by default' }))
    await waitFor(() => expect(c.queryByText(WAITS)).toBeNull())
    await expect(stored()).toBe('codex')
    await expect(today.getByRole('button', { name: 'Today' })).toHaveFocus()
  },
}

export const HomeOfferStartHidden: Story = {
  ...home(), name: 'Home, the offer stays when get started is hidden, and shows once',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const start = within(await c.findByRole('region', { name: 'Get started' }))
    await start.findByText(WAITS)
    await userEvent.click(start.getByRole('button', { name: 'Open menu' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Hide section' }))
    await waitFor(() => expect(c.queryByRole('region', { name: 'Get started' })).toBeNull())
    await expect(await c.findByText(ready('Codex'))).toBeVisible()
    await expect(c.getAllByText(WAITS)).toHaveLength(1)
  },
}

export const HomeOfferLeaves: Story = {
  ...home({ work: true }), name: 'Home, the offer goes once Claude Code is ready',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await expect(await c.findByText(WAITS)).toBeVisible()
    update(s => ({
      computers: s.computers!.map(one => ({ ...one, agents: [...one.agents, { id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'sonnet' }] })),
      agentAccounts: [...s.agentAccounts!, { ...signIn('codex'), id: 'acct_claude', agent: 'claude', method: 'claude.ai' }],
    }))
    await waitFor(() => expect(c.queryByText(WAITS)).toBeNull())
    await expect(stored()).toBe('claude')
  },
}

export const HomeOfferAsksFirst: Story = {
  ...home({ agent: 'grok', work: true }), name: 'Home, an agent that only a person chooses asks first, and a no changes nothing',
  globals: { theme: 'dark' },
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const press = async (answer: string) => {
      await userEvent.click(await c.findByRole('button', { name: 'Use Grok Build by default' }))
      const question = await screen.findByRole('dialog', { name: 'Use Grok Build?' })
      await userEvent.click(within(question).getByRole('button', { name: answer }))
      await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Use Grok Build?' })).toBeNull())
    }
    await press('Cancel')
    await expect(stored()).toBe('claude')
    await expect(c.getByText(ready('Grok Build'))).toBeVisible()
    await press('Use Grok Build')
    await waitFor(() => expect(c.queryByText(GROK_WAITS)).toBeNull())
    await expect(stored()).toBe('grok')
    await waitFor(() => expect(c.getByRole('button', { name: 'Today' })).toHaveFocus())
  },
}

const shows = (title: string, text = WAITS): Story['play'] => async ({ canvasElement }) => {
  const c = within(canvasElement)
  await expect(await c.findByText(title)).toBeVisible()
  await expect(c.getByText(text)).toBeVisible()
}

export const HomeOfferLongName: Story = { ...home({ name: LONG }), name: 'Home, get started offers an agent on a computer with a long name', play: shows(ready('Codex', LONG)) }
export const HomeOfferLongNameDark: Story = { ...HomeOfferLongName, name: 'Home, get started offers an agent on a computer with a long name, dark', globals: { theme: 'dark' } }
export const HomeOfferWorkLongName: Story = { ...home({ name: LONG, work: true }), name: 'Home, an agent on a computer with a long name is offered while work waits', play: shows(ready('Codex', LONG)) }
export const HomeOfferWorkLongNameDark: Story = { ...HomeOfferWorkLongName, name: 'Home, an agent on a computer with a long name is offered while work waits, dark', globals: { theme: 'dark' } }
export const HomeOfferGrokBuild: Story = { ...home({ agent: 'grok', name: LONG, work: true }), name: 'Home, Grok Build is offered while work waits, dark', globals: { theme: 'dark' }, play: shows(ready('Grok Build', LONG), GROK_WAITS) }

const narrow = (id: string, width: number, title: string, press: string): Story => ({
  ...inFrame(id, width, title), name: title,
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, id, found => found.querySelector('.default-offer'))
    const root = doc.documentElement
    await expect(root.scrollWidth).toBeLessThanOrEqual(root.clientWidth)
    const card = doc.querySelector('.default-offer')!.getBoundingClientRect()
    for (const line of within(doc.querySelector<HTMLElement>('.default-offer')!).getAllByText(/ready/)) await expect(line.scrollWidth).toBeLessThanOrEqual(line.clientWidth)
    const button = within(doc.body).getByRole('button', { name: press }).getBoundingClientRect()
    await expect(button.right).toBeLessThanOrEqual(card.right)
    const text = within(doc.body).getByText(/^(Your default agent|Claude Code, your default agent)/).getBoundingClientRect()
    await expect(button.top).toBeGreaterThanOrEqual(text.bottom)
  },
})

export const HomeOfferLongNameAt360: Story = narrow('pages--home-offer-long-name', 360, 'Home, the offer in get started at 360px', 'Use Codex by default')
export const HomeOfferWorkLongNameAt360: Story = narrow('pages--home-offer-work-long-name', 360, 'Home, the offer while work waits at 360px', 'Use Codex by default')
export const HomeOfferGrokBuildAt390: Story = narrow('pages--home-offer-grok-build', 390, 'Home, the offer of Grok Build at 390px', 'Use Grok Build by default')

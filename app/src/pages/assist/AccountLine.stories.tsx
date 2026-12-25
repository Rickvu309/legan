import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, Computer, SourceAnswer } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { getState, update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { addCongVan } from '../workspace/documents/storySetups.ts'
import { scriptWillRun, type Resolve } from './workTarget.ts'

export default {
  title: 'Pages/Account before sending',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

const SEEN = '2026-12-18T09:00:00.000Z'
const STUDIO = { id: 'mach_studio', name: 'Studio Mac', os: 'macOS 16.2', status: 'online', lastSeenAt: SEEN, runnerVersion: '0.2.42', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: 'opus' }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }] } as Computer
const account = (id: string, label: string) => ({ id, machine: STUDIO.id, agent: 'claude', method: 'claude.ai', plan: null, label, source: `claude/mark/${id}`, state: 'ready', connectedAt: SEEN, checkedAt: SEEN, expiresAt: null }) as AgentAccount
const OWN = account('one', 'm…v@kestrel.example')
const TEAM = account('two', 'o…e@kestrel.example')

const goesTo = ({ id, agent, label, source }: AgentAccount): SourceAnswer => ({
  chosen: { agent, source: source ?? null, label, model: null, machine: STUDIO.id, account: id, reason: 'your_setting', because: 'your_default' }, waiting: null, refused: null,
})

const setup = (accounts: AgentAccount[], more: Partial<AppState> = {}) => update(s => ({ computers: [STUDIO], agentAccounts: accounts, computer: { ...s.computer, agent: 'claude', machine: STUDIO.id }, ...more }))

function Ruled({ Story, resolve }: { Story: ComponentType; resolve: Resolve }) {
  const [ready] = useState(() => { scriptWillRun(resolve); return true })
  useEffect(() => () => scriptWillRun(null), [])
  return ready && <Story />
}

const ruled = (resolve: Resolve) => (Story: ComponentType) => <Ruled Story={Story} resolve={resolve} />

const code = async (canvasElement: HTMLElement) => {
  const c = within(canvasElement)
  await userEvent.click(await c.findByRole('radio', { name: 'Code' }))
  return c
}

export const AccountUnderTheBox: Story = {
  ...page('/workbench', { setup: () => setup([OWN, TEAM]) }),
  decorators: ruled(async () => goesTo(TEAM)),
  name: 'Account before sending, with two accounts it stands under the box and in the menu',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await waitFor(() => expect(c.getByText('Uses o…e@kestrel.example')).toBeVisible())
    await userEvent.click(c.getByRole('button', { name: /^Model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Uses o…e@kestrel.example')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Model' })).toBeNull())
  },
}

export const AccountOnlyInTheMenu: Story = {
  ...page('/workbench', { setup: () => setup([OWN]) }),
  decorators: ruled(async () => goesTo(OWN)),
  name: 'Account before sending, with one account it stands only in the menu',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /^Model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Uses m…v@kestrel.example')).toBeVisible())
    await expect(c.queryByText(/^Uses /)).toBeNull()
  },
}

export const AccountUnknown: Story = {
  ...page('/workbench', { setup: () => setup([OWN, TEAM]) }),
  decorators: ruled(async () => { throw new Error('offline') }),
  name: 'Account before sending, without an answer no account is named',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await userEvent.click(c.getByRole('button', { name: /^Model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Claude Code')).toBeVisible())
    await expect(menu.queryByText(/^Uses /)).toBeNull()
    await expect(c.queryByText(/^Uses /)).toBeNull()
  },
}

export const AddressNamesItsModel: Story = {
  ...page('/workbench', { setup: () => setup([OWN], { workView: { ...getState().workView, runWith: { agent: 'claude', model: 'opus' } } }) }),
  decorators: ruled(async () => ({ chosen: { agent: 'claude', source: 'asrc_gateway/1', label: 'Team gateway', model: 'big-model', machine: STUDIO.id, account: 'asrc_gateway', reason: 'picked', because: 'your_default' }, waiting: null, refused: null })),
  name: 'Account before sending, an address shows its own model and offers no other',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await userEvent.click(await c.findByRole('button', { name: 'Model: big-model' }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Uses Team gateway')).toBeVisible())
    await expect(menu.getByRole('menuitemradio', { name: 'big-model' })).toHaveAttribute('aria-checked', 'true')
    await expect(menu.queryByText(/^Claude (Opus|Sonnet|Haiku)$/)).toBeNull()
    await userEvent.keyboard('{Escape}')
  },
}

const DOCUMENT = 'cong-van-gia-han'
const asks: Parameters<Resolve>[0][] = []

export const AccountForADocument: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    asks.length = 0
    setup([OWN, TEAM])
    addCongVan()
    update({ agentPanel: { key: 'panel-account', path: '/issue/ADV-1', document: DOCUMENT } as NonNullable<AppState['agentPanel']> })
  } }),
  decorators: ruled(async ask => { asks.push(ask); return goesTo(ask.documentId ? TEAM : OWN) }),
  name: 'Account before sending, the panel asks about the open document, and typing doesn’t ask again',
  play: async () => {
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    await waitFor(() => expect(asks.some(ask => ask.kind === 'document' && ask.documentId === DOCUMENT)).toBe(true))
    const before = asks.length
    await userEvent.type(panel.getByRole('textbox'), 'Shorten the first part')
    await expect(asks).toHaveLength(before)
  },
}

const withChat = (more: Partial<AppState> = {}) => {
  setup([OWN, TEAM])
  update(s => ({
    agentSessions: [{
      id: 'ses-account', issue: 'ADV-1', document: null, documents: [], project: null, title: 'Count the cups', creator: s.session.me, createdAt: SEEN, seenAt: SEEN, agent: 'claude', sessionId: 'ses-account', plan: null, folder: 'work-account',
      runs: [{ id: 'run-account', state: 'done', startedAt: SEEN, endedAt: SEEN, agent: 'claude', model: 'sonnet' }],
      activities: [{ id: 'ask', runId: 'run-account', at: SEEN, type: 'prompt', body: 'Count the cups sold last week.' }, { id: 'end', runId: 'run-account', at: SEEN, type: 'response', body: 'The kiosk sold 1,284 cups.' }],
    } satisfies AppState['agentSessions'][number]],
    ...more,
  }))
}
const keepsTeam = ruled(async ask => goesTo(ask.sessionId === 'ses-account' ? TEAM : OWN))

export const AccountForAReply: Story = {
  ...page('/issue/ADV-1', { setup: () => withChat({ agentPanel: { key: 'panel-reply', path: '/issue/ADV-1', issue: 'ADV-1', session: 'ses-account' } as NonNullable<AppState['agentPanel']> }) }),
  decorators: keepsTeam,
  name: 'Account before sending, a reply names the account its conversation keeps',
  play: async () => {
    const panel = within(await screen.findByRole('complementary', { name: 'Agent' }))
    await waitFor(() => expect(panel.getByText('Uses o…e@kestrel.example')).toBeVisible())
  },
}

export const AccountOnAnIssueReply: Story = {
  ...page('/issue/ADV-1', { setup: () => withChat() }),
  decorators: keepsTeam,
  name: 'Account before sending, under the reply on an issue',
  play: async ({ canvasElement }) => {
    const reply = await within(canvasElement).findByRole('textbox', { name: 'Reply to Legan…' })
    const card = reply.closest<HTMLElement>('.ses-card')!
    const line = await within(card).findByText('Uses o…e@kestrel.example')
    line.scrollIntoView({ block: 'center' })
    await expect(line).toBeVisible()
    const words = document.createRange()
    words.selectNodeContents(line)
    await expect(card.getBoundingClientRect().bottom - words.getBoundingClientRect().bottom).toBeGreaterThanOrEqual(8)
  },
}

export const AccountOnTheChatPage: Story = {
  ...page('/workbench/ses-account', { setup: () => withChat() }),
  decorators: keepsTeam,
  name: 'Account before sending, under the reply on the chat page',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Uses o…e@kestrel.example')).toBeVisible())
  },
}

export const AccountInANewIssue: Story = {
  ...page('/team/mkt/issues', { setup: () => { setup([OWN, TEAM]); setTimeout(() => actions.newIssue!({ team: 'mkt', mode: 'action' }), 0) } }),
  decorators: ruled(async () => goesTo(TEAM)),
  name: 'Account before sending, in a new issue that Legan starts on',
  play: async () => {
    const dialog = within(await screen.findByRole('dialog', { name: 'New issue' }))
    await waitFor(() => expect(dialog.getByText('Uses o…e@kestrel.example')).toBeVisible())
  },
}

export const AccountOnTheFactoryHome: Story = {
  ...page('/factory/invoices', { setup: () => setup([OWN, TEAM]) }),
  decorators: ruled(async ask => goesTo(ask.projectId === 'invoices' ? TEAM : OWN)),
  name: 'Account before sending, under the box on the Factory home',
  play: async ({ canvasElement }) => {
    await waitFor(() => expect(within(canvasElement).getByText('Uses o…e@kestrel.example')).toBeVisible())
  },
}

export const AccountForAnIssue: Story = {
  ...page('/issue/ADV-1', { setup: () => { asks.length = 0; setup([OWN, TEAM], { agentSessions: [] }) } }),
  decorators: ruled(async ask => { asks.push(ask); return goesTo(TEAM) }),
  name: 'Account before sending, an issue names it under Build',
  play: async () => {
    await waitFor(() => expect(screen.getAllByText('Uses o…e@kestrel.example')[0]).toBeVisible())
    await expect(asks.some(ask => ask.issueId === 'ADV-1')).toBe(true)
  },
}

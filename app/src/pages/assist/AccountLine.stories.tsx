import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentId, AgentRun, AgentSession, Computer, Hub, SourceAnswer } from '../../../../shared/index.ts'
import type { AppState } from '../../lib/store.ts'
import { getState, update } from '../../lib/store.ts'
import { actions } from '../../shell/actions.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { scriptRuns } from './replies.ts'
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
  ...page('/work', { setup: () => setup([OWN, TEAM]) }),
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
  ...page('/work', { setup: () => setup([OWN]) }),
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

const HUB: Hub = { id: 'mach_desk', machine: 'mach_desk', on: true, address: '100.64.0.9:47820', version: null, accounts: [], callers: [{ join: 'join-studio', machine: STUDIO.id, name: STUDIO.name, state: 'joined', refusal: null, lastUsedAt: null }] }

export const AccountOnAHub: Story = {
  ...page('/work', { setup: () => setup([OWN], { hubs: [{ ...HUB, accounts: [{ id: 'local', label: 'Qwen 3', kind: 'local', form: 'anthropic', on: true }] }] }) }),
  decorators: ruled(async () => ({ chosen: { ...goesTo(OWN).chosen!, source: 'claude/hub/mach_desk', label: 'the hub on Desktop', account: null }, waiting: null, refused: null })),
  name: 'Account before sending, with one account and one hub it stands under the box',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await waitFor(() => expect(c.getByText('Uses the hub on Desktop')).toBeVisible())
  },
}

export const AccountHubPicksModel: Story = {
  ...page('/work', { setup: () => setup([], { computers: [{ ...STUDIO, agents: [{ ...STUDIO.agents[0]!, model: 'sonnet', problem: 'signed_out' }] }], hubs: [HUB] }) }),
  decorators: ruled(async () => ({ chosen: { ...goesTo(OWN).chosen!, source: 'claude/hub/mach_desk', label: 'the hub on Desktop', account: null }, waiting: null, refused: null })),
  name: 'Model before sending, a hub picks it, so the box names the program and no model',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await waitFor(() => expect(c.getByRole('button', { name: 'Model: Claude Code' })).toBeVisible())
    await expect(c.queryByRole('button', { name: /Sonnet/ })).toBeNull()
  },
}

const LAPTOP = { ...STUDIO, id: 'mach_laptop', name: 'Laptop', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null, problem: 'signed_out' }] } as Computer
const PAID: Hub = { ...HUB, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ ...HUB.callers[0]!, join: 'join-laptop', machine: LAPTOP.id, name: LAPTOP.name }] }
const stoodIn: Resolve = async ({ pick }) => pick?.machine !== LAPTOP.id ? goesTo(OWN)
  : { chosen: { agent: 'claude', source: 'claude/hub/mach_desk', label: 'the hub on Desktop', model: null, machine: LAPTOP.id, account: null, reason: 'picked', because: 'picked', hubBecause: 'no_sign_in_there' }, waiting: null, refused: null }
const WHY_HUB = 'Laptop has no connected Claude Code account, so this runs through the hub on Desktop. It uses an API key, so your provider charges per use.'

export const AccountHubStandsIn: Story = {
  ...page('/work', { setup: () => setup([OWN], { computers: [STUDIO, LAPTOP], hubs: [PAID] }) }),
  decorators: ruled(stoodIn),
  name: 'Account before sending, a chosen computer that is signed out says why its hub is used and what it costs',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await expect(c.queryByText(WHY_HUB)).toBeNull()
    await userEvent.click(await c.findByRole('button', { name: 'Computer: Studio Mac' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Laptop/ }))
    await waitFor(() => expect(c.getByText(WHY_HUB)).toBeVisible())
    await expect(c.getByRole('button', { name: 'Computer: Laptop' })).toBeVisible()
    await userEvent.click(c.getByRole('button', { name: /^Model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Model' }))
    await waitFor(() => expect(menu.getByText('Uses the hub on Desktop')).toBeVisible())
    await waitFor(() => expect(menu.getByText('Claude Code')).toBeVisible())
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Model' })).toBeNull())
  },
}

export const WelcomeAccountCosts: Story = {
  ...page('/work?home=office', {
    setup: () => setup([OWN], { computers: [STUDIO, LAPTOP], hubs: [PAID], computer: { ...getState().computer!, agent: 'claude', machine: LAPTOP.id }, workDraft: { project: 'q1-launch' } }),
    beforeEach: () => {
      const never = () => new Promise<never>(() => {})
      scriptRuns({ start: never, stop: never, answer: never, rerun: never })
      return () => scriptRuns(null)
    },
  }),
  decorators: ruled(() => stoodIn({ kind: 'chat', pick: { agent: 'claude', machine: LAPTOP.id } })),
  name: 'Account before sending, the welcome screen says which computer, project and account new work uses, and what it costs',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText(WHY_HUB)).toBeVisible())
    await expect(c.getByRole('button', { name: 'Computer: Laptop' })).toBeVisible()
    await expect(c.getByRole('button', { name: /^Project: (?!none)/ })).toBeVisible()
    await expect(c.queryByRole('button', { name: 'Set up a computer' })).toBeNull()
  },
}

const OF_MIRA: Resolve = async () => ({ chosen: { agent: 'claude', source: 'claude/hub/guest_1', label: 'Mira’s hub', model: null, machine: LAPTOP.id, account: null, reason: 'your_setting', because: 'same_source' }, waiting: null, refused: null })

export const AccountSharedHub: Story = {
  ...page('/work', { setup: () => setup([OWN], { computers: [STUDIO, LAPTOP], hubUses: [{ id: LAPTOP.id, machine: LAPTOP.id, mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }] }) }),
  decorators: ruled(OF_MIRA),
  name: 'Account before sending, the hub of another person that was chosen for this work',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await waitFor(() => expect(c.getByText('Uses Mira’s hub')).toBeVisible())
  },
}

export const AccountHubStandsInOnAPhone: Story = {
  ...inFrame('pages--account-hub-stands-in', 320, 'Account before sending on a phone'),
  name: 'Account before sending on a phone, why a hub is used wraps under the box',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--account-hub-stands-in', (found: Document) => found.body.textContent!.includes(WHY_HUB))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

const CHAT = 'ses-through-hub'
const GOES_ON: Resolve = async () => ({ chosen: { agent: 'claude', source: 'claude/hub/mach_desk', label: 'the hub on Desktop', model: null, machine: LAPTOP.id, account: null, reason: 'continues', because: 'holds_conversation' }, waiting: null, refused: null })

function chatThroughHub() {
  setup([], { computers: [LAPTOP], hubs: [PAID] })
  const choice: AgentRun['choice'] = { kind: 'chat', source: 'claude/hub/mach_desk', label: 'the hub on Desktop', reason: 'default_agent', computer: 'same_source', hubBecause: 'no_sign_in' }
  const run = { id: 'run-through-hub', state: 'done', agent: 'claude', model: 'sonnet', startedAt: SEEN, claimedAt: SEEN, endedAt: SEEN }
  update(s => ({
    agentRuns: [{ id: run.id, session: CHAT, state: 'done', agent: 'claude', machine: LAPTOP.id, choice } as unknown as AgentRun],
    agentSessions: [{
      id: CHAT, issue: null, document: null, project: null, title: 'Compare the two lease drafts', creator: s.session.me, createdAt: SEEN, seenAt: SEEN, agent: 'claude', sessionId: CHAT, plan: null, folder: 'work-hub', runs: [run],
      activities: [
        { id: `${run.id}-ask`, runId: run.id, at: SEEN, type: 'prompt', body: 'Compare the two lease drafts and list every clause that changed.' },
        { id: `${run.id}-end`, runId: run.id, at: SEEN, type: 'response', body: 'Two clauses changed: the notice period and the deposit.' },
      ],
    } as unknown as AgentSession, ...s.agentSessions],
  }))
  return `/work/${CHAT}`
}

export const AccountGoesOnThroughHub: Story = {
  ...page('/work', { setup: chatThroughHub }),
  decorators: ruled(GOES_ON),
  name: 'Account before sending, a chat that goes on through the only hub says so under the reply box',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    const opened = () => canvasElement.querySelector<HTMLElement>('.as-sess-scroll')
    await waitFor(() => expect(opened()).not.toBeNull())
    const chat = within(opened()!)
    await expect(await chat.findByText('Two clauses changed: the notice period and the deposit.')).toBeVisible()
    await waitFor(() => expect(c.getByText('Uses the hub on Desktop')).toBeVisible())
    await expect(c.queryByText(/so this runs through/)).toBeNull()
  },
}

export const AccountGoesOnNamesNoModel: Story = {
  ...page('/work', { setup: chatThroughHub }),
  decorators: ruled(GOES_ON),
  name: 'Model before sending, a chat that goes on through a hub names none, because the hub picks it',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Uses the hub on Desktop')).toBeVisible())
    await expect(c.getByRole('button', { name: 'Model: Default' })).toBeVisible()
  },
}

export const AccountGoesOnThroughHubOnAPhone: Story = {
  ...inFrame('pages--account-goes-on-through-hub', 320, 'A chat that goes on through a hub, on a phone'),
  name: 'Account before sending on a phone, a chat that goes on through the only hub',
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--account-goes-on-through-hub', (found: Document) => found.body.textContent!.includes('Uses the hub on Desktop'))
    await expect(doc.documentElement.scrollWidth).toBeLessThanOrEqual(doc.documentElement.clientWidth)
  },
}

export const AccountUnknown: Story = {
  ...page('/work', { setup: () => setup([OWN, TEAM]) }),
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
  ...page('/work', { setup: () => setup([OWN], { workView: { ...getState().workView, runWith: { agent: 'claude', model: 'opus' } } }) }),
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

const PLAIN_CHAT: AgentSession = {
  id: 'ses-address', issue: null, document: null, project: null, title: 'Count the cups', createdAt: SEEN, seenAt: SEEN, agent: 'claude', model: 'default', sessionId: null, plan: null,
  runs: [{ id: 'run-address', state: 'running', startedAt: SEEN, agent: 'claude' }],
  activities: [{ id: 'ask', runId: 'run-address', at: SEEN, type: 'prompt', body: 'Count the cups sold last week.' }],
}
const withoutModel = (path: string) => ({
  ...page(path, { setup: () => setup([], { agentSessions: [PLAIN_CHAT] }) }),
  decorators: ruled(async () => ({ chosen: { agent: 'claude', source: 'asrc_gateway/1', label: 'Team gateway', model: null, machine: STUDIO.id, account: 'asrc_gateway', reason: 'your_setting', because: 'your_default' }, waiting: null, refused: null })),
})

export const AddressBuildButton: Story = {
  ...withoutModel('/issue/ADV-1'),
  name: 'An address without a model, the build button names the default of Claude Code after it is picked',
  play: async () => {
    await userEvent.click(await screen.findByRole('button', { name: /^Build model: / }))
    const menu = within(await screen.findByRole('menu', { name: 'Build model' }))
    await userEvent.click(await menu.findByRole('menuitemradio', { name: 'Claude Code default' }))
    await expect(await screen.findByRole('button', { name: 'Build model: Claude Code default' })).toHaveTextContent('Claude Code default')
  },
}

export const AddressChatDetails: Story = {
  ...withoutModel('/work/ses-address'),
  name: 'An address without a model, the chat details name the default of Claude Code',
  play: async ({ canvasElement }) => {
    const canvas = within(canvasElement)
    await userEvent.click(await canvas.findByRole('button', { name: 'Chat details' }))
    const row = (await canvas.findByText('Model:', { selector: '.proplist-sr' })).closest<HTMLElement>('.proplist-row')!
    await waitFor(() => expect(within(row).getByText('Claude Code default')).toBeVisible())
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
  ...page('/work/ses-account', { setup: () => withChat() }),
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

const QUILL = 'quill' as AgentId
const WITH_QUILL: Computer = { ...STUDIO, agents: [...STUDIO.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const OFFICE: Computer = { ...WITH_QUILL, id: 'mach_office', name: 'Office desktop' }
const ofQuill = (id: string, label: string): AgentAccount => ({ ...account(id, label), agent: QUILL, method: 'quill_sign_in', source: `quill/mark/${id}` })
const QUILLS = [ofQuill('three', 'q…l@kestrel.example'), ofQuill('four', 'r…n@kestrel.example')]
const toQuill = ruled(async ({ pick }) => ({ chosen: { ...goesTo(QUILLS[0]!).chosen!, model: 'quill-large', machine: pick?.machine ?? STUDIO.id }, waiting: null, refused: null }))
const SAVED = { agent: QUILL, model: 'quill-large' }

export const UnknownAgentInANewChat: Story = {
  ...page('/work', { setup: () => setup([OWN, ...QUILLS], { computers: [WITH_QUILL, OFFICE], workView: { ...getState().workView, runWith: SAVED } }) }),
  decorators: toQuill,
  name: 'A new chat with an agent this page doesn’t know shows its saved model and keeps it on another computer',
  play: async ({ canvasElement }) => {
    const c = await code(canvasElement)
    await waitFor(() => expect(c.getByText('Uses q…l@kestrel.example')).toBeVisible())
    await userEvent.click(await c.findByRole('button', { name: 'Model: quill-large' }))
    const row = await screen.findByRole('menuitemradio', { name: 'quill-large' })
    await expect(row).toHaveAttribute('aria-disabled', 'true')
    await expect(row).toHaveAttribute('aria-checked', 'true')
    await userEvent.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('menu', { name: 'Model' })).toBeNull())
    await userEvent.click(c.getByRole('button', { name: 'Computer: Studio Mac' }))
    await userEvent.click(await screen.findByRole('menuitemradio', { name: /^Office desktop/ }))
    await waitFor(() => expect(getState().workView.runWith).toEqual({ ...SAVED, machine: OFFICE.id }))
    await expect(await c.findByRole('button', { name: 'Model: quill-large' })).toBeVisible()
  },
}

export const UnknownAgentInAChat: Story = {
  ...page('/work/ses-account', { setup: () => {
    withChat({ computers: [WITH_QUILL], agentAccounts: [OWN, ...QUILLS] })
    update(s => ({ agentSessions: s.agentSessions.map(one => ({ ...one, agent: QUILL, runs: one.runs.map(run => ({ ...run, agent: QUILL, model: 'quill-large' })) })) }))
  } }),
  decorators: toQuill,
  name: 'A chat that an agent this page doesn’t know ran opens, names its account and offers no choice of model',
  play: async ({ canvasElement }) => {
    const c = within(canvasElement)
    await waitFor(() => expect(c.getByText('Uses q…l@kestrel.example')).toBeVisible())
    await expect(within(canvasElement.querySelector<HTMLElement>('.as-sess-scroll')!).getByText('The kiosk sold 1,284 cups.')).toBeVisible()
    await expect(c.queryByRole('button', { name: /^Model: / })).toBeNull()
  },
}

export const UnknownAgentOnAnIssue: Story = {
  ...page('/issue/ADV-1', { setup: () => {
    setup([OWN, ...QUILLS], { computers: [WITH_QUILL], agentSessions: [] })
    update(s => ({ issues: s.issues.map(one => one.id === 'ADV-1' ? { ...one, build: { ...SAVED, at: SEEN } } : one) }))
  } }),
  decorators: toQuill,
  name: 'An issue with an agent this page doesn’t know shows its saved model under Build model',
  play: async () => {
    await waitFor(() => expect(screen.getAllByText('Uses q…l@kestrel.example')[0]).toBeVisible())
    await userEvent.click(await screen.findByRole('button', { name: 'Build model: quill-large' }))
    const menu = within(await screen.findByRole('menu', { name: 'Build model' }))
    const row = await menu.findByRole('menuitemradio', { name: 'quill-large' })
    await expect(row).toHaveAttribute('aria-disabled', 'true')
    await expect(row).toHaveAttribute('aria-checked', 'true')
    await expect(menu.getByRole('menuitemradio', { name: 'Claude Opus' })).not.toHaveAttribute('aria-disabled', 'true')
    await expect(menu.queryByRole('menuitem', { name: 'Set up a computer…' })).toBeNull()
  },
}

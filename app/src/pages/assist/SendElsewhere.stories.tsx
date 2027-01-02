import { anyAgent } from '../../lib/agent/computer.ts'
import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AgentSession, AiSource, Computer, Hub, SourceAnswer } from '../../../../shared/index.ts'
import { getState, reset, update } from '../../lib/store.ts'
import { frameReady, inFrame, page, pageParameters } from '../StoryPage.tsx'
import { startKey } from './pendingWork.ts'
import { scriptRuns } from './replies.ts'
import { retryStart } from './sessions.ts'
import { scriptWillRun } from './workTarget.ts'

export default {
  title: 'Pages/Send to another account',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type HostedRuns = NonNullable<Parameters<typeof scriptRuns>[0]>

type Sent = { id: string; pick: unknown; ifWaiting?: true }

const SEEN = '2026-12-18T09:00:00.000Z'
const ID = 'ses-send'
const RUN = 'run-send'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60000).toISOString()
const computer = (id: string, name: string, os: string, status: 'online' | 'offline') => ({ id, name, os, status, lastSeenAt: SEEN, runnerVersion: '0.2.42', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }, { id: 'codex', name: 'Codex', version: '0.177.3', model: null }] }) as unknown as Computer
const STUDIO = computer('mach_studio', 'Studio Mac', 'macOS 16.2', 'offline')
const OFFICE = computer('mach_office', 'Office desktop', 'Ubuntu 24.04', 'online')
const account = (id: string, machine: string, label: string, more: Partial<AgentAccount> = {}) => ({ id, machine, agent: 'claude', method: 'claude.ai', plan: null, label, source: `claude/mark/${id}`, state: 'ready', connectedAt: SEEN, checkedAt: SEEN, expiresAt: null, ...more }) as AgentAccount
const ACCOUNTS = [
  account('one', STUDIO.id, 'm…v@kestrel.example'),
  account('two', OFFICE.id, 'o…e@kestrel.example'),
  account('three', OFFICE.id, 'API key', { method: 'api_key' }),
  account('four', OFFICE.id, 'm…v@kestrel.example', { agent: 'codex', method: 'chatgpt', source: 'codex/mark/four' }),
  account('five', OFFICE.id, 'd…h@kestrel.example', { agent: 'codex', method: 'chatgpt', source: 'codex/mark/five', state: 'disconnected' }),
]
const GATEWAY: AiSource = { id: 'asrc_gateway', machine: OFFICE.id, agent: 'claude', name: 'My gateway', kind: 'key', host: 'ai.kestrel.example', model: 'claude-sonnet', source: 'asrc_gateway/1', state: 'ready' }
const RULED: SourceAnswer = { chosen: { agent: 'claude', source: 'claude/mark/one', label: 'm…v@kestrel.example', model: null, machine: STUDIO.id, account: 'one', reason: 'continues', because: 'holds_conversation' }, waiting: null, refused: null }
const UNRULED: SourceAnswer = { chosen: null, waiting: null, refused: null }

function session(state: 'queued' | 'failed') {
  const failed = state === 'failed'
  const limit = { window: 'five_hour', resetsAt: ago(-120) }
  const run = { id: RUN, state, startedAt: ago(9), agent: 'claude', model: 'sonnet', ...(failed && { claimedAt: ago(9), endedAt: ago(4), reason: 'plan_limit', limit }) }
  update(s => ({
    computers: [STUDIO, OFFICE], aiSources: [GATEWAY], agentAccounts: ACCOUNTS, computer: { ...s.computer, agent: 'claude', machine: STUDIO.id },
    agentRuns: [{ id: RUN, session: ID, state, agent: 'claude', machine: failed ? STUDIO.id : null, choice: { kind: 'chat', source: 'claude/mark/one', label: 'm…v@kestrel.example', reason: 'default_agent', computer: 'your_default' }, ...(!failed && { queuedCause: 'chosen_offline', queuedReason: '“Studio Mac” is offline. The work starts when it comes back.' }) } as unknown as AgentRun],
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title: 'Compare the two lease drafts', creator: s.session.me, createdAt: ago(9), seenAt: ago(1), agent: 'claude', sessionId: ID, plan: null, folder: 'work-send', runs: [run],
      activities: [
        { id: RUN + '-ask', runId: RUN, at: ago(9), type: 'prompt', body: 'Compare the two lease drafts and list every clause that changed.' },
        ...(failed ? [{ id: RUN + '-end', runId: RUN, at: ago(4), type: 'error', reason: 'plan_limit', body: 'Claude usage limit reached.' }] : []),
      ],
    } as unknown as AgentSession, ...s.agentSessions],
  }))
  return '/work/' + ID
}

function Ruled({ Story, answer }: { Story: ComponentType; answer: SourceAnswer }) {
  const [ready] = useState(() => { scriptWillRun(async () => answer); return true })
  useEffect(() => () => scriptWillRun(null), [])
  return ready && <Story />
}

const ruled = (answer = RULED) => (Story: ComponentType) => <Ruled Story={Story} answer={answer} />

let sent: Sent[] = []
const kept = (rerun: () => Promise<unknown>) => (id: string, { pick, ifWaiting }: { pick?: unknown; ifWaiting?: boolean }) => {
  sent.push({ id, pick, ...(ifWaiting && { ifWaiting }) })
  return rerun()
}
const taking = (rerun: () => Promise<unknown>) => () => {
  sent = []
  scriptRuns({ rerun: kept(rerun) } as unknown as HostedRuns)
  return () => scriptRuns(null)
}
const never = () => new Promise(() => {})

const ACTION = 'Send to another account'
const threadOf = async (canvasElement: HTMLElement) => within(await waitFor(() => { const el = canvasElement.querySelector<HTMLElement>('.ses-thread')!; expect(el).not.toBeNull(); return el }))
const rows = (menu: HTMLElement) => within(menu).getAllByRole('menuitem').map(row => [row.textContent, row.getAttribute('aria-disabled') === 'true'])
const OTHERS = [
  ['Claude Code, o…e@kestrel.example', false],
  ['Claude Code, API keyCharged per use', false],
  ['Codex, m…v@kestrel.example', false],
  ['Codex, d…h@kestrel.exampleDisconnected', true],
  ['Claude Code, My gatewayMay be charged per use', false],
]

async function open(canvasElement: HTMLElement) {
  const t = await threadOf(canvasElement)
  await userEvent.click(await t.findByRole('button', { name: ACTION }))
  const menu = await screen.findByRole('menu')
  await expect(rows(menu)).toEqual(OTHERS)
  await expect(within(menu).queryByRole('menuitemradio')).toBeNull()
  await expect(sent).toEqual([])
  return { t, menu }
}

export const SendWaitingElsewhere: Story = {
  ...page('/work', { setup: () => session('queued'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job that waits',
  play: async ({ canvasElement }) => { await open(canvasElement) },
}

const onBoth = () => {
  const path = session('queued')
  update(s => ({ aiSources: [], agentRuns: s.agentRuns!.map(run => ({ ...run, requestedMachine: STUDIO.id })), agentAccounts: [account('one', STUDIO.id, 'm…v@kestrel.example'), account('two', OFFICE.id, 'm…v@kestrel.example', { source: 'claude/mark/one' })] }))
  return path
}

export const SendWaitingToOtherComputer: Story = {
  ...page('/work', { setup: onBoth, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'A job that waits for an offline computer can go to the other one with the same account',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByRole('button', { name: 'Open Router' })).toBeVisible()
    await userEvent.click(await t.findByRole('button', { name: 'Send to another computer' }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /Office desktop/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: expect.objectContaining({ machine: OFFICE.id }), ifWaiting: true }]))
  },
}

export const SendStoppedElsewhere: Story = {
  ...page('/work', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job at the plan’s limit',
  play: async ({ canvasElement }) => {
    const { t } = await open(canvasElement)
    await expect(t.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const SendStoppedElsewherePicked: Story = {
  ...page('/work', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, picked for a job at the limit',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true } }]))
    await waitFor(() => expect(t.queryByRole('button', { name: ACTION })).toBeNull())
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread')!.ownerDocument.activeElement).toHaveRole('textbox'))
  },
}

export const SendWaitingElsewhereRefused: Story = {
  ...page('/work', { setup: () => session('queued'), beforeEach: taking(() => Promise.reject(Object.assign(new Error('Choose Claude Code for this work.'), { code: 'not_held' }))) }),
  decorators: ruled(),
  name: 'Send to another account, refused with its reason',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Codex, m…v/ }))
    await waitFor(() => expect(t.getByRole('alert')).toHaveTextContent('Choose Claude Code for this work.'))
    await userEvent.click(t.getByRole('button', { name: ACTION }))
    await expect(rows(await screen.findByRole('menu'))).toEqual([OTHERS[0], OTHERS[1], OTHERS[4]])
  },
}

const STOPPED_FIRST = 'This was stopped before it could move. To run it, send it to the account again.'
export const SendWaitingElsewhereStopped: Story = {
  ...page('/work', { setup: () => session('queued'), beforeEach: taking(() => Promise.reject(Object.assign(new Error(STOPPED_FIRST), { code: 'already_stopped' }))) }),
  decorators: ruled(),
  name: 'Send to another account, the job was stopped first',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(t.getByRole('alert')).toHaveTextContent(STOPPED_FIRST))
    await expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true }, ifWaiting: true }])
    await expect(t.getByRole('button', { name: ACTION })).toBeVisible()
  },
}

export const SendWaitingElsewhereStarted: Story = {
  ...page('/work', { setup: () => session('queued'), beforeEach: taking(() => Promise.reject(Object.assign(new Error('This has already started, so it stays with its account.'), { code: 'already_started' }))) }),
  decorators: ruled(),
  name: 'Send to another account, a computer already took the job',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(screen.getByText('This has already started')).toBeVisible())
    await expect(t.queryByRole('alert')).toBeNull()
  },
}

const RACK = computer('mach_rack', 'Rack', 'Ubuntu 24.04', 'online')
const hubOn = (machine: string): Hub => ({ id: machine, machine, on: true, address: '100.64.0.9:47820', version: null, accounts: [{ id: 'key', label: 'Studio key', kind: 'key', form: 'anthropic', on: true }], callers: [{ join: 'join-' + machine, machine: OFFICE.id, name: OFFICE.name, state: 'joined', refusal: null, lastUsedAt: null }] })
const HUB_JOB = { kind: 'chat', source: `claude/hub/${STUDIO.id}`, label: 'the hub on Studio Mac', reason: 'your_setting', computer: 'same_source' } as const

function hubEnded() {
  const to = session('failed')
  update(s => ({
    computers: [STUDIO, OFFICE, RACK], hubs: [hubOn(STUDIO.id), hubOn(RACK.id)],
    computer: { ...s.computer, models: { claude: 'opus' } },
    agentRuns: s.agentRuns!.map(run => run.id === RUN ? { ...run, machine: OFFICE.id, choice: HUB_JOB } : run),
  }))
  return to
}

export const SendHubJobElsewhere: Story = {
  ...page('/work', { setup: hubEnded, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job that a hub ended goes to another hub, and its line names the button',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await userEvent.click(await t.findByRole('button', { name: ACTION }))
    await expect(t.getByText(/^Try again then, or send this to another account\./)).toBeVisible()
    await expect(t.queryByText(/start a new chat/)).toBeNull()
    const menu = await screen.findByRole('menu')
    await expect(within(menu).queryByRole('menuitem', { name: /the hub on Studio Mac/ })).toBeNull()
    await expect(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ })).toHaveTextContent(/With .*Opus/)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /the hub on Rack/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: `claude/hub/${RACK.id}`, pickedAccount: true } }]))
  },
}

export const LeavesHubWithModel: Story = {
  ...page('/work', { setup: hubEnded, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, the menu says which model a job takes when it leaves a hub',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await userEvent.click(await t.findByRole('button', { name: ACTION }))
    await expect(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /o…e@kestrel/ })).toHaveTextContent(/With .*Opus/)
  },
}

const shareHub = () => {
  localStorage.removeItem('legan.hubs.agreed')
  update({ hubUses: [{ id: OFFICE.id, machine: OFFICE.id, mark: 'guest_1', name: 'Mira', state: 'answers', limited: null, forms: [{ form: 'anthropic', kind: 'key' }] }] })
}
const shared = () => {
  const to = session('failed')
  shareHub()
  return to
}

export const SendToAnotherPersonsHub: Story = {
  ...page('/work', { setup: shared, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job goes to another person’s hub only after a yes',
  play: async ({ canvasElement }) => {
    const t = await sendOn(canvasElement, /Mira’s hub/)
    const dialog = within(await screen.findByRole('dialog', { name: 'Use Mira’s hub?' }))
    await expect(sent).toEqual([])
    await userEvent.click(dialog.getByRole('button', { name: 'Cancel' }))
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    await expect(sent).toEqual([])
    await expect(t.getByRole('button', { name: ACTION })).toBeVisible()
    await sendOn(canvasElement, /Mira’s hub/)
    await userEvent.click(within(await screen.findByRole('dialog', { name: 'Use Mira’s hub?' })).getByRole('button', { name: 'Use this hub' }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/hub/guest_1', pickedAccount: true } }]))
  },
}

const ONLY_BY_CHOICE = 'No Claude Code account is ready on your computers. Mira’s hub is used only when you choose it. Sign in to Claude Code and the work begins, or send this again with Mira’s hub.'

export const WaitsBesideAnotherPersonsHub: Story = {
  ...page('/work', {
    setup: () => {
      const to = session('queued')
      shareHub()
      update(s => ({ agentAccounts: [], aiSources: [], agentRuns: s.agentRuns!.map(run => run.id === RUN ? { ...run, queuedCause: 'agent_not_ready', queuedReason: ONLY_BY_CHOICE } : run) }))
      return to
    },
    beforeEach: taking(never),
  }),
  decorators: ruled(),
  name: 'Send to another account, a job that waits keeps its reason and offers another person’s hub',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText(ONLY_BY_CHOICE)).toBeVisible()
    await userEvent.click(await t.findByRole('button', { name: ACTION }))
    await expect(rows(await screen.findByRole('menu'))).toEqual([['Claude Code, through Mira’s hubIts owner pays', false]])
  },
}

const STILL_CHECKING = 'Grok Build on “Office desktop” isn’t ready yet. Legan is still checking it there, and then the work begins.'

export const WaitsWhileAgentChecked: Story = {
  ...page('/work', {
    setup: () => {
      const to = session('queued')
      update(s => ({
        agentRuns: s.agentRuns!.map(run => run.id === RUN ? { ...run, agent: 'grok', choice: { ...run.choice!, source: 'grok/mark/one', label: 'grok.com account' }, queuedCause: 'chosen_not_ready', queuedReason: STILL_CHECKING } : run),
        agentSessions: s.agentSessions.map(one => one.id === ID ? { ...one, agent: 'grok', runs: one.runs.map(run => ({ ...run, agent: 'grok' })) } : one),
      }))
      return to
    },
    beforeEach: taking(never),
  }),
  decorators: ruled(),
  name: 'Send to another account, a job that waits for a check can be stopped or sent to another agent',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText(STILL_CHECKING)).toBeVisible()
    await expect(within(canvasElement).getByRole('button', { name: 'Stop responding' })).toBeVisible()
    await userEvent.click(await t.findByRole('button', { name: ACTION }))
    await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true }, ifWaiting: true }]))
  },
}

const HUB_GONE = 'Legan chose a hub for this work, but that hub can’t be used for Claude Code now. Choose where it runs, then send it again.'

export const WaitsForAHubThatIsGone: Story = {
  ...page('/work', {
    setup: () => {
      const to = session('queued')
      update(s => ({ hubs: [], hubUses: [], agentRuns: s.agentRuns!.map(run => run.id === RUN ? { ...run, choice: { ...HUB_JOB, reason: 'default_agent' }, queuedCause: 'source_gone', queuedReason: HUB_GONE } : run) }))
      return to
    },
    beforeEach: taking(never),
  }),
  decorators: ruled(),
  name: 'Send to another account, a job that waits for a hub Legan chose says that the hub is gone and goes to an account',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByText(HUB_GONE)).toBeVisible()
    await userEvent.click(await t.findByRole('button', { name: ACTION }))
    const menu = within(await screen.findByRole('menu'))
    await expect(menu.queryByRole('menuitem', { name: /hub/ })).toBeNull()
    await userEvent.click(menu.getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true }, ifWaiting: true }]))
  },
}

export const SendHubJobNowhere: Story = {
  ...page('/work', { setup: () => { const to = hubEnded(); update({ hubs: [hubOn(STUDIO.id)], aiSources: [], agentAccounts: ACCOUNTS.filter(one => one.state === 'disconnected') }); return to }, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account is not there, nor named by the line, when no other account can take the job',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByRole('button', { name: 'Try again' })).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 200))
    await expect(t.queryByRole('button', { name: ACTION })).toBeNull()
    await expect(t.queryByText(/send this to another account/)).toBeNull()
  },
}

export const SendNowhereUnruled: Story = {
  ...page('/work', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(UNRULED),
  name: 'Send to another account is not there while accounts are not chosen',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByRole('button', { name: 'Try again' })).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 200))
    await expect(t.queryByRole('button', { name: ACTION })).toBeNull()
  },
}

type Input = { requestId: string; message: string; agent: string; model: string | null; machineId: string; pick?: unknown; insteadOf?: string[] }

const CHAT = 'ses-send-unsent'
const FIRST = 'req-send-first'
const ASK = 'Count the weekly stock and list what runs out first.'
const SECOND = 'claude/mark/two'
let starts: Input[] = []
let answer: () => Promise<unknown> = never
const down = () => Promise.reject(Object.assign(new Error('Legan can’t be reached.'), { network: true }))
const started = async () => ({ id: 'run-send-unsent', state: 'queued' })
const accounts = () => update(s => ({ computers: [STUDIO, OFFICE], aiSources: [GATEWAY], agentAccounts: ACCOUNTS, computer: { ...s.computer, agent: 'claude', machine: STUDIO.id, models: { claude: 'opus' } } }))

const unsent = (name: string, play: Story['play']): Story => ({
  ...page('/work', {
    setup: () => {
      accounts()
      const input = { requestId: FIRST, sessionId: CHAT, issueId: null, documentId: null, projectId: null, title: 'Count the weekly stock', message: ASK, agent: 'claude', model: 'opus', machineId: STUDIO.id, sources: [] }
      update(s => ({ pendingWork: { ...s.pendingWork, [CHAT]: { input, at: ago(0), error: 'waiting' } } }))
      void retryStart(CHAT)
      return '/work/' + CHAT
    },
    beforeEach: () => {
      starts = []
      sent = []
      answer = down
      scriptRuns({
        start: (input: Input) => { starts.push(input); return answer() },
        rerun: kept(never),
      } as unknown as HostedRuns)
      return () => scriptRuns(null)
    },
  }),
  decorators: ruled(),
  name,
  play,
})

function reload() {
  const { composerDrafts } = getState()
  reset()
  accounts()
  update(s => ({ session: { ...s.session, signedIn: true }, composerDrafts: { ...composerDrafts } }))
}

async function sendOn(canvasElement: HTMLElement, name: RegExp) {
  const t = await threadOf(canvasElement)
  await userEvent.click(await t.findByRole('button', { name: ACTION }))
  await userEvent.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name }))
  return t
}

const went = ({ message, agent, machineId, pick }: Input) => [message, agent, machineId, pick]
const TO_SECOND = [ASK, 'claude', OFFICE.id, { source: SECOND, pickedAccount: true, model: 'opus', usualModel: true }]

const had = () => Promise.reject(Object.assign(new Error('Legan already has this message. This chat shows it in a moment.'), { code: 'start_arrived', status: 409 }))
const arrived = (state: 'queued' | 'running' | 'done', later: AgentSession['runs'] = []) => update(s => ({
  agentSessions: [{
    id: CHAT, issue: null, document: null, project: null, title: 'Count the weekly stock', creator: s.session.me, createdAt: ago(1), seenAt: ago(0), agent: 'claude', sessionId: null, plan: null,
    runs: [{ id: 'run-send-unsent', requestId: FIRST, state, startedAt: ago(1), agent: 'claude' }, ...later],
    activities: [{ id: 'run-send-unsent-ask', requestId: FIRST, runId: 'run-send-unsent', at: ago(1), type: 'prompt', body: ASK }],
  } as unknown as AgentSession, ...s.agentSessions],
}))

export const SendUnsentElsewhere = unsent('Send to another account, a start Legan never got goes out with the account picked for it', async ({ canvasElement }) => {
  const t = await threadOf(canvasElement)
  await t.findByText('Legan couldn’t start')
  answer = started
  await sendOn(canvasElement, /o…e@kestrel/)
  await waitFor(() => expect(starts).toHaveLength(2))
  await expect(went(starts[1]!)).toEqual(TO_SECOND)
  await expect(starts[1]!.requestId).not.toBe(FIRST)
  await expect(starts.map(one => one.insteadOf)).toEqual([undefined, [FIRST]])
  await expect(sent).toEqual([])
  await waitFor(() => expect(getState().composerDrafts[startKey(CHAT)]).toBeUndefined())
})

export const SendUnsentElsewhereReloaded = unsent('Send to another account, a start still not sent keeps the picked account after a reload', async ({ canvasElement }) => {
  const t = await threadOf(canvasElement)
  await t.findByText('Legan couldn’t start')
  await sendOn(canvasElement, /Codex, m…v/)
  await waitFor(() => expect(starts).toHaveLength(2))
  await t.findByText('Legan couldn’t start')
  await sendOn(canvasElement, /o…e@kestrel/)
  await waitFor(() => expect(starts).toHaveLength(3))
  reload()
  const back = await threadOf(canvasElement)
  await back.findByText('Not sent', { selector: '.ses-callout *' })
  answer = started
  await userEvent.click(back.getByRole('button', { name: 'Try again' }))
  await waitFor(() => expect(starts).toHaveLength(4))
  await expect(went(starts[3]!)).toEqual(TO_SECOND)
  await expect(starts[3]!.requestId).toBe(starts[2]!.requestId)
  await expect(starts[3]!.insteadOf).toEqual([FIRST, starts[1]!.requestId])
})

export const SendUnsentElsewhereWaits = unsent('Send to another account, a start Legan already had and still holds moves to the picked account', async ({ canvasElement }) => {
  const t = await threadOf(canvasElement)
  await t.findByText('Legan couldn’t start')
  await sendOn(canvasElement, /o…e@kestrel/)
  await waitFor(() => expect(starts).toHaveLength(2))
  await t.findByText('Legan couldn’t start')
  arrived('queued')
  await waitFor(() => expect(sent).toEqual([{ id: 'run-send-unsent', pick: { source: SECOND, pickedAccount: true }, ifWaiting: true }]))
  await expect(starts).toHaveLength(2)
})

export const SendUnsentElsewhereRuns = unsent('Send to another account, a start Legan already runs stays, and the page says so', async ({ canvasElement }) => {
  const t = await threadOf(canvasElement)
  await t.findByText('Legan couldn’t start')
  await sendOn(canvasElement, /o…e@kestrel/)
  await waitFor(() => expect(starts).toHaveLength(2))
  await t.findByText('Legan couldn’t start')
  arrived('running')
  await waitFor(() => expect(screen.getByText('This already went to its first account')).toBeVisible())
  await expect(sent).toEqual([])
  await expect(starts).toHaveLength(2)
})

export const SendUnsentElsewhereDone = unsent('Send to another account, a start Legan had already finished is not run again, nor is later work moved', async ({ canvasElement }) => {
  const t = await threadOf(canvasElement)
  await t.findByText('Legan couldn’t start')
  answer = had
  await sendOn(canvasElement, /o…e@kestrel/)
  await t.findByText('Legan already has this message. This chat shows it in a moment.')
  arrived('done', [{ id: 'run-send-later', requestId: 'req-send-later', state: 'queued', startedAt: ago(0), agent: 'claude' }])
  await waitFor(() => expect(screen.getByText('This already went to its first account')).toBeVisible())
  await expect(sent).toEqual([])
  await expect(starts).toHaveLength(2)
})

const replied = (name: string, { agent, source, asked, saved }: { agent: 'claude' | 'codex'; source: string; asked: string; saved: string }): Story => ({
  ...page('/work', {
    setup: () => {
      const path = session('failed')
      const now = ago(1)
      update(s => ({
        computers: [OFFICE],
        agentRuns: [{ id: RUN, session: ID, state: 'done', agent, machine: OFFICE.id, requestedModel: asked, choice: { kind: 'chat', source, label: 'm…v@kestrel.example', reason: 'sent_by_hand', computer: 'your_default' } } as unknown as AgentRun],
        agentSessions: s.agentSessions.map(one => one.id !== ID ? one : { ...one, model: saved, runs: [{ id: RUN, state: 'done' as const, startedAt: now, endedAt: now, agent, model: asked }], activities: one.activities.filter(({ type }) => type === 'prompt') }),
      }))
      return path
    },
    beforeEach: () => {
      starts = []
      scriptRuns({ start: (input: Input) => { starts.push(input); return never() } } as unknown as HostedRuns)
      return () => scriptRuns(null)
    },
  }),
  decorators: ruled({ ...RULED, chosen: { ...RULED.chosen!, agent, source, machine: OFFICE.id } }),
  name,
  play: async ({ canvasElement }) => {
    await userEvent.type(await within(canvasElement).findByRole('textbox', { name: 'Reply' }), 'And the totals?{Enter}')
    await waitFor(() => expect(starts).toHaveLength(1))
    await expect([starts[0]!.agent, starts[0]!.model, starts[0]!.pick]).toEqual([agent, asked, undefined])
  },
})

export const ReplyAfterMoveToCodex = replied('Send to another account, a reply after a move to Codex leaves the Claude model behind', { agent: 'codex', source: 'codex/mark/four', asked: 'gpt-6-luna', saved: 'haiku' })
export const ReplyAfterMoveToClaude = replied('Send to another account, a reply after a move to Claude Code leaves the Codex model behind', { agent: 'claude', source: SECOND, asked: 'opus', saved: 'gpt-6-luna' })

const outside = (ready: boolean) => {
  const path = session('failed')
  const reason = 'not_held'
  const body = `This work includes a file or text from someone else, and Legan gives such work only to ${anyAgent('outsideText')} for now. Choose ${anyAgent('outsideText')} for this work, then run it again.`
  update(s => ({
    aiSources: [], hubs: [], hubUses: [],
    agentAccounts: ready ? ACCOUNTS : ACCOUNTS.filter(one => one.machine === STUDIO.id || one.agent === 'codex'),
    agentRuns: s.agentRuns!.map(run => ({ ...run, agent: 'grok', machine: OFFICE.id, choice: { ...run.choice!, source: 'grok/mark/one' } })),
    agentSessions: s.agentSessions.map(one => one.id !== ID ? one : {
      ...one, agent: 'grok', runs: [{ id: RUN, state: 'failed', agent: 'grok', reason, error: body, startedAt: ago(9), endedAt: ago(4) }],
      activities: one.activities.map(a => a.type === 'error' ? { ...a, reason, body } : a),
    }),
  }))
  return path
}
const outsideLabel = () => `Run with ${anyAgent('outsideText')}`

export const SendGrokAtLimit: Story = {
  ...page('/work', { setup: () => {
    const path = session('failed')
    update(s => ({
      agentRuns: s.agentRuns!.map(run => ({ ...run, agent: 'grok', limit: undefined, choice: { ...run.choice!, source: 'grok/mark/one' } })),
      agentSessions: s.agentSessions.map(one => one.id !== ID ? one : {
        ...one, agent: 'grok', runs: [{ id: RUN, state: 'failed', agent: 'grok', reason: 'plan_limit', startedAt: ago(9), endedAt: ago(4) }],
        activities: one.activities.map(a => a.type === 'error' ? { ...a, body: 'Grok Build usage limit reached.' } : a),
      }),
    }))
    return path
  }, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, Grok Build at its limit says that nobody knows when it ends',
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByText('Stopped at your plan’s limit')).toBeVisible()
    await expect(thread.getByText('Legan doesn’t know when it ends.')).toBeVisible()
  },
}

export const SendOutsideWork: Story = {
  ...page('/work', { setup: () => outside(true), beforeEach: taking(never) }),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('button', { name: outsideLabel() })).toBeVisible()
    await expect(thread.queryByRole('button', { name: 'Try again' })).toBeNull()
    await userEvent.click(await thread.findByRole('button', { name: ACTION }))
    await expect(rows(await screen.findByRole('menu'))).toEqual(OTHERS.slice(0, 2))
    await userEvent.keyboard('{Escape}')
  },
}

export const SendOutsideWorkToCodex: Story = {
  ...page('/work', { setup: () => {
    const path = outside(true)
    update({ computers: [STUDIO, { ...OFFICE, agents: OFFICE.agents.map(agent => ({ ...agent, outside: true as const })) }], agentAccounts: [ACCOUNTS[3]!] })
    return path
  }, beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, Codex takes work with text from someone else where a computer may give it',
  play: async ({ canvasElement }) => {
    await expect(await (await threadOf(canvasElement)).findByRole('button', { name: 'Run with Codex' })).toBeVisible()
  },
}

export const SendOutsideWorkPaid: Story = {
  ...page('/work', { setup: () => {
    const path = outside(true)
    update({ agentAccounts: [ACCOUNTS[2]!] })
    return path
  }, beforeEach: taking(never) }),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('button', { name: outsideLabel() })).toBeVisible()
    const cost = thread.getByText('Charged per use.')
    await expect(cost).toBeVisible()
    await expect(cost.parentElement).toHaveTextContent(`${anyAgent('outsideText')}, API key. Charged per use.`)
  },
}

export const SendOutsideWorkGuest: Story = {
  ...page('/work', { setup: () => {
    const path = outside(false)
    shareHub()
    return path
  }, beforeEach: taking(never) }),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    const button = await thread.findByRole('button', { name: outsideLabel() })
    const cost = thread.getByText('Its owner pays.')
    await expect(cost).toBeVisible()
    await expect(cost.parentElement).toHaveTextContent(`${anyAgent('outsideText')}, through Mira’s hub. Its owner pays.`)
    await userEvent.click(button)
    const dialog = await screen.findByRole('dialog', { name: 'Use Mira’s hub?' })
    await expect(sent).toEqual([])
    await userEvent.click(within(dialog).getByRole('button', { name: 'Use this hub' }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/hub/guest_1', pickedAccount: true } }]))
  },
}

const afterLimit = (paid: boolean) => page('/work', { setup: () => {
  const path = session('failed')
  update({
    computers: [{ ...STUDIO, status: 'online' }, OFFICE], aiSources: [], hubs: [], hubUses: [],
    agentAccounts: [ACCOUNTS[0]!, ACCOUNTS[paid ? 2 : 1]!],
    refusedRuns: { [ID]: { run: RUN, code: 'not_held', text: `Choose ${anyAgent('outsideText')} for this work, then run it again.` } },
  })
  return path
}, beforeEach: taking(never) })

export const SendOutsideWorkAfterLimit: Story = {
  ...afterLimit(false),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await userEvent.click(await thread.findByRole('button', { name: outsideLabel() }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true } }]))
  },
}

export const SendOutsideWorkPaidAlternative: Story = {
  ...afterLimit(true),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('button', { name: outsideLabel() })).toBeVisible()
    await userEvent.click(await thread.findByRole('button', { name: ACTION }))
    await expect(rows(await screen.findByRole('menu'))).toEqual([OTHERS[1]])
  },
}

export const SendOutsideWorkPicked: Story = {
  ...SendOutsideWork,
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await userEvent.click(await thread.findByRole('button', { name: outsideLabel() }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two', pickedAccount: true } }]))
  },
}

export const SendOutsideWorkOffline: Story = {
  ...page('/work', { setup: () => outside(false), beforeEach: taking(never) }),
  decorators: ruled(),
  play: async ({ canvasElement }) => {
    const thread = await threadOf(canvasElement)
    await expect(await thread.findByRole('link', { name: 'Open Router' })).toBeVisible()
    await expect(thread.queryByRole('button', { name: outsideLabel() })).toBeNull()
    await expect(thread.queryByRole('button', { name: ACTION })).toBeNull()
  },
}

export const SendOutsideWorkAt360: Story = {
  ...inFrame('pages--send-outside-work', 360, 'Run again on a phone'),
  play: async ({ canvasElement }) => {
    const { doc } = await frameReady(canvasElement, 'pages--send-outside-work', found => !!found.querySelector('.ses-end-actions'))
    const row = doc.querySelector('.ses-end-actions')!
    await expect(row.scrollWidth).toBeLessThanOrEqual(row.clientWidth)
  },
}

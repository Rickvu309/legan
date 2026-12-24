import { useEffect, useState, type ComponentType } from 'react'
import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, screen, userEvent, waitFor, within } from 'storybook/test'
import type { AgentAccount, AgentRun, AgentSession, AiSource, Computer, SourceAnswer } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'
import { scriptRuns } from './replies.ts'
import { scriptWillRun } from './workTarget.ts'

export default {
  title: 'Pages/Send to another account',
  id: 'pages',
  tags: ['!autodocs'],
  parameters: pageParameters,
} satisfies Meta

type Story = StoryObj

type HostedRuns = NonNullable<Parameters<typeof scriptRuns>[0]>

type Sent = { id: string; pick: unknown }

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
  return '/workbench/' + ID
}

function Ruled({ Story, answer }: { Story: ComponentType; answer: SourceAnswer }) {
  const [ready] = useState(() => { scriptWillRun(async () => answer); return true })
  useEffect(() => () => scriptWillRun(null), [])
  return ready && <Story />
}

const ruled = (answer = RULED) => (Story: ComponentType) => <Ruled Story={Story} answer={answer} />

let sent: Sent[] = []
const taking = (rerun: () => Promise<unknown>) => () => {
  sent = []
  scriptRuns({ rerun: (id: string, input: { pick?: unknown }) => { sent.push({ id, pick: input.pick }); return rerun() } } as unknown as HostedRuns)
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
  ['Claude Code, My gatewayCharged per use', false],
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
  ...page('/workbench', { setup: () => session('queued'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job that waits',
  play: async ({ canvasElement }) => { await open(canvasElement) },
}

export const SendStoppedElsewhere: Story = {
  ...page('/workbench', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, a job at the plan’s limit',
  play: async ({ canvasElement }) => {
    const { t } = await open(canvasElement)
    await expect(t.getByRole('button', { name: 'Try again' })).toBeVisible()
  },
}

export const SendStoppedElsewherePicked: Story = {
  ...page('/workbench', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(),
  name: 'Send to another account, picked for a job at the limit',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(sent).toEqual([{ id: RUN, pick: { source: 'claude/mark/two' } }]))
    await waitFor(() => expect(t.queryByRole('button', { name: ACTION })).toBeNull())
    await waitFor(() => expect(canvasElement.querySelector('.ses-thread')!.ownerDocument.activeElement).toHaveRole('textbox'))
  },
}

export const SendWaitingElsewhereRefused: Story = {
  ...page('/workbench', { setup: () => session('queued'), beforeEach: taking(() => Promise.reject(Object.assign(new Error('Choose Claude Code for this work.'), { code: 'not_held' }))) }),
  decorators: ruled(),
  name: 'Send to another account, refused with its reason',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /Codex, m…v/ }))
    await waitFor(() => expect(t.getByRole('alert')).toHaveTextContent('Choose Claude Code for this work.'))
    await expect(t.getByRole('button', { name: ACTION })).toBeVisible()
  },
}

export const SendWaitingElsewhereStarted: Story = {
  ...page('/workbench', { setup: () => session('queued'), beforeEach: taking(() => Promise.reject(Object.assign(new Error('This has already started, so it stays with its account.'), { code: 'already_started' }))) }),
  decorators: ruled(),
  name: 'Send to another account, a computer already took the job',
  play: async ({ canvasElement }) => {
    const { t, menu } = await open(canvasElement)
    await userEvent.click(within(menu).getByRole('menuitem', { name: /o…e@kestrel/ }))
    await waitFor(() => expect(screen.getByText('This has already started')).toBeVisible())
    await expect(t.queryByRole('alert')).toBeNull()
  },
}

export const SendNowhereUnruled: Story = {
  ...page('/workbench', { setup: () => session('failed'), beforeEach: taking(never) }),
  decorators: ruled(UNRULED),
  name: 'Send to another account is not there while accounts are not chosen',
  play: async ({ canvasElement }) => {
    const t = await threadOf(canvasElement)
    await expect(await t.findByRole('button', { name: 'Try again' })).toBeVisible()
    await new Promise(resolve => setTimeout(resolve, 200))
    await expect(t.queryByRole('button', { name: ACTION })).toBeNull()
  },
}

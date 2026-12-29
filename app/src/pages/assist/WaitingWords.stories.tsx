import type { Meta, StoryObj } from '@storybook/react-vite'
import { expect, waitFor, within } from 'storybook/test'
import type { AgentRun, AgentSession, Computer } from '../../../../shared/index.ts'
import { update } from '../../lib/store.ts'
import { page, pageParameters } from '../StoryPage.tsx'

const meta = { title: 'Pages/Waiting work says what next', id: 'pages-waiting-words', tags: ['!autodocs'], parameters: pageParameters } satisfies Meta

export default meta

type Story = StoryObj<typeof meta>

const ID = 'ses-words'
const FIRST = 'run-words-1'
const NEXT = 'run-words-2'
const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const computer = (id: string, name: string, os: string) => ({ id, name, os, status: 'online', lastSeenAt: ago(0), runnerVersion: '0.3.0', agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }] }) as Computer
const LAPTOP = computer('mach_laptop', 'Laptop', 'macOS 16.2')
const OFFICE = computer('mach_office', 'Office PC', 'Windows 11')
const HUB: NonNullable<AgentRun['choice']> = { kind: 'chat', source: 'claude/hub/mach_desk', label: 'the hub on Desktop', reason: 'default_agent', computer: 'same_source' }

const HUB_GONE = 'Legan chose a hub for this work, but that hub can’t be used for Claude Code now. Choose where it runs, then send it again.'
const ON_WINDOWS = '“Office PC” runs Windows, and Legan can’t yet keep work inside its own folder there. Choose a Mac or a Linux computer, then send this again.'

function chat(title: string, computers: Computer[], records: Partial<AgentRun>[], activities: Partial<AgentSession['activities'][number]>[]) {
  update(s => ({
    computers,
    agentRuns: records.map(run => ({ session: ID, agent: 'claude', ...run }) as AgentRun).toReversed(),
    agentSessions: [{
      id: ID, issue: null, document: null, project: null, title, creator: s.session.me, createdAt: ago(20), seenAt: ago(1), agent: 'claude', sessionId: ID, plan: null, folder: 'work-words',
      runs: records.map(({ id, state }) => ({ id, state, startedAt: ago(state === 'done' ? 20 : 2), agent: 'claude', model: 'sonnet', ...(state === 'done' && { claimedAt: ago(20), endedAt: ago(18) }) })),
      activities,
    } as unknown as AgentSession, ...s.agentSessions],
  }))
  return '/workbench/' + ID
}

const hubGone = () => chat('Compare the two lease drafts', [LAPTOP], [
  { id: FIRST, state: 'done', machine: LAPTOP.id, choice: { ...HUB, hubBecause: 'no_sign_in' } },
  { id: NEXT, state: 'queued', machine: null, choice: { ...HUB, reason: 'continues' }, queuedCause: 'source_gone', queuedReason: HUB_GONE },
], [
  { id: FIRST + '-ask', runId: FIRST, at: ago(20), type: 'prompt', body: 'Compare the two lease drafts and list every clause that changed.' },
  { id: FIRST + '-end', runId: FIRST, at: ago(18), type: 'response', body: 'Two clauses changed: the deposit and the notice period.' },
  { id: NEXT + '-ask', runId: NEXT, at: ago(2), type: 'prompt', body: 'Write a short note to the landlord about both.' },
])

const onWindows = () => chat('Summarize the supplier emails', [OFFICE], [
  { id: FIRST, state: 'queued', machine: null, requestedMachine: OFFICE.id, queuedCause: 'chosen_not_ready', queuedReason: ON_WINDOWS },
], [
  { id: FIRST + '-ask', runId: FIRST, at: ago(2), type: 'prompt', body: 'Summarize the supplier emails from this week.' },
])

const waitsWith = async (canvasElement: HTMLElement, label: string, sentence: string) => {
  const waiting = await waitFor(() => {
    const found = canvasElement.querySelector<HTMLElement>('.ses-thread .ses-waiting')
    expect(found).not.toBeNull()
    return within(found!)
  })
  await expect(waiting.getByText(label)).toBeVisible()
  await expect(waiting.getByText(sentence)).toBeVisible()
}

export const HubGone: Story = {
  ...page('/workbench', { setup: hubGone }),
  name: 'A chat on a hub Legan chose, the hub is gone, and the next message waits',
  play: ({ canvasElement }) => waitsWith(canvasElement, 'Waiting for its Claude Code account', HUB_GONE),
}

export const SentToWindows: Story = {
  ...page('/workbench', { setup: onWindows }),
  name: 'Work sent to a Windows computer waits, and says to choose another one',
  play: ({ canvasElement }) => waitsWith(canvasElement, 'Waiting for Claude Code on its computer', ON_WINDOWS),
}

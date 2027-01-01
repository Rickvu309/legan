import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AgentRun, Computer, TokenWeek } from '../../../../shared/index.ts'
import { accountsOf } from '../../lib/accounts/accounts.ts'
import { arrives, type Arriving } from '../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../lib/store.ts'
import { headlineOf, type Headline } from './headline.ts'
import { jobsOn } from './jobs.ts'
import { jobWeek } from './jobTokens.ts'

const wordsOf = ({ title, text }: Headline): string[] => [title, text]

const QUILL = 'quill' as AgentId
const LAPTOP: Computer = {
  id: 'laptop', name: 'Laptop', os: 'macOS 16.2', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const SENT = { ...LAPTOP, agents: [...LAPTOP.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const CLAUDE: AgentAccount = { id: 'one', machine: 'laptop', agent: 'claude', method: 'claude.ai', plan: null, label: '', state: 'ready', connectedAt: null, checkedAt: null, expiresAt: null }
const run = (agent: AgentId) => ({ id: 'run_1', session: 'ses_1', state: 'running', agent, machine: 'laptop' }) as AgentRun
const computer = (data: Computer): Arriving => ({ collection: 'computers', id: data.id, data })
const account = (data: AgentAccount): Arriving => ({ collection: 'agentAccounts', id: data.id, data })

test('the heading of Router says what the page knows, whatever state another agent’s account is in', async () => {
  for (const state of ['ready', 'expired', 'signed_out', 'changed', 'disconnected', 'unknown'] as const) {
    const now = [computer(SENT), account({ ...CLAUDE, id: 'two', agent: QUILL, method: 'quill_sign_in', state })]
    const heading = () => wordsOf(headlineOf(getState().computers!, getState().agentAccounts!, 0, accountsOf(getState())))
    await arrives({ before: [computer(LAPTOP), account(CLAUDE)], now }, how => assert.deepEqual(heading(), ['Ready for work', 'Laptop is online. Claude Code is ready.'], `${state}, ${how}`))
    await arrives({ before: [computer(LAPTOP)], now }, how => assert.equal(heading()[0], 'Sign in on Laptop', `${state}, ${how}`))
  }
})

test('a job that another agent runs is listed with that agent’s name', async () => {
  const says = () => jobsOn(getState().computers![0]!, getState().agentRuns!, []).map(job => job.says)
  const stored = (agent: AgentId): Arriving => ({ collection: 'agentRuns', id: 'run_1', data: run(agent) })
  await arrives({ before: [computer(LAPTOP), stored('claude')], now: [computer(SENT), stored(QUILL)] }, how => assert.deepEqual(says(), ['Running with Quill.'], how))
  await arrives({ before: [computer(LAPTOP), stored('claude')], now: [stored(QUILL)] }, how => assert.deepEqual(says(), ['Running with another agent.'], how))
})

test('the week of tokens names the account of another agent', async () => {
  const week = { from: '2026-12-21', first: null, rows: [{ day: '2026-12-21', machine: 'laptop', agent: QUILL, kind: 'chat', source: 'quill/mark/one', label: 't•••@k•••.com', model: null }] } as unknown as TokenWeek
  await arrives({ before: [computer(LAPTOP)], now: [computer(SENT)] }, how => assert.equal(jobWeek(week, getState().computers!).accounts![0]!.name, 'Quill, t•••@k•••.com', how))
})

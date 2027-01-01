import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAccount, AgentId, AiSource, Computer, WorkAttempt, WorkTargets } from '../../../../../shared/index.ts'
import { arrives, type Arriving } from '../../../lib/remote/testing/arrives.test.ts'
import { getState } from '../../../lib/store.ts'
import { failureOf } from '../attempts/failures.ts'
import { placeOf } from '../attempts/times.ts'
import { accountName, accountOptions, addressOptions, filledIn, modelOptions, readTarget, type Choice, type Facts } from './target.ts'

const QUILL = 'quill' as AgentId
const REPO = 'github.com/acme/app'
const FINE = { block: null, warning: null }
const STUDIO: Computer = {
  id: 'studio', name: 'Studio Mac', os: 'macOS 26.1', status: 'online', lastSeenAt: '2026-12-24T10:00:00.000Z', repos: [], proxy: null, runnerVersion: '0.3.0', updateAvailable: false,
  agents: [{ id: 'claude', name: 'Claude Code', version: '2.1.347', model: null }],
}
const SENT = { ...STUDIO, agents: [...STUDIO.agents, { id: 'quill', name: 'Quill', version: '1.0.0', model: null }] }
const CLAUDE: AgentAccount = { id: 'one', machine: 'studio', agent: 'claude', method: 'claude.ai', plan: 'max', label: 'a…n@example.com', state: 'ready', connectedAt: '2026-01-01T00:00:00.000Z', checkedAt: null, expiresAt: null }
const OTHER: AgentAccount = { ...CLAUDE, id: 'two', agent: QUILL, method: 'quill_sign_in', plan: null }
const ADDRESS: AiSource = { id: 'asrc_one', machine: 'studio', agent: QUILL, name: 'Team gateway', kind: 'key', host: 'ai.example.net', model: 'big-model', source: 'asrc_one/1', state: 'ready' }
const FOUND = { one: FINE, two: FINE, asrc_one: FINE }
const ANSWER: WorkTargets = { repository: REPO, computers: [{ id: 'studio', ...FINE, accounts: FOUND }], accounts: FOUND }

const computer = (data: Computer): Arriving => ({ collection: 'computers', id: data.id, data })
const account = (data: AgentAccount): Arriving => ({ collection: 'agentAccounts', id: data.id, data })
const address: Arriving = { collection: 'aiSources', id: ADDRESS.id, data: ADDRESS }
const attempt = (agent: AgentId, more: Partial<WorkAttempt> = {}) => ({
  id: 'try_1', order: 'wo_1', n: 1, state: 'failed', reason: null, error: null, repository: REPO, startedAt: '2026-12-24T10:00:00.000Z',
  target: { machine: 'studio', account: 'two', model: null, machineName: 'Studio Mac', accountLabel: 'a…n@example.com', accountMachine: 'studio', accountMachineName: 'Studio Mac', agent }, ...more,
}) as unknown as WorkAttempt
const stored = (data: WorkAttempt): Arriving => ({ collection: 'workAttempts', id: data.id, data })
const facts = (): Facts => ({ computers: getState().computers!, accounts: getState().agentAccounts!, addresses: getState().aiSources ?? [], answer: ANSWER, failed: false })
const choose = (id: string | null): Choice => ({ machine: 'studio', account: id, model: null })
const BEFORE = [computer(STUDIO), account(CLAUDE), stored(attempt('claude'))]

test('Build with doesn’t offer another agent, and keeps a work order’s saved choice of one', async () => {
  await arrives({ before: BEFORE, now: [computer(SENT), account(OTHER), address] }, how => {
    const from = facts()
    assert.deepEqual([...accountOptions(from, 'studio'), ...addressOptions(from, 'studio')].map(one => one.account.id), ['one'], how)
    assert.equal(filledIn(from, REPO, choose(null)).account, 'one', how)
    for (const [id, name, model] of [['two', 'Quill', 'Quill default'], ['asrc_one', 'Quill', 'big-model']] as const) {
      const { account: kept, blocked } = readTarget(from, REPO, choose(id))
      assert.deepEqual([kept?.account.id, blocked], [id, null], `${id}, ${how}`)
      assert.equal(accountName(kept!.account), name, `${id}, ${how}`)
      assert.deepEqual(modelOptions(kept).map(one => one.name), [model], `${id}, ${how}`)
    }
  })
})

test('with only another agent’s account, Build with picks nothing by itself', async () => {
  await arrives({ before: [computer(STUDIO)], now: [computer(SENT), account(OTHER)] }, how => {
    assert.equal(filledIn(facts(), REPO, choose(null)).account, null, how)
    assert.equal(readTarget(facts(), REPO, choose(null)).blocked?.reason, 'no_accounts', how)
  })
})

test('an attempt of another agent names that agent, and offers no command the page doesn’t know', async () => {
  const says = (reason: string) => failureOf({ ...getState().workAttempts![0]!, reason })!
  await arrives({ before: BEFORE, now: [computer(SENT), stored(attempt(QUILL))] }, how => {
    assert.equal(placeOf(getState().workAttempts![0]!.target), 'Studio Mac, Quill', how)
    assert.equal(says('account_expired').title, 'The Quill sign-in on Studio Mac has expired', how)
    for (const [reason, title, text] of [
      ['agent_missing', 'Quill isn’t installed on Studio Mac', 'Install it on Studio Mac, then build again.'],
      ['agent_outdated', 'Quill on Studio Mac is too old to build', 'Update it on Studio Mac, then build again.'],
    ] as const) {
      const said = says(reason)
      assert.deepEqual([said.title, said.text, said.command], [title, text, undefined], `${reason}, ${how}`)
    }
  })
  const own = attempt(QUILL)
  await arrives({ before: BEFORE, now: [stored({ ...own, reason: 'account_changed', target: { ...own.target, account: 'asrc_one/1', accountLabel: 'Team gateway' } })] }, how => {
    assert.match(says('account_changed').title, /^Another agent didn’t start with the key of “Team gateway”$/, how)
  })
})

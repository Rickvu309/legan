import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AgentAbility, AgentAccount, Computer, TestAgentRun, TestCase, TestResult, TestRun, TestStatus, WorkAvailability, WorkBlock } from '../../../../../shared/index.ts'
import { NEEDS } from '../../../lib/agent/computer.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import type { Facts } from '../target/target.ts'
import { agentCases, askOf, cantRun, isActive, plannedFor, recordedBy, stateText, stopAfterEnd } from './agentRun.ts'
import { resultsOf } from './model.ts'

const AT = '2027-01-10T08:00:00.000Z'
const testCase = (id: string, extra: Partial<TestCase> = {}): TestCase => ({ id, key: id.toUpperCase(), project: 'p', title: id, body: [], preconditions: '', steps: [], requirement: null, criterion: null, labels: [], proof: 'command', createdAt: AT, ...extra })
const run = (extra: Partial<TestRun> = {}): TestRun => ({ id: 'r', key: 'TR-1', project: 'p', title: 'r', body: [], cases: ['a', 'b', 'c', 'd', 'e'], attempt: 'w:1', completedAt: null, createdAt: AT, ...extra })
const result = (id: string, status: TestStatus, job: string | null, minute = 1, of = 'r'): TestResult => {
  const at = `2027-01-10T09:0${minute}:00.000Z`
  return { id: `${id}${minute}${of}`, project: 'p', run: of, case: id, status, step: null, note: '', files: [], tested: { title: id, preconditions: '', steps: [] }, recordedAt: at, at, ...(job && { agent: { run: job, command: 'x', expected: 'y', exitCode: 0, log: 'f', durationMs: 1 } }) }
}
const cases = new Map([testCase('a'), testCase('b'), testCase('c', { proof: 'picture' }), testCase('d', { proof: 'person' }), testCase('e')].map(one => [one.id, one]))
const agentRun = (extra: Partial<TestAgentRun> = {}): TestAgentRun => ({ run: 'job', state: 'running', machineName: 'Studio', cases: ['a', 'b', 'e'], plan: [{ case: 'a', command: 'npm test', expected: 'It passes.' }], reason: null, startedAt: AT, endedAt: null, ...extra })

test('the agent takes the cases a command proves, until a person has a result, and says how many of all that is', () => {
  assert.deepEqual(agentCases(run(), cases, resultsOf([])), ['a', 'b', 'e'])
  assert.deepEqual(askOf(run(), cases, resultsOf([])), { count: 3, total: 5, reason: null })
  const list = [result('a', 'failed', null), result('b', 'failed', 'before'), result('e', 'passed', 'before')]
  assert.deepEqual(agentCases(run(), cases, resultsOf(list)), ['b', 'e'])
  assert.deepEqual(agentCases(run(), cases, resultsOf([result('a', 'failed', null), result('a', 'untested', null, 2)])), ['a', 'b', 'e'])
  assert.deepEqual(agentCases(run(), cases, resultsOf([result('a', 'passed', null, 1, 'other')])), ['a', 'b', 'e'])
  assert.deepEqual(agentCases(run(), new Map([...cases, ['a', testCase('a', { archivedAt: AT })]]), resultsOf([])), ['b', 'e'])
})

test('the button counts the 20 test cases that the agent takes at once, however many are left', () => {
  const asked = (n: number) => {
    const many = Array.from({ length: n }, (_, i) => testCase(`m${i}`))
    return askOf(run({ cases: many.map(({ id }) => id) }), new Map(many.map(one => [one.id, one])), resultsOf([]))
  }
  assert.deepEqual([20, 21, 25].map(asked), [20, 21, 25].map(total => ({ count: 20, total, reason: null })))
})

test('nothing is offered without an attempt, in a run that ended, while the agent works, or when people tested it all', () => {
  const none = resultsOf([])
  for (const extra of [{ attempt: null }, { completedAt: AT }, { archivedAt: AT }, { agentRun: agentRun() }, { agentRun: agentRun({ state: 'stopping' }) }]) assert.equal(askOf(run(extra), cases, none), null)
  assert.equal(askOf(run(), cases, resultsOf(['a', 'b', 'e'].map(id => result(id, 'passed', null)))), null)
  assert.equal(askOf(run({ cases: [] }), cases, none), null)
  for (const state of ['ended', 'stopped', 'failed'] as const) assert.equal(askOf(run({ agentRun: agentRun({ state }) }), cases, none)?.count, 3)
  assert.match(askOf(run({ cases: ['c', 'd'] }), cases, none)?.reason ?? '', /proof is a command/)
})

const studio = { id: 'studio', name: 'Studio', os: 'macOS', status: 'online' } as Computer
const signedIn = (id: string, machine: string, agent: AgentAccount['agent']) => ({ id, machine, agent }) as AgentAccount
const fine: WorkAvailability = { block: null, warning: null }
const no = (reason: WorkBlock['reason'], about: WorkBlock['about']): WorkAvailability => ({ block: { reason, about, text: 'No.' }, warning: null })
const facts = (accounts: AgentAccount[], here = fine, account = fine, computers = [studio]): Facts => ({
  computers, accounts, failed: false,
  answer: { repository: 'repo', computers: computers.map(one => ({ id: one.id, ...here, accounts: Object.fromEntries(accounts.map(each => [each.id, account])) })), accounts: Object.fromEntries(accounts.map(each => [each.id, account])) },
} as Facts)
const built = { repository: 'repo', target: { machine: 'studio', machineName: 'Studio' } } as Parameters<typeof cantRun>[1]
const order = (stage: Parameters<typeof cantRun>[2]['stage'] = 'review') => ({ key: 'WO-1', stage })

test('only the computer that built the attempt can test it, with a Claude Code account that is there', () => {
  const claude = signedIn('one', 'studio', 'claude')
  assert.equal(cantRun(facts([claude]), built, order()), null)
  assert.equal(cantRun(facts([], fine, fine, []), built, order()), null)
  assert.equal(cantRun(facts([signedIn('new', 'other', 'claude')], fine, fine, [{ ...studio, id: 'other' }]), built, order()), null)
  assert.match(cantRun(facts([claude], no('machine_offline', 'computer')), built, order()) ?? '', /^Studio is offline/)
  for (const others of [[], [signedIn('two', 'studio', 'codex')], [signedIn('three', 'laptop', 'claude')]]) assert.equal(cantRun(facts(others), built, order()), 'The agent needs a Claude Code account on Studio.')
  assert.match(cantRun(facts([claude], fine, no('account_expired', 'account')), built, order()) ?? '', /has expired/)
  assert.equal(cantRun(facts([claude, signedIn('two', 'studio', 'codex')]), built, order()), null)
  for (const stage of ['queued', 'running', 'needs_input'] as const) assert.match(cantRun(facts([claude]), built, order(stage)) ?? '', /^WO-1 is being built/)
  assert.match(cantRun({ ...facts([claude]), answer: null }, built, order()) ?? '', /still checking/)
  assert.match(cantRun({ ...facts([claude]), failed: true }, built, order()) ?? '', /couldn’t check/)
})

test('each state says where it is, counts only what this press recorded, and gives the reason it has', () => {
  const list = resultsOf([result('a', 'passed', 'job'), result('b', 'failed', 'before'), result('e', 'passed', 'job', 1, 'other')])
  const done = recordedBy('r', agentRun(), list)
  assert.equal(done, 1)
  const says = (extra: Partial<TestAgentRun>) => stateText(agentRun(extra), done, 'at 9:30')
  assert.equal(says({ state: 'queued', reason: 'It’s offline.' }), 'The agent is waiting for Studio. It’s offline.')
  assert.equal(says({ state: 'planning' }), 'The agent is choosing the commands on Studio.')
  assert.equal(says({}), 'The agent is testing on Studio. 1 of 3 done.')
  assert.equal(says({ state: 'ended' }), 'The agent finished at 9:30 with 1 result.')
  assert.equal(says({ state: 'stopped' }), 'The agent was stopped at 9:30 after 1 result.')
  assert.equal(says({ state: 'stopped', reason: 'Legan lost contact with the computer.' }), 'The agent stopped at 9:30 after 1 result. Legan lost contact with the computer.')
  assert.equal(says({ state: 'queued', reason: 'It’s offline.', note: 'Codex can’t test yet.' }), 'The agent is waiting for Studio. It’s offline. Codex can’t test yet.')
  assert.equal(says({ state: 'failed', reason: 'The sandbox didn’t start.' }), 'The agent couldn’t test. The sandbox didn’t start.')
  assert.deepEqual((['queued', 'planning', 'running', 'stopping', 'ended', 'stopped', 'failed'] as const).filter(state => isActive({ state })), ['queued', 'planning', 'running', 'stopping'])
})

test('a case shows its saved command until this press has a result for it', () => {
  const none = resultsOf([])
  assert.equal(plannedFor(run({ agentRun: agentRun() }), 'a', none)?.command, 'npm test')
  assert.equal(plannedFor(run({ agentRun: agentRun() }), 'a', resultsOf([result('a', 'passed', 'before')]))?.command, 'npm test')
  assert.equal(plannedFor(run({ agentRun: agentRun() }), 'a', resultsOf([result('a', 'passed', 'job')])), null)
  assert.equal(plannedFor(run({ agentRun: agentRun({ state: 'ended' }) }), 'a', none), null)
  assert.equal(plannedFor(run({ agentRun: agentRun({ plan: null }) }), 'a', none), null)
  assert.equal(plannedFor(run(), 'a', none), null)
})

test('the agent set for builds tests first, then the one that built the attempt, and only an agent that can', () => {
  type Agent = AgentAccount['agent']
  const claude = signedIn('one', 'studio', 'claude')
  const codex = signedIn('two', 'studio', 'codex')
  const says = (accounts: AgentAccount[], by: string, saved: string | null = null) => cantRun(facts(accounts), { ...built, target: { ...built.target, agent: by as Agent } }, order(), saved as Agent | null)
  for (const [by, saved] of [['codex', null], ['claude', 'codex'], ['quill', 'quill'], ['codex', 'grok']] as const) assert.equal(says([claude], by, saved), null, `${by}, ${saved}: only Claude Code can test`)
  const needs = NEEDS as { test: AgentAbility }
  const before = needs.test
  needs.test = 'builds'
  try {
    assert.equal(says([claude], 'claude', 'codex'), 'The agent needs a Codex account on Studio.')
    assert.equal(says([codex], 'claude', 'codex'), null)
    assert.equal(says([claude], 'codex'), 'The agent needs a Codex account on Studio.')
    assert.equal(says([codex], 'codex'), null)
    assert.equal(says([claude], 'codex', 'claude'), null)
    assert.equal(says([codex], 'codex', 'claude'), 'The agent needs a Claude Code account on Studio.')
    assert.equal(says([codex], 'codex', 'grok'), null)
    assert.equal(says([claude, codex], 'claude'), null)
  } finally { needs.test = before }
})

const currentRun = () => run({ key: 'TR-12', agentRun: agentRun() })

test('ending a run tells why the agent could not stop and where to retry', async () => {
  const messages: string[] = []
  const refused = new ApiError({ status: 409, code: 'busy', message: 'The computer is busy.' })
  await stopAfterEnd(agentRun(), () => Promise.reject(refused), text => messages.push(text), currentRun)
  assert.deepEqual(messages, ['Couldn’t stop the agent. The computer is busy. Open TR-12 and try Stop again.'])
})

test('ending a run reports a missing answer without claiming the agent stopped', async () => {
  const messages: string[] = []
  await stopAfterEnd(agentRun(), () => Promise.reject(new TypeError('offline')), text => messages.push(text), currentRun)
  assert.deepEqual(messages, ['No answer from Legan. The agent may still be testing. Open TR-12 and try Stop again.'])
})

test('a delayed stop gives one warning even if the answer arrives later', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const messages: string[] = []
  const answer = Promise.withResolvers<TestRun>()
  const done = stopAfterEnd(agentRun(), () => answer.promise, text => messages.push(text), currentRun)
  t.mock.timers.tick(30_000)
  await Promise.resolve()
  const warnings = messages.length
  answer.reject(new TypeError('offline'))
  await done
  assert.equal(warnings, 1)
  assert.deepEqual(messages, ['No answer from Legan. The agent may still be testing. Open TR-12 and try Stop again.'])
})

test('ending only asks an active agent to stop and stays quiet on success', async () => {
  let calls = 0
  const messages: string[] = []
  const stop = () => {
    calls++
    return Promise.resolve(run({ agentRun: agentRun({ state: 'stopping' }) }))
  }
  for (const agent of [null, agentRun({ state: 'ended' }), agentRun()]) await stopAfterEnd(agent, stop, text => messages.push(text), currentRun)
  assert.equal(calls, 1)
  assert.deepEqual(messages, [])
})

test('a stop reply that still shows the agent running offers another try', async () => {
  const messages: string[] = []
  await stopAfterEnd(agentRun(), () => Promise.resolve(run({ agentRun: agentRun() })), text => messages.push(text), currentRun)
  assert.deepEqual(messages, ['The agent hasn’t stopped yet. Open TR-12 and try Stop again.'])
})

for (const [change, next] of [
  ['is stopping', agentRun({ state: 'stopping' })],
  ['has finished', agentRun({ state: 'ended' })],
  ['has been replaced', agentRun({ run: 'next' })],
] as const) {
  test(`a delayed stop stays quiet when the agent ${change}`, async t => {
    t.mock.timers.enable({ apis: ['setTimeout'] })
    const messages: string[] = []
    const answer = Promise.withResolvers<TestRun>()
    let current = currentRun()
    const done = stopAfterEnd(current.agentRun, () => answer.promise, text => messages.push(text), () => current)
    current = run({ agentRun: next })
    t.mock.timers.tick(30_000)
    answer.reject(new TypeError('offline'))
    await done
    assert.deepEqual(messages, [])
  })
}

test('a stop reply about another agent stays quiet', async () => {
  const messages: string[] = []
  const another = run({ agentRun: agentRun({ run: 'next' }) })
  await stopAfterEnd(agentRun(), () => Promise.resolve(another), text => messages.push(text), currentRun)
  assert.deepEqual(messages, [])
})

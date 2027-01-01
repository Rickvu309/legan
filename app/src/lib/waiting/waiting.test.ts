import assert from 'node:assert/strict'
import test from 'node:test'
import { runFacts, waitingOf, waitingText } from './waiting.ts'

test('the run facts keep their reference while a run only counts events, and change with each field a row or thread reads', () => {
  const run = { id: 'r', machine: 'm-quay', requestedMachine: 'm-quay', queuedCause: null, queuedReason: null, events: 1 }
  const other = { ...run, id: 'other' }
  const first = runFacts({ agentRuns: [run, other] })
  assert.equal(runFacts({ agentRuns: [{ ...run, events: 2 }, other] }), first)
  const changes = [{ machine: 'b' }, { requestedMachine: 'b' }, { queuedCause: 'all_offline' as const }, { queuedReason: 'No computer is online.' }, { unconfirmed: true as const }, { id: 'r2' }]
  for (const change of changes) {
    const was = runFacts({ agentRuns: [run, other] })
    const now = runFacts({ agentRuns: [{ ...run, ...change }, other] })
    assert.notEqual(now, was)
    assert.deepEqual({ ...now[0] }, { id: 'r', machine: 'm-quay', requestedMachine: 'm-quay', queuedCause: null, queuedReason: null, ...change })
  }
  assert.notEqual(runFacts({ agentRuns: [run, other] }), runFacts({ agentRuns: [run] }))
})

test('work that waits at a limit on a teammate’s hub says what it waits for', () => {
  const reason = 'Your limit on Mira’s hub is reached.'
  assert.deepEqual(waitingOf({ id: 'r', state: 'queued', agent: 'claude' }, [{ id: 'r', queuedCause: 'hub_limit', queuedReason: reason }]), { cause: 'hub_limit', label: 'Waiting for your limit to start again', reason })
})

test('a page with room says the label and the reason, and only the label when the server gave no reason', () => {
  const waits = (queuedReason: string | null) => waitingText(waitingOf({ id: 'r', state: 'queued', agent: 'claude' }, [{ id: 'r', queuedCause: 'hub_off', queuedReason }])!)
  assert.equal(waits('The hub on “Desktop” doesn’t answer.'), 'Waiting for the hub. The hub on “Desktop” doesn’t answer.')
  assert.equal(waits(null), 'Waiting for the hub.')
})

test('work that waits because every account in the order rests says when the first one is back, and changes with that time', () => {
  const back = (hours: number) => new Date(Date.now() + hours * 3_600_000).toISOString()
  const record = (until: string) => ({ id: 'r', queuedCause: 'plan_limit' as const, queuedReason: 'Every account in your order for Claude Code has reached its limit.', choice: { order: { skipped: [], until } } })
  const reason = (one: ReturnType<typeof record>) => waitingOf({ id: 'r', state: 'queued', agent: 'claude' }, [one])!.reason
  assert.match(reason(record(back(1)))!, /^Every account in your order for Claude Code has reached its limit\. The work begins when the first one is back, .*\d:\d\d [AP]M\.$/)
  const [until, later] = [back(1), back(2)]
  const first = runFacts({ agentRuns: [record(until)] })
  assert.equal(runFacts({ agentRuns: [record(until)] }), first)
  assert.notEqual(runFacts({ agentRuns: [record(later)] }), first)
})

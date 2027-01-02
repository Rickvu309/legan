import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createCalls } from './calls.ts'

test('every factory call goes to its route once, with its request id, and unwraps the answer', async () => {
  const sent: string[] = []
  const bodies: unknown[] = []
  const record = { id: 'x' }
  const answer = { requirement: record, blueprint: record, revision: record, workOrder: record, review: record, proposal: record, note: record, attempt: record, pullRequest: record, delivery: record, run: record }
  const calls = createCalls(async <T>(method: string, path: string, options: { json?: unknown } = {}) => {
    sent.push(`${method} ${path}`)
    if (method === 'POST') bodies.push(options.json)
    return answer as T
  })
  const input = { requestId: 'r1' }
  const review = { ...input, after: null, decision: 'accepted' as const, acceptUnproved: false, changesShown: true, note: '', criteria: [] }
  const answers = [
    await calls.createRequirement(input), await calls.createBlueprint(input), await calls.approveBlueprint('b 1', input), await calls.revision('b1', 2),
    await calls.createWorkOrder(input), await calls.changeWorkOrder('w1', 'ready', input), await calls.moveWorkOrder('w1', { ...input, revision: 3 }),
    await calls.startAttempt('w1', { ...input, machine: 'm', account: 'a', model: null }), await calls.attempt('t1'), await calls.reviewAttempt('t1', review),
    await calls.decideProposal('p1', 'accept', input), await calls.decideGuidance('g1', 'keep', input),
    await calls.pullRequestText('t1'), await calls.deliverAttempt('t1', input), await calls.refreshDelivery('d1', input),
  ]
  await calls.lookDelivery('d1')
  assert.ok(answers.every(one => one === (record as unknown)))
  await calls.targets('github.com/acme/app')
  await calls.targets(null)
  await calls.usualTarget('github.com/acme/app', 'wo-w1')
  assert.deepEqual(sent, [
    'POST /factory/requirements', 'POST /factory/blueprints', 'POST /factory/blueprints/b%201/approve', 'GET /factory/revisions/b1/2',
    'POST /factory/work-orders', 'POST /factory/work-orders/w1/ready', 'POST /factory/work-orders/w1/pins',
    'POST /factory/work-orders/w1/attempts', 'GET /factory/attempts/t1', 'POST /factory/attempts/t1/review',
    'POST /factory/proposals/p1/accept', 'POST /factory/guidance/g1/keep',
    'GET /factory/attempts/t1/pull-request', 'POST /factory/attempts/t1/deliver', 'POST /factory/deliveries/d1/refresh', 'POST /factory/deliveries/d1/look',
    'GET /machines/targets?repository=github.com%2Facme%2Fapp', 'GET /machines/targets', 'POST /runs/resolve',
  ])
  assert.deepEqual(bodies.pop(), { kind: 'build', repository: 'github.com/acme/app', sessionId: 'wo-w1' })
  assert.deepEqual(bodies.pop(), {})
  assert.equal(bodies.length, 12)
  assert.ok(bodies.every(body => (body as { requestId: string }).requestId === 'r1'))
  await assert.rejects(calls.createRequirement({ requestId: '' }), TypeError)
})

test('what Legan would choose for a build keeps why it takes a hub', async () => {
  const answer = (more: object) => createCalls(async <T>() => ({ chosen: { agent: 'claude', source: 'claude/hub/desk', label: 'the hub on Workstation', model: null, machine: 'studio', account: 'claude/hub/desk', reason: 'default_agent', because: 'has_repository', ...more }, waiting: null, refused: null }) as T).usualTarget('github.com/acme/app')
  const choice = { machine: 'studio', account: 'claude/hub/desk', model: null }
  assert.deepEqual(await answer({ hubBecause: 'no_sign_in' }), { ...choice, hubBecause: 'no_sign_in' })
  assert.deepEqual(await answer({}), choice)
})

test('spec history reads a page and its text, and restores either place with the original request id', async () => {
  const sent: unknown[] = []
  const page = { versions: [], before: null }
  const version = { n: 3 }
  const restored = { status: 'restored', version }
  const answer = { ...page, version, restored }
  const signal = new AbortController().signal
  const calls = createCalls(async <T>(method: string, path: string, options?: unknown) => {
    sent.push([method, path, options])
    return answer as T
  })
  const input = { requestId: 'r1', mark: 'now' }
  assert.deepEqual(await calls.versions('b 1', { before: 4, signal }), answer)
  assert.equal(await calls.version('b 1', 3, { signal }), version)
  assert.equal(await calls.restoreSpec('b 1', { ...input, version: 3, versionMark: 'shown' }), restored)
  assert.equal(await calls.restoreSpec('b 1', { ...input, revision: 2 }), restored)
  assert.deepEqual(sent, [
    ['GET', '/factory/versions/b%201?before=4', { signal }],
    ['GET', '/factory/versions/b%201/3', { signal }],
    ['POST', '/factory/specs/b%201/restore', { json: { ...input, version: 3, versionMark: 'shown' } }],
    ['POST', '/factory/specs/b%201/restore', { json: { ...input, revision: 2 } }],
  ])
})

test('canceling the picker stops the read even while waiting for the run id', async () => {
  const sent: string[] = []
  const controller = new AbortController()
  const calls = createCalls(async <T>(method: string, path: string) => {
    sent.push(`${method} ${path}`)
    controller.abort()
    return { id: 'read-1' } as T
  })
  await assert.rejects(calls.readIssue('github.com/a/b', '42', controller.signal))
  assert.deepEqual(sent, ['POST /factory/github-issues', 'POST /runs/read-1/stop'])
})

test('a server that drops a chosen GitHub issue cannot report success', async () => {
  const calls = createCalls(async <T>() => ({ workOrder: { id: 'saved', key: 'WO-9' } }) as T)
  await assert.rejects(calls.createWorkOrder({ requestId: 'old', issueRun: 'read-1' }), /WO-9.*without.*GitHub issue/)
})

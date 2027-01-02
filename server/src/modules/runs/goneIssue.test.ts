import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import type { Mutation } from '../workspace/index.ts'
import { ISSUES_GONE_TOPIC } from './store.ts'
import { LOCK_ORDER } from './testing/locks.ts'
import { bench } from './testing/router.ts'

const PRIVATE = { title: 'Salary review', importedPrivate: true, project: null }
const SHARED = { ...PRIVATE, project: 'p-1' }
const OPEN = { title: 'Typed here' }
const ENDED = 'Its issue was deleted, so this work ended.'

type Bench = Awaited<ReturnType<typeof bench>>
type Change = Omit<Mutation, 'mutationId' | 'collection'> & { collection?: string }

const put = (id: string, data: object): Change => ({ id, op: 'put', data: { ...data } })
const remove = (id: string): Change => ({ id, op: 'delete' })

async function working() {
  const s = await bench()
  const { accountId } = s.person
  const laptop = await s.computer('Laptop')
  let n = 0
  const change = async (...changes: Change[]) => {
    const results = await s.records.mutate(accountId, 'browser', changes.map(one => ({ mutationId: `gone-${++n}`, collection: 'issues', ...one }) as Mutation))
    assert.deepEqual(results.map(result => result.status), changes.map(() => 'applied'))
  }
  const takes = async (issueId: string, more: Parameters<Bench['start']>[0] = {}) => {
    const run = await s.start({ issueId, ...more })
    const spec = (await s.claim(laptop)).find(one => one.id === run.id)
    assert.ok(spec)
    assert.equal((await s.report(laptop.token, spec.id, spec.leaseToken, [{ seq: 1, type: 'started' }])).status, 200)
    return spec
  }
  type Spec = Awaited<ReturnType<typeof takes>>
  const says = async (spec: Spec, event: object) => (await s.report(laptop.token, spec.id, spec.leaseToken, [{ seq: 2, ...event }])).status
  const asks = async (issueId: string) => {
    const spec = await takes(issueId)
    assert.equal(await says(spec, { type: 'question', text: 'Which year?' }), 200)
    return spec
  }
  const three = async (issueId: string) => ({ asking: await asks(issueId), running: await takes(issueId), waiting: await s.start({ issueId }) })
  const states = async (all: Awaited<ReturnType<typeof three>>) => Promise.all([all.running, all.waiting, all.asking].map(async ({ id }) => (await s.run(id)).state))
  const settles = () => s.platform.outbox.drain()
  const inbox = async (sessionId: string) => (await s.records.list(accountId, 'inbox')).flatMap(({ data }) => (data?.['session'] === sessionId ? [{ outcome: data['outcome'], line: data['line'], read: data['read'] }] : []))
  return { ...s, accountId, laptop, change, takes, says, asks, three, states, settles, inbox }
}

test('running, waiting and asking work ends once its private issue is deleted, and each run says why', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const all = await s.three('SHUT')
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  await s.settles()
  assert.deepEqual(await s.states(all), ['stopping', 'stopped', 'stopped'])
  const [running, waiting, asking] = await Promise.all([all.running, all.waiting, all.asking].map(({ id }) => s.run(id)))
  assert.deepEqual([running?.reason, running?.error, running?.stopRequested], ['issue_gone', ENDED, true])
  assert.deepEqual([waiting?.reason, waiting?.error], ['issue_gone', 'Its issue was deleted before the work started.'])
  assert.deepEqual([asking?.reason, asking?.error], ['issue_gone', ENDED])
  assert.deepEqual([asking?.interrupted, asking?.stopRequested], [true, true])
  assert.deepEqual(await s.inbox(all.asking.sessionId), [{ outcome: 'interrupted', line: 'Legan stopped before finishing', read: true }], 'the inbox no longer asks')
  await assert.rejects(s.runs.answer(s.accountId, all.asking.id, { startedBy: s.accountId, text: '2025' }), { code: 'not_waiting' })
  assert.deepEqual((await s.poll(s.laptop, undefined, [all.running.id])).map(command => [command.type, command.type === 'stop' && command.runId]), [['stop', all.running.id]])
  assert.equal(await s.says(all.running, { type: 'stopped' }), 200)
  const ended = await s.run(all.running.id)
  assert.deepEqual([ended.state, ended.reason, ended.error], ['stopped', 'issue_gone', ENDED])
  assert.deepEqual([ended.interrupted, ended.stopRequested], [true, true])
  assert.deepEqual(await s.inbox(all.running.sessionId), [])
})

test('nothing ends when an open issue is deleted, or when an issue becomes private while it lives', async () => {
  const s = await working()
  await s.change(put('OPEN', OPEN), put('SHUT', SHARED))
  const asking = [await s.asks('OPEN'), await s.asks('SHUT')]
  const running = [await s.takes('OPEN'), await s.takes('SHUT')]
  const waiting = [await s.start({ issueId: 'OPEN' }), await s.start({ issueId: 'SHUT' })]
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('OPEN'))
  await s.settles()
  for (const i of [0, 1]) assert.deepEqual(await s.states({ asking: asking[i]!, running: running[i]!, waiting: waiting[i]! }), ['running', 'queued', 'waiting_input'])
  assert.equal(await s.says(running[0]!, { type: 'done', text: 'Ready.', files: [] }), 200)
  assert.equal((await s.run(running[0]!.id)).state, 'done')
})

test('work whose computer lost contact is asked to stop, and a result that was already on its way is kept without the reason', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const [lost, late] = [await s.takes('SHUT'), await s.takes('SHUT')]
  s.platform.clock.advance(50_000)
  await s.report(s.laptop.token, late.id, late.leaseToken, [{ seq: 2, type: 'text', text: 'Still here.' }])
  s.platform.clock.advance(20_000)
  await s.runs.sweep()
  assert.deepEqual([(await s.run(lost.id)).state, (await s.run(late.id)).state], ['lost', 'running'])
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  await s.settles()
  assert.deepEqual([(await s.run(lost.id)).lostWhile, (await s.run(late.id)).state], ['stopping', 'stopping'])
  assert.equal((await s.report(s.laptop.token, late.id, late.leaseToken, [{ seq: 3, type: 'done', text: 'Nine.', files: [] }])).status, 200)
  const done = await s.run(late.id)
  assert.deepEqual([done.state, done.reason, done.error], ['done', null, null])
  assert.equal((await s.report(s.laptop.token, lost.id, lost.leaseToken, [{ seq: 2, type: 'stopped' }])).status, 200)
  assert.deepEqual([(await s.run(lost.id)).state, (await s.run(lost.id)).reason], ['stopped', 'issue_gone'])
})

test('work that the person had already stopped keeps their Stop as its end', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const spec = await s.takes('SHUT')
  await s.runs.stop(s.accountId, spec.id)
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  await s.settles()
  assert.equal(await s.says(spec, { type: 'stopped' }), 200)
  const run = await s.run(spec.id)
  assert.deepEqual([run.state, run.reason, run.error, run.interrupted, run.stopRequested], ['stopped', null, null, false, true])
})

test('the list of latest work says who ended it as the work itself does', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED), put('OPEN', OPEN))
  const stopped = await s.takes('OPEN')
  await s.runs.stop(s.accountId, stopped.id)
  const all = await s.three('SHUT')
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  await s.settles()
  for (const spec of [all.running, stopped]) assert.equal(await s.says(spec, { type: 'stopped' }), 200)
  const latest = await s.runs.latest(s.accountId)
  for (const [{ id }, legan] of [[all.running, true], [all.asking, true], [all.waiting, true], [stopped, false]] as const) {
    const [run, listed] = [await s.run(id), latest.find(one => one.id === id)]
    assert.deepEqual([run.state, run.interrupted, listed?.state, listed?.interrupted], ['stopped', legan, 'stopped', legan])
  }
})

test('a later message of the chat ends too, also when it names no issue', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED), put('OPEN', OPEN))
  const first = await s.takes('SHUT', { sessionId: 'ses-both' })
  assert.equal(await s.says(first, { type: 'done', text: 'Ready.', files: [] }), 200)
  const next = await s.takes('OPEN', { sessionId: 'ses-both' })
  const other = await s.takes('OPEN')
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  await s.settles()
  assert.deepEqual([(await s.run(first.id)).state, (await s.run(next.id)).state, (await s.run(other.id)).state], ['done', 'stopping', 'running'])
})

test('Undo that comes before the work was stopped lets it go on, and Undo after it brings the chat back with its end', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const spec = await s.takes('SHUT', { sessionId: 'ses-undo' })
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } })
  const held = async () => ({ ...(await s.record(s.accountId, 'agentSessions', 'ses-undo')) })
  const undo = async () => s.change(put('SHUT', PRIVATE), { collection: 'agentSessions', id: 'ses-undo', op: 'put', data: chat })
  const deletes = () => s.change(remove('SHUT'), { collection: 'agentSessions', id: 'ses-undo', op: 'delete' })
  const chat = await held()
  await deletes()
  await undo()
  await s.settles()
  assert.equal((await s.run(spec.id)).state, 'running')
  await deletes()
  await s.settles()
  assert.equal(await s.says(spec, { type: 'stopped' }), 200)
  await undo()
  const back = (await held())['runs'] as { id: string; state: string; reason?: string; error?: string }[]
  assert.deepEqual(back.map(run => [run.id, run.state, run.reason, run.error]), [[spec.id, 'stopped', 'issue_gone', ENDED]])
})

test('an offline device that deletes and undoes in one batch ends nothing, and one that gives the number to a new issue ends the old work', async () => {
  const s = await working()
  await s.change(put('SHUT', PRIVATE), put('AGAIN', PRIVATE))
  await s.change({ id: 'SHUT', op: 'patch', data: { project: 'p-1' } }, { id: 'AGAIN', op: 'patch', data: { project: 'p-1' } })
  const [kept, old] = [await s.takes('SHUT'), await s.takes('AGAIN')]
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, { id: 'AGAIN', op: 'patch', data: { project: null } })
  s.platform.clock.advance(1000)
  await s.change(remove('SHUT'), put('SHUT', PRIVATE), remove('AGAIN'), put('AGAIN', { title: 'Lunch' }))
  assert.deepEqual((await s.platform.outbox.waiting<{ issues: string[] }>([ISSUES_GONE_TOPIC])).map(({ issues }) => issues), [['AGAIN']])
  await s.settles()
  assert.deepEqual([(await s.run(kept.id)).state, (await s.run(old.id)).state], ['running', 'stopping'])
})

test('each chat of a deleted issue ends on its own', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const [first, second] = [await s.takes('SHUT', { sessionId: 'ses-a' }), await s.takes('SHUT', { sessionId: 'ses-b' })]
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } }, remove('SHUT'))
  const { db } = s.platform
  const real = db.tx
  db.tx = (fn => real.call(db, tx => fn({ ...tx, query: ((sql, params) => {
    if (params?.includes('ses-a')) throw new Error('not now')
    return tx.query(sql, params)
  }) as Tx['query'] }))) as typeof db.tx
  try {
    await s.settles()
  } finally {
    db.tx = real
  }
  assert.deepEqual([(await s.run(first.id)).state, (await s.run(second.id)).state], ['running', 'stopping'])
  s.platform.clock.advance(5000)
  await s.settles()
  assert.equal((await s.run(first.id)).state, 'stopping')
})

async function countQueries(s: Bench, act: () => Promise<unknown>): Promise<number> {
  const { db } = s.platform
  const real = db.tx
  let count = 0
  db.tx = (fn => real.call(db, tx => fn({ ...tx, query: ((...args: Parameters<Tx['query']>) => {
    count++
    return tx.query(...args)
  }) as Tx['query'] }))) as typeof db.tx
  try {
    await act()
  } finally {
    db.tx = real
  }
  return count
}

test('deleting many private issues with work takes as many queries as deleting one, waits for no job, and then all of the work ends', async () => {
  const s = await working()
  const ids = Array.from({ length: 60 }, (_, i) => `SHUT-${i}`)
  await s.change(put('ONE', SHARED), ...ids.map(id => put(id, SHARED)))
  const held = await s.takes('ONE')
  const runs = []
  for (const issueId of ids) runs.push(await s.start({ issueId }))
  await s.change(...['ONE', ...ids].map((id): Change => ({ id, op: 'patch', data: { project: null } })))
  const one = await countQueries(s, () => s.change(remove('ONE')))
  const { promise: released, resolve: release } = Promise.withResolvers<void>()
  const { promise: taken, resolve: take } = Promise.withResolvers<void>()
  const holding = s.platform.db.tx(async tx => {
    await tx.query('select id from runs_runs where account_id = $1 for update', [s.accountId])
    take()
    await released
  })
  await taken
  const many = await countQueries(s, () => s.change(...ids.map(remove)))
  release()
  await holding
  assert.equal(many, one)
  await s.settles()
  assert.equal((await s.run(held.id)).state, 'stopping')
  for (const { id } of runs) assert.equal((await s.run(id)).state, 'stopped')
})

test('the deletion takes only the workspace, and ending the work takes the conversation, its jobs and then the workspace', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  await s.three('SHUT')
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } })
  const stopDelete = s.platform.recordLocks(LOCK_ORDER)
  await s.change(remove('SHUT'))
  assert.deepEqual(stopDelete().map(one => one.kinds), [['workspace']])
  const stop = s.platform.recordLocks(LOCK_ORDER)
  await s.settles()
  const all = stop()
  for (const { locks, sorted } of all) assert.deepEqual(locks, sorted)
  assert.equal(all.filter(one => one.kinds.join(' ') === 'conversations runs workspace session').length, 3)
})

test('work that a computer asks for while its issue is private and not yet deleted ends for that reason, and the deletion changes nothing', async () => {
  const s = await working()
  await s.change(put('SHUT', SHARED))
  const { id } = await s.start({ issueId: 'SHUT' })
  await s.change({ id: 'SHUT', op: 'patch', data: { project: null } })
  assert.deepEqual(await s.claim(s.laptop), [])
  await s.change(remove('SHUT'))
  await s.settles()
  const { state, reason } = await s.run(id)
  assert.deepEqual([state, reason], ['failed', 'issue_private'])
})

test('a computer that asks for work while its issues are deleted never gets stuck, and none of that work starts', async () => {
  const s = await working()
  const ids = Array.from({ length: 12 }, (_, i) => `SHUT-${i}`)
  await s.change(...ids.map(id => put(id, SHARED)))
  const runs = []
  for (const issueId of ids) runs.push(await s.start({ issueId }))
  await s.change(...ids.map((id): Change => ({ id, op: 'patch', data: { project: null } })))
  await Promise.all([s.claim(s.laptop), ...ids.map(id => s.change(remove(id)).then(s.settles)), s.claim(s.laptop)])
  await s.settles()
  for (const { id } of runs) {
    const { state, reason } = await s.run(id)
    assert.match(`${state} ${reason}`, /^(stopp(ed|ing) issue_gone|failed issue_private)$/)
  }
  assert.deepEqual(await s.claim(s.laptop), [])
})

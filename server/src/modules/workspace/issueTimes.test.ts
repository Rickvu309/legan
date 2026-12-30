import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { migrate, newId, type AccountId } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation, type Origin } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const id = identity.start(platform, () => { throw new Error('identity uses no other module') })
const ws = workspace.start(platform, <H extends object>() => id as unknown as H)

const ISSUE = { title: 'VAT return', status: 'todo', labels: ['tax'] }
const FAR = '2020-01-01T00:00:00.000Z'

const account = () => {
  const a = newId('acct')
  let n = 0
  const sendAs = async (origin: Origin, op: Mutation['op'], data?: Record<string, unknown>) => {
    platform.clock.advance(60_000)
    const [result] = await ws.mutate(a, origin, [{ collection: 'issues', id: 'A-1', op, ...(data && { data }), mutationId: `${origin === 'browser' ? 'm' : 'workspace'}:${++n}` } as Mutation])
    assert.equal(result?.status, 'applied')
    return platform.clock.now().toISOString()
  }
  const times = async () => {
    const data = (await ws.get<string>(a, 'issues', 'A-1'))?.data
    return [data?.['finishedAt'], data?.['changedAt']]
  }
  return { a, sendAs, send: sendAs.bind(null, 'browser'), times }
}
const storeOldIssue = (a: AccountId) => platform.db.query("update workspace_records set data = data - 'finishedAt' - 'changedAt' where account_id = $1", [a])

test('the server writes when an issue was finished, keeps it from Done to Canceled, and takes it away when the issue opens again', async () => {
  const { send, times } = account()
  await send('put', ISSUE)
  assert.deepEqual(await times(), [undefined, undefined])
  const done = await send('patch', { status: 'done' })
  assert.deepEqual(await times(), [done, done])
  const canceled = await send('patch', { status: 'canceled' })
  assert.deepEqual(await times(), [done, canceled])
  const opened = await send('patch', { status: 'todo' })
  assert.deepEqual(await times(), [undefined, opened])
})

test('an issue that is made finished gets the time it was made', async () => {
  const { send, times } = account()
  const made = await send('put', { ...ISSUE, status: 'done' })
  assert.deepEqual(await times(), [made, undefined])
})

for (const [field, value] of Object.entries({ title: 'VAT', description: 'Q4', priority: 'high', assignee: 'ln', labels: [], project: 'p', parent: 'A-2', dueDate: '2027-01-20', files: [{ fileId: 'f' }] })) {
  test(`a new ${field} counts as a change, and the same one again does not`, async () => {
    const { send, times } = account()
    await send('put', ISSUE)
    const changed = await send('patch', { [field]: value })
    await send('patch', { [field]: value })
    assert.deepEqual(await times(), [undefined, changed])
  })
}

test('following, reactions and the text the server reads from a file do not count as a change', async () => {
  const { send, times } = account()
  await send('put', { ...ISSUE, files: [{ fileId: 'f' }] })
  await send('patch', { subscribed: true })
  await send('patch', { reactions: { '👍': ['ln'] } })
  await send('patch', { files: [{ fileId: 'f', text: 'Read' }] })
  assert.deepEqual(await times(), [undefined, undefined])
})

test('the times a page sends are ignored, and a change by the server is timed the same way', async () => {
  const { send, sendAs, times } = account()
  await send('put', { ...ISSUE, finishedAt: FAR, changedAt: FAR })
  assert.deepEqual(await times(), [undefined, undefined])
  const done = await send('patch', { status: 'done', finishedAt: FAR, changedAt: FAR })
  await send('patch', { finishedAt: null, changedAt: null })
  assert.deepEqual(await times(), [done, done])
  const changed = await sendAs('server:workspace', 'patch', { title: 'VAT' })
  assert.deepEqual(await times(), [done, changed])
})

test('an old page that sends a whole issue without the times does not empty them', async () => {
  const { send, times } = account()
  await send('put', ISSUE)
  const done = await send('patch', { status: 'done' })
  await send('put', { ...ISSUE, status: 'done' })
  assert.deepEqual(await times(), [done, done])
})

test('a deleted issue that comes back keeps its times', async () => {
  const { send, times } = account()
  await send('put', ISSUE)
  const done = await send('patch', { status: 'done' })
  await send('delete')
  await send('put', { ...ISSUE, status: 'done' })
  assert.deepEqual(await times(), [done, done])
})

test('an issue finished before the times were kept stays without one, and gets one when it is opened and finished again', async () => {
  const { a, send, times } = account()
  await send('put', { ...ISSUE, status: 'done' })
  await storeOldIssue(a)
  const changed = await send('patch', { title: 'VAT' })
  assert.deepEqual(await times(), [undefined, changed])
  await send('patch', { status: 'todo' })
  const done = await send('patch', { status: 'done' })
  assert.deepEqual(await times(), [done, done])
})

test('Undo of a reopened issue gives back the time it was finished, and no time the issue never had', async () => {
  const { send, times } = account()
  await send('put', ISSUE)
  const first = await send('patch', { status: 'done' })
  await send('patch', { status: 'todo', finishedAt: null })
  const undone = await send('patch', { status: 'done', finishedAt: first })
  assert.deepEqual(await times(), [first, undone])
  await send('patch', { status: 'todo', finishedAt: first })
  assert.equal((await times())[0], undefined)
  const again = await send('patch', { status: 'done', finishedAt: FAR })
  assert.deepEqual(await times(), [again, again])
})

test('an issue finished on Monday and again on Friday gets Friday back from its Undo, and Monday from no page', async () => {
  const { send, times } = account()
  await send('put', ISSUE)
  const monday = await send('patch', { status: 'done' })
  await send('patch', { status: 'todo' })
  const friday = await send('patch', { status: 'done' })
  await send('patch', { status: 'todo' })
  const late = await send('patch', { status: 'done', finishedAt: monday })
  assert.deepEqual(await times(), [late, late])
  await send('patch', { status: 'todo' })
  const later = await send('patch', { status: 'canceled', finishedAt: friday })
  assert.deepEqual(await times(), [later, later])
  await send('patch', { status: 'todo' })
  await send('patch', { status: 'done', finishedAt: later })
  assert.equal((await times())[0], later)
})

const REFS = { label: { collection: 'labels', field: 'labels', on: ['tax', 'vat'], off: ['tax'] }, project: { collection: 'projects', field: 'project', on: 'vat', off: null }, parent: { collection: 'issues', field: 'parent', on: 'vat', off: null } } as const

for (const [name, { collection, field, on, off }] of Object.entries(REFS)) {
  const setUp = async (issues = 1) => {
    const a = newId('acct')
    let n = 0
    const send = async (...changes: (readonly [collection: string, id: string, op: Mutation['op'], data?: Record<string, unknown>])[]) => {
      platform.clock.advance(60_000)
      const results = await ws.mutate(a, 'browser', changes.map(([into, one, op, data]) => ({ collection: into, id: one, op, ...(data && { data }), mutationId: `c:${++n}` }) as Mutation))
      assert.deepEqual(results.filter(({ status }) => status !== 'applied'), [])
      return platform.clock.now().toISOString()
    }
    const changed = async (one = 'A-1') => (await ws.get<string>(a, 'issues', one))?.data?.['changedAt']
    await send([collection, 'vat', 'put', { ...ISSUE, name: 'VAT' }])
    const ids = Array.from({ length: issues }, (_, i) => `A-${i + 1}`)
    for (let at = 0; at < issues; at += 100) await send(...ids.slice(at, at + 100).map(one => ['issues', one, 'put', { ...ISSUE, [field]: on }] as const))
    const first = await send(['issues', 'A-1', 'patch', { priority: 'high' }])
    return { send, changed, first, ids }
  }
  const gone = [collection, 'vat', 'delete'] as const
  const left = ['issues', 'A-1', 'patch', { [field]: off }] as const

  test(`a ${name} that is deleted and goes away from an issue is no change to the issue`, async () => {
    for (const batches of [[[gone, left]], [[left, gone]], [[gone], [left]]]) {
      const { send, changed, first } = await setUp()
      for (const batch of batches) await send(...batch)
      assert.equal(await changed(), first)
    }
  })

  test(`taking a ${name} off by hand is a change, also when it is deleted later, and so is any other change that comes with a deleted one`, async () => {
    const { send, changed } = await setUp()
    const byHand = await send(left)
    await send(gone)
    assert.equal(await changed(), byHand)
    const other = await setUp()
    const both = await other.send(gone, ['issues', 'A-1', 'patch', { [field]: off, title: 'VAT' }])
    assert.equal(await other.changed(), both)
  })

  test(`a deleted ${name} goes away from more than 100 issues without a change to any of them`, async () => {
    const { send, changed, first, ids } = await setUp(150)
    await send(gone, ...ids.slice(0, 99).map(one => ['issues', one, 'patch', { [field]: off }] as const))
    await send(...ids.slice(99).map(one => ['issues', one, 'patch', { [field]: off }] as const))
    assert.deepEqual([await changed('A-1'), await changed('A-2'), await changed('A-150')], [first, undefined, undefined])
  })
}

test('a label that never was, and another one put on in place of a deleted one, count as changes', async () => {
  const { a, send, times } = account()
  await send('put', { ...ISSUE, labels: ['tax', 'never', 'vat'] })
  const changed = await send('patch', { labels: ['tax', 'vat'] })
  assert.equal((await times())[1], changed)
  await ws.mutate(a, 'browser', [{ collection: 'labels', id: 'vat', op: 'put', data: { name: 'VAT', color: 'blue' }, mutationId: 'l:1' }, { collection: 'labels', id: 'vat', op: 'delete', mutationId: 'l:2' }])
  const swapped = await send('patch', { labels: ['tax', 'new'] })
  assert.equal((await times())[1], swapped)
})

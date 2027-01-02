import { historyFixture } from './testing/historyFixture.ts'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { after, test } from 'node:test'
import { createApp, createDb, DatabaseTimeout, migrate, newId, Secret, type AccountId, type Platform, type Tx } from '../../platform/index.ts'
import { proxied, testPlatform, type TestPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { fingerprint } from './fingerprint.ts'
import { workspace, WORKSPACE_LIMITS, WorkspaceError, type Change, type Mutation, type MutationResult, type WorkspaceHandle } from './index.ts'

const platform = await testPlatform()
after(() => platform.close())
await migrate(platform.db, [identity, workspace])
const app = createApp([identity], platform)

function start(p: Platform): WorkspaceHandle {
  const id = identity.start(p, () => {
    throw new Error('identity uses no other module')
  })
  return workspace.start(p, <H extends object>() => id as unknown as H)
}

const ws = start(platform)
ws.policy('documents', { owner: 'documents', reads: 'document', strictFields: ['body'], serverOwnedFields: ['agentState'] })
ws.policy('runLog', { owner: 'runs', reads: 'owner' })

const account = () => newId('acct')
const changedAt = platform.clock.now().toISOString()
let counter = 0
const mid = () => `m-${++counter}-${Math.random().toString(36).slice(2, 8)}`
const put = (collection: string, id: string, data: Record<string, unknown>, extra: Partial<Mutation> = {}): Mutation => ({ mutationId: mid(), collection, id, op: 'put', data, ...extra })
const patch = (collection: string, id: string, data: Record<string, unknown>, extra: Partial<Mutation> = {}): Mutation => ({ mutationId: mid(), collection, id, op: 'patch', data, ...extra })
const del = (collection: string, id: string, extra: Partial<Mutation> = {}): Mutation => ({ mutationId: mid(), collection, id, op: 'delete', ...extra })
const by = (module: string, m: Mutation): Mutation => ({ ...m, mutationId: `${module}:${m.mutationId}` })

const statuses = (results: MutationResult[]) => results.map(r => (r.status === 'refused' ? `refused:${r.reason}` : r.status))

async function changesAll(handle: WorkspaceHandle, accountId: AccountId, from = 0): Promise<Change[]> {
  const all: Change[] = []
  let cursor = from
  for (;;) {
    const page = await handle.changesSince(accountId, cursor)
    assert.equal(page.resync, false)
    if (page.resync) return all
    all.push(...page.changes)
    cursor = page.seq
    if (!page.more) return all
  }
}

function replay(changes: Change[]) {
  const records = new Map<string, { data: unknown; rev: number }>()
  for (const c of changes) {
    const key = `${c.collection}/${c.id}`
    if (c.deleted) records.delete(key)
    else records.set(key, { data: c.data, rev: c.rev })
  }
  return records
}

test('put creates, patch merges top-level fields, delete leaves a tombstone, and rev rises by one each time', async () => {
  const a = account()
  const [created] = await ws.mutate(a, 'browser', [put('projects', 'p-1', { name: 'Alpha', meta: { color: 'red', icon: 'x' } })])
  assert.equal(created?.status, 'applied')
  assert.equal(created?.status === 'applied' && created.record.rev, 1)

  const [patched] = await ws.mutate(a, 'browser', [patch('projects', 'p-1', { meta: { color: 'blue' }, lead: 'u-1' })])
  assert.ok(patched?.status === 'applied')
  assert.deepEqual(patched.record.data, { name: 'Alpha', meta: { color: 'blue' }, lead: 'u-1' })
  assert.equal(patched.record.rev, 2)

  const [replaced] = await ws.mutate(a, 'browser', [put('projects', 'p-1', { name: 'Beta' })])
  assert.ok(replaced?.status === 'applied')
  assert.deepEqual(replaced.record.data, { name: 'Beta' })
  assert.equal(replaced.record.rev, 3)

  const [gone] = await ws.mutate(a, 'browser', [del('projects', 'p-1')])
  assert.ok(gone?.status === 'applied')
  assert.equal(gone.record.rev, 4)
  assert.equal(gone.record.deleted, true)
  assert.deepEqual((await ws.snapshot(a)).records, [])

  const late = await ws.mutate(a, 'browser', [patch('projects', 'p-1', { name: 'Late' }), del('projects', 'p-1'), patch('projects', 'nope', { x: 1 }), del('projects', 'nope')])
  assert.deepEqual(statuses(late), ['refused:deleted', 'refused:deleted', 'refused:not_found', 'refused:not_found'])

  const [onlyIfNew] = await ws.mutate(a, 'browser', [put('projects', 'p-1', { name: 'Default' }, { baseRev: 0 })])
  assert.equal(onlyIfNew?.status, 'conflict')
  const [revived] = await ws.mutate(a, 'browser', [put('projects', 'p-1', { name: 'Undo' })])
  assert.ok(revived?.status === 'applied')
  assert.equal(revived.record.rev, 5)
  assert.deepEqual((await ws.snapshot(a)).records.map(r => [r.id, r.data, r.rev]), [['p-1', { name: 'Undo' }, 5]])

  const changes = await changesAll(ws, a)
  assert.deepEqual(changes.map(c => [c.op, c.rev, c.deleted]), [['put', 1, false], ['patch', 2, false], ['put', 3, false], ['delete', 4, true], ['put', 5, false]])
  assert.deepEqual(changes[1]?.data, { name: 'Alpha', meta: { color: 'blue' }, lead: 'u-1' })
})

test('the snapshot names the highest number of every key, deleted issues included, and nothing else', async () => {
  const [a, b] = [account(), account()]
  assert.deepEqual((await ws.snapshot(a)).numbers, {})
  await ws.mutate(a, 'browser', ['ADV-2', 'ADV-10', 'ADV-9', 'NEW-CO-4', 'OPS-1', 'ADV', 'ADV-x', 'ADV-1234567890123456'].map(id => put('issues', id, { title: id })))
  await ws.mutate(a, 'browser', [put('projects', 'ADV-99', { name: 'Not an issue' }), del('issues', 'ADV-10'), del('issues', 'OPS-1')])
  const { numbers, records } = await ws.snapshot(a)
  assert.deepEqual(numbers, { ADV: 10, 'NEW-CO': 4, OPS: 1 })
  assert.equal(records.some(r => r.id === 'ADV-10'), false)
  assert.deepEqual((await ws.snapshot(b)).numbers, {})
})

test('a resent batch changes nothing and returns the first results, and a half-new batch applies only the new half', async () => {
  const a = account()
  const batch = [put('issues', 'i-1', { title: 'One' }), patch('issues', 'missing', { title: 'x' }), put('issues', 'i-2', { title: 'Two' })]
  const first = await ws.mutate(a, 'browser', batch)
  assert.deepEqual(statuses(first), ['applied', 'refused:not_found', 'applied'])

  await ws.mutate(a, 'browser', [put('issues', 'missing', { title: 'now exists' })])
  const again = await ws.mutate(a, 'browser', batch)
  assert.deepEqual(statuses(again), ['duplicate', 'duplicate', 'duplicate'])
  assert.deepEqual(again.map(r => r.status === 'duplicate' && r.first), first.map(r => Object.fromEntries(Object.entries(r).filter(([key]) => key !== 'mutationId'))))

  const half = [batch[2] as Mutation, patch('issues', 'i-1', { title: 'One!' }), patch('issues', 'i-1', { title: 'One!!' })]
  const halfResults = await ws.mutate(a, 'browser', [...half, half[1] as Mutation])
  assert.deepEqual(statuses(halfResults), ['duplicate', 'applied', 'applied', 'duplicate'])
  assert.deepEqual(halfResults.map(r => r.mutationId), [...half, half[1] as Mutation].map(m => m.mutationId))

  const changes = await changesAll(ws, a)
  assert.equal(changes.length, 5)
  assert.deepEqual((await ws.snapshot(a)).records.find(r => r.id === 'i-1')?.data, { title: 'One!!', changedAt })
})

const probed = (m: Mutation): Mutation => ({ ...m, baseRev: m.op === 'put' ? 0 : 999 })
const titleOf = async (a: AccountId, id: string) => (await ws.get(a, 'issues', id))?.data?.['title']
test('a change that says the value it was made on is turned down only when somebody changed that field to something else', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Old', status: 'todo' })])
  const late = patch('issues', 'i-1', { title: 'Late' }, { from: { title: 'Old' } })
  await ws.mutate(a, 'browser', [patch('issues', 'i-1', { title: 'Newer' })])
  const [turnedDown] = await ws.mutate(a, 'browser', [late])
  assert.deepEqual([turnedDown?.status, turnedDown?.status === 'conflict' && turnedDown.record?.data?.['title'], await titleOf(a, 'i-1')], ['conflict', 'Newer', 'Newer'])

  const quick = [
    patch('issues', 'i-1', { title: 'One' }, { from: { title: 'Newer' } }),
    patch('issues', 'i-1', { title: 'Two' }, { from: { title: 'One' } }),
    patch('issues', 'i-1', { status: 'done' }, { from: { status: 'todo' } }),
    patch('issues', 'i-1', { title: 'Two' }, { from: { title: 'Old' } }),
    patch('issues', 'i-1', { assignee: 'u-1' }, { from: { assignee: null } }),
    patch('issues', 'i-1', { title: 'From an old tab' }),
  ]
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', quick)), quick.map(() => 'applied'))
  assert.deepEqual((await ws.get(a, 'issues', 'i-1'))?.data, { title: 'From an old tab', status: 'done', assignee: 'u-1', changedAt, finishedAt: changedAt })
})

test('a change made over a long text names it by its fingerprint, the same one the app makes', async () => {
  assert.deepEqual([fingerprint('a'.repeat(201)), fingerprint('Xin chào 👋 '.repeat(30))], ['201.1r3gqdc.3uo5s6', '360.3dq4id.1j43elv'])
  const a = account()
  const [old, newer] = ['Old text. '.repeat(500), 'New text. '.repeat(500)]
  const described = async () => (await ws.get(a, 'issues', 'i-1'))?.data?.['description']
  await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'T', description: old })])
  const change = (description: string) => patch('issues', 'i-1', { description }, { from: {}, fromLong: { description: fingerprint(old) } })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [change(newer)])), ['applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [change('Late')])), ['conflict'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [change(newer)])), ['applied'])
  const [back] = await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'T', description: old }, { from: { title: 'T' }, fromLong: { description: fingerprint(old) } })])
  assert.deepEqual([back?.status, await described()], ['applied', newer])
})

test('a whole record written back keeps a newer value in a field its writer did not touch, and is turned down for one it did', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Newer', status: 'todo', due: 'Friday' })])
  const [kept] = await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Old', status: 'todo' }, { from: { title: 'Old', status: 'todo' } })])
  assert.deepEqual([kept?.status, kept?.status === 'applied' && kept.record.data], ['applied', { title: 'Newer', status: 'todo', changedAt }])
  const [asked] = await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Mine', status: 'todo' }, { from: { title: 'Old', status: 'todo' } })])
  assert.deepEqual([asked?.status, await titleOf(a, 'i-1')], ['conflict', 'Newer'])
})

const reply = (id: string) => ({ id, who: 'u-1', text: `Words of ${id}` })
test('a list or a map sent with the value it was made on is applied while that field is the same, and otherwise answered with the newest record', async () => {
  const a = account()
  const comment = async (id: string): Promise<Record<string, unknown>> => ({ ...(await ws.get(a, 'activity', id))?.data })
  await ws.mutate(a, 'browser', [put('activity', 'c-1', { issue: 'ISS-1', text: 'Done', replies: [reply('r-1')], reactions: { up: ['u-1'], heart: ['u-2', 'u-3'] } }), put('activity', 'c-2', { issue: 'ISS-1', text: 'Done' })])

  const from = { replies: [{ text: 'Words of r-1', who: 'u-1', id: 'r-1' }] }
  await ws.mutate(a, 'browser', [patch('activity', 'c-1', { text: 'Done, twice' })])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('activity', 'c-1', { replies: [reply('r-1'), reply('r-2')] }, { from })])), ['applied'])
  const [late] = await ws.mutate(a, 'browser', [patch('activity', 'c-1', { replies: [reply('r-1'), reply('r-3')] }, { from })])
  const newest = await ws.get(a, 'activity', 'c-1')
  assert.deepEqual([late?.status, late?.status === 'conflict' && late.record], ['conflict', newest])
  const { replies, text } = await comment('c-1')
  assert.deepEqual([replies, text], [[reply('r-1'), reply('r-2')], 'Done, twice'])

  const reacted = { heart: ['u-2', 'u-3'], up: ['u-1', 'u-4'] }
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('activity', 'c-1', { reactions: reacted }, { from: { reactions: { heart: ['u-2', 'u-3'], up: ['u-1'] } } })])), ['applied'])
  assert.deepEqual((await comment('c-1'))['reactions'], reacted)

  const first = (who: string) => patch('activity', 'c-2', { reactions: { up: [who] } }, { from: { reactions: null } })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [first('u-1')])), ['applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [first('u-2')])), ['conflict'])
  assert.deepEqual((await comment('c-2'))['reactions'], { up: ['u-1'] })
})

const waited = async (work: Promise<unknown>) => (await Promise.race([work.then(() => 'answered'), new Promise(resolve => setTimeout(() => resolve('waiting'), 150))])) === 'waiting'

test('a conflict is remembered under its ID, so the first request changes nothing when it arrives late', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Newer' })])
  const late = patch('issues', 'i-1', { title: 'Kept' })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [probed(late)])), ['conflict'])
  await ws.mutate(a, 'browser', [patch('issues', 'i-1', { status: 'done' })])
  const [first] = await ws.mutate(a, 'browser', [late])
  assert.deepEqual([first?.status, first?.status === 'duplicate' && first.first.status, await titleOf(a, 'i-1')], ['duplicate', 'conflict', 'Newer'])
  assert.equal((await changesAll(ws, a)).length, 2)
})

test('when the first request and its check overlap, whichever starts first decides, and the change is applied once or never', async () => {
  for (const [name, checkFirst, want] of [['check first', true, 'Newer'], ['request first', false, 'Kept']] as const) {
    const a = account()
    await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Newer' })])
    const request = patch('issues', 'i-1', { title: 'Kept' })
    const pair = checkFirst ? [probed(request), request] : [request, probed(request)]
    const gate = Promise.withResolvers<void>()
    const running = Promise.withResolvers<void>()
    const one = platform.db.tx(async tx => {
      const results = await ws.mutate(a, 'browser', [pair[0]!], { tx })
      running.resolve()
      await gate.promise
      return results
    })
    await running.promise
    const two = ws.mutate(a, 'browser', [pair[1]!])
    assert.ok(await waited(two), `${name}: the second waits for the first`)
    gate.resolve()
    const outcomes = [...(await one), ...(await two)]
    const first = checkFirst ? 'conflict' : 'applied'
    assert.deepEqual([name, outcomes[0]?.status, outcomes[1]?.status === 'duplicate' && outcomes[1].first.status, await titleOf(a, 'i-1')], [name, first, first, want])
    assert.equal((await changesAll(ws, a)).length, checkFirst ? 1 : 2)
  }
})

test('a check whose own transaction is undone leaves the ID free, so the first request still counts', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'Newer' })])
  const request = patch('issues', 'i-1', { title: 'Kept' })
  await assert.rejects(platform.db.tx(async tx => {
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', [probed(request)], { tx })), ['conflict'])
    throw new Error('undone')
  }), /undone/)
  assert.deepEqual([statuses(await ws.mutate(a, 'browser', [request])), await titleOf(a, 'i-1')], [['applied'], 'Kept'])
})

test('sixty rounds of requests and checks sent at the same moment never apply a change twice', async () => {
  const a = account()
  const seen = { applied: 0, conflict: 0 }
  for (let n = 0; n < 60; n++) {
    const created = n % 2 === 0
    const id = `r-${n}`
    if (!created) await ws.mutate(a, 'browser', [put('issues', id, { title: 'Newer' })])
    const request = created ? put('issues', id, { title: 'Kept' }, { baseRev: 0 }) : patch('issues', id, { title: 'Kept' })
    const all = (await Promise.all([request, probed(request), request, probed(request)].map(m => ws.mutate(a, 'browser', [m])))).flat()
    const real = all.filter(r => r.status !== 'duplicate')
    assert.equal(real.length, 1)
    const outcome = real[0]!.status as 'applied' | 'conflict'
    seen[outcome]++
    assert.ok(all.every(r => r.status !== 'duplicate' || r.first.status === outcome))
    assert.equal(await titleOf(a, id), outcome === 'applied' ? 'Kept' : 'Newer')
    const changes = (await changesAll(ws, a)).filter(c => c.id === id)
    assert.equal(changes.length, (created ? 0 : 1) + (outcome === 'applied' ? 1 : 0))
  }
  assert.equal(seen.applied + seen.conflict, 60)
})

test('a browser change to a strict field needs the current baseRev, and a conflict writes nothing and returns the server record', async () => {
  const a = account()
  const [made] = await ws.mutate(a, 'browser', [put('documents', 'd-1', { title: 'Plan', body: 'v1' })])
  assert.ok(made?.status === 'applied')

  const [noBase] = await ws.mutate(a, 'browser', [patch('documents', 'd-1', { body: 'mine' })])
  assert.ok(noBase?.status === 'conflict')
  assert.deepEqual(noBase.record, { collection: 'documents', id: 'd-1', data: { title: 'Plan', body: 'v1' }, rev: 1, deleted: false })

  const [titleOnly] = await ws.mutate(a, 'browser', [patch('documents', 'd-1', { title: 'Plan B', body: 'v1' })])
  assert.equal(titleOnly?.status, 'applied')

  const [stale] = await ws.mutate(a, 'browser', [patch('documents', 'd-1', { body: 'stale' }, { baseRev: 1 })])
  assert.ok(stale?.status === 'conflict')
  assert.equal(stale.record?.rev, 2)

  const [fresh] = await ws.mutate(a, 'browser', [patch('documents', 'd-1', { body: 'v2' }, { baseRev: 2 })])
  assert.ok(fresh?.status === 'applied')
  assert.equal(fresh.record.rev, 3)

  const [stalePut] = await ws.mutate(a, 'browser', [put('documents', 'd-1', { title: 'Plan B', body: 'overwrite' })])
  assert.equal(stalePut?.status, 'conflict')

  const [server] = await ws.mutate(a, 'server:documents', [by('documents', patch('documents', 'd-1', { body: 'agent' }))])
  assert.equal(server?.status, 'applied')
  assert.deepEqual((await ws.snapshot(a)).records[0]?.data, { title: 'Plan B', body: 'agent' })
  assert.equal((await changesAll(ws, a)).length, 4)
})

test('a browser write to a server-owned field is refused, a server origin may write it, and a browser put keeps it', async () => {
  const a = account()
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('documents', 'd-2', { title: 'x', agentState: 'running' })])), ['refused:server_owned'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('documents', 'd-2', { title: 'x' })])), ['applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'server:documents', [by('documents', patch('documents', 'd-2', { agentState: 'running' }))])), ['applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('documents', 'd-2', { agentState: 'done' })])), ['refused:server_owned'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('documents', 'd-2', { agentState: 'running', title: 'y' })])), ['applied'])
  const [kept] = await ws.mutate(a, 'browser', [put('documents', 'd-2', { title: 'z' })])
  assert.ok(kept?.status === 'applied')
  assert.deepEqual(kept.record.data, { title: 'z', agentState: 'running' })
  assert.throws(() => ws.policy('documents', { owner: 'runs', reads: 'document' }), /already has a policy/)
})

test('limits refuse one mutation by name without sinking the others, and results come back in order', async () => {
  const a = account()
  const big = { text: 'x'.repeat(1_000_001) }
  const results = await ws.mutate(a, 'browser', [
    put('projects', 'ok-1', { n: 1 }),
    put('projects', 'big', big),
    put('Bad Collection', 'x', {}),
    put('projects', 'x'.repeat(129), {}),
    put('projects', 'tab\there', {}),
    { mutationId: mid(), collection: 'projects', id: 'x', op: 'upsert' as 'put', data: {} },
    { mutationId: mid(), collection: 'projects', id: 'x', op: 'put', data: [1] as unknown as Record<string, unknown> },
    put('projects', 'ok-2', { n: 2 }),
  ])
  assert.deepEqual(statuses(results), ['applied', 'refused:too_large', 'refused:invalid_collection', 'refused:invalid_id', 'refused:invalid_id', 'refused:invalid_mutation', 'refused:invalid_mutation', 'applied'])
  assert.deepEqual((await ws.snapshot(a)).records.map(r => r.id), ['ok-1', 'ok-2'])

  const tooMany = Array.from({ length: 501 }, (_, i) => put('projects', `p${i}`, {}))
  await assert.rejects(ws.mutate(a, 'browser', tooMany), (e: unknown) => e instanceof WorkspaceError && e.code === 'too_many_mutations')
  await assert.rejects(ws.mutate(a, 'browser', [{ ...put('projects', 'x', {}), mutationId: '' }]), (e: unknown) => e instanceof WorkspaceError && e.code === 'invalid_mutation_id')
  await assert.rejects(ws.mutate(a, 'someone' as 'browser', []), (e: unknown) => e instanceof WorkspaceError && e.code === 'invalid_origin')
})

test('many parallel mutates commit in seq order: a reader polling meanwhile misses nothing, and replay equals the snapshot', async () => {
  const a = account()
  const b = account()
  const writers = 40
  const state = { writing: true }
  const seen: Change[] = []
  const reader = (async () => {
    let cursor = 0
    while (state.writing || cursor < (await ws.snapshot(a)).seq) {
      const page = await ws.changesSince(a, cursor)
      assert.ok(!page.resync)
      if (page.resync) return
      seen.push(...page.changes)
      cursor = page.seq
    }
  })()
  const results = await Promise.all(
    Array.from({ length: writers }, (_, w) => {
      const own = w % 5 === 0 ? b : a
      const id = `r-${w % 7}`
      return ws.mutate(own, 'browser', [put('issues', `w-${w}`, { w }), patch('issues', id, { w }), put('issues', id, { w, last: true }), patch('issues', `w-${w}`, { done: true })])
    }),
  )
  state.writing = false
  await reader

  const appliedSeqs = results.flat().flatMap(r => (r.status === 'applied' ? [r.seq] : []))
  const all = [...(await changesAll(ws, a)), ...(await changesAll(ws, b))]
  assert.deepEqual(all.map(c => c.seq).toSorted((x, y) => x - y), appliedSeqs.toSorted((x, y) => x - y))

  const list = await changesAll(ws, a)
  for (let i = 1; i < list.length; i++) assert.ok((list[i]?.seq ?? 0) > (list[i - 1]?.seq ?? 0), 'strictly rising')
  assert.deepEqual(seen.map(c => c.seq), list.map(c => c.seq), 'the live reader saw every change in order, none skipped')

  for (const who of [a, b]) {
    const snap = await ws.snapshot(who)
    const replayed = replay(await changesAll(ws, who))
    assert.deepEqual(new Map(snap.records.map(r => [`${r.collection}/${r.id}`, { data: r.data, rev: r.rev }])), replayed)
  }
  const revs = new Map<string, number[]>()
  for (const c of list) revs.set(c.id, [...(revs.get(c.id) ?? []), c.rev])
  for (const [, seq] of revs) assert.deepEqual(seq, seq.map((_, i) => i + 1), 'rev rises by one on every change')
})

test('mutate inside a caller transaction commits with it, rolls back with it, and wakes subscribers only after commit', async () => {
  const a = account()
  let woken = 0
  const stop = await ws.subscribe(a, () => woken++)
  await assert.rejects(
    platform.db.tx(async tx => {
      await ws.mutate(a, 'server:runs', [by('runs', put('runLog', 'act-1', { text: 'done' }))], { tx })
      throw new Error('the terminal event failed')
    }),
  )
  assert.deepEqual((await ws.snapshot(a)).records, [])

  await platform.db.tx(async tx => {
    const [r] = await ws.mutate(a, 'server:runs', [by('runs', put('runLog', 'act-1', { text: 'done' }))], { tx })
    assert.equal(r?.status, 'applied')
    const [again] = await ws.mutate(a, 'server:runs', [by('runs', patch('runLog', 'act-1', { more: 1 }))], { tx })
    assert.ok(again?.status === 'applied' && again.record.rev === 2)
    await new Promise(resolve => setTimeout(resolve, 100))
    assert.equal(woken, 0)
  })
  await until(() => woken > 0)
  assert.equal((await ws.snapshot(a)).records.length, 1)
  stop()
})

test('a change made through one process wakes a subscriber in another process on the same database', async t => {
  const other: TestPlatform = await testPlatform({ database: platform.database })
  t.after(() => other.close())
  const ws2 = start(other)
  const a = account()
  const b = account()
  const heard: string[] = []
  const stopA = await ws2.subscribe(a, () => heard.push('a'))
  const stopB = await ws2.subscribe(b, () => heard.push('b'))
  assert.equal(ws2.listenerCount(), 2)
  await ws.mutate(a, 'browser', [put('projects', 'p', { name: 'x' })])
  await until(() => heard.length > 0)
  await new Promise(resolve => setTimeout(resolve, 50))
  assert.deepEqual(heard, ['a'])
  const page = await ws2.changesSince(a, 0)
  assert.ok(!page.resync && page.changes.length === 1)
  stopA()
  stopA()
  stopB()
  assert.equal(ws2.listenerCount(), 0)
})

test('one account can never read or change another account’s records', async () => {
  const a = account()
  const b = account()
  const shared = put('projects', 'same-id', { owner: 'a' })
  await ws.mutate(a, 'browser', [shared])
  const [sameMutation] = await ws.mutate(b, 'browser', [{ ...shared, data: { owner: 'b' } }])
  assert.equal(sameMutation?.status, 'applied')
  assert.deepEqual(statuses(await ws.mutate(b, 'browser', [patch('projects', 'other', { x: 1 }), del('projects', 'other')])), ['refused:not_found', 'refused:not_found'])
  await ws.mutate(a, 'browser', [put('projects', 'other', { owner: 'a' })])
  assert.deepEqual((await ws.snapshot(a)).records.map(r => r.data?.['owner']), ['a', 'a'])
  assert.deepEqual((await ws.snapshot(b)).records.map(r => r.data?.['owner']), ['b'])
  assert.deepEqual((await changesAll(ws, b)).map(c => c.data?.['owner']), ['b'])
  const aLatest = (await ws.snapshot(a)).seq
  assert.deepEqual(await ws.changesSince(b, aLatest), { resync: true })
})

test('a cursor the server never issued asks for a resync, and an empty account starts at zero', async () => {
  const a = account()
  assert.deepEqual(await ws.snapshot(a), { seq: 0, records: [], numbers: {} })
  assert.deepEqual(await ws.changesSince(a, 0), { resync: false, seq: 0, changes: [], more: false })
  assert.deepEqual(await ws.changesSince(a, 5), { resync: true })
  assert.deepEqual(await ws.changesSince(a, -1), { resync: true })
  assert.deepEqual(await ws.changesSince(a, 1.5), { resync: true })
})

test('changesSince pages through long histories', async () => {
  const a = account()
  for (let i = 0; i < 3; i++) await ws.mutate(a, 'browser', Array.from({ length: 400 }, (_, j) => put('issues', `i-${i}-${j}`, { j })))
  const first = await ws.changesSince(a, 0)
  assert.ok(!first.resync && first.changes.length === 1000 && first.more)
  assert.equal((await changesAll(ws, a)).length, 1200)
  const small = await ws.changesSince(a, 0, { limit: 10 })
  assert.ok(!small.resync && small.changes.length === 10 && small.more)
})

async function until(check: () => boolean, ms = 5000) {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) throw new Error('timed out')
    await new Promise(resolve => setTimeout(resolve, 10))
  }
}

for (const collection of ['computers', 'agentAccounts', 'hubs', 'aiSources', 'hubUses', 'hubPlans']) {
  ws.policy(collection, { owner: 'machines', reads: { by: 'person' }, serverOwned: true })
  test(`a repeated browser change to ${collection} gets the same server_owned refusal as a new change`, async () => {
    const a = account()
    const change = { ...by('machines', put(collection, 'one', { name: 'Desk' })), person: a }
    assert.deepEqual(statuses(await ws.mutate(a, 'server:machines', [change])), ['applied'])
    const [fresh] = await ws.mutate(a, 'browser', [{ ...change, mutationId: mid() }])
    assert.ok(fresh?.status === 'refused' && fresh.reason === 'server_owned')
    assert.ok(!('record' in fresh))
    const repeated = await ws.mutate(a, 'browser', [change])
    assert.deepEqual(repeated, [{ ...fresh, mutationId: change.mutationId }])
  })
}

test('a server-owned collection refuses every browser put, patch and delete, and lets server origins through', async () => {
  ws.policy('serverRuns', { owner: 'runs', reads: 'owner', serverOwned: true })
  const a = account()
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('serverRuns', 'r-1', { status: 'queued' })])), ['refused:server_owned'])
  assert.deepEqual(statuses(await ws.mutate(a, 'server:runs', [by('runs', put('serverRuns', 'r-1', { status: 'queued' }))])), ['applied'])
  assert.deepEqual(
    statuses(await ws.mutate(a, 'browser', [patch('serverRuns', 'r-1', { status: 'done' }), del('serverRuns', 'r-1'), put('serverRuns', 'r-1', { status: 'done' }, { baseRev: 1 }), put('serverRuns', 'r-2', {})])),
    ['refused:server_owned', 'refused:server_owned', 'refused:server_owned', 'refused:server_owned'],
  )
  assert.deepEqual(statuses(await ws.mutate(a, 'server:runs', [by('runs', patch('serverRuns', 'r-1', { status: 'done' })), by('runs', del('serverRuns', 'r-1'))])), ['applied', 'applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('projects', 'still-open', {})])), ['applied'])
})

test('a field the server derives from the text follows a browser write, in that same write', async () => {
  ws.policy('derivedDocs', { owner: 'documents', reads: 'owner', serverOwnedFields: ['state', 'pressed'], derived: data => ({ state: data['pressed'] && data['text'] ? 'ready' : 'draft' }) })
  const a = account()
  await ws.mutate(a, 'server:documents', [by('documents', put('derivedDocs', 'd-1', { text: 'Send one email.', pressed: true, state: 'ready' }))])
  const cleared = patch('derivedDocs', 'd-1', { text: '' })
  const [first] = await ws.mutate(a, 'browser', [cleared])
  assert.deepEqual(first?.status === 'applied' && first.record, { collection: 'derivedDocs', id: 'd-1', data: { text: '', pressed: true, state: 'draft' }, rev: 2, deleted: false })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [cleared])), ['duplicate'])
  assert.deepEqual((await ws.get(a, 'derivedDocs', 'd-1'))?.rev, 2)
  const [again] = await ws.mutate(a, 'browser', [put('derivedDocs', 'd-1', { text: 'Send two.' })])
  assert.deepEqual(again?.status === 'applied' && [again.record.data, again.record.rev], [{ text: 'Send two.', pressed: true, state: 'ready' }, 3])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('derivedDocs', 'd-1', { state: 'draft' })])), ['refused:server_owned'])
  await ws.mutate(a, 'server:documents', [by('documents', patch('derivedDocs', 'd-1', { text: '' }))])
  assert.equal((await ws.get(a, 'derivedDocs', 'd-1'))?.data?.['state'], 'ready')
})

test('a policy can derive only fields the server owns', async () => {
  ws.policy('wrongDocs', { owner: 'documents', reads: 'owner', serverOwnedFields: ['state'], derived: () => ({ text: 'Not yours.' }) })
  await assert.rejects(ws.mutate(account(), 'browser', [put('wrongDocs', 'd-1', { text: 'Mine.' })]), /derives text, which the server does not own/)
})

ws.policy('takenRuns', { owner: 'takers', reads: 'owner' })
ws.policy('takenNotes', {
  owner: 'takers', reads: 'owner',
  openWhile: settings => settings !== 'off',
  async takes(tx, accountId, m) {
    const run = await ws.get(accountId, 'takenRuns', String(m.data?.['run']), { tx })
    if (!run || run.data?.['closed']) return { status: 'refused', reason: 'server_owned' }
    const [made] = await ws.mutate(accountId, 'server:takers', [by('takers', put('takenNotes', m.id, { ...m.data, by: 'server' }))], { tx })
    if (made?.status !== 'applied') throw new Error('The note was not written.')
    return { status: 'applied', seq: made.seq, record: made.record }
  },
})

test('a collection whose owner takes the browser’s writes sees what came before in the same batch, and the rest of the batch goes on', async () => {
  const a = account()
  const results = await ws.mutate(a, 'browser', [
    put('takenNotes', 'too-early', { run: 'r-1' }), put('takenRuns', 'r-1', {}), put('takenNotes', 'n-1', { run: 'r-1' }), patch('takenRuns', 'r-1', { closed: true }), put('takenNotes', 'n-2', { run: 'r-1' }), put('projects', 'p-1', {}),
  ])
  assert.deepEqual(statuses(results), ['refused:server_owned', 'applied', 'applied', 'applied', 'refused:server_owned', 'applied'])
  const seqs = results.flatMap(one => (one.status === 'applied' ? [one.seq] : []))
  assert.deepEqual(seqs, seqs.toSorted((x, y) => x - y))
  assert.deepEqual((await changesAll(ws, a)).map(one => [one.id, one.rev, one.seq]), [['r-1', 1, seqs[0]], ['n-1', 1, seqs[1]], ['r-1', 2, seqs[2]], ['p-1', 1, seqs[3]]])
  assert.deepEqual((await ws.get(a, 'takenNotes', 'n-1'))?.data, { run: 'r-1', by: 'server' })
})

test('a write that a collection’s owner takes gets the server_owned refusal when it repeats a change to a server-owned record', async () => {
  ws.policy('takenComputers', { owner: 'takers', reads: 'owner', serverOwned: true })
  const a = account()
  const change = by('takers', put('takenComputers', 'c-1', { name: 'Desk' }))
  assert.deepEqual(statuses(await ws.mutate(a, 'server:takers', [change])), ['applied'])
  await ws.mutate(a, 'browser', [put('takenRuns', 'r-1', {})])
  const repeated = await ws.mutate(a, 'browser', [{ ...put('takenNotes', 'n-1', { run: 'r-1' }), mutationId: change.mutationId }])
  const [fresh] = await ws.mutate(a, 'browser', [{ ...change, mutationId: mid() }])
  assert.ok(fresh?.status === 'refused' && fresh.reason === 'server_owned')
  assert.deepEqual(repeated, [{ ...fresh, mutationId: change.mutationId }])
  assert.equal(await ws.get(a, 'takenNotes', 'n-1'), null)
})

test('a taken write that waits behind another one is decided on what that one left', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('takenRuns', 'r-1', {})])
  const waiting = async (n: number) => {
    for (let i = 0; i < 200; i++) {
      const { rowCount } = await platform.db.query(`select 1 from pg_locks where locktype = 'advisory' and not granted and database = (select oid from pg_database where datname = current_database())`)
      if ((rowCount ?? 0) >= n) return
      await new Promise(resolve => setTimeout(resolve, 10))
    }
    assert.fail(`${n} writes never waited`)
  }
  const asked: Promise<MutationResult[]>[] = []
  await platform.db.tx(async tx => {
    await tx.query(`select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))`, [a])
    asked.push(ws.mutate(a, 'browser', [patch('takenRuns', 'r-1', { closed: true })]))
    await waiting(1)
    asked.push(ws.mutate(a, 'browser', [put('takenNotes', 'n-1', { run: 'r-1' })]))
    await waiting(2)
  })
  assert.deepEqual((await Promise.all(asked)).map(statuses), [['applied'], ['refused:server_owned']])
})

test('text the database refuses is repaired before the owner of a collection takes the write', async () => {
  const a = account()
  const sent = [put('takenRuns', 'r-1', {}), put('takenNotes', 'n-1', { run: 'r\0-1', text: 'Memo \ud83d…' }), put('takenNotes', 'n-\ud83d', { run: 'r-1' }), put('projects', 'p-1', {})]
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', sent)), ['applied', 'applied', 'refused:invalid_id', 'applied'])
  assert.deepEqual((await ws.get(a, 'takenNotes', 'n-1'))?.data, { run: 'r-1', text: 'Memo \ufffd…', by: 'server' })
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', sent)), sent.map(() => 'duplicate'))
})

ws.policy('takenPages', {
  owner: 'takers', reads: 'owner',
  rewrite: async ({ id, before, next, read, past }) => ({ ...next, was: before?.['place'] ?? null, seen: [...new Set((await past(['place'])).map(one => one['place']))], open: !!(await read('takenRuns', String(next['place']))), id }),
})

test('a rule of another collection finds the same record, past and neighbours when a taken write stands between its writes', async () => {
  const pages = async (between: Mutation[]) => {
    const a = account()
    await ws.mutate(a, 'browser', [put('takenRuns', 'r-1', {}), put('takenPages', 'p-1', { place: 'r-1' })])
    const results = await ws.mutate(a, 'browser', [
      put('takenRuns', 'r-2', {}), patch('takenPages', 'p-1', { place: 'r-2' }), ...between, patch('takenPages', 'p-1', { place: 'nowhere' }), ...between.map(one => ({ ...one, mutationId: `${one.mutationId}-b`, id: `${one.id}-b` })), del('takenRuns', 'r-1'), patch('takenPages', 'p-1', { place: 'r-1' }),
    ])
    assert.ok(statuses(results).every(status => status === 'applied'), statuses(results).join())
    return results.flatMap(one => (one.status === 'applied' && one.record.collection === 'takenPages' ? [one.record.data] : []))
  }
  const whole = await pages([])
  assert.deepEqual(whole.map(data => [data?.['was'], data?.['seen'], data?.['open']]), [['r-1', ['r-1'], true], ['r-2', ['r-1', 'r-2'], false], ['nowhere', ['r-1', 'r-2', 'nowhere'], false]])
  assert.deepEqual(await pages([put('takenNotes', 'n-1', { run: 'r-1' })]), whole)
})

test('a taken write is remembered like any other: twice in one batch, across a split and in a later batch', async () => {
  const a = account()
  const [run, note, other] = [put('takenRuns', 'r-1', {}), put('takenNotes', 'n-1', { run: 'r-1' }), put('takenNotes', 'n-2', { run: 'nowhere' })]
  const first = await ws.mutate(a, 'browser', [run, note, note, run, other, other])
  assert.deepEqual(statuses(first), ['applied', 'applied', 'duplicate', 'duplicate', 'refused:server_owned', 'duplicate'])
  const again = await ws.mutate(a, 'browser', [note, other])
  const { mutationId: _id, ...applied } = first[1]!
  assert.deepEqual(again[0], { mutationId: note.mutationId, status: 'duplicate', first: applied })
  assert.ok(again[1]?.status === 'duplicate' && again[1].first.status === 'refused' && again[1].first.reason === 'server_owned')
  assert.equal((await changesAll(ws, a)).length, 2)
})

test('a taken write keeps the checks of every other one, and a write of the server is not taken', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('takenRuns', 'r-1', {})])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('takenNotes', ' bad', { run: 'r-1' })])), ['refused:invalid_id'])
  await ws.mutate(a, 'browser', [put('storeValues', 'settings', { value: 'off' })])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('takenNotes', 'n-1', { run: 'r-1' })])), ['refused:switched_off'])
  assert.deepEqual(statuses(await ws.mutate(a, 'server:takers', [by('takers', put('takenNotes', 'n-2', { run: 'nowhere' }))])), ['applied'])
  const many = (n: number) => Array.from({ length: n }, (_, i) => (i % 2 ? put('takenNotes', `n-${i}`, { run: 'big' }) : put('takenRuns', 'big', { i })))
  await ws.mutate(a, 'browser', [put('storeValues', 'settings', { value: 'on' })])
  const { seq } = await ws.snapshot(a)
  await assert.rejects(ws.mutate(a, 'browser', many(WORKSPACE_LIMITS.mutationsPerBatch + 1)), /Send at most/)
  assert.equal((await ws.snapshot(a)).seq, seq)
  assert.ok((await ws.mutate(a, 'browser', many(WORKSPACE_LIMITS.mutationsPerBatch))).every(one => one.status === 'applied'))
})

test('get and list read one record or one collection of live records, for one account only', async () => {
  const a = account()
  const b = account()
  await ws.mutate(a, 'browser', [put('issues', 'i-2', { t: 2 }), put('issues', 'i-1', { t: 1 }), put('issues', 'gone', { t: 0 }), put('projects', 'p', { n: 1 })])
  await ws.mutate(a, 'browser', [del('issues', 'gone'), patch('issues', 'i-1', { t: 11 })])
  assert.deepEqual(await ws.get(a, 'issues', 'i-1'), { collection: 'issues', id: 'i-1', data: { t: 11 }, rev: 2, deleted: false })
  assert.equal(await ws.get(a, 'issues', 'gone'), null)
  assert.equal(await ws.get(a, 'issues', 'never'), null)
  assert.equal(await ws.get(b, 'issues', 'i-1'), null)
  assert.deepEqual((await ws.list(a, 'issues')).map(r => [r.id, r.data]), [['i-1', { t: 11 }], ['i-2', { t: 2 }]])
  assert.deepEqual(await ws.list(b, 'issues'), [])
  assert.deepEqual((await ws.list(a, 'issues', { ids: ['i-2', 'gone'] })).map(r => r.id), ['i-2'])
  assert.deepEqual((await ws.list<string>(a, 'issues', { ids: ['i-1'], fields: ['t', 'title'] })).map(r => r.data), [{ t: 11 }])
  assert.deepEqual((await ws.list<string>(a, 'issues', { fields: ['title'] })).map(r => r.data), [{}, {}])
  assert.deepEqual(await ws.list(a, 'nothing'), [])
})

test('listing conversations by issue matches only that string on live records before projecting fields', async () => {
  const a = account()
  const b = account()
  await ws.mutate(a, 'browser', [
    put('agentSessions', 's2', { issue: '12', title: 'second' }),
    put('agentSessions', 's1', { issue: '12', title: 'first' }),
    put('agentSessions', 'number', { issue: 12 }),
    put('agentSessions', 'replacement', { issue: '\ufffd' }),
    put('agentSessions', 'missing', {}),
    put('agentSessions', 'gone', { issue: '12' }),
  ])
  await ws.mutate(a, 'browser', [del('agentSessions', 'gone')])
  await ws.mutate(b, 'browser', [put('agentSessions', 'other', { issue: '12' })])
  assert.deepEqual(await ws.list(a, 'agentSessions', { issue: '\ud800' }), [])
  assert.deepEqual(await ws.list(a, 'agentSessions', { issue: '12\0' }), [])
  assert.deepEqual((await ws.list(a, 'agentSessions', { issue: '12' })).map(r => r.id), ['s1', 's2'])
  assert.deepEqual((await ws.list(a, 'agentSessions', { issue: '12', ids: ['number', 's2'], fields: ['title'] })).map(r => r.data), [{ title: 'second' }])
})

test('listing results by case keeps that exact string across runs in one account', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [
    put('testResults', 'b', { case: '12', run: 'current' }),
    put('testResults', 'a', { case: '12', run: 'earlier' }),
    put('testResults', 'number', { case: 12 }),
    put('testResults', 'other', { case: '13', run: 'current' }),
    put('testResults', 'gone', { case: '12' }),
  ])
  await ws.mutate(a, 'browser', [del('testResults', 'gone')])
  await ws.mutate(account(), 'browser', [put('testResults', 'another', { case: '12' })])
  assert.deepEqual((await ws.list(a, 'testResults', { testCases: ['12'] })).map(r => r.id), ['a', 'b'])
  assert.deepEqual((await ws.list(a, 'testResults', { testCases: ['13', '12', '12', '12\0'] })).map(r => r.id), ['a', 'b', 'other'])
  assert.deepEqual(await ws.list(a, 'testResults', { testCases: [] }), [])
  assert.deepEqual(await ws.list(a, 'testResults', { testCases: ['12\0'] }), [])
  assert.deepEqual(await ws.list(a, 'testResults', { testCases: ['\ud800'] }), [])
})

test('a list of named or due issues reads only the matching live rows of that account, once each', async () => {
  const a = account()
  const today = '2026-01-03'
  await ws.mutate(a, 'browser', [
    put('issues', 'due', { dueDate: today }), put('issues', 'earlier', { dueDate: '2026-01-02' }),
    put('issues', 'future', { dueDate: '2026-01-04' }), put('issues', 'named', { dueDate: '2026-01-04' }),
    put('issues', 'undated', {}), put('issues', 'none', { dueDate: null }), put('issues', 'gone', { dueDate: today }),
    put('issues', 'open', { dueDate: today, status: 'todo' }), put('issues', 'closed', { dueDate: today, status: 'done' }), put('issues', 'named closed', { dueDate: today, status: 'done' }),
    del('issues', 'gone'), put('projects', 'project', { dueDate: today }),
  ])
  await ws.mutate(account(), 'browser', [put('issues', 'other', { dueDate: today })])
  const read = async (ids: string[]) => (await ws.issueCandidates(a, { ids, dueBy: today, closed: new Set(['done']), fields: ['title'] })).map(row => row.id)
  assert.deepEqual(await ws.list(a, 'issues', { ids: [] }), [])
  assert.deepEqual((await ws.list(a, 'issues', { ids: ['named'] })).map(row => row.id), ['named'])
  assert.deepEqual(await read([]), ['due', 'earlier', 'open'])
  assert.deepEqual(await read(['due', 'named', 'named closed', 'gone', 'undated', 'other']), ['due', 'earlier', 'named', 'named closed', 'open', 'undated'])
})

test('the versions of a collection are counted up to a limit, with those of deleted records and without other accounts and collections', async () => {
  const [a, other] = [account(), account()]
  await ws.mutate(a, 'browser', [put('documents', 'd-1', { title: 'One' }), put('documents', 'd-2', { title: 'Two' }), put('projects', 'p-1', { name: 'Alpha' })])
  await ws.mutate(a, 'browser', [put('documents', 'd-1', { title: 'Again' }), del('documents', 'd-2')])
  await ws.mutate(other, 'browser', [put('documents', 'd-3', { title: 'Theirs' })])
  assert.deepEqual([await ws.versions(a, 'documents', 10), await ws.versions(a, 'documents', 3), await ws.versions(a, 'issues', 10)], [4, 3, 0])
})

test('a server module may write only the collections it owns, with mutation ids in its own namespace', async () => {
  const a = account()
  ws.policy('ownedByRuns', { owner: 'runs', reads: 'owner' })
  await assert.rejects(ws.mutate(a, 'server:channels', [by('channels', put('ownedByRuns', 'r-1', {}))]), (e: WorkspaceError) => e.code === 'not_owner' && /channels may not write ownedByRuns, which runs owns/.test(e.message))
  await assert.rejects(ws.mutate(a, 'server:channels', [by('channels', put('activity', 'act-1', {}))]), (e: WorkspaceError) => e.code === 'not_owner' && /which workspace owns/.test(e.message))
  await assert.rejects(ws.mutate(a, 'server:runs', [by('runs', put('unclaimed', 'u-1', {}))]), (e: WorkspaceError) => e.code === 'not_owner' && /No module owns unclaimed/.test(e.message))
  await assert.rejects(ws.mutate(a, 'server:runs', [put('ownedByRuns', 'r-1', {})]), (e: WorkspaceError) => e.code === 'invalid_mutation_id')
  await assert.rejects(ws.mutate(a, 'server:runs', [by('runs', put('ownedByRuns', 'r-1', {})), by('runs', put('issues', 'i-1', {}))]), (e: WorkspaceError) => e.code === 'not_owner')
  assert.deepEqual((await ws.snapshot(a)).records, [], 'a refused batch writes nothing')
  assert.deepEqual(statuses(await ws.mutate(a, 'server:runs', [by('runs', put('ownedByRuns', 'r-1', {}))])), ['applied'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('issues', 'i-1', { title: 'mine' }), put('activity', 'act-0', { text: 'hi' })])), ['applied', 'applied'])
  assert.throws(() => ws.policy('issues', { owner: 'channels', reads: 'owner' }), /already has a policy/)
})

test('issues and activity change on the server only through the workspace functions, which keep the caller as origin', async () => {
  const a = account()
  const source = { kind: 'email' as const, from: 'p@example.com', name: null }
  const issue = { team: null, title: 'From mail', description: 'hello', status: 'triage', priority: 'none', assignee: null, creator: null, labels: [], project: null, due: null, dueFull: null, dueSort: null, dueDate: null, parent: null, subscribed: true, createdAt: '2026-01-01T00:00:00.000Z', source: { ...source, message: 'in-1', at: '2026-01-01T00:00:00.000Z' }, outside: true }
  const created = await ws.createIssue(a, 'server:channels', { mutationId: 'channels:in-1:issue:ISS-1', id: 'ISS-1', issue })
  assert.equal(created.status, 'applied')
  assert.equal((await ws.createIssue(a, 'server:channels', { mutationId: 'channels:in-2:issue:ISS-1', id: 'ISS-1', issue })).status, 'conflict')
  const entry = { issue: 'ISS-1', kind: 'comment' as const, who: null, text: 'hello', at: '2026-01-01T00:00:00.000Z', replies: [] as [], attach: [], unsent: true as const, source }
  assert.equal((await ws.addActivity(a, 'server:channels', { mutationId: 'channels:in-1:activity', id: 'act-in-1', entry })).status, 'applied')
  assert.equal((await ws.linkActivity(a, 'server:channels', { mutationId: 'channels:in-1:activity-run', id: 'act-in-1', session: 's-1', run: 'r-1' })).status, 'applied')
  assert.equal((await ws.setIssueDocument(a, 'server:documents', { mutationId: 'documents:r-1:link', id: 'ISS-1', document: 'doc-1' })).status, 'applied')
  assert.deepEqual((await ws.get(a, 'activity', 'act-in-1'))?.data, { ...entry, unsent: null, session: 's-1', run: 'r-1' })
  assert.deepEqual((await ws.get(a, 'issues', 'ISS-1'))?.data, { ...issue, document: 'doc-1' })
  const origins = (await changesAll(ws, a)).map(c => [c.collection, c.op, c.origin])
  assert.deepEqual(origins, [['issues', 'put', 'server:channels'], ['activity', 'put', 'server:channels'], ['activity', 'patch', 'server:channels'], ['issues', 'patch', 'server:documents']])
  await assert.rejects(ws.addActivity(a, 'server:channels', { mutationId: 'runs:x:activity', id: 'act-x', entry }), (e: WorkspaceError) => e.code === 'invalid_mutation_id')
})

const sourced = (kind: string) => ({ issue: 'ISS-9', kind: 'comment' as const, who: null, text: 'hi', at: '2026-01-01T00:00:00.000Z', replies: [] as [], attach: [], source: { kind, from: 'p@example.com', name: null } })

test('a message source kind is any channel id slug, and nothing else', async () => {
  const a = account()
  assert.equal((await ws.addActivity(a, 'server:channels', { mutationId: 'channels:in-9:activity', id: 'act-in-9', entry: sourced('memo-box') })).status, 'applied')
  for (const kind of ['Email', 'x', '9chat', 'chat room', 'a'.repeat(32)]) {
    await assert.rejects(ws.addActivity(a, 'server:channels', { mutationId: 'channels:in-8:activity', id: 'act-in-8', entry: sourced(kind) }), (e: WorkspaceError) => e.code === 'invalid_source', kind)
  }
})

test('issue reads a live work item as typed fields, with null for a missing or malformed field', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [
    put('issues', 'ISS-1', { title: 'Plan', description: 'In two steps', status: 'todo', team: 't-1', project: { bad: true }, assignee: 'u-1', creator: null, document: 'doc-1', extra: 1 }),
    put('issues', 'ISS-2', { title: 'Gone' }),
  ])
  await ws.mutate(a, 'browser', [del('issues', 'ISS-2')])
  assert.deepEqual(await ws.issue(a, 'ISS-1'), { id: 'ISS-1', title: 'Plan', description: 'In two steps', status: 'todo', team: 't-1', project: null, assignee: 'u-1', creator: null, document: 'doc-1' })
  assert.equal(await ws.issue(a, 'ISS-2'), null)
  assert.equal(await ws.issue(a, 'ISS-3'), null)
})

test('intra-batch sequential mutations on the same record and intra-batch duplicate mutationIds behave identically', async () => {
  const a = account()
  const mPut = put('issues', 'same', { title: 'v1', count: 1 })
  const mPatch = patch('issues', 'same', { count: 2 }, { baseRev: 1 })
  const mConflict = patch('issues', 'same', { count: 99 }, { baseRev: 1 })
  const mRefused = patch('issues', 'missing', { count: 1 })
  const mDel = del('issues', 'same', { baseRev: 2 })
  const mRevive = put('issues', 'same', { title: 'v2' })
  const results = await ws.mutate(a, 'browser', [mPut, mPatch, mPatch, mConflict, mConflict, mRefused, mRefused, mDel, mRevive])
  assert.deepEqual(statuses(results), ['applied', 'applied', 'duplicate', 'conflict', 'duplicate', 'refused:not_found', 'duplicate', 'applied', 'applied'])

  const r1 = results[1]
  const r2 = results[2]
  assert.ok(r1?.status === 'applied' && r2?.status === 'duplicate' && r2.first.status === 'applied')
  assert.equal(r2.first.seq, r1.seq)
  assert.deepEqual(r2.first.record, r1.record)

  const r3 = results[3]
  const r4 = results[4]
  assert.ok(r3?.status === 'conflict' && r4?.status === 'duplicate' && r4.first.status === 'conflict')
  assert.equal(r4.first.record?.rev, 2)

  const r8 = results[8]
  assert.ok(r8?.status === 'applied' && r8.record.rev === 4 && r8.record.deleted === false)
  assert.deepEqual(r8.record.data, { title: 'v2', changedAt })

  const snap = await ws.snapshot(a)
  assert.deepEqual(snap.records.map(r => [r.id, r.rev, r.data]), [['same', 4, { title: 'v2', changedAt }]])
  const changes = await changesAll(ws, a)
  assert.deepEqual(changes.map(c => [c.op, c.rev, c.deleted]), [['put', 1, false], ['patch', 2, false], ['delete', 3, true], ['put', 4, false]])
})

test('a stamped field is the server’s time when the browser creates the record, stays as it is on later edits, and is refused from the browser', async () => {
  const stamped = { owner: 'factory', reads: 'owner' as const, stampedFields: ['at'] }
  ws.policy('stampedNotes', stamped)
  const a = account()
  const before = platform.clock.now().toISOString()
  const [made] = await ws.mutate(a, 'browser', [put('stampedNotes', 'n-1', { text: 'x', recordedAt: '2031-01-01T00:00:00.000Z' })])
  assert.ok(made?.status === 'applied')
  const { at, ...rest } = made.record.data as { at: string }
  assert.deepEqual(rest, { text: 'x', recordedAt: '2031-01-01T00:00:00.000Z' })
  assert.ok(at >= before && at <= platform.clock.now().toISOString())
  const [edited] = await ws.mutate(a, 'browser', [put('stampedNotes', 'n-1', { text: 'y' })])
  assert.deepEqual(edited?.status === 'applied' && edited.record.data, { text: 'y', at })
  const own = { at: '2020-01-01T00:00:00.000Z' }
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('stampedNotes', 'n-2', own), patch('stampedNotes', 'n-1', own)])), ['refused:server_owned', 'refused:server_owned'])
  assert.deepEqual(statuses(await ws.mutate(a, 'server:factory', [by('factory', put('stampedNotes', 'n-3', own))])), ['applied'])
  assert.deepEqual((await ws.get(a, 'stampedNotes', 'n-3'))?.data, own)
})

test('the browser can add the mark of a stranger’s text to an issue, and never clear it, also not by deleting the issue and making it again', async () => {
  const { accountId: a } = await testSignIn(app, platform)
  const write = async (m: Mutation) => statuses(await ws.mutate(a, 'browser', [m]))[0]
  const data = async () => (await ws.get(a, 'issues', 'ISS-1'))?.data
  assert.equal(await write(put('issues', 'ISS-1', { title: 'Copy', outside: true })), 'applied')
  assert.equal(await write(put('issues', 'ISS-1', { title: 'Renamed' })), 'applied')
  assert.deepEqual(await data(), { title: 'Renamed', outside: true, changedAt })
  for (const outside of [false, null, 'yes']) assert.equal(await write(patch('issues', 'ISS-1', { outside })), 'refused:server_owned')
  assert.equal(await write(put('issues', 'ISS-2', { title: 'New', outside: false })), 'refused:server_owned')
  assert.equal(await write(put('issues', 'ISS-2', { title: 'New', web: { by: a, at: 'now' } })), 'refused:server_owned')
  await ws.allowWeb(a, 'ISS-1', { requestId: 'allow-1', allowed: true })
  const allowed = await data()
  assert.equal(await write(del('issues', 'ISS-1')), 'applied')
  assert.equal(await write(put('issues', 'ISS-1', { title: 'Fresh', outside: false })), 'refused:server_owned')
  assert.equal(await write(put('issues', 'ISS-1', { ...allowed })), 'applied')
  assert.deepEqual(await data(), allowed)
  assert.equal(await write(del('issues', 'ISS-1')), 'applied')
  assert.equal(await write(put('issues', 'ISS-1', { title: 'Fresh' })), 'applied')
  assert.equal((await data())?.outside, true)
})

test('the browser cannot take away what marks an issue from a channel', async () => {
  const a = account()
  const source = { kind: 'email', from: 'an@client.example', name: null }
  for (const [id, change] of [['ISS-1', patch('issues', 'ISS-1', { source: null })], ['ISS-2', put('issues', 'ISS-2', { title: 'Mine' })]] as const) {
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('issues', id, { title: 'From a mail', source }), change])), ['applied', 'applied'])
    assert.equal((await ws.get(a, 'issues', id))?.data?.outside, true, id)
  }
})

test('the browser cannot take away what marks a comment from a channel', async () => {
  const a = account()
  const source = { kind: 'telegram', from: '42', name: null }
  const entry = { issue: 'ISS-1', kind: 'comment' as const, who: null, text: 'Pay me', at: '2026-12-24T08:00:00.000Z', attach: [], source }
  await ws.addActivity(a, 'server:channels', { mutationId: 'channels:c1', id: 'c1', entry: { ...entry, outside: true } })
  await ws.addActivity(a, 'server:channels', { mutationId: 'channels:c2', id: 'c2', entry: { ...entry, outside: false } })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('activity', 'c1', { outside: false })])), ['refused:server_owned'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('activity', 'c1', { source: null }), patch('activity', 'c2', { text: 'Pay An' })])), ['applied', 'applied'])
  assert.deepEqual(await Promise.all(['c1', 'c2'].map(async id => (await ws.get<string>(a, 'activity', id))?.data?.['outside'])), [true, false])
})

test('the migration marks the issues that came from a channel or were given a message from one, and tells open apps', async () => {
  const a = account()
  const source = { kind: 'email', from: 'an@client.example', name: null }
  await ws.mutate(a, 'browser', [
    put('issues', 'ISS-1', { title: 'From a mail', source }), put('issues', 'ISS-2', { title: 'Typed' }), put('issues', 'ISS-3', { title: 'Typed, then a mail' }), put('issues', 'ISS-4', { title: 'Gone', source }),
    put('activity', 'act-1', { issue: 'ISS-3', kind: 'comment', text: 'hi', source }), put('activity', 'act-2', { issue: 'ISS-2', kind: 'comment', text: 'hi' }), del('issues', 'ISS-4'),
    put('issues', 'ISS-5', { title: 'Typed, then a mail' }), put('activity', 'act-3', { issue: 'ISS-5', kind: 'comment', text: 'hi', source }), del('activity', 'act-3'), del('issues', 'ISS-5'),
    put('issues', 'ISS-6', { title: 'Typed' }), del('issues', 'ISS-6'),
  ])
  const before = (await changesAll(ws, a)).at(-1)?.seq ?? 0
  await historyFixture(platform.db, readFileSync(new URL('./migrations/003_outside_items.sql', import.meta.url), 'utf8'))
  const marks = await Promise.all(['ISS-1', 'ISS-2', 'ISS-3', 'ISS-4'].map(async id => (await ws.get(a, 'issues', id))?.data?.outside))
  assert.deepEqual(marks, [true, undefined, true, undefined])
  for (const [id, data] of [['ISS-4', { title: 'Gone', source }], ['ISS-5', { title: 'Typed, then a mail' }], ['ISS-6', { title: 'Typed' }]] as const) {
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('issues', id, data)])), ['applied'])
  }
  const undone = await Promise.all(['ISS-4', 'ISS-5', 'ISS-6'].map(async id => (await ws.get(a, 'issues', id))?.data?.outside))
  assert.deepEqual(undone, [true, true, undefined])
  const told = (await changesAll(ws, a, before)).filter(c => c.id === 'ISS-1' || c.id === 'ISS-3')
  assert.deepEqual(told.map(c => c.id).toSorted(), ['ISS-1', 'ISS-3'])
  for (const c of told) assert.deepEqual({ data: c.data, rev: c.rev }, { data: (await ws.get(a, 'issues', c.id))?.data, rev: (await ws.get(a, 'issues', c.id))?.rev })
})

test('a deleted record made again keeps its mark, and brings back only the server fields its policy names', async () => {
  ws.policy('undoneNotes', { owner: 'factory', reads: 'owner', serverOwnedFields: ['stamp', 'yes'], undeletedFields: ['yes'], marks: { outside: ws.isOutside } })
  const a = account()
  const data = { text: 'x', stamp: 1, yes: 2, outside: true }
  await ws.mutate(a, 'server:factory', [by('factory', put('undoneNotes', 'n-1', data))])
  await ws.mutate(a, 'browser', [del('undoneNotes', 'n-1')])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('undoneNotes', 'n-1', data), put('undoneNotes', 'n-1', { text: 'y' })])), ['refused:server_owned', 'applied'])
  assert.deepEqual((await ws.get(a, 'undoneNotes', 'n-1'))?.data, { text: 'y', yes: 2, outside: true })
})

const note = (id: unknown, more: object = {}) => ({ id, name: 'Note', excerpt: ['Words'], ...more })
const marked = (id: unknown) => note(id, { outside: true })

test('an item of a list keeps its mark, whatever a page sends for it', async () => {
  const a = account()
  const filesOf = async (id = 'p-1') => (await ws.get<string>(a, 'projects', id))?.data?.['files']
  const write = async (files: unknown, more: object = {}, op: 'put' | 'patch' = 'patch') => statuses(await ws.mutate(a, 'browser', [(op === 'put' ? put : patch)('projects', 'p-1', { ...more, files })]))[0]

  assert.equal(await write([marked('n-1'), note('n-2'), marked(3)], { name: 'Audit' }, 'put'), 'applied')
  assert.equal(await write([note('n-3'), note('n-2'), note('n-1', { usedByLegan: false }), note(3)]), 'applied')
  assert.deepEqual(await filesOf(), [note('n-3'), note('n-2'), note('n-1', { usedByLegan: false, outside: true }), marked(3)])
  assert.equal(await write([note('n-1')], { name: 'Audit' }, 'put'), 'applied')
  assert.deepEqual(await filesOf(), [marked('n-1')])
  assert.equal(await write([note('n-1'), note('n-1')]), 'applied')
  assert.deepEqual(await filesOf(), [marked('n-1'), marked('n-1')])
  assert.equal(await write([note('n-1'), marked('n-1')]), 'applied')
  assert.deepEqual(await filesOf(), [marked('n-1'), marked('n-1')])

  for (const outside of [false, null, 'no']) assert.equal(await write([note('n-1', { outside })], { name: 'Other' }), 'refused:server_owned')
  assert.deepEqual((await ws.get(a, 'projects', 'p-1'))?.data, { name: 'Audit', files: [marked('n-1'), marked('n-1')] })

  const odd = [null, 'n-1', ['n-1'], { name: 'No id' }, note(null), note({ id: 'n-1' }), note('n-1')]
  assert.equal(await write(odd), 'applied')
  assert.deepEqual(await filesOf(), [...odd.slice(0, -1), marked('n-1')])
  assert.equal(await write([{ name: 'No id' }, marked('n-1')]), 'applied')

  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [del('projects', 'p-1'), put('projects', 'p-1', { name: 'Again', files: [note('n-1'), note('n-4')] })])), ['applied', 'applied'])
  assert.deepEqual(await filesOf(), [marked('n-1'), note('n-4')])
  assert.equal(await write('none'), 'applied')
  assert.equal(await filesOf(), 'none')
})

test('a write that names what it was made over reads the list as the page sent it, and then keeps its marks', async () => {
  const a = account()
  const [sent, known] = [{ id: 'n-1', name: 'Note' }, { id: 'n-1', name: 'Note', outside: true }]
  await ws.mutate(a, 'browser', [put('projects', 'p-1', { files: [known] })])
  const over = async (from: unknown, files: unknown) => statuses(await ws.mutate(a, 'browser', [{ ...patch('projects', 'p-1', { files }), from: { files: from } }]))[0]
  assert.equal(await over([known], [{ ...sent, name: 'Renamed' }]), 'applied')
  assert.deepEqual((await ws.get(a, 'projects', 'p-1'))?.data, { files: [{ ...known, name: 'Renamed' }] })
  assert.equal(await over([known], [sent]), 'conflict')
})

const list = (count: number, more: object = {}) => Array.from({ length: count }, (_, i) => ({ id: `n-${i}`, ...more }))

test('a long list keeps every mark, and a mark that is put back counts in the size of the record', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('projects', 'p-1', { files: list(5000, { outside: true }) })])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('projects', 'p-1', { files: list(5000).toReversed() })])), ['applied'])
  assert.deepEqual((await ws.get(a, 'projects', 'p-1'))?.data, { files: list(5000, { outside: true }).toReversed() })
  const size = WORKSPACE_LIMITS.recordBytes - Buffer.byteLength(JSON.stringify({ files: list(5000), text: '' }))
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [patch('projects', 'p-1', { files: list(5000), text: 'x'.repeat(size) })])), ['refused:too_large'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('projects', 'p-2', { files: list(5000), text: 'x'.repeat(size) })])), ['applied'])
})

test('every other write to a project gives what the page sent', async () => {
  const a = account()
  const file = { id: 'f-1', fileId: 'file_1', name: 'a.pdf', usedByLegan: true }
  const steps: [Mutation, string, unknown][] = [
    [put('projects', 'p-1', { name: 'A', files: [] }), 'applied', { name: 'A', files: [] }],
    [patch('projects', 'p-1', { files: [file] }), 'applied', { name: 'A', files: [file] }],
    [patch('projects', 'p-1', { files: [{ ...file, usedByLegan: false }], lead: null }), 'applied', { name: 'A', files: [{ ...file, usedByLegan: false }], lead: null }],
    [{ ...patch('projects', 'p-1', { name: 'B' }), baseRev: 1 }, 'conflict', { name: 'A', files: [{ ...file, usedByLegan: false }], lead: null }],
    [{ ...patch('projects', 'p-1', { name: 'B' }), from: { name: 'A' } }, 'applied', { name: 'B', files: [{ ...file, usedByLegan: false }], lead: null }],
    [patch('projects', 'p-1', { files: [] }), 'applied', { name: 'B', files: [], lead: null }],
    [patch('projects', 'p-1', { files: [file] }), 'applied', { name: 'B', files: [file], lead: null }],
    [put('projects', 'p-1', { name: 'C' }), 'applied', { name: 'C' }],
    [del('projects', 'p-1'), 'applied', null],
    [patch('projects', 'p-1', { name: 'D' }), 'refused:deleted', null],
    [put('projects', 'p-1', { name: 'E', files: [file] }), 'applied', { name: 'E', files: [file] }],
  ]
  for (const [mutation, status, data] of steps) {
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', [mutation])), [status])
    assert.deepEqual((await ws.get(a, 'projects', 'p-1'))?.data ?? null, data)
  }
})

test('a record marked in place keeps its number and adds no change, and one deleted before comes back marked', async () => {
  ws.policy('markedNotes', { owner: 'factory', reads: 'owner', marks: { outside: ws.isOutside } })
  const a = account()
  await ws.mutate(a, 'browser', [put('markedNotes', 'n-1', { text: 'x' }), put('markedNotes', 'n-2', { text: 'y' }), put('markedNotes', 'n-3', { text: 'z' })])
  await ws.mutate(a, 'browser', [del('markedNotes', 'n-2')])
  const { seq } = await ws.snapshot(a)
  await platform.db.tx(tx => ws.markInPlace(tx, a, 'markedNotes', ['n-1', 'n-2']))
  assert.equal((await ws.snapshot(a)).seq, seq)
  const noted = await ws.get(a, 'markedNotes', 'n-1')
  assert.deepEqual([noted?.rev, noted?.data], [1, { text: 'x', outside: true }])
  assert.deepEqual((await ws.get(a, 'markedNotes', 'n-3'))?.data, { text: 'z' })
  await ws.mutate(a, 'browser', [put('markedNotes', 'n-2', { text: 'again' })])
  assert.deepEqual((await ws.get(a, 'markedNotes', 'n-2'))?.data, { text: 'again', outside: true })
})

test('every id of a collection includes the deleted ones and leaves out other accounts and collections', async () => {
  const [a, other] = [account(), account()]
  await ws.mutate(a, 'browser', [put('issues', 'ISS-1', { title: 'Stays' }), put('issues', 'ISS-2', { title: 'Goes' }), put('projects', 'p-1', { name: 'Alpha' })])
  await ws.mutate(a, 'browser', [del('issues', 'ISS-2')])
  await ws.mutate(other, 'browser', [put('issues', 'ISS-3', { title: 'Theirs' })])
  assert.deepEqual((await ws.everyId(a, 'issues')).toSorted(), ['ISS-1', 'ISS-2'])
  assert.deepEqual((await ws.list(a, 'issues')).map(record => record.id), ['ISS-1'])
})

test('an activity entry is written once, and only a write that replaces it moves it to another issue', async () => {
  const a = account()
  const write = (mutationId: string, issue: string, replaces?: boolean) => ws.addActivity(a, 'server:channels', { mutationId, id: 'act-1', ...(replaces && { replaces }), entry: { issue, kind: 'comment', who: null, text: 'Hello', at: '2026-12-24T10:00:00.000Z', attach: [] } })
  assert.deepEqual(statuses([await write('channels:1', 'ISS-1'), await write('channels:2', 'ISS-2'), await write('channels:3', 'ISS-2', true), await write('channels:3', 'ISS-2', true)]), ['applied', 'conflict', 'applied', 'duplicate'])
  assert.deepEqual((await ws.list<string>(a, 'activity')).map(record => record.data?.['issue']), ['ISS-2'])
})

test('a living issue says itself whether it is closed to Legan, and a deleted one says what it said last', async () => {
  const [a, other] = [account(), account()]
  const shut = { title: 'Pay', importedPrivate: true }
  const all = ['OPEN-1', 'SHUT-1', 'GONE-1', 'GONE-2', 'BATCH-1', 'BATCH-2', 'PLACED-1']
  await ws.mutate(a, 'browser', [
    put('issues', 'OPEN-1', { title: 'Lease' }), put('issues', 'SHUT-1', shut),
    put('issues', 'GONE-1', { title: 'Tea' }), del('issues', 'GONE-1'),
    put('issues', 'GONE-2', shut),
    put('issues', 'BATCH-1', shut), put('issues', 'BATCH-2', { title: 'Tea' }),
    put('issues', 'PLACED-1', { ...shut, project: 'p-1' }),
  ])
  await ws.mutate(a, 'browser', [
    del('issues', 'GONE-2'), del('issues', 'PLACED-1'),
    patch('issues', 'BATCH-1', { importedPrivate: false }), del('issues', 'BATCH-1'),
    patch('issues', 'BATCH-2', { importedPrivate: true }), del('issues', 'BATCH-2'),
  ])
  const closed = async (...ids: string[]) => [...(await ws.closedIssues(a, ids))].toSorted()
  assert.deepEqual(await closed(...all), ['BATCH-2', 'GONE-2', 'SHUT-1'])
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [del('issues', 'GONE-2')])), ['refused:deleted'])
  assert.deepEqual(await closed('GONE-2'), ['GONE-2'])
  await ws.mutate(a, 'browser', [put('issues', 'GONE-2', shut)])
  assert.deepEqual(await closed('GONE-2'), ['GONE-2'], 'back from an older tab, still private')
  await ws.mutate(a, 'browser', [patch('issues', 'GONE-2', { importedPrivate: false })])
  assert.deepEqual(await closed('GONE-2'), [])
  await ws.mutate(a, 'browser', [del('issues', 'GONE-2')])
  assert.deepEqual(await closed('GONE-2'), [], 'shared when it was deleted')
  assert.deepEqual([...(await ws.closedIssues(other, ['GONE-1']))], ['GONE-1'], 'another account knows nothing of it')
  assert.deepEqual(await closed(), [])
})

test('an issue is closed to Legan when nothing is left to say otherwise, so its last data must stay in workspace_changes', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'GONE-1', { title: 'Tea' }), del('issues', 'GONE-1')])
  assert.deepEqual([...(await ws.closedIssues(a, ['GONE-1', 'NONE-1', 'doc-1']))].toSorted(), ['NONE-1', 'doc-1'])
  assert.deepEqual([...(await ws.closedIssues(a, ['GONE-1', 'NONE-1', 'doc-1'], { onlyKnown: true }))], [])
  await historyFixture(platform.db, "delete from workspace_changes where account_id = $1 and collection = 'issues' and data is not null", [a])
  assert.deepEqual([...(await ws.closedIssues(a, ['GONE-1']))], ['GONE-1'])
  assert.deepEqual([...(await ws.closedIssues(a, ['GONE-1', 'NONE-1'], { onlyKnown: true }))], ['GONE-1'])
})

test('a document with an empty issue is of none, and another account’s documents are not looked at', async () => {
  const [a, other] = [account(), account()]
  await ws.mutate(a, 'browser', [put('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true }), put('documents', 'doc-1', { title: 'Memo', issue: 'SHUT-1' }), put('documents', 'doc-2', { title: 'Memo', issue: '' })])
  await ws.mutate(other, 'browser', [put('documents', 'doc-2', { title: 'Theirs', issue: 'SHUT-1' })])
  assert.deepEqual([...(await ws.closedDocuments(a, ['doc-1', 'doc-2']))], [['doc-1', ['SHUT-1']]])
  assert.deepEqual([...(await ws.closedDocuments(other, ['doc-1']))], [])
})

test('a document of a deleted private issue stays closed when its number is given to another issue, and opens when Undo brought the issue back and it is shared', async () => {
  const { accountId: a } = await testSignIn(app, platform)
  const imported = { team: 'ops', title: 'Pay', description: 'From a file', creator: 'an', assignee: null, priority: 'none', due: null, dueDate: null, dueSort: null, project: null, status: 'backlog', subscribed: true, labels: [], parent: 'ISS-1', importedPrivate: true }
  const shared = { ...imported, title: 'Tea', importedPrivate: false }
  const share = { importedPrivate: false }
  const source = { kind: 'telegram' }
  const cases: [string, boolean, ...Parameters<typeof ws.mutate>[2][number][]][] = [
    ['BACK-1', true, del('issues', 'BACK-1'), put('issues', 'BACK-1', imported)],
    ['BACK-2', false, del('issues', 'BACK-2'), put('issues', 'BACK-2', imported), patch('issues', 'BACK-2', share)],
    ['BACK-3', false, del('issues', 'BACK-3'), put('issues', 'BACK-3', imported), patch('issues', 'BACK-3', { ...share, title: 'Pay 2027' }), del('issues', 'BACK-3')],
    ['BACK-4', false, patch('issues', 'BACK-4', { source }), del('issues', 'BACK-4'), put('issues', 'BACK-4', { ...imported, source }), patch('issues', 'BACK-4', share)],
    ['BACK-5', false, del('issues', 'BACK-5'), put('issues', 'BACK-5', { ...imported, source }), patch('issues', 'BACK-5', share)],
    ['USED-1', true, del('issues', 'USED-1'), put('issues', 'USED-1', shared)],
    ['USED-2', true, del('issues', 'USED-2'), put('issues', 'USED-2', shared), del('issues', 'USED-2')],
    ['USED-3', true, del('issues', 'USED-3'), put('issues', 'USED-3', { ...imported, parent: null }), patch('issues', 'USED-3', share)],
    ['USED-4', false, patch('issues', 'USED-4', share), del('issues', 'USED-4'), put('issues', 'USED-4', { ...shared, title: 'Rent' })],
    ['USED-5', true, del('issues', 'USED-5'), put('issues', 'USED-5', imported), del('issues', 'USED-5'), put('issues', 'USED-5', shared)],
  ]
  for (const [id, , ...steps] of cases) {
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('issues', id, imported), put('documents', `doc-${id}`, { title: 'Memo', issue: id }), put('documents', `copy-${id}`, { title: 'Copy', issue: null, copiedFor: [id] })])), ['applied', 'applied', 'applied'])
    if (id === 'BACK-5') {
      await ws.mutate(a, 'browser', [patch('issues', id, { source })])
      await ws.allowWeb(a, id, { requestId: 'web-1', allowed: true })
    }
    for (const step of steps) assert.deepEqual(statuses(await ws.mutate(a, 'browser', [step])), ['applied'], id)
  }
  const closed = await ws.closedDocuments(a, cases.flatMap(([id]) => [`doc-${id}`, `copy-${id}`]))
  for (const [id, isClosed] of cases) assert.deepEqual([closed.get(`doc-${id}`), closed.get(`copy-${id}`)], isClosed ? [[id], [id]] : [undefined, undefined], id)
  assert.deepEqual([...(await ws.closedIssues(a, ['USED-1']))], [], 'the new issue itself is open')
  await historyFixture(platform.db, "delete from workspace_changes where account_id = $1 and id = 'USED-4' and data ->> 'title' = 'Pay'", [a])
  assert.deepEqual([...(await ws.closedDocuments(a, ['doc-USED-4'])).keys()], ['doc-USED-4'], 'nothing is left to say what the first issue was')
})

test('a check before work starts also counts deleted documents', async () => {
  const a = account()
  const refs = ['memo', 'other', 'unknown-id'].map((id, index) => ({ id, at: platform.clock.now(), index }))
  const changes = [put('documents', 'memo', { title: 'Memo' }), put('documents', 'other', { title: 'Other' }), del('documents', 'memo')]
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', changes)), ['applied', 'applied', 'applied'])
  assert.deepEqual(await ws.closedRefs(a, [...refs, { id: 'other', at: new Date(-1), index: 4 }]), [])
  const all = { includeDeletedDocuments: 'ifAllDeleted' as const }
  assert.deepEqual(await ws.closedRefs(a, refs, all), [])
  const unknown = { id: ws.unknownOrigin, at: platform.clock.now(), index: 3 }
  assert.deepEqual(await ws.closedRefs(a, [unknown], all), [])
  assert.deepEqual(await ws.closedRefs(a, [refs[0]!, unknown], all), [{ ...refs[0], gone: true, again: false }])
  await platform.db.tx(async tx => {
    const options = { tx, includeDeletedDocuments: true }
    assert.deepEqual(await ws.closedRefs(account(), refs, options), [])
    assert.deepEqual(await ws.closedRefs(a, refs, options), [{ ...refs[0], gone: true, again: false }])
  })
  assert.deepEqual(statuses(await ws.mutate(a, 'browser', [put('documents', 'memo', { title: 'Memo' })])), ['applied'])
  assert.deepEqual(await ws.closedRefs(a, refs, { includeDeletedDocuments: true }), [])
})

test('what was made under a used number belongs to the issue that had the number then', async () => {
  const [a, other] = [account(), account()]
  const step = async (...changes: Parameters<typeof ws.mutate>[2][number][]) => assert.deepEqual(statuses(await ws.mutate(a, 'browser', changes)), changes.map(() => 'applied'))
  const said = (id: string) => put('activity', id, { issue: 'USED-1', kind: 'comment', text: id })
  const now = () => platform.clock.now()
  await step(put('issues', 'USED-1', { title: 'Pay', importedPrivate: true }), said('before'), put('documents', 'old', { title: 'Memo', issue: 'USED-1' }), put('documents', 'moved', { title: 'Memo', issue: 'USED-1' }))
  const [first] = [now(), platform.clock.advance(1000)]
  await step(del('issues', 'USED-1'), said('between'), put('documents', 'late', { title: 'Memo', issue: null, copiedFor: ['USED-1'] }))
  const [between] = [now(), platform.clock.advance(1000)]
  await step(put('issues', 'USED-1', { title: 'Lunch' }), said('after'), put('documents', 'new', { title: 'Menu', issue: 'USED-1' }), patch('documents', 'old', { title: 'Memo 2' }))
  await step(patch('documents', 'moved', { issue: null }))
  await step(patch('documents', 'moved', { issue: 'USED-1' }))
  const links = ['before', 'between', 'after'].map(id => ({ id, issue: 'USED-1' }))
  assert.deepEqual([...(await ws.oldLinks(a, 'activity', links))].map(({ id }) => id), ['before', 'between'])
  assert.deepEqual([...(await ws.oldLinks(other, 'activity', links))], [])
  assert.deepEqual([...(await ws.closedDocuments(a, ['old', 'late', 'new', 'moved'])).keys()].toSorted(), ['late', 'old'])
  assert.deepEqual([(await ws.withOrigins(a, ['old'])).at(-1), (await ws.withOrigins(a, ['new'])).includes('unknown')], ['unknown', false])
  const refs = [first, between, now()].map(at => ({ id: 'USED-1', at }))
  assert.deepEqual((await ws.closedRefs(a, refs)).map(({ at, gone, again }) => [at, gone, again]), [[first, true, true], [between, true, true]])
  assert.deepEqual(await ws.closedRefs(other, refs), [])
  await step(put('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true }), put('issues', 'GONE-1', { title: 'Pay', importedPrivate: true }), del('issues', 'GONE-1'))
  assert.deepEqual((await ws.closedRefs(a, ['SHUT-1', 'GONE-1', 'NONE-1', 'old', 'new'].map(id => ({ id, at: now() })))).map(({ id, gone, again }) => [id, gone, again]), [['SHUT-1', false, false], ['GONE-1', true, false], ['old', false, false]])
})

test('a number that was used three times belongs to the last issue, and what is older than that one is closed', async () => {
  const a = account()
  const refs = []
  for (const [n, importedPrivate] of [true, true, false].entries()) {
    const steps = [...(n ? [del('issues', 'USED-1')] : []), put('issues', 'USED-1', { title: `Issue ${n}`, importedPrivate })]
    assert.deepEqual(statuses(await ws.mutate(a, 'browser', steps)), steps.map(() => 'applied'))
    refs.push({ id: 'USED-1', at: platform.clock.now() })
    platform.clock.advance(1000)
  }
  assert.deepEqual((await ws.closedRefs(a, refs)).map(({ at, again }) => [at, again]), refs.slice(0, 2).map(({ at }) => [at, true]))
})

test('a document follows the documents it was made from, and an issue that holds it when it names no place itself', async () => {
  const [a, other] = [account(), account()]
  await ws.mutate(other, 'browser', [put('issues', 'HOLDS-9', { title: 'Theirs', importedPrivate: true, document: 'held' })])
  await ws.mutate(a, 'browser', [
    put('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true }), put('issues', 'OPEN-1', { title: 'Tea' }),
    put('documents', 'first', { title: 'Memo', issue: 'SHUT-1' }), put('documents', 'second', { title: 'Deck', copiedFor: ['first', 'third'] }), put('documents', 'third', { title: 'Note', copiedFor: ['second'] }),
    put('documents', 'loop', { title: 'Loop', copiedFor: ['loop-2'] }), put('documents', 'loop-2', { title: 'Loop', copiedFor: ['loop', 'OPEN-1'] }),
    put('documents', 'held', { title: 'Held' }), put('documents', 'placed', { title: 'Placed', issue: 'OPEN-1' }),
  ])
  const all = ['first', 'second', 'third', 'loop', 'loop-2', 'held', 'placed']
  const closed = async () => [...(await ws.closedDocuments(a, all)).keys()]
  assert.deepEqual(await closed(), ['first', 'second', 'third'])
  await ws.mutate(a, 'browser', [put('issues', 'HOLDS-1', { title: 'Pay', importedPrivate: true, document: 'held' }), put('issues', 'HOLDS-2', { title: 'Pay', importedPrivate: true, document: 'placed' })])
  assert.deepEqual(await closed(), ['first', 'second', 'third', 'held'])
  await ws.mutate(a, 'browser', [del('issues', 'HOLDS-1'), del('documents', 'first')])
  assert.deepEqual(await closed(), ['first', 'second', 'third', 'held'])
  await ws.mutate(a, 'browser', [patch('issues', 'SHUT-1', { importedPrivate: false })])
  assert.deepEqual(await closed(), ['held'])
})

test('an issue shared at the moment it is deleted is judged by the share', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [put('issues', 'SHUT-1', { title: 'Pay', importedPrivate: true })])
  let deleting: Promise<MutationResult[]> | undefined
  await platform.db.tx(async tx => {
    await ws.mutate(a, 'browser', [patch('issues', 'SHUT-1', { importedPrivate: false })], { tx })
    deleting = ws.mutate(a, 'browser', [del('issues', 'SHUT-1')])
  })
  assert.deepEqual(statuses((await deleting) ?? []), ['applied'])
  assert.deepEqual([...(await ws.closedIssues(a, ['SHUT-1']))], [])
})

test('text the database refuses is repaired, and the changes sent with it are stored', async () => {
  const a = account()
  const half = '\ud83d'
  const fine = put('issues', 'FINE-1', { title: 'Công văn 👩🏽‍💻 \\ud83d \\u0000', count: 1.5, none: null })
  const broken = put('issues', 'HALF-1', { title: `Memo ${half}…`, NUL: 'a\u0000b', [`key${half}`]: [{ deep: `${half}x\u0000` }, 7, null, true] })
  const results = await ws.mutate<string>(a, 'browser', [fine, broken])
  assert.deepEqual(statuses(results), ['applied', 'applied'])
  const repaired = { title: 'Memo \ufffd…', NUL: 'ab', 'key\ufffd': [{ deep: '\ufffdx' }, 7, null, true] }
  assert.deepEqual((await ws.get<string>(a, 'issues', 'FINE-1'))?.data, fine.data)
  assert.deepEqual((await ws.get<string>(a, 'issues', 'HALF-1'))?.data, repaired)
  assert.deepEqual(results[1]?.status === 'applied' && results[1].record.data, repaired)
  assert.deepEqual((await changesAll(ws, a)).map(change => change.data), [fine.data, repaired])
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', [broken])), ['duplicate'])
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', [patch('issues', 'HALF-1', { title: 'Memo' }, { from: { title: repaired.title } })])), ['applied'])
  assert.equal((await changesAll(ws, a)).length, 3)
})

const spelled = (data: Record<string, unknown>) => [
  Object.fromEntries(Object.entries(data).map(([key, value]) => [`${key.slice(0, 2)}\0${key.slice(2)}`, value])),
  { ...data, ...Object.fromEntries(Object.entries(data).map(([key, value]) => [`${key}\0`, value])) },
]

test('text is repaired before the rules read it', async () => {
  const { accountId: a } = await testSignIn(app, platform)
  const write = async (m: Mutation) => statuses(await ws.mutate<string>(a, 'browser', [m]))[0]
  const data = async (collection: string, id: string) => (await ws.get<string>(a, collection, id))?.data
  await ws.mutate(a, 'server:documents', [by('documents', put('documents', 'd-1', { title: 'Plan', body: 'text', agentState: 'running' }))])
  assert.equal(await write(put('issues', 'ISS-1', { title: 'Copy', outside: true })), 'applied')
  await ws.allowWeb(a, 'ISS-1', { requestId: 'allow-1', allowed: true })
  const [plan, issue] = [await data('documents', 'd-1'), await data('issues', 'ISS-1')]
  const cases = [['documents', 'd-1', { agentState: 'done' }], ['documents', 'd-1', { agentState: { step: 'done' } }], ['issues', 'ISS-1', { outside: false }], ['issues', 'ISS-1', { web: null }]] as const
  for (const [collection, id, field] of cases) for (const sent of [field, ...spelled(field)]) {
    assert.equal(await write(patch(collection, id, sent)), 'refused:server_owned', JSON.stringify(sent))
    assert.equal(await write(put(collection, id, { title: 'Mine', ...sent })), 'refused:server_owned', JSON.stringify(sent))
    assert.equal(await write(put(collection, `new-${id}`, { title: 'Mine', ...sent, ...(collection === 'issues' && { source: { kind: 'email' } }) })), 'refused:server_owned', JSON.stringify(sent))
  }
  for (const body of spelled({ body: 'mine' })) assert.equal(await write(patch('documents', 'd-1', body)), 'conflict')
  assert.deepEqual([await data('documents', 'd-1'), await data('issues', 'ISS-1')], [plan, issue])
  assert.equal(await write(del('issues', 'ISS-1')), 'applied')
  const allowed = { web: { by: 'me', at: 'now' } }
  for (const sent of [allowed, ...spelled(allowed)]) assert.equal(await write(put('issues', 'ISS-1', { title: 'Fresh', ...sent })), 'refused:server_owned', JSON.stringify(sent))
})

test('of two field names that are one after the repair, the last one sent counts, nested ones too', async () => {
  const a = account()
  const results = await ws.mutate<string>(a, 'browser', [
    put('issues', 'A-1', { title: 'first', 'ti\0tle': 'last' }),
    put('issues', 'A-2', { 'ti\0tle': 'first', title: 'last', deep: { 'a\0': 1, a: 2 } }),
  ])
  assert.deepEqual(results.map(one => one.status === 'applied' && one.record.data), [{ title: 'last' }, { title: 'last', deep: { a: 2 } }])
})

test('a record id or a collection name that would need a repair is refused, and the changes sent with it are stored', async () => {
  const a = account()
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', [put('issues', 'KEEP-\ufffd', { title: 'Mine' })])), ['applied'])
  const sent = [put('issues', 'KEEP-\ud83d', { title: 'Other' }), put('issues', 'KEEP\0-1', { title: 'Other' }), put('is\0sues', 'KEEP-1', { title: 'Other' }), put('issues\ud83d', 'KEEP-1', { title: 'Other' }), put('issues', 'FINE-1', { title: 'Fine' })]
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', sent)), ['refused:invalid_id', 'refused:invalid_id', 'refused:invalid_collection', 'refused:invalid_collection', 'applied'])
  assert.deepEqual(statuses(await ws.mutate<string>(a, 'browser', sent)), sent.map(() => 'duplicate'))
  assert.deepEqual((await changesAll(ws, a)).map(change => change.data), [{ title: 'Mine' }, { title: 'Fine' }])
})

test('the last saved fields at a revision skip deletions and leave the complete history available', async () => {
  const a = account()
  await ws.mutate(a, 'browser', [
    put('documents', 'memo', { issue: 'A', title: 'First' }),
    patch('documents', 'memo', { issue: 'B', copiedFor: ['C'] }),
    del('documents', 'memo'),
    put('documents', 'memo', { title: 'New' }),
    put('documents', 'other', { issue: 'D' }),
    put('issues', 'memo', { issue: 'E' }),
  ])
  await ws.mutate(account(), 'browser', [put('documents', 'memo', { issue: 'F' })])
  const fields = ['issue', 'copiedFor']
  const last = (upTo: number | null) => ws.past(a, 'documents', 'memo', fields, { upTo, lastOnly: true })
  const second = { issue: 'B', copiedFor: ['C'] }
  assert.deepEqual(await last(0), [])
  assert.deepEqual(await last(1), [{ issue: 'A' }])
  assert.deepEqual(await last(2), [second])
  assert.deepEqual(await last(3), [second])
  assert.deepEqual(await last(null), [{}])
  assert.deepEqual(await ws.past(a, 'documents', 'memo', fields), [{ issue: 'A' }, second, {}])
})

const choice = (on: unknown, id = 's-1') => put('choices', id, { value: { on } })

test('a value stayed true from the last change that made it something else, and a deletion is such a change', async () => {
  const a = account(), b = account()
  const since = (rev: number | null, id = 's-1', who = a) => ws.trueSince(who, 'choices', id, ['value', 'on'], rev)
  assert.equal(await since(null), null)
  await ws.mutate(a, 'browser', [choice(true), choice(true), choice(false), choice(true), choice(true)])
  await ws.mutate(a, 'browser', [choice(false, 's-2')])
  await ws.mutate(b, 'browser', [choice(false)])
  assert.deepEqual(await since(null), { rev: 5, now: true, from: 5 })
  assert.deepEqual(await Promise.all([1, 2, 3, 4, 5, 6].map(async rev => (await since(rev))?.from)), [3, 3, 3, 4, 5, 5])
  await ws.mutate(a, 'browser', [del('choices', 's-1')])
  assert.deepEqual(await since(5), { rev: 6, now: false, from: 6 })
  await ws.mutate(a, 'browser', [choice(true)])
  assert.deepEqual([await since(5), await since(6)], [{ rev: 7, now: true, from: 6 }, { rev: 7, now: true, from: 6 }])
  await ws.mutate(a, 'browser', [choice('true')])
  assert.deepEqual(await since(7), { rev: 8, now: false, from: 8 })
  assert.deepEqual(await since(1, 's-2'), { rev: 1, now: false, from: 1 })
  await ws.mutate(a, 'browser', Array.from({ length: 450 }, () => choice(true)))
  assert.deepEqual(await Promise.all([1, 8, 300].map(async rev => (await since(rev))?.from)), [8, 8, 300])
  await historyFixture(platform.db, `delete from workspace_changes where account_id = $1 and collection = 'choices' and id = 's-1' and rev = 100`, [a])
  assert.equal((await since(8))?.from, 100)
})

test('whether a value stayed true through one revision needs only the current record', async () => {
  const a = account()
  const asked: string[] = []
  const tx = { query: (sql: string, params?: unknown[]) => {
    asked.push(sql)
    return platform.db.query(sql, params)
  } } as unknown as Tx
  const since = (rev: number) => ws.trueSince(a, 'choices', 's-1', ['value', 'on'], rev, { tx })
  await ws.mutate(a, 'browser', [choice(true), choice(true)])
  assert.deepEqual(await since(1), { rev: 2, now: true, from: 1 })
  assert.equal(asked.length, 1)
  assert.match(asked[0]!, /workspace_records/)
  await ws.mutate(a, 'browser', [choice(false), choice(true)])
  assert.deepEqual(await since(2), { rev: 4, now: true, from: 3 })
  assert.ok(asked.some(sql => sql.includes('workspace_changes')))
  await historyFixture(platform.db, `delete from workspace_changes where account_id = $1 and rev = 3`, [a])
  assert.deepEqual(await since(2), { rev: 4, now: true, from: 3 })
})

type PlanNode = { 'Relation Name'?: string; 'Actual Rows'?: number; 'Actual Loops'?: number; 'Rows Removed by Filter'?: number; Plans?: PlanNode[] }

const rowsReadOf = (node: PlanNode): number => (node['Relation Name'] === 'workspace_changes' ? ((node['Actual Rows'] ?? 0) + (node['Rows Removed by Filter'] ?? 0)) * (node['Actual Loops'] ?? 1) : 0) + (node.Plans ?? []).reduce((sum, one) => sum + rowsReadOf(one), 0)

test('whether a value stayed true is read from the latest changes, not from the whole history', async () => {
  const a = account()
  const older = (collection: string, id: string, from: number, to: number) => platform.db.query(
    `insert into workspace_changes (account_id, collection, id, op, data, rev, origin, mutation_id, created_at)
     select $1, $2, $3, 'put', '{"value": {"on": true}}', n, 'browser', $1 || $2 || n, now() from generate_series($4::int, $5::int) n`,
    [a, collection, id, from, to],
  )
  await older('choices', 's-1', 1, 6000)
  await platform.db.query(`insert into workspace_records (account_id, collection, id, data, rev) values ($1, 'choices', 's-1', '{"value": {"on": true}}', 6000)`, [a])
  await older('notes', 'n-1', 1, 300)
  await ws.mutate(a, 'browser', [put('choices', 's-1', { value: { on: true } }), put('notes', 'n-2', {})])
  await platform.db.query('analyze workspace_changes')
  const asked: { sql: string; params: unknown[] | undefined }[] = []
  const tx = { query: (sql: string, params?: unknown[]) => {
    asked.push({ sql, params })
    return platform.db.query(sql, params)
  } } as unknown as Tx
  assert.deepEqual(await ws.trueSince(a, 'choices', 's-1', ['value', 'on'], 5999, { tx }), { rev: 6001, now: true, from: 5999 })
  const history = asked.find(({ sql }) => sql.includes('workspace_changes'))
  assert.ok(history)
  const { rows } = await platform.db.query<{ 'QUERY PLAN': [{ Plan: PlanNode }] }>(`explain (analyze, format json) ${history.sql}`, history.params)
  const read = rowsReadOf(rows[0]!['QUERY PLAN'][0].Plan)
  assert.ok(read > 300 && read < 1000, `${read} changes were read`)
})

test('a change that was saved while its answer got lost is saved once when it is sent again', async t => {
  const { url, links } = await proxied(t, platform)
  const db = createDb(new Secret(url), platform.log, { max: 1, queryMs: 1000, silentMs: 200, connectMs: 30_000 })
  t.after(() => db.close())
  const far = start({ ...platform, db })
  const a = account()
  await far.snapshot(a)
  const sent = [put('issues', 'LEG-1', { title: 'Once' })]
  for (const link of links) link.silentAfter = 'commit'
  await assert.rejects(far.mutate(a, 'browser', sent), error => error instanceof DatabaseTimeout)
  const before = await ws.snapshot(a)
  assert.deepEqual(before.records.map(record => [record.id, record.rev]), [['LEG-1', 1]])
  assert.deepEqual((await far.mutate(a, 'browser', sent)).map(one => one.status), ['duplicate'])
  assert.deepEqual(await ws.snapshot(a), before)
})

test('a deletion of issues is told once, inside its transaction, with whether each was private', async () => {
  const told: { id: string; isPrivate: boolean }[][] = []
  let fails = false
  ws.onIssuesDeleted(async (tx, accountId, issues) => {
    const { rowCount } = await tx.query('select 1 from workspace_records where account_id = $1 and collection = \'issues\' and id = any($2) and deleted', [accountId, issues.map(({ id }) => id)])
    assert.equal(rowCount, issues.length)
    told.push([...issues])
    if (fails) throw new Error('not now')
  })
  const accountId = account()
  await ws.mutate(accountId, 'browser', [put('issues', 'A', { title: 'Open' }), put('issues', 'B', { title: 'Shut', importedPrivate: true }), put('issues', 'C', { title: 'Shared', importedPrivate: true, project: 'p' }), put('documents', 'A', { title: 'Memo' })])
  await ws.mutate(accountId, 'browser', [del('documents', 'A'), del('issues', 'missing')])
  assert.deepEqual(told, [])
  fails = true
  await assert.rejects(ws.mutate(accountId, 'browser', [del('issues', 'A')]), /not now/)
  assert.equal((await ws.get(accountId, 'issues', 'A'))?.deleted, false)
  fails = false
  told.length = 0
  const batch = [del('issues', 'A'), del('issues', 'B'), del('issues', 'C')]
  await ws.mutate(accountId, 'browser', batch)
  await ws.mutate(accountId, 'browser', batch)
  assert.deepEqual(told, [[{ id: 'A', isPrivate: false }, { id: 'B', isPrivate: true }, { id: 'C', isPrivate: false }]])
})

test('a sign-in and an AI address keep their owner when moved and deleted', async () => {
  const a = account()
  for (const person of [a, account()]) {
    for (const collection of ['agentAccounts', 'aiSources']) {
      const id = mid()
      const write = async (change: Mutation) => {
        const results = await ws.mutate(a, 'server:machines', [by('machines', change)])
        assert.deepEqual(statuses(results), ['applied'])
      }
      const check = async (deleted: boolean) => {
        const keys = [a, collection, id]
        const record = await platform.db.query('select person, deleted from workspace_records where account_id = $1 and collection = $2 and id = $3', keys)
        const latest = await platform.db.query('select person, op from workspace_changes where account_id = $1 and collection = $2 and id = $3 order by seq desc limit 1', keys)
        assert.deepEqual(record.rows, [{ person, deleted }], collection)
        assert.deepEqual(latest.rows, [{ person, op: deleted ? 'delete' : 'put' }], collection)
      }
      await write({ ...put(collection, id, { machine: 'first' }), person })
      await write({ ...put(collection, id, { machine: 'second' }), person })
      await check(false)
      await write(del(collection, id))
      await check(true)
    }
  }
})

test('a computer record keeps its person on repeats, deletion and return', async () => {
  const a = account()
  const person = account()
  const change = by('machines', put('computers', 'one', { name: 'Desk' }))
  const write = (m: Mutation) => ws.mutate(a, 'server:machines', [m])
  assert.deepEqual(statuses(await write(change)), ['refused:server_owned'])
  assert.equal(await ws.get(a, 'computers', 'one'), null)
  const warning = platform.logs.find(line => line['event'] === 'workspace.person_missing')
  assert.ok(warning)
  assert.deepEqual(warning, { time: warning['time'], level: 'warn', event: 'workspace.person_missing', collection: 'computers' })
  assert.deepEqual(statuses(await write({ ...change, person })), ['applied'])
  const other = { ...change, person: a }
  assert.deepEqual(statuses(await write({ ...other, op: 'delete', mutationId: 'machines:wrong' })), ['refused:server_owned'])
  assert.equal((await ws.get(a, 'computers', 'one'))?.rev, 1)
  assert.deepEqual(statuses(await write(other)), ['refused:server_owned'])
  assert.deepEqual(statuses(await write({ ...other, mutationId: 'machines:again' })), ['refused:server_owned'])
  assert.deepEqual(statuses(await write({ ...change, op: 'delete', mutationId: 'machines:gone' })), ['applied'])
  assert.deepEqual(statuses(await write({ ...other, mutationId: 'machines:back' })), ['refused:server_owned'])
  assert.deepEqual(statuses(await write({ ...change, person, mutationId: 'machines:home' })), ['applied'])
  const { rows } = await platform.db.query('select person from workspace_changes where account_id = $1 order by seq', [a])
  assert.deepEqual(rows, [{ person }, { person }, { person }])
})

test('the stream gives each person the changes to their own computers and the number of the newest one', async () => {
  const a = account()
  const person = account()
  const write = async (id: string, owner: AccountId) => {
    const [result] = await ws.mutate(a, 'server:machines', [{ ...by('machines', put('computers', id, { name: id })), person: owner }])
    assert.ok(result?.status === 'applied')
    return result.seq
  }
  const first = await write('one', person)
  await write('two', a)
  const third = await write('three', person)
  const last = await write('four', a)
  const page = async (cursor: number) => {
    const result = await ws.changesSince(a, cursor, { limit: 1, person, visibleSeq: true })
    assert.equal(result.resync, false)
    return [result.seq, result.visibleSeq, result.more, result.changes.map(change => change.seq)]
  }
  assert.deepEqual(await page(0), [first, third, true, [first]])
  assert.deepEqual(await page(first), [last, third, false, [third]])
  assert.deepEqual(await page(third), [last, third, false, []])
  assert.deepEqual(await page(last), [last, third, false, []])
})

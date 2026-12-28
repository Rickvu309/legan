import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { newId, type AccountId, type Module } from '../../platform/index.ts'
import { NO_MIGRATIONS, testApp } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Mutation, type WorkspaceHandle } from './index.ts'
import { repeatOf, replayKey } from './replay.ts'

let handle: WorkspaceHandle | undefined
const probe: Module = { name: 'probe', migrations: NO_MIGRATIONS, start: (_platform, use) => { handle = use(workspace); return {} } }
const { platform } = await testApp([identity, workspace, probe])
after(() => platform.close())
const ws = handle!

const [home, other, third, elsewhere] = Array.from({ length: 4 }, () => newId('acct')) as [AccountId, AccountId, AccountId, AccountId]
const owner = { workspace: home, person: home }
const guest = { workspace: home, person: other }
const LONGEST = 'm' + '-'.repeat(127)
const PREFIXED = ['runs:1:session', 'channels:1', 'documents:1', 'factory:1', 'machines:1:2', 'workspace:web:1']
const keyFor = (writer: Parameters<typeof replayKey>[0], id: string) => replayKey(writer, id).key

test('the workspace’s own account and server modules keep every key byte for byte', () => {
  for (const id of ['m-mb2k7x1c-4f9q0z7t1a8c', 'm-mb2k7x1c-4f9q0z7t1a8c.2', 'A', 'a_b.c:d-e', LONGEST, ...PREFIXED]) assert.equal(keyFor(owner, id), id)
  for (const id of PREFIXED) assert.equal(keyFor(`server:${id.split(':')[0]!}`, id), id)
})

test('another person’s key follows its written format', () => {
  const writer = { workspace: 'acct_00000000000000000000000001' as AccountId, person: 'acct_00000000000000000000000002' as AccountId }
  assert.equal(keyFor(writer, 'm-mb2k7x1c-4f9q0z7t1a8c'), '@1:7LWs9ddbFjRUjw-EfXD1VLkoQ0QjXRoIZQAepsrwMD0')
})

test('an equal retry has the same key, and another person, workspace or id has a key of its own', () => {
  assert.equal(keyFor(guest, 'one'), keyFor({ ...guest }, 'one'))
  const keys = [keyFor(owner, 'one'), keyFor(guest, 'one'), keyFor({ workspace: home, person: third }, 'one'), keyFor({ workspace: elsewhere, person: other }, 'one'), keyFor({ workspace: other, person: home }, 'one'), keyFor(guest, 'two')]
  assert.equal(new Set(keys).size, keys.length)
})

test('another person’s key has one short form, lies outside every id a page or a module can send, and names neither the person nor the id', () => {
  for (const id of ['A', 'm-mb2k7x1c-4f9q0z7t1a8c', LONGEST, other, ...PREFIXED]) {
    const key = keyFor(guest, id)
    assert.match(key, /^@1:[A-Za-z0-9_-]{43}$/)
    assert.equal(key.includes(other), false)
    if (id.length > 1) assert.equal(key.includes(id), false)
    for (const writer of [owner, guest, 'server:runs'] as const) assert.throws(() => replayKey(writer, key), { code: 'invalid_mutation_id' })
  }
})

test('a person’s key stays the same whatever else is known about the workspace and its members', () => {
  const more = { ...guest, role: 'Guest', members: [home, other, third], sole: false }
  assert.equal(keyFor(more, 'one'), keyFor(guest, 'one'))
})

test('an id outside the grammar gets no key from anyone', () => {
  for (const writer of [owner, guest, 'server:runs'] as const) {
    for (const id of ['', '-a', ':a', 'a b', 'a/b', 'a\n', 'a\0', 'é', '@1:a', `${LONGEST}-`]) assert.throws(() => replayKey(writer, id), { code: 'invalid_mutation_id' })
  }
})

test('the id for an answer is the one that was sent, for the own account, another person and a module', () => {
  for (const writer of [owner, guest, 'server:runs'] as const) for (const id of ['one', LONGEST, ...PREFIXED]) assert.equal(replayKey(writer, id).mutationId, id)
})

test('a kept answer belongs to one collection and one record', () => {
  const target = { collection: 'issues', id: 'ISS-1' }
  for (const kept of [{ ...target, changed: target }, { ...target, changed: null }]) {
    assert.equal(repeatOf(kept, { ...target }), 'same target')
    for (const sent of [{ ...target, id: 'ISS-2' }, { ...target, collection: 'projects' }, { collection: 'ISS-1', id: 'issues' }, { collection: 'issuesI', id: 'SS-1' }]) assert.equal(repeatOf(kept, sent), 'another target')
  }
})

test('the full id of a change decides where one is kept, and the cut form decides where none is', () => {
  const [one, two] = ['😀'.repeat(127) + 'a', '😀'.repeat(127) + 'b']
  const kept = { collection: 'issues', id: one.slice(0, 128) }
  assert.equal(repeatOf({ ...kept, changed: { collection: 'issues', id: one } }, { collection: 'issues', id: one }), 'same target')
  assert.equal(repeatOf({ ...kept, changed: { collection: 'issues', id: one } }, { collection: 'issues', id: two }), 'another target')
  assert.equal(repeatOf({ ...kept, changed: null }, { collection: 'issues', id: one }), 'same target')
  assert.equal(repeatOf({ ...kept, changed: null }, { collection: 'issues', id: 'a' + one }), 'another target')
})

test('every answer the store keeps is found again by its key and its target', async () => {
  const ids = ['ISS-1', 'x'.repeat(128), 'x'.repeat(300), '😀'.repeat(100), `${'x'.repeat(127)}😀`, 'a\0b', 'a\ud83d', '']
  const targets = [...ids.map(id => ({ collection: 'issues', id })), { collection: 'Not one', id: 'ISS-1' }, { collection: 'c'.repeat(80), id: 'ISS-1' }]
  const sent = targets.flatMap(({ collection, id }, i): Mutation[] => [
    { mutationId: `missing-${i}`, op: 'patch', collection, id, data: {} },
    { mutationId: `conflict-${i}`, op: 'put', collection, id, data: {}, baseRev: 7 },
    { mutationId: `made-${i}`, op: 'put', collection, id, data: {} },
  ])
  const results = await ws.mutate(home, 'browser', sent)
  assert.deepEqual([...new Set(results.map(one => one.status))].toSorted(), ['applied', 'conflict', 'refused'])
  const { rows } = await platform.db.query<{ mutation_id: string; collection: string; id: string; changed: { collection: string; id: string } | null }>(
    `select m.mutation_id, m.collection, m.id, case when c.seq is not null then jsonb_build_object('collection', c.collection, 'id', c.id) end as changed
     from workspace_mutations m left join workspace_changes c on c.seq = m.seq where m.account_id = $1`,
    [home],
  )
  assert.equal(rows.length, sent.length)
  for (const m of sent) {
    const kept = rows.find(row => row.mutation_id === keyFor(owner, m.mutationId))
    assert.ok(kept, m.mutationId)
    assert.deepEqual([m.mutationId, repeatOf(kept, m), repeatOf(kept, { ...m, id: `y${m.id}` })], [m.mutationId, 'same target', 'another target'])
  }
})

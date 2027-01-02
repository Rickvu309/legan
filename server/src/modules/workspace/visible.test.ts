import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type Row, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import type { WorkspaceRecord } from './index.ts'
import { activitySources, gateIn, visibleIn } from './visible.ts'

const workspace = newId('acct')
const person = newId('acct')
const reader = { workspace, person }
const member = async () => ({ role: 'Member', sole: false, rightsRevision: '0', factory: false } as const)
const owner = async () => ({ role: 'Owner', sole: false, rightsRevision: '0', factory: false } as const)
const row = (collection: string, id: string, data: Record<string, unknown> = {}, rev = 1): WorkspaceRecord => ({ collection, id, data, rev, deleted: false })

async function fixture(t: TestContext, run: (tx: Tx) => Promise<void>) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.tx(async tx => {
    await tx.query('create temporary table workspace_records (account_id text, collection text, id text, data jsonb, deleted boolean default false) on commit drop')
    await tx.query(`insert into workspace_records values
      ($1,'documents','open','{"visibility":"Workspace","owner":"another"}',false),
      ($1,'documents','private','{"visibility":"Restricted","owner":"another"}',false),
      ($1,'documents','gone','{"visibility":"Workspace"}',true),
      ($2,'documents','other','{"visibility":"Workspace"}',false),
      ($1,'issues','other','{"visibility":"Workspace"}',false),
      ($1,'projects','project','{"team":null}',false),
      ($1,'projects','same','{"team":null}',false)`, [workspace, person])
    await run(tx)
  })
}

test('readers see earlier values under current document roles', t => fixture(t, async tx => {
  const earlier = row('documents', 'open', { visibility: 'Only you' })
  const rows = [earlier, ...['private', 'gone', 'other', 'missing'].map(id => row('documents', id, { owner: person }))]
  assert.deepEqual(await visibleIn(tx, reader, member, rows), [earlier])
  await tx.query("update workspace_records set data = jsonb_build_object('owner','another') where id = 'open'")
  assert.deepEqual(await visibleIn(tx, reader, member, rows), [])
}))

test('versions and derived records need complete trusted links for each revision, and a deletion shows only for the person who made it', t => fixture(t, async tx => {
  const version = row('documentVersions', 'version', { document: 'open', n: 1 })
  const wrong = row('documentVersions', 'wrong', { document: 'private', n: 2 })
  const notice = row('activity', 'notice', { document: 'open' })
  const later = row('activity', 'notice', { document: 'open' }, 2)
  const empty = row('runs', 'empty')
  const approved = row('runs', 'approved')
  const rows = [version, wrong, notice, later, empty, approved, row('runs', 'unknown', { documents: ['open'] }),
    row('library', 'item', { doc: 'open' }), row('deletedDocuments', 'open', { doc: { id: 'open', owner: person } }),
    row('library', 'closed', { doc: 'private' }), row('deletedDocuments', 'mine', { doc: { id: 'gone' }, user: person })]
  assert.deepEqual(await visibleIn(tx, reader, owner, rows), [version, rows[7], rows[10]])
  let calls = 0
  const visible = await visibleIn(tx, reader, owner, rows, async (current, scope, batch) => {
    calls++
    assert.equal(current, tx)
    assert.deepEqual(scope, { ...reader, role: 'Owner' })
    assert.deepEqual(batch, rows.slice(0, 7))
    return new Map([
      [version, { documents: ['open'] }],
      [wrong, { documents: ['open'] }],
      [notice, { documents: ['open'] }],
      [later, { documents: ['open', 'private'] }],
      [empty, { documents: [] }],
      [approved, { documents: [], allowWithoutDocuments: true }],
    ])
  })
  assert.equal(calls, 1)
  assert.deepEqual(visible, [version, notice, approved, rows[7], rows[10]])
}))

test('membership precedes workspace and owner reads and file text follows file access', t => fixture(t, async tx => {
  const template = row('documentTemplates', 'template')
  const settings = row('settings', 'settings')
  const project = row('projects', 'project', { team: null, files: [{ fileId: 'file', text: 'text', excerpt: 'excerpt' }] })
  const rows = [template, settings, project]
  assert.deepEqual(await visibleIn(tx, reader, async () => null, rows), [])
  assert.deepEqual(await visibleIn(tx, reader, member, rows), [template, row('projects', 'project', { team: null, files: [{ fileId: 'file' }] })])
  assert.deepEqual(await visibleIn(tx, reader, owner, [settings]), [settings])
  assert.deepEqual(await visibleIn(tx, reader, async () => ({ role: 'Owner', sole: true, rightsRevision: '0', factory: false }), rows), rows)
}))

test('each entry in a source list names a live readable document', t => fixture(t, async tx => {
  const sources = [Array<string>(1), ['open', ''], ['open', 'gone'], ['other'], ['missing'], ['open', 'open']]
  const rows = sources.map((_, index) => row('runs', String(index)))
  const visible = await visibleIn(tx, reader, member, rows, async (_tx, _scope, batch) =>
    new Map(batch.map((record, index) => [record, { documents: sources[index]! }])))
  assert.deepEqual(visible, rows.slice(-1))
}))

test('the live role lookup returns only permission fields and preserves their JSON types', t => fixture(t, async tx => {
  await tx.query(`insert into workspace_records values
    ($1,'documents','legacy',jsonb_build_object('body',repeat('x',65536)),false),
    ($1,'documents','array','[]',false),
    ($1,'documents','scalar','true',false),
    ($1,'documents','null','null',false),
    ($1,'documents','draft','{"draft":null}',false),
    ($1,'documents','flag','{"draft":0}',false),
    ($1,'documents','access','{"access":null}',false),
    ($1,'documents','listed',jsonb_build_object('owner','another','access',jsonb_build_array(jsonb_build_object('person',$2::text,'role','Can view'))),false)`, [workspace, person])
  const rows = ['legacy', 'array', 'scalar', 'null', 'draft', 'flag', 'access', 'listed'].map(id => row('documents', id))
  let bytes = 0
  const measured: Tx = {
    ...tx,
    async query<R extends Row>(sql: string, params?: readonly unknown[]) {
      const result = await tx.query<R>(sql, params)
      bytes += JSON.stringify(result.rows).length
      return result
    },
  }
  assert.deepEqual(await visibleIn(measured, reader, owner, rows), [rows[0], rows[7]])
  assert.ok(bytes < 1024)
}))

test('a reader gate reuses membership and places across batches in its transaction', t => fixture(t, async tx => {
  await tx.query(`insert into workspace_records values
    ($1,'teams','team','{"members":[],"access":"open"}',false),
    ($1,'documents','shared','{"visibility":"Workspace","team":"team","owner":"another"}',false)`, [workspace])
  let lookups = 0
  const measured: Tx = {
    ...tx,
    async query<R extends Row>(sql: string, params?: readonly unknown[]) {
      lookups++
      return tx.query<R>(sql, params)
    },
  }
  let calls = 0
  const membership = { role: 'Member', sole: false, rightsRevision: '9007199254740993', factory: false } as const
  const gate = await gateIn(measured, reader, async (current, who) => {
    assert.equal(current, measured)
    assert.deepEqual(who, reader)
    calls++
    return membership
  })
  assert.ok(gate)
  assert.deepEqual(gate.membership, membership)
  const shared = row('documents', 'shared')
  for (const batch of [[shared], [shared, row('documents', 'private')]]) {
    assert.deepEqual(await gate.filter(batch), [{ ordinal: 0, record: shared }])
  }
  assert.equal(calls, 1)
  assert.equal(lookups, 3)
}))

test('a reader gate preserves batch positions across projected and repeated revisions', t => fixture(t, async tx => {
  const project = (rev: number) => row('projects', 'same', { team: null, files: [{ fileId: 'file', text: 'words', excerpt: ['words'] }] }, rev)
  const first = row('activity', 'same')
  const later = row('activity', 'same', {}, 2)
  const rows = [row('settings', 'hidden'), project(1), first, project(2), later, row('runs', 'unbound')]
  const gate = await gateIn(tx, reader, member, async () => new Map([[first, { documents: ['private'] }], [later, { documents: ['open'] }]]))
  assert.ok(gate)
  assert.deepEqual(await gate.filter(rows), [
    { ordinal: 1, record: row('projects', 'same', { team: null, files: [{ fileId: 'file' }] }) },
    { ordinal: 3, record: row('projects', 'same', { team: null, files: [{ fileId: 'file' }] }, 2) },
    { ordinal: 4, record: later },
  ])
  assert.deepEqual(rows[1], project(1))
  assert.deepEqual(await gate.filter([later]), [{ ordinal: 0, record: later }])
}))

test('membership and person checks precede access to computer records', t => fixture(t, async tx => {
  assert.equal(await gateIn(tx, reader, async () => null), null)
  const kinds = ['computers', 'agentAccounts', 'hubs', 'hubUses', 'hubPlans', 'aiSources']
  const rows = kinds.flatMap(kind => [row(kind, 'one', { person }), { ...row(kind, 'two'), deleted: true, data: null }])
  const template = row('documentTemplates', 'template')
  for (const membership of [member, owner, async () => ({ role: 'Owner', sole: true, rightsRevision: '0', factory: false } as const)]) {
    const gate = await gateIn(tx, reader, membership)
    assert.ok(gate)
    assert.deepEqual(await gate.filter([...rows, template]), [{ ordinal: rows.length, record: template }])
  }
}))

test('a guest alone in a workspace keeps guest rights in every batch', t => fixture(t, async tx => {
  const closed = row('documents', 'private')
  const gate = await gateIn(tx, reader, async () => ({ role: 'Guest', sole: true, rightsRevision: '0', factory: false }))
  assert.deepEqual(await gate?.filter([closed, row('settings', 'one'), row('computers', 'one'), row('documentTemplates', 'one')]), [{ ordinal: 3, record: row('documentTemplates', 'one') }])
}))

test('a kind that is completed when it is read gives each record its data, and its deletions pass by', t => fixture(t, async tx => {
  const [first, later, unknown, plain] = [row('hubUses', 'same', { n: 1 }), row('hubUses', 'same', { n: 2 }, 2), row('hubUses', 'unknown'), row('hubs', 'plain')]
  const gone: WorkspaceRecord = { ...row('hubUses', 'gone'), data: null, deleted: true }
  const calls: (readonly WorkspaceRecord[])[] = []
  for (const membership of [member, async () => ({ role: 'Owner', sole: true, rightsRevision: '0', factory: false } as const)]) {
    const gate = await gateIn(tx, reader, membership, undefined, new Map([['hubUses', async (current, who, records) => {
      assert.equal(current, tx)
      assert.deepEqual(who, reader)
      calls.push(records)
      return new Map(records.filter(record => record !== unknown).map(record => [record, { ...record.data, text: `read ${record.rev}` }]))
    }]]))
    assert.ok(gate)
    assert.deepEqual(await gate.filter([first, plain, gone, unknown, later]), [
      { ordinal: 0, record: row('hubUses', 'same', { n: 1, text: 'read 1' }) },
      { ordinal: 2, record: gone },
      { ordinal: 4, record: row('hubUses', 'same', { n: 2, text: 'read 2' }, 2) },
    ])
    assert.deepEqual(await gate.filter([gone, plain]), [{ ordinal: 0, record: gone }])
  }
  assert.deepEqual(calls, [[first, unknown, later], [first, unknown, later]])
}))

test('a member sees only activity on readable items and the batch looks up its items once', t => fixture(t, async tx => {
  await tx.query('alter table workspace_records add column rev bigint default 1')
  await tx.query(`insert into workspace_records (account_id, collection, id, data, deleted) values
    ($1,'issues','open','{"team":null,"project":null}',false),
    ($1,'issues','closed','{"team":"private"}',false),
    ($1,'issues','gone','{"team":null}',true),
    ($2,'issues','elsewhere','{"team":null}',false)`, [workspace, person])
  let calls = 0
  const measured: Tx = {
    ...tx,
    async query<R extends Row>(sql: string, params?: readonly unknown[]) {
      calls++
      return tx.query<R>(sql, params)
    },
  }
  const line = row('activity', 'first', { issue: 'open' })
  const later = row('activity', 'second', { issue: 'open' })
  const batch = [line, row('runs', 'run', { issue: 'open' }), row('agentSessions', 'session', { issue: 'open' }),
    row('activity', 'missing'), ...['closed', 'gone', 'elsewhere', 'unknown'].map(issue => row('activity', issue, { issue })), later]
  const gate = await gateIn(measured, reader, member, activitySources)
  assert.ok(gate)
  const before = calls
  assert.deepEqual((await gate.filter(batch)).map(one => one.record), [line, later])
  assert.equal(calls - before, 1)
  assert.deepEqual(await visibleIn(measured, { workspace, person: workspace }, async () => ({ role: 'Owner', sole: true, rightsRevision: '0', factory: false }), batch, activitySources), batch)
  assert.equal(calls - before, 1)
}))

test('activity needs both a readable item and any document it names', t => fixture(t, async tx => {
  await tx.query('alter table workspace_records add column rev bigint default 1')
  await tx.query(`insert into workspace_records (account_id, collection, id, data) values ($1,'issues','item','{"team":null,"project":null}')`, [workspace])
  const lines = ['open', null, 'private', 'gone', 'unknown', '', 7].map((document, i) => row('activity', String(i), { issue: 'item', document }))
  assert.deepEqual(await visibleIn(tx, reader, member, lines, activitySources), lines.slice(0, 2))
}))

test('older activity lists follow the issue and every document in the list', t => fixture(t, async tx => {
  await tx.query('alter table workspace_records add column rev bigint default 1')
  await tx.query(`insert into workspace_records (account_id, collection, id, data) values
    ($1,'issues','item','{"team":null,"project":null}'),
    ($1,'issues','closed','{"team":"private"}')`, [workspace])
  const readable = row('activity', 'item', { value: [{ text: 'Comment' }, { document: 'open' }] })
  const rows = [readable, row('activity', 'closed', { value: [{ text: 'Comment' }] }),
    row('activity', 'item', { value: [{ document: 'private' }] }),
    row('activity', 'item', { value: [{ document: 7 }] })]
  assert.deepEqual(await visibleIn(tx, reader, member, rows, activitySources), [readable])
}))

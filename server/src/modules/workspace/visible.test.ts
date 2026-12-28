import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { newId, type Row, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import type { WorkspaceRecord } from './index.ts'
import { visibleIn } from './visible.ts'

const workspace = newId('acct')
const person = newId('acct')
const reader = { workspace, person }
const member = async () => ({ role: 'Member', sole: false, rightsRevision: '0' } as const)
const owner = async () => ({ role: 'Owner', sole: false, rightsRevision: '0' } as const)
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
      ($1,'issues','other','{"visibility":"Workspace"}',false)`, [workspace, person])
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

test('versions and derived records need complete trusted links for each revision', t => fixture(t, async tx => {
  const version = row('documentVersions', 'version', { document: 'open', n: 1 })
  const wrong = row('documentVersions', 'wrong', { document: 'private', n: 2 })
  const notice = row('activity', 'notice', { document: 'open' })
  const later = row('activity', 'notice', { document: 'open' }, 2)
  const empty = row('runs', 'empty')
  const approved = row('runs', 'approved')
  const rows = [version, wrong, notice, later, empty, approved, row('runs', 'unknown', { documents: ['open'] }),
    row('library', 'item', { doc: 'open' }), row('deletedDocuments', 'open', { doc: { id: 'open', owner: person } })]
  assert.deepEqual(await visibleIn(tx, reader, owner, rows), [])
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
  assert.deepEqual(visible, [version, notice, approved])
}))

test('membership precedes workspace and owner reads and file text follows file access', t => fixture(t, async tx => {
  const template = row('documentTemplates', 'template')
  const settings = row('settings', 'settings')
  const project = row('projects', 'project', { files: [{ fileId: 'file', text: 'text', excerpt: 'excerpt' }] })
  const rows = [template, settings, project]
  assert.deepEqual(await visibleIn(tx, reader, async () => null, rows), [])
  assert.deepEqual(await visibleIn(tx, reader, member, rows), [template, row('projects', 'project', { files: [{ fileId: 'file' }] })])
  assert.deepEqual(await visibleIn(tx, reader, owner, [settings]), [settings])
  assert.deepEqual(await visibleIn(tx, reader, async () => ({ role: 'Owner', sole: true, rightsRevision: '0' }), rows), rows)
}))

test('each entry in a source list names a live readable document', t => fixture(t, async tx => {
  const sources = [Array<string>(1), ['open', ''], ['open', 'gone'], ['other'], ['missing'], ['open', 'open']]
  const rows = sources.map((_, index) => row('updates', String(index)))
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

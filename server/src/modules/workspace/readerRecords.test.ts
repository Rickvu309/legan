import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate, newId, type Row, type Tx } from '../../platform/index.ts'
import { testApp, testPlatform } from '../../platform/testing/index.ts'
import { identity, testSignIn } from '../identity/index.ts'
import { workspace, type Reader } from './index.ts'

const account = newId('acct')
const reader = { workspace: account, person: newId('acct') }
const owner = { workspace: account, person: account }

async function fixture(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [identity, workspace])
  const signedIn = identity.start(platform, () => { throw new Error() })
  const start = (before?: (tx: Tx) => Promise<void>, onlyGuest = false) => {
    const service = {
      ...signedIn,
      async membershipIn(tx: Tx, who: Reader) {
        if (before) {
          await signedIn.membershipIn(tx, who)
          await before(tx)
        }
        if (who.workspace !== account) return null
        if (onlyGuest && who.person === reader.person) return { role: 'Guest', sole: true, rightsRevision: '0' } as const
        if (who.person === account) return { role: 'Owner', sole: true, rightsRevision: '0' } as const
        return who.person === reader.person ? { role: 'Member', sole: false, rightsRevision: '0' } as const : null
      },
    }
    return workspace.start(platform, <H extends object>() => service as unknown as H)
  }
  await db.query(`insert into workspace_records(account_id, collection, id, data, deleted, rev) values
    ($1,'documents','closed','{"title":"Notes","visibility":"Restricted","owner":"another"}',false,2),
    ($1,'documents','open','{"title":"Agenda","visibility":"Workspace","issue":"a"}',false,3),
    ($1,'documents','gone',null,true,4),
    ($1,'issues','private','{"importedPrivate":true}',false,1),
    ($1,'projects','project','{"files":[{"fileId":"one","text":"Notes","excerpt":"Notes"}]}',false,1),
    ($1,'activity','item','{"document":"open"}',false,1)`, [account])
  return { db, start, records: start() }
}

test('a guest alone in a workspace keeps guest document rights', async t => {
  const { start } = await fixture(t)
  const records = start(undefined, true)
  assert.equal(await records.get(reader, 'documents', 'closed'), null)
  assert.deepEqual(await records.list(reader, 'documents'), [])
})

test('one reader gets the same records and selected fields as the account', async t => {
  const { records } = await fixture(t)
  for (const [collection, id] of [['documents', 'closed'], ['documents', 'gone'], ['issues', 'private'], ['projects', 'project'], ['activity', 'item']] as const) {
    assert.deepEqual(await records.get(owner, collection, id), await records.get(account, collection, id))
    assert.deepEqual(await records.list(owner, collection), await records.list(account, collection))
  }
  const options = { fields: ['title'], ids: ['open', 'closed'] }
  assert.deepEqual(await records.list(owner, 'documents', options), await records.list(account, 'documents', options))
})

test('reader lists select fields after document and file checks', async t => {
  const { records } = await fixture(t)
  assert.equal(await records.get(reader, 'documents', 'closed'), null)
  assert.equal((await records.get(reader, 'documents', 'open'))?.data?.title, 'Agenda')
  const expected = [{ collection: 'documents', id: 'open', rev: 3, deleted: false, data: { title: 'Agenda' } }]
  assert.deepEqual(await records.list(reader, 'documents', { fields: ['title'] }), expected)
  assert.deepEqual(await records.list(reader, 'documents', { ids: ['closed'], fields: [] }), [])
  assert.deepEqual(await records.list(reader, 'documents', { fields: ['title'], issue: 'a' }), expected)
  assert.deepEqual((await records.list(reader, 'projects', { fields: ['files'] }))[0]?.data, { files: [{ fileId: 'one' }] })
  assert.deepEqual(await records.list(reader, 'activity'), [])
  assert.deepEqual(await records.list({ ...reader, person: newId('acct') }, 'documents'), [])
})

test('a supplied repeatable read transaction sees its own document changes', async t => {
  const { db, records } = await fixture(t)
  await db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read')
    await tx.query("update workspace_records set data = jsonb_build_object('owner',$1::text) where id = 'closed'", [reader.person])
    assert.equal((await records.get(reader, 'documents', 'closed', { tx }))?.rev, 2)
    assert.deepEqual((await records.list(reader, 'documents', { tx })).map(row => row.id), ['closed', 'open'])
  })
})

test('a document and its role come from the same read snapshot', async t => {
  const { db, start } = await fixture(t)
  const records = start(async () => {
    await db.query(`update workspace_records set data = '{"visibility":"Workspace","title":"Agenda"}', rev = 3 where id = 'closed'`)
  })
  assert.equal(await records.get(reader, 'documents', 'closed'), null)
  assert.equal((await records.get(reader, 'documents', 'closed'))?.data?.title, 'Agenda')
})

test('read committed keeps sole member reads and requires a stable snapshot for shared reads', async t => {
  const { db, records } = await fixture(t)
  await db.tx(async tx => {
    await tx.query('set transaction isolation level read committed')
    assert.deepEqual(await records.get(owner, 'documents', 'closed', { tx }), await records.get(account, 'documents', 'closed', { tx }))
    assert.deepEqual(await records.list(owner, 'documents', { tx }), await records.list(account, 'documents', { tx }))
    await assert.rejects(records.get(reader, 'documents', 'open', { tx }), /repeatable read/)
    await assert.rejects(records.list(reader, 'documents', { tx }), /repeatable read/)
    await assert.rejects(records.everyId(reader, 'documents', { tx }), /repeatable read/)
    await assert.rejects(records.known(reader, ['open'], { tx }), /repeatable read/)
    await assert.rejects(records.past(reader, 'documents', 'open', ['title'], { tx }), /repeatable read/)
  })
})

test('the signed-in reader keeps account reads through workspace creation', async t => {
  const { app, platform } = await testApp([identity, workspace])
  t.after(() => platform.close())
  const { accountId, headers } = await testSignIn(app, platform)
  const signedIn = identity.start(platform, () => { throw new Error() })
  const records = workspace.start(platform, <H extends object>() => signedIn as unknown as H)
  const me = { workspace: accountId, person: accountId }
  await platform.db.query(`insert into workspace_records(account_id, collection, id, data, rev) values
    ($1,'documents','note','{"draft":true,"owner":"another","title":"Agenda"}',1)`, [accountId])
  const original = await records.get(accountId, 'documents', 'note')
  assert.ok(original)
  assert.deepEqual(await records.get(me, 'documents', 'note'), original)
  const response = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(response.status, 201)
  await platform.db.tx(async tx => {
    assert.deepEqual(await records.get(me, 'documents', 'note', { tx }), original)
    assert.deepEqual(await records.list(me, 'documents', { tx }), [original])
    assert.deepEqual(await records.list({ workspace: accountId, person: reader.person }, 'documents', { tx }), [])
  })
})

async function historyFixture(t: TestContext) {
  const fixtureData = await fixture(t)
  const { db } = fixtureData
  await db.query(`insert into workspace_records(account_id, collection, id, data, rev) values
    ($1,'issues','closed','{}',1),
    ($1,'issues','open','{}',1),
    ($1,'documents','unknown','{"visibility":"Workspace"}',1)`, [account])
  await db.query(`insert into workspace_changes(account_id,collection,id,op,data,rev,origin,mutation_id,created_at) values
    ($1,'documents','open','put','{"visibility":"Only you","title":"First"}',1,'browser','a',now()),
    ($1,'documents','open','put','{"title":"Second"}',2,'browser','b',now()),
    ($1,'documents','closed','put','{"visibility":"Workspace","title":"Earlier"}',1,'browser','c',now()),
    ($1,'documents','gone','put','{"visibility":"Workspace","title":"Earlier"}',1,'browser','d',now()),
    ($1,'projects','project','put','{"files":[{"fileId":"file","text":"Earlier","excerpt":"Earlier"}]}',1,'browser','e',now()),
    ($1,'activity','item','put','{"document":"open","title":"Earlier"}',1,'browser','f',now())`, [account])
  return fixtureData
}

test('one reader keeps account id order, deleted records, markers and historical projections', async t => {
  const { db, records } = await historyFixture(t)
  const ids = ['open', 'closed', 'gone', 'unknown', 'unknown', 'missing']
  await db.tx(async current => {
    const shapes: string[][] = []
    const tx: Tx = {
      ...current,
      async query<R extends Row>(sql: string, params?: readonly unknown[]) {
        const result = await current.query<R>(sql, params)
        shapes.push(Object.keys(result.rows[0] ?? {}))
        return result
      },
    }
    assert.deepEqual(await records.everyId(owner, 'documents', { tx }), await records.everyId(account, 'documents', { tx: current }))
    assert.deepEqual(await records.known(owner, ids, { tx }), await records.known(account, ids, { tx: current }))
    assert.deepEqual(shapes, [['id'], ['id']])
  })
  for (const id of ids) {
    assert.deepEqual(await records.past(owner, 'documents', id, ['title']), await records.past(account, 'documents', id, ['title']))
  }
})

test('shared ids use live records and combine visible matches before returning one origin marker', async t => {
  const { db, records } = await historyFixture(t)
  const ids = ['closed', 'open', 'open', 'gone', 'private', 'unknown', 'unknown', 'missing']
  assert.deepEqual((await records.everyId(reader, 'documents')).toSorted(), ['open', 'unknown'])
  assert.deepEqual((await records.known(reader, ids)).toSorted(), ['open', 'unknown'])
  assert.deepEqual(await records.everyId(reader, 'issues'), [])
  await db.query("update workspace_records set deleted = true where collection = 'documents'")
  assert.deepEqual(await records.known(reader, ids), ['unknown'])
  assert.deepEqual(await records.everyId(reader, 'documents'), [])
  assert.deepEqual(await records.known({ ...reader, person: newId('acct') }, ids), [])
})

test('historical values follow current document and file rights before field selection', async t => {
  const { db, records } = await historyFixture(t)
  const titles = ['title']
  assert.deepEqual(await records.past(reader, 'documents', 'open', titles), [{ title: 'First' }, { title: 'Second' }])
  assert.deepEqual(await records.past(reader, 'documents', 'open', titles, { upTo: 1, lastOnly: true }), [{ title: 'First' }])
  assert.deepEqual(await records.past(reader, 'documents', 'open', [], { lastOnly: true }), [{}])
  assert.deepEqual(await records.past(reader, 'documents', 'closed', titles), [])
  assert.deepEqual(await records.past(reader, 'documents', 'gone', titles), [])
  assert.deepEqual(await records.past(reader, 'projects', 'project', ['files']), [{ files: [{ fileId: 'file' }] }])
  assert.deepEqual(await records.past(reader, 'activity', 'item', titles), [])
  await db.tx(async tx => {
    await tx.query('set transaction isolation level repeatable read')
    await tx.query("update workspace_records set data = '{}' where collection = 'documents' and id = 'open'")
    assert.deepEqual(await records.past(reader, 'documents', 'open', titles, { tx }), [])
    assert.deepEqual(await records.known(reader, ['open'], { tx }), [])
    assert.deepEqual(await records.everyId(reader, 'documents', { tx }), ['unknown'])
  })
})

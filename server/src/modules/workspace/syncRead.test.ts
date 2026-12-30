import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import { migrate, newId, type Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { workspace, type Reader, type WorkspaceRecord } from './index.ts'
import { inventory, personCollections } from './policy.ts'
import * as reads from './read.ts'

const account = newId('acct')
const person = newId('acct')
const reader = { workspace: account, person }
const owner = { workspace: account, person: account }
const membership = { role: 'Member', sole: false, rightsRevision: '17' } as const

async function fixture(t: TestContext) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  const { db } = platform
  await migrate(db, [identity, workspace])
  const members = {
    async membershipIn(_tx: Tx, who: Reader) {
      if (who.person === person) return membership
      if (who.person === account) return { ...membership, role: 'Owner' } as const
      return null
    },
  }
  const put = async (collection: string, id: string, data: object | null, rev = 1, by: string | null = null) => {
    const op = data === null ? 'delete' : rev === 1 ? 'put' : 'patch'
    const key = [collection, id, rev].join(':')
    const result = await db.query<{ seq: string }>(
      `with written as (
       insert into workspace_records(account_id, collection, id, data, rev, deleted, person)
       values ($1,$2,$3,$4,$5,$6,$7)
       on conflict (account_id,collection,id) do update set data=excluded.data, rev=excluded.rev, deleted=excluded.deleted
       returning *)
       insert into workspace_changes(account_id,collection,id,data,rev,person,op,mutation_id,origin,created_at)
       select account_id,collection,id,data,rev,person,$8,$9,'server:probe',now() from written returning seq`,
      [account, collection, id, data, rev, !data, by, op, key],
    )
    return Number(result.rows[0]?.seq)
  }
  return { db, members, put, sync: reads.syncRead(db, members, reader) }
}

test('snapshot and change pages agree across hidden batches and projected revisions', async t => {
  const { db, members, put, sync } = await fixture(t)
  const first = await put('projects', 'p', { team: null, files: [{ fileId: 'one', text: 'marked' }] })
  await put('documents', 'd', { owner: account, visibility: 'Restricted', title: 'marked' })
  const gap = (prefix: string) => db.query(`insert into workspace_changes(account_id,collection,id,data,rev,op,mutation_id,origin,created_at)
    select $1,'documents','d','{"title":"marked"}',i,'patch',$2::text||i,'browser',now()
    from generate_series(1,1001) i`, [account, prefix])
  await gap('before')
  const second = await put('projects', 'p', { team: null, files: [{ fileId: 'two', excerpt: ['marked'] }] }, 2)
  const last = await put('documents', 'open', { visibility: 'Workspace', owner: account })
  await put('issues', 'ABC-71', { title: 'marked' })
  await put('activity', 'unbound', { document: 'open', title: 'marked' })
  await gap('after')
  await put('settings', 'hidden', { name: 'marked' })
  const snapshot = await sync.snapshot()
  assert.deepEqual(snapshot?.membership, membership)
  assert.deepEqual(Object.keys(snapshot?.value ?? {}), ['records', 'numbers'])
  assert.deepEqual(snapshot?.value.records.map(record => record.id), ['open', 'p'])
  assert.deepEqual(snapshot?.value.numbers, {})
  const page = await sync.changes('fresh', 2)
  assert.ok(page && !page.resync)
  assert.equal(page.more, true)
  assert.deepEqual(page.changes, [first, second].map((seq, i) => ({
    seq, collection: 'projects', id: 'p', data: { team: null, files: [{ fileId: i ? 'two' : 'one' }] },
    op: i ? 'patch' : 'put', rev: i + 1, deleted: false, mutationId: 'projects:p:' + (i + 1), origin: 'server:probe',
  })))
  const next = await sync.changes(page.continuation, 1)
  assert.ok(next && !next.resync)
  assert.deepEqual(next.changes.map(change => change.seq), [last])
  assert.ok(!('seq' in next))
  assert.equal(next.more, false)
  assert.ok(!JSON.stringify([snapshot, page, next]).includes('marked'))
  const admin = await reads.syncRead(db, members, owner).snapshot()
  assert.deepEqual(admin?.value.numbers, { ABC: 71 })
})

test('each person sees the same computer rows and tombstones across sync reads', async t => {
  const { db, members, put, sync } = await fixture(t)
  const kinds = ['computers', 'agentAccounts', 'aiSources', 'hubs', 'hubUses']
  const expected: number[] = []
  for (const kind of kinds) {
    await put(kind, 'legacy', { person })
    expected.push(await put(kind, 'mine', {}, 1, person))
    expected.push(await put(kind, 'mine', null, 2, person))
    expected.push(await put(kind, 'current', {}, 1, person))
    await put(kind, 'other', { person }, 1, account)
  }
  const page = await sync.changes('fresh', 20)
  assert.ok(page && !page.resync)
  assert.deepEqual(page.changes.map(change => change.seq), expected)
  assert.equal(page.changes.filter(change => change.deleted).length, kinds.length)
  const snapshot = (await sync.snapshot())?.value
  assert.deepEqual(snapshot?.records.map(record => record.id), kinds.map(() => 'current'))
  const mine = (await reads.syncRead(db, members, owner).snapshot())?.value
  assert.deepEqual(mine?.records.map(record => record.id), kinds.flatMap(() => ['legacy', 'other']))
})

const texts = (words: Map<string, string>, starter: string): NonNullable<Parameters<typeof reads.syncRead>[4]> => new Map([['hubUses', async (_tx, who, records) =>
  new Map(records.filter(() => who.person === starter).map(record => [record, { ...record.data, text: words.get(record.id) }]))]])
const uses = (records: readonly { collection: string; id: string; data: unknown; deleted: boolean }[]) => records.map(({ id, data, deleted }) => ({ id, data, deleted }))

test('a person gets the new text of their own record through a change page', async t => {
  const { db, members, put } = await fixture(t)
  const words = new Map([['mine', 'first']])
  const sync = reads.syncRead(db, members, reader, undefined, texts(words, person))
  await put('hubUses', 'mine', { state: 'queued' }, 1, person)
  const loaded = await sync.snapshot()
  assert.ok(loaded)
  assert.deepEqual(uses(loaded.value.records), [{ id: 'mine', data: { state: 'queued', text: 'first' }, deleted: false }])
  words.set('mine', 'second')
  await put('hubUses', 'mine', { state: 'running' }, 2, person)
  const page = await sync.changes(loaded.continuation, 5)
  assert.ok(!page.resync)
  assert.deepEqual(uses(page.changes), [{ id: 'mine', data: { state: 'running', text: 'second' }, deleted: false }])
  await put('hubUses', 'mine', null, 3, person)
  const last = await sync.changes(page.continuation, 5)
  assert.ok(!last.resync)
  assert.deepEqual(uses(last.changes), [{ id: 'mine', data: null, deleted: true }])
})

test('a colleague gets neither the own record of another person nor its deletion', async t => {
  const { db, members, put } = await fixture(t)
  const colleague = reads.syncRead(db, members, owner, undefined, texts(new Map(), person))
  await put('hubUses', 'theirs', { state: 'queued' }, 1, person)
  const loaded = await colleague.snapshot()
  assert.deepEqual(loaded?.value.records, [])
  await put('hubUses', 'theirs', null, 2, person)
  for (const start of ['fresh', loaded!.continuation] as const) {
    const page = await colleague.changes(start, 5)
    assert.ok(!page.resync)
    assert.deepEqual(page.changes, [])
  }
})

test('an Owner who is alone reads their own records completed, and nothing of a person who left', async t => {
  const { db, put } = await fixture(t)
  const alone = { membershipIn: async () => ({ role: 'Owner', sole: true, rightsRevision: '17' } as const) }
  await put('hubUses', 'mine', {}, 1, account)
  await put('hubUses', 'theirs', {}, 1, person)
  await put('hubUses', 'unnamed', {})
  await put('settings', 'open', { name: 'plain' })
  await put('settings', 'open', null, 2)
  const kinds: NonNullable<Parameters<typeof reads.syncRead>[4]> = new Map([['hubUses', async (_tx, _who, records) =>
    new Map(records.filter(({ id }) => id !== 'unnamed').map(record => [record, { text: `of ${record.id}` }]))]])
  const sync = reads.syncRead(db, alone, owner, undefined, kinds)
  const own = { id: 'mine', data: { text: 'of mine' }, deleted: false }
  assert.deepEqual(uses((await sync.snapshot())?.value.records ?? []), [own])
  const page = await sync.changes('fresh', 5)
  assert.ok(!page.resync)
  assert.deepEqual(uses(page.changes), [own, { id: 'open', data: { name: 'plain' }, deleted: false }, { id: 'open', data: null, deleted: true }])
})

test('an Owner who is alone reads every record, and hears of every change and every deletion, in the pages as in one list', async t => {
  const { db, put } = await fixture(t)
  const alone = { membershipIn: async () => ({ role: 'Owner', sole: true, rightsRevision: '17' } as const) }
  const kinds = ['documents', 'activity', 'projects', 'documentVersions', 'kindWithoutReader']
  for (const kind of kinds) await put(kind, 'one', { title: kind })
  const sync = reads.syncRead(db, alone, owner)
  assert.deepEqual((await sync.snapshot())?.value.records.map(({ collection, data }) => [collection, data]).toSorted(), kinds.map(kind => [kind, { title: kind }]).toSorted())
  for (const kind of kinds) await put(kind, 'one', null, 2)
  const all = await sync.changes('fresh', 20)
  assert.ok(!all.resync)
  assert.deepEqual(all.changes.map(({ collection, data, deleted }) => [collection, data, deleted]), [...kinds.map(kind => [kind, { title: kind }, false]), ...kinds.map(kind => [kind, null, true])])
  const paged: typeof all.changes = []
  for (let from: Parameters<typeof sync.changes>[0] = 'fresh', more = true; more;) {
    const page = await sync.changes(from, 3)
    assert.ok(!page.resync)
    paged.push(...page.changes)
    from = page.continuation
    more = page.more
  }
  assert.deepEqual(paged, all.changes)
})

const complete = <T extends { collection: string }>(rows: T[] | undefined) => rows?.map(row => (row.collection === 'hubUses' ? { ...row, data: { text: 'read' } } : row))

test('with one person a completed kind gets only its own records, and all others come as they are', async t => {
  const { db, put } = await fixture(t)
  const alone = { membershipIn: async () => ({ role: 'Owner', sole: true, rightsRevision: '17' } as const) }
  await put('documents', 'first', { title: 'plain' })
  await put('projects', 'project', { files: [{ fileId: 'one', text: 'words' }] })
  await put('hubs', 'mine', {}, 1, account)
  const asked: string[] = []
  const kinds: NonNullable<Parameters<typeof reads.syncRead>[4]> = new Map([['hubUses', async (_tx, _who, records) => {
    asked.push(...records.map(({ id }) => id))
    return new Map(records.map(record => [record, { text: 'read' }]))
  }]])
  const [today, now] = [reads.syncRead(db, alone, owner), reads.syncRead(db, alone, owner, undefined, kinds)]
  const pages = async (sync: typeof now) => {
    const page = await sync.changes('fresh', 9)
    assert.ok(!page.resync)
    return page.changes
  }
  assert.deepEqual([(await now.snapshot())?.value, await pages(now)], [(await today.snapshot())?.value, await pages(today)])
  assert.deepEqual(asked, [])
  await put('hubUses', 'use', {}, 1, account)
  await put('teams', 'last', { name: 'plain' })
  assert.deepEqual((await now.snapshot())?.value.records, complete((await today.snapshot())?.value.records))
  assert.deepEqual(await pages(now), complete(await pages(today)))
  assert.deepEqual(asked, ['use', 'use'])
})

test('membership is required and a hidden page advances only the internal cursor', async t => {
  const { db, members, put, sync } = await fixture(t)
  const end = await put('settings', 'private', {})
  const absent = reads.syncRead(db, members, { workspace: account, person: newId('acct') })
  assert.equal(await absent.snapshot(), null)
  assert.deepEqual(await absent.changes('fresh', 1), { resync: true })
  const hidden = await sync.changes('fresh', 1)
  assert.ok(!hidden.resync)
  assert.deepEqual(hidden.changes, [])
  assert.deepEqual(Object.keys(hidden).toSorted(), ['changes', 'continuation', 'more', 'resync'])
  const zero = await sync.snapshot()
  assert.ok(zero)
  for (const cursor of [null, 0, end, Symbol(), { ...membership, ...reader, cursor: 0 }]) {
    assert.deepEqual(await sync.changes(cursor as never, 1), { resync: true })
  }
  assert.deepEqual(await reads.syncRead(db, members, owner).changes(zero.continuation, 1), { resync: true })
  for (const change of [{ role: 'Admin' as const }, { sole: true }, { rightsRevision: '18' }]) {
    const changed = reads.syncRead(db, { membershipIn: async () => ({ ...membership, ...change }) }, reader)
    assert.deepEqual(await changed.changes(zero.continuation, 1), { resync: true })
  }
  await put('documentTemplates', 'new', {})
  for (const start of [zero.continuation, hidden.continuation]) {
    const page = await sync.changes(start, 1)
    assert.ok(!page.resync)
    assert.deepEqual(page.changes.map(change => change.id), ['new'])
  }
  const sole = reads.syncRead(db, { membershipIn: async () => ({ ...membership, sole: true, role: 'Owner' }) }, owner)
  const { seq: _seq, ...plain } = await reads.readSnapshot(db, account, account)
  assert.deepEqual((await sole.snapshot())?.value, plain)
})

test('snapshot membership and current document rights share one database view', async t => {
  const { db, put } = await fixture(t)
  await put('documents', 'open', { owner: account, visibility: 'Workspace' })
  let calls = 0
  const sync = reads.syncRead(db, {
    async membershipIn(tx) {
      calls++
      await tx.query('select count(*) from workspace_records')
      if (calls === 1) await put('documents', 'open', { owner: account, visibility: 'Restricted' }, 2)
      return membership
    },
  }, reader)
  const snapshot = await sync.snapshot()
  assert.equal(calls, 1)
  assert.equal(snapshot?.value.records.length, 1)
  assert.deepEqual((await sync.snapshot())?.value.records, [])
  assert.equal(calls, 2)
})

const indexed = (rows: WorkspaceRecord[]) => new Map(rows.map(record => [JSON.stringify([record.collection, record.id]), record]))

for (const loss of ['unverified revision', 'source revocation', 'document deletion', 'derived deletion']) {
  test(`replay and snapshot agree after ${loss}`, async t => {
    const { db, put } = await fixture(t)
    let rightsRevision = '17'
    const sync = reads.syncRead(db, { membershipIn: async () => ({ ...membership, rightsRevision }) }, reader,
      async (_tx, _scope, batch) => new Map(batch.filter(record => record.rev === 1).map(record => [record, { documents: ['source'] }])))
    await put('documents', 'source', { owner: account, visibility: 'Workspace' })
    await put('activity', 'work', { title: 'first' })
    const cached = await sync.snapshot()
    assert.ok(cached)
    assert.deepEqual(cached.value.records.map(record => record.id), ['work', 'source'])
    if (loss === 'unverified revision') await put('activity', 'work', { title: 'later' }, 2)
    if (loss === 'source revocation') await put('documents', 'source', { owner: account, visibility: 'Restricted' }, 2)
    if (loss === 'document deletion') await put('documents', 'source', null, 2)
    if (loss === 'derived deletion') await put('activity', 'work', null, 2)
    rightsRevision = '18'
    const stillOpen = loss === 'unverified revision' || loss === 'derived deletion'
    await put('documentTemplates', 'new', {})
    const fresh = await sync.snapshot()
    assert.ok(fresh)
    const expected = fresh.value.records
    assert.deepEqual(expected.map(record => record.id), stillOpen ? ['new', 'source'] : ['new'])
    const fold = async (start: 'fresh' | symbol, records: WorkspaceRecord[]) => {
      const state = indexed(records)
      for (;;) {
        const page = await sync.changes(start, 1)
        if (page.resync) {
          assert.deepEqual(page, { resync: true })
          assert.notEqual(start, 'fresh')
          const replacement = await sync.snapshot()
          assert.ok(replacement)
          return indexed(replacement.value.records)
        }
        for (const { collection, id, data, rev, deleted } of page.changes) {
          assert.notEqual(id, 'work')
          assert.equal(deleted, false)
          state.set(JSON.stringify([collection, id]), { collection, id, data, rev, deleted })
        }
        if (!page.more) return state
        start = page.continuation
      }
    }
    assert.deepEqual(await fold('fresh', []), indexed(expected))
    assert.deepEqual(await fold(cached.continuation, cached.value.records), indexed(expected))
    assert.deepEqual(await sync.changes(cached.continuation, 1), { resync: true })
  })
}

test('each revision and its current record both need source approval', async t => {
  const { db, members, put } = await fixture(t)
  await put('documents', 'source', { owner: account, visibility: 'Workspace' })
  await put('activity', 'work', { title: 'earlier' })
  await put('activity', 'work', { title: 'current' }, 2)
  const sync = reads.syncRead(db, members, reader, async (_tx, _scope, batch) =>
    new Map(batch.filter(record => record.rev === 2).map(record => [record, { documents: ['source'] }])))
  const page = await sync.changes('fresh', 5)
  assert.ok(!page.resync)
  assert.deepEqual(page.changes.map(change => [change.id, change.rev]), [['source', 1], ['work', 2]])
})

test('the owner hears of a removed project with its metadata, a member doesn’t, and the next page starts after the hidden tail', async t => {
  const { db, members, put, sync: colleague } = await fixture(t)
  const sync = reads.syncRead(db, members, owner)
  await put('projects', 'p', { team: null, files: [] })
  const first = await sync.snapshot()
  assert.ok(first)
  const gone = await put('projects', 'p', null, 2)
  await put('documents', 'private', { owner: person, visibility: 'Restricted' })
  const page = await sync.changes(first.continuation, 1)
  assert.ok(page && !page.resync)
  assert.deepEqual(page.changes, [{ seq: gone, collection: 'projects', id: 'p', data: null,
    op: 'delete', rev: 2, deleted: true, mutationId: 'projects:p:2', origin: 'server:probe' }])
  assert.ok(!('seq' in page))
  const theirs = await colleague.changes('fresh', 5)
  assert.ok(!theirs.resync)
  assert.deepEqual(theirs.changes.filter(change => change.collection === 'projects'), [])
  assert.deepEqual((await sync.snapshot())?.value, { records: [], numbers: {} })
  const next = await put('documentTemplates', 'template', {})
  const resumed = await sync.changes(page.continuation, 1)
  assert.ok(resumed && !resumed.resync)
  assert.deepEqual(resumed.changes.map(change => change.seq), [next])
})

test('a reader without prior access sees an empty page after private records are removed', async t => {
  const { db, put, members } = await fixture(t)
  const sync = reads.syncRead(db, members, reader, async (_tx, _scope, batch) =>
    new Map(batch.filter(record => record.deleted).map(record => [record, { documents: [], allowWithoutDocuments: true }])))
  await put('documents', 'closed', { owner: account, visibility: 'Restricted' })
  await put('activity', 'private', { document: 'closed' })
  const prior = await sync.snapshot()
  assert.ok(prior)
  await put('documents', 'closed', null, 2)
  await put('activity', 'private', null, 2)
  for (const start of ['fresh', prior.continuation] as const) {
    const page = await sync.changes(start, 1)
    assert.ok(!page.resync)
    assert.deepEqual(page.changes, [])
  }
})

test('complete replay ends on the snapshot across kinds, readers and hidden heads', async t => {
  const { db, members, put } = await fixture(t)
  const kinds = [...Object.keys(inventory), 'unknownKind', 'constructor']
  let seed = 617
  const pick = (length: number) => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0
    return seed % length
  }
  const check = async () => {
    for (const who of [reader, owner]) {
      for (const bound of [true, false]) {
        const sync = reads.syncRead(db, members, who, bound ? async (_tx, _scope, batch) =>
          new Map(batch.filter(row => row.data?.['document']).map(row => [row, { documents: [String(row.data?.['document'])] }])) : undefined)
        let start: symbol | 'fresh' = 'fresh'
        const state = indexed([])
        for (;;) {
          const page = await sync.changes(start, 37)
          assert.ok(!page.resync)
          for (const { collection, id, data, rev, deleted } of page.changes) {
            const key = JSON.stringify([collection, id])
            if (deleted) state.delete(key)
            else state.set(key, { collection, id, data, rev, deleted })
          }
          if (!page.more) break
          start = page.continuation
        }
        assert.deepEqual(state, indexed((await sync.snapshot())?.value.records ?? []))
      }
    }
  }
  await put('documents', 'open', { owner: account, visibility: 'Workspace' })
  await put('documents', 'closed', { owner: account, visibility: 'Restricted' })
  for (const kind of kinds) await put(kind, 'initial', {}, 1, personCollections.includes(kind) ? person : null)
  await check()
  for (let round = 0; round < 6; round++) {
    for (let i = 0; i < 23; i++) {
      const kind = kinds[pick(kinds.length)]!
      const by = personCollections.includes(kind) ? [account, person, null][pick(3)] : null
      const id = [round, i].join('-')
      await put(kind, id, { document: 'open', n: 1 }, 1, by)
      if (pick(2)) await put(kind, id, pick(3) ? { document: 'closed', n: 2 } : null, 2, by)
    }
    await put('activity', 'shown-' + round, { document: 'open' })
    await put('activity', 'hidden-' + round, { document: 'closed' })
    await put('documents', 'secret-' + round, { owner: account, visibility: 'Restricted' })
    await check()
  }
})

test('a guest alone in a workspace gets guest rows from every sync read', async t => {
  const { db, put } = await fixture(t)
  await put('documents', 'closed', { owner: account, visibility: 'Restricted' })
  const shown = await put('documentTemplates', 'open', {})
  await put('settings', 'one', {})
  const guest = reads.syncRead(db, { membershipIn: async () => ({ role: 'Guest', sole: true, rightsRevision: '0' }) }, reader)
  const snapshot = (await guest.snapshot())?.value
  assert.deepEqual(snapshot?.records.map(record => record.id), ['open'])
  const page = await guest.changes('fresh', 9)
  assert.ok(!page.resync)
  assert.deepEqual(page.changes.map(change => change.seq), [shown])
})

test('the pages after a snapshot start behind every change before it, hidden ones too', async t => {
  const { db, put, sync } = await fixture(t)
  await put('documentTemplates', 'shown', {})
  await put('settings', 'before', {})
  const snapshot = await sync.snapshot()
  assert.ok(snapshot)
  await put('settings', 'after', {})
  await db.query("update workspace_changes set collection = 'documentTemplates' where account_id = $1", [account])
  const page = await sync.changes(snapshot.continuation, 9)
  assert.ok(!page.resync)
  assert.deepEqual(page.changes.map(change => change.id), ['after'])
})

import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { Row, Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { documentSharing } from './documentSharing.ts'
import { LIMITS } from './limits.ts'
import { sharingHistory } from './sharingHistory.ts'

const scope = { workspace: 'w', collection: 'documents', id: 'd' }
const empty = { owner: undefined, access: undefined, draft: undefined, visibility: undefined, team: undefined, project: undefined }
const row = (rev: number, data: Row = empty) => ({ ...scope, rev, data, deleted: false })
const locked = (rev: number) => ({ ...row(rev), workspaceOwner: 'o' })
const grant = { person: 'p', role: 'Can edit' }
const editor = { person: 'e', workspaceOwner: 'o', role: 'Can edit', guest: false, members: new Set(['o', 'p', 'e']) } as const

async function fixture(t: TestContext, run: (tx: Tx, reads: string[], add: (rev: number, data?: unknown, op?: string, target?: typeof scope) => Promise<void>) => Promise<void>) {
  const platform = await testPlatform()
  t.after(() => platform.close())
  await platform.db.tx(async tx => {
    await tx.query('create temporary table workspace_changes (seq bigserial, account_id text, collection text, id text, rev bigint, data jsonb, op text) on commit drop')
    const reads: string[] = []
    const counted: Tx = {
      ...tx,
      async query<R extends Row>(sql: string, params?: readonly unknown[]) {
        const result = await tx.query<R>(sql, params)
        reads.push(JSON.stringify(result.rows))
        return result
      },
    }
    await run(counted, reads, async (rev, data = {}, op = 'put', target = scope) => {
      await tx.query('insert into workspace_changes (account_id,collection,id,rev,data,op) values ($1,$2,$3,$4,$5,$6)', [target.workspace, target.collection, target.id, rev, JSON.stringify(data), op])
    })
  })
}

test('locked and pending bases need no database read', t => fixture(t, async (tx, reads) => {
  const base = { data: {}, intervening: [] }
  assert.deepEqual(await sharingHistory(tx, locked(2), 2, []), base)
  assert.deepEqual(await sharingHistory(tx, locked(2), 1, [row(1)]), base)
  for (const rev of [0, '1', 1.5, undefined, 3, Number.MAX_SAFE_INTEGER + 1]) assert.equal(await sharingHistory(tx, locked(2), rev, []), null)
  assert.equal(await sharingHistory(tx, locked(Number.MAX_SAFE_INTEGER), 1, []), null)
  assert.equal(await sharingHistory(tx, locked(2), 1, [{ ...row(1), id: 'other' }]), null)
  assert.equal(await sharingHistory(tx, locked(2), 1, [{ ...row(1), deleted: true }]), null)
  assert.equal(await sharingHistory(tx, locked(2), 1, [row(1, { owner: undefined, access: undefined })]), null)
  assert.equal(reads.length, 0)
}))

test('one scoped read joins transaction writes and pending changes using sharing fields only', t => fixture(t, async (tx, reads, add) => {
  await add(1, { team: null, draft: false, project: 'p', visibility: 'Restricted', body: 'hidden body', title: 'hidden title' })
  for (const target of [{ ...scope, workspace: 'other' }, { ...scope, id: 'other' }, { ...scope, collection: 'issues' }]) await add(2, { owner: 'other' }, 'put', target)
  await add(2, { owner: 'o', access: [grant], visibility: 'hidden place', body: 'hidden'.repeat(100000) }, 'patch')
  const history = await sharingHistory(tx, locked(4), 1, [row(3)])
  assert.deepEqual(history, {
    data: { team: null, draft: false, project: 'p', visibility: 'Restricted' },
    intervening: [{ owner: 'o', access: [grant] }, { owner: undefined, access: undefined }],
  })
  assert.equal(reads.length, 1)
  assert.doesNotMatch(reads[0]!, /hidden|other/)
  assert.equal(documentSharing({}, history, { access: [grant] }, editor).status, 'conflict')
}))

test('the revision interval excludes earlier history and the locked endpoint', t => fixture(t, async (tx, reads, add) => {
  await add(1, null, 'delete')
  await add(2, { owner: 'o' })
  await add(3, {})
  assert.deepEqual(await sharingHistory(tx, locked(3), 2, []), { data: { owner: 'o' }, intervening: [] })
  assert.equal(reads.length, 1)
}))

test('gaps, duplicate revisions and overlap with pending records invalidate evidence', t => fixture(t, async (tx, reads, add) => {
  await add(1)
  await add(3)
  assert.equal(await sharingHistory(tx, locked(4), 1, []), null)
  assert.equal(await sharingHistory(tx, locked(4), 1, [row(2), row(3)]), null)
  await add(2)
  assert.equal(await sharingHistory(tx, locked(4), 1, []), null)
  await add(3)
  assert.equal(await sharingHistory(tx, locked(4), 1, []), null)
  assert.equal(reads.length, 4)
}))

test('deleted and malformed revisions cannot establish absence', t => fixture(t, async (tx, reads, add) => {
  await add(1)
  await add(2, {}, 'delete')
  await add(3)
  assert.equal(await sharingHistory(tx, locked(4), 1, []), null)
  await add(4, { access: null })
  assert.equal(await sharingHistory(tx, locked(5), 4, []), null)
  await add(5, [])
  assert.equal(await sharingHistory(tx, locked(6), 5, []), null)
  assert.equal(reads.length, 3)
}))

test('a bounded projection budget covers stored and pending evidence together', t => fixture(t, async (tx, reads, add) => {
  const data = { owner: 'x'.repeat(LIMITS.recordBytes / 2 + 1) }
  await add(1, data)
  await add(2, data)
  assert.equal(await sharingHistory(tx, locked(3), 1, []), null)
  assert.ok(reads[0]!.length < 1000)
  await add(3, data)
  assert.equal(await sharingHistory(tx, locked(5), 3, [row(4, { ...empty, ...data })]), null)
  assert.ok(reads[1]!.length < 1000)
  assert.equal(await sharingHistory(tx, locked(6), 4, [row(4, { ...empty, ...data }), row(5, { ...empty, ...data })]), null)
  assert.equal(reads.length, 2)
}))

test('the revision window takes one query at its limit and none beyond it', t => fixture(t, async (tx, reads, add) => {
  for (let rev = 1; rev <= 32; rev++) await add(rev)
  const result = await sharingHistory(tx, locked(33), 1, [])
  assert.equal(result?.intervening.length, 31)
  assert.equal(await sharingHistory(tx, locked(34), 1, []), null)
  assert.equal(reads.length, 1)
}))

test('stored and pending changes preserve a removal even when the final list matches the base', t => fixture(t, async (tx, reads, add) => {
  await add(1)
  const pending = [row(2, { owner: undefined, access: [grant] }), row(3)]
  const result = await sharingHistory(tx, locked(4), 1, pending)
  assert.deepEqual(documentSharing({}, result, { access: [grant] }, editor), { status: 'conflict', reason: 'recipient_changed' })
  assert.equal(reads.length, 1)
}))

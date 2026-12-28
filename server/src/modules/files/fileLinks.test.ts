import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import type { Tx } from '../../platform/index.ts'
import { testPlatform } from '../../platform/testing/index.ts'
import { checkFileLinks } from './fileLinks.ts'

const platform = await testPlatform()
after(() => platform.close())
const actor = { workspace: 'w', person: 'p' }
const member = { ...actor, role: 'Member' } as const
const target = { kind: 'document', id: 'd' } as const
const change = { actor, target, previous: [], next: ['f'] }
const file = { workspace: 'w', id: 'f', source: 'upload', binding: { kind: 'upload', uploader: 'p', everHeld: false } } as const
const before = { ...actor, file: 'f', holders: [], original: null } as const
const destination = { ...actor, file: 'f', target, writable: true }
const proof = { file, before, destination }
const verified = { member, files: [proof] }

async function fixture(run: (tx: Tx) => Promise<void>) {
  await platform.db.tx(async tx => {
    await tx.query('create temporary table files_files(id text primary key, account_id text, source text) on commit drop')
    await tx.query("insert into files_files values ('f','w','upload'), ('g','w','upload'), ('foreign','other','upload')")
    await run(tx)
  })
}

test('each added file is read once, in the writing transaction', () => fixture(async tx => {
  let calls = 0
  const load = async (conn: Tx, ids: readonly string[]) => {
    assert.equal(conn, tx)
    assert.deepEqual(ids, ['f'])
    calls++
    return verified
  }
  assert.equal(await checkFileLinks(tx, { ...change, previous: ['old'], next: ['old', 'f', 'f'] }, load), true)
  assert.equal(await checkFileLinks(tx, { ...change, previous: ['old', 'f'] }, load), true)
  assert.equal(calls, 1)
  await tx.query('delete from files_files')
  assert.equal(await checkFileLinks(tx, change, load), false)
}))

test('a write goes on when every added file is stored in the workspace and verified', () => fixture(async tx => {
  for (const id of ['foreign', 'missing', ' ', 'f\0']) {
    const row = { file: { ...file, id }, before: { ...before, file: id }, destination: { ...destination, file: id } }
    assert.equal(await checkFileLinks(tx, { ...change, next: [id] }, async () => ({ member, files: [row] })), false)
  }
  const batch = { ...change, next: ['f', 'g'] }
  const second = { file: { ...file, id: 'g' }, before: { ...before, file: 'g' }, destination: { ...destination, file: 'g' } }
  for (const files of [[proof], [proof, proof], [proof, { ...second, destination: { ...second.destination, writable: false } }]]) {
    assert.equal(await checkFileLinks(tx, batch, async () => ({ member, files })), false)
  }
  assert.equal(await checkFileLinks(tx, batch, async () => ({ member, files: [second, proof] })), true)
  await tx.query("update files_files set source = 'run'")
  assert.equal(await checkFileLinks(tx, change, async () => verified), false)
}))

test('a new link is decided for its own reader and destination', () => fixture(async tx => {
  assert.equal(await checkFileLinks(tx, change, async () => null), false)
  assert.equal(await checkFileLinks(tx, { ...change, actor: { ...actor, person: 'other' } }, async () => verified), false)
  assert.equal(await checkFileLinks(tx, { ...change, target: { ...target, id: 'other' } }, async () => verified), false)
  const held = { ...file, binding: { ...file.binding, everHeld: true } }
  const circular = { file: held, before: { ...before, holders: [{ ...target, state: 'readable' }] }, destination } as const
  assert.equal(await checkFileLinks(tx, change, async () => ({ member, files: [circular] })), false)
}))

test('restoring a file link checks the requested version', () => fixture(async tx => {
  const held = { ...file, binding: { ...file.binding, everHeld: true } }
  const history = { ...actor, file: 'f', document: 'd', version: 2, state: 'readable', listing: 'checkedAtSave' } as const
  const load = async () => ({ member, files: [{ file: held, before, destination, history }] })
  assert.equal(await checkFileLinks(tx, change, load), false)
  assert.equal(await checkFileLinks(tx, { ...change, restoreWholeVersion: 3 }, load), false)
  assert.equal(await checkFileLinks(tx, { ...change, restoreWholeVersion: 2 }, load), true)
}))

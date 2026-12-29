import assert from 'node:assert/strict'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import { testApp } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { revisionLocks } from './testing/locks.ts'
import { membersFor } from './testing/members.ts'

async function studio(t: TestContext) {
  const { app, platform } = await testApp([identity])
  t.after(() => platform.close())
  const { db } = platform
  const service = identity.start(platform, () => { throw new Error('Unexpected dependency') })
  const { accountId: owner, headers } = await testSignIn(app, platform)
  const { accountId: person } = await testSignIn(app, platform)
  const { accountId: other } = await testSignIn(app, platform)
  const made = await app.request('/api/auth/workspace', { method: 'POST', headers, body: JSON.stringify({ name: 'Studio' }) })
  assert.equal(made.status, 201)
  const members = membersFor(db, owner)
  await members.allowSeveral()
  const read = (id: AccountId) => db.tx(tx => service.membershipIn(tx, { workspace: owner, person: id }))
  const join = (tx?: Tx) => members.join(person, 'Member', tx)
  const promote = () => members.setRole(person, 'Admin')
  const leave = () => members.leave(person)
  const changed = async (work: () => Promise<unknown>, people: AccountId[]) => {
    const before = await members.revisions()
    await work()
    const after = await members.revisions()
    for (const id of people) {
      assert.ok(after.get(id))
      assert.notEqual(after.get(id), before.get(id))
    }
  }
  return { db, platform, members, owner, person, other, read, join, promote, leave, changed }
}

test('joining gives the newcomer and every current member a fresh revision', async t => {
  const { members, owner, person, other, join, changed } = await studio(t)
  await members.join(other, 'Admin')
  await changed(join, [owner, person, other])
})

test('a change of role advances everyone in the workspace', async t => {
  const { members, owner, person, other, join, promote, read, changed } = await studio(t)
  await members.join(other, 'Member')
  await join()
  await changed(promote, [owner, person, other])
  assert.equal((await read(person))?.role, 'Admin')
})

test('leaving advances the person who leaves and everyone who stays', async t => {
  const { members, owner, person, other, read, join, leave, changed } = await studio(t)
  await members.join(other, 'Member')
  await join()
  await changed(leave, [owner, person, other])
  assert.equal(await read(person), null)
})

test('a returning member and an owner alone again cannot reuse their old revisions', async t => {
  const { owner, person, read, join, leave } = await studio(t)
  const first = await read(owner)
  await join()
  const joined = await read(person)
  await leave()
  const alone = await read(owner)
  assert.equal(alone?.sole, false)
  assert.notEqual(alone?.rightsRevision, first?.rightsRevision)
  await join()
  assert.notEqual((await read(person))?.rightsRevision, joined?.rightsRevision)
})

test('the membership and both revisions are visible together and roll back together', async t => {
  const { db, owner, person, read, join, members } = await studio(t)
  await assert.rejects(db.tx(async tx => {
    await join(tx)
    const inside = await tx.query('select person_id from identity_reader_revisions where account_id = $1', [owner])
    assert.equal(inside.rowCount, 2)
    assert.equal(await read(person), null)
    throw new Error('Roll back')
  }), /Roll back/)
  assert.equal(await read(person), null)
  assert.equal((await members.revisions()).size, 0)
  assert.equal((await read(owner))?.sole, true)
})

test('all three membership changes lock people in order before the workspace and revisions', async t => {
  const { platform, join, promote, leave } = await studio(t)
  const finish = platform.recordLocks([
    { kind: 'people', sql: /identity_members.*order by person_id.*for update/is },
    { kind: 'workspace', sql: /'workspace:'/ },
    revisionLocks,
  ])
  await join()
  await promote()
  await leave()
  assert.deepEqual(finish().filter(one => one.kinds.length).map(one => one.kinds), Array.from({ length: 3 }, () => ['people', 'workspace', 'revisions']))
})

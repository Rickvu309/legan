import assert from 'node:assert/strict'
import { readdir, readFile } from 'node:fs/promises'
import { test, type TestContext } from 'node:test'
import type { AccountId, Tx } from '../../platform/index.ts'
import { testApp, untilWaiting } from '../../platform/testing/index.ts'
import { identity, testSignIn } from './index.ts'
import { revisionLocks } from './testing/locks.ts'
import { membersFor } from './testing/members.ts'

async function studio(t: TestContext) {
  const { app, platform } = await testApp([identity])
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
  const actor = { workspace: owner, person: owner }
  const heard: string[] = []
  let flushed = Promise.withResolvers<void>()
  const stop = await db.listen('membership_test', value => {
    if (value === 'flush') flushed.resolve()
    else if (value) heard.push(value)
  })
  t.after(async () => { await stop(); await platform.close() })
  const wakes = async () => {
    flushed = Promise.withResolvers<void>()
    await db.query("select pg_notify('membership_test', 'flush')")
    await flushed.promise
    return heard.splice(0)
  }
  const seen: string[] = []
  const lockWorkspace = async (tx: Tx) => {
    await tx.query("select pg_advisory_xact_lock(hashtextextended('workspace:' || $1, 0))", [owner])
  }
  const changes = service.memberships({
    lockWorkspace,
    membershipWrite(by, target, role) {
      if (!by.role) return { kind: 'refused', as: 'missing' }
      if (by.role === 'Member' && !(by.person === target?.person && !role)) return { kind: 'refused', as: 'forbidden' }
      return { kind: 'allowed' }
    },
    async joined(_tx, reader, role) { seen.push(reader.person, role) },
    async leaving(_tx, reader, self) { seen.push(reader.person, self ? 'left' : 'removed') },
    async wake(tx, workspace) { await tx.query("select pg_notify('membership_test', $1)", [workspace]) },
  })
  const apply = (work: (tx: Tx) => Promise<{ kind: string }>, tx?: Tx) => {
    const run = async (q: Tx) => assert.equal((await work(q)).kind, 'allowed')
    return tx ? run(tx) : db.tx(run)
  }
  const join = (tx?: Tx) => apply(q => changes.join(q, actor, person, 'Member'), tx)
  const promote = (tx?: Tx) => apply(q => changes.setMembership(q, actor, person, { role: 'Admin' }), tx)
  const leave = (tx?: Tx) => apply(q => changes.leave(q, actor, person), tx)
  const changed = async (work: () => Promise<unknown>, people: AccountId[]) => {
    const before = await members.revisions()
    await work()
    const after = await members.revisions()
    for (const id of people) {
      assert.ok(after.get(id))
      assert.notEqual(after.get(id), before.get(id))
    }
  }
  return { changes, actor, lockWorkspace, wakes, seen, db, platform, members, owner, person, other, read, join, promote, leave, changed }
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

test('each change runs its effects for the right person and wakes the workspace only on commit', async t => {
  const { owner, person, join, promote, leave, db, wakes, seen, read } = await studio(t)
  for (const work of [join, promote, leave]) {
    const before = await read(person)
    await assert.rejects(db.tx(async tx => {
      await work(tx)
      throw new Error('Roll back')
    }), /Roll back/)
    assert.deepEqual(await read(person), before)
    assert.deepEqual(await wakes(), [])
    seen.length = 0
    await db.tx(async tx => {
      await work(tx)
      assert.deepEqual(await wakes(), [])
    })
    assert.deepEqual(await wakes(), [owner])
    assert.deepEqual(seen, work === join ? [person, 'Member'] : work === leave ? [person, 'removed'] : [])
  }
})

test('the Owner stays and a Member may leave but cannot grant a role', async t => {
  const { owner, person, other, actor, changes, members, join, db, seen, wakes } = await studio(t)
  await join()
  const reader = { workspace: owner, person }
  const before = await members.revisions()
  await db.tx(async tx => {
    for (const decision of [
      await changes.leave(tx, actor, owner),
      await changes.setMembership(tx, actor, owner, { role: 'Admin' }),
      await changes.setMembership(tx, actor, person, { role: 'Owner' }),
      await changes.join(tx, actor, other, 'Guest'),
      await changes.join(tx, actor, other, 'Owner'),
      await changes.join(tx, reader, other, 'Member'),
      await changes.setMembership(tx, reader, person, { role: 'Admin' }),
    ]) assert.equal(decision.kind, 'refused')
  })
  assert.deepEqual(await members.revisions(), before)
  assert.deepEqual(await wakes(), [owner])
  assert.equal((await db.tx(tx => changes.leave(tx, reader, person))).kind, 'allowed')
  assert.deepEqual(seen, [person, 'Member', person, 'left'])
})

test('a save reads membership under the workspace lock on either side of every change', async t => {
  for (const first of [true, false]) {
    const { db, platform, owner, person, join, promote, leave, lockWorkspace } = await studio(t)
    const save = async (tx: Tx) => {
      await lockWorkspace(tx)
      return (await tx.query<{ role: string }>('select role from identity_members where account_id = $1 and person_id = $2', [owner, person])).rows[0]?.role
    }
    for (const [work, before, after] of [[join, undefined, 'Member'], [promote, 'Member', 'Admin'], [leave, 'Admin', undefined]] as const) {
      let blocked: Promise<unknown> | undefined
      await db.tx(async tx => {
        if (first) {
          await work(tx)
          blocked = db.tx(save)
        } else {
          await lockWorkspace(tx)
          blocked = work()
        }
        await untilWaiting(platform, 1)
        if (!first) assert.equal(await save(tx), before)
      })
      const answer = await blocked
      if (first) assert.equal(answer, after)
      assert.equal(await db.tx(save), after)
    }
  }
})

test('only workspace creation and the membership functions write members in product code', async () => {
  const root = new URL('./', import.meta.url)
  const writes: string[] = []
  for (const path of await readdir(root, { recursive: true })) {
    if (!path.endsWith('.ts') || path.endsWith('.test.ts') || path.includes('testing/')) continue
    const source = await readFile(new URL(path, root), 'utf8')
    for (const match of source.matchAll(/\b(insert\s+into|delete\s+from|update|merge\s+into|truncate)\s+identity_members\b/gi)) writes.push(path + ' ' + match[1])
  }
  assert.deepEqual(writes.toSorted(), [
    'index.ts insert into',
    'memberships.ts delete from',
    'memberships.ts insert into',
    'memberships.ts update',
  ])
})

test('keeping the same role succeeds without raising a revision or waking a reader', async t => {
  const { db, actor, changes, members, join, person, owner, wakes } = await studio(t)
  await join()
  assert.deepEqual(await wakes(), [owner])
  const before = await members.revisions()
  assert.equal((await db.tx(tx => changes.setMembership(tx, actor, person, { role: 'Member' }))).kind, 'allowed')
  assert.deepEqual(await members.revisions(), before)
  assert.deepEqual(await wakes(), [])
})

test('a joining account and its erasure finish in either order', async t => {
  const { db, platform, person, other, actor, changes, join, read } = await studio(t)
  const erase = 'delete from identity_accounts where id = $1'
  let erased: Promise<unknown> | undefined
  await db.tx(async tx => {
    await join(tx)
    erased = db.query(erase, [person])
    await untilWaiting(platform, 1)
  })
  await erased
  assert.equal(await read(person), null)
  let joined: Promise<unknown> | undefined
  await db.tx(async tx => {
    await tx.query(erase, [other])
    joined = db.tx(q => changes.join(q, actor, other, 'Member'))
    await untilWaiting(platform, 1)
  })
  assert.deepEqual(await joined, { kind: 'refused', as: 'missing' })
  assert.equal(await read(other), null)
})

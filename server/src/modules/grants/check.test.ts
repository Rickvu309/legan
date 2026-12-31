import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { connections, EVERYWHERE } from './testing/connections.ts'

const HOUR = 60 * 60_000

test('a token opens its connection, with the level and places the person chose', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { access, id } = await c.connect(reader, { level: 'suggest', projects: ['portal'], repositories: [] })
  const grant = { id, ...reader, agent: 'Stand-in', level: 'suggest', projects: ['portal'], repositories: [] }
  assert.deepEqual(await c.grants.check(access), grant)
  assert.deepEqual(await c.hold(id), grant)
})

test('an unknown token, a refresh token, an expired one and one of an ended connection are refused', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const [old, ended] = [await c.connect(reader), await c.connect(reader)]
  for (const token of ['', 'unknown', old.refresh]) assert.equal(await c.grants.check(token), null)
  assert.equal(await c.grants.disconnect(reader, ended.id), true)
  assert.equal(await c.grants.check(ended.access), null)
  assert.equal(await c.hold(ended.id), null)
  assert.equal(await c.hold(newId('grant')), null)
  c.clock.advance(HOUR - 1)
  assert.equal((await c.grants.check(old.access))?.id, old.id)
  c.clock.advance(1)
  assert.equal(await c.grants.check(old.access), null)
})

test('a person who left the workspace is refused, and nobody else is', async t => {
  const c = await connections(t)
  const [leaving, stays] = [await c.person(), await c.person('Workshop')]
  const [left, kept] = [await c.connect(leaving), await c.connect(stays)]
  await c.leave(leaving)
  assert.deepEqual([await c.grants.check(left.access), await c.hold(left.id)], [null, null])
  assert.equal((await c.grants.check(kept.access))?.id, kept.id)
})

test('the switch decides for a call and inside a write: off for everyone, or only for the workspaces on the list', async t => {
  const c = await connections(t)
  const [listed, other] = [await c.person(), await c.person('Workshop')]
  const [mine, theirs] = [await c.connect(listed), await c.connect(other)]
  const opens = async (mcp: Parameters<typeof c.start>[0]) => {
    const { grants } = c.start(mcp)
    return Promise.all([mine, theirs].map(async ({ access, id }) => [(await grants.check(access)) !== null, (await c.db.tx(tx => grants.hold(tx, id))) !== null]))
  }
  const accounts = new Set([listed.workspace])
  assert.deepEqual(await opens({ mode: 'on' }), [[true, true], [true, true]])
  assert.deepEqual(await opens({ mode: 'list', accounts }), [[true, true], [false, false]])
  assert.deepEqual(await opens({ mode: 'list', accounts: new Set([other.workspace]) }), [[false, false], [true, true]])
  assert.deepEqual(await opens({ mode: 'off', accounts }), [[false, false], [false, false]])
  assert.equal(await c.start({ host: null }).grants.check(mine.access), null)
})

test('a disconnect waits for a write that holds the connection, and every write after it is refused', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { access, id } = await c.connect(reader)
  const write = await c.write(id)
  assert.equal(write.grant?.id, id)
  const ended = c.grants.disconnect(reader, id)
  await untilWaiting(c.platform, 1)
  assert.equal((await c.grants.check(access))?.id, id)
  await write.end()
  assert.equal(await ended, true)
  assert.deepEqual([await c.grants.check(access), await c.hold(id)], [null, null])
})

test('a look says what a hold says, in a transaction that only reads and without waiting for a write', async t => {
  const c = await connections(t)
  const [reader, leaving] = [await c.person(), await c.person('Workshop')]
  const look = (id: Parameters<typeof c.hold>[0]) => c.db.tx(async tx => {
    await tx.query('set transaction read only')
    return c.grants.look(tx, id)
  })
  const [kept, ended, left] = [await c.connect(reader), await c.connect(reader), await c.connect(leaving)]
  assert.deepEqual(await look(kept.id), await c.hold(kept.id))
  assert.equal((await look(left.id))?.id, left.id)
  await c.grants.disconnect(reader, ended.id)
  await c.leave(leaving)
  assert.deepEqual([await look(ended.id), await look(left.id), await look(newId('grant'))], [null, null, null])
  const write = await c.write(kept.id)
  assert.equal((await look(kept.id))?.id, kept.id)
  await write.end()
  const { grants } = c.start({ mode: 'off' })
  assert.equal(await c.db.tx(tx => grants.look(tx, kept.id)), null)
})

test('a write that waits for a disconnect is refused, and one just before it is not', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const [first, second] = [await c.connect(reader), await c.connect(reader)]
  assert.deepEqual(await c.queued(first.id, [() => c.grants.disconnect(reader, first.id), () => c.hold(first.id)]), [true, null])
  const [held, ended] = await c.queued(second.id, [() => c.hold(second.id), () => c.grants.disconnect(reader, second.id)])
  assert.deepEqual([(held as { id: string } | null)?.id, ended, await c.hold(second.id)], [second.id, true, null])
})

test('a level, projects or repositories that shrink between two writes hold for the second one', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const start = { level: 'act', projects: ['portal', 'mobile'], repositories: ['portal', 'mobile'] } as const
  for (const less of [{ level: 'read' }, { projects: ['portal'] }, { repositories: [] }] as const) {
    const { access, id } = await c.connect(reader, start)
    const before = { id, ...reader, agent: 'Stand-in', ...start }
    const after = { ...before, ...less }
    const write = await c.write(id)
    assert.deepEqual(write.grant, before)
    const changed = c.change(reader, id, start, { ...start, ...less })
    await untilWaiting(c.platform, 1)
    await write.end()
    assert.deepEqual(await changed, after)
    assert.deepEqual([await c.hold(id), await c.grants.check(access)], [after, after])
    const back = { ...before, ...EVERYWHERE }
    assert.deepEqual(await c.queued(id, [() => c.change(reader, id, after, EVERYWHERE), () => c.hold(id)]), [back, back])
    assert.deepEqual(await c.queued(id, [() => c.change(reader, id, EVERYWHERE, { ...start, ...less }), () => c.hold(id)]), [after, after])
  }
})

test('a write that waited for its connection asks for the membership only then', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { id } = await c.connect(reader)
  const { promise: free, resolve } = Promise.withResolvers<void>()
  const holder = c.db.tx(async tx => {
    await tx.query('select 1 from grants_grants where id = $1 for update', [id])
    await free
  })
  const held = c.hold(id)
  try {
    await untilWaiting(c.platform, 1)
    await c.leave(reader)
  } finally {
    resolve()
  }
  await holder
  assert.equal(await held, null)
})

test('a person who leaves during a write does not undo it, and the next write is refused as soon as they have left', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { access, id } = await c.connect(reader)
  const write = await c.write(id)
  assert.equal(write.grant?.id, id)
  await c.leave(reader)
  await write.end()
  assert.deepEqual([await c.grants.check(access), await c.hold(id)], [null, null])
})

test('a person who became a guest is refused, and works again as a full member unless they left in between', async t => {
  const c = await connections(t)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  const [{ access, id }, own] = [await c.connect(shared), await c.connect(guest)]
  const { setRole } = membersFor(c.db, owner.workspace)
  const opens = async () => [(await c.grants.check(access)) !== null, (await c.hold(id)) !== null]
  for (const role of ['Admin', 'Member'] as const) {
    await setRole(guest.person, role)
    assert.deepEqual(await opens(), [true, true], role)
    await setRole(guest.person, 'Guest')
    assert.deepEqual(await opens(), [false, false], role)
    assert.equal((await c.grants.check(own.access))?.id, own.id)
  }
  await setRole(guest.person, 'Member')
  assert.deepEqual(await opens(), [true, true])
  await setRole(guest.person, 'Guest')
  assert.equal(await c.remove(owner, shared), 200)
  await c.join(owner, guest)
  assert.deepEqual(await opens(), [false, false])
})

test('a role that changes while a write waits for its connection counts for that write', async t => {
  const c = await connections(t)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  const { id } = await c.connect(shared)
  const { setRole } = membersFor(c.db, owner.workspace)
  for (const [before, after, isHeld] of [['Member', 'Guest', false], ['Guest', 'Member', true]] as const) {
    await setRole(guest.person, before)
    const write = await c.write(id)
    const waiting = c.hold(id)
    await untilWaiting(c.platform, 1)
    await setRole(guest.person, after)
    await write.end()
    assert.equal((await waiting) !== null, isHeld, `${before} to ${after}`)
  }
})

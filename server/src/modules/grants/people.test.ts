import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test } from 'node:test'
import type { Platform } from '../../platform/index.ts'
import { untilWaiting } from '../../platform/testing/index.ts'
import { ADDRESS, connections, EVERYWHERE } from './testing/connections.ts'

const MINUTE = 60_000
const OF_PEOPLE = ['grants_asks', 'grants_codes', 'grants_grants', 'grants_tokens']

test('the list names each connection of the person with its app, level, places and dates, and holds no secret', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const first = await c.connect(reader, { level: 'read', projects: ['portal'], repositories: [] })
  const connectedAt = c.clock.now()
  c.clock.advance(MINUTE)
  await c.grants.used(first.id)
  const usedAt = c.clock.now()
  c.clock.advance(MINUTE)
  const second = await c.connect(reader)
  await c.allow(reader)
  await c.grants.disconnect(reader, first.id)
  const now = c.clock.now()
  const list = await c.grants.list(reader)
  assert.deepEqual(list, [
    { id: second.id, ...reader, agent: 'Stand-in', ...EVERYWHERE, connectedAt: now, usedAt: null, endedAt: null },
    { id: first.id, ...reader, agent: 'Stand-in', level: 'read', projects: ['portal'], repositories: [], connectedAt, usedAt, endedAt: now },
  ])
  const said = JSON.stringify(list)
  for (const secret of [first.access, first.refresh, second.access, second.refresh]) {
    assert.equal(said.includes(secret), false)
    for (const form of ['hex', 'base64', 'base64url'] as const) assert.equal(said.includes(createHash('sha256').update(secret).digest(form)), false)
  }
})

test('another account, another person of the workspace and the same person in another workspace see and change nothing', async t => {
  const c = await connections(t)
  const [reader, other] = [await c.person(), await c.person('Workshop')]
  const { access, id } = await c.connect(reader)
  for (const stranger of [other, { workspace: reader.workspace, person: other.person }, { workspace: other.workspace, person: reader.person }]) {
    assert.deepEqual(await c.grants.list(stranger), [])
    assert.equal(await c.grants.change(stranger, id, { ...EVERYWHERE, level: 'full' }), null)
    assert.equal(await c.grants.disconnect(stranger, id), false)
  }
  assert.equal((await c.grants.check(access))?.level, 'act')
})

test('an ended connection stays ended: it can’t be changed, and ending it again says yes and keeps its date', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { id } = await c.connect(reader)
  const endedAt = c.clock.now()
  assert.equal(await c.grants.disconnect(reader, id), true)
  c.clock.advance(MINUTE)
  assert.equal(await c.grants.disconnect(reader, id), true)
  assert.equal(await c.grants.change(reader, id, EVERYWHERE), null)
  await c.grants.used(id)
  assert.deepEqual((await c.grants.list(reader)).map(one => [one.endedAt, one.usedAt]), [[endedAt, null]])
})

test('last used is written at most once a minute for each connection, and never waits for a write', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { id } = await c.connect(reader)
  const other = await c.connect(reader)
  const row = async (of = id) => (await c.db.query<{ version: string; used_at: Date | null }>('select xmin::text as version, used_at from grants_grants where id = $1', [of])).rows[0]
  await Promise.all(Array.from({ length: 5 }, () => c.grants.used(id)))
  const first = await row()
  assert.deepEqual(first?.used_at, c.clock.now())
  c.clock.advance(MINUTE - 1)
  await c.grants.used(id)
  assert.deepEqual(await row(), first)
  await c.grants.used(other.id)
  assert.deepEqual((await row(other.id))?.used_at, c.clock.now())
  c.clock.advance(1)
  const write = await c.write(id)
  await c.grants.used(id)
  assert.deepEqual(await row(), first)
  await write.end()
  await c.grants.used(id)
  assert.deepEqual((await row())?.used_at, c.clock.now())
})

test('erasing an account leaves no row of its connections, in its own workspace or another one, and keeps those of other people', async t => {
  const c = await connections(t)
  const [gone, stays] = [await c.person(), await c.person('Workshop')]
  const elsewhere = { workspace: stays.workspace, person: gone.person }
  for (const reader of [gone, elsewhere, stays]) {
    await c.connect(reader)
    await c.allow(reader)
  }
  const rows = async () => Promise.all(OF_PEOPLE.map(async table => (await c.db.query<{ row: string }>(`select t::text as row from ${table} t order by 1`)).rows.map(({ row }) => row)))
  const ids = (await c.db.query<{ id: string }>('select id from grants_grants where person_id = $1', [gone.person])).rows.map(({ id }) => id)
  assert.equal(ids.length, 4)
  const before = await rows()
  const names = (row: string) => [gone.person, ...ids].some(name => row.includes(name))
  await c.erase(gone)
  assert.deepEqual(await rows(), before.map(table => table.filter(row => !names(row))))
  for (const table of before) assert.deepEqual([table.filter(names).length > 0, table.some(row => !names(row))], [true, true])
})

test('an erase waits for a write of the account, and ends its connections before it deletes anything', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const { access, id } = await c.connect(reader)
  const write = await c.write(id)
  assert.equal(write.grant?.id, id)
  let atFirstDelete: unknown
  const erased = c.erase(reader, whenErasing(c.db, 'delete from grants_codes ', async () => {
    atFirstDelete = [await c.grants.check(access), (await c.grants.list(reader)).map(one => one.endedAt !== null)]
  }))
  await untilWaiting(c.platform, 1)
  assert.equal(await c.count('grants_grants'), 1)
  await write.end()
  await erased
  assert.deepEqual(atFirstDelete, [null, [true]])
  assert.equal(await c.count('grants_grants'), 0)
  assert.deepEqual([await c.grants.check(access), await c.hold(id)], [null, null])
})

function whenErasing(db: Platform['db'], part: string, meanwhile: () => Promise<void>): Platform['db'] {
  let isFirst = true
  return {
    ...db,
    tx: (work, limits) => db.tx(tx => work({
      ...tx,
      async query(sql, params) {
        const answer = await tx.query(sql, params)
        if (isFirst && sql.includes(part)) {
          isFirst = false
          await meanwhile()
        }
        return answer as never
      },
    }), limits),
  }
}

test('a refresh in the middle of an erase waits for it and finds nothing, for a connection in another workspace too', async t => {
  const c = await connections(t)
  const [first, second, stays] = [await c.person(), await c.person('Workshop'), await c.person('Bakery')]
  for (const reader of [first, { workspace: stays.workspace, person: second.person }]) {
    const { refresh } = await c.connect(reader)
    let late: Promise<unknown> | undefined
    await c.erase(reader, whenErasing(c.db, 'delete from grants_tokens ', async () => {
      late = c.store.refresh({ token: refresh, clientId: 'app-one' }, ADDRESS)
      await untilWaiting(c.platform, 1)
    }))
    assert.ok(late)
    assert.equal(await late, null)
    assert.deepEqual(await Promise.all(OF_PEOPLE.map(c.count)), [0, 0, 0, 0])
  }
})

test('once an erase has locked the connections, nobody can approve a new one for that account, as workspace or as person', async t => {
  const c = await connections(t)
  const [first, second, stays] = [await c.person(), await c.person('Workshop'), await c.person('Bakery')]
  for (const reader of [first, { workspace: stays.workspace, person: second.person }]) {
    const { ask } = await c.asked(reader)
    let late: unknown = 'not asked'
    await c.erase(reader, whenErasing(c.db, 'order by id for update', async () => {
      late = await c.store.answerAsk(ask, reader, EVERYWHERE)
    }))
    assert.equal(late, null)
    assert.equal(await c.count('grants_grants'), 0)
  }
})

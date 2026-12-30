import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Platform } from '../../platform/index.ts'
import { rehearseAccount, untilWaiting, waitFor } from '../../platform/testing/index.ts'
import { ADDRESS, connections, EVERYWHERE, MODULES } from './testing/connections.ts'
import { createTries } from './tries.ts'

const MINUTE = 60_000
const OF_PEOPLE = ['grants_asks', 'grants_codes', 'grants_grants', 'grants_tokens']
const NAMING_PEOPLE = [...OF_PEOPLE, 'grants_ask_tries']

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
    await createTries(c.platform).take(null, reader.person)
  }
  const rows = async () => Promise.all(NAMING_PEOPLE.map(async table => (await c.db.query<{ row: string }>(`select t::text as row from ${table} t order by 1`)).rows.map(({ row }) => row)))
  const ids = (await c.db.query<{ id: string }>('select id from grants_grants where person_id = $1', [gone.person])).rows.map(({ id }) => id)
  assert.equal(ids.length, 4)
  const before = await rows()
  const names = (row: string) => [gone.person, ...ids].some(name => row.includes(name))
  await c.erase(gone.person)
  assert.deepEqual(await rows(), before.map(table => table.filter(row => !names(row))))
  for (const table of before) assert.deepEqual([table.filter(names).length > 0, table.some(row => !names(row))], [true, true])
})

test('a rehearsal lets the connections of a person go from the workspace of someone else, and only theirs', async t => {
  const c = await connections(t)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  for (const reader of [owner, guest, shared]) {
    await c.connect(reader)
    await c.allow(reader)
    await c.asked(reader)
    await createTries(c.platform).take(null, reader.person)
  }
  const whose = async () => Promise.all(NAMING_PEOPLE.map(async table => {
    const { rows } = await c.db.query<{ person: string }>(
      table === 'grants_codes' || table === 'grants_tokens' ? `select distinct g.person_id as person from ${table} join grants_grants g on g.id = grant_id` : `select distinct person_id as person from ${table}`,
    )
    return rows.map(({ person }) => person).toSorted()
  }))
  assert.deepEqual(await whose(), NAMING_PEOPLE.map(() => [owner.person, guest.person].toSorted()))
  const { outcome } = await rehearseAccount(c.platform, MODULES, guest.person)
  assert.equal(outcome, 'erased')
  assert.deepEqual(await whose(), NAMING_PEOPLE.map(() => [owner.person]))
})

async function inOneWorkspace(t: TestContext) {
  const c = await connections(t)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  return { c, owner, guest, shared: { workspace: owner.workspace, person: guest.person } }
}

for (const [who, erasedOf] of [['the workspace', 'workspace'], ['the person', 'person']] as const) {
  test(`erasing ${who} of a connection waits for its write, and ends it before anything is deleted`, async t => {
    const { c, shared } = await inOneWorkspace(t)
    const { access, id } = await c.connect(shared)
    const write = await c.write(id)
    let atFirstDelete: unknown
    const erased = c.erase(shared[erasedOf], afterQuery(c.db, 'delete from grants_codes ', async () => {
      atFirstDelete = (await c.grants.list(shared)).map(one => one.endedAt !== null)
    }))
    await untilWaiting(c.platform, 1)
    assert.equal(await c.count('grants_grants'), 1)
    await write.end()
    await erased
    assert.deepEqual(atFirstDelete, [true])
    assert.equal(await c.count('grants_grants'), 0)
    assert.deepEqual([await c.grants.check(access), await c.hold(id)], [null, null])
  })

  test(`a refresh while ${who} of its connection is erased waits for the erase and finds nothing`, async t => {
    const { c, shared } = await inOneWorkspace(t)
    const { refresh } = await c.connect(shared)
    let late: Promise<unknown> | undefined
    await c.erase(shared[erasedOf], afterQuery(c.db, 'delete from grants_tokens ', async () => {
      late = c.store.refresh({ token: refresh, clientId: 'app-one' }, ADDRESS)
      await untilWaiting(c.platform, 1)
    }))
    assert.ok(late)
    assert.equal(await late, null)
    assert.deepEqual(await Promise.all(OF_PEOPLE.map(c.count)), [0, 0, 0, 0])
  })

  test(`once the erase of ${who} has locked the connections, nobody can approve a new one for it`, async t => {
    const { c, shared } = await inOneWorkspace(t)
    const { ask } = await c.asked(shared)
    let late: unknown = 'not asked'
    await c.erase(shared[erasedOf], afterQuery(c.db, 'order by id for update', async () => {
      late = await c.store.answerAsk(ask, shared, EVERYWHERE)
    }))
    assert.equal(late, null)
    assert.equal(await c.count('grants_grants'), 0)
  })

  test(`the erase of ${who} waits for an approval that is already running, and leaves nothing of it`, async t => {
    const { c, shared } = await inOneWorkspace(t)
    const { ask, verifier } = await c.asked(shared)
    let erased: Promise<unknown> | undefined
    let waitsFor: unknown
    const answer = await c.storeOn(afterQuery(c.db, 'insert into grants_codes ', async () => {
      erased = c.erase(shared[erasedOf])
      await untilWaiting(c.platform, 1)
      waitsFor = (await c.db.query("select wait_event from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows
    })).answerAsk(ask, shared, EVERYWHERE)
    assert.deepEqual(waitsFor, [{ wait_event: 'advisory' }])
    assert.ok(answer && typeof answer === 'object' && answer.code)
    await erased
    assert.deepEqual(await Promise.all(OF_PEOPLE.map(c.count)), [0, 0, 0, 0])
    assert.equal(await c.store.exchange({ code: answer.code, verifier, clientId: 'app-one', redirectUri: undefined }, ADDRESS), null)
  })
}

test('a workspace and a person connected in it can be erased at the same time, while agents still write', async t => {
  const { c, owner, guest, shared } = await inOneWorkspace(t)
  const last = await c.connect(shared)
  c.clock.advance(-1000)
  const own = await c.connect(guest)
  c.clock.advance(-1000)
  const first = await c.connect(shared)
  assert.ok(first.id < own.id && own.id < last.id)
  const [inShared, inOwn] = [await c.write(last.id), await c.write(own.id)]
  const workspaceErased = c.erase(owner.workspace)
  await untilWaiting(c.platform, 1)
  const personErased = c.erase(guest.person)
  await untilWaiting(c.platform, 2)
  await inShared.end()
  await waitFor('the first erase to end the connections', async () => (await c.grants.list(shared)).every(one => one.endedAt !== null))
  await untilWaiting(c.platform, 2)
  await inOwn.end()
  await Promise.all([workspaceErased, personErased])
  assert.deepEqual(await Promise.all(OF_PEOPLE.map(c.count)), [0, 0, 0, 0])
})

function afterQuery(db: Platform['db'], part: string, meanwhile: () => Promise<void>): Platform['db'] {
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

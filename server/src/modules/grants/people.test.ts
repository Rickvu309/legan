import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { test, type TestContext } from 'node:test'
import type { Module, Platform } from '../../platform/index.ts'
import { countAccount, inThisOrder, NO_MIGRATIONS, rehearseAccount, untilWaiting, waitFor } from '../../platform/testing/index.ts'
import { identity } from '../identity/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { ADDRESS, CALLBACK, connections, EVERYWHERE, MODULES } from './testing/connections.ts'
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
    { id: second.id, ...reader, agent: 'Stand-in', redirectUri: CALLBACK, ...EVERYWHERE, connectedAt: now, usedAt: null, endedAt: null },
    { id: first.id, ...reader, agent: 'Stand-in', redirectUri: CALLBACK, level: 'read', projects: ['portal'], repositories: [], connectedAt, usedAt, endedAt: now },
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
    assert.equal(await c.change(stranger, id, EVERYWHERE, { ...EVERYWHERE, level: 'full' }), 'connection_gone')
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
  assert.equal(await c.change(reader, id, EVERYWHERE, EVERYWHERE), 'connection_gone')
  await c.grants.used(id)
  assert.deepEqual((await c.grants.list(reader)).map(one => [one.endedAt, one.usedAt]), [[endedAt, null]])
})

const levelOf = (now: unknown) => (typeof now === 'string' ? now : (now as { level: string }).level)

test('of two changes made from the same view only the first is taken, and the same choice in another order is no change', async t => {
  const c = await connections(t)
  const reader = await c.person()
  const start = { level: 'act', projects: ['portal', 'mobile'], repositories: ['portal', 'mobile'] } as const
  const { id } = await c.connect(reader, start)
  const both = await c.queued(id, [() => c.change(reader, id, start, { ...start, level: 'read' }), () => c.change(reader, id, start, { ...start, level: 'full' })])
  assert.deepEqual(both.map(levelOf), ['read', 'connection_changed'])
  assert.equal((await c.hold(id))?.level, 'read')
  const turned = { level: 'read', projects: ['mobile', 'portal'], repositories: ['mobile', 'portal'] } as const
  assert.equal(levelOf(await c.change(reader, id, turned, { ...start, level: 'suggest' })), 'suggest')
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
  const elsewhere = await c.join(stays, gone)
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

test('a count names the connections of a person in every workspace, and a rehearsal lets them go from the one of someone else, and only theirs', async t => {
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
  const counted = (await countAccount(c.platform, c.start().handles, guest.person)).rows
  const theirs = Object.fromEntries(await Promise.all(OF_PEOPLE.map(async table => {
    const mine = table === 'grants_codes' || table === 'grants_tokens' ? 'grant_id in (select id from grants_grants where person_id = $1)' : 'person_id = $1'
    return [table, (await c.db.query(`select 1 from ${table} where ${mine}`, [guest.person])).rowCount] as const
  })))
  assert.deepEqual(Object.fromEntries(OF_PEOPLE.map(table => [table, counted?.[table]])), theirs)
  const { outcome } = await rehearseAccount(c.platform, MODULES, guest.person)
  assert.equal(outcome, 'erased')
  assert.deepEqual(await whose(), NAMING_PEOPLE.map(() => [owner.person]))
})

async function inOneWorkspace(t: TestContext) {
  const c = await connections(t)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  const erase = async (of: 'workspace' | 'person', through?: Platform['db']) => {
    if (of === 'workspace') await c.leave(shared)
    return c.erase(shared[of], through)
  }
  return { c, owner, guest, shared, erase }
}

for (const [who, erasedOf] of [['the workspace', 'workspace'], ['the person', 'person']] as const) {
  test(`erasing ${who} of a connection waits for its write, and ends it before anything is deleted`, async t => {
    const { c, shared, erase } = await inOneWorkspace(t)
    const { access, id } = await c.connect(shared)
    const write = await c.write(id)
    let atFirstDelete: unknown
    const erased = erase(erasedOf, afterQuery(c.db, 'delete from grants_codes ', async () => {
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
    const { c, guest, shared, erase } = await inOneWorkspace(t)
    const { refresh } = await c.connect(erasedOf === 'workspace' ? shared : guest)
    let late: Promise<unknown> | undefined
    await erase(erasedOf, afterQuery(c.db, 'delete from grants_tokens ', async () => {
      late = c.store.refresh({ token: refresh, clientId: 'app-one' }, ADDRESS)
      await untilWaiting(c.platform, 1)
    }))
    assert.ok(late)
    assert.equal(await late, null)
    assert.deepEqual(await Promise.all(OF_PEOPLE.map(c.count)), [0, 0, 0, 0])
  })

  test(`once the erase of ${who} has locked the connections, nobody can approve a new one for it`, async t => {
    const { c, owner, guest } = await inOneWorkspace(t)
    const erased = erasedOf === 'workspace' ? owner : guest
    if (erased === owner) await c.leave({ workspace: owner.workspace, person: guest.person })
    const { ask } = await c.asked(erased)
    let late: unknown = 'not asked'
    await c.erase(erased.person, afterQuery(c.db, 'order by id for update', async () => {
      late = await c.store.answerAsk(ask, erased, EVERYWHERE)
    }))
    assert.equal(late, null)
    assert.equal(await c.count('grants_grants'), 0)
  })

  test(`the erase of ${who} waits for an approval that is already running, and leaves nothing of it`, async t => {
    const { c, owner, shared } = await inOneWorkspace(t)
    const approver = erasedOf === 'workspace' ? owner : shared
    if (approver === owner) await c.leave(shared)
    const { ask, verifier } = await c.asked(approver)
    let erased: Promise<unknown> | undefined
    let waitsFor: unknown
    const answer = await c.storeOn(afterQuery(c.db, 'insert into grants_codes ', async () => {
      erased = c.erase(approver.person)
      await untilWaiting(c.platform, 1)
      waitsFor = (await c.db.query("select wait_event from pg_stat_activity where datname = current_database() and wait_event_type = 'Lock'")).rows
    })).answerAsk(ask, approver, EVERYWHERE)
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
  await c.leave(shared)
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

for (const who of ['the owner', 'the person']) {
  test(`a person taken out by ${who} loses their connections in that workspace, and coming back doesn't open them`, async t => {
    const { c, owner, guest, shared } = await inOneWorkspace(t)
    const colleague = await c.join(owner, await c.person('Atelier'))
    const [ended, unused] = [await c.connect(shared), await c.allow(shared)]
    const stay = await Promise.all([owner, guest, colleague].map(reader => c.connect(reader)))
    const opens = async () => Promise.all([ended, ...stay].map(async ({ access }) => (await c.grants.check(access)) !== null))
    assert.deepEqual(await opens(), [true, true, true, true])
    assert.equal(await c.remove(who === 'the owner' ? owner : guest, shared), 200)
    await c.join(owner, guest)
    assert.deepEqual(await opens(), [false, true, true, true])
    assert.equal(await c.hold(ended.id), null)
    assert.equal(await c.store.refresh({ token: ended.refresh, clientId: 'app-one' }, ADDRESS), null)
    assert.equal(await c.store.exchange(unused, ADDRESS), null)
    assert.deepEqual((await c.grants.list(shared)).map(one => [one.id, one.endedAt]), [[ended.id, c.clock.now()]])
    assert.equal((await c.grants.check((await c.connect(shared)).access))?.person, guest.person)
  })
}

test('a removal that is refused ends no connection', async t => {
  const { c, owner, shared } = await inOneWorkspace(t)
  const colleague = await c.join(owner, await c.person('Atelier'))
  const { access, id } = await c.connect(shared)
  assert.equal(await c.remove(colleague, shared), 403)
  assert.equal((await c.grants.check(access))?.id, id)
})

test('a departure waits for the write of a connection before it locks the members or what any later module locks', async t => {
  let later = 0
  const after: Module = {
    name: 'after',
    migrations: NO_MIGRATIONS,
    start(_platform, use) {
      use(identity).departures({ beforeMembers: async () => void later++ })
      return {}
    },
  }
  const c = await connections(t, [after])
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  const { access, id } = await c.connect(shared)
  const write = await c.write(id)
  assert.equal(write.grant?.id, id)
  const removed = c.remove(owner, shared)
  await untilWaiting(c.platform, 1)
  assert.equal(later, 0)
  assert.equal(await membersFor(c.db, owner.workspace).availableForChange(guest.person), true)
  assert.equal((await c.grants.check(access))?.id, id)
  await write.end()
  assert.equal(await removed, 200)
  assert.equal(later, 1)
  assert.equal(await c.grants.check(access), null)
})

test('an approval and a departure at the same moment leave no connection behind, whichever is first', async t => {
  const { c, owner, guest, shared } = await inOneWorkspace(t)
  const atOnce = (jobs: ReadonlyArray<() => Promise<unknown>>) =>
    inThisOrder(c.platform, tx => membersFor(tx, owner.workspace).availableForChange(guest.person), jobs)
  const first = await c.asked(shared)
  assert.deepEqual(await atOnce([() => c.remove(owner, shared), () => c.store.answerAsk(first.ask, shared, EVERYWHERE)]), [200, 'not_member'])
  await c.join(owner, guest)
  const second = await c.asked(shared)
  const [answer, removed] = await atOnce([() => c.store.answerAsk(second.ask, shared, EVERYWHERE), () => c.remove(owner, shared)])
  const { code, redirectUri } = answer as { code: string; redirectUri: string }
  assert.ok(code)
  assert.equal(removed, 200)
  await c.join(owner, guest)
  assert.equal(await c.store.exchange({ code, verifier: second.verifier, clientId: 'app-one', redirectUri }, ADDRESS), null)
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

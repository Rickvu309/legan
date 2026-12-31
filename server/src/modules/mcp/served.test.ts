import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Grant } from '../grants/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { rehearseAccount, testPlatform } from '../../platform/testing/index.ts'
import { connections } from '../grants/testing/connections.ts'
import { EVERY_MODULE, LATER } from './testing/writes.ts'
import { evidence, factoryDesk } from './testing/factoryDesk.ts'
import type { Shown } from './testing/office.ts'
import { createServed } from './served.ts'

const LONG = Array.from({ length: 600 }, (_, n) => ({ id: `b${n}`, type: 'p', text: `Line ${n} of a long requirement, with words that take room.` }))
const [FIRST, AGAIN] = ['2026-12-12T08:00:00.000Z', '2026-12-13T08:00:00.000Z']

async function setup(t: Parameters<typeof factoryDesk>[0]) {
  const s = await factoryDesk(t)
  const rows = async () => (await s.c.db.query<Record<string, unknown>>('select * from mcp_served order by served_at')).rows
  const age = (hours: number) => s.c.db.query("update mcp_served set served_at = served_at - make_interval(hours => $1)", [hours])
  const sawText = (id: string, mark: unknown, { id: connection }: { id: Grant['id'] } = s.full) => s.c.db.tx(tx => s.served.wasWholeTextWithThisMarkShownTo(tx, connection, { id, mark: String(mark) }))
  const sawAttempt = (id: string, patch: string | null, checkedAt: string | null, { id: connection }: { id: Grant['id'] } = s.full) =>
    s.c.db.tx(tx => s.served.wasWholePatchAndThisCheckTimeShownTo(tx, connection, { id, patch, checkedAt }))
  return { ...s, rows, age, sawText, sawAttempt }
}

test('a patch counts as shown only when each of its pages was, with the check time, to this connection and for this change', async t => {
  const { plan, build, upload, readOne, near, sawAttempt } = await setup(t)
  const { order } = await plan('launch')
  const patch = await upload('+const reminder = later(client)\n'.repeat(3_000))
  const attempt = await build('launch', order, { shown: evidence({ patch, again: { at: FIRST, install: null } }) })
  const page = (n: number) => readOne('WO-1:1', `patch.${n}.${patch}`)
  const pages = Number((await page(1))['pages'])
  assert.ok(pages > 2)
  for (let n = 3; n <= pages; n++) await page(n)
  await readOne('WO-1:1')
  assert.equal(await sawAttempt(attempt, patch, FIRST), false)
  await page(2)
  assert.equal(await sawAttempt(attempt, patch, FIRST), true)
  assert.deepEqual([await sawAttempt(attempt, patch, AGAIN), await sawAttempt(attempt, patch, null), await sawAttempt(attempt, await upload('+other\n'), FIRST), await sawAttempt(attempt, patch, FIRST, near)], [false, false, false, false])
})

test('the check time counts only once the attempt was read, also when its checks ran once and it has no patch', async t => {
  const { plan, build, upload, readOne, sawAttempt } = await setup(t)
  const { order } = await plan('launch')
  const patch = await upload('+one\n')
  const attempt = await build('launch', order, { shown: evidence({ patch }) })
  await readOne('WO-1:1', `patch.1.${patch}`)
  assert.equal(await sawAttempt(attempt, patch, null), false)
  await readOne('WO-1:1')
  assert.deepEqual([await sawAttempt(attempt, patch, null), await sawAttempt(attempt, null, null)], [true, true])
})

test('a mark counts only when the whole text was served, and not for a text that changed since', async t => {
  const { plan, readOne, page, sawText } = await setup(t)
  const { requirement } = await plan('launch', { body: LONG })
  const { requirement: other } = await page('/requirements', { project: 'launch', title: 'Another', body: LONG })
  const start: Shown = await readOne(other.key)
  assert.ok(start.from)
  assert.equal(await sawText(other.id, start['mark']), false)
  let from: string | undefined = start.from
  while (from) from = (await readOne(other.key, from)).from
  assert.equal(await sawText(other.id, start['mark']), true)
  assert.equal(await sawText(requirement.id, start['mark']), false)
  assert.equal(await sawText(other.id, 'another mark'), false)
})

test('an answer that was cut or left a record out notes nothing of what did not go out', async t => {
  const { plan, page, full, rows, c } = await setup(t)
  await plan('launch', { body: LONG })
  await page('/requirements', { project: 'launch', title: 'Another', body: LONG })
  await c.db.query('delete from mcp_served')
  await full.use('read', { ids: ['REQ-1', 'REQ-2'] })
  assert.equal((await rows()).length, 1)
})

test('what was served is forgotten after 24 hours, holds no text, and goes with its connection', async t => {
  const { c, owner, plan, readOne, near, full, rows, age, served, sawText } = await setup(t)
  const { requirement } = await plan('launch')
  const { mark } = await readOne('REQ-1')
  await readOne('REQ-1', undefined, near)
  assert.doesNotMatch(JSON.stringify(await rows()), /Remind|Requirement/)
  await age(23)
  await served.sweep()
  assert.equal(await sawText(requirement.id, mark), true)
  await c.grants.disconnect(owner, near.id)
  await served.sweep()
  assert.deepEqual([...new Set((await rows()).map(row => row['grant_id']))], [full.id])
  await served.note({ workspace: owner.workspace, person: owner.person, agent: { id: near.id, name: 'Stand-in' } }, [{ what: 'text', record: requirement.id, version: 'm', sign: 's', starts: 0, ends: 1, total: 1 }])
  assert.equal(await sawText(requirement.id, 'm', near), false)
  await age(1)
  assert.equal(await sawText(requirement.id, mark), false)
  await served.sweep()
  assert.deepEqual(await rows(), [])
})

test('what was served to a person leaves with their account and takes no row of another person along', async t => {
  const c = await connections(t, LATER)
  const [owner, guest] = [await c.person(), await c.person('Workshop')]
  const shared = await c.join(owner, guest)
  const served = createServed(c.platform, c.grants)
  for (const reader of [owner, guest, shared]) {
    const { id } = await c.connect(reader)
    await served.note({ ...reader, agent: { id, name: 'Stand-in' } }, [{ what: 'checks', record: 'wor_a:1', version: 'first', sign: 's', starts: 0, ends: 1, total: 1 }])
  }
  const whose = async () => (await c.db.query<{ who: string }>("select account_id || ',' || person_id as who from mcp_served order by 1")).rows.map(({ who }) => who)
  assert.equal((await whose()).length, 3)
  await membersFor(c.db, owner.workspace).leave(guest.person)
  const platform = await testPlatform({ database: c.platform.database, start: c.clock.now(), mcp: { mode: 'on', host: 'mcp.legan.test' } })
  t.after(() => platform.close())
  assert.equal((await rehearseAccount(platform, EVERY_MODULE, guest.person)).outcome, 'erased')
  assert.deepEqual(await whose(), [[owner.workspace, owner.person].join()])
})

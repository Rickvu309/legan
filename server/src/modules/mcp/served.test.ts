import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Grant } from '../grants/index.ts'
import { membersFor } from '../identity/testing/members.ts'
import { HttpError } from '../../platform/index.ts'
import { rehearseAccount, testPlatform } from '../../platform/testing/index.ts'
import { connections } from '../grants/testing/connections.ts'
import { EVERY_MODULE, LATER } from './testing/writes.ts'
import { evidence, factoryDesk, words } from './testing/factoryDesk.ts'
import type { Shown } from './testing/office.ts'
import { createServed } from './served.ts'

const LONG = Array.from({ length: 600 }, (_, n) => ({ id: `b${n}`, type: 'p', text: `Line ${n} of a long requirement, with words that take room.` }))

async function setup(...given: Parameters<typeof factoryDesk>) {
  const s = await factoryDesk(...given)
  const rows = async () => (await s.c.db.query<Record<string, unknown>>('select * from mcp_served order by served_at')).rows
  const age = (hours: number) => s.c.db.query("update mcp_served set served_at = served_at - make_interval(hours => $1)", [hours])
  const sawText = (id: string, textMark: string, { id: connection }: { id: Grant['id'] } = s.full) => s.c.db.tx(tx => s.served.wasWholeTextWithThisMarkSentTo(tx, connection, { id, textMark }))
  const sawAttempt = (id: string, patch: string | null, results: string, { id: connection }: { id: Grant['id'] } = s.full) =>
    s.c.db.tx(tx => s.served.wereWholePatchAndTheseResultsSentTo(tx, connection, { id, patch, results }))
  const resultsOf = (id: string) => s.c.db.tx(async tx => (await s.reads.attempt(tx, { ...s.owner, agent: { id: s.full.id, name: 'Stand-in' } }, id))!.results)
  return { ...s, resultsOf, rows, age, sawText, sawAttempt }
}

test('a patch counts as sent only when each of its pages was, with the results, to this connection and for this change', async t => {
  const { plan, build, upload, readOne, near, resultsOf, sawAttempt } = await setup(t)
  const { order } = await plan('launch')
  const patch = await upload('+const reminder = later(client)\n'.repeat(2_000))
  const attempt = await build('launch', order, { shown: evidence({ patch }) })
  const results = await resultsOf(attempt)
  const page = (n: number) => readOne('WO-1:1', `patch.${n}.${patch}`)
  const pages = Number((await page(1))['pages'])
  assert.ok(pages > 2)
  for (let n = 3; n <= pages; n++) await page(n)
  await readOne('WO-1:1')
  assert.equal(await sawAttempt(attempt, patch, results), false)
  await page(2)
  assert.equal(await sawAttempt(attempt, patch, results), true)
  assert.deepEqual([await sawAttempt(attempt, patch, 'others'), await sawAttempt(attempt, await upload('+other\n'), results), await sawAttempt(attempt, patch, results, near)], [false, false, false])
})

test('an attempt that was read while it was building does not count for the results it got later', async t => {
  const { plan, build, upload, save, readOne, resultsOf, sawAttempt } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order, { state: 'running', shown: null })
  await readOne('WO-1:1')
  assert.equal(await sawAttempt(attempt, null, await resultsOf(attempt)), true)
  const patch = await upload('+one\n')
  const failed = { name: 'Unit tests', command: 'npm test', status: 'failed' as const, exitCode: 1, durationMs: 1, log: null }
  const files = Array.from({ length: 900 }, (_, n) => ({ path: `src/some/longer/folder/file-number-${n}.ts`, change: 'added' as const, added: 1, removed: 0 }))
  await save('patch', 'workAttempts', attempt, { state: 'done', evidence: evidence({ patch, files, checks: [failed] }) })
  await readOne('WO-1:1', `patch.1.${patch}`)
  const saw = async () => sawAttempt(attempt, patch, await resultsOf(attempt))
  assert.equal(await saw(), false)
  let { from } = await readOne('WO-1:1')
  assert.ok(from)
  assert.equal(await saw(), false)
  while (from) from = (await readOne('WO-1:1', from)).from
  assert.equal(await saw(), true)
})

test('results count until the commit, the patch, a check or a verdict is another one', async t => {
  const { plan, build, finish, save, readOne, resultsOf, sawAttempt } = await setup(t)
  const { order } = await plan('launch')
  const attempt = await build('launch', order)
  const saw = async () => sawAttempt(attempt, null, await resultsOf(attempt))
  const again = async (name: string) => {
    assert.equal(await saw(), false, name)
    await readOne('WO-1:1')
    assert.equal(await saw(), true, name)
  }
  await again('first read')
  const [check] = evidence().checks
  for (const [name, more] of Object.entries({ commit: { head: 'c'.repeat(40) }, patch: { patchTruncated: true }, check: { checks: [{ ...check!, status: 'failed' as const }] }, 'second run': { again: { at: '2026-12-13T08:00:00.000Z', install: null } } })) {
    await save('patch', 'workAttempts', attempt, { evidence: evidence(more) })
    await again(name)
  }
  await finish(order, 'launch')
  await again('verdict')
})

test('an answer that is cut by its size notes nothing', async t => {
  const { plan, build, full, rows, c } = await setup(t)
  const { order } = await plan('launch')
  await build('launch', order, { shown: evidence({ branch: 'b'.repeat(50_000) }) })
  await c.db.query('delete from mcp_served')
  const sent = await full.use('read', { ids: ['WO-1:1'] })
  assert.ok(sent.content[0].text.length < 50_000)
  assert.deepEqual(await rows(), [])
})

test('a text that could not be opened does not count', async t => {
  const { page, readOne, sawText, textMark } = await setup(t, { markdown: async () => { throw new HttpError(503, 'closed', 'The text can’t be opened now.') } })
  const { requirement } = await page('/requirements', { project: 'launch', title: 'One', body: LONG.slice(0, 1) })
  const { note } = await readOne('REQ-1')
  assert.equal(note, 'The text can’t be opened now.')
  assert.equal(await sawText(requirement.id, await textMark('requirement', requirement.id)), false)
})

test('reading only the later pieces of a text does not count', async t => {
  const { plan, page, readOne, sawText, textMark, c } = await setup(t)
  await plan('launch')
  const { requirement } = await page('/requirements', { project: 'launch', title: 'Another', body: LONG })
  const { from: second } = await readOne(requirement.key)
  const mark = await textMark('requirement', requirement.id)
  await c.db.query('delete from mcp_served')
  for (let from = second; from;) from = (await readOne(requirement.key, from)).from
  assert.equal(await sawText(requirement.id, mark), false)
  await readOne(requirement.key)
  assert.equal(await sawText(requirement.id, mark), true)
})

test('a mark counts only when the whole text was served, and not for a text that changed since', async t => {
  const { plan, readOne, page, sawText, textMark } = await setup(t)
  const { requirement } = await plan('launch', { body: LONG })
  const { requirement: other } = await page('/requirements', { project: 'launch', title: 'Another', body: LONG })
  const start: Shown = await readOne(other.key)
  assert.ok(start.from)
  const mark = await textMark('requirement', other.id)
  assert.equal(await sawText(other.id, mark), false)
  let from: string | undefined = start.from
  while (from) from = (await readOne(other.key, from)).from
  assert.equal(await sawText(other.id, mark), true)
  assert.equal(await sawText(requirement.id, mark), false)
  assert.equal(await sawText(other.id, 'another mark'), false)
})

test('a text counts as sent until any part that the answer shows of it is another one', async t => {
  const { plan, save, readOne, sawText, textMark } = await setup(t)
  const { requirement, blueprint, order } = await plan('launch')
  const more = await plan('later')
  const text = { title: 'Another title', body: words('Another text.'), criteria: [{ id: 'c1', text: 'Another line.' }] }
  const cases = [
    ['requirement', 'requirements', requirement, text, {}],
    ['blueprint', 'blueprints', blueprint, { title: text.title, body: text.body, requirements: [more.requirement.id] }, {}],
    ['work_order', 'workOrders', order, { ...text, outOfScope: 'The invoice.', repository: 'github.com/kestrel/letters', pins: { blueprint: { id: blueprint.id, n: 7 }, requirements: [{ id: requirement.id, n: 1 }] } }, { attempts: 3 }],
  ] as const
  for (const [kind, collection, { id, key }, parts, same] of cases) {
    const saw = async () => sawText(id, await textMark(kind, id))
    await readOne(key)
    assert.equal(await saw(), true, kind)
    for (const [field, value] of Object.entries(parts)) {
      await save('patch', collection, id, { [field]: value })
      assert.equal(await saw(), false, `${kind} ${field}`)
      await readOne(key)
      assert.equal(await saw(), true, `${kind} ${field}, read again`)
    }
    if (Object.keys(same).length) await save('patch', collection, id, same)
    assert.equal(await saw(), true, `${kind} without a change of its text`)
  }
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
  const { c, owner, plan, readOne, near, full, rows, age, served, sawText, textMark } = await setup(t)
  const { requirement } = await plan('launch')
  const mark = await textMark('requirement', requirement.id)
  await readOne('REQ-1')
  await readOne('REQ-1', undefined, near)
  assert.doesNotMatch(JSON.stringify(await rows()), /Remind|Requirement/)
  await age(23)
  await served.sweep()
  assert.equal(await sawText(requirement.id, mark), true)
  Object.assign(c.platform.config.mcp, { mode: 'off' })
  await served.sweep()
  Object.assign(c.platform.config.mcp, { mode: 'on' })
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
    await served.note({ ...reader, agent: { id, name: 'Stand-in' } }, [{ what: 'results', record: 'wor_a:1', version: 'one', sign: 's', starts: 0, ends: 1, total: 1 }])
  }
  const whose = async () => (await c.db.query<{ who: string }>("select account_id || ',' || person_id as who from mcp_served order by 1")).rows.map(({ who }) => who)
  assert.equal((await whose()).length, 3)
  await membersFor(c.db, owner.workspace).leave(guest.person)
  const platform = await testPlatform({ database: c.platform.database, start: c.clock.now(), mcp: { mode: 'on', host: 'mcp.legan.test' } })
  t.after(() => platform.close())
  assert.equal((await rehearseAccount(platform, EVERY_MODULE, guest.person)).outcome, 'erased')
  assert.deepEqual(await whose(), [[owner.workspace, owner.person].join()])
})

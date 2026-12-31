import assert from 'node:assert/strict'
import { test } from 'node:test'
import { endRun } from '../runs/testing/turns.ts'
import { MISSING } from './scope.ts'
import { evidence, factoryDesk } from './testing/factoryDesk.ts'
import { idsOf } from './testing/office.ts'

type Any = any
const SEARCH = ['runs', 'search'].join('_')
const issue = (project: string | null, more: object = {}) => ({ title: `Issue of ${project}`, team: null, status: 'todo', project, labels: [], ...more })

test('P3b a build of such an order: its attempt and its run', async t => {
  const s: Any = await factoryDesk(t)
  const { order } = await s.plan('launch')
  await s.save('patch', 'workOrders', order.id, { tests: { cases: ['tcs_a'], how: 'included' } })
  const attempt = await s.build('launch', order, { session: 'ses-build' })
  await s.save('patch', 'workAttempts', attempt, { summary: 'I opened the saffron door and the violet lamp is lit.' })
  const run = await s.chat('ses-build')
  await endRun(s.c.db, run, { state: 'done', text: 'I opened the saffron door and the violet lamp is lit.', work: { action: 'build', order: order.id, attempt: 1 } })
  const [a, r] = [await s.full.use('read', { ids: ['WO-1:1'] }), await s.full.use('read', { ids: [run] })]
  assert.deepEqual([/saffron/.test(JSON.stringify(a)), /saffron/.test(JSON.stringify(r))], [false, false], 'attempt gives, run gives')
})

test('P4 words of a held back result are not told by find', async t => {
  const s: Any = await factoryDesk(t)
  const run = await s.chat('ses-one', { message: 'Write a case' })
  await endRun(s.c.db, run, { state: 'done', text: 'Open the saffron door, the violet lamp is lit.' })
  await s.runs.sweep?.()
  await s.save('put', 'factorySuggestions', 'fsg_a', { id: 'fsg_a', project: 'launch', session: 'ses-one', run, kind: 'testCase', of: null, why: '', state: 'open', changes: [], record: null, made: null, at: '2026-12-10T08:00:00.000Z', updatedAt: '2026-12-10T08:00:00.000Z', decidedAt: null })
  await s.c.db.query(`insert into ${SEARCH} (account_id, person_id, session_id, run_id, kind, at, size, words) select account_id, person_id, session_id, $1, 'answer', at, 40, words || array_to_tsvector(array['saffron']) from ${SEARCH} where session_id = 'ses-one' limit 1 on conflict do nothing`, [run])
  assert.equal((await s.readOne(run)).parts.length, 0)
  const [hit, miss] = [idsOf(await s.full.use('find', { kind: 'run', words: 'saffron' })), idsOf(await s.full.use('find', { kind: 'run', words: 'zebra' }))]
  assert.deepEqual(hit, miss, 'FIND TELLS A WORD OF A HELD BACK TEXT')
})

test('P11 several members: nothing of another person', async t => {
  const s: Any = await factoryDesk(t)
  await s.plan('launch')
  const guest = await s.c.join(s.owner, await s.c.person('Workshop'))
  await s.put(s.place, [['issues', 'A-1', issue(null)]])
  const [mine, theirs] = [await s.chat('ses-mine'), await s.chat('ses-theirs', { startedBy: guest.person })]
  await endRun(s.c.db, mine, { state: 'waiting_input', question: 'Mine?' })
  await endRun(s.c.db, theirs, { state: 'waiting_input', question: 'Theirs?' })
  const member = await s.connect(guest)
  const text = async (by: Any, id: string) => (await by.use('read', { ids: [id] })).content[0].text.trim()
  assert.deepEqual([await text(member, 'REQ-1'), await text(member, mine), await text(s.full, theirs)], [`REQ-1: ${MISSING}`, `${mine}: ${MISSING}`, `${theirs}: ${MISSING}`])
  assert.deepEqual([idsOf(await member.use('find', { words: 'requirement' })), idsOf(await member.use('find', { kind: 'requirement' }))], [[], []])
  const waits = async (by: Any) => idsOf(await by.use('find', { kind: 'waiting' })).filter(id => String(id).includes('run_'))
  assert.deepEqual([await waits(member), await waits(s.full)], [[`waiting:${theirs}`], [`waiting:${mine}`]])
})

test('P12 builds and chats without a place are missing for a connection of one project, and links and waiting too', async t => {
  const s: Any = await factoryDesk(t)
  const { order } = await s.plan('later')
  await s.build('later', order, { session: 'ses-build' })
  const run = await s.chat('ses-build')
  await endRun(s.c.db, run, { state: 'done', text: 'x', work: { action: 'build', order: order.id, attempt: 1 } })
  const loose = await s.chat('ses-loose')
  for (const id of [run, loose]) assert.equal((await s.near.use('read', { ids: [id] })).content[0].text.trim(), `${id}: ${MISSING}`)
  assert.deepEqual([idsOf(await s.near.use('find', { kind: 'run' })), idsOf(await s.near.use('find', { kind: 'waiting' }))], [[], []])
})


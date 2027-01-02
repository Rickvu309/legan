import assert from 'node:assert/strict'
import { test } from 'node:test'
import { startModules, type RunId } from '../../platform/index.ts'
import { eraseAccount, testPlatform } from '../../platform/testing/index.ts'
import { decks } from '../decks/index.ts'
import { documents } from '../documents/index.ts'
import { factory } from '../factory/index.ts'
import { files } from '../files/index.ts'
import { identity } from '../identity/index.ts'
import { machines } from '../machines/index.ts'
import { runs } from '../runs/index.ts'
import { keptPlace } from '../runs/testing/kept.ts'
import { workspace } from '../workspace/index.ts'
import { subagents } from './index.ts'
import { building, evidence, type Building } from './testing/builds.ts'
import { shared } from './testing/shared.ts'
import { beforeQuery, meetAtWrite } from './testing/sideBySide.ts'

const heard = ({ prompt }: { prompt: string }) => prompt.split('About the builds')[1] ?? ''

async function started(count = 1) {
  const s = await building()
  const main = await s.chat()
  const orders = []
  for (let i = 0; i < count; i++) {
    const order = await s.add()
    await s.says(main, 'start_build', { order: order.key })
    orders.push(order)
  }
  return { ...s, chatTurn: main, orders, order: orders[0]! }
}

test('the turn that Legan starts after a build is a Factory turn of the same project and person', async () => {
  const s = await started()
  await s.done(s.chatTurn)
  await s.built(s.order)
  const [wake] = await s.wakes(s.chatTurn)
  assert.deepEqual(await keptPlace(s.platform.db, wake!.id as RunId), { factory: { record: null }, project: 'portal', person: s.me, kind: 'factory_chat' })
  assert.ok((await s.names(await s.works(wake!.id))).includes('start_build'))
})

test('a build whose computer comes back after the chat heard that it was lost tells its end too, once', async () => {
  const s = await started()
  await s.done(s.chatTurn)
  const spec = await s.specOf(s.order)
  await s.ends(spec, [{ type: 'step', label: 'Reading' }])
  s.platform.clock.advance(61_000)
  await s.runs.sweep()
  await s.drain()
  for (let i = 0; i < 12; i++) {
    s.platform.clock.advance(60_000)
    await s.drain()
  }
  const [lost] = await s.wakes(s.chatTurn)
  assert.match(heard(lost!), /has lost contact with its computer/)
  await s.done(await s.works(lost!.id))
  await s.ends(spec, [{ type: 'step', label: 'Reading' }, { type: 'done', text: 'The reminder is there.', evidence: evidence(spec.work?.action === 'build' ? spec.work.branch ?? '' : '') }])
  await s.drain()
  const wakes = await s.wakes(s.chatTurn)
  assert.deepEqual(wakes.map(wake => /is built/.test(heard(wake))), [false, true])
  assert.equal((await s.rows()).length, 1)
})

test('two builds that end while Legan goes on are told together in one next turn, and none twice', async () => {
  const s = await started(3)
  const [a, b, c] = s.orders
  await s.done(s.chatTurn)
  await s.built(a!)
  const [first] = await s.wakes(s.chatTurn)
  const turn = await s.works(first!.id)
  await s.built(b!)
  await s.built(c!)
  assert.equal((await s.wakes(s.chatTurn)).length, 1)
  await s.done(turn)
  await s.drain()
  const wakes = await s.wakes(s.chatTurn)
  assert.deepEqual(wakes.map(wake => s.orders.map(({ key }) => new RegExp(`${key}\\b.*is built`).test(heard(wake)))), [[true, false, false], [false, true, true]])
  await s.done(await s.works(wakes[1]!.id))
  await s.drain()
  assert.equal((await s.wakes(s.chatTurn)).length, 2)
})

test('the next build of the same order that the person starts on the page is not the chat’s', async () => {
  const s = await started()
  await s.done(s.chatTurn)
  await s.built(s.order)
  const [wake] = await s.wakes(s.chatTurn)
  const turn = await s.works(wake!.id)
  const { criteria } = await s.orderOf(s.order.id)
  await s.post(`/factory/attempts/${s.order.id}:1/review`, { requestId: 'review', after: null, decision: 'changes_requested', changesShown: true, note: 'Once more.', criteria: criteria.map(({ id }) => ({ id, verdict: 'unmet' })) })
  await s.post(`/factory/work-orders/${s.order.id}/attempts`, { requestId: 'page' })
  await s.drain()
  assert.ok(await s.runOf(s.order, 2))
  assert.match(await s.refuses(turn, 'stop_build', { order: s.order.key }), /nothing was stopped/)
  await s.runs.stop(s.me, turn.id)
  await s.report(turn, [{ type: 'stopped' }])
  await s.drain()
  assert.equal((await s.run((await s.runOf(s.order, 2))!)).stopRequested, false)
  await s.built(s.order, 'The second one.', {}, 2)
  assert.equal((await s.wakes(s.chatTurn)).length, 1)
  assert.equal((await s.rows()).length, 1)
})

test('a second start in the same turn with no id of the call is a new build when the first has ended', async () => {
  const s = await started()
  await s.ends(await s.specOf(s.order), [{ type: 'failed', error: 'It broke.' }])
  assert.match(await s.says(s.chatTurn, 'start_build', { order: s.order.key }), /is being built/)
  assert.ok(await s.runOf(s.order, 2))
  assert.equal((await s.rows()).length, 2)
})

test('a Stop that comes while a build is still prepared is first: the build never starts', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  const met = beforeQuery(s, /hashtextextended\('factory:'/, async () => {
    await s.runs.stop(s.me, main.id)
    await s.drain()
  })
  await assert.rejects(s.use(main, 'start_build', { order: order.key }), /tools_closed/)
  assert.equal(met(), 1)
  await s.drain()
  assert.deepEqual([await s.runOf(order), await s.rows()], [undefined, []])
  assert.equal((await s.orderOf(order.id)).stage, 'ready')
})

test('a build that starts just before the Stop of its chat is reached by that Stop', async () => {
  const s = await building()
  const order = await s.add()
  const main = await s.chat()
  await meetAtWrite(s, /insert into subagents_builds/, () => s.use(main, 'start_build', { order: order.key }).catch(() => null), async () => {
    await s.runs.stop(s.me, main.id)
    await s.drain()
  })
  await s.drain()
  const run = await s.runOf(order)
  const its = run ? await s.run(run) : null
  assert.ok(!its || its.stopRequested || its.state === 'stopped', JSON.stringify(its?.state))
})

async function erases(s: Building, account: Building['me']) {
  const own = await testPlatform({ database: s.platform.database })
  try {
    await eraseAccount({ db: own.db, log: own.log, files: s.platform.files }, startModules([identity, workspace, files, machines, runs, decks, documents, factory, subagents], own), account, { settleMs: 0, stopMs: 0 })
  } finally {
    await own.close()
  }
}

test('the builds of chats go with the account, and with the person who started them', async () => {
  const s = await started()
  const { other } = await shared(s)
  await s.platform.db.query(
    `insert into subagents_builds (account_id, press, work_order, main_session, main_run, request_run, started_by, created_at)
     select account_id, 'theirs', work_order, main_session, main_run, request_run, $1, created_at from subagents_builds`, [other])
  const starters = async () => (await s.platform.db.query<{ by: string }>('select started_by as by from subagents_builds order by n')).rows.map(({ by }) => by)
  assert.deepEqual(await starters(), [s.me, other])
  await erases(s, other)
  assert.deepEqual(await starters(), [s.me])
  await erases(s, s.me)
  assert.deepEqual(await starters(), [])
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { SubagentsChat } from '../../../../shared/index.ts'
import type { RunSpec } from '../machines/index.ts'
import { inSight } from './building.ts'
import { building, type Building } from './testing/builds.ts'

const earlier = (s: Building, count = 60) => s.platform.db.query(
  `insert into subagents_builds (account_id, press, work_order, main_session, main_run, request_run, started_by, created_at)
   select account_id, 'old-' || g, 'wo-old-' || g, main_session, main_run, 'req_other', started_by, created_at
   from (select * from subagents_builds order by n limit 1) one, generate_series(1, $1::int) g`, [count])

async function behindMany() {
  const s = await building()
  const works = await s.add()
  const waits = await s.add({ blockedBy: [works.id] })
  const main = await s.chat()
  for (const { key } of [works, waits]) await s.says(main, 'start_build', { order: key })
  await earlier(s)
  const shown = async () => {
    const res = await s.app.request(`/api/subagents/chats/${await s.sessionOf(main)}`, { headers: s.person.headers })
    const read = await res.json() as SubagentsChat
    return 'main' in read ? read.main.builds ?? [] : []
  }
  const isStopped = async () => {
    await s.drain()
    assert.equal((await s.run((await s.runOf(works))!)).stopRequested || /stopp/.test((await s.run((await s.runOf(works))!)).state), true)
  }
  return { ...s, atWork: works, inLine: waits, chatTurn: main, shown, isStopped }
}

const next = async (s: Building, main: RunSpec) => {
  await s.done(main)
  const { id } = await s.runs.start(s.me, { sessionId: await s.sessionOf(main), requestId: 'later', message: 'Build more', startedBy: s.me, factory: { record: null }, projectId: 'portal' })
  return s.works(id)
}

test('a build at work and one in line count to the builds at once, also with 60 newer ones behind them', async () => {
  const s = await behindMany()
  const turn = await next(s, s.chatTurn)
  const [third, fourth] = [await s.add(), await s.add()]
  assert.match(await s.says(turn, 'start_build', { order: third.key }), /is being built|waits/)
  assert.match(await s.refuses(turn, 'start_build', { order: fourth.key }), /already has 3 builds at work or in line/)
  assert.equal(await s.runOf(fourth), undefined)
})

test('the page and check_builds show what goes on, also with 60 newer ones', async () => {
  const s = await behindMany()
  assert.deepEqual((await s.shown()).map(({ order, stops }) => [order, stops]), [[s.atWork.id, true], [s.inLine.id, true]])
  const said = await s.says(s.chatTurn, 'check_builds')
  for (const { key } of [s.atWork, s.inLine]) assert.match(said, new RegExp(`${key} `))
})

test('stop_build stops a build with 60 newer ones', async () => {
  const s = await behindMany()
  for (const { key } of [s.atWork, s.inLine]) assert.match(await s.says(s.chatTurn, 'stop_build', { order: key }), /is stopped/)
  await s.isStopped()
  assert.deepEqual((await s.rows()).slice(0, 2).map(row => row.stopped_by), ['main_agent', 'main_agent'])
})

test('Stop of the chat stops its builds with 60 newer ones, and deleting the chat does too', async () => {
  for (const isDeleted of [false, true]) {
    const s = await behindMany()
    if (isDeleted) await s.write('agentSessions', await s.sessionOf(s.chatTurn), null)
    else await s.runs.stop(s.me, s.chatTurn.id)
    await s.isStopped()
    assert.equal((await s.orderOf(s.inLine.id)).line ?? null, null)
    if (isDeleted) assert.deepEqual(await s.rows(), [])
    else assert.deepEqual((await s.rows()).slice(0, 2).map(row => row.stopped_by), ['with_main', 'with_main'])
  }
})

test('the end of a build is told once, also with 60 newer ones', async () => {
  const s = await behindMany()
  await s.says(s.chatTurn, 'stop_build', { order: s.inLine.key })
  await s.done(s.chatTurn)
  await s.built(s.atWork)
  const wakes = await s.wakes(s.chatTurn)
  assert.equal(wakes.length, 1)
  assert.match(wakes[0]!.prompt, new RegExp(`${s.atWork.key} is built`))
})

const one = (n: number, state: 'running' | 'done' | 'lost') => ({ n, attempt: `a${n}`, isLive: state === 'running', movesTo: null, progress: { state, stopAsked: false } })

test('a list keeps all that goes on or can be stopped, and fills up with the newest that ended', () => {
  const all = [one(1, 'running'), one(2, 'lost'), one(3, 'done'), one(4, 'done'), one(5, 'done'), one(6, 'done')]
  assert.deepEqual([6, 4, 3, 1].map(most => inSight(all, most).map(({ n }) => n)), [[1, 2, 3, 4, 5, 6], [1, 2, 5, 6], [1, 2, 6], [1, 2]])
})

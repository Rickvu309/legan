import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { evidence, HEAD } from './testing/builds.ts'
import { LEFT, setupMoves } from './testing/moves.ts'

const startOf = ({ work }: RunSpec) => work?.action === 'build' ? [work.attempt, work.from, work.code?.attempt ?? null, work.code?.commit ?? null] : assert.fail()

test('a moved build that changed nothing keeps the code it was given', async () => {
  const s = await setupMoves()
  await s.leavesCode()
  await s.press('two', { from: 'unfinished' })
  const second = await s.works()
  assert.equal((await s.move('move', 2)).status, 200)
  await s.stops(second)
  await s.saves(second, { why: 'nothing' })
  assert.deepEqual(startOf(await s.take(s.laptop)), [3, null, 1, LEFT])
})

test('a moved build that started fresh stays fresh after an earlier review', async () => {
  const s = await setupMoves()
  await s.isReviewed()
  await s.press('two', { from: 'default_branch' })
  assert.equal((await s.move('move', 2)).status, 200)
  assert.deepEqual(startOf(await s.take(s.laptop)), [3, null, null, null])
})

test('a moved build takes the reviewed commit along', async () => {
  const s = await setupMoves()
  await s.isReviewed()
  await s.press('two')
  assert.equal((await s.move('move', 2)).status, 200)
  assert.deepEqual(startOf(await s.take(s.laptop)), [3, null, 1, HEAD])
})

test('a move asks whether the code can come as soon as the computer has taken the build', async () => {
  const s = await setupMoves()
  await s.press('one')
  await s.desk.claim([], { proxy: { address: null, name: null } })
  assert.equal((await s.attempt(1)).state, 'queued')
  const moved = await s.move()
  assert.deepEqual([moved.status, (moved.body as { error?: { code: string } }).error?.code], [409, 'unfinished_out_of_reach'])
  const { state, moving } = await s.attempt(1)
  assert.deepEqual([state, moving], ['running', undefined])
})

type Moves = Awaited<ReturnType<typeof setupMoves>>

const getsReady = async (s: Moves) => {
  const spec = await s.take()
  await s.desk.report(spec, [{ seq: 1, type: 'step', id: 'ready', tool: 'Legan', label: 'Getting app ready' }])
  return spec
}

const nextStart = async (s: Moves) => {
  const { work } = await s.take(s.laptop)
  assert.equal(work?.action, 'build')
  return work?.action === 'build' ? [work.code?.attempt ?? null, work.code?.commit ?? work.from, !!work.code?.unfinished] : []
}

const STARTS = {
  'the default branch': { before: async (s: Moves) => { await s.press('one') }, starts: [null, null, false] },
  'the commit of an earlier attempt': { before: async (s: Moves) => { await s.isReviewed(); await s.press('two') }, starts: [1, evidence().head, false] },
  'unfinished code': { before: async (s: Moves) => { await s.leavesCode(); await s.press('two', { from: 'unfinished' }) }, starts: [1, LEFT, true] },
}

for (const [from, { before, starts }] of Object.entries(STARTS)) test(`a build stopped before its agent started moves at once and starts from ${from} again`, async () => {
  const s = await setupMoves()
  await before(s)
  const n = (await s.order()).attempts
  const spec = await getsReady(s)
  assert.equal((await s.move('move', n)).status, 200)
  await s.stops(spec)
  assert.deepEqual([(await s.order()).attempts, (await s.attempt(n)).moving?.state], [n, 'starting'])
  await s.saves(spec, { why: 'nothing' })
  assert.deepEqual([(await s.order()).attempts, (await s.attempt(n)).moving?.state], [n + 1, 'moved'])
  assert.deepEqual(await nextStart(s), starts)
})

test('a build that lost contact before its agent started moves when its computer is back and says so', async () => {
  const s = await setupMoves()
  await s.press('one')
  const spec = await getsReady(s)
  await s.lose()
  await s.laptop.claim()
  assert.equal((await s.move()).status, 200)
  await s.minute()
  assert.deepEqual([(await s.order()).attempts, (await s.attempt(1)).moving?.waits?.why], [1, 'no_word'])
  await s.saves(spec, { why: 'nothing' })
  assert.deepEqual([(await s.order()).attempts, (await s.attempt(1)).moving?.state], [2, 'moved'])
  assert.deepEqual(await nextStart(s), [null, null, false])
})

test('a move goes on waiting when an older runner says nothing about a build that only got ready', async () => {
  const s = await setupMoves()
  await s.press('one')
  const spec = await getsReady(s)
  await s.move()
  await s.stops(spec)
  s.platform.clock.advance(4 * 60_000)
  await s.laptop.claim()
  await s.minute()
  assert.deepEqual([(await s.order()).attempts, (await s.attempt(1)).moving?.waits?.why], [1, 'no_word'])
})

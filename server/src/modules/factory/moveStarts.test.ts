import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { RunSpec } from '../machines/index.ts'
import { HEAD } from './testing/builds.ts'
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

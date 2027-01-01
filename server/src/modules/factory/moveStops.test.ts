import assert from 'node:assert/strict'
import { test } from 'node:test'
import { whileItStarts } from '../runs/testing/kept.ts'
import { LEFT, setupMoves } from './testing/moves.ts'

for (const [what, account] of [['no account', undefined], ['an account that is not there', 'unknown']] as const) test(`a move that names a computer and ${what} stops nothing`, async () => {
  const s = await setupMoves()
  await s.press('one')
  await s.works()
  const moved = await s.settle(s.call<{ error?: { code: string } }>(s.person, 'POST', `/factory/attempts/${s.id}:1/move`, { requestId: 'move', machine: s.laptop.machineId, account, model: 'haiku' }))
  assert.deepEqual([moved.status, moved.body.error?.code], [409, 'target_changed'])
  const { state, moving } = await s.attempt(1)
  assert.deepEqual([state, moving], ['running', undefined])
})

test('Stop reaches a moved build at the moment its new computer takes it', async () => {
  const s = await setupMoves()
  await s.press('one')
  const first = await s.works()
  await s.move()
  await s.stops(first)
  await s.saves(first, { commit: LEFT })
  const { run } = await s.attempt(2)
  const stopped = await whileItStarts(s.platform, run, () => s.stop(first.id))
  assert.deepEqual([stopped.status, stopped.body.run.id, stopped.body.run.state], [200, run, 'stopping'])
})

test('after Stop neither a repeated move nor a fresh start builds again', async () => {
  const s = await setupMoves()
  await s.press('one')
  const first = await s.works()
  await s.move('first')
  await s.stops(first)
  assert.equal((await s.attempt(1)).moving?.state, 'starting')
  assert.equal((await s.stop(first.id)).status, 200)
  for (const request of ['first', 'second']) await s.move(request)
  await s.settle(s.call(s.person, 'POST', `/factory/attempts/${s.id}:1/move/fresh`, { requestId: 'fresh' }))
  await s.saves(first, { commit: LEFT })
  await s.minute()
  const { state, moving } = await s.attempt(1)
  assert.deepEqual([state, moving?.state, (await s.order()).attempts], ['stopped', 'canceled', 1])
  assert.deepEqual(await s.laptop.claim(), [])
})

test('a repeated Stop leaves a build alone that the person started later', async () => {
  const s = await setupMoves()
  await s.press('one')
  const first = await s.works()
  await s.move()
  await s.stops(first)
  await s.saves(first, { commit: LEFT })
  assert.equal((await s.stop(first.id)).status, 200)
  assert.equal((await s.press('three', { from: 'unfinished' })).status, 200)
  assert.equal((await s.stop(first.id)).status, 200)
  assert.equal((await s.attempt(3)).state, 'queued')
  assert.equal((await s.works()).id, (await s.attempt(3)).run)
})

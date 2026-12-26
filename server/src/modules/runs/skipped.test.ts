import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { MachineId, RunId } from '../../platform/index.ts'
import { setPollHold } from '../machines/index.ts'
import { newAccount, setup } from './testing/setup.ts'

const HOLD_MS = 10_000

const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

async function connected() {
  const s = await setup()
  const accountId = newAccount()
  const { token, machineId } = await s.pair(accountId)
  const other = await s.pair(accountId, 'Mini')
  for (const one of [token, other.token]) await s.poll(one)
  const { db } = s.platform
  const { tx: real } = db
  let looks = 0
  db.tx = async fn => {
    let ofPoll = false
    const result = await real(tx => fn({
      ...tx,
      query: (sql, params) => {
        ofPoll ||= sql.includes('set stop_sent_at')
        return tx.query(sql, params)
      },
    }))
    if (ofPoll) looks++
    return result
  }
  const looked = async (times: number) => {
    const isDone = () => looks >= times
    for (const end = performance.now() + 10_000; !isDone() && performance.now() < end;) await pause(10)
    assert.equal(looks, times)
  }
  const lock = async (id: RunId) => {
    const { promise: held, resolve: holds } = Promise.withResolvers<void>()
    const { promise: gate, resolve: open } = Promise.withResolvers<void>()
    const done = real(async tx => {
      await tx.query('select 1 from runs_runs where id = $1 for update', [id])
      holds()
      await gate
    })
    await held
    return async () => {
      open()
      await done
    }
  }
  const queue = (machine: MachineId) => s.start(accountId, { machineId: machine })
  return { ...s, token, machineId, other, queue, lock, looked, looks: () => looks }
}

test('a job that something else holds while a computer asks is taken by the same poll soon after it is let go', async () => {
  const s = await connected()
  const run = await s.queue(s.machineId)
  const letGo = await s.lock(run.id)
  setPollHold(s.platform, HOLD_MS)
  const before = s.looks()
  const poll = s.claim(s.token)
  await s.looked(before + 1)
  const began = performance.now()
  await letGo()
  const taken = await poll
  const took = performance.now() - began
  assert.deepEqual(taken.map(one => one.id), [run.id])
  assert.ok(took < 8000, `taken ${took} ms after it was let go`)
})

test('a poll that passes over nothing it could take looks once and then waits', async () => {
  const s = await connected()
  setPollHold(s.platform, 2500)
  const idle = s.looks()
  assert.deepEqual(await s.poll(s.token), [])
  assert.equal(s.looks(), idle + 1, 'with nothing queued')
  const theirs = await s.queue(s.other.machineId)
  const letGo = await s.lock(theirs.id)
  const before = s.looks()
  assert.deepEqual(await s.poll(s.token), [])
  assert.equal(s.looks(), before + 1, 'with work of another computer that is held')
  await letGo()
})

import assert from 'node:assert/strict'
import { test } from 'node:test'
import { retryLocks } from './index.ts'

const coded = (code: string) => Object.assign(new Error(code), { code })
const exhausted = () => new Error('No attempt is left.')

function failing(code: string, times: number) {
  const at: number[] = []
  const work = async () => {
    at.push(performance.now())
    if (at.length <= times) throw coded(code)
    return 'done'
  }
  return { at, work }
}

test('a changed run lock set waits a fifth of a second before the next look', async () => {
  const { at, work } = failing('RUN_LOCKS_CHANGED', 2)
  assert.equal(await retryLocks(5, work, exhausted), 'done')
  assert.equal(at.length, 3)
  for (const [i, start] of at.slice(1).entries()) assert.ok(start - (at[i] ?? 0) >= 190)
})

test('a deadlock is tried again without a wait', async () => {
  const { at, work } = failing('40P01', 2)
  let turned = false
  setImmediate(() => { turned = true })
  assert.equal(await retryLocks(5, work, exhausted), 'done')
  assert.deepEqual([at.length, turned], [3, false])
})

test('the last attempt answers at once that none is left', async () => {
  const { at, work } = failing('RUN_LOCKS_CHANGED', 1)
  let turned = false
  setImmediate(() => { turned = true })
  await assert.rejects(retryLocks(1, work, exhausted), { message: 'No attempt is left.' })
  assert.deepEqual([at.length, turned], [1, false])
})

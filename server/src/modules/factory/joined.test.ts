import assert from 'node:assert/strict'
import { test } from 'node:test'
import { newId } from '../../platform/index.ts'
import { createJoined } from './joined.ts'

test('an equal request joins the one that runs, after its end or an error the next one runs again, and another account never joins', async () => {
  const joined = createJoined()
  const [an, binh] = [newId('acct'), newId('acct')]
  let runs = 0
  const gate = Promise.withResolvers<void>()
  const work = async () => {
    const own = ++runs
    await gate.promise
    return own
  }
  const both = [joined(an, 'a', work), joined(an, 'a', work), joined(binh, 'a', work), joined(an, 'b', work)]
  gate.resolve()
  assert.deepEqual(await Promise.all(both), [1, 1, 2, 3])
  assert.equal(await joined(an, 'a', work), 4)
  const fails = async () => {
    runs++
    throw new Error('own')
  }
  const failed = await Promise.allSettled([joined(an, 'a', fails), joined(an, 'a', fails)])
  assert.deepEqual([failed.map(({ status }) => status), runs], [['rejected', 'rejected'], 5])
  assert.equal(await joined(an, 'a', work), 6)
})

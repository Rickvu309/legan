import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkTargets } from '../../../shared/index.ts'
import { createAsks } from './asks.ts'

const answer = (repository: string | null): WorkTargets => ({ repository, computers: [], accounts: {} })
const settled = () => new Promise(resolve => setTimeout(resolve, 0))

test('two readers of one repository ask once, and a change asks again and drops the older answer', async () => {
  const sent: Array<(value: WorkTargets) => void> = []
  const asks = createAsks<string, WorkTargets>(() => new Promise(resolve => sent.push(resolve)))
  asks.open('app')
  asks.open('app')
  asks.ask('app', 'one')
  asks.ask('app', 'one')
  assert.equal(sent.length, 1)
  asks.ask('app', 'two')
  assert.equal(sent.length, 2)
  sent[0]?.(answer('late'))
  await settled()
  assert.deepEqual([asks.read('app').answered, asks.read('app').answer], ['', null])
  sent[1]?.(answer('app'))
  await settled()
  assert.deepEqual([asks.read('app').answered, asks.read('app').answer], ['two', answer('app')])
})

test('a failure is said until a retry answers, and nothing is kept once the last reader leaves', async () => {
  let fail = true
  const asks = createAsks(async (repository: string) => {
    if (fail) throw new Error('offline')
    return answer(repository)
  })
  const [first, second] = [asks.open('app'), asks.open('app')]
  asks.ask('app', 'one')
  await settled()
  assert.deepEqual([asks.read('app').failed, asks.read('app').answered], [true, 'one'])
  fail = false
  asks.retry('app')
  await settled()
  assert.deepEqual([asks.read('app').failed, asks.read('app').answer], [false, answer('app')])
  first()
  assert.deepEqual(asks.read('app').answer, answer('app'))
  second()
  assert.equal(asks.read('app').answer, null)
})

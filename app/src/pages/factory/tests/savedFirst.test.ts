import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { TestCase } from '../../../../../shared/index.ts'
import { ApiError } from '../../../lib/remote/index.ts'
import { savedFirst } from './savedFirst.ts'

const testCase = { id: 'case', requirement: 'req-1', criterion: 'c1', also: { requirement: 'req-2', criterion: 'c2' } } as TestCase
const find = (id: string) => (id === testCase.id ? testCase : undefined)
const failing = (of: string, status: number, code: string) => async (collection: string, id: string) => {
  if (`${collection}/${id}` === of) throw new ApiError({ code, message: '', status })
}

test('a result waits until its run, its test case and the requirements of both criteria are saved', async () => {
  const asked: string[] = []
  await savedFirst({ run: 'run', case: 'case' }, find, async (collection, id) => { asked.push(`${collection}/${id}`) })
  assert.deepEqual(asked, ['testRuns/run', 'testCases/case', 'requirements/req-1', 'requirements/req-2'])
})

test('an edit that can’t be reached yet holds the result back, and one that was refused holds back only for the run', async () => {
  const send = (of: string, status: number, code: string) => savedFirst({ run: 'run', case: 'case' }, find, failing(of, status, code))
  for (const one of ['testRuns/run', 'testCases/case', 'requirements/req-1', 'requirements/req-2']) await assert.rejects(send(one, 0, 'network'), one)
  await assert.rejects(send('testRuns/run', 409, 'not_saved'))
  for (const one of ['testCases/case', 'requirements/req-1', 'requirements/req-2']) await send(one, 409, 'not_saved')
})

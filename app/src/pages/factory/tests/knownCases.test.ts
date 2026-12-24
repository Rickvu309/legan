import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { FactorySuggestion } from '../../../../../shared/index.ts'
import { knowsCase, knownCasesText } from './knownCases.ts'

const suggested = (id: string, made: string | null, title: string) => ({ id, made, record: { title, body: [], criteria: [] } }) as Pick<FactorySuggestion, 'id' | 'made' | 'record'>
const known = { testCases: [1, 2, 3, 4, 5].map(n => ({ id: `t${n}`, key: `TC-${n}` })), suggestions: [suggested('sug_1', 't1', 'Paid'), suggested('sug_2', null, 'Void')] }
const text = (cases: string[], how: 'read' | 'included' = 'read') => knownCasesText({ cases, how }, known)

test('a work order names the test cases its agent had read, and one that isn’t made yet by its title', () => {
  assert.equal(text(['t2']), 'Written by an agent that had read TC-2')
  assert.equal(text(['sug_1', 't1', 'sug_2']), 'Written by an agent that had read TC-1 and “Void”')
  assert.equal(text(['t1', 't2', 't3', 't4']), 'Written by an agent that had read TC-1, TC-2, TC-3 and TC-4')
  assert.equal(text(['t1', 't2', 't3', 't4', 't5']), 'Written by an agent that had read TC-1, TC-2, TC-3 and 2 more test cases')
})

test('a fix says that it holds the steps, also when the test case is gone', () => {
  assert.equal(text(['t2'], 'included'), 'Includes the steps of TC-2')
  assert.deepEqual([text(['gone'], 'included'), text(['gone'])], ['Includes the steps of a test case', null])
})

test('a test case is known to a builder by its own id or by the suggestion it was made from', () => {
  const knows = (cases: string[], id: string) => knowsCase({ cases, how: 'read' }, id, known)
  assert.deepEqual([knows(['t1'], 't1'), knows(['sug_1'], 't1'), knows(['sug_2'], 't2'), knowsCase(undefined, 't1', known)], [true, true, false, false])
})

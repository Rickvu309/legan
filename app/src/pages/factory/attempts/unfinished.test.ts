import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { WorkAttempt } from '../../../../../shared/index.ts'
import { nowMs } from '../kit/clock.ts'
import { goesOnFrom, unfinishedLine } from './unfinished.ts'

const day = 86_400_000
const inDays = (days: number) => new Date(nowMs() + days * day).toISOString()
const kept = (days = 5): WorkAttempt['unfinished'] => ({ commit: 'a'.repeat(40), until: inDays(days) })
const attempt = (n: number, more: Partial<WorkAttempt> = {}) => ({ n, order: 'o', evidence: null, target: { machine: 'studio', machineName: 'Studio Mac' }, ...more }) as WorkAttempt
const HERE = [{ id: 'studio' }]
const evidence = {} as WorkAttempt['evidence']

test('the newest unfinished code is offered, until an attempt finishes, the days are over or its computer is gone', () => {
  const from = (attempts: WorkAttempt[], computers = HERE) => goesOnFrom({ id: 'o' }, attempts, computers)?.n ?? null
  assert.equal(from([attempt(1, { unfinished: kept() })]), 1)
  assert.equal(from([attempt(1, { unfinished: kept() }), attempt(2, { unfinished: { why: 'nothing' } })]), 1)
  assert.equal(from([attempt(1, { unfinished: kept() }), attempt(2, { evidence })]), null)
  assert.equal(from([attempt(1, { unfinished: kept(-1) })]), null)
  assert.equal(from([attempt(1, { unfinished: kept() })], []), null)
  assert.equal(from([attempt(1, { unfinished: { why: 'change_holds_key' } })]), null)
})

test('the line says where the code is and until when, or why it isn’t kept', () => {
  assert.match(unfinishedLine(attempt(1, { unfinished: kept() })) ?? '', /^Its unfinished code is kept on Studio Mac until \w+ \d+\.$/)
  assert.match(unfinishedLine(attempt(1, { unfinished: kept(-1) })) ?? '', /is gone now/)
  assert.match(unfinishedLine(attempt(1, { unfinished: { why: 'change_holds_key', left: 2 } })) ?? '', /holds a key.*2 files whose names can hold a secret were left out\.$/)
  assert.match(unfinishedLine(attempt(1, { unfinished: { why: 'something_new' } })) ?? '', /couldn’t keep/)
  assert.equal(unfinishedLine(attempt(1, { unfinished: kept(), evidence })), null)
  assert.equal(unfinishedLine(attempt(1)), null)
})

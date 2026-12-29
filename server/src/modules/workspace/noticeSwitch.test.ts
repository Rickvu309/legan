import assert from 'node:assert/strict'
import { test } from 'node:test'
import './index.ts'
import { noticeWanted } from './work.ts'

const without = (setting: 'draftReady' | 'agentInput') => ({ value: { notifications: { draftReady: true, agentInput: true, [setting]: false } } }) as unknown as Parameters<typeof noticeWanted>[0]
const OUTCOMES = ['waiting_input', 'failed', 'interrupted', 'lost', 'done'] as const
const told = (setting: Parameters<typeof without>[0]) => OUTCOMES.filter(outcome => noticeWanted(without(setting), outcome))

test('"Agent needs you" covers a question, work that failed or was cut off, and a lost computer', () => {
  assert.deepEqual(told('agentInput'), ['done'])
})

test('"Work finished" covers finished work alone', () => {
  assert.deepEqual(told('draftReady'), ['waiting_input', 'failed', 'interrupted', 'lost'])
})

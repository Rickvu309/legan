import assert from 'node:assert/strict'
import { test } from 'node:test'
import { answerAfterSave } from './webAnswer.ts'

test('the open text is saved before the answer about the web is sent', async () => {
  const steps: string[] = []
  const saved = Promise.withResolvers<void>()
  const answered = answerAfterSave({
    flush: () => void steps.push('flush'),
    save: () => {
      steps.push('save')
      return saved.promise
    },
    send: async () => void steps.push('send'),
  })
  await new Promise(resolve => { setTimeout(resolve, 0) })
  assert.deepEqual(steps, ['flush', 'save'])
  saved.resolve()
  await answered
  assert.deepEqual(steps, ['flush', 'save', 'send'])
})

test('the answer about the web is sent when the open text is refused, and its own refusal reaches the page', async () => {
  const save = () => Promise.reject(new Error('This text is too large.'))
  let sent = 0
  await answerAfterSave({ flush: () => {}, save, send: async () => { sent++ } })
  assert.equal(sent, 1)
  await assert.rejects(answerAfterSave({ flush: () => {}, save, send: () => Promise.reject(new Error('This document has newer text.')) }), /newer text/)
})

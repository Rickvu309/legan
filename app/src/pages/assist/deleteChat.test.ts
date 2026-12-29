import assert from 'node:assert/strict'
import test from 'node:test'
import { deleteChat } from './deleteChat.ts'

test('deleting a demo chat asks first and Cancel keeps the conversation', async () => {
  const calls: string[] = []
  for (const answer of [false, true]) {
    await deleteChat(async question => {
      assert.deepEqual(question, {
        title: 'Delete conversation?', body: 'You can’t recover these messages.',
        confirm: 'Delete conversation', tone: 'danger',
      })
      calls.push('asked')
      return answer
    }, () => calls.push('deleted'))
    assert.deepEqual(calls, answer ? ['asked', 'asked', 'deleted'] : ['asked'])
  }
})

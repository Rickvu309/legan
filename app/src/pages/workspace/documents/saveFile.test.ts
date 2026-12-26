import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadRefusal } from './saveFile.ts'

const again = () => 'again'

test('each download that is refused says why, and only one that can work the next time offers to try again', () => {
  const said = (code: string) => {
    const { message, action, onAction } = downloadRefusal({ code, message: 'internal words' }, 'document', again)
    return [message, action, onAction === again]
  }
  assert.deepEqual(said('document_too_large'), ['Too large to download', 'How to split it', false])
  assert.deepEqual(said('document_too_slow'), ['Took too long to make', 'How to split it', false])
  assert.deepEqual(said('files_busy'), ['Busy. Try again in a minute.', undefined, false])
  assert.deepEqual(said('file_not_made'), ['Couldn’t make the file', 'Try again', true])
  assert.deepEqual(said('internal'), ['Could not download this document. Try again.', undefined, false])
  assert.deepEqual(downloadRefusal({ network: true, message: 'You are offline.' }, 'deck', again), { message: 'You are offline.' })
  assert.deepEqual(downloadRefusal(undefined, 'deck', again), { message: 'Could not download this deck. Try again.' })
})

import test from 'node:test'
import assert from 'node:assert/strict'
import { downloadRefusal } from './saveFile.ts'

const again = () => 'again'

test('each download that is refused says why, and only one that can work the next time offers to try again', () => {
  const said = (code: string, noun: 'document' | 'deck' = 'document') => {
    const { message, action, onAction } = downloadRefusal({ code, message: 'internal words' }, noun, again)
    return [message, action, onAction === again]
  }
  assert.deepEqual(said('document_too_large'), ['Too large to download', 'How to split it', false])
  assert.deepEqual(said('document_too_slow'), ['Took too long to make', 'How to split it', false])
  for (const noun of ['document', 'deck'] as const) {
    assert.deepEqual(said('files_busy', noun), ['Busy. Try again in a minute.', undefined, false])
    assert.deepEqual(said('file_not_made', noun), ['Couldn’t make the file', 'Try again', true])
  }
  assert.deepEqual(said('internal'), ['Could not download this document. Try again.', undefined, false])
  assert.deepEqual(downloadRefusal({ network: true, message: 'You are offline.' }, 'deck', again), { message: 'You are offline.' })
  assert.deepEqual(downloadRefusal(undefined, 'deck', again), { message: 'Could not download this deck. Try again.' })
})

test('a PDF that cannot be made offers the Word file, and anything else that goes wrong says what it says for any file', () => {
  const word = () => 'word'
  const said = (code: string, message = 'internal words') => {
    const refusal = downloadRefusal({ code, message }, 'document', again, word)
    return [refusal.message, refusal.action, refusal.onAction]
  }
  assert.deepEqual(said('document_too_large'), ['Too large for a PDF', 'Download Word', word])
  assert.deepEqual(said('document_too_slow'), ['Took too long to make', 'Download Word', word])
  assert.deepEqual(said('pdf_letters', 'No PDF for Chinese'), ['No PDF for Chinese', 'Download Word', word])
  for (const code of ['files_busy', 'file_not_made', 'internal']) assert.deepEqual(downloadRefusal({ code }, 'document', again, word), downloadRefusal({ code }, 'document', again))
})

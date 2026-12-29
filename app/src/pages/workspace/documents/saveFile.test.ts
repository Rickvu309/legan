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

test('a deck too large for PowerPoint offers the PDF, and one too large for both says how to split it', () => {
  const pdf = () => 'pdf'
  assert.deepEqual(downloadRefusal({ code: 'deck_too_large' }, 'deck', again, pdf), { message: 'Too large for PowerPoint', action: 'Download PDF', onAction: pdf })
  const { message, action } = downloadRefusal({ code: 'deck_too_large' }, 'deck', again)
  assert.deepEqual([message, action], ['Too large to download', 'How to split it'])
  for (const [code, line] of [['document_too_large', 'Too large to download'], ['document_too_slow', 'Took too long to make']] as const) {
    const said = downloadRefusal({ code }, 'deck', again, pdf)
    assert.deepEqual([said.message, said.action], [line, 'How to split it'], code)
  }
  assert.deepEqual(downloadRefusal({ code: 'file_not_made' }, 'deck', again, pdf), downloadRefusal({ code: 'file_not_made' }, 'deck', again))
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

test('a download the workspace has turned off says so in the server’s words and offers nothing else', () => {
  const message = 'Downloads are turned off in this workspace. Ask its owner to turn on Allow export in Settings, under Documents.'
  for (const noun of ['document', 'deck'] as const) assert.deepEqual(downloadRefusal({ code: 'export_off', message }, noun, again, () => 'other'), { message })
})

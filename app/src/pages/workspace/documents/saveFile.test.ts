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
  assert.deepEqual(said('document_too_slow'), ['Took too long to make', 'Try again', true])
  for (const noun of ['document', 'deck'] as const) {
    assert.deepEqual(said('files_busy', noun), ['Busy. Try again in a minute.', undefined, false])
    assert.deepEqual(said('file_not_made', noun), ['Couldn’t make the file', 'Try again', true])
  }
  assert.deepEqual(said('internal'), ['Could not download this document. Try again.', undefined, false])
  assert.deepEqual(said('not_found'), ['This document may be deleted. Reload the page.', undefined, false])
  assert.deepEqual(said('not_found', 'deck'), ['This deck may be deleted. Reload the page.', undefined, false])
  assert.deepEqual(downloadRefusal({ network: true, message: 'You are offline.' }, 'deck', again), { message: 'You are offline.' })
  assert.deepEqual(downloadRefusal(undefined, 'deck', again), { message: 'Could not download this deck. Try again.' })
})

test('a deck too large for PowerPoint offers the PDF, and one too large for both says how to split it', () => {
  const pdf = () => 'pdf'
  assert.deepEqual(downloadRefusal({ code: 'deck_too_large' }, 'deck', again, pdf), { message: 'Too large for PowerPoint', action: 'Download PDF', onAction: pdf })
  const { message, action } = downloadRefusal({ code: 'deck_too_large' }, 'deck', again)
  assert.deepEqual([message, action], ['Too large to download', 'How to split it'])
  const large = downloadRefusal({ code: 'document_too_large' }, 'deck', again, pdf)
  assert.deepEqual([large.message, large.action], ['Too large to download', 'How to split it'])
  assert.deepEqual(downloadRefusal({ code: 'document_too_slow' }, 'deck', again, pdf), { message: 'Took too long to make', action: 'Try again', onAction: again })
  assert.deepEqual(downloadRefusal({ code: 'file_not_made' }, 'deck', again, pdf), downloadRefusal({ code: 'file_not_made' }, 'deck', again))
})

test('a PDF that took too long or went over the limit offers Word', () => {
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

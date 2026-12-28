import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { AppState } from '../store.ts'
import { update } from '../store.ts'
import { KNOWN_FILES, knownText, rememberText } from './knownText.ts'

const session = { signedIn: true, me: 'me', workspace: 'one', newAccount: false } as AppState['session']
const read = { text: 'ok', lineCount: 2, truncated: false }

test('a final answer is remembered, and a file that still waits is not', () => {
  update({ session })
  rememberText('file_1', read)
  rememberText('file_2', { ...read, text: 'waiting' })
  assert.deepEqual([knownText('file_1'), knownText('file_2')], [read, undefined])
})

test('other changes of the store keep the answers, and a logout or another account empties them', () => {
  for (const next of [{ ...session, signedIn: false }, { ...session, me: 'you' }]) {
    update({ session })
    rememberText('file_1', read)
    update({ issues: [] })
    assert.deepEqual(knownText('file_1'), read)
    update({ session: next })
    assert.equal(knownText('file_1'), undefined)
  }
})

test('only the last files are remembered', () => {
  update({ session: { ...session } })
  for (let n = 0; n <= KNOWN_FILES; n++) rememberText(`file_${n}`, read)
  assert.deepEqual([knownText('file_0'), knownText('file_1'), knownText(`file_${KNOWN_FILES}`)], [undefined, read, read])
})

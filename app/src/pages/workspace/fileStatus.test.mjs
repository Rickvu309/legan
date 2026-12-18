import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileNote, fileSubtitle, previewText } from '../../lib/files/files.js'

const size = 20480

test('a file Legan cannot read says so and is never marked used by Legan', () => {
  for (const text of ['failed', 'unsupported']) {
    const line = fileSubtitle({ name: 'hỏng.docx', kind: 'docx', size, text }, { used: true })
    assert.doesNotMatch(line, /used by Legan/)
    assert.equal(fileNote({ kind: 'docx', text }).tone, 'error')
    assert.match(line, /^20 KB, .*(read|DOCX)/)
  }
})

test('a readable file keeps used by Legan and has no warning', () => {
  assert.equal(fileNote({ kind: 'docx', text: 'ok' }), null)
  assert.equal(fileNote({ kind: 'docx' }), null)
  assert.equal(fileSubtitle({ kind: 'docx', size, text: 'ok' }, { used: true }), '20 KB, used by Legan')
  assert.equal(fileSubtitle({ kind: 'docx', size, text: 'ok' }), '20 KB')
})

test('a picture with no text is not a warning, other files with no text are', () => {
  assert.equal(fileNote({ kind: 'img', text: 'none' }), null)
  assert.equal(fileNote({ kind: 'pdf', text: 'none' }).tone, 'pending')
})

test('a file cut short says how many lines Legan kept, in the row and the preview', () => {
  assert.equal(fileNote({ kind: 'txt', text: 'ok', truncated: true, lineCount: 26363 }).text, 'Legan reads only the first 26,363 lines')
  const lines = Array.from({ length: 26363 }, (_, i) => 'line ' + i)
  const shown = previewText({ kind: 'txt', status: 'ok', lines, truncated: true })
  assert.equal(shown.lines.length, 200)
  assert.match(shown.note, /first 26,363 lines of this file/)
  assert.match(shown.note, /Showing the first 200 of 26,363 lines/)
  assert.equal(previewText({ kind: 'txt', status: 'ok', lines: ['a', 'b'] }).note, null)
})

test('a file still being read says so in its row', () => {
  assert.deepEqual(fileNote({ kind: 'docx', reading: true }), { tone: 'pending', text: 'Reading the text…' })
})

test('the image preview says Legan gets the picture, never that it sees only the name', () => {
  const { note } = previewText({ kind: 'img', status: 'none', lines: [] })
  assert.match(note, /gets this picture/)
  assert.doesNotMatch(note, /only its name/)
})

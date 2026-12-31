import assert from 'node:assert/strict'
import { test } from 'node:test'
import { fileNote, formatSize } from './files.ts'
import { previewResult, previewText } from './preview.ts'
import { fileSubtitle } from './subtitle.ts'

type Row = Parameters<typeof fileSubtitle>[0] & { name?: string }

const row = (file: Row): Row => file

const size = 20480

test('a file Legan cannot read says so and is never marked used by Legan', () => {
  for (const text of ['failed', 'unsupported']) {
    const line = fileSubtitle(row({ name: 'hỏng.docx', kind: 'docx', size, text }), { used: true })
    assert.doesNotMatch(line, /used by Legan/)
    assert.equal(fileNote({ kind: 'docx', text })?.tone, 'error')
    assert.match(line, /^20 KB, .*(read|DOCX)/)
  }
})

test('a file Legan could not read says whether Legan tries again or to upload it later, in the row and the preview, and nothing sends the person to repair it', () => {
  for (const [text, tone, next] of [['waiting', 'pending', /will try again/], ['unread', 'error', /Upload it again later/]] as const) {
    const note = fileNote({ kind: 'docx', text })
    assert.equal(note?.tone, tone)
    for (const words of [note?.text ?? '', previewText({ kind: 'docx', status: text }).note ?? '']) {
      assert.match(words, next)
      assert.doesNotMatch(words, /save it again|DOCX|No text/i)
    }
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
  assert.equal(fileNote({ kind: 'pdf', text: 'none' })?.tone, 'pending')
})

test('a file cut short says how many lines Legan kept, in the row and the preview', () => {
  assert.equal(fileNote({ kind: 'txt', text: 'ok', truncated: true, lineCount: 26363 })?.text, 'Legan reads only the first 26,363 lines')
  const lines = Array.from({ length: 26363 }, (_, i) => 'line ' + i)
  const shown = previewText({ kind: 'txt', status: 'ok', lines, truncated: true })
  assert.equal(shown.lines.length, 200)
  assert.match(shown.note ?? '', /first 26,363 lines of this file/)
  assert.match(shown.note ?? '', /Showing the first 200 of 26,363 lines/)
  assert.equal(previewText({ kind: 'txt', status: 'ok', lines: ['a', 'b'] }).note, null)
})

test('a PDF without text in the pages Legan reads says how many it reads, in the row and the preview', () => {
  assert.deepEqual(fileNote({ kind: 'pdf', text: 'none', lineCount: 0, truncated: true }), { tone: 'pending', text: 'No text in the first 500 pages' })
  assert.deepEqual(previewText({ kind: 'pdf', status: 'none', lines: [], truncated: true }), { lines: [], note: 'No text in the first 500 pages of this file. Legan reads no further, so it sees only its name.' })
})

test('a file without text and without a mark says that no text was found', () => {
  for (const truncated of [false, undefined]) {
    assert.equal(fileNote({ kind: 'pdf', text: 'none', lineCount: 0, truncated })?.text, 'No text found, so Legan sees only its name')
    assert.equal(previewText({ kind: 'pdf', status: 'none', lines: [], truncated }).note, 'No text found in this file, so Legan sees only its name.')
  }
})

test('a file with a part that could not be read says so in the row and the preview, with what else is left out', () => {
  assert.deepEqual(fileNote({ kind: 'docx', text: 'ok', lineCount: 3, damaged: true }), { tone: 'pending', text: 'Part of this file couldn’t be read' })
  assert.equal(fileNote({ kind: 'docx', text: 'ok', lineCount: 3, truncated: true, damaged: true })?.text, 'Part of this file couldn’t be read')
  assert.deepEqual(previewText({ kind: 'docx', status: 'ok', lines: ['a'], damaged: true }), { lines: ['a'], note: 'Part of this file couldn’t be read. Legan works with the rest.' })
  assert.equal(previewText({ kind: 'docx', status: 'ok', lines: ['a'], truncated: true, damaged: true }).note, 'Part of this file couldn’t be read. Legan works with the rest. Legan reads only the first 1 lines of this file.')
  assert.equal(fileNote({ kind: 'docx', text: 'ok', lineCount: 3, truncated: false }), null)
})

test('a file still being read says so in its row', () => {
  assert.deepEqual(fileNote({ kind: 'docx', reading: true }), { tone: 'pending', text: 'Reading the text…' })
})

test('the image preview says Legan gets the picture, never that it sees only the name', () => {
  const { note } = previewText({ kind: 'img', status: 'none', lines: [] })
  assert.match(note ?? '', /gets this picture/)
  assert.doesNotMatch(note ?? '', /only its name/)
})

test('a size that is missing, not a number, zero or negative gives no size at all', () => {
  for (const bytes of [undefined, null, 'abc', '', NaN, Infinity, 0, -1, -2048]) assert.equal(formatSize(bytes), null, String(bytes))
})

test('a real size reads in bytes, kilobytes or megabytes', () => {
  assert.equal(formatSize(1), '1 B')
  assert.equal(formatSize(1023), '1023 B')
  assert.equal(formatSize(1024), '1 KB')
  assert.equal(formatSize(48213), '47 KB')
  assert.equal(formatSize(1048576), '1 MB')
  assert.equal(formatSize(1310720), '1.3 MB')
  assert.equal(formatSize(82000000), '78.2 MB')
})

test('a file row without a size shows only what else is known, never NaN', () => {
  assert.equal(fileSubtitle(row({ name: 'live-desc.csv' })), '')
  assert.equal(fileSubtitle(row({ name: 'live-desc.csv', size: null }), { used: true }), 'used by Legan')
  assert.equal(fileSubtitle(row({ name: 'live-desc.csv', size: 0 }), { used: true }), 'used by Legan')
  assert.equal(fileSubtitle(row({ name: 'brief.docx', size: 48213 }), { used: true }), '47 KB, used by Legan')
})

test('a file closed to its reader says so, tells no size, and is never marked used by Legan', () => {
  assert.deepEqual(fileNote({ kind: 'docx', closed: true }), { tone: 'pending', text: 'You can’t open this file' })
  assert.equal(fileSubtitle(row({ name: 'plan.docx', closed: true }), { used: true }), 'You can’t open this file')
  assert.equal(fileSubtitle(row({ name: 'plan.docx', size, text: 'failed', closed: true }), { used: true }), 'You can’t open this file')
  assert.equal(fileSubtitle(row({ name: 'plan.docx', size, closed: undefined }), { used: true }), '20 KB, used by Legan')
})

test('only a missing file loses Download and says it does not exist', () => {
  assert.deepEqual(previewResult({ status: 'error', errorStatus: 404 }), { lines: [], note: 'This file does not exist.', download: false })
  for (const errorStatus of [0, 403, 500, undefined]) {
    assert.deepEqual(previewResult({ status: 'error', errorStatus }), { lines: [], note: 'Couldn’t load the text. Close this and open it again.', download: true })
  }
})

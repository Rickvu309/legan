import assert from 'node:assert/strict'
import { test } from 'node:test'
import type { Worker } from 'node:worker_threads'
import JSZip from 'jszip'
import { extract } from './extract.ts'
import { TEXT_LIMITS } from './text.ts'

test('a message Node posts from a new worker is not taken as the extracted text', async () => {
  let posted = 0
  process.once('worker', (worker: Worker) => {
    worker.emit('message', { 'watch:import': ['file:///extract-worker.ts'] })
    posted++
  })
  const first = await extract('txt', Buffer.from('first line\nsecond line'))
  assert.equal(posted, 1)
  assert.deepEqual(first, { status: 'ok', lines: [{ text: 'first line' }, { text: 'second line' }], truncated: false })
  const reused = await extract('csv', Buffer.from('a,b'))
  assert.deepEqual(reused, { status: 'ok', lines: [{ text: 'a,b', row: 1 }], truncated: false })
})

test('a long file is read up to the line limit', async () => {
  const more = TEXT_LIMITS.lines + 5
  const word = new JSZip()
  word.file('word/document.xml', `<w:document>${'<w:p><w:t>one</w:t><w:br/><w:t>two</w:t></w:p>'.repeat(more / 2 + 1)}</w:document>`)
  const files = { txt: Buffer.from('one\r\n\r\n'.repeat(more)), csv: Buffer.from('one,two\n'.repeat(more)), docx: await word.generateAsync({ type: 'uint8array', compression: 'DEFLATE' }) } as const
  for (const [kind, bytes] of Object.entries(files)) {
    const { status, lines, truncated } = await extract(kind as keyof typeof files, bytes)
    assert.deepEqual([status, lines.length, truncated], ['ok', TEXT_LIMITS.lines, true], kind)
  }
  assert.deepEqual((await extract('txt', Buffer.from(`${'\n'.repeat(TEXT_LIMITS.lines * 3)}last`))).lines, [{ text: 'last' }])
  assert.deepEqual((await extract('csv', Buffer.from('a\r\n\nb\rc'))).lines, [{ text: 'a', row: 1 }, { text: 'b', row: 3 }, { text: 'c', row: 4 }])
})

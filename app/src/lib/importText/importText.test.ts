import assert from 'node:assert/strict'
import { test } from 'node:test'
import { decodeImport, readImport } from './importText.ts'

test('UTF-8 feedback keeps its letters with and without a byte order mark', () => {
  const text = 'feedback,from\r\nPhàn hồi,Đức'
  for (const mark of ['', '\uFEFF']) assert.equal(decodeImport(new TextEncoder().encode(mark + text)), text)
})

test('Excel Unicode Text keeps tabs and Vietnamese letters in either byte order', () => {
  const text = 'feedback\tfrom\r\nPhàn hồi\tĐức'
  for (const little of [true, false]) {
    const view = new DataView(new ArrayBuffer((text.length + 1) * 2))
    view.setUint16(0, 0xfeff, little)
    for (let i = 0; i < text.length; i++) view.setUint16((i + 1) * 2, text.charCodeAt(i), little)
    assert.equal(decodeImport(new Uint8Array(view.buffer)), text)
  }
})

test('a Windows byte or an incomplete UTF-16 character raises an import error', () => {
  for (const bytes of [[0x50, 0x68, 0xe0, 0x6e], [0xff, 0xfe, 0x50], [0xfe, 0xff, 0x00]]) {
    assert.throws(() => decodeImport(new Uint8Array(bytes)), /CSV UTF-8/)
  }
})

test('a browser read failure never shows browser details', async () => {
  const file = { arrayBuffer: async () => { throw new Error('Mock browser detail') } }
  assert.deepEqual(await readImport(file), { error: 'Legan couldn’t open this file. Choose it again.' })
})

test('a file that opens keeps the encoding advice or returns its decoded text', async () => {
  const result = await readImport(new Blob([new Uint8Array([0xea])]))
  assert.ok('error' in result)
  assert.match(result.error, /Save the original again in UTF-8/)
  assert.deepEqual(await readImport(new Blob(['Phàn hồi'])), { text: 'Phàn hồi' })
})
